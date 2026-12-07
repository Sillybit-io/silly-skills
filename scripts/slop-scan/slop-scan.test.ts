/**
 * Tests slop-scan.ts against disposable git projects: each holds a plan, a
 * baseline from capture-build-state.ts, and a build file, and then changes.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { addedLines, isBinary, normal, readInside, scan as scanExport } from "../../skills/planning/plan-builder/scripts/slop-scan.ts";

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

  test("--build stops on a pass or a fix with no slop check, and reads kept hits only from passes and fixes", () => {
    const { root, baseline } = project({ "src/app.ts": text(...APP) });
    put(root, "src/app.ts", text(...APP, "export const a = 1;"));
    const t1 = capture(root, "2-T1", [baseline]);
    const slop = (observed: string) => ({ id: "slop", command: "slop-scan", exit: 0, expectedExit: 0, passed: true, observed });
    const pass = (checks: unknown[]) => ({ seq: 2, todo: "T1", event: "pass", before: baseline, after: t1, checks, note: "" });
    writeBuild(root, baseline, [pass([])]);
    expect(scan(root, "--build")).toEqual({ code: 2, out: ["error: the pass receipt seq 2 has no slop check"] });
    // Only --build reads the slop checks; the plain scan runs from the last after-snapshot.
    expect(scan(root)).toEqual({ code: 0, out: ["slop: clean — 0 changed lines, 0 files"] });
    writeBuild(root, baseline, [pass([slop("clean; 1 changed lines, 1 files")]), { seq: 3, todo: "F4", event: "fix", before: t1, after: t1, checks: [], note: "" }]);
    expect(scan(root, "--build")).toEqual({ code: 2, out: ["error: the fix receipt seq 3 has no slop check"] });
    writeBuild(root, baseline, [
      pass([slop("not run: git is missing")]),
      { seq: 3, todo: "T2", event: "block", before: t1, after: t1, checks: [slop("1 kept; 1 changed lines, 1 files")], note: "a block keeps nothing" },
      { seq: 4, todo: "T2", event: "recovery", before: t1, after: t1, checks: [], note: "a recovery has no slop check" },
    ]);
    expect(scan(root, "--build")).toEqual({ code: 0, out: ["slop: clean — 1 changed lines, 1 files"] });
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

describe("slop-scan reads only what it can show is in the project", () => {
  const unreadable = process.getuid?.() === 0;
  /** Makes a path unreadable for the test, and readable again before the project is removed. */
  const lock = (root: string, path: string): void => {
    chmodSync(join(root, path), 0o000);
    afterLocks.push(() => chmodSync(join(root, path), 0o755));
  };
  const afterLocks: (() => void)[] = [];
  afterEach(() => {
    while (afterLocks.length > 0) (afterLocks.pop() as () => void)();
  });

  test("a directory swapped for a link around the open is never read", () => {
    const { root } = project({ "lib/a.ts": text(...APP) });
    const outside = mkdtempSync(join(tmpdir(), "slop-outside-"));
    dirs.push(outside);
    put(outside, "a.ts", "OUTSIDE_WORD\n");
    const toLink = (): void => {
      renameSync(join(root, "lib"), join(root, "lib.real"));
      symlinkSync(outside, join(root, "lib"));
    };
    const back = (): void => {
      unlinkSync(join(root, "lib"));
      renameSync(join(root, "lib.real"), join(root, "lib"));
    };
    expect(readInside(root, "lib/a.ts")?.toString()).toBe(text(...APP));
    // Swapped before the open and back after it: the open file is not the one at the path.
    expect(() => readInside(root, "lib/a.ts", { beforeOpen: toLink, afterOpen: back })).toThrow("lib/a.ts changed while the scan read it");
    // Swapped before the open and left: a parent is a link when the open file is checked.
    expect(() => readInside(root, "lib/a.ts", { beforeOpen: toLink })).toThrow("lib/a.ts changed while the scan read it");
    back();
    // The file itself swapped for a link: the open does not follow it.
    const toFileLink = (): void => {
      renameSync(join(root, "lib/a.ts"), join(root, "lib/a.real"));
      symlinkSync(join(outside, "a.ts"), join(root, "lib/a.ts"));
    };
    expect(() => readInside(root, "lib/a.ts", { beforeOpen: toFileLink })).toThrow("cannot read lib/a.ts: ELOOP");
    unlinkSync(join(root, "lib/a.ts"));
    renameSync(join(root, "lib/a.real"), join(root, "lib/a.ts"));
    // An absent path and a path under a file read as absent.
    expect(readInside(root, "lib/none.ts")).toBe(null);
    expect(readInside(root, "lib/a.ts/x")).toBe(null);
  });

  test.skipIf(unreadable)("a file or directory it cannot read stops the scan: exit 2 by itself, not run with --message", () => {
    const { root } = project({ "src/app.ts": text(...APP), "src/old.ts": text(...APP), "src/gone.ts": text(...APP) });
    rmSync(join(root, "src/gone.ts"));
    expect(scan(root)).toEqual({ code: 0, out: ["slop: clean — 3 changed lines, 1 files"] });
    const cases: [string, () => void][] = [
      ["src/new.ts", () => {
        put(root, "src/new.ts", text("export const a = 1;"));
        lock(root, "src/new.ts");
      }],
      ["src/old.ts", () => {
        put(root, "src/old.ts", text(...APP, "export const a = 1;"));
        lock(root, "src/old.ts");
      }],
      ["src", () => lock(root, "src")],
      ["fresh", () => {
        put(root, "fresh/b.ts", text("export const b = 1;"));
        lock(root, "fresh");
      }],
    ];
    for (const [path, make] of cases) {
      make();
      const alone = scan(root);
      expect(alone.code).toBe(2);
      expect(alone.out[0]).toStartWith(`error: cannot read ${path}`);
      const guarded = scan(root, "--message", "feat(app): add a value");
      expect(guarded.code).toBe(0);
      expect(guarded.out).toEqual([expect.stringMatching(new RegExp(`^slop: not run — cannot read ${path}`))]);
      while (afterLocks.length > 0) (afterLocks.pop() as () => void)();
      rmSync(join(root, "src/new.ts"), { force: true });
      rmSync(join(root, "fresh"), { recursive: true, force: true });
      put(root, "src/old.ts", text(...APP));
    }
  });

  test("normal gives one spelling to a relative path and refuses one that leaves the project", () => {
    expect(["generated", "./generated", "generated/", "./generated/", "generated//", "a/./b", "."].map(normal)).toEqual(["generated", "generated", "generated", "generated", "generated", "a/b", ""]);
    expect(["../x", "a/../../x", "/etc", ".git/config", "./.git", "a\0b"].map(normal)).toEqual([null, null, null, null, null, null]);
  });

  test.each(["generated", "./generated", "generated/", "./generated/"])("an include spelled %p scans the same files once", (include) => {
    const { root } = project({ ".gitignore": "generated/\n", "generated/keep.ts": text(...APP), "src/app.ts": text(...APP) }, [include]);
    put(root, "generated/out.ts", text("export const a = 1;", "// Added validation"));
    expect(scan(root)).toEqual({ code: 1, out: ["generated/out.ts:2 narration — describe the code, not the change", "slop: 2 changed lines, 1 files", expect.stringMatching(/^slop: fix these/)] });
  });

  test("an include of a tracked directory adds no second copy of its files", () => {
    const { root } = project({ "src/app.ts": text(...APP) }, ["./src"]);
    put(root, "src/app.ts", text(...APP, "debugger;"));
    expect(scan(root)).toEqual({ code: 1, out: ["src/app.ts:4 debug — remove the debugger or breakpoint call", "slop: 1 changed lines, 1 files", expect.stringMatching(/^slop: fix these/)] });
  });

  test.each(["a/../../outside", "./.git"])("a snapshot that includes %p stops the scan", (include) => {
    const { root, baseline } = project({ "src/app.ts": text(...APP) });
    const path = join(root, ".git", baseline.snapshot, "manifest.json");
    const manifest = JSON.parse(readFileSync(path, "utf8"));
    manifest.includes = [include];
    const raw = `${JSON.stringify(manifest, null, 2)}\n`;
    writeFileSync(path, raw);
    writeBuild(root, { ...baseline, manifestSha256: createHash("sha256").update(raw).digest("hex") });
    expect(scan(root)).toEqual({ code: 2, out: [`error: the snapshot ${baseline.snapshot} includes ${JSON.stringify(include)}, which leaves the project`] });
  });
});

describe("slop-scan finds every added line of a hunk", () => {
  test.each([
    ["a replacement, a context line, and an addition", "@@ -2 +2,3 @@\n-a\n+b\n c\n+d\n", [2, 4]],
    ["a blank context line printed empty", "@@ -1,3 +1,4 @@\n-a\n+b\n\n+d\n x\n", [1, 3]],
    ["a no-newline note", "@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n\\ No newline at end of file\n", [1]],
    ["lines that start with ++ and --", "@@ -1,2 +1,2 @@\n--x\n+++y\n x2\n", [1]],
    ["two hunks", "@@ -1 +1 @@\n-a\n+b\n@@ -5,0 +6,2 @@\n+c\n+d\n", [1, 6, 7]],
  ])("%s", (_name, diff, lines) => {
    expect(addedLines(diff)).toEqual(lines);
  });

  test("git settings that join hunks or print blank context lines empty keep the line numbers", () => {
    const { root } = project({ "src/app.ts": text(...APP, "", "export const z = 0;") });
    git(root, "config", "diff.interHunkContext", "3");
    git(root, "config", "diff.suppressBlankEmpty", "true");
    put(root, "src/app.ts", text("export function start(name: string): string {", "  return name.trim();", "}", "// Added validation", "", "export const z = 0;", "// Now checks the name"));
    expect(hits(scan(root).out)).toEqual(["src/app.ts:4 narration", "src/app.ts:7 narration"]);
  });
});

describe("slop-scan tells string text from code", () => {
  const P = PRINT;
  test("text inside a string that spans lines is no code and no comment", () => {
    const { root } = project({ "src/app.ts": text(...APP), "tool.py": "x = 1\n", "main.go": text("package main"), "app.swift": text("let a = 1"), "lib.rs": text("fn main() {}") });
    put(root, "src/app.ts", text(...APP, "export const help = `", `  ${P}(value)`, "  // Added validation", "  debugger;", "`;", `export const quoted = 'it\\'s ${P}(x)';`));
    put(root, "tool.py", text("x = 1", 'HELP = """', "print(x)", "# Added validation", '"""', "NAME = f'{{print(x)}}'"));
    put(root, "main.go", text("package main", "", "var help = `", "fmt.Println(x)", "`"));
    put(root, "app.swift", text("let a = 1", 'let help = """', "print(x)", '"""'));
    put(root, "lib.rs", text("fn main() {}", 'const HELP: &str = r#"println!("x")"#;', 'const MORE: &str = "', 'println!("y")', '";'));
    expect(scan(root)).toEqual({ code: 0, out: [expect.stringMatching(/^slop: clean — /)] });
  });

  test("code interpolated into a string is code, on its line or across lines", () => {
    const { root } = project({ "src/app.ts": text(...APP), "tool.py": "x = 1\n", "app.swift": text("let a = 1"), "lib.rs": text("fn main() {}") });
    put(root, "src/app.ts", text(...APP, `export const a = \`\${${P}(1)}\`;`, "export const b = `x ${", `  ${P}(2)`, "} y`;", `export const c = \`\${\`\${${P}(3)}\`}\`;`));
    put(root, "tool.py", text("x = 1", "NAME = f'{print(x)}'"));
    put(root, "app.swift", text("let a = 1", 'let s = "\\(debugPrint(a))"'));
    put(root, "lib.rs", text("fn main() {}", "fn f<'a>(x: &'a str) { let q = '\"'; println!(\"{}\", x); }"));
    expect(hits(scan(root).out)).toEqual(["app.swift:2 debug", "lib.rs:2 debug", "src/app.ts:4 debug", "src/app.ts:6 debug", "src/app.ts:8 debug", "tool.py:2 debug"]);
  });
});

describe("slop-scan signals by the stated rules", () => {
  test("suppression: the rule list ends where the directive's syntax says", () => {
    const { root } = project({ "app.swift": text("let a = 1"), "src/app.ts": text(...APP), "tool.py": "x = 1\n" });
    put(root, "app.swift", text("let a = 1", "// swiftlint:disable colon comma todo", "let b = 2", "// swiftlint:disable:next line_length the value is fine", "let c = 3"));
    put(root, "src/app.ts", text(...APP, "// eslint-disable-next-line no-console because we log here", "export const a = 1;"));
    put(root, "tool.py", text("x = 1", "y = 2  # noqa: E501, W291", "z = 3  # noqa"));
    expect(hits(scan(root).out)).toEqual(["app.swift:2 suppression", "app.swift:4 suppression", "src/app.ts:4 suppression", "tool.py:2 suppression", "tool.py:3 suppression"]);
    put(root, "app.swift", text("let a = 1", "// swiftlint:disable colon comma todo - the generated table keeps its layout", "let b = 2", "// swiftlint:disable:next force_cast - the type is checked above", "let c = 3"));
    put(root, "src/app.ts", text(...APP, "// eslint-disable-next-line no-console -- the command prints its result", "export const a = 1;"));
    put(root, "tool.py", text("x = 1", "y = 2  # noqa: E501, W291 the line holds a long url", "z = 3  # noqa the url cannot wrap"));
    expect(scan(root)).toEqual({ code: 0, out: [expect.stringMatching(/^slop: clean — /)] });
  });

  test.each([
    ["src/a.ts", "// this.first = 1", "// this.second = 2"],
    ["src/a.ts", "// null", "// true"],
    ["main.go", "// map[string]int", "// chan int"],
    ["tool.py", "# not ready", "# and done"],
    ["app.swift", "// self.first = 1", "// try run()"],
    ["lib.rs", "// mut first", "// crate::run"],
    ["run.sh", "# in", "# select x"],
  ])("dead-code: %s comment lines that open with a keyword", (path, first, second) => {
    const { root } = project({ [path]: text("x") });
    put(root, path, text("x", first, second));
    expect(hits(scan(root).out)).toEqual([`${path}:2 dead-code`]);
  });

  test.each([
    ["src/a.ts", "// This first value", "// Then the second"],
    ["src/a.ts", "// thistle grows", "// nullable values"],
    ["tool.py", "# nothing here", "# android phones"],
    ["lib.rs", "// selfish code", "// crates are fine"],
  ])("dead-code: %s comment lines that only start like a keyword are prose", (path, first, second) => {
    const { root } = project({ [path]: text("x") });
    put(root, path, text("x", first, second));
    expect(scan(root).code).toBe(0);
  });

  test("emoji: every Markdown heading form, and no paragraph, code, or front matter", () => {
    const { root } = project({ "README.md": text("# Fixture") });
    put(root, "README.md", text("# Fixture", "", "Ship 🚀", "===", "", "Notes 🚀", "---", "", "   ## Indented 🚀", "", "## Closed 🚀 ##"));
    expect(hits(scan(root).out)).toEqual(["README.md:3 emoji", "README.md:6 emoji", "README.md:9 emoji", "README.md:11 emoji"]);
    put(
      root,
      "README.md",
      text("# Fixture", "", "A paragraph 🚀", "", "- item 🚀", "---", "", "    # code 🚀", "", "#Tag 🚀", "", "````", "```", "# fenced 🚀", "```", "````", "", "> quote 🚀", "---"),
    );
    expect(scan(root).code).toBe(0);
    const { root: other } = project({ "NOTES.md": text("---", "title: notes", "---", "", "# Notes") });
    put(other, "NOTES.md", text("---", "title: notes 🚀", "---", "", "# Notes"));
    expect(scan(other).code).toBe(0);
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

  test("a print as text in a multiline template lands; a print in a template expression holds the commit", () => {
    const { root } = project({ "src/app.ts": text(...APP) });
    put(root, "src/app.ts", text(...APP, "export const help = `", `  run ${PRINT}(value) to see it`, "`;"));
    const landed = chain(root, "feat(app): add the help text");
    expect([landed.code, landed.moved]).toEqual([0, true]);
    put(root, "src/app.ts", text(...APP, "export const help = `", `  run ${PRINT}(value) to see it`, "`;", `export const shown = \`\${${PRINT}("x")}\`;`));
    const held = chain(root, "feat(app): show the value");
    expect([held.code, held.moved]).toEqual([1, false]);
    expect(held.out).toContain("src/app.ts:7 debug");
  });

  test("a breakpoint call closed on the next line holds the commit; echo inside a shell string or here-document lands", () => {
    const { root } = project({ "tool.py": "x = 1\n", "run.sh": text("x=1") });
    put(root, "tool.py", text("x = 1", "breakpoint(", ")"));
    const held = chain(root, "feat(app): add a stop");
    expect([held.code, held.moved]).toEqual([1, false]);
    expect(held.out).toContain("tool.py:2 debug");
    put(root, "tool.py", "x = 1\n");
    put(root, "run.sh", text("x=1", 'HELP="', "echo example", '"', "cat <<EOF", "echo inside", "EOF"));
    const landed = chain(root, "feat(app): add the help text");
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

describe("slop-scan declines a read it cannot show is inside the project", () => {
  test("no kernel name for the open file stops the read; a wrong name is a change; the right name reads", () => {
    const { root } = project({ "lib/a.ts": text(...APP) });
    const none = (): string => {
      throw Object.assign(new Error("no /proc"), { code: "ENOENT" });
    };
    expect(() => readInside(root, "lib/a.ts", { fdName: none })).toThrow("cannot show that lib/a.ts is inside the project: ENOENT");
    expect(() => readInside(root, "lib/a.ts", { fdName: () => "/elsewhere/lib/a.ts" })).toThrow("lib/a.ts changed while the scan read it");
    expect(readInside(root, "lib/a.ts", { fdName: () => join(realpathSync(root), "lib/a.ts") })?.toString()).toBe(text(...APP));
  });
});

describe("slop-scan checks the build record before any --build output", () => {
  test("--build and --build --diff both stop on a pass with no slop check, and both run with one", () => {
    const { root, baseline } = project({ "src/app.ts": text(...APP) });
    put(root, "src/app.ts", text(...APP, "export const a = 1;"));
    const t1 = capture(root, "2-T1", [baseline]);
    const pass = (checks: unknown[]) => ({ seq: 2, todo: "T1", event: "pass", before: baseline, after: t1, checks, note: "" });
    writeBuild(root, baseline, [pass([])]);
    for (const args of [["--build"], ["--build", "--diff"], ["--build", "--keep"], ["--diff", "--build"]]) {
      expect(scan(root, ...args)).toEqual({ code: 2, out: ["error: the pass receipt seq 2 has no slop check"] });
    }
    writeBuild(root, baseline, [pass([{ id: "slop", command: "slop-scan", exit: 0, expectedExit: 0, passed: true, observed: "clean; 1 changed lines, 1 files" }])]);
    expect(scan(root, "--build").code).toBe(0);
    const diff = scan(root, "--build", "--diff");
    expect(diff.code).toBe(0);
    expect(diff.out[0]).toBe("diff -- src/app.ts");
  });
});

describe("slop-scan reads calls and strings across lines", () => {
  test.each([
    ["tool.py", "x = 1", ["breakpoint(", ")"], 2],
    ["tool.py", "x = 1", ["import pdb", "pdb.set_trace(", ")"], 3],
    ["src/a.ts", "export const x = 1;", ["console", '  .log("x");'], 2],
    ["src/a.ts", "export const x = 1;", ["export function f(): void {", "  debugger", "}"], 3],
    ["lib.rs", "fn main() {}", ["fn g() { dbg!", "(1); }"], 2],
    ["run.sh", "x=1", ["y=$((1 << x))", "echo done"], 3],
    ["run.sh", "x=1", ["cat <<-'END'", "\techo inside", "\tEND", "echo after"], 5],
  ])("debug: %s, a call that spans lines", (path, first, added, line) => {
    const { root } = project({ [path]: text(first) });
    put(root, path, text(first, ...added));
    expect(hits(scan(root).out)).toEqual([`${path}:${line} debug`]);
  });

  test.each([
    ["tool.py", "x = 1", ["self.breakpoint()", "breakpoint_count = (1)", "HELP = '''", "breakpoint(", "'''"]],
    ["run.sh", "x=1", ['HELP="', "echo example", '"']],
    ["run.sh", "x=1", ["HELP='", "printf example", "'"]],
    ["run.sh", "x=1", ["HELP=$'it\\'s", "echo example'"]],
    ["run.sh", "x=1", ["cat <<EOF", "echo inside", "EOF", 'cat <<"END" > out.txt', "printf inside", "END"]],
  ])("debug: %s, text across lines is no call", (path, first, added) => {
    const { root } = project({ [path]: text(first) });
    put(root, path, text(first, ...added));
    expect(scan(root)).toEqual({ code: 0, out: [expect.stringMatching(/^slop: clean — /)] });
  });
});

describe("slop-scan reads a directive only where its tool does", () => {
  test("suppression: a Rust allow attribute takes its reason from reason = \"...\", on one line or several", () => {
    const { root } = project({ "lib.rs": text("fn main() {}") });
    const ok = [
      '#[allow(dead_code, reason = "used by integration tests")]',
      "fn a() {}",
      "#[allow(",
      "    unused_variables,",
      '    reason = "the fixture keeps the name"',
      ")]",
      "fn b() {}",
      '#[allow(dead_code, reason = r#"kept for "the" next release"#)]',
      "fn c() {}",
    ];
    put(root, "lib.rs", text("fn main() {}", ...ok));
    expect(scan(root)).toEqual({ code: 0, out: [expect.stringMatching(/^slop: clean — /)] });
    put(root, "lib.rs", text("fn main() {}", '#[allow(dead_code, reason = "tests")]', "fn a() {}", "#[allow(", "    dead_code,", ")]", "fn b() {}"));
    expect(hits(scan(root).out)).toEqual(["lib.rs:2 suppression", "lib.rs:4 suppression"]);
  });

  test("suppression: a directive counts where a comment begins, not inside prose", () => {
    const { root } = project({ "src/app.ts": text(...APP), "tool.py": "x = 1\n", "app.swift": text("let a = 1") });
    put(root, "src/app.ts", text(...APP, "// Added documentation about eslint-disable", "export const a = 1;", "// see the eslint-disable-next-line notes", "export const b = 1;"));
    put(root, "tool.py", text("x = 1", "# the noqa marker is documented here", "y = 2"));
    put(root, "app.swift", text("let a = 1", "// the docs mention swiftlint:disable here", "let b = 2"));
    expect(hits(scan(root).out)).toEqual(["src/app.ts:4 narration"]);
    put(root, "src/app.ts", text(...APP, "export const a = 1; /* eslint-disable-line */", "/*", "  eslint-disable no-console", "*/", "export const b = 1;"));
    put(root, "tool.py", text("x = 1", "y = 2  # a long url  # noqa", "z = 3  # type: ignore"));
    put(root, "app.swift", text("let a = 1", "let b = 2 // swiftlint:disable:this force_cast"));
    expect(hits(scan(root).out)).toEqual(["app.swift:2 suppression", "src/app.ts:4 suppression", "src/app.ts:6 suppression", "tool.py:2 suppression", "tool.py:3 suppression"]);
  });
});

describe("slop-scan keywords follow each language's spelling", () => {
  test.each([
    ["tool.py", "# True and enabled", "# False or ready"],
    ["tool.py", "# None if empty", "# return value"],
    ["app.swift", "// Self.shared.start", "// Any value"],
    ["lib.rs", "// Self::new", "// Self { first }"],
  ])("dead-code: %s comment lines that open with a capitalised keyword", (path, first, second) => {
    const { root } = project({ [path]: text("x") });
    put(root, path, text("x", first, second));
    expect(hits(scan(root).out)).toEqual([`${path}:2 dead-code`]);
  });

  test.each([
    ["tool.py", "# Nonetheless the value", "# Truthy values pass"],
    ["tool.py", "# true and enabled", "# false or ready"],
    ["app.swift", "// Anything goes here", "// Selfie mode works"],
    ["lib.rs", "// Selfish code", "// SELF is not a keyword"],
  ])("dead-code: %s comment lines whose first word is no keyword as spelled", (path, first, second) => {
    const { root } = project({ [path]: text("x") });
    put(root, path, text("x", first, second));
    expect(scan(root).code).toBe(0);
  });
});

describe("slop-scan finds headings inside Markdown containers", () => {
  test("emoji: a heading in a block quote or a list item, and a fence that ends with its quote", () => {
    const { root } = project({ "README.md": text("# Fixture") });
    put(root, "README.md", text("# Fixture", "", "> ## Quoted heading 🚀", "", "> > # Deep 🚀", "", "- ## Item heading 🚀", "", "1. # Numbered 🚀", "", "> Quoted 🚀", "> ===", "", "> ```", "# After the quote 🚀"));
    expect(hits(scan(root).out)).toEqual(["README.md:3 emoji", "README.md:5 emoji", "README.md:7 emoji", "README.md:9 emoji", "README.md:11 emoji", "README.md:15 emoji"]);
  });

  test("emoji: quoted or listed prose is no heading", () => {
    const { root } = project({ "README.md": text("# Fixture") });
    put(
      root,
      "README.md",
      text("# Fixture", "", "> Quoted prose 🚀", "", "> quote 🚀", "---", "", "- item 🚀", "- ===", "", "> quote", "lazy 🚀", "===", "", "> ```", "> # fenced 🚀", "> ```", "", "* * *", "> - item 🚀", "> ---"),
    );
    expect(scan(root)).toEqual({ code: 0, out: [expect.stringMatching(/^slop: clean — /)] });
  });
});

describe("slop-scan leaves binary files out wherever it profiles bytes", () => {
  const binary = Buffer.concat([Buffer.from(`${PRINT}("x");\n// one\n// two\n// three\n`), Buffer.from([0, 1, 2])]);

  test("a new file whose only neighbour is binary takes no print from it; a text neighbour's print counts", () => {
    const { root } = project({ "src/bin.ts": binary });
    put(root, "src/new.ts", text(`${PRINT}("start");`));
    expect(hits(scan(root).out)).toEqual(["src/new.ts:1 debug"]);
    const { root: other } = project({ "src/bin.ts": binary, "src/log.ts": text(`${PRINT}("ready");`) });
    put(other, "src/new.ts", text(`${PRINT}("start");`));
    expect(scan(other).code).toBe(0);
  });

  test("a file that was binary at the baseline takes the share of its neighbours, not of its bytes", () => {
    const { root, baseline } = project({ "src/data.ts": binary });
    put(root, "src/data.ts", text("export const a = 1;"));
    const t1 = capture(root, "2-T1", [baseline]);
    const slop = { id: "slop", command: "slop-scan", exit: 0, expectedExit: 0, passed: true, observed: "clean; 1 changed lines, 1 files" };
    writeBuild(root, baseline, [{ seq: 2, todo: "T1", event: "pass", before: baseline, after: t1, checks: [slop], note: "" }]);
    put(root, "src/data.ts", text("export const a = 1;", "// keeps one", "// keeps two", "// keeps three", "// keeps four"));
    expect(hits(scan(root).out)).toEqual(["src/data.ts:5 comment-share"]);
  });

  test("isBinary is git's test: a NUL in the first 8000 bytes", () => {
    expect([isBinary(Buffer.from("text\n")), isBinary(binary), isBinary(Buffer.concat([Buffer.alloc(8000, 97), Buffer.from([0])]))]).toEqual([false, true, false]);
  });
});

describe("slop-scan reports a debug call, not a declaration or display text", () => {
  const clean = (root: string): void => expect(scan(root)).toEqual({ code: 0, out: [expect.stringMatching(/^slop: clean — /)] });

  test.each([
    ["tool.py", "x = 1", ["def breakpoint():", "    return None", "async def print(value):", "    return value"]],
    ["main.go", "package main", ["func print(v any) {}", "func (r *R) println(v any) {}"]],
    ["app.swift", "let a = 1", ["func print(_ value: Any) {}", "func dump(_ value: Any) {}"]],
    ["run.sh", "x=1", ["echo() { :; }", "function printf { :; }", "printf_all=1"]],
    ["src/app.tsx", "export const a = 1;", ["export const Help = () => (", "  <code>", `    ${PRINT}(value)`, "  </code>", ");", `export const Tip = () => <p>run ${PRINT}(value) first</p>;`]],
    ["src/app.jsx", "export const a = 1;", ["export function Help() {", `  return <pre className="x">{"a"} ${PRINT}(value)</pre>;`, "}"]],
    ["README.md", "# Fixture", ["", "Run `console.log(value)` to see it.", "", "    console.log(value)"]],
    ["page.html", "<p>x</p>", [`<p>${PRINT}(value)</p>`]],
  ])("debug: %s, a declaration or display text is clean", (path, first, added) => {
    const { root } = project({ [path]: text(first) });
    put(root, path, text(first, ...added));
    clean(root);
  });

  test.each([
    ["tool.py", "x = 1", ["def stop():", "    breakpoint()"], 3],
    ["main.go", "package main", ["func run() { print(1) }"], 2],
    ["src/app.tsx", "export const a = 1;", [`export const B = () => <button onClick={() => ${PRINT}("x")}>go</button>;`], 2],
    ["src/app.tsx", "export const a = 1;", ["export const L = () => (", "  <ul>", `    {[1].map((n) => <li key={n}>{${PRINT}(n)}</li>)}`, "  </ul>", ");"], 4],
    ["src/app.tsx", "export const a = 1;", ["export const id = <T,>(x: T): T => x;", `${PRINT}("after a type parameter")`], 3],
    ["run.sh", "x=1", ['if true; then printf "%s" ready; fi'], 2],
    ["run.sh", "x=1", ["true && echo ok", "false || printf x", "ls | echo"], 2],
    ["run.sh", "x=1", ["for f in a; do echo $f; done"], 2],
    ["run.sh", "x=1", ["( echo sub )", "{ echo group; }"], 2],
    ["run.sh", "x=1", ["case $x in", "  1) echo one ;;", "esac"], 3],
  ])("debug: %s, a call is a hit", (path, first, added, line) => {
    const { root } = project({ [path]: text(first) });
    put(root, path, text(first, ...added));
    expect(hits(scan(root).out)[0]).toBe(`${path}:${line} debug`);
  });

  test("commit form: a declaration and JSX text land; a print after a shell keyword holds the commit", () => {
    const { root } = project({ "tool.py": "x = 1\n", "src/app.tsx": text("export const a = 1;"), "run.sh": text("x=1") });
    put(root, "tool.py", text("x = 1", "def breakpoint():", "    return None"));
    put(root, "src/app.tsx", text("export const a = 1;", `export const C = () => <code>${PRINT}(value)</code>;`));
    const landed = chain(root, "feat(app): add the samples");
    expect([landed.code, landed.moved]).toEqual([0, true]);
    put(root, "run.sh", text("x=1", 'if true; then printf "%s" ready; fi'));
    const held = chain(root, "feat(app): print when ready");
    expect([held.code, held.moved]).toEqual([1, false]);
    expect(held.out).toContain("run.sh:2 debug");
  });
});

describe("slop-scan finds a suppression at its language's comment boundary", () => {
  test("suppression: a Rust inner attribute on line 1 is no shebang; a reason keeps it clean", () => {
    const { root } = project({ "lib.rs": text("fn main() {}") });
    put(root, "lib.rs", text("#![allow(dead_code)]", "fn main() {}"));
    expect(hits(scan(root).out)).toEqual(["lib.rs:1 suppression"]);
    put(root, "lib.rs", text('#![allow(dead_code, reason = "kept for tests")]', "fn main() {}"));
    expect(scan(root).code).toBe(0);
    put(root, "lib.rs", text("#![allow(dead_code)] // kept for the tests", "fn main() {}"));
    expect(scan(root).code).toBe(0);
  });

  test("a shebang is #! and a path or a program name on line 1 of a script; it is no comment", () => {
    const { root } = project({ "tool.py": "x = 1\n", "run.sh": text("x=1"), "src/cli.ts": text("export const a = 1;") });
    put(root, "tool.py", text("#!/usr/bin/env python3", "x = 1"));
    put(root, "run.sh", text("#! /bin/sh", "x=1"));
    put(root, "src/cli.ts", text("#!/usr/bin/env bun", "export const a = 1;"));
    expect(scan(root)).toEqual({ code: 0, out: [expect.stringMatching(/^slop: clean — /)] });
  });

  test("suppression: Python's # opens a comment anywhere outside a string; shell's only at a word start", () => {
    const { root } = project({ "tool.py": "x = 1\n", "run.sh": text("x=1"), "conf.toml": text("a = 1") });
    put(root, "tool.py", text("x = 1", "x += 1# noqa", "y = 2;# type: ignore"));
    expect(hits(scan(root).out)).toEqual(["tool.py:2 suppression", "tool.py:3 suppression"]);
    put(root, "tool.py", text("x = 1", 'x += 1# noqa: E501 the url cannot wrap', 'y = "a# noqa"'));
    put(root, "run.sh", text("x=1", "y=a# ast-grep-ignore", "n=${#x}"));
    expect(scan(root)).toEqual({ code: 0, out: [expect.stringMatching(/^slop: clean — /)] });
    put(root, "run.sh", text("x=1", "true;# ast-grep-ignore"));
    put(root, "conf.toml", text("a = 1", "b = 2# ast-grep-ignore"));
    expect(hits(scan(root).out)).toEqual(["conf.toml:2 suppression", "run.sh:2 suppression"]);
  });
});

describe("slop-scan gives TypeScript its own keywords", () => {
  test.each([
    ["src/a.ts", "// abstract parse(): string", "// abstract visit(): string"],
    ["src/a.ts", "// declare const x: number", "// readonly name: string"],
    ["src/a.tsx", "// namespace Shapes", "// type Point = Pair"],
    ["src/a.mts", "// override run(): void", "// keyof Shape"],
    ["app.swift", "// final class Store", "// lazy var cache = Cache"],
    ["lib.rs", "// macro_rules! twice", "// union Bits"],
    ["tool.py", "# match command", "# case 'go'"],
    ["run.sh", "# declare -a list", "# readonly name"],
    ["style.css", "/* @layer base */", "/* @font-face */"],
  ])("dead-code: %s comment lines that open with a keyword of the language", (path, first, second) => {
    const { root } = project({ [path]: text("x") });
    put(root, path, text("x", first, second));
    expect(hits(scan(root).out)).toEqual([`${path}:2 dead-code`]);
  });

  test.each([
    ["src/a.js", "// abstract parse(): string", "// abstract visit(): string"],
    ["src/a.js", "// type the name here", "// declare the value"],
    ["src/a.mjs", "// readonly views stay", "// namespace rules differ"],
  ])("dead-code: %s, TypeScript's words are no JavaScript keywords", (path, first, second) => {
    const { root } = project({ [path]: text("x") });
    put(root, path, text("x", first, second));
    expect(scan(root).code).toBe(0);
  });
});

describe("slop-scan carries Markdown containers across continuation lines", () => {
  test("emoji: a setext or ATX heading on a continuation line of a list item or block quote", () => {
    const { root } = project({ "README.md": text("# Fixture") });
    put(
      root,
      "README.md",
      text("# Fixture", "", "- Ship 🚀", "  ===", "", "10. item", "", "    # Wide 🚀", "", "- > Quoted 🚀", "  > ---", "", "> - Nested 🚀", ">   ===", "", "-\tTabbed 🚀", "\t==="),
    );
    expect(hits(scan(root).out)).toEqual(["README.md:3 emoji", "README.md:8 emoji", "README.md:10 emoji", "README.md:13 emoji", "README.md:16 emoji"]);
  });

  test("emoji: a lazy line, a new item, or code in an item is no heading", () => {
    const { root } = project({ "README.md": text("# Fixture") });
    put(root, "README.md", text("# Fixture", "", "- item 🚀", "- ===", "", "- Ship 🚀", "===", "", "- item", "", "      # code 🚀", "", "> - Nested 🚀", "> ==="));
    expect(scan(root)).toEqual({ code: 0, out: [expect.stringMatching(/^slop: clean — /)] });
  });
});
