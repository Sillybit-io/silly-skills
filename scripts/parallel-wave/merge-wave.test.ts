/**
 * Tests the wave merge script against real git fixtures. Each fixture is a
 * reviewed plan with one wave of todos, a tracked plan directory, a
 * baseline from the build-state capture, and T0's pass from the receipt
 * recorder. The tests play each slot child by script: a commit in its own
 * worktree and the files the slot rules name. Every receipt comes from the
 * real recorder.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson, canonicalSpecDigest, parsePlan, readWaveState, requiredTargets, sha256, type Todo, todoDigest, validatePlan } from "../../skills/planning/plan-review/scripts/validate-plan.ts";
import { launchOutcome } from "../todo-model-suggestions/dispatch-double.ts";

setDefaultTimeout(90_000);

const SCRIPTS = join(import.meta.dir, "../../skills/planning");
const MERGE = join(SCRIPTS, "plan-builder/scripts/merge-wave.ts");
const SLOTS = join(SCRIPTS, "plan-builder/scripts/wave-slots.ts");
const NONLAUNCH = join(SCRIPTS, "plan-builder/scripts/record-nonlaunch.ts");
const RECORD = join(SCRIPTS, "plan-builder/scripts/record-receipt.ts");
const CAPTURE = join(SCRIPTS, "plan-builder/scripts/capture-build-state.ts");
const VALIDATE = join(SCRIPTS, "plan-review/scripts/validate-plan.ts");
const DIR = "docs/plans/p";
const PLAN = `${DIR}/p.md`;
const BUILD = `${DIR}/p.build.md`;
const RUN = "silly-skills/plan-builds/run";
const APP = 'export function start(name: string): string {\n  return ["hello", name].join(" ");\n}\n';

/** Git's global and system configuration point at nothing, so a filter driver of the machine's own configuration reaches no fixture. */
const NO_HOST_CONFIG = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

// resume calls the validator in-process, so the test process itself drops the host configuration, and gets it back after the suite.
const hostConfig = Object.keys(NO_HOST_CONFIG).map((name) => [name, process.env[name]] as const);
beforeAll(() => {
  Object.assign(process.env, NO_HOST_CONFIG);
});
afterAll(() => {
  for (const [name, value] of hostConfig) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

const GIT_ENV: Record<string, string | undefined> = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com", ...NO_HOST_CONFIG };
for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete GIT_ENV[name];

const dirs: string[] = [];
/** Directories a test made read-only; they get their write bit back before the fixture is removed. */
const locked: string[] = [];
afterEach(() => {
  while (locked.length > 0) chmodSync(locked.pop() as string, 0o755);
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

/** A todo's `Owns` entries, as the plan writes them, where a fixture names other ones than its own file. */
type Owns = Partial<Record<string, string>>;

const todoBlock = (id: string, owns: Owns = {}): string =>
  [
    `### ${id} — Part ${id}`,
    "",
    "- [ ] Open",
    `- Do: write part ${id}.`,
    "- Must not: change start.",
    `- Closes gap: ${id === "T1" ? "G1" : "G2"}.`,
    "- Depends on: T0.",
    "- References: `src/app.ts:1-3`.",
    `- Owns: ${owns[id] ?? `\`src/${id.toLowerCase()}.ts\``}.`,
    `- Acceptance: \`bun test\` passes for ${id}.`,
    "- QA scenario: happy — it works; failure — an empty name.",
    "- Strict: no.",
    `- Commit: yes — \`feat: part ${id}\`.`,
    "",
  ].join("\n");

const planText = (owns: Owns = {}, ids = ["T1", "T2", "T3"]): string => `---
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
- Wave 1: ${ids.join(", ")}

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

${ids.map((id) => todoBlock(id, owns)).join("\n")}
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
| G2 | ${ids.slice(1).join(", ")} | tests |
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
function fixture(beforeT0: (root: string) => void = () => {}, owns: Owns = {}, ids?: string[]): Fixture {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "merge-wave-")));
  dirs.push(root);
  git(root, "init", "-q", "-b", "main");
  write(root, "src/app.ts", APP);
  write(root, "README.md", "# Fixture\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "baseline");
  const text = planText(owns, ids);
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
/** How a merge names a refused conversion check, ahead of the validator's reason. */
const REFUSED = "the git setup can run a project command on a working file: ";

/** `failing` names a check the child recorded with exit 1. */
type Child = { files?: Record<string, string>; blocked?: string; digest?: boolean; commit?: boolean; failing?: string };

/** Plays one slot child: a commit in slot `slot`, then the files of the slot rules. Returns the commit, or "" when `commit: false` leaves the edits uncommitted. */
function child(f: Fixture, slot: number, id: string, options: Child = {}): string {
  const path = join(f.runDir, "slots", String(slot));
  git(f.root, "worktree", "add", "-q", "--detach", path, "HEAD");
  return playChild(f, path, id, options);
}

function playChild(f: Fixture, path: string, id: string, options: Child = {}): string {
  for (const [rel, text] of Object.entries(options.files ?? { [`src/${id.toLowerCase()}.ts`]: `export const part = "${id}";\n` })) write(path, rel, text);
  const folder = join(f.runDir, "wave", id);
  if (options.commit === false) {
    write(folder, "blocked", `${options.blocked ?? "blocked"}\n`);
    return "";
  }
  git(path, "add", "-A");
  git(path, "commit", "-q", "-m", `feat: part ${id}`);
  const sha = git(path, "rev-parse", "HEAD").trim();
  for (const c of CHECK_IDS) write(folder, `checks/${c.replace(":", ".")}`, `${JSON.stringify(c === options.failing ? { ...checkOf(c), exit: 1, observed: "1 fail" } : checkOf(c))}\n`);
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
/** The wave state that `wave-slots.ts prepare --todos T1,T2,T3` records before the children start. */
const launchedBatch = (f: Fixture) => write(f.runDir, "wave/state.json", `${JSON.stringify({ wave: 1, serial: false, todos: Object.fromEntries(["T1", "T2", "T3"].map((id, k) => [id, { slot: k + 1, status: "running", commit: null, landed: null }])) })}\n`);

function prepareBatch(project: Fixture, ids: string[]) {
  expect(resume(project).parallel).toEqual(ids);
  const prepared = bun(project.root, SLOTS, "prepare", PLAN, "--root", project.root, "--count", String(ids.length), "--todos", ids.join(","));
  expect(prepared.code).toBe(0);
  const { slots } = JSON.parse(prepared.out) as { slots: { slot: number; path: string }[] };
  expect(slots.map(({ slot }) => slot)).toEqual(ids.map((_, index) => index + 1));
  return slots;
}

function preparedPair([first, second] = ["T1", "T2"], previous: string[] = []) {
  const pair = [first, second];
  const project = fixture(undefined, {}, [...previous, ...pair]);
  if (previous.length) {
    const slots = prepareBatch(project, previous);
    for (const [index, id] of previous.entries()) playChild(project, slots[index].path, id);
    expect(merge(project, previous.join(",")).code).toBe(0);
  }
  const base = head(project);
  const slots = prepareBatch(project, pair);
  const recordNonlaunch = (slot = "1", run = "fixture-run", wave = "1", sha = base) => bun(project.root, NONLAUNCH, PLAN, "--root", project.root, "--run-id", run, "--wave", wave, "--todo", first, "--slot", slot, "--base", sha);
  return { f: project, slots, base, recordNonlaunch };
}

describe("confirmed slot nonlaunch", () => {
  test.each([
    { batch: "first batch", previous: [], pair: ["T1", "T2"] },
    { batch: "second batch", previous: ["T1", "T2", "T3"], pair: ["T4", "T5"] },
  ])("$batch: launched reconciles denial after interruption, then the ready sibling lands once", ({ previous, pair }) => {
    const [first, second] = pair;
    const { f: project, slots, base, recordNonlaunch } = preparedPair(pair, previous);
    const before = checkout(project);
    if (previous.length) expect(readWaveState(project.runDir)).toMatchObject({ todos: { T1: { slot: 1, status: "merged" }, [first]: { slot: 1, status: "running" } } });
    const state = read(project.runDir, "wave/state.json");
    const sibling = launchOutcome("started") === "Wait for that child" ? playChild(project, slots[1].path, second) : "";
    expect(sibling).toMatch(/^[a-f0-9]{40}$/);
    const result = launchOutcome("denied") === "Record nonlaunch" ? recordNonlaunch() : null;
    const marker = `wave/${first}/blocked`;
    expect(result).toEqual({ code: 0, out: `NONLAUNCH: ${first} recorded` });
    expect(read(project.runDir, marker)).toBe("coordinator confirmed nonlaunch\n");
    expect(lstatSync(join(project.runDir, marker)).mode & 0o777).toBe(0o600);
    expect(read(project.runDir, "wave/state.json")).toBe(state);
    expect(checkout(project)).toEqual(before);
    expect(recordNonlaunch().code).toBe(2);
    expect(read(project.runDir, marker)).toBe("coordinator confirmed nonlaunch\n");

    // Restart: read the real validator state. No prepare, marker or worker replay.
    const launched = resume(project).launched;
    expect(launched).toEqual(pair);
    const fallback = merge(project, launched?.join(",") ?? "");
    expect(fallback.code).toBe(1);
    expect(fallback.out).toContain(`FALLBACK ${first}: coordinator confirmed nonlaunch`);
    expect(checkout(project)).toEqual(before);
    expect(readWaveState(project.runDir)).toMatchObject({ serial: true, todos: { [first]: { status: "failed" }, [second]: { status: "ready", commit: sibling } } });
    expect(resume(project).nextTodo).toBe(first);

    // An authorized serial worker does the denied todo's work.
    const file = `src/${first.toLowerCase()}.ts`;
    write(project.root, file, `export const part = "${first}";\n`);
    git(project.root, "add", "--", file);
    git(project.root, "--literal-pathspecs", "commit", "--only", "-q", "-m", `feat: part ${first}`, "--", file, DIR);
    const serial = bun(project.root, RECORD, PLAN, "--root", project.root, "--todo", first, "--event", "pass", "--commit", "HEAD", ...checkArgs(CHECK_IDS));
    expect(serial.code).toBe(0);
    expect(resume(project).ready).toBe(sibling);
    const later = merge(project, second);
    expect(later.code).toBe(0);
    expect(later.out).toBe(`MERGED ${second} ${head(project)} seq ${previous.length + 3}`);
    const final = checkout(project);
    for (let repeat = 0; repeat < 2; repeat++) {
      const { resumeEligible, nextTodo, launched, ready, parallel } = resume(project);
      expect({ resumeEligible, nextTodo, launched, ready, parallel }).toEqual({ resumeEligible: true, nextTodo: "F1", launched: undefined, ready: undefined, parallel: undefined });
      expect(checkout(project)).toEqual(final);
    }
    expect(git(project.root, "log", `${base}..HEAD`, "--format=%s").trim().split("\n")).toEqual([`feat: part ${second}`, `feat: part ${first}`]);
    expect(receipts(project).map(({ todo, event }) => [todo, event])).toEqual(["T0", ...previous, ...pair].map((id) => [id, "pass"]));
  });

  test.each(["running", "merged"])("a conflicting %s assignment without a pass refuses without writing a marker", (status) => {
    const { f: project, recordNonlaunch } = preparedPair();
    const path = "wave/state.json";
    const state = JSON.parse(read(project.runDir, path));
    state.todos.T2 = { ...state.todos.T2, slot: 1, status };
    const conflicted = JSON.stringify(state);
    write(project.runDir, path, conflicted);
    const before = checkout(project);
    expect(resume(project).launched).toEqual(["T1", "T2"]);
    expect(recordNonlaunch()).toEqual({ code: 2, out: "CHECKPOINT: the slot is not unique" });
    expect(existsSync(join(project.runDir, "wave/T1"))).toBe(false);
    expect(read(project.runDir, path)).toBe(conflicted);
    expect(checkout(project)).toEqual(before);
  });

  test("timeout and post-creation prompt error keep a prepared slot running", () => {
    const { f, recordNonlaunch } = preparedPair();
    const before = checkout(f);
    const state = read(f.runDir, "wave/state.json");
    for (const event of ["timeout", "prompt-failed"] as const) {
      const outcome = launchOutcome(event);
      if (outcome === "Record nonlaunch") recordNonlaunch();
      expect(outcome).toBe("Checkpoint unchanged");
      expect(existsSync(join(f.runDir, "wave/T1/blocked"))).toBe(false);
    }
    expect(read(f.runDir, "wave/state.json")).toBe(state);
    expect(checkout(f)).toEqual(before);
    expect(resume(f).launched).toEqual(["T1", "T2"]);
  });

  test("wrong slot, run, wave, base and dirty slot refuse without creating results", () => {
    const { f, slots, recordNonlaunch } = preparedPair();
    const state = read(f.runDir, "wave/state.json");
    expect(recordNonlaunch("2").code).toBe(2);
    expect(recordNonlaunch("1", "other-run").code).toBe(2);
    expect(recordNonlaunch("1", "fixture-run", "2").code).toBe(2);
    expect(recordNonlaunch("1", "fixture-run", "1", "9".repeat(40)).code).toBe(2);
    write(slots[0].path, "src/t1.ts", "dirty slot\n");
    expect(recordNonlaunch().code).toBe(2);
    expect(existsSync(join(f.runDir, "wave/T1"))).toBe(false);
    expect(read(slots[0].path, "src/t1.ts")).toBe("dirty slot\n");
    expect(read(f.runDir, "wave/state.json")).toBe(state);
  });

  test("links and conflicting output are never followed or overwritten", () => {
    const { f, recordNonlaunch } = preparedPair();
    const result = join(f.runDir, "wave/T1");
    const elsewhere = join(f.runDir, "separate-results");
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, result);
    expect(recordNonlaunch().code).toBe(2);
    expect(lstatSync(result).isSymbolicLink()).toBe(true);
    expect(existsSync(join(elsewhere, "blocked"))).toBe(false);
    rmSync(result);
    write(result, "note", "worker evidence\n");
    expect(recordNonlaunch().code).toBe(2);
    expect(read(result, "note")).toBe("worker evidence\n");
    expect(existsSync(join(result, "blocked"))).toBe(false);
  });
});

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
    launchedBatch(f);
    child(f, 1, "T1");
    child(f, 2, "T2", { blocked: "qa:failure fails on an empty name", failing: "qa:failure" });
    const t3 = child(f, 3, "T3");
    const r = merge(f, "T1,T2,T3");
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/^MERGED T1 [0-9a-f]{40} seq 2\nFALLBACK T2: qa:failure fails on an empty name; its changes stay in the main checkout, uncommitted$/);
    expect(git(f.root, "status", "--porcelain", "--", "src")).toBe("A  src/t2.ts\n");
    const state = readWaveState(f.runDir);
    expect(state).toMatchObject({ wave: 1, serial: true, todos: { T1: { status: "merged" }, T2: { status: "failed" }, T3: { status: "ready", commit: t3, landed: null } } });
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
    expect(readWaveState(f.runDir)).toMatchObject({ wave: 1, serial: true, todos: { T1: { slot: 1, status: "merged" }, T2: { slot: 2, status: "failed", commit: null }, T3: { slot: 3, status: "ready", commit: t3 } } });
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
      if (working === null) expect(existsSync(join(f.root, "src/t1.ts"))).toBe(false);
      else expect(read(f.root, "src/t1.ts")).toBe(working);
      expect(git(slot, "status", "--porcelain")).toBe(status);
      expect(git(slot, "show", ":src/t1.ts")).toBe("staged\n");
    }
  });

  test("a blocked child's slot edits stay in the slot when a filter driver is configured: the CHECKPOINT names the driver, and no filter runs", () => {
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
    // The main checkout's configuration is checked first, so the reason is the configured driver.
    expect(r).toEqual({ code: 2, out: `CHECKPOINT T1: stuck; it made no commit, and its edits stay in slot 1: ${REFUSED}the git configuration holds a filter driver command, filter.probe.clean` });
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

describe("merge-wave same checkout", () => {
  const mergeUnder = (f: Fixture, extra: Record<string, string>, todos: string, ...more: string[]): { code: number; out: string } => {
    const p = spawnSync("bun", [MERGE, PLAN, "--root", f.root, "--todos", todos, ...more], { cwd: f.root, env: { ...GIT_ENV, ...extra }, encoding: "utf8" });
    return { code: p.status ?? 1, out: `${p.stdout}${p.stderr}`.trim() };
  };
  /** A copy of the main checkout's index as it is now, in a directory of its own: the caller's other index. */
  const otherIndex = (f: Fixture): string => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "merge-wave-other-")));
    dirs.push(dir);
    const path = join(dir, "index");
    writeFileSync(path, readFileSync(join(f.root, ".git/index")));
    return path;
  };
  const noDrift = (f: Fixture) => {
    const r = resume(f);
    return [r.errors, r.drift, r.recoveryRequired, r.resumeEligible];
  };

  test("same checkout: E1, a merge under a caller's GIT_INDEX_FILE records a pass that resume without the variable finds no drift in, and leaves that index as it was", () => {
    const f = fixture();
    const other = otherIndex(f);
    child(f, 1, "T1");
    const before = readFileSync(other);
    const r = mergeUnder(f, { GIT_INDEX_FILE: other }, "T1");
    expect(r).toEqual({ code: 0, out: `MERGED T1 ${head(f)} seq 2` });
    expect(noDrift(f)).toEqual([[], [], false, true]);
    expect(readFileSync(other).equals(before)).toBe(true);
  });

  test("same checkout: E2, a --confirmed retry under a caller's GIT_INDEX_FILE records a pass that resume without the variable finds no drift in, and leaves that index as it was", () => {
    const f = fixture();
    const other = otherIndex(f);
    child(f, 1, "T1", { files: { "src/t1.ts": 'export const part = "T1";\n// Added validation\n' } });
    expect(mergeUnder(f, { GIT_INDEX_FILE: other }, "T1").out).toContain("CHECKPOINT T1: 1 slop hits stay");
    const landed = head(f);
    write(f.runDir, "wave/T1/note", "the comment names the check the owner asked for\n");
    const before = readFileSync(other);
    const r = mergeUnder(f, { GIT_INDEX_FILE: other }, "T1", "--confirmed");
    expect(r).toEqual({ code: 0, out: `MERGED T1 ${landed} seq 2` });
    expect(noDrift(f)).toEqual([[], [], false, true]);
    expect(readFileSync(other).equals(before)).toBe(true);
  });

  test("same checkout: E3, a caller's GIT_CONFIG_COUNT pair that sets core.worktree to another directory leaves that directory unchanged, and the merge lands in the project", () => {
    const f = fixture();
    const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), "merge-wave-elsewhere-")));
    dirs.push(elsewhere);
    writeFileSync(join(elsewhere, "keep.txt"), "the owner's file\n");
    child(f, 1, "T1");
    const listing = () => spawnSync("find", [elsewhere, "-printf", "%y %p %s\\n"], { encoding: "utf8" }).stdout;
    const before = listing();
    const r = mergeUnder(f, { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.worktree", GIT_CONFIG_VALUE_0: elsewhere }, "T1");
    expect(r).toEqual({ code: 0, out: `MERGED T1 ${head(f)} seq 2` });
    expect(read(f.root, "src/t1.ts")).toBe('export const part = "T1";\n');
    expect(git(f.root, "show", "HEAD:src/t1.ts")).toBe('export const part = "T1";\n');
    expect(listing()).toBe(before);
    expect(noDrift(f)).toEqual([[], [], false, true]);
  });

  test("same checkout: E4, the slop scan under a caller's GIT_INDEX_FILE records the slop check that a merge without the variable records", () => {
    const slopOf = (extra: (f: Fixture) => Record<string, string>): unknown => {
      const f = fixture();
      const env = extra(f);
      child(f, 1, "T1");
      // Ignored but tracked once merged: git lists it from the main checkout's index alone.
      write(f.root, ".git/info/exclude", "src/t1.ts\n");
      expect(mergeUnder(f, env, "T1").code).toBe(0);
      return receipts(f)[1].checks.find((c) => c.id === "slop");
    };
    const plain = slopOf(() => ({}));
    expect(plain).toMatchObject({ observed: "clean; 1 changed lines, 1 files" });
    expect(slopOf((f) => ({ GIT_INDEX_FILE: otherIndex(f) }))).toEqual(plain);
  });
});

describe("merge-wave no project command", () => {
  const outside = (): string => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "merge-wave-markers-")));
    dirs.push(dir);
    return dir;
  };
  const program = (dir: string, name: string, marker: string, exit = 0): string => {
    const path = join(dir, name);
    writeFileSync(path, `#!/bin/sh\ntouch '${marker}'\nexit ${exit}\n`, { mode: 0o755 });
    return path;
  };
  /** Shows that a plain git call in the fixture makes the marker, then removes it. */
  const firesOnPlainGit = (marker: string, call: () => void): void => {
    rmSync(marker, { force: true });
    call();
    expect(existsSync(marker)).toBe(true);
    rmSync(marker);
  };
  /** A fixture whose HEAD holds data.txt, which .gitattributes names for the probe filter; data.txt then gets new bytes of the same size. */
  const filterFixture = (): Fixture =>
    fixture((root) => {
      write(root, ".gitattributes", "data.txt filter=probe\n");
      write(root, "data.txt", "aaaa\n");
      git(root, "add", "--", ".gitattributes", "data.txt");
      git(root, "commit", "-q", "-m", "data");
      write(root, "data.txt", "bbbb\n");
    });
  /** Configures the probe filter in the fixture's own configuration; a plain git status then runs it on data.txt. */
  const configureFilter = (f: Fixture, marker: string): void => {
    git(f.root, "config", "filter.probe.clean", `touch '${marker}' && cat`);
    firesOnPlainGit(marker, () => git(f.root, "status", "--porcelain"));
  };
  const FILTER = `${REFUSED}the git configuration holds a filter driver command, filter.probe.clean`;
  const stateOf = (f: Fixture, id: string) => readWaveState(f.runDir)?.todos[id];

  test("no project command: X1, a ready commit with a filter driver configured and a modified file that names it stops with CHECKPOINT, stays ready, and runs no filter", () => {
    const f = filterFixture();
    const sha = child(f, 1, "T1");
    const marker = join(outside(), "clean-ran");
    configureFilter(f, marker);
    const before = head(f);
    const r = merge(f, "T1");
    expect(existsSync(marker)).toBe(false);
    expect(r).toEqual({ code: 2, out: `CHECKPOINT T1: ${FILTER}` });
    expect(head(f)).toBe(before);
    expect(readWaveState(f.runDir)).toMatchObject({ serial: false, todos: { T1: { status: "ready", commit: sha, landed: null } } });
    expect(receipts(f).map((x) => x.todo)).toEqual(["T0"]);
  });

  test("no project command: X2, a blocked child with a commit, with a filter driver configured, stops with CHECKPOINT and runs no filter", () => {
    const f = filterFixture();
    const sha = child(f, 1, "T1", { blocked: "stuck" });
    const marker = join(outside(), "clean-ran");
    configureFilter(f, marker);
    const before = head(f);
    const r = merge(f, "T1");
    expect(existsSync(marker)).toBe(false);
    expect(r).toEqual({ code: 2, out: `CHECKPOINT T1: stuck; its commit ${sha} was not applied: ${FILTER}` });
    expect(head(f)).toBe(before);
    expect(git(f.root, "status", "--porcelain", "--", "src")).toBe("");
    expect(readWaveState(f.runDir)).toMatchObject({ serial: false, todos: { T1: { status: "blocked", commit: sha } } });
  });

  test("no project command: X3, a --confirmed retry with a filter driver configured stops with CHECKPOINT, records no receipt, and runs no filter", () => {
    const f = filterFixture();
    child(f, 1, "T1", { files: { "src/t1.ts": 'export const part = "T1";\n// Added validation\n' } });
    expect(merge(f, "T1").out).toContain("CHECKPOINT T1: 1 slop hits stay");
    const landed = head(f);
    write(f.runDir, "wave/T1/note", "the comment names the check the owner asked for\n");
    const marker = join(outside(), "clean-ran");
    configureFilter(f, marker);
    const r = merge(f, "T1", "--confirmed");
    expect(existsSync(marker)).toBe(false);
    expect(r.code).toBe(2);
    expect(r.out).toStartWith(`CHECKPOINT T1: ${FILTER}\nlanded commit: ${landed}`);
    expect(receipts(f).map((x) => x.todo)).toEqual(["T0"]);
    expect(stateOf(f, "T1")).toMatchObject({ status: "committed", landed });
  });

  test("no project command: X4, a ready commit whose path changed in the main checkout since its parent stops with CHECKPOINT, and no merge driver runs", () => {
    const lines = (first: string, last: string) => `${[first, ...Array.from({ length: 8 }, (_, i) => `line ${i + 2}`), last].join("\n")}\n`;
    const f = fixture((root) => {
      write(root, "src/t1.ts", lines("line 1", "line 10"));
      git(root, "add", "--", "src/t1.ts");
      git(root, "commit", "-q", "-m", "start t1");
    });
    const sha = child(f, 1, "T1", { files: { "src/t1.ts": lines("first", "line 10") } });
    // The owner changes another line of the same file after the slot was made.
    write(f.root, "src/t1.ts", lines("line 1", "last"));
    git(f.root, "commit", "-q", "-m", "owner work", "--", "src/t1.ts");
    const dir = outside();
    const marker = join(dir, "merge-ran");
    git(f.root, "config", "merge.default", "probe");
    git(f.root, "config", "merge.probe.driver", `touch '${marker}'; false`);
    // A plain cherry-pick, in a worktree of its own, runs the driver.
    const plain = join(dir, "plain");
    git(f.root, "worktree", "add", "-q", "--detach", plain, "HEAD");
    firesOnPlainGit(marker, () => spawnSync("git", ["cherry-pick", "--no-commit", sha], { cwd: plain, env: GIT_ENV }));
    const before = checkout(f);
    const r = merge(f, "T1");
    expect(existsSync(marker)).toBe(false);
    expect(r).toEqual({ code: 2, out: "CHECKPOINT T1: src/t1.ts changed in the main checkout since the commit's parent, and the merge runs no file-level merge" });
    expect(checkout(f)).toEqual(before);
    expect(stateOf(f, "T1")).toMatchObject({ status: "ready", commit: sha, landed: null });
  });

  test("no project command: X9, a merge with core.fsmonitor naming a hook merges and records its receipt without running the hook", () => {
    const f = fixture();
    child(f, 1, "T1");
    const dir = outside();
    const marker = join(dir, "monitor-ran");
    git(f.root, "config", "core.fsmonitor", program(dir, "monitor-hook", marker, 1));
    firesOnPlainGit(marker, () => git(f.root, "status", "--porcelain"));
    const r = merge(f, "T1");
    expect(existsSync(marker)).toBe(false);
    expect(r).toEqual({ code: 0, out: `MERGED T1 ${head(f)} seq 2` });
    expect(receipts(f).map((x) => `${x.todo} ${x.event}`)).toEqual(["T0 pass", "T1 pass"]);
  });

  test("no project command: X10, a merge with diff.external naming a program merges without running it", () => {
    const f = fixture();
    const sha = child(f, 1, "T1");
    const dir = outside();
    const marker = join(dir, "external-ran");
    git(f.root, "config", "diff.external", program(dir, "external-diff", marker));
    firesOnPlainGit(marker, () => git(f.root, "diff", `${sha}^`, sha));
    const r = merge(f, "T1");
    expect(existsSync(marker)).toBe(false);
    expect(r).toEqual({ code: 0, out: `MERGED T1 ${head(f)} seq 2` });
  });

  test("no project command: X11, a merge in a checkout that holds a submodule stops with CHECKPOINT, and the commit stays ready", () => {
    const f = fixture((root) => {
      const lib = outside();
      git(lib, "init", "-q");
      writeFileSync(join(lib, "engine.h"), "int engine_start(void);\n");
      git(lib, "add", "-A");
      git(lib, "commit", "-q", "-m", "engine");
      git(root, "-c", "protocol.file.allow=always", "submodule", "add", "-q", lib, "lib/engine");
      git(root, "commit", "-q", "-m", "add the engine");
    });
    const sha = child(f, 1, "T1");
    const before = checkout(f);
    const r = merge(f, "T1");
    expect(r).toEqual({ code: 2, out: `CHECKPOINT T1: ${REFUSED}HEAD's tree holds a submodule, lib/engine` });
    expect(checkout(f)).toEqual(before);
    expect(stateOf(f, "T1")).toMatchObject({ status: "ready", commit: sha, landed: null });
  });

  test("no project command: X13, a merge beside an untracked nested repository that names its own monitor hook stops with CHECKPOINT and runs the hook nowhere", () => {
    const f = fixture();
    const sha = child(f, 1, "T1");
    const dir = outside();
    const marker = join(dir, "monitor-ran");
    const nested = join(f.root, "vendor/tool");
    mkdirSync(nested, { recursive: true });
    git(nested, "init", "-q");
    git(nested, "config", "core.fsmonitor", program(dir, "monitor-hook", marker, 1));
    firesOnPlainGit(marker, () => git(nested, "status", "--porcelain"));
    const r = merge(f, "T1");
    expect(existsSync(marker)).toBe(false);
    expect(r).toEqual({ code: 2, out: `CHECKPOINT T1: ${REFUSED}the untracked list holds a nested repository, vendor/tool` });
    expect(stateOf(f, "T1")).toMatchObject({ status: "ready", commit: sha, landed: null });
  });
});

describe("merge-wave blocked handoff", () => {
  const slotPath = (f: Fixture, k: number): string => join(f.runDir, "slots", String(k));
  const stateOf = (f: Fixture) => readWaveState(f.runDir);
  /** The slot's index file as bytes: a merge never writes it. */
  const slotIndex = (f: Fixture, k: number): Buffer => readFileSync(git(slotPath(f, k), "rev-parse", "--path-format=absolute", "--git-path", "index").trim());
  /** A second commit in the child's slot, reported in place of the first. */
  const commitAgain = (f: Fixture, k: number, id: string): string => {
    const path = slotPath(f, k);
    write(path, `src/${id.toLowerCase()}.ts`, `export const part = "${id}, again";\n`);
    git(path, "add", "-A");
    git(path, "commit", "-q", "-m", `feat: part ${id} again`);
    const sha = git(path, "rev-parse", "HEAD").trim();
    write(join(f.runDir, "wave", id), "commit", `${sha}\n`);
    return sha;
  };
  /** A refusal: exactly `out` with exit 2, the main checkout and the build record as they were, and T1 still blocked in a wave whose serial flag is `serial`. */
  const refuses = (f: Fixture, out: string, serial = false): void => {
    const before = checkout(f);
    expect(merge(f, "T1")).toEqual({ code: 2, out });
    expect(checkout(f)).toEqual(before);
    expect(stateOf(f)).toMatchObject({ serial, todos: { T1: { status: "blocked" } } });
  };
  const PART_WAY = "the main checkout's index and working files may hold part of the work, on src/t1.ts, src/t1/extra.ts; nothing was undone, and a retry is refused while those paths hold changes";
  /** A fixture whose T1 also owns src/t1/, a directory that is read-only in the main checkout; a plain write there fails first. */
  const readOnlyFixture = (): Fixture => {
    const f = fixture(() => {}, { T1: "`src/t1.ts`, `src/t1/`" });
    const dir = join(f.root, "src/t1");
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o555);
    locked.push(dir);
    expect(() => writeFileSync(join(dir, "probe.ts"), "x\n")).toThrow();
    return f;
  };
  const TWO_FILES = { "src/t1.ts": "export const part = 1;\n", "src/t1/extra.ts": "export const extra = 1;\n" };
  /** Merges `todos` with a `git` first on PATH that runs the real one and, after the handoff's cherry-pick or apply, or after the git call `after` matches, makes the wave folder read-only, so only the last state write fails. */
  const mergeLockingWave = (f: Fixture, after = `*" cherry-pick "*|*" apply "*`, todos = "T1"): { code: number; out: string } => {
    const real = spawnSync("sh", ["-c", "command -v git"], { env: GIT_ENV, encoding: "utf8" }).stdout.trim();
    const bin = realpathSync(mkdtempSync(join(tmpdir(), "merge-wave-git-")));
    dirs.push(bin);
    const wave = join(f.runDir, "wave");
    locked.push(wave);
    writeFileSync(join(bin, "git"), `#!/bin/sh\n'${real}' "$@"\ncode=$?\ncase " $* " in *" --check "*) ;; ${after}) chmod 555 '${wave}' ;; esac\nexit $code\n`, { mode: 0o755 });
    const p = spawnSync("bun", [MERGE, PLAN, "--root", f.root, "--todos", todos], { cwd: f.root, env: { ...GIT_ENV, PATH: `${bin}:${GIT_ENV.PATH}` }, encoding: "utf8" });
    return { code: p.status ?? 1, out: `${p.stdout}${p.stderr}`.trim() };
  };

  test("blocked handoff: P1, a blocked commit that changes a path outside Owns stops with CHECKPOINT that names the commit", () => {
    const f = fixture();
    launchedBatch(f);
    const sha = child(f, 1, "T1", { blocked: "stuck", files: { "src/t1.ts": "half\n", "src/app.ts": `${APP}// stray\n` } });
    refuses(f, `CHECKPOINT T1: stuck; its commit ${sha} in slot 1 was not applied: the commit changes src/app.ts, outside Owns`);
  });

  test("blocked handoff: P2, a blocked commit whose path holds the owner's uncommitted change stops with CHECKPOINT", () => {
    const f = fixture();
    launchedBatch(f);
    const sha = child(f, 1, "T1", { blocked: "stuck" });
    write(f.root, "src/t1.ts", "the owner's draft\n");
    refuses(f, `CHECKPOINT T1: stuck; its commit ${sha} in slot 1 was not applied: src/t1.ts holds uncommitted changes in the main checkout`);
  });

  test("blocked handoff: P3, a blocked commit whose path changed in the main checkout since its parent stops with CHECKPOINT", () => {
    const lines = (first: string, last: string) => `${[first, ...Array.from({ length: 8 }, (_, i) => `line ${i + 2}`), last].join("\n")}\n`;
    const f = fixture((root) => {
      write(root, "src/t1.ts", lines("line 1", "line 10"));
      git(root, "add", "--", "src/t1.ts");
      git(root, "commit", "-q", "-m", "start t1");
    });
    launchedBatch(f);
    const sha = child(f, 1, "T1", { blocked: "stuck", files: { "src/t1.ts": lines("first", "line 10") } });
    write(f.root, "src/t1.ts", lines("line 1", "last"));
    git(f.root, "commit", "-q", "-m", "owner work", "--", "src/t1.ts");
    refuses(f, `CHECKPOINT T1: stuck; its commit ${sha} in slot 1 was not applied: src/t1.ts changed in the main checkout since the commit's parent, and the merge runs no file-level merge`);
  });

  test("blocked handoff: P4, a cherry-pick that fails after its first write says the main checkout may hold part of the work, keeps the serial flag, and a second run is refused and applies nothing", () => {
    const f = readOnlyFixture();
    launchedBatch(f);
    const sha = child(f, 1, "T1", { blocked: "stuck", files: TWO_FILES });
    const r = merge(f, "T1");
    expect(r.code).toBe(2);
    expect(r.out).toStartWith(`CHECKPOINT T1: stuck; git cherry-pick --no-commit of commit ${sha} in slot 1 failed: `);
    expect(r.out).toEndWith(PART_WAY);
    // The first write landed before the read-only directory refused the second.
    expect(read(f.root, "src/t1.ts")).toBe(TWO_FILES["src/t1.ts"]);
    expect(stateOf(f)).toMatchObject({ serial: false, todos: { T1: { status: "blocked", commit: sha } } });
    refuses(f, `CHECKPOINT T1: stuck; its commit ${sha} in slot 1 was not applied: src/t1.ts holds uncommitted changes in the main checkout`);
  });

  test("blocked handoff: P5, a commit beside one more slot edit, in a wave not marked serial, stops with CHECKPOINT that names the slot and the commit, and writes nothing to the slot", () => {
    const f = fixture();
    launchedBatch(f);
    const sha = child(f, 1, "T1", { blocked: "stuck" });
    write(slotPath(f, 1), "src/t1.ts", "one more edit\n");
    const index = slotIndex(f, 1);
    refuses(f, `CHECKPOINT T1: stuck; its commit ${sha} in slot 1 was not applied: the slot also holds uncommitted edits: src/t1.ts`);
    expect(slotIndex(f, 1).equals(index)).toBe(true);
    expect(git(slotPath(f, 1), "status", "--porcelain")).toBe(" M src/t1.ts\n");
  });

  test("blocked handoff: P6, two commits in the slot with the second reported stops with CHECKPOINT", () => {
    const f = fixture();
    launchedBatch(f);
    const first = child(f, 1, "T1", { blocked: "stuck" });
    const second = commitAgain(f, 1, "T1");
    refuses(f, `CHECKPOINT T1: stuck; its commit ${second} in slot 1 was not applied: the commit's parent ${first} is not in the main checkout's history`);
  });

  test("blocked handoff: P7, no commit reported while the slot's HEAD holds one stops with CHECKPOINT that names the slot", () => {
    const f = fixture();
    launchedBatch(f);
    const sha = child(f, 1, "T1", { blocked: "stuck" });
    rmSync(join(f.runDir, "wave/T1/commit"));
    refuses(f, `CHECKPOINT T1: stuck; it reported no commit, but slot 1 holds commit ${sha}, which is not in the main checkout's history; its work stays in slot 1`);
  });

  test("blocked handoff: P8, a reported commit while the wave state names no slot stops with CHECKPOINT", () => {
    const f = fixture();
    const sha = child(f, 1, "T1", { blocked: "stuck" });
    refuses(f, `CHECKPOINT T1: stuck; its commit ${sha} was not applied: the wave state names no slot`);
  });

  test("blocked handoff: P9, a second run after a handoff, with a commit and without, prints FALLBACK and changes nothing", () => {
    for (const options of [{ blocked: "stuck" }, { blocked: "stuck", commit: false }] as Child[]) {
      const f = fixture();
      launchedBatch(f);
      child(f, 1, "T1", options);
      expect(merge(f, "T1").code).toBe(1);
      expect(stateOf(f)?.todos.T1.status).toBe("failed");
      const before = checkout(f);
      const state = read(f.runDir, "wave/state.json");
      expect(merge(f, "T1")).toEqual({ code: 1, out: "FALLBACK T1: its work was left in the main checkout earlier, uncommitted" });
      expect(checkout(f)).toEqual(before);
      expect(read(f.runDir, "wave/state.json")).toBe(state);
    }
  });

  test("blocked handoff: P10, a ready commit whose parent is not in the main checkout's history stops with CHECKPOINT and stays ready", () => {
    const f = fixture();
    const first = child(f, 1, "T1");
    const second = commitAgain(f, 1, "T1");
    const before = checkout(f);
    expect(merge(f, "T1")).toEqual({ code: 2, out: `CHECKPOINT T1: the commit's parent ${first} is not in the main checkout's history` });
    expect(checkout(f)).toEqual(before);
    expect(stateOf(f)).toMatchObject({ serial: false, todos: { T1: { status: "ready", commit: second, landed: null } } });
  });

  test("blocked handoff: P11, a working-file apply that fails after the staged layer was applied says the index may hold part of the work, and a second run is refused and applies nothing; a file system failure before the first write names the slot and applies nothing", () => {
    // A temporary directory that cannot be made fails before either apply: the CHECKPOINT names the slot and says nothing was applied.
    const e = fixture();
    launchedBatch(e);
    child(e, 1, "T1", { commit: false, blocked: "stuck" });
    const untouched = checkout(e);
    const missing = join(e.root, "no-such-tmp");
    const p = spawnSync("bun", [MERGE, PLAN, "--root", e.root, "--todos", "T1"], { cwd: e.root, env: { ...GIT_ENV, TMPDIR: missing }, encoding: "utf8" });
    const early = `${p.stdout}${p.stderr}`.trim();
    expect(p.status).toBe(2);
    expect(early).toStartWith("CHECKPOINT T1: stuck; it made no commit, and its edits stay in slot 1: ");
    expect(early).toContain(missing);
    expect(early).toEndWith("; nothing was applied");
    expect(checkout(e)).toEqual(untouched);
    expect(stateOf(e)).toMatchObject({ serial: false, todos: { T1: { status: "blocked" } } });
    // The edits are still in the slot, so a run with a working temporary directory hands them over.
    expect(merge(e, "T1")).toEqual({ code: 1, out: "FALLBACK T1: stuck; its edits in slot 1 stay in the main checkout, uncommitted" });

    const f = readOnlyFixture();
    launchedBatch(f);
    child(f, 1, "T1", { commit: false, blocked: "stuck", files: TWO_FILES });
    git(slotPath(f, 1), "add", "--", "src/t1.ts");
    const r = merge(f, "T1");
    expect(r.code).toBe(2);
    expect(r.out).toStartWith("CHECKPOINT T1: stuck; git apply of its working edits in slot 1 failed after its staged edits reached the index: ");
    expect(r.out).toEndWith(PART_WAY);
    expect(git(f.root, "show", ":src/t1.ts")).toBe(TWO_FILES["src/t1.ts"]);
    expect(stateOf(f)).toMatchObject({ serial: false, todos: { T1: { status: "blocked" } } });
    refuses(f, "CHECKPOINT T1: stuck; it made no commit, and its edits stay in slot 1: src/t1.ts holds uncommitted changes in the main checkout");

    // More than five paths: the line names every one, so the owner can reconcile them all.
    const g = readOnlyFixture();
    launchedBatch(g);
    const six = ["src/t1.ts", ...["a", "b", "c", "d", "e"].map((name) => `src/t1/${name}.ts`)];
    child(g, 1, "T1", { commit: false, blocked: "stuck", files: Object.fromEntries(six.map((p) => [p, `export const at = "${p}";\n`])) });
    git(slotPath(g, 1), "add", "--", "src/t1.ts");
    const many = merge(g, "T1");
    expect(many.code).toBe(2);
    expect(many.out).toEndWith(`may hold part of the work, on ${six.join(", ")}; nothing was undone, and a retry is refused while those paths hold changes`);
  });

  test("blocked handoff: P12, no commit and no edits prints FALLBACK, holds the todo failed, and resume names it with no wave key and no recovery", () => {
    const f = fixture();
    launchedBatch(f);
    child(f, 1, "T1", { commit: false, blocked: "stuck", files: {} });
    expect(merge(f, "T1")).toEqual({ code: 1, out: "FALLBACK T1: stuck; it made no commit and left no edits in slot 1, so nothing was applied" });
    expect(stateOf(f)).toMatchObject({ serial: true, todos: { T1: { status: "failed" } } });
    const r = resume(f);
    expect([r.errors, r.nextTodo, r.recoveryRequired]).toEqual([[], "T1", false]);
    expect(["launched", "ready", "kept", "receipt", "parallel"].filter((key) => key in r)).toEqual([]);

    // The wave state cannot be saved after the empty slot was read: the CHECKPOINT names the slot and says nothing was applied.
    const g = fixture();
    launchedBatch(g);
    child(g, 1, "T1", { commit: false, blocked: "stuck", files: {} });
    const before = checkout(g);
    const failed = mergeLockingWave(g, `*" --others "*`);
    expect(failed.code).toBe(2);
    expect(failed.out).toStartWith("CHECKPOINT T1: stuck; it made no commit and left no edits in slot 1, so nothing was applied, but the wave state still holds T1 as blocked, because it could not be saved: ");
    expect(failed.out).toEndWith("; run the merge again once the wave state can be written");
    expect(checkout(g)).toEqual(before);
    expect(stateOf(g)).toMatchObject({ serial: false, todos: { T1: { status: "blocked" } } });
  });

  test("blocked handoff: P13, a whole commit whose child recorded a failing check prints FALLBACK, holds the todo failed, and resume asks for recovery; when the wave state cannot be saved after the handoff, a CHECKPOINT says where the work is", () => {
    const f = fixture();
    launchedBatch(f);
    child(f, 1, "T1", { blocked: "qa:happy fails", failing: "qa:happy" });
    expect(merge(f, "T1")).toEqual({ code: 1, out: "FALLBACK T1: qa:happy fails; its changes stay in the main checkout, uncommitted" });
    expect(git(f.root, "status", "--porcelain", "--", "src")).toBe("A  src/t1.ts\n");
    expect(stateOf(f)).toMatchObject({ serial: true, todos: { T1: { status: "failed" } } });
    const r = resume(f);
    expect([r.nextTodo, r.recoveryRequired, "launched" in r]).toEqual(["T1", true, false]);

    // The last state write fails after the work reached the main checkout, with a commit and without: nothing is rolled back.
    for (const [options, status] of [
      [{ blocked: "stuck" }, "A  src/t1.ts\n"],
      [{ blocked: "stuck", commit: false }, "?? src/t1.ts\n"],
    ] as [Child, string][]) {
      const g = fixture();
      launchedBatch(g);
      const sha = child(g, 1, "T1", options);
      const source = sha === "" ? "slot 1" : `commit ${sha} in slot 1`;
      const failed = mergeLockingWave(g);
      expect(() => writeFileSync(join(g.runDir, "wave", "probe"), "x\n")).toThrow();
      expect(failed.code).toBe(2);
      expect(failed.out).toStartWith(`CHECKPOINT T1: stuck; the main checkout already holds its work from ${source}, uncommitted, on src/t1.ts, but the wave state still holds T1 as blocked, because it could not be saved: `);
      expect(failed.out).toEndWith("; nothing was undone. Do not merge T1 again: finish it from the main checkout, or reconcile those paths by hand first");
      expect(git(g.root, "status", "--porcelain", "--", "src")).toBe(status);
      expect(stateOf(g)).toMatchObject({ serial: false, todos: { T1: { status: "blocked" } } });
    }
  });

  test("blocked handoff: P14, after the first of two blocked children is handed over and passes, the second, with an edit beside its commit, stops with CHECKPOINT in a wave that stays serial", () => {
    const f = fixture();
    launchedBatch(f);
    child(f, 1, "T1", { blocked: "stuck" });
    const t2 = child(f, 2, "T2", { blocked: "stuck too" });
    write(slotPath(f, 2), "src/t2.ts", "one more edit\n");
    expect(merge(f, "T1,T2")).toEqual({ code: 1, out: "FALLBACK T1: stuck; its changes stay in the main checkout, uncommitted" });
    expect(stateOf(f)).toMatchObject({ serial: true, todos: { T1: { status: "failed" }, T2: { status: "blocked", commit: t2 } } });

    expect(bun(f.root, RECORD, PLAN, "--root", f.root, "--todo", "T1", "--event", "recovery", "--note", "T1 changes from the blocked slot").code).toBe(0);
    git(f.root, "commit", "-q", "-m", "feat: part T1", "--", "src/t1.ts", DIR);
    expect(bun(f.root, RECORD, PLAN, "--root", f.root, "--todo", "T1", "--event", "pass", "--commit", "HEAD", ...checkArgs(CHECK_IDS)).code).toBe(0);

    const before = checkout(f);
    expect(merge(f, "T1,T2")).toEqual({ code: 2, out: `CHECKPOINT T2: stuck too; its commit ${t2} in slot 2 was not applied: the slot also holds uncommitted edits: src/t2.ts` });
    expect(checkout(f)).toEqual(before);
    expect(stateOf(f)).toMatchObject({ serial: true, todos: { T2: { status: "blocked", commit: t2 } } });
  });

  /* From the merge's first read of a blocked result until its handoff, every stop names the slot and the commit, and applies nothing of it. */
  const KEPT_END = "; nothing of it was applied";

  test("blocked slot named: a first wave state save that fails, with a commit, without one, and with no slot named, stops with CHECKPOINT that names the slot and the commit, and changes neither the checkout nor the wave state", () => {
    for (const [options, batch] of [
      [{ blocked: "stuck" }, true],
      [{ blocked: "stuck", commit: false }, true],
      [{ blocked: "stuck" }, false],
    ] as [Child, boolean][]) {
      const f = fixture();
      if (batch) launchedBatch(f);
      const sha = child(f, 1, "T1", options);
      const statePath = join(f.runDir, "wave/state.json");
      const state = existsSync(statePath) ? read(f.runDir, "wave/state.json") : null;
      const before = checkout(f);
      const wave = join(f.runDir, "wave");
      chmodSync(wave, 0o555);
      locked.push(wave);
      const r = merge(f, "T1");
      const work = sha === "" ? "it made no commit, and its edits stay in slot 1" : batch ? `its commit ${sha} stays in slot 1` : `its commit ${sha} stays where the child left it, as the wave state names no slot`;
      expect({ batch, sha, code: r.code, lines: r.out.split("\n").length }).toEqual({ batch, sha, code: 2, lines: 1 });
      expect(r.out).toStartWith("CHECKPOINT T1: stuck; the merge stopped before its handoff: cannot create ");
      expect(r.out).toEndWith(`; ${work}${KEPT_END}`);
      expect(checkout(f)).toEqual(before);
      if (batch) expect(read(f.runDir, "wave/state.json")).toBe(state);
      else expect(existsSync(statePath)).toBe(false);
    }
  });

  test("blocked slot named: an earlier sibling's CHECKPOINT names the blocked todo's slot and commit after its own line, and applies nothing of it", () => {
    const f = fixture();
    launchedBatch(f);
    child(f, 1, "T1", { digest: false });
    const t2 = child(f, 2, "T2", { blocked: "stuck" });
    const before = checkout(f);
    expect(merge(f, "T1,T2")).toEqual({ code: 2, out: `CHECKPOINT T1: no digest file was written\nCHECKPOINT T2: stuck; the merge stopped at T1 before its handoff; its commit ${t2} stays in slot 2${KEPT_END}` });
    expect(checkout(f)).toEqual(before);
    expect(stateOf(f)).toMatchObject({ serial: false, todos: { T2: { status: "blocked", commit: t2, slot: 2 } } });
  });

  test("blocked slot named: a failure while an earlier sibling merges names the blocked todo's slot and commit, and applies nothing of it", () => {
    const f = fixture();
    launchedBatch(f);
    child(f, 1, "T1");
    const t2 = child(f, 2, "T2", { blocked: "stuck" });
    // The wave folder turns read-only after T1's cherry-pick, so the state save after its commit fails.
    const r = mergeLockingWave(f, `*" cherry-pick "*`, "T1,T2");
    expect(r.code).toBe(2);
    expect(r.out).toStartWith("CHECKPOINT T2: stuck; the merge stopped at T1 before its handoff: cannot create ");
    expect(r.out).toEndWith(`; its commit ${t2} stays in slot 2${KEPT_END}`);
    expect(git(f.root, "status", "--porcelain", "--", "src")).toBe("");
    expect(filesOf(f, head(f))).not.toContain("src/t2.ts");
  });

  test("blocked slot named: a stop on a landed sibling without its receipt names the blocked todo's slot and commit, and applies nothing of it", () => {
    const f = fixture();
    launchedBatch(f);
    child(f, 1, "T1", { files: { "src/t1.ts": 'export const part = "T1";\n// Added validation\n' } });
    expect(merge(f, "T1").out).toContain("CHECKPOINT T1: 1 slop hits stay");
    const t2 = child(f, 2, "T2", { blocked: "stuck" });
    const before = checkout(f);
    const state = read(f.runDir, "wave/state.json");
    const r = merge(f, "T2");
    expect(r.code).toBe(2);
    expect(r.out.split("\n")).toEqual(["CHECKPOINT T1: the wave state holds it as committed without its pass receipt; merge it first, with --todos T1, before T2", `CHECKPOINT T2: stuck; the merge stopped at T1 before its handoff; its commit ${t2} stays in slot 2${KEPT_END}`]);
    expect(checkout(f)).toEqual(before);
    expect(read(f.runDir, "wave/state.json")).toBe(state);
  });
});

describe("merge-wave unfinished first", () => {
  test("unfinished first: S4, the merge of a later sibling while an earlier one is committed without a receipt stops with CHECKPOINT that names the earlier one, and HEAD is unchanged", () => {
    const f = fixture();
    launchedBatch(f);
    // A kept slop hit lands T1's commit and leaves its receipt for the owner's yes.
    child(f, 1, "T1", { files: { "src/t1.ts": 'export const part = "T1";\n// Added validation\n' } });
    expect(merge(f, "T1").out).toContain("CHECKPOINT T1: 1 slop hits stay");
    const landed = head(f);
    expect(readWaveState(f.runDir)?.todos.T1).toMatchObject({ status: "committed", landed });
    child(f, 2, "T2");
    const before = checkout(f);
    const state = readFileSync(join(f.runDir, "wave/state.json"));
    const r = merge(f, "T2");
    expect(r.code).toBe(2);
    expect(r.out).toStartWith("CHECKPOINT T1: the wave state holds it as committed without its pass receipt");
    expect(head(f)).toBe(landed);
    expect(checkout(f)).toEqual(before);
    expect(readFileSync(join(f.runDir, "wave/state.json")).equals(state)).toBe(true);
    expect(receipts(f).map((x) => x.todo)).toEqual(["T0"]);
  });

  test("unfinished first: S5, the merge of another wave's todos while the wave state holds an unfinished todo exits 2 and leaves the wave state as it was", () => {
    const f = fixture();
    child(f, 1, "T1");
    for (const status of ["running", "ready", "blocked", "committed", "merged"]) {
      const text = `${JSON.stringify({ wave: 2, serial: false, todos: { T9: { slot: 1, status, commit: null, landed: null } } })}\n`;
      write(f.runDir, "wave/state.json", text);
      const before = checkout(f);
      const r = merge(f, "T1");
      expect([status, r.code, r.out]).toEqual([status, 2, `error: wave 2 still holds T9 as ${status} without its pass receipt; merge that wave first`]);
      expect(read(f.runDir, "wave/state.json")).toBe(text);
      expect(checkout(f)).toEqual(before);
    }
  });
});
