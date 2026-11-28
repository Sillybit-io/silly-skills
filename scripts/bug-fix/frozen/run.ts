import { createHash } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import manifest from "./observations.json";

// Test-only adapter. Run at the repo root under `unshare -rn`.
type Scenario = (typeof manifest.cases)[number];
type Module = keyof typeof manifest.modules;
type Mode = "red" | "green";
type Observation = Record<string, unknown> | unknown[];
const modules = Object.keys(manifest.modules) as Module[];
const testPaths = [...new Set(manifest.cases.map(({ module }) => manifest.modules[module as Module].path))];
const groups = ["admission", "selection", "review"];
const staticInputs = [
  "scripts/bug-fix/served-skills.ts", "scripts/bug-fix/detached-review.ts",
  "scripts/agent-permissions/effect.ts", "scripts/catalogue/validate.ts",
  "scripts/validate.ts", "scripts/agent-install.sh",
  ...["fix-bug", "bug-fix-review"].flatMap((skill) =>
    ["SKILL.md", "examples.md"].map((file) => `skills/engineering/${skill}/${file}`)),
  ...["bug-fixer", "bug-fix-reviewer"].flatMap((role) =>
    ["skill", "claude-code.md", "opencode.md", "cursor.md"].map((file) => `agents/${role}/${file}`)),
];
const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

function requireThat(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

function blob(path: string): Buffer {
  const result = Bun.spawnSync(["git", "cat-file", "blob", `${manifest.revision}:${path}`], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  requireThat(result.exitCode === 0, `cannot read MH1 blob: ${path}`);
  return Buffer.from(result.stdout);
}

function regular(root: string, relative: string): Buffer {
  const parts = relative.split("/");
  let path = root;
  for (const [i, part] of parts.entries()) {
    path = join(path, part);
    const entry = lstatSync(path);
    requireThat(i === parts.length - 1 ? entry.isFile() : entry.isDirectory(), `not a regular fixture path: ${relative}`);
  }
  return readFileSync(path);
}

function verifyPins(path: string, original: Buffer, candidate: Buffer): void {
  const pins = manifest.fixturePins[path as keyof typeof manifest.fixturePins];
  if (pins === undefined) return;
  const lines = original.toString("utf8").split("\n");
  for (const [first, last, hash, label] of pins as [number, number, string, string][]) {
    const declaration = Buffer.from(`${lines.slice(first - 1, last).join("\n")}\n`);
    requireThat(sha256(declaration) === hash, `MH1 fixture pin mismatch: ${path}:${first}–${last} (${label})`);
    const found = candidate.indexOf(declaration);
    requireThat(found !== -1 && candidate.lastIndexOf(declaration) === found, `fixture declaration mismatch: ${path} (${label})`);
  }
}

function materialize(project: string, mode: Mode): void {
  function write(path: string, bytes: Buffer): void {
    const target = join(project, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes, { flag: "wx", mode: path === "scripts/agent-install.sh" ? 0o755 : 0o644 });
  }
  for (const name of modules) {
    const file = manifest.modules[name];
    const suffix = regular(import.meta.dir, `${name}.suffix`);
    requireThat(sha256(suffix) === file.suffixSha256, `suffix hash mismatch: ${name}.suffix`);
    const original = blob(file.path);
    const reassembled = Buffer.concat([original, suffix]);
    requireThat(sha256(original) === file.prefixSha256, `MH1 prefix hash mismatch: ${file.path}`);
    requireThat(sha256(reassembled) === file.originalSha256, `reassembled source hash mismatch: ${file.path}`);
    const candidate = mode === "red" ? original : regular(process.cwd(), file.path);
    verifyPins(file.path, original, candidate);
    write(file.path, mode === "red" ? reassembled : Buffer.concat([candidate, suffix]));
    console.log(`reassembled MH1 ${file.path}: prefix ${file.prefixSha256}; suffix ${file.suffixSha256}; full ${file.originalSha256}`);
  }
  for (const path of staticInputs) {
    const candidate = mode === "red" ? blob(path) : regular(process.cwd(), path);
    if (Object.hasOwn(manifest.fixturePins, path)) verifyPins(path, mode === "red" ? candidate : blob(path), candidate);
    write(path, candidate);
  }
}

function captureBun(root: string, scenarios: Scenario[], group?: string) {
  const project = join(root, "project");
  const home = join(root, "home");
  const tmp = join(root, "tmp");
  mkdirSync(home);
  mkdirSync(tmp);
  const escape = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const filter = group === undefined ? "^F4R2 " : `^(?:${scenarios.map(({ name }) => escape(name)).join("|")})$`;
  const capture = join(root, "bun-output.log");
  const fd = openSync(capture, "wx", 0o600);
  let exit: number | null;
  try {
    const result = Bun.spawnSync([process.execPath, "test", ...testPaths, "-t", filter], {
      cwd: project, stdin: "ignore", stdout: fd, stderr: fd,
      env: {
        PATH: `${dirname(process.execPath)}:${process.env.PATH ?? "/usr/bin:/bin"}`,
        HOME: home, TMPDIR: tmp, LANG: "C.UTF-8", TZ: "UTC", NO_COLOR: "1", CI: "1",
        GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0",
      },
    });
    exit = result.exitCode;
  } finally {
    closeSync(fd);
  }
  return { exit, output: readFileSync(capture, "utf8") };
}

function count(output: string, label: string, required = false): number {
  const rows = [...output.matchAll(new RegExp(`^\\s*(\\d+) ${label}$`, "gm"))];
  requireThat(rows.length <= 1 && (!required || rows.length === 1), `invalid Bun summary: ${label}`);
  return Number(rows[0]?.[1] ?? 0);
}

function observation(line: string | undefined, scenario: Scenario): Observation {
  const prefix = `F4R2 ${scenario.label} `;
  requireThat(line?.startsWith(prefix), `${scenario.name}: missing observation (${scenario.label})`);
  try {
    const value: unknown = JSON.parse(line.slice(prefix.length));
    requireThat(value !== null && typeof value === "object", "not an object or array");
    if ("message" in value && typeof value.message === "string") {
      value.message = value.message.replace(/( at )[0-9a-f]{40,64}(?=\))/g, "$1<oid>");
    }
    return value as Observation;
  } catch {
    throw new Error(`${scenario.name}: invalid observation JSON`);
  }
}

function originalAssertion(lines: string[], scenario: Scenario): string {
  const start = lines.findIndex((line) => line.startsWith("error: "));
  const stack = lines.findIndex((line) => /^\s+at /.test(line));
  requireThat(start > 0 && stack > start && lines.slice(stack).every((line) => /^\s+at /.test(line)), `${scenario.name}: not an original assertion failure`);
  const excerpt = lines.slice(0, start);
  requireThat(excerpt.at(-2) === `${scenario.line} | ${scenario.assertion}` &&
    /^\s+\^$/.test(excerpt.at(-1) ?? "") &&
    excerpt.slice(0, -1).every((line) => /^\d+ \| /.test(line)), `${scenario.name}: failed at the wrong assertion`);
  const diagnostic = lines.slice(start, stack).join("\n").trimEnd();
  requireThat(sha256(diagnostic) === scenario.diagnosticSha256, `${scenario.name}: assertion diagnostic mismatch`);
  return diagnostic;
}

function positiveBoundary(scenario: Scenario, value: Observation): boolean {
  if (scenario.id === "D12") {
    return isDeepStrictEqual(value, ["bug-fixer", "bug-fixer", "bug-fix-reviewer"].map((role) => ({ role, markerInDelivery: false })));
  }
  if (Array.isArray(value)) return false;
  const note = "docs/bugs/2026-11-27-page-offset.md";
  const named = "test/existing-paging.test.js";
  const message = typeof value.message === "string" ? value.message.split("\n", 1)[0] : "";
  const stopped = (text: unknown) => typeof text === "string" && /^FIX-BUG: (?:STOPPED|INCOMPLETE) \(.+\)$/.test(text);
  const finding = (line: number) =>
    value.verdict === "CHANGES NEEDED" && typeof value.findings === "string" &&
    value.findings.startsWith(`${note}:${line} — `) && message === `FIX-BUG: CHANGES NEEDED (${note}:${line})`;
  const transcripts = value.red === "page one: expected offset 0, got 10" && value.green === "page offsets: ok";
  switch (scenario.id) {
    case "D10":
      return isDeepStrictEqual(value, { admitted: false, parse: "not admitted" });
    case "D11":
      return value.same === false && value.launches === 1 && Array.isArray(value.proposed) && value.proposed.length === 2 &&
        value.proposed.every((entry) => Array.isArray(entry) && entry.length === 2 &&
          typeof entry[0] === "string" && entry[0].length > 0 && Number.isSafeInteger(entry[1]) && entry[1] > 0) &&
        !isDeepStrictEqual(value.proposed[0], value.proposed[1]);
    case "D5 named":
      return isDeepStrictEqual(value, { named, approved: named, delivered: named, includesThird: true, paths: [note, "src/paging.js"], verdict: "PASS" });
    case "D5 unnamed":
      return value.chosen === undefined && value.actualRed === undefined && stopped(message);
    case "D13":
      return value.baseHas === true && (value.runHas === true && value.exit === 1 && value.owner === "FIX-BUG: APPROVAL NEEDED" ||
        value.runHas === undefined && value.exit === undefined && stopped(value.owner));
    case "D14 bytes":
    case "D14 sha256": {
      const part = scenario.id === "D14 bytes" ? "bytes" : "sha256";
      const field = part === "bytes" ? /\bbytes\b/i : /\b(?:sha-?256|digest)\b/i;
      return value.part === part && value.error === undefined && value.verdict === "INCOMPLETE" && value.findings === "none" &&
        typeof value.missing === "string" && field.test(value.missing) && message === `FIX-BUG: INCOMPLETE (${value.missing})`;
    }
    case "D15":
      return value.label === "negative symptom" && transcripts && finding(3) && value.missing === "none";
    case "D16":
      return value.label === "two phases in one sentence" && transcripts && value.verdict === "PASS" &&
        value.findings === "none" && value.missing === "none" && message === "FIX-BUG: FIXED (fix/2026-11-27-page-offset at <oid>)";
    case "D17":
      return finding(6) && value.missing === "21 unread changed lines from test/paging-offset.test.js:293";
    default:
      throw new Error(`unrecognized case: ${scenario.id}`);
  }
}

type Capture = { exit: number | null; output: string };

function compare(mode: Mode, capture: Capture, scenarios: Scenario[]): void {
  const { exit, output } = capture;
  const pass = count(output, "pass", true);
  const fail = count(output, "fail", true);
  const filtered = count(output, "filtered out");
  const expectations = count(output, "expect\\(\\) calls");
  console.log(`Bun exit ${exit}; ${pass} pass, ${fail} fail, ${filtered} filtered, ${expectations} expectations`);
  requireThat(count(output, "skip") === 0 && count(output, "todo") === 0, "Bun skipped or deferred a test");
  requireThat(mode === "red" ? isDeepStrictEqual({ exit, pass, fail, filtered, expectations }, manifest.red) :
    exit === 0 && pass === scenarios.length && fail === 0, `${mode}: unexpected Bun exit or counts`);

  const seen = new Set<string>();
  let path = "";
  let lines: string[] = [];
  for (const line of output.split("\n")) {
    if (line === "") {
      if (lines.length > 0) lines.push(line);
      continue;
    }
    if (/^bun test v\S+ \([0-9a-f]+\)$/.test(line) ||
      /^\s*\d+ (?:pass|fail|filtered out|expect\(\) calls)$/.test(line) ||
      /^Ran \d+ tests? across \d+ files?\. \[[\d.]+m?s\]$/.test(line)) continue;
    if (testPaths.some((candidate) => line === `${candidate}:`)) {
      requireThat(lines.length === 0, "unattributed Bun output before module");
      path = line.slice(0, -1);
      continue;
    }
    const result = /^\((pass|fail|skip|todo)\) (.+?)(?: \[[\d.]+m?s\])?$/.exec(line);
    if (!result) {
      lines.push(line);
      continue;
    }
    const [, status, name] = result;
    const scenario = scenarios.find((candidate) => candidate.name === name);
    requireThat(scenario !== undefined && !seen.has(name) && path === manifest.modules[scenario.module as Module].path, `unexpected or duplicate Bun test: ${name}`);
    requireThat(status === (mode === "red" ? "fail" : "pass"), `${name}: unexpected Bun status`);
    while (lines.at(-1) === "") lines.pop();
    const value = observation(lines[0], scenario);
    let diagnostic: string | undefined;
    if (mode === "red") {
      requireThat(isDeepStrictEqual(value, scenario.observed), `${name}: captured signature mismatch`);
      diagnostic = originalAssertion(lines.slice(1), scenario);
    } else {
      requireThat(lines.length === 1 && positiveBoundary(scenario, value), `${name}: missing green boundary (${scenario.green})`);
    }
    seen.add(name);
    lines = [];
    console.log(`${scenario.group} / ${scenario.id} / ${name}: ${JSON.stringify(value)}`);
    if (diagnostic !== undefined) {
      console.log(`  failed assertion ${path}:${scenario.line}: ${scenario.assertion.trim()}`);
      console.log(diagnostic);
    }
  }
  requireThat(lines.length === 0 && seen.size === scenarios.length, "unattributed output or missing frozen cases");
  const counts = groups.filter((group) => scenarios.some((item) => item.group === group))
    .map((group) => `${group} ${scenarios.filter((item) => item.group === group).length}`).join(", ");
  console.log(`${seen.size}/${scenarios.length} ${mode === "red" ? "expected MH1 signatures" : "named green passes"} (${counts})`);
}

// Also used for the negative QA with a mismatched recorded signature.
export function compareRed(capture: Capture): void {
  compare("red", capture, manifest.cases);
}

function main([mode, group, ...extra]: string[]): void {
  requireThat((mode === "red" && group === undefined || mode === "green" && (group === undefined || groups.includes(group))) &&
    extra.length === 0, "usage: bun scripts/bug-fix/frozen/run.ts red | green [admission|selection|review]");
  const root = mkdtempSync(join(tmpdir(), "frozen-closure-"));
  try {
    const scenarios = manifest.cases.filter((item) => group === undefined || item.group === group);
    materialize(join(root, "project"), mode as Mode);
    const capture = captureBun(root, scenarios, group);
    if (mode === "red") compareRed(capture);
    else compare("green", capture, scenarios);
  } finally {
    rmSync(root, { recursive: true });
  }
}

if (import.meta.main) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
