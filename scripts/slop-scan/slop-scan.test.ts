/**
 * Tests slop-scan.ts against disposable git projects: each holds a plan, a
 * baseline from capture-build-state.ts, and a build file, and then changes.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { scan as scanExport } from "../../skills/planning/plan-builder/scripts/slop-scan.ts";

setDefaultTimeout(60_000);

const repo = join(import.meta.dir, "../..");
const SCAN = join(repo, "skills/planning/plan-builder/scripts/slop-scan.ts");
const CAPTURE = join(repo, "skills/planning/plan-builder/scripts/capture-build-state.ts");
const STEM = "2026-12-01-fixture";
const PLAN = `docs/plans/${STEM}/${STEM}.md`;
const BUILD = `docs/plans/${STEM}/${STEM}.build.md`;
const RUN = "silly-skills/plan-builds/run";
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const PRINT = ["console", "log"].join(".");
const APP = ["export function start(name: string): string {", "  return name;", "}"];

type Ref = { snapshot: string; manifestSha256: string; stateDigest: string };

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

const text = (...lines: string[]): string => `${lines.join("\n")}\n`;

function git(root: string, ...args: string[]): string {
  const p = spawnSync("git", args, { cwd: root, env: ENV, encoding: "utf8" });
  if (p.status !== 0) throw new Error(`git ${args.join(" ")}: ${p.stderr}`);
  return p.stdout.trim();
}

function put(root: string, path: string, content: string | Buffer): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

function capture(root: string, label: string, carry: Ref[] = [], include: string[] = []): Ref {
  const args = [CAPTURE, PLAN, "--root", root, "--output", `${RUN}/${label}`, "--run-id", "run", ...carry.flatMap((c) => ["--carry", c.snapshot]), ...include.flatMap((i) => ["--include", i])];
  const p = spawnSync("bun", args, { cwd: root, env: ENV, encoding: "utf8" });
  if (p.status !== 0) throw new Error(`capture: ${p.stdout}${p.stderr}`);
  const out = JSON.parse(p.stdout);
  return { snapshot: out.snapshot, manifestSha256: out.manifestSha256, stateDigest: out.stateDigest };
}

function writeBuild(root: string, baseline: Ref, receipts: unknown[] = []): void {
  const record = { schemaVersion: 2, runId: "run", runDir: RUN, baseline, receipts };
  put(root, BUILD, `# Build: fixture\n\n\`\`\`json\n${JSON.stringify(record, null, 2)}\n\`\`\`\n`);
}

function project(files: Record<string, string | Buffer> = {}, include: string[] = []): { root: string; baseline: Ref } {
  const root = mkdtempSync(join(tmpdir(), "slop-scan-"));
  dirs.push(root);
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.name", "Fixture");
  git(root, "config", "user.email", "fixture@example.com");
  put(root, PLAN, text("---", "title: fixture", "---", "", "# Fixture"));
  for (const [path, content] of Object.entries(files)) put(root, path, content);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "chore(fixture): start");
  const baseline = capture(root, "baseline", [], include);
  writeBuild(root, baseline);
  return { root, baseline };
}

function scan(root: string, ...args: string[]): { code: number; out: string[] } {
  const p = spawnSync("bun", [SCAN, PLAN, "--root", root, ...args], { cwd: root, env: ENV, encoding: "utf8" });
  return { code: p.status ?? -1, out: `${p.stdout}${p.stderr}`.split("\n").filter((l) => l !== "") };
}

const hits = (out: string[]): string[] => out.flatMap((l) => /^(.+?:\d+) (\S+) — /.exec(l)?.slice(1, 3).join(" ") ?? []);

function chain(root: string, message: string, ...flags: string[]): { code: number; out: string; moved: boolean } {
  git(root, "add", "-A");
  const before = git(root, "rev-parse", "HEAD");
  const script = 'bun "$SCAN" "$PLAN" --root . --message "$MSG" $FLAGS && git commit -q -m "$MSG"';
  const p = spawnSync("sh", ["-c", script], { cwd: root, env: { ...ENV, SCAN, PLAN, MSG: message, FLAGS: flags.join(" ") }, encoding: "utf8" });
  return { code: p.status ?? -1, out: `${p.stdout}${p.stderr}`, moved: git(root, "rev-parse", "HEAD") !== before };
}

function hook(root: string, name: string, body: string): void {
  put(root, `.git/hooks/${name}`, text("#!/bin/sh", body, "exit 1"));
  chmodSync(join(root, `.git/hooks/${name}`), 0o755);
}

describe("slop-scan", () => {
  test("--help prints the usage and exits 0", () => {
    const p = spawnSync("bun", [SCAN, "--help"], { encoding: "utf8" });
    expect(p.status).toBe(0);
    expect(p.stdout.startsWith("Usage: slop-scan")).toBe(true);
  });

  test("a clean change prints one line", () => {
    const { root } = project({ "src/app.ts": text(...APP) });
    put(root, "src/app.ts", text(...APP, "export const a = 1;", "export const b = 2;"));
    expect(scan(root)).toEqual({ code: 0, out: ["slop: clean — 2 changed lines, 1 files"] });
  });

  test("a narrating comment and a debugger line are hits, and --keep keeps them", () => {
    const { root } = project({ "src/app.ts": text(...APP) });
    put(root, "src/app.ts", text(...APP, "// Added validation", "debugger;"));
    const r = scan(root);
    expect(r.code).toBe(1);
    expect(hits(r.out)).toEqual(["src/app.ts:4 narration", "src/app.ts:5 debug"]);
    expect(r.out.filter((l) => l.includes("narration")).length).toBe(1);
    expect(r.out.filter((l) => l.includes("debug")).length).toBe(1);
    expect(r.out.slice(2)).toEqual(["slop: 2 changed lines, 1 files", expect.stringContaining("fix these and run the command again; after one fix round, add --keep")]);
    const kept = scan(root, "--keep");
    expect(kept.code).toBe(0);
    expect(hits(kept.out)).toEqual(["src/app.ts:4 narration", "src/app.ts:5 debug"]);
  });

  test("prints at most 12 hit lines, then a count of the rest", () => {
    const { root } = project({ "src/app.ts": text(...APP) });
    put(root, "src/app.ts", text(...APP, ...Array.from({ length: 14 }, () => "debugger;")));
    const r = scan(root);
    expect(r.code).toBe(1);
    expect(hits(r.out).length).toBe(12);
    expect(r.out[12]).toBe("and 2 more");
    expect(r.out[13]).toBe("slop: 14 changed lines, 1 files");
  });

  test("env and key files are left out of every output", () => {
    const { root } = project({ ".env": "OTHER=1\n", ".env.local": "A=1\n", ".env.example": "OTHER=\n", "certs/site.pem": "a\n", "src/app.ts": text(...APP) });
    put(root, ".env", "SENTINEL_WORD=1\n");
    put(root, ".env.local", "SENTINEL_WORD=2\n");
    put(root, "certs/site.pem", "SENTINEL_WORD\n");
    put(root, ".env.example", text("OTHER=", "NAME="));
    for (const args of [[], ["--build"], ["--build", "--diff"], ["--message", "feat(app): add the name"]]) {
      const r = scan(root, ...args);
      expect(r.code).toBe(0);
      expect(r.out.join("\n")).not.toContain("SENTINEL_WORD");
    }
    expect(scan(root).out).toEqual(["slop: clean — 1 changed lines, 1 files"]);
    const diff = scan(root, "--build", "--diff").out;
    expect(diff).toContain("diff -- .env.example");
    expect(diff.filter((l) => l.startsWith("diff -- "))).toEqual(["diff -- .env.example"]);
  });

  test("a scan that cannot run: exit 2 by itself, one line and exit 0 with --message", () => {
    const { root, baseline } = project({ "src/app.ts": text(...APP) });
    writeBuild(root, { ...baseline, manifestSha256: "0".repeat(64) });
    expect(scan(root).code).toBe(2);
    rmSync(join(root, BUILD));
    expect(scan(root).code).toBe(2);
    const r = scan(root, "--message", "release candidate");
    expect(r.code).toBe(0);
    expect(r.out.length).toBe(1);
    expect(r.out[0].startsWith("slop: not run — ")).toBe(true);
    expect(scan(root, "--diff").code).toBe(2);
  });

  test("comment-share: more new comments than the baseline share allows", () => {
    const { root } = project({ "src/app.ts": text(...APP) });
    const pairs = Array.from({ length: 5 }, (_, i) => [`// keeps value ${i} as given`, `export const v${i} = ${i};`]).flat();
    put(root, "src/app.ts", text(...APP, ...pairs));
    expect(hits(scan(root).out)).toEqual(["src/app.ts:8 comment-share"]);
    put(root, "src/app.ts", text(...APP, ...pairs.slice(0, 4), "export const v2 = 2;"));
    expect(scan(root).code).toBe(0);
  });

  test("narration: a comment that tells the change", () => {
    const { root } = project({ "src/app.ts": text(...APP) });
    put(root, "src/app.ts", text(...APP, "// Now uses the cache", "export const a = 1;"));
    expect(hits(scan(root).out)).toEqual(["src/app.ts:4 narration"]);
    put(root, "src/app.ts", text(...APP, "// Validates the input", "export const a = 1;"));
    expect(scan(root).code).toBe(0);
  });

  test("suppression: a directive needs three words of reason or a comment above", () => {
    const { root } = project({ "src/app.ts": text(...APP), "tool.py": "x = 1\n", "lib.rs": "fn main() {}\n" });
    put(root, "src/app.ts", text(...APP, "// @ts-ignore", "export const n: number = start as never;"));
    put(root, "tool.py", text("x = 1", "y = 2  # noqa: E501"));
    put(root, "lib.rs", text("fn main() {}", "#[allow(dead_code)]", "fn spare() {}"));
    expect(hits(scan(root).out)).toEqual(["lib.rs:2 suppression", "src/app.ts:4 suppression", "tool.py:2 suppression"]);
    put(root, "src/app.ts", text(...APP, "// @ts-expect-error the fixture passes a function on purpose", "export const n: number = start;", "// the value comes from an old api", "// @ts-ignore", "export const m: number = start;"));
    put(root, "tool.py", text("x = 1", "y = 2  # noqa: E501 the line holds a long url"));
    put(root, "lib.rs", text("fn main() {}", "#[allow(dead_code)] // kept for the next release", "fn spare() {}"));
    expect(scan(root)).toEqual({ code: 0, out: [expect.stringMatching(/^slop: clean — /)] });
  });

  test("commit-message: the subject form, the body, and emoji; never kept", () => {
    const { root } = project({ "src/app.ts": text(...APP) });
    put(root, "src/app.ts", text(...APP, "export const a = 1;"));
    const bad = scan(root, "--message", "release candidate");
    expect(bad.code).toBe(1);
    expect(hits(bad.out)).toEqual(["commit message:1 commit-message"]);
    expect(bad.out.at(-1)).toBe("slop: rewrite the message; it cannot be kept.");
    expect(scan(root, "--message", "release candidate", "--keep").code).toBe(1);
    expect(hits(scan(root, "--message", "feat(app): x\n\na\nb\nc\nd").out)).toEqual(["commit message:6 commit-message"]);
    expect(hits(scan(root, "--message", `feat(app): ${"x".repeat(70)}`).out)).toEqual(["commit message:1 commit-message"]);
    expect(hits(scan(root, "--message", "feat(app): ship it 🚀").out)).toEqual(["commit message:1 emoji"]);
    expect(scan(root, "--message", "feat(app): add the greeting")).toEqual({ code: 0, out: ["slop: clean — 1 changed lines, 1 files"] });
  });

  test("emoji: in a comment or a heading, not the copyright sign, not where the base had one", () => {
    const { root } = project({ "src/app.ts": text(...APP), "README.md": text("# Fixture"), "src/old.ts": text("// launch 🚀", "export const a = 1;") });
    put(root, "src/app.ts", text(...APP, "// ship it 🚀", "export const a = 1;", "// ©️ 2026 Fixture", "export const b = 1;"));
    put(root, "README.md", text("# Fixture", "", "## Ship 🚀"));
    expect(hits(scan(root).out)).toEqual(["README.md:3 emoji", "src/app.ts:4 emoji", "src/app.ts:6 emoji"]);
    put(root, "src/app.ts", text(...APP, "// © 2026 Fixture", "export const a = '🚀';"));
    put(root, "README.md", text("# Fixture", "", "## Notes ©", "", "© Fixture — CC BY-ND 4.0. 🚀"));
    put(root, "src/old.ts", text("// launch 🚀", "// ready ✅", "export const a = 1;"));
    expect(scan(root).code).toBe(0);
  });

  test("debug: a debugger or breakpoint call, and a print in a file that had none", () => {
    const { root } = project({ "src/app.ts": text(...APP), "src/log.ts": text(`${PRINT}("start");`), "tool.py": "x = 1\n" });
    put(root, "src/app.ts", text(...APP, `${PRINT}("x");`));
    put(root, "tool.py", text("x = 1", "breakpoint()"));
    expect(hits(scan(root).out)).toEqual(["src/app.ts:4 debug", "tool.py:2 debug"]);
    put(root, "src/app.ts", text(...APP));
    put(root, "tool.py", "x = 1\n");
    put(root, "src/log.ts", text(`${PRINT}("start");`, `${PRINT}("stop");`));
    expect(scan(root).code).toBe(0);
  });

  test("dead-code: two or more comment lines in a row that read as code", () => {
    const { root } = project({ "src/app.ts": text(...APP) });
    put(root, "src/app.ts", text(...APP, "// const x = 1;", "// return x;", "export const a = 1;"));
    expect(hits(scan(root).out)).toEqual(["src/app.ts:4 dead-code"]);
    put(root, "src/app.ts", text(...APP, "// const x = 1;", "export const a = 1;"));
    expect(scan(root).code).toBe(0);
  });

  test("a change that only removes lines is clean", () => {
    const { root } = project({ "src/app.ts": text(...APP, "export const a = 1;", "export const b = 2;") });
    put(root, "src/app.ts", text(...APP));
    expect(scan(root)).toEqual({ code: 0, out: ["slop: clean — 2 changed lines, 1 files"] });
  });

  test("a new file follows the files of its extension in its directory, or 10% with none", () => {
    const neighbour = text("// names the first value", `${PRINT}("a");`, "// names the second value", "export const b = 1;");
    const { root } = project({ "src/a.ts": neighbour });
    const fresh = text("// one", "export const a = 1;", "// two", "export const b = 1;", "// three", "export const c = 1;", "// four", `${PRINT}("d");`);
    put(root, "src/b.ts", fresh);
    expect(scan(root).code).toBe(0);
    put(root, "lib/b.ts", fresh);
    expect(hits(scan(root).out)).toEqual(["lib/b.ts:7 comment-share", "lib/b.ts:8 debug"]);
  });

  test("lockfiles and binary files are left out", () => {
    const { root } = project({ "pnpm-lock.yaml": "a: 1\n", "bun.lock": "{}\n", "logo.png": Buffer.from([0x89, 0x50, 0, 1, 2, 0]) });
    put(root, "pnpm-lock.yaml", text("a: 1", "# Added validation"));
    put(root, "bun.lock", "{ }\n");
    put(root, "logo.png", Buffer.from([0x89, 0x50, 0, 3, 4, 0, 5]));
    expect(scan(root)).toEqual({ code: 0, out: ["slop: clean — 0 changed lines, 0 files"] });
  });

  test("a changed config file is scanned like any other file", () => {
    const { root } = project({ "lefthook.yml": text("pre-commit:", "  commands: {}") });
    put(root, "lefthook.yml", text("pre-commit:", "  commands: {}", "# Added validation"));
    expect(hits(scan(root).out)).toEqual(["lefthook.yml:3 narration"]);
  });

  test("the base is the last pass receipt; --build scans from the baseline and lists kept hits", () => {
    const { root, baseline } = project({ "src/app.ts": text(...APP) });
    put(root, "src/app.ts", text(...APP, "debugger;"));
    const t1 = capture(root, "2-T1", [baseline]);
    const slop = { id: "slop", command: "slop-scan", exit: 0, expectedExit: 0, passed: true, observed: "1 kept; 1 changed lines, 1 files" };
    const pass = { seq: 2, todo: "T1", event: "pass", before: baseline, after: t1, checks: [slop], note: "the fixture keeps a debugger on purpose" };
    writeBuild(root, baseline, [pass]);
    expect(scan(root)).toEqual({ code: 0, out: ["slop: clean — 0 changed lines, 0 files"] });
    put(root, "src/app.ts", text(...APP, "debugger;", "// Added validation"));
    const half = capture(root, "3-T2", [baseline, t1]);
    writeBuild(root, baseline, [pass, { seq: 3, todo: "T2", event: "recovery", before: t1, after: half, checks: [], note: "half done" }]);
    expect(hits(scan(root).out)).toEqual(["src/app.ts:5 narration"]);
    const build = scan(root, "--build");
    expect(build.code).toBe(1);
    expect(hits(build.out)).toEqual(["src/app.ts:4 debug", "src/app.ts:5 narration"]);
    expect(build.out.at(-1)).toBe("kept T1: the fixture keeps a debugger on purpose");
    expect(scan(root, "--build", "--keep").code).toBe(0);
  });

  test("--build --diff cuts the build's diff at 1000 changed lines, the largest file first", () => {
    const { root } = project({ "src/app.ts": text(...APP) });
    put(root, "big.txt", text(...Array.from({ length: 1001 }, (_, i) => `line ${i}`)));
    put(root, "src/app.ts", text(...APP, "export const a = 1;"));
    const r = scan(root, "--build", "--diff");
    expect(r.code).toBe(0);
    expect(r.out[0]).toBe("diff -- big.txt");
    expect(r.out.filter((l) => l.startsWith("+")).length).toBe(1000);
    expect(r.out.slice(-2)).toEqual(["… 1 changed lines of big.txt left out", "1 files left out"]);
  });

  test("the exported scan returns the file hits, the counts, and the size", () => {
    const { root } = project({ "src/app.ts": text(...APP) });
    put(root, "src/app.ts", text(...APP, "debugger;"));
    const result = scanExport(PLAN, { root });
    expect(result.hits).toEqual([{ path: "src/app.ts", line: 4, signal: "debug", fix: "remove the debugger or breakpoint call" }]);
    expect([result.counts.debug, result.counts.narration]).toEqual([1, 0]);
    expect(result.size).toEqual({ lines: 1, files: 1, large: false });
    rmSync(join(root, BUILD));
    expect(() => scanExport(PLAN, { root })).toThrow("no build file");
  });

  test("a path under a directory replaced by a link reads as absent, in every output", () => {
    const { root } = project({ "lib/a.ts": text(...APP) });
    const outside = mkdtempSync(join(tmpdir(), "slop-outside-"));
    dirs.push(outside);
    put(outside, "a.ts", text(...APP, "// Added OUTSIDE_WORD"));
    rmSync(join(root, "lib"), { recursive: true });
    symlinkSync(outside, join(root, "lib"));
    for (const args of [[], ["--build"], ["--build", "--diff"], ["--message", "feat(app): move lib"]]) {
      expect(scan(root, ...args).out.join("\n")).not.toContain("OUTSIDE_WORD");
    }
    expect(scan(root)).toEqual({ code: 0, out: ["slop: clean — 3 changed lines, 1 files"] });
  });

  test("a last pass receipt with no after-snapshot: exit 2 by itself, not run with --message", () => {
    const { root, baseline } = project({ "src/app.ts": text(...APP) });
    put(root, "src/app.ts", text(...APP, "export const a = 1;"));
    writeBuild(root, baseline, [{ seq: 2, todo: "T1", event: "pass", before: baseline, after: null, checks: [], note: "" }]);
    expect(scan(root)).toEqual({ code: 2, out: ["error: the pass receipt seq 2 has no after-snapshot"] });
    expect(scan(root, "--message", "feat(app): add a value")).toEqual({ code: 0, out: ["slop: not run — the pass receipt seq 2 has no after-snapshot"] });
  });

  test("--build names a pass with no slop check, and reads kept hits only from passes and fixes", () => {
    const { root, baseline } = project({ "src/app.ts": text(...APP) });
    put(root, "src/app.ts", text(...APP, "export const a = 1;"));
    const t1 = capture(root, "2-T1", [baseline]);
    const slop = { id: "slop", command: "slop-scan", exit: 0, expectedExit: 0, passed: true, observed: "1 kept; 1 changed lines, 1 files" };
    writeBuild(root, baseline, [
      { seq: 2, todo: "T1", event: "pass", before: baseline, after: t1, checks: [], note: "" },
      { seq: 3, todo: "T2", event: "block", before: t1, after: t1, checks: [slop], note: "a block keeps nothing" },
    ]);
    expect(scan(root, "--build")).toEqual({
      code: 0,
      out: ["slop: clean — 1 changed lines, 1 files", "unchecked T1: its pass receipt, seq 2, has no slop check, so its hits are not known"],
    });
  });

  test("a file under an explicit include and a new empty file are counted", () => {
    const { root } = project({ ".gitignore": "generated/\n", "generated/keep.ts": text(...APP), "src/app.ts": text(...APP) }, ["generated"]);
    put(root, "generated/out.ts", text("export const a = 1;", "export const b = 2;"));
    put(root, "src/empty.ts", "");
    expect(scan(root)).toEqual({ code: 0, out: ["slop: clean — 2 changed lines, 2 files"] });
  });

  test("an added line that starts with ++ is a new line, not a file header", () => {
    const { root } = project({ "src/counter.ts": text("let count = 0;") });
    put(root, "src/counter.ts", text("let count = 0;", "++count;", "// Added validation"));
    expect(hits(scan(root).out)).toEqual(["src/counter.ts:3 narration"]);
  });

  test("a block comment opened after code is a comment, and the licence exemption ends with its header", () => {
    const { root } = project({ "src/app.ts": text(...APP), "src/head.ts": text("// SPDX-License-Identifier: MIT", "", ...APP) });
    put(root, "src/app.ts", text(...APP, "export const a = 1; /* the value", "   Added validation", "*/"));
    put(root, "src/head.ts", text("// SPDX-License-Identifier: MIT", "", "// Added validation", ...APP));
    put(root, "src/lic.ts", text("// Copyright 2026 Fixture", "// Changed terms apply; see the licence file", ...APP));
    expect(hits(scan(root).out)).toEqual(["src/app.ts:5 narration", "src/head.ts:3 narration"]);
  });

  test("suppression: an eslint rule list alone is no reason, a list with a reason after -- is", () => {
    const { root } = project({ "src/app.ts": text(...APP) });
    put(root, "src/app.ts", text(...APP, "// eslint-disable-next-line eqeqeq, curly, complexity", "export const a = 1;"));
    expect(hits(scan(root).out)).toEqual(["src/app.ts:4 suppression"]);
    put(root, "src/app.ts", text(...APP, "// eslint-disable-next-line eqeqeq, curly -- the input is trusted here", "export const a = 1;"));
    expect(scan(root).code).toBe(0);
  });

  test("dead-code: comment lines that open with a keyword of the language, with no closing mark", () => {
    const { root } = project({ "tool.py": text("def pick(items):", "    return items[0]") });
    put(root, "tool.py", text("def pick(items):", "    # return first", "    # return second", "    return items[0]"));
    expect(hits(scan(root).out)).toEqual(["tool.py:2 dead-code"]);
    put(root, "tool.py", text("def pick(items):", "    # Returns the first item", "    # of the list given.", "    return items[0]"));
    expect(scan(root).code).toBe(0);
  });

  test("comment-share multiplies the baseline share by every new line, blank ones included", () => {
    const { root } = project({ "src/app.ts": text("// names the start", "export const start = 1;") });
    const lines = (comments: number, blanks: number): string[] => {
      const out: string[] = [];
      for (let i = 0; i < comments; i++) out.push(`// keeps note ${i} here`, ...(i < blanks ? [""] : []));
      for (let i = comments; i < blanks; i++) out.push("");
      return out;
    };
    put(root, "src/app.ts", text("// names the start", "export const start = 1;", ...lines(8, 10)));
    expect(scan(root).code).toBe(0);
    put(root, "src/app.ts", text("// names the start", "export const start = 1;", ...lines(11, 7)));
    expect(scan(root).code).toBe(0);
    put(root, "src/app.ts", text("// names the start", "export const start = 1;", ...lines(12, 6)));
    expect(hits(scan(root).out)).toEqual(["src/app.ts:20 comment-share"]);
  });
});

describe("slop-scan chained to git commit", () => {
  test("a message hit with --keep holds the commit before the commit-msg hook runs", () => {
    const { root } = project({ "src/app.ts": text(...APP) });
    hook(root, "commit-msg", "echo HOOK RAN");
    put(root, "src/app.ts", text(...APP, "export const a = 1;"));
    const r = chain(root, "release candidate", "--keep");
    expect([r.code, r.moved]).toEqual([1, false]);
    expect(r.out).toContain("commit message:1 commit-message");
    expect(r.out).not.toContain("HOOK RAN");
  });

  test("a file hit holds the commit", () => {
    const { root } = project({ "src/app.ts": text(...APP) });
    put(root, "src/app.ts", text(...APP, "debugger;"));
    const r = chain(root, "feat(app): add a stop");
    expect([r.code, r.moved]).toEqual([1, false]);
  });

  test("a debugger in a one-line function holds the commit, a print inside a string does not", () => {
    const { root } = project({ "src/app.ts": text(...APP), "main.go": text("package main") });
    put(root, "src/app.ts", text(...APP, "export function stop(): void { debugger; }"));
    const held = chain(root, "feat(app): add a stop");
    expect([held.code, held.moved]).toEqual([1, false]);
    expect(held.out).toContain("src/app.ts:4 debug");
    put(root, "src/app.ts", text(...APP, `export const sample = "${PRINT}(value)";`));
    put(root, "main.go", text("package main", "", 'var sample = "fmt.Println(x)"'));
    const landed = chain(root, "feat(app): add the samples");
    expect([landed.code, landed.moved]).toEqual([0, true]);
  });

  test("a missing build file lets the commit land", () => {
    const { root } = project({ "src/app.ts": text(...APP) });
    rmSync(join(root, BUILD));
    put(root, "src/app.ts", text(...APP, "export const a = 1;"));
    const r = chain(root, "feat(app): add a value");
    expect([r.code, r.moved]).toEqual([0, true]);
    expect(r.out.startsWith("slop: not run — ")).toBe(true);
  });

  test("a clean scan in front of a failing pre-commit hook exits with git's status", () => {
    const { root } = project({ "src/app.ts": text(...APP) });
    hook(root, "pre-commit", "echo PRE-COMMIT FAILED");
    put(root, "src/app.ts", text(...APP, "export const a = 1;"));
    const r = chain(root, "feat(app): add a value");
    expect([r.code, r.moved]).toEqual([1, false]);
    expect(r.out).toContain("slop: clean");
    expect(r.out).toContain("PRE-COMMIT FAILED");
    expect(readFileSync(join(root, "src/app.ts"), "utf8")).toContain("export const a = 1;");
  });
});
