/**
 * Tests merge-wave.ts against real git fixtures. Each fixture is a reviewed
 * plan with three todos in one wave, a tracked plan directory, a baseline
 * from capture-build-state.ts, and T0's pass from record-receipt.ts. The
 * tests play each slot child by script: a commit in its own worktree and the
 * files the slot rules name. Every receipt comes from the real recorder.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson, canonicalSpecDigest, parsePlan, readWaveState, requiredTargets, sha256, type Todo, todoDigest, validatePlan } from "../../skills/planning/plan-review/scripts/validate-plan.ts";

setDefaultTimeout(90_000);

const SCRIPTS = join(import.meta.dir, "../../skills/planning");
const MERGE = join(SCRIPTS, "plan-builder/scripts/merge-wave.ts");
const RECORD = join(SCRIPTS, "plan-builder/scripts/record-receipt.ts");
const CAPTURE = join(SCRIPTS, "plan-builder/scripts/capture-build-state.ts");
const VALIDATE = join(SCRIPTS, "plan-review/scripts/validate-plan.ts");
const DIR = "docs/plans/p";
const PLAN = `${DIR}/p.md`;
const BUILD = `${DIR}/p.build.md`;
const RUN = "silly-skills/plan-builds/run";
const APP = 'export function start(name: string): string {\n  return ["hello", name].join(" ");\n}\n';

const GIT_ENV: Record<string, string | undefined> = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete GIT_ENV[name];

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
  const p = spawnSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8" });
  if (p.status !== 0) throw new Error(`git ${args.join(" ")}: ${p.stderr}`);
  return p.stdout;
}

function write(root: string, rel: string, text: string): void {
  mkdirSync(join(root, rel, ".."), { recursive: true });
  writeFileSync(join(root, rel), text);
}

const read = (root: string, rel: string): string => readFileSync(join(root, rel), "utf8");

function bun(root: string, script: string, ...args: string[]): { code: number; out: string } {
  const p = spawnSync("bun", [script, ...args], { cwd: root, env: GIT_ENV, encoding: "utf8" });
  return { code: p.status ?? 1, out: `${p.stdout}${p.stderr}`.trim() };
}

const todoBlock = (id: string): string =>
  [
    `### ${id} — Part ${id}`,
    "",
    "- [ ] Open",
    `- Do: write part ${id}.`,
    "- Must not: change start.",
    `- Closes gap: ${id === "T1" ? "G1" : "G2"}.`,
    "- Depends on: T0.",
    "- References: `src/app.ts:1-3`.",
    `- Owns: \`src/${id.toLowerCase()}.ts\`.`,
    `- Acceptance: \`bun test\` passes for ${id}.`,
    "- QA scenario: happy — it works; failure — an empty name.",
    "- Strict: no.",
    `- Commit: yes — \`feat: part ${id}\`.`,
    "",
  ].join("\n");

const planText = (): string => `---
title: Fixture plan
request: "Add three parts."
source: chat
date: 2026-12-14
status: reviewed
tier: standard
intent: change
branch: feat/fixture
ui: no
review: optional
review_round: 1
---

<!-- markdownlint-disable-next-line MD025 -->
# Fixture plan

Files: [Evidence index](p.evidence-index.md) · [Reviews](p.reviews.md) · [Gate record](p.gate-record.json) · [Build](p.build.md)

## TL;DR

- Effort: S — fixture.

## Scope

### IS / GAP ledger

| Gap | IS today (evidence) | GAP |
| --- | --- | --- |
| G1 | \`src/app.ts:1-3\` — start greets | No first part |
| G2 | \`src/app.ts:1-3\` — start greets | No other parts |

### Risks

| Risk | What breaks | Mitigation | Carried by |
| --- | --- | --- | --- |
| R1 | The greeting | Keep start | T1 |

### Must have

- MH1: Three parts.

### Must NOT have

- MN1: No network access.

### Critical flows

- FL1: Start.

### Baseline

Clean fixture.

## Research

No useful public source found.

## Questions

### Product

- Who it is for — answer: fixture users.

### Technical

- Where it lives — answer: src/.

## Design

Diagram: omitted — three new files.

## Execution strategy

Finish T0, then the wave, then the final wave.

- T0 runs alone before wave 1.
- Wave 1: T1, T2, T3

## Todos

Every todo starts with \`- [ ] Open\`.

### T0 — Copy the plan into the project

- [ ] Open
- Do: keep the existing copy.
- Must not: copy twice.
- Closes gap: none.
- Depends on: none.
- References: this file.
- Acceptance: \`test -f ${PLAN}\` exits 0.
- QA scenario: happy — the file exists; failure — n/a.
- Strict: no.
- Commit: yes — \`docs(plans): add p plan\`.

${["T1", "T2", "T3"].map(todoBlock).join("\n")}
## Final verification wave

### F1 — Plan compliance

- [ ] Open
- Do: compare with the plan.

### F2 — Code quality

- [ ] Open
- Do: run tests.

### F3 — Scenario QA

- [ ] Open
- Do: run scenarios.

### F4 — Scope fidelity

- [ ] Open
- Do: compare the diff.

## Success criteria

| Gap | Closed by | Proof |
| --- | --- | --- |
| G1 | T1 | tests |
| G2 | T2, T3 | tests |
`;

const evidenceText = (): string => {
  const index = {
    schemaVersion: 2,
    citations: [
      { id: "C1", kind: "source", path: "src/app.ts", startLine: 1, endLine: 3, sha256: sha256(APP) },
      { id: "C2", kind: "self" },
    ],
    coverage: [{ id: "V1", paths: ["src/app.ts"], citationIds: ["C1"], state: "inspected" }],
    frontier: [],
    flows: [{ id: "FL1", requirementIds: ["MH1"], todoIds: ["T1"], evidenceIds: ["C1"], entry: "start", startingState: "clean checkout", effects: ["greet"], recovery: "none needed; pure function", counterexample: "empty name" }],
    baseline: { revision: "fixture", dirty: [], checks: [{ command: "bun test", exit: 0, result: "fixture baseline" }] },
  };
  return `# Evidence index: Fixture plan\n\n\`\`\`json\n${JSON.stringify(index, null, 2)}\n\`\`\`\n`;
};

type Fixture = { root: string; runDir: string };

/** A reviewed plan with its baseline and T0's pass. `beforeT0` runs before T0's receipt, so its changes are recorded. */
function fixture(beforeT0: (root: string) => void = () => {}): Fixture {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "merge-wave-")));
  dirs.push(root);
  git(root, "init", "-q", "-b", "main");
  write(root, "src/app.ts", APP);
  write(root, "README.md", "# Fixture\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "baseline");
  const text = planText();
  write(root, PLAN, text);
  write(root, `${DIR}/p.evidence-index.md`, evidenceText());
  const spec = canonicalSpecDigest(text, read(root, `${DIR}/p.evidence-index.md`));
  // parsePlan reads no evidence index, so the flow target is added here.
  const targets = [...requiredTargets(parsePlan(text), new Map()), "flow:FL1"];
  const gate = {
    schemaVersion: 2,
    round: 1,
    planDigest: spec,
    repository: { revision: git(root, "rev-parse", "HEAD").trim(), dirty: [PLAN] },
    sources: [{ path: "README.md", sha256: sha256(read(root, "README.md")) }],
    evidence: [
      { id: "P1", kind: "probe", command: "bun -e 'start(\"x\")'", inputs: "fixture", exit: 0, result: "hello x", omissions: "none" },
      { id: "Q1", kind: "planned-qa", command: "bun test" },
    ],
    obligations: [{ id: "O1", targets, evidenceIds: ["C1", "P1"], observed: "traced", plannedQa: "Q1", status: "verified" }],
    flows: [{ id: "FL1", status: "verified", counterexample: "empty name", evidenceIds: ["P1"] }],
    checks: Object.fromEntries("ABCDEFGHIJ".split("").map((l) => [l, { status: "verified", evidenceIds: ["C1"], observed: `check ${l} done` }])),
    blockers: [],
    verdict: "OKAY",
  };
  write(root, `${DIR}/p.gate-record.json`, `${JSON.stringify(gate, null, 2)}\n`);
  write(
    root,
    `${DIR}/p.reviews.md`,
    "# Reviews: Fixture plan\n\n## Review\n\n| Round | Date | Verdict | Blockers | Summary |\n| --- | --- | --- | --- | --- |\n| 1 | 2026-12-14 | OKAY | 0 | fixture round |\n\n### Round 1\n\n**Verdict:** PLAN-REVIEW: OKAY\n\n**Scope:** whole plan; 1/1 required obligations verified; 1/1 critical flows verified.\n\n",
  );
  const baseRevision = git(root, "rev-parse", "HEAD").trim();
  const captured = bun(root, CAPTURE, PLAN, "--root", root, "--output", `${RUN}/baseline`, "--run-id", "fixture-run", "--base-revision", baseRevision, "--approved-spec", spec);
  if (captured.code !== 0) throw new Error(captured.out);
  const baseline = JSON.parse(captured.out.slice(captured.out.indexOf("{")));
  const record = {
    schemaVersion: 2,
    runId: "fixture-run",
    runDir: RUN,
    repository: JSON.parse(readFileSync(join(root, ".git", baseline.snapshot, "manifest.json"), "utf8")).repository,
    baseRevision,
    approval: { specDigest: spec, round: 1, verdict: "OKAY", gateRecordDigest: sha256(canonicalJson(gate)) },
    baseline: { snapshot: baseline.snapshot, manifestSha256: baseline.manifestSha256, stateDigest: baseline.stateDigest },
    skill: { name: "plan-builder", version: "1.0.0", sha256: "0".repeat(64) },
    receipts: [],
  };
  write(root, BUILD, `# Build: Fixture plan\n\n\`\`\`json\n${JSON.stringify(record, null, 2)}\n\`\`\`\n`);
  git(root, "add", "--", DIR);
  git(root, "commit", "-q", "-m", "docs(plans): add p plan");
  beforeT0(root);
  const t0 = bun(root, RECORD, PLAN, "--root", root, "--todo", "T0", "--event", "pass", "--commit", "HEAD", ...checkArgs(["acceptance", "qa:happy"]));
  if (t0.code !== 0) throw new Error(`${t0.out}\n${JSON.stringify(validatePlan(PLAN, { root, review: true, resume: true }).errors, null, 1)}`);
  return { root, runDir: join(git(root, "rev-parse", "--absolute-git-dir").trim(), RUN) };
}

const checkOf = (id: string) => ({ id, command: "bun test", exit: 0, observed: "1 pass" });
const checkArgs = (ids: string[]): string[] => ids.flatMap((id) => ["--check", JSON.stringify(checkOf(id))]);
const CHECK_IDS = ["acceptance", "qa:happy", "qa:failure"];

type Child = { files?: Record<string, string>; blocked?: string; digest?: boolean; commit?: boolean };

/** Plays one slot child: a commit in slot `slot`, then the files of the slot rules. Returns the commit, or "" when `commit: false` leaves the edits uncommitted. */
function child(f: Fixture, slot: number, id: string, options: Child = {}): string {
  const path = join(f.runDir, "slots", String(slot));
  git(f.root, "worktree", "add", "-q", "--detach", path, "HEAD");
  for (const [rel, text] of Object.entries(options.files ?? { [`src/${id.toLowerCase()}.ts`]: `export const part = "${id}";\n` })) write(path, rel, text);
  const folder = join(f.runDir, "wave", id);
  if (options.commit === false) {
    write(folder, "blocked", `${options.blocked ?? "blocked"}\n`);
    return "";
  }
  git(path, "add", "-A");
  git(path, "commit", "-q", "-m", `feat: part ${id}`);
  const sha = git(path, "rev-parse", "HEAD").trim();
  for (const c of CHECK_IDS) write(folder, `checks/${c.replace(":", ".")}`, `${JSON.stringify(checkOf(c))}\n`);
  write(folder, "commit", `${sha}\n`);
  if (options.digest !== false) write(folder, "digest", `${todoDigest(parsePlan(read(f.root, PLAN)).todos.find((t) => t.id === id) as Todo)}\n`);
  if (options.blocked) write(folder, "blocked", `${options.blocked}\n`);
  return sha;
}

const merge = (f: Fixture, todos: string, ...more: string[]) => bun(f.root, MERGE, PLAN, "--root", f.root, "--todos", todos, ...more);
const receipts = (f: Fixture): { seq: number; todo: string; event: string; prev: string | null; commit: { sha?: string }; note: string; checks: { id: string; observed?: string }[] }[] => [...read(f.root, BUILD).matchAll(/```json\n([\s\S]*?)\n```/g)].flatMap((m) => JSON.parse(m[1]).receipts ?? []);
const head = (f: Fixture): string => git(f.root, "rev-parse", "HEAD").trim();
const resume = (f: Fixture) => validatePlan(PLAN, { root: f.root, review: true, resume: true });
const resumeJson = (f: Fixture): string => JSON.stringify(JSON.parse(bun(f.root, VALIDATE, PLAN, "--review", "--resume", "--json", "--root", f.root).out));
/** What a CHECKPOINT must leave as it was: HEAD, the index, the worktree, and the build file. */
const checkout = (f: Fixture) => ({ head: head(f), status: git(f.root, "status", "--porcelain=v1", "-z", "--untracked-files=all"), staged: git(f.root, "diff", "--cached", "--binary"), unstaged: git(f.root, "diff", "--binary"), build: read(f.root, BUILD) });
const filesOf = (f: Fixture, sha: string): string[] => git(f.root, "diff-tree", "--no-commit-id", "-r", "--name-only", sha).trim().split("\n");

describe("merge-wave", () => {
  test("happy: three todos merge into three commits in todo order, with three chained pass receipts", () => {
    const f = fixture((root) => {
      write(root, "notes.md", "the owner's notes\n");
      git(root, "add", "--", "notes.md");
    });
    expect(resume(f).parallel).toEqual(["T1", "T2", "T3"]);
    for (const [k, id] of ["T1", "T2", "T3"].entries()) child(f, k + 1, id);
    const r = merge(f, "T1,T2,T3");
    expect(r.code).toBe(0);
    const lines = r.out.split("\n");
    expect(lines.map((l) => l.replace(/ [0-9a-f]{40} /, " <sha> "))).toEqual(["MERGED T1 <sha> seq 2", "MERGED T2 <sha> seq 3", "MERGED T3 <sha> seq 4"]);
    expect(git(f.root, "log", "--format=%s", "-4").trim().split("\n")).toEqual(["feat: part T3", "feat: part T2", "feat: part T1", "docs(plans): add p plan"]);
    const landed = lines.map((l) => l.split(" ")[2]);
    expect(landed[2]).toBe(head(f));
    for (const [k, sha] of landed.entries()) {
      const files = filesOf(f, sha);
      expect(files.filter((p) => !p.startsWith(`${DIR}/`))).toEqual([`src/t${k + 1}.ts`]);
      expect(files).toContain(BUILD);
    }
    expect(git(f.root, "diff", "--cached", "--name-only").trim()).toBe("notes.md");
    const list = receipts(f);
    expect(list.map((x) => [x.seq, x.todo, x.event])).toEqual([
      [1, "T0", "pass"],
      [2, "T1", "pass"],
      [3, "T2", "pass"],
      [4, "T3", "pass"],
    ]);
    for (let i = 1; i < list.length; i++) {
      expect(list[i].prev).toBe(sha256(canonicalJson(list[i - 1])));
      expect(list[i].commit.sha).toBe(landed[i - 1]);
      expect(list[i].checks.map((c) => c.id)).toEqual(["acceptance", "qa:failure", "qa:happy", "slop"]);
    }
    expect(readWaveState(f.runDir)).toEqual({
      wave: 1,
      serial: false,
      todos: Object.fromEntries(["T1", "T2", "T3"].map((id, k) => [id, { slot: null, status: "merged", commit: git(join(f.runDir, "slots", String(k + 1)), "rev-parse", "HEAD").trim(), landed: landed[k] }])),
    });
    const json = resumeJson(f);
    expect(json).toContain('"resumeEligible":true');
    expect(json).toContain('"nextTodo":"F1"');
    expect(resume(f).errors).toEqual([]);
  });

  test("failure: a blocked second todo falls back with its changes uncommitted, keeps the third ready, and a later run merges the third", () => {
    const f = fixture();
    child(f, 1, "T1");
    child(f, 2, "T2", { blocked: "qa:failure fails on an empty name" });
    const t3 = child(f, 3, "T3");
    const r = merge(f, "T1,T2,T3");
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/^MERGED T1 [0-9a-f]{40} seq 2\nFALLBACK T2: qa:failure fails on an empty name; its changes stay in the main checkout, uncommitted$/);
    expect(git(f.root, "status", "--porcelain", "--", "src")).toBe("A  src/t2.ts\n");
    const state = readWaveState(f.runDir);
    expect(state).toMatchObject({ wave: 1, serial: true, todos: { T1: { status: "merged" }, T2: { status: "blocked" }, T3: { status: "ready", commit: t3, landed: null } } });
    expect(resumeJson(f)).not.toContain('"parallel"');
    expect(receipts(f).map((x) => `${x.todo} ${x.event}`)).toEqual(["T0 pass", "T1 pass"]);

    // The recovery child completes T2 in the main checkout, one todo at a time.
    expect(bun(f.root, RECORD, PLAN, "--root", f.root, "--todo", "T2", "--event", "recovery", "--note", "T2 changes from the blocked slot").code).toBe(0);
    git(f.root, "commit", "-q", "-m", "feat: part T2", "--", "src/t2.ts", DIR);
    expect(bun(f.root, RECORD, PLAN, "--root", f.root, "--todo", "T2", "--event", "pass", "--commit", "HEAD", ...checkArgs(CHECK_IDS)).code).toBe(0);
    const before = resume(f);
    expect([before.nextTodo, before.ready]).toEqual(["T3", t3]);

    const later = merge(f, "T3");
    expect(later.code).toBe(0);
    expect(later.out).toMatch(/^MERGED T3 [0-9a-f]{40} seq 5$/);
    expect(receipts(f).map((x) => `${x.todo} ${x.event}`)).toEqual(["T0 pass", "T1 pass", "T2 recovery", "T2 pass", "T3 pass"]);
    const after = resume(f);
    expect([after.errors, after.resumeEligible, after.nextTodo, "ready" in after]).toEqual([[], true, "F1", false]);
    expect(readWaveState(f.runDir)).toMatchObject({ serial: true, todos: { T3: { status: "merged", landed: head(f) } } });
  });

  /** The wave state that `wave-slots.ts prepare --todos T1,T2,T3` records before the children start. */
  const launchedBatch = (f: Fixture) => write(f.runDir, "wave/state.json", `${JSON.stringify({ wave: 1, serial: false, todos: Object.fromEntries(["T1", "T2", "T3"].map((id, k) => [id, { slot: k + 1, status: "running", commit: null, landed: null }])) })}\n`);

  test("failure: a blocked child that made no commit hands its uncommitted slot edits to the main checkout; recovery completes it, and the third merges later", () => {
    const f = fixture();
    launchedBatch(f);
    child(f, 1, "T1");
    const edit = 'export const part = "T2, half done";\n';
    child(f, 2, "T2", { commit: false, blocked: "a hook refused the slot commit", files: { "src/t2.ts": edit } });
    const t3 = child(f, 3, "T3");
    const r = merge(f, "T1,T2,T3");
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/^MERGED T1 [0-9a-f]{40} seq 2\nFALLBACK T2: a hook refused the slot commit; its edits in slot 2 stay in the main checkout, uncommitted$/);
    // Untracked in the slot, untracked in the main checkout.
    expect(git(f.root, "status", "--porcelain", "--", "src")).toBe("?? src/t2.ts\n");
    expect(read(f.root, "src/t2.ts")).toBe(edit);
    // The slot keeps its own copy; nothing in it was changed or removed.
    expect(git(join(f.runDir, "slots/2"), "status", "--porcelain")).toBe("?? src/t2.ts\n");
    expect(readWaveState(f.runDir)).toMatchObject({ wave: 1, serial: true, todos: { T1: { slot: 1, status: "merged" }, T2: { slot: 2, status: "blocked", commit: null }, T3: { slot: 3, status: "ready", commit: t3 } } });
    const blocked = resume(f);
    expect([blocked.nextTodo, blocked.recoveryRequired, "parallel" in blocked, "ready" in blocked]).toEqual(["T2", true, false, false]);

    // The recovery checkout: the child for T2 finds the handed-over edit, finishes it, and passes.
    expect(bun(f.root, RECORD, PLAN, "--root", f.root, "--todo", "T2", "--event", "recovery", "--note", "T2 edits handed over from its slot").code).toBe(0);
    write(f.root, "src/t2.ts", 'export const part = "T2";\n');
    git(f.root, "add", "--", "src/t2.ts");
    git(f.root, "commit", "-q", "-m", "feat: part T2", "--", "src/t2.ts", DIR);
    expect(bun(f.root, RECORD, PLAN, "--root", f.root, "--todo", "T2", "--event", "pass", "--commit", "HEAD", ...checkArgs(CHECK_IDS)).code).toBe(0);

    // The later ready sibling merges without a child.
    expect([resume(f).nextTodo, resume(f).ready]).toEqual(["T3", t3]);
    const later = merge(f, "T3");
    expect(later.code).toBe(0);
    expect(later.out).toMatch(/^MERGED T3 [0-9a-f]{40} seq 5$/);
    const after = resume(f);
    expect([after.errors, after.resumeEligible, after.nextTodo]).toEqual([[], true, "F1"]);
  });

  test("a blocked child's slot edits outside Owns stay in the slot: CHECKPOINT, and the main checkout stays as it was", () => {
    const f = fixture();
    launchedBatch(f);
    child(f, 1, "T1", { commit: false, blocked: "stuck", files: { "src/t1.ts": "half\n", "src/app.ts": `${APP}// stray\n` } });
    const before = checkout(f);
    const r = merge(f, "T1");
    expect(r).toEqual({ code: 2, out: "CHECKPOINT T1: stuck; it made no commit, and its edits stay in slot 1: src/app.ts outside Owns" });
    expect(checkout(f)).toEqual(before);
    expect(read(f.root, "src/app.ts")).toBe(APP);
    expect(git(join(f.runDir, "slots/1"), "status", "--porcelain")).toBe(" M src/app.ts\n?? src/t1.ts\n");
  });

  test("a blocked child's staged and unstaged slot edits reach the main checkout each in its own layer, with the slot unchanged", () => {
    for (const [working, status] of [
      [null, "AD src/t1.ts\n"],
      ["more\n", "AM src/t1.ts\n"],
    ] as const) {
      const f = fixture();
      launchedBatch(f);
      child(f, 1, "T1", { commit: false, blocked: "stuck", files: { "src/t1.ts": "staged\n" } });
      const slot = join(f.runDir, "slots/1");
      git(slot, "add", "--", "src/t1.ts");
      if (working === null) rmSync(join(slot, "src/t1.ts"));
      else write(slot, "src/t1.ts", working);
      expect(git(slot, "status", "--porcelain")).toBe(status);
      // An index named by the caller's environment is neither checked nor written: the main checkout's is.
      const foreign = join(f.runDir, "foreign-index");
      const p = spawnSync("bun", [MERGE, PLAN, "--root", f.root, "--todos", "T1"], { cwd: f.root, env: { ...GIT_ENV, GIT_INDEX_FILE: foreign }, encoding: "utf8" });
      expect({ code: p.status, out: `${p.stdout}${p.stderr}`.trim() }).toEqual({ code: 1, out: "FALLBACK T1: stuck; its edits in slot 1 stay in the main checkout, uncommitted" });
      expect(existsSync(foreign)).toBe(false);
      expect(git(f.root, "status", "--porcelain", "--", "src")).toBe(status);
      expect(git(f.root, "show", ":src/t1.ts")).toBe("staged\n");
      expect(existsSync(join(f.root, "src/t1.ts")) ? read(f.root, "src/t1.ts") : null).toBe(working);
      expect(git(slot, "status", "--porcelain")).toBe(status);
      expect(git(slot, "show", ":src/t1.ts")).toBe("staged\n");
    }
  });

  test("a blocked child's slot edits on a path that names a filter stay in the slot, and no filter runs", () => {
    const f = fixture();
    launchedBatch(f);
    child(f, 1, "T1", { commit: false, blocked: "stuck", files: { "src/t1.ts": "half\n" } });
    const marker = join(f.runDir, "filter-ran");
    write(f.root, ".git/info/attributes", "*.ts filter=probe\n");
    git(f.root, "config", "filter.probe.clean", `touch '${marker}'; cat`);
    git(f.root, "config", "filter.probe.smudge", `touch '${marker}'; cat`);
    const before = checkout(f);
    rmSync(marker, { force: true });
    const r = merge(f, "T1");
    expect(r.code).toBe(2);
    expect(r.out).toStartWith("CHECKPOINT T1: stuck; it made no commit, and its edits stay in slot 1: ");
    expect(r.out).toContain("src/t1.ts names a filter, which the handoff never runs");
    expect(existsSync(marker)).toBe(false);
    expect(checkout(f)).toEqual(before);
  });

  test("a link planted at a temporary name in the run directory never redirects the wave state write", () => {
    const f = fixture();
    child(f, 1, "T1");
    const victim = join(f.root, "..", `${f.root.split("/").pop()}-victim`);
    writeFileSync(victim, "the owner's file\n");
    dirs.push(victim);
    mkdirSync(join(f.runDir, "wave"), { recursive: true });
    symlinkSync(victim, join(f.runDir, "wave/state.json.tmp"));
    expect(merge(f, "T1").out).toMatch(/^MERGED T1 [0-9a-f]{40} seq 2$/);
    expect(readFileSync(victim, "utf8")).toBe("the owner's file\n");
    expect(lstatSync(join(f.runDir, "wave/state.json")).isFile()).toBe(true);
    expect(readWaveState(f.runDir)).toMatchObject({ todos: { T1: { status: "merged" } } });
  });

  const stops: [string, (f: Fixture) => void, string][] = [
    ["a commit outside Owns", (f) => child(f, 1, "T1", { files: { "src/t1.ts": "export const part = 1;\n", "src/app.ts": `${APP}// more\n` } }), "the commit changes src/app.ts, outside Owns"],
    [
      "a path that holds the owner's changes",
      (f) => {
        child(f, 1, "T1");
        write(f.root, "src/t1.ts", "the owner's draft\n");
      },
      "src/t1.ts holds uncommitted changes in the main checkout",
    ],
    [
      "a commit that does not apply cleanly",
      (f) => {
        child(f, 1, "T1");
        write(f.root, "src/t1.ts", "export const part = 0;\n");
        git(f.root, "add", "--", "src/t1.ts");
        git(f.root, "commit", "-q", "-m", "owner work");
      },
      "the commit does not apply cleanly",
    ],
    [
      "a todo whose Acceptance changed after its child ran",
      (f) => {
        child(f, 1, "T1");
        write(f.root, PLAN, read(f.root, PLAN).replace("passes for T1.", "passes for T1 and src/."));
      },
      "the todo changed after its child ran",
    ],
    ["a todo without a digest file", (f) => child(f, 1, "T1", { digest: false }), "no digest file was written"],
  ];
  for (const [name, setUp, reason] of stops) {
    test(`${name} prints CHECKPOINT, exits 2, and leaves the main checkout, its index, and the build record unchanged`, () => {
      const f = fixture();
      setUp(f);
      const before = checkout(f);
      const r = merge(f, "T1");
      expect(r.code).toBe(2);
      expect(r.out).toStartWith(`CHECKPOINT T1: ${reason}`);
      expect(checkout(f)).toEqual(before);
      expect(receipts(f).map((x) => x.todo)).toEqual(["T0"]);
      expect(readWaveState(f.runDir)).toMatchObject({ serial: false, todos: { T1: { status: "ready", landed: null } } });
    });
  }

  test("a kept slop hit: the commit lands once, and only --confirmed with a note records the pass", () => {
    const f = fixture();
    child(f, 1, "T1", { files: { "src/t1.ts": 'export const part = "T1";\n// Added validation\n' } });
    const first = merge(f, "T1");
    expect(first.code).toBe(2);
    expect(first.out).toContain("CHECKPOINT T1: 1 slop hits stay");
    const landed = head(f);
    expect(first.out).toContain(`landed commit: ${landed}`);
    expect(first.out).toMatch(/run: bun \S+merge-wave\.ts docs\/plans\/p\/p\.md --todos T1 --root \S+ --confirmed$/);
    expect(git(f.root, "log", "--format=%s", "-2").trim().split("\n")).toEqual(["feat: part T1", "docs(plans): add p plan"]);
    expect(readWaveState(f.runDir)?.todos.T1).toMatchObject({ status: "committed", landed });
    const fresh = resume(f);
    expect([fresh.receipt, fresh.recoveryRequired]).toEqual(["T1", true]);

    write(f.runDir, "wave/T1/note", "the comment names the check the owner asked for\n");
    const unconfirmed = merge(f, "T1");
    expect(unconfirmed.code).toBe(2);
    expect(unconfirmed.out).toStartWith("CHECKPOINT T1: the commit landed without its receipt");
    expect(receipts(f).map((x) => x.todo)).toEqual(["T0"]);

    const confirmed = merge(f, "T1", "--confirmed");
    expect(confirmed).toEqual({ code: 0, out: `MERGED T1 ${landed} seq 2` });
    expect(head(f)).toBe(landed);
    const t1 = receipts(f)[1];
    expect([t1.todo, t1.commit.sha, t1.note, t1.checks.map((c) => c.id)]).toEqual(["T1", landed, "the comment names the check the owner asked for", ["acceptance", "qa:failure", "qa:happy", "slop"]]);
    expect(t1.checks[3].observed).toStartWith("1 kept");
    expect(readWaveState(f.runDir)?.todos.T1.status).toBe("merged");
  });

  test("a commit a hook refuses falls back, leaves the change staged, and marks the wave serial", () => {
    const f = fixture();
    child(f, 1, "T1");
    const hook = join(git(f.root, "rev-parse", "--absolute-git-dir").trim(), "hooks/pre-commit");
    write(f.root, ".git/hooks/pre-commit", "#!/bin/sh\necho refused by the hook\nexit 1\n");
    chmodSync(hook, 0o755);
    const before = head(f);
    const r = merge(f, "T1");
    expect(r.code).toBe(1);
    expect(r.out).toStartWith("FALLBACK T1: the commit was refused:");
    expect(head(f)).toBe(before);
    expect(git(f.root, "status", "--porcelain", "--", "src")).toBe("A  src/t1.ts\n");
    expect(readWaveState(f.runDir)).toMatchObject({ serial: true, todos: { T1: { status: "failed" } } });
    expect(receipts(f).map((x) => x.todo)).toEqual(["T0"]);
  });

  test("bad arguments exit 2", () => {
    const f = fixture();
    expect(merge(f, "T1,T1").code).toBe(2);
    expect(merge(f, "X1").code).toBe(2);
    expect(bun(f.root, MERGE, PLAN, "--root", f.root).code).toBe(2);
    expect(bun(f.root, MERGE, "--help").code).toBe(0);
  });
});
