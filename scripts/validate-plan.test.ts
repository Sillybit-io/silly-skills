/**
 * Tests for the bundled plan validator, the plan-review skill's validate-plan module.
 *
 * Every fixture is generated in a fresh temp directory. Snapshots are written by
 * an independent minimal implementation in this file, not by the validator or by
 * plan-builder's capture helper, so the two implementations check each other.
 */

import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { main as recordMain } from "../skills/planning/plan-builder/scripts/record-receipt.ts";
import {
  amendRefusal,
  canonicalJson,
  canonicalSpecDigest,
  citedSources,
  conversionRefusal,
  FORMAT_1_MESSAGE,
  filePathWords,
  lateIncluded,
  ownsEntriesOverlap,
  ownsOverlap,
  parsePlan,
  planIgnored,
  planScope,
  qaLabels,
  readWaveState,
  requiredCheckIds,
  requiredTargets,
  resolveLinks,
  SCOPE_SUBSECTIONS,
  SECTIONS,
  TODO_FIELDS,
  type Todo,
  todoDigest,
  validatePlan,
  waveHint,
} from "./validate-plan.ts";

// Resume scenarios create git repositories and snapshots; each takes a few seconds.
setDefaultTimeout(30_000);

const repo = join(import.meta.dir, "..");
const bundled = join(repo, "skills/planning/plan-review/scripts/validate-plan.ts");
const rootCli = join(import.meta.dir, "validate-plan.ts");
const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "validate-plan-test-"));
  roots.push(dir);
  return dir;
}

/** Git's global and system configuration point at nothing, so a filter driver of the machine's own configuration reaches no fixture. */
const NO_HOST_CONFIG = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

// The validator runs in-process and the CLI inherits the environment, so the test process itself drops the host configuration, and gets it back after the suite.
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

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "Fixture",
  GIT_AUTHOR_EMAIL: "fixture@example.com",
  GIT_COMMITTER_NAME: "Fixture",
  GIT_COMMITTER_EMAIL: "fixture@example.com",
  ...NO_HOST_CONFIG,
};

function git(root: string, ...args: string[]): Buffer {
  return execFileSync("git", ["-c", "commit.gpgSign=false", ...args], { cwd: root, env: GIT_ENV });
}

const sha = (data: string | Buffer): string => createHash("sha256").update(data).digest("hex");

/** Independent canonical JSON: sorted keys, no whitespace. */
function canon(value: unknown): string {
  return JSON.stringify(value, (_key, val) => (val && typeof val === "object" && !Array.isArray(val) ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : val));
}

/** Independent main-plan digest for fixture plans, which have no fenced boxes. */
function fixtureMainDigest(text: string): string {
  const kept = text
    .split("\n")
    .filter((line, i, all) => !(/^(status|review_round):/.test(line) && all.indexOf("---", 1) > i))
    .map((line) => (/^- \[[ x]\] (Open|Done)$/.test(line) ? "- [ ] Open" : line));
  while (kept.length > 0 && kept[kept.length - 1] === "") kept.pop();
  return sha(`${kept.join("\n")}\n`);
}

/** Independent spec digest: both digests in hex, one per line. */
function fixtureSpecDigest(text: string, evidence: string): string {
  return sha(`${fixtureMainDigest(text)}\n${sha(`${evidence.replace(/\n$/, "")}\n`)}\n`);
}

/* ── fixture project and plan ──────────────────────────────────────────────── */

const APP = ["export function start(config: string): string {", "  return register(config);", "}", "", "export function register(name: string): string {", "  return `registered:${name}`;", "}", ""].join("\n");
const CLI = ['import { start } from "./app";', 'console.log(start("default"));', ""].join("\n");
const README = "# Fixture\n\nA fixture project.\n";
const STEM = "2026-09-29-fixture";
const DIR = `docs/plans/${STEM}`;
const PLAN = `${DIR}/${STEM}.md`;
const EVIDENCE = `${DIR}/${STEM}.evidence-index.md`;
const REVIEWS = `${DIR}/${STEM}.reviews.md`;
const GATE = `${DIR}/${STEM}.gate-record.json`;
const BUILD = `${DIR}/${STEM}.build.md`;
const LINKS = `Files: [Evidence index](${STEM}.evidence-index.md) · [Reviews](${STEM}.reviews.md) · [Gate record](${STEM}.gate-record.json) · [Build](${STEM}.build.md)`;

function makeProject(): string {
  const root = tempDir();
  git(root, "init", "-q");
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src/app.ts"), APP);
  writeFileSync(join(root, "src/cli.ts"), CLI);
  writeFileSync(join(root, "README.md"), README);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "baseline");
  mkdirSync(join(root, DIR), { recursive: true });
  return root;
}

function lines(text: string, a: number, b: number): string {
  return text
    .split("\n")
    .slice(a - 1, b)
    .join("\n");
}

const read = (root: string, rel: string): string => readFileSync(join(root, rel), "utf8");
const write = (root: string, rel: string, text: string): void => writeFileSync(join(root, rel), text);

type PlanOptions = {
  status?: string;
  reviewRound?: number;
  mutateIndex?: (index: Record<string, unknown>) => void;
  mutate?: (text: string) => string;
};

function evidenceIndex(root: string): Record<string, unknown> {
  const app = read(root, "src/app.ts");
  const cli = read(root, "src/cli.ts");
  return {
    schemaVersion: 2,
    citations: [
      { id: "C1", kind: "source", path: "src/app.ts", startLine: 1, endLine: 3, sha256: sha(app) },
      { id: "C2", kind: "source", path: "src/cli.ts", startLine: 1, endLine: 2, sha256: sha(cli) },
      { id: "C3", kind: "self" },
      { id: "C4", kind: "planned", path: "src/new.ts", createdBy: "T2" },
      { id: "C5", kind: "external", url: "https://example.com/spec", version: "1.0", accessed: "2026-09-29", excerpt: "start registers", obligation: "MH1" },
      { id: "C6", kind: "source", path: "src/app.ts", startLine: 5, endLine: 7, sha256: sha(app) },
    ],
    coverage: [{ id: "V1", paths: ["src/app.ts", "src/cli.ts"], citationIds: ["C1", "C2", "C6"], state: "inspected" }],
    frontier: [],
    flows: [{ id: "FL1", requirementIds: ["MH1"], todoIds: ["T1"], evidenceIds: ["C1"], entry: "cli start", startingState: "clean checkout", effects: ["call start", "register name"], recovery: "none needed; pure function", counterexample: "empty config name" }],
    baseline: { revision: "fixture", dirty: [], checks: [{ command: "bun test", exit: 0, result: "fixture baseline" }] },
  };
}

function evidenceText(blocks: unknown[]): string {
  return `# Evidence index: Fixture plan\n\n${blocks.map((b) => `\`\`\`json\n${JSON.stringify(b, null, 2)}\n\`\`\`\n`).join("\n")}`;
}

/** Writes the evidence index file for the plan and returns the main plan's text. */
function planText(root: string, options: PlanOptions = {}): string {
  const index = evidenceIndex(root);
  options.mutateIndex?.(index);
  write(root, EVIDENCE, evidenceText([index]));
  const text = `---
title: Fixture plan
request: "Add a greeting to the fixture."
source: chat
date: 2026-09-29
status: ${options.status ?? "planned"}
tier: standard
intent: change
branch: feat/fixture
ui: no
review: optional
review_round: ${options.reviewRound ?? 0}
---

<!-- markdownlint-disable-next-line MD025 -->
# Fixture plan

${LINKS}

## TL;DR

- Effort: S — fixture.

## Scope

### IS / GAP ledger

| Gap | IS today (evidence) | GAP |
| --- | --- | --- |
| G1 | \`src/app.ts:1-3\` — start registers the config | No greeting |
| G2 | \`src/cli.ts:1\` and \`:2\` — the CLI calls start | No flag |

### Risks

| Risk | What breaks | Mitigation | Carried by |
| --- | --- | --- | --- |
| R1 | Registration | Keep register | T1 |

### Must have

- MH1: A greeting.
- MH2: A flag.

### Must NOT have

- MN1: No network access.

### Critical flows

- FL1: CLI start.

### Baseline

Clean fixture.

## Research

No useful public source found.

## Questions

### Product

- Who it is for — answer: fixture users.

### Technical

- Where it lives — answer: src/app.ts.

## Design

Diagram: omitted — a two-file change.

## Execution strategy

Finish T0, then each wave in order, then the final wave.

- T0 runs alone before wave 1.
- Wave 1: T1
- Wave 2: T2 — needs T1

## Todos

Every todo starts with \`- [ ] Open\`.

\`\`\`markdown
### T9 — Example inside a fence is not a todo

- [ ] Open
\`\`\`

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
- Commit: no.

### T1 — Add the greeting

- [ ] Open
- Do: change start.
- Must not: break register.
- Closes gap: G1.
- Depends on: T0.
- References: \`src/app.ts:1-3\`.
- Acceptance: \`bun test\` passes.
- QA scenario: happy — greets; failure — empty name.
- Strict: no.
- Commit: no.

### T2 — Add the flag

- [ ] Open
- Do: add the flag.
- Must not: change register.
- Closes gap: G2.
- Depends on: T1.
- References: \`src/cli.ts:1-2\`, \`src/app.ts:5-7\`, \`src/new.ts\`.
- Acceptance: \`bun test\` passes.
- QA scenario: happy — flag works; failure — unknown flag.
- Strict: no.
- Commit: no.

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
| G2 | T2 | tests |
`;
  return options.mutate ? options.mutate(text) : text;
}

function writePlan(root: string, text: string): void {
  write(root, PLAN, text);
}

/** The current spec digest: the main plan plus the evidence index file on disk. */
function specOf(root: string, text: string): string {
  return canonicalSpecDigest(text, read(root, EVIDENCE));
}

/* ── gate records ──────────────────────────────────────────────────────────── */

const ALL_TARGETS = [
  "MH1",
  "MH2",
  "MN1",
  "T0.start",
  "T0.acceptance",
  "T0.qa",
  "T1.start",
  "T1.acceptance",
  "T1.qa",
  "T2.start",
  "T2.acceptance",
  "T2.qa",
  "dep:T1:T0",
  "dep:T2:T1",
  "F1.acceptance",
  "F2.acceptance",
  "F3.acceptance",
  "F4.acceptance",
  "flow:FL1",
  "contract:C5",
  "check:A",
  "check:B",
  "check:C",
  "check:D",
  "check:E",
  "check:F",
  "check:G",
  "check:H",
  "check:I",
  "check:J",
];

type Obligation = { id: string; targets: string[]; evidenceIds: string[]; observed: string; plannedQa: string; status: string; required?: boolean };

type GateOptions = {
  round?: number;
  verdict?: string;
  obligations?: Obligation[];
  blockers?: unknown[];
  flowStatus?: string;
  checkStatus?: string;
  evidence?: unknown[];
  renderStatus?: (o: Obligation) => string;
  renderVerdict?: string;
  history?: string;
  /** Obligation ids to leave out of the rendered list. */
  hide?: string[];
  /** Blocker paragraphs to render under '#### Blockers'. */
  blockerText?: string[];
};

function gateRecord(root: string, planDigest: string, options: GateOptions = {}) {
  const obligations = options.obligations ?? [{ id: "O1", targets: ALL_TARGETS, evidenceIds: ["C1", "P1"], observed: "start and register traced; probe passed", plannedQa: "Q1", status: "verified" }];
  return {
    schemaVersion: 2,
    round: options.round ?? 1,
    planDigest,
    repository: { revision: git(root, "rev-parse", "HEAD").toString().trim(), dirty: [PLAN] },
    sources: [{ path: "README.md", sha256: sha(readFileSync(join(root, "README.md"))) }],
    evidence: options.evidence ?? [
      { id: "P1", kind: "probe", command: "bun -e 'start(\"x\")'", inputs: "fixture", exit: 0, result: "registered:x", omissions: "none" },
      { id: "Q1", kind: "planned-qa", command: "bun test" },
    ],
    obligations,
    flows: [{ id: "FL1", status: options.flowStatus ?? "verified", counterexample: "empty config name", evidenceIds: ["P1"] }],
    checks: Object.fromEntries("ABCDEFGHIJ".split("").map((l) => [l, { status: options.checkStatus ?? "verified", evidenceIds: ["C1"], observed: `check ${l} done` }])),
    blockers: options.blockers ?? [],
    verdict: options.verdict ?? "OKAY",
  };
}

type Gate = ReturnType<typeof gateRecord>;

/** One round's body as plan-review writes it: open obligations only, no gate record fence. */
function renderRound(gate: Gate, options: GateOptions = {}): string {
  const obligations = gate.obligations as Obligation[];
  const required = obligations.filter((o) => o.required !== false);
  const verified = required.filter((o) => o.status === "verified").length;
  const flows = gate.flows.filter((f) => f.status === "verified").length;
  const blockers = (gate.blockers as unknown[]).length;
  const verdictText = options.renderVerdict ?? (gate.verdict === "REJECT" ? `REJECT (${blockers} blockers)` : gate.verdict);
  const listed = obligations.filter((o) => o.status !== "verified").filter((o) => !(options.hide ?? []).includes(o.id));
  const status = (o: Obligation) => (options.renderStatus ? options.renderStatus(o) : o.status);
  const blockerList = options.blockerText ? `#### Blockers\n\n${options.blockerText.map((b, i) => `${i + 1}. ${b}`).join("\n")}\n\n` : "";
  const ledger =
    listed.length === 0
      ? ""
      : `#### Open obligations

| Obligation | Targets | Evidence | Observed | Status |
| --- | --- | --- | --- | --- |
${listed.map((o) => `| ${o.id} | ${o.targets.join(", ")} | ${o.evidenceIds.join(", ")} | ${o.observed} | ${status(o)} |`).join("\n")}

`;
  return `### Round ${gate.round}

**Verdict:** PLAN-REVIEW: ${verdictText}

**Scope:** whole plan; ${verified}/${required.length} required obligations verified; ${flows}/1 critical flows verified.

${blockerList}${ledger}`;
}

function historyTable(entries: [number, string, number, string?][]): string {
  return `| Round | Date | Verdict | Blockers | Summary |
| --- | --- | --- | --- | --- |
${entries.map(([n, v, b, s]) => `| ${n} | 2026-09-29 | ${v} | ${b} | ${s ?? "fixture round"} |`).join("\n")}
`;
}

/** Writes the reviews file with the given history and round bodies, newest first. */
function writeReviews(root: string, history: string, rounds: string[]): void {
  write(root, REVIEWS, `# Reviews: Fixture plan\n\n## Review\n\n${history}\n${rounds.join("\n")}`);
}

function writeGate(root: string, gate: unknown): void {
  write(root, GATE, `${JSON.stringify(gate, null, 2)}\n`);
}

/** Writes a plan with one review round and returns the main plan's text. */
function reviewedPlan(root: string, options: GateOptions & { status?: string; mutateGate?: (g: Gate) => void; mutatePlan?: (t: string) => string; mutateIndex?: (index: Record<string, unknown>) => void } = {}): string {
  const status = options.status ?? (options.verdict && options.verdict !== "OKAY" ? "planned" : "reviewed");
  const text = planText(root, { status, reviewRound: options.round ?? 1, mutate: options.mutatePlan, mutateIndex: options.mutateIndex });
  writePlan(root, text);
  const gate = gateRecord(root, specOf(root, text), options);
  options.mutateGate?.(gate);
  writeGate(root, gate);
  writeReviews(root, options.history ?? historyTable([[gate.round, gate.verdict, (gate.blockers as unknown[]).length]]), [renderRound(gate, options)]);
  return text;
}

function run(root: string, flags: string[] = []) {
  return validatePlan(PLAN, { root, review: flags.includes("--review"), resume: flags.includes("--resume") });
}

function codes(result: { errors: { code: string }[] }): string[] {
  return result.errors.map((e) => e.code);
}

/* ── independent snapshot writer (D4 manifest format) ──────────────────────── */

type TLayer = Record<string, unknown>;

/** Independent include walk: a file or link is one path, and a directory adds every path below it, without following links. */
function walkIncluded(root: string, rel: string): string[] {
  let st: ReturnType<typeof lstatSync>;
  try {
    st = lstatSync(join(root, rel));
  } catch {
    return [rel];
  }
  if (!st.isDirectory()) return [rel];
  return readdirSync(join(root, rel)).flatMap((name) => walkIncluded(root, `${rel}/${name}`));
}

function snapshot(root: string, rel: string, options: { carry?: string[]; reports?: string[]; include?: string[] } = {}) {
  const out = join(root, ".git", rel);
  mkdirSync(join(out, "objects"), { recursive: true });
  const objects = new Map<string, Buffer>();
  const layer = (data: Buffer, mode: string): TLayer => {
    const digest = sha(data);
    objects.set(digest, data);
    return { state: mode === "120000" ? "symlink" : "file", mode, length: data.length, sha256: digest };
  };
  const parse = (buf: Buffer, withStage: boolean) => {
    const map = new Map<string, TLayer>();
    for (const row of buf.toString("utf8").split("\0").filter(Boolean)) {
      const [meta, path] = row.split("\t");
      const parts = meta.split(" ");
      const [mode, oid] = withStage ? [parts[0], parts[1]] : [parts[0], parts[2]];
      map.set(path, mode === "160000" ? { state: "commit", mode, commit: oid } : layer(git(root, "cat-file", "blob", oid), mode));
    }
    return map;
  };
  const head = parse(git(root, "ls-tree", "-r", "-z", "HEAD"), false);
  const index = parse(git(root, "ls-files", "--stage", "-z"), true);
  const untracked = git(root, "ls-files", "--others", "--exclude-standard", "-z").toString("utf8").split("\0").filter(Boolean);
  const included = (options.include ?? []).flatMap((inc) => walkIncluded(root, inc));
  const all = [...new Set([...head.keys(), ...index.keys(), ...untracked, ...(options.carry ?? []), ...included])].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  const paths = all.map((path) => {
    let worktree: TLayer = { state: "absent" };
    try {
      const st = lstatSync(join(root, path));
      if (st.isSymbolicLink()) worktree = layer(Buffer.from(readlinkSync(join(root, path))), "120000");
      else if (st.isDirectory()) worktree = checkoutOf(join(root, path));
      else worktree = layer(readFileSync(join(root, path)), st.mode & 0o111 ? "100755" : "100644");
    } catch {
      // absent
    }
    return { path, head: head.get(path) ?? { state: "absent" }, index: index.get(path) ?? { state: "absent" }, worktree };
  });
  for (const [digest, data] of objects) writeFileSync(join(out, "objects", digest), data);
  const reports = options.reports ?? [REVIEWS, BUILD];
  const entries = paths.filter((p) => !reports.includes(p.path)).map((p) => (p.path === PLAN && p.worktree.state === "file" ? { ...p, worktree: { state: "plan", specDigest: fixtureMainDigest(objects.get(p.worktree.sha256 as string)?.toString("utf8") ?? "") } } : p));
  const headRevision = git(root, "rev-parse", "HEAD").toString().trim();
  const stateDigest = sha(canon({ headRevision, paths: entries }));
  const manifest = {
    schemaVersion: 1,
    kind: "silly-skills.build-state",
    runId: "fixture-run",
    repository: repoIdentity(root),
    baseRevision: headRevision,
    headRevision,
    approvedSpecDigest: "",
    plan: { path: PLAN, sha256: "", specDigest: "" },
    administrative: { plan: PLAN, reports },
    includes: options.include ?? [],
    stateDigest,
    paths,
  };
  return { out, manifest, objects };
}

/** Independent working-tree layer of a submodule checkout: its HEAD, and the digest of its git status records with each record's path read from disk. */
function checkoutOf(dir: string): TLayer {
  if (!existsSync(join(dir, ".git"))) return { state: "commit", mode: "160000", commit: null };
  const commit = git(dir, "rev-parse", "HEAD").toString().trim();
  const status = git(dir, "status", "--porcelain=v2", "-z", "--untracked-files=all", "--ignore-submodules=none", "--no-renames").toString("utf8");
  const records = status.split("\0").filter((r) => r !== "" && !r.startsWith("#"));
  if (records.length === 0) return { state: "commit", mode: "160000", commit };
  const entries = records.map((record) => {
    const path = record.startsWith("? ") ? record.slice(2) : record.split(" ").slice(8).join(" ");
    const abs = join(dir, path);
    if (!existsSync(abs)) return { record, worktree: { state: "absent" } };
    const bytes = readFileSync(abs);
    return { record, worktree: { state: "file", mode: lstatSync(abs).mode & 0o111 ? "100755" : "100644", length: bytes.length, sha256: sha(bytes) } };
  });
  return { state: "commit", mode: "160000", commit, changes: sha(canon(entries)) };
}

function repoIdentity(root: string) {
  return { kind: "git", rootCommits: git(root, "rev-list", "--max-parents=0", "HEAD").toString().split(/\s+/).filter(Boolean).sort(), branch: null };
}

function saveSnapshot(root: string, s: ReturnType<typeof snapshot>, specDigest: string): { snapshot: string; manifestSha256: string; stateDigest: string } {
  s.manifest.approvedSpecDigest = specDigest;
  const planRow = s.manifest.paths.find((p) => p.path === PLAN);
  if (planRow && planRow.worktree.state === "file") {
    const bytes = s.objects.get(planRow.worktree.sha256 as string) as Buffer;
    s.manifest.plan = { path: PLAN, sha256: sha(bytes), specDigest: fixtureSpecDigest(bytes.toString("utf8"), read(root, EVIDENCE)) };
  }
  const raw = `${JSON.stringify(s.manifest, null, 2)}\n`;
  writeFileSync(join(s.out, "manifest.json"), raw);
  const rel = s.out.split("/.git/")[1];
  return { snapshot: rel, manifestSha256: sha(raw), stateDigest: s.manifest.stateDigest };
}

/* ── build scenario ────────────────────────────────────────────────────────── */

type Ref = { snapshot: string; manifestSha256: string; stateDigest: string };
type ReceiptInput = {
  todo: string;
  event: string;
  after?: Ref | "same";
  prerequisites?: unknown[];
  checks?: unknown[];
  commit?: unknown;
  note?: string;
  extra?: Record<string, unknown>;
};

const check = (id: string, observed = "1 passed") => ({ id, command: "bun test", exit: 0, expectedExit: 0, passed: true, observed });
const PASSING = [check("acceptance"), check("qa:happy"), check("qa:failure")];

function receipts(baseline: Ref, inputs: ReceiptInput[]) {
  const out: Record<string, unknown>[] = [];
  let end = baseline;
  for (const input of inputs) {
    const prev = out[out.length - 1];
    const after = input.after === "same" ? end : (input.after ?? null);
    const state = { pass: "passed", block: "blocked", recovery: "active", fix: "passed" }[input.event];
    out.push({
      seq: out.length + 1,
      todo: input.todo,
      event: input.event,
      state,
      prev: prev ? sha(canon(prev)) : null,
      before: end,
      after,
      checks: input.checks ?? (input.event === "pass" || input.event === "fix" ? PASSING : []),
      prerequisites: input.prerequisites ?? [],
      commit: input.commit ?? { none: "Commit: no" },
      note: input.note ?? "",
      ...input.extra,
    });
    if (after) end = after;
  }
  return out;
}

type AmendOptions = { approval?: Record<string, unknown>; commit?: unknown; note?: string };

/**
 * The amend receipt for receipts(): the approval of the plan as it is now,
 * from its spec digest and its latest review round, and the snapshot taken
 * after the change. The fixture's plan directory is not ignored, so the
 * receipt names HEAD unless `commit` says otherwise.
 */
function amendInput(root: string, after: Ref, options: AmendOptions = {}): ReceiptInput {
  const gate = JSON.parse(read(root, GATE));
  const approval = { specDigest: specOf(root, read(root, PLAN)), round: gate.round, verdict: "OKAY", gateRecordDigest: sha(canon(gate)) };
  return {
    todo: "plan",
    event: "amend",
    after,
    commit: options.commit ?? { sha: git(root, "rev-parse", "HEAD").toString().trim() },
    note: options.note ?? "T2 also prints its help text",
    extra: { state: "amended", approval: { ...approval, ...options.approval } },
  };
}

/** Independent todo digest: the canonical JSON of the todo's id, its title, and every field but References, as the fixture plan writes them. */
function fixtureTodoDigest(text: string, id: string): string {
  const start = text.indexOf(`\n### ${id} — `) + 1;
  const end = text.indexOf("\n#", start);
  const [heading, ...body] = text.slice(start, end === -1 ? undefined : end).split("\n");
  const fields: Record<string, string> = {};
  for (const line of body) {
    const m = /^- (Do|Must not|Closes gap|Serves|Depends on|Acceptance|QA scenario|Strict|Commit): (.*)$/.exec(line);
    if (m) fields[m[1]] = m[2].trim();
  }
  return sha(canon({ id, title: heading.slice(`### ${id} — `.length), fields }));
}

/** Writes the build file: the record with no receipts, then one block per receipt. */
function writeBuild(root: string, record: Record<string, unknown>): void {
  const { receipts: list, ...head } = record as { receipts: unknown[] };
  write(root, BUILD, `# Build: Fixture plan\n\n${[{ ...head, receipts: [] }, ...list.map((r) => ({ receipts: [r] }))].map((b) => `\`\`\`json\n${JSON.stringify(b, null, 2)}\n\`\`\`\n`).join("\n")}`);
}

function setBoxes(root: string, done: string[]): void {
  let text = read(root, PLAN);
  for (const id of done) {
    text = text.replace(new RegExp(`(### ${id} — [^\\n]+\\n\\n)- \\[ \\] Open`), "$1- [x] Done");
  }
  writePlan(root, text);
}

/**
 * An approved two-todo build: T0 passes, T1 edits the cited "src/app.ts" and
 * passes. Returns the pieces so tests can mutate them.
 */
const T1_COMMIT = (t: string) => t.replace("- QA scenario: happy — greets; failure — empty name.\n- Strict: no.\n- Commit: no.", "- QA scenario: happy — greets; failure — empty name.\n- Strict: no.\n- Commit: yes — `feat: greet`.");

type ScenarioOptions = {
  stopAfter?: "T0";
  t1Commit?: boolean;
  omitCommit?: boolean;
  reports?: string[];
  /** Changes the plan before its review, such as adding slice lines. */
  mutatePlan?: (t: string) => string;
  /** The review's obligations, for a plan with more targets than ALL_TARGETS. */
  obligations?: Obligation[];
  /** The checks on T1's pass receipt; PASSING by default. */
  t1Checks?: unknown[];
  /** Runs after the plan and its review are written and before the baseline, such as to add an ignore rule. */
  beforeBaseline?: (root: string) => void;
  /** Changes the gate record before it is written, such as to set a scope. */
  mutateGate?: (g: Gate) => void;
  /** Runs on the new project before the plan is written, such as to add a submodule. */
  project?: (root: string) => void;
  /** Changes the evidence index before it is written. */
  mutateIndex?: (index: Record<string, unknown>) => void;
  /** Paths the baseline and T1's snapshot include, as `--include` gives them. */
  include?: string[];
};

function buildScenario(options: ScenarioOptions = {}) {
  const root = makeProject();
  options.project?.(root);
  const mutatePlan = (t: string): string => {
    const changed = options.mutatePlan ? options.mutatePlan(t) : t;
    return options.t1Commit ? T1_COMMIT(changed) : changed;
  };
  const text = reviewedPlan(root, { mutatePlan, obligations: options.obligations, mutateGate: options.mutateGate, mutateIndex: options.mutateIndex });
  const spec = specOf(root, text);
  const gateDigest = sha(canon(JSON.parse(read(root, GATE))));
  options.beforeBaseline?.(root);
  const baseline = saveSnapshot(root, snapshot(root, "silly-skills/plan-builds/run/baseline", { reports: options.reports, include: options.include }), spec);
  const carry = JSON.parse(readFileSync(join(root, ".git", baseline.snapshot, "manifest.json"), "utf8")).paths.map((p: { path: string }) => p.path);
  const inputs: ReceiptInput[] = [{ todo: "T0", event: "pass", after: "same", checks: [check("acceptance"), check("qa:happy")] }];
  let after: Ref | null = null;
  if (options.stopAfter !== "T0") {
    writeFileSync(join(root, "src/app.ts"), APP.replace("return register(config);", "return register(`hello ${config}`);"));
    if (options.t1Commit) git(root, "commit", "-q", "-am", "T1");
    after = saveSnapshot(root, snapshot(root, "silly-skills/plan-builds/run/T1", { carry, reports: options.reports, include: options.include }), spec);
    const commit = options.t1Commit && !options.omitCommit ? { sha: git(root, "rev-parse", "HEAD").toString().trim() } : undefined;
    const prerequisites = [{ targets: ["T1.start"], sources: [{ path: "src/app.ts", sha256: sha(APP) }], status: "holds", observed: "unchanged since baseline" }];
    inputs.push({ todo: "T1", event: "pass", after, commit, prerequisites, checks: options.t1Checks });
  }
  const record = {
    schemaVersion: 2,
    runId: "fixture-run",
    runDir: "silly-skills/plan-builds/run",
    repository: repoIdentity(root),
    baseRevision: git(root, "rev-parse", "HEAD").toString().trim(),
    approval: { specDigest: spec, round: 1, verdict: "OKAY", gateRecordDigest: gateDigest },
    baseline,
    skill: { name: "plan-builder", version: "1.0.0", sha256: "0".repeat(64) },
    receipts: receipts(baseline, inputs),
  };
  writeBuild(root, record);
  setBoxes(root, options.stopAfter ? ["T0"] : ["T0", "T1"]);
  return { root, record, baseline, after, spec, carry, inputs };
}

type Scenario = ReturnType<typeof buildScenario>;

/** buildScenario with each pass receipt's todo digest, as the 2.3.0 receipt command writes it. */
function digestedScenario(options: ScenarioOptions = {}): Scenario {
  const s = buildScenario(options);
  const text = read(s.root, PLAN);
  const inputs = s.inputs.map((r) => (r.event === "pass" ? { ...r, extra: { ...r.extra, todoDigest: fixtureTodoDigest(text, r.todo) } } : r));
  const record = { ...s.record, receipts: receipts(s.baseline, inputs) };
  writeBuild(s.root, record);
  return { ...s, record, inputs };
}

/**
 * A plan change under build and its OKAY round 2: `mutate` edits the spec,
 * the evidence index is stamped again from the current sources unless
 * `restamp` is false, and round 2 on the changed plan becomes the latest.
 * `obligations` covers a changed plan with more targets than ALL_TARGETS.
 */
function reviewChange(root: string, mutate: (t: string) => string, options: { restamp?: boolean; obligations?: Obligation[]; mutateIndex?: (index: Record<string, unknown>) => void } = {}): void {
  if (options.restamp !== false) {
    const index = evidenceIndex(root);
    options.mutateIndex?.(index);
    write(root, EVIDENCE, evidenceText([index]));
  }
  const text = mutate(read(root, PLAN)).replace("review_round: 1", "review_round: 2");
  writePlan(root, text);
  const gate = gateRecord(root, specOf(root, text), { round: 2, obligations: options.obligations });
  writeGate(root, gate);
  const first = read(root, REVIEWS).split("### Round 1")[1];
  writeReviews(
    root,
    historyTable([
      [1, "OKAY", 0],
      [2, "OKAY", 0],
    ]),
    [renderRound(gate), `### Round 1${first}`],
  );
}

let amendSnapshots = 0;

/** Takes the snapshot after a plan change and appends its amend receipt to `inputs`; returns the new inputs. */
function recordAmend(s: Scenario, inputs: ReceiptInput[], options: AmendOptions & { include?: string[] } = {}): ReceiptInput[] {
  const { include, ...amend } = options;
  const after = saveSnapshot(s.root, snapshot(s.root, `silly-skills/plan-builds/run/amend-${++amendSnapshots}`, { carry: s.carry, include }), specOf(s.root, read(s.root, PLAN)));
  const next = [...inputs, amendInput(s.root, after, amend)];
  writeBuild(s.root, { ...s.record, receipts: receipts(s.baseline, next) });
  return next;
}

const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");

/* ── tests ─────────────────────────────────────────────────────────────────── */

describe("canonical JSON", () => {
  test("sorts keys, drops whitespace, and keeps non-ASCII characters unescaped, as Python's ensure_ascii=False does", () => {
    const value = { b: ["checks A–J", { d: 2, c: "naïve" }], a: 1 };
    const text = canonicalJson(value);
    expect(text).toBe('{"a":1,"b":["checks A–J",{"c":"naïve","d":2}]}');
    const python = execFileSync("python3", ["-c", 'import json,sys; print(json.dumps(json.loads(sys.stdin.read()), sort_keys=True, separators=(",", ":"), ensure_ascii=False), end="")'], {
      input: JSON.stringify(value),
    }).toString();
    expect(python).toBe(text);
    const escaped = execFileSync("python3", ["-c", 'import json,sys; print(json.dumps(json.loads(sys.stdin.read()), sort_keys=True, separators=(",", ":")), end="")'], { input: JSON.stringify(value) }).toString();
    expect(createHash("sha256").update(escaped).digest("hex")).not.toBe(createHash("sha256").update(text).digest("hex"));
  });
});

describe("canonical spec digest", () => {
  test("ignores progress, status, and review_round, but not instructions", () => {
    const base = "---\ntitle: x\nstatus: planned\nreview_round: 0\n---\n\n## Todos\n\n### T0 — a\n\n- [ ] Open\n";
    const progressed = base.replace("status: planned", "status: reviewed").replace("review_round: 0", "review_round: 3").replace("- [ ] Open", "- [x] Done");
    expect(canonicalSpecDigest(progressed, "{}")).toBe(canonicalSpecDigest(base, "{}"));
    expect(canonicalSpecDigest(base.replace("### T0 — a", "### T0 — b"), "{}")).not.toBe(canonicalSpecDigest(base, "{}"));
    expect(canonicalSpecDigest(base.replace(/\n/g, "\r\n"), "{}\r\n")).toBe(canonicalSpecDigest(base, "{}\n"));
  });

  test("a change to the evidence index is a change to the spec", () => {
    const base = "---\ntitle: x\n---\n\n## Todos\n";
    expect(canonicalSpecDigest(base, '{"flows": []}')).not.toBe(canonicalSpecDigest(base, '{"flows": [1]}'));
  });

  test("the independent fixture digest agrees on a generated plan", () => {
    const root = makeProject();
    const text = planText(root);
    expect(specOf(root, text)).toBe(fixtureSpecDigest(text, read(root, EVIDENCE)));
  });
});

describe("plan files", () => {
  test("a complete planned plan validates and reports the five files", () => {
    const root = makeProject();
    writePlan(root, planText(root));
    const result = run(root);
    expect(result.errors).toEqual([]);
    expect(result.gaps).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(result.gateEligible).toBe(false);
    expect(result.sourceDigests["src/app.ts"]).toBe(sha(APP));
    expect(result.files).toEqual({ plan: PLAN, evidenceIndex: EVIDENCE, reviews: REVIEWS, gateRecord: GATE, build: BUILD });
  });

  test("a plan outside a directory named after it fails with PLAN_FILES", () => {
    const root = makeProject();
    const text = planText(root);
    mkdirSync(join(root, "docs/plans/other"), { recursive: true });
    writeFileSync(join(root, `docs/plans/other/${STEM}.md`), text);
    writeFileSync(join(root, `docs/plans/other/${STEM}.evidence-index.md`), read(root, EVIDENCE));
    const result = validatePlan(`docs/plans/other/${STEM}.md`, { root });
    expect(result.errors.some((e) => e.code === "PLAN_FILES" && e.message.includes("directory named after it"))).toBe(true);
  });

  test("a missing evidence index file fails with PLAN_FILES", () => {
    const root = makeProject();
    writePlan(root, planText(root));
    rmSync(join(root, EVIDENCE));
    const result = run(root);
    expect(result.errors.some((e) => e.code === "PLAN_FILES" && e.file === EVIDENCE)).toBe(true);
  });

  test("a missing or wrong links line under the H1 fails with PLAN_FILES", () => {
    for (const mutate of [(t: string) => t.replace(`${LINKS}\n\n`, ""), (t: string) => t.replace(".build.md)", ".builds.md)")]) {
      const root = makeProject();
      writePlan(root, planText(root, { mutate }));
      expect(codes(run(root))).toContain("PLAN_FILES");
    }
  });

  test("Review, Result review, Build, and an inline Evidence index are refused in the spec", () => {
    const root = makeProject();
    writePlan(root, planText(root, { mutate: (t) => `${t}\n## Review\n\n## Build\n` }));
    const errors = run(root).errors.filter((e) => e.code === "SECTION");
    expect(errors.some((e) => e.message.includes(REVIEWS))).toBe(true);
    expect(errors.some((e) => e.message.includes(BUILD))).toBe(true);
    const root2 = makeProject();
    writePlan(root2, planText(root2, { mutate: (t) => t.replace("### Baseline\n", "### Evidence index\n\nNone.\n\n### Baseline\n") }));
    expect(run(root2).errors.some((e) => e.code === "SECTION" && e.message.includes(EVIDENCE))).toBe(true);
  });
});

describe("plan mode", () => {
  test("CRLF line endings validate the same way", () => {
    const root = makeProject();
    writePlan(root, planText(root).replace(/\n/g, "\r\n"));
    expect(run(root).errors).toEqual([]);
  });

  test("duplicate citation ids fail, attributed to the evidence index file", () => {
    const root = makeProject();
    writePlan(root, planText(root, { mutateIndex: (i) => (i.citations as { id: string }[]).push({ ...(i.citations as { id: string }[])[0] }) }));
    const result = run(root);
    expect(result.errors.some((e) => e.code === "CITATION" && e.file === EVIDENCE)).toBe(true);
  });

  test("a fake excerpt fails with EXCERPT", () => {
    const root = makeProject();
    writePlan(root, planText(root, { mutateIndex: (i) => ((i.citations as Record<string, unknown>[])[0].excerpt = "export function stop() {") }));
    expect(codes(run(root))).toContain("EXCERPT");
  });

  test("internal whitespace in an excerpt is not normalized away", () => {
    const root = makeProject();
    writePlan(root, planText(root, { mutateIndex: (i) => ((i.citations as Record<string, unknown>[])[0].excerpt = lines(APP, 1, 3).replace("return register", "return  register")) }));
    expect(codes(run(root))).toContain("EXCERPT");
  });

  test("one-, two-, and three-line anchors inside a longer cited range validate", () => {
    for (const excerpt of [lines(APP, 2, 2), lines(APP, 1, 2), lines(APP, 5, 7).replace(/\n/g, "\r\n")]) {
      const root = makeProject();
      writePlan(root, planText(root, { mutateIndex: (i) => Object.assign((i.citations as Record<string, unknown>[])[0], { endLine: 7, excerpt }) }));
      expect(run(root).errors).toEqual([]);
    }
  });

  test("ranges of at most three lines require the whole quote", () => {
    for (const endLine of [2, 3]) {
      const root = makeProject();
      writePlan(root, planText(root, { mutateIndex: (i) => Object.assign((i.citations as Record<string, unknown>[])[0], { endLine, excerpt: lines(APP, 2, 2) }) }));
      expect(codes(run(root))).toContain("EXCERPT");
    }
  });

  test("an anchor outside the range, a trivial anchor, and a partial excerpt over three lines fail with EXCERPT", () => {
    const set = (excerpt: string, endLine?: number) => (i: Record<string, unknown>) => {
      const c = (i.citations as Record<string, unknown>[])[0];
      c.excerpt = excerpt;
      if (endLine) c.endLine = endLine;
    };
    for (const mutateIndex of [set("export function register(name: string): string {", 4), set("}", 7), set(lines(APP, 2, 6), 7)]) {
      const root = makeProject();
      writePlan(root, planText(root, { mutateIndex }));
      expect(codes(run(root))).toContain("EXCERPT");
    }
  });

  test("a line range past the end of the file fails", () => {
    const root = makeProject();
    writePlan(root, planText(root, { mutateIndex: (i) => ((i.citations as Record<string, unknown>[])[1].endLine = 40) }));
    expect(codes(run(root))).toContain("CITATION");
  });

  test("source drift without a HEAD change fails with CITATION_DRIFT", () => {
    const root = makeProject();
    writePlan(root, planText(root));
    writeFileSync(join(root, "src/cli.ts"), `${CLI}// local edit\n`);
    const result = run(root);
    expect(codes(result)).toContain("CITATION_DRIFT");
    expect(git(root, "status", "--porcelain").toString()).toContain(" M src/cli.ts");
  });

  test("traversal outside the project and symlink escape fail with PATH", () => {
    const root = makeProject();
    const outside = tempDir();
    writeFileSync(join(outside, "secret.txt"), "x\n");
    symlinkSync(join(outside, "secret.txt"), join(root, "src/link.txt"));
    writePlan(
      root,
      planText(root, {
        mutateIndex: (i) => {
          (i.citations as Record<string, unknown>[]).push({ id: "C7", kind: "source", path: "../secret.txt", startLine: 1, endLine: 1, excerpt: "x", sha256: sha("x\n") });
          (i.citations as Record<string, unknown>[]).push({ id: "C8", kind: "source", path: "src/link.txt", startLine: 1, endLine: 1, excerpt: "x", sha256: sha("x\n") });
        },
      }),
    );
    const pathErrors = run(root).errors.filter((e) => e.code === "PATH");
    expect(pathErrors.length).toBe(2);
  });

  test("a backticked citation outside every indexed range fails, attributed to the spec", () => {
    const root = makeProject();
    writePlan(root, planText(root, { mutate: (t) => t.replace("References: `src/app.ts:1-3`.", "References: `src/app.ts:1-4`.") }));
    const result = run(root);
    expect(result.errors.some((e) => e.code === "UNINDEXED_CITATION" && e.file === PLAN)).toBe(true);
  });

  test("a dependency cycle, a same-wave dependency, and a missing producer fail", () => {
    const root = makeProject();
    writePlan(
      root,
      planText(root, {
        mutate: (t) => t.replace("- Depends on: T0.\n", "- Depends on: T2.\n").replace("- Wave 2: T2 — needs T1", "- Wave 2: T2 — needs T1\n- Wave 3: T3").replace("- Depends on: T1.\n", "- Depends on: T1, T7.\n"),
      }),
    );
    const result = codes(run(root));
    expect(result).toContain("DEPENDENCY");
    expect(result).toContain("WAVE");
    const root2 = makeProject();
    writePlan(root2, planText(root2, { mutate: (t) => t.replace("- Wave 1: T1\n- Wave 2: T2 — needs T1", "- Wave 1: T1, T2") }));
    expect(run(root2).errors.some((e) => e.code === "WAVE" && e.message.includes("same wave"))).toBe(true);
  });

  test("pending coverage and an open frontier cannot reach planned status", () => {
    const root = makeProject();
    writePlan(
      root,
      planText(root, {
        mutateIndex: (i) => {
          (i.coverage as Record<string, unknown>[]).push({ id: "V2", paths: ["src/other.ts"], searches: [], producers: [], consumers: [], citationIds: [], state: "pending" });
          (i.frontier as unknown[]).push({ item: "src/other.ts", reason: "not read", nextAction: "read it" });
        },
      }),
    );
    const result = codes(run(root));
    expect(result).toContain("COVERAGE");
    expect(result).toContain("FRONTIER");
    writePlan(
      root,
      planText(root, {
        status: "draft",
        mutateIndex: (i) => (i.frontier as unknown[]).push({ item: "src/other.ts", reason: "not read", nextAction: "read it" }),
      }),
    );
    expect(run(root).errors).toEqual([]);
  });

  test("an existing file cannot be cited as planned", () => {
    const root = makeProject();
    writeFileSync(join(root, "src/new.ts"), "export {};\n");
    writePlan(root, planText(root));
    expect(codes(run(root))).toContain("PLANNED_EXISTS");
  });

  test("a malformed evidence index and wrong frontmatter keys fail", () => {
    const root = makeProject();
    writePlan(root, planText(root));
    write(root, EVIDENCE, read(root, EVIDENCE).replace('"schemaVersion": 2,', '"schemaVersion": 2,,'));
    expect(codes(run(root))).toContain("EVIDENCE_INDEX");
    writePlan(root, planText(root).replace("review: optional\n", ""));
    expect(codes(run(root))).toContain("FRONTMATTER");
  });

  test("an evidence index split into one block per entry validates like a single block", () => {
    const root = makeProject();
    const single = planText(root);
    writePlan(root, single);
    const expected = codes(run(root));
    const index = evidenceIndex(root) as Record<string, unknown[]>;
    write(
      root,
      EVIDENCE,
      evidenceText([{ schemaVersion: 2, citations: [], coverage: [], frontier: [], flows: [], baseline: index.baseline }, ...(index.citations as unknown[]).map((c) => ({ citations: [c] })), ...(index.coverage as unknown[]).map((c) => ({ coverage: [c] })), ...(index.flows as unknown[]).map((f) => ({ flows: [f] }))]),
    );
    expect(codes(run(root))).toEqual(expected);
    expect(codes(run(root))).not.toContain("EVIDENCE_INDEX");
  });

  test("a duplicate citation id across split evidence blocks fails", () => {
    const root = makeProject();
    writePlan(root, planText(root));
    const index = evidenceIndex(root) as Record<string, unknown[]>;
    write(root, EVIDENCE, evidenceText([index, { citations: [index.citations[0]] }]));
    expect(codes(run(root))).toContain("CITATION");
  });

  test("a leftover skeleton placeholder fails in a planned plan but not in a draft", () => {
    const root = makeProject();
    const withPlaceholder = planText(root).replace("### Risks\n", "### Risks\n\n<!-- todo: risks -->\n");
    writePlan(root, withPlaceholder);
    expect(codes(run(root))).toContain("PLACEHOLDER");
    writePlan(root, withPlaceholder.replace(/^status: .*$/m, "status: draft"));
    expect(codes(run(root))).not.toContain("PLACEHOLDER");
  });

  test("a fenced example heading is not parsed as a todo", () => {
    const root = makeProject();
    writePlan(root, planText(root));
    expect(run(root).errors.some((e) => e.message.includes("T9"))).toBe(false);
  });
});

describe("Owns field", () => {
  /** Puts T1 and T2 in wave 1 and gives each the `Owns` entries named, or no field for null. */
  const withOwns =
    (t1: string | null, t2: string | null, options: { sameWave?: boolean } = {}) =>
    (text: string) => {
      let out = text;
      if (options.sameWave !== false) out = out.replace("- Wave 1: T1\n- Wave 2: T2 — needs T1\n", "- Wave 1: T1, T2\n").replace("- Depends on: T1.\n", "- Depends on: T0.\n");
      if (t1 !== null) out = out.replace("- References: `src/app.ts:1-3`.\n", `- References: \`src/app.ts:1-3\`.\n- Owns: ${t1}.\n`);
      if (t2 !== null) out = out.replace("- References: `src/cli.ts:1-2`, `src/app.ts:5-7`, `src/new.ts`.\n", `- References: \`src/cli.ts:1-2\`, \`src/app.ts:5-7\`, \`src/new.ts\`.\n- Owns: ${t2}.\n`);
      return out;
    };
  const ownsGaps = (result: { gaps: string[] }) => result.gaps.filter((g) => g.startsWith("Owns overlap"));

  test("equal entries overlap, and two different files do not", () => {
    expect(ownsEntriesOverlap("src/a.ts", "src/a.ts")).toBe(true);
    expect(ownsEntriesOverlap("./src/a.ts", "src/a.ts")).toBe(true);
    expect(ownsEntriesOverlap("src/a.ts", "src/b.ts")).toBe(false);
    expect(ownsEntriesOverlap("src/a", "src/ab")).toBe(false);
  });

  test("a directory overlaps what it holds, in either order, and nothing outside it", () => {
    expect(ownsEntriesOverlap("src/", "src/a.ts")).toBe(true);
    expect(ownsEntriesOverlap("src/a.ts", "src/")).toBe(true);
    expect(ownsEntriesOverlap("src/", "src/lib/")).toBe(true);
    expect(ownsEntriesOverlap("src", "src/")).toBe(true);
    expect(ownsEntriesOverlap("src/", "srcs/a.ts")).toBe(false);
    expect(ownsEntriesOverlap("src/", "lib/")).toBe(false);
  });

  test("a glob overlaps what it matches and what shares its fixed prefix", () => {
    expect(ownsEntriesOverlap("src/*.ts", "src/a.ts")).toBe(true);
    expect(ownsEntriesOverlap("src/a.ts", "src/*.ts")).toBe(true);
    expect(ownsEntriesOverlap("src/*.ts", "src/lib/b.md")).toBe(true);
    expect(ownsEntriesOverlap("src/*.ts", "src/lib/*.md")).toBe(true);
    expect(ownsEntriesOverlap("src/lib/*", "src/")).toBe(true);
    expect(ownsEntriesOverlap("*.md", "docs/a.ts")).toBe(true);
    expect(ownsEntriesOverlap("src/*.ts", "docs/*.md")).toBe(false);
    expect(ownsEntriesOverlap("src/*.ts", "docs/a.ts")).toBe(false);
  });

  test("ownsOverlap names the first overlapping pair, or null for disjoint lists", () => {
    expect(ownsOverlap(["docs/a.md", "src/"], ["lib/", "src/a.ts"])).toEqual(["src/", "src/a.ts"]);
    expect(ownsOverlap(["docs/a.md"], ["src/a.ts"])).toBeNull();
    expect(ownsOverlap([], ["src/a.ts"])).toBeNull();
  });

  test("happy: one wave with src/a.ts and src/b.ts validates with no overlap line", () => {
    const root = makeProject();
    writePlan(root, planText(root, { mutate: withOwns("`src/a.ts`", "`src/b.ts`") }));
    const result = run(root);
    expect(result.errors).toEqual([]);
    expect(ownsGaps(result)).toEqual([]);
    const plan = parsePlan(read(root, PLAN));
    expect(plan.todos.map((t) => t.owns)).toEqual([[], ["src/a.ts"], ["src/b.ts"]]);
  });

  test("failure: one wave with src/ and src/a.ts prints one gap that names both todos, never an error", () => {
    const root = makeProject();
    writePlan(root, planText(root, { mutate: withOwns("`src/`", "`docs/b.md`, `src/a.ts`") }));
    const result = run(root);
    expect(result.errors).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(ownsGaps(result)).toEqual(["Owns overlap in wave 1: T1 and T2 at `src/` and `src/a.ts`"]);
  });

  test("an overlap across two waves, or with a todo that has no Owns, prints no line", () => {
    const apart = makeProject();
    writePlan(apart, planText(apart, { mutate: withOwns("`src/`", "`src/a.ts`", { sameWave: false }) }));
    expect(ownsGaps(run(apart))).toEqual([]);
    const half = makeProject();
    writePlan(half, planText(half, { mutate: withOwns("`src/`", null) }));
    const result = run(half);
    expect(result.errors).toEqual([]);
    expect(ownsGaps(result)).toEqual([]);
  });

  test("Owns counts only after References", () => {
    const root = makeProject();
    writePlan(root, planText(root, { mutate: (t) => t.replace("- Must not: break register.\n", "- Must not: break register.\n- Owns: `src/a.ts`.\n") }));
    expect(parsePlan(read(root, PLAN)).todos[1].owns).toEqual([]);
  });

  test("a plan without the field parses no Owns, gets no line, and keeps its todo digests", () => {
    const root = makeProject();
    const text = planText(root);
    writePlan(root, text);
    const result = run(root);
    expect(result.errors).toEqual([]);
    expect(ownsGaps(result)).toEqual([]);
    const plan = parsePlan(text);
    expect(plan.todos.every((t) => t.owns.length === 0 && !("Owns" in t.fields))).toBe(true);
    for (const todo of plan.todos) expect(todoDigest(todo)).toBe(fixtureTodoDigest(text, todo.id));
  });
});

describe("wave hint", () => {
  /** Six todos in four waves: T1; T2, T3, T4; T5 after T2; T6 after T3. */
  const SIX: { id: string; deps: string; owns: string }[] = [
    { id: "T1", deps: "T0", owns: "`src/t1.ts`" },
    { id: "T2", deps: "T1", owns: "`src/t2.ts`" },
    { id: "T3", deps: "T1", owns: "`src/t3.ts`" },
    { id: "T4", deps: "T1", owns: "`src/shared.ts`" },
    { id: "T5", deps: "T2", owns: "`src/shared.ts`, `src/t2.ts`" },
    { id: "T6", deps: "T3", owns: "`src/`" },
  ];
  const sixPlan =
    (withOwns: boolean) =>
    (text: string): string => {
      const blocks = SIX.map((t) =>
        [
          `### ${t.id} — Part ${t.id}`,
          "",
          "- [ ] Open",
          `- Do: write part ${t.id}.`,
          "- Must not: break register.",
          `- Closes gap: ${t.id === "T1" ? "G1" : "G2"}.`,
          `- Depends on: ${t.deps}.`,
          "- References: `src/app.ts:1-3`.",
          ...(withOwns ? [`- Owns: ${t.owns}.`] : []),
          "- Acceptance: `bun test` passes.",
          "- QA scenario: happy — works; failure — empty name.",
          "- Strict: no.",
          "- Commit: no.",
          "",
        ].join("\n"),
      );
      return text.replace("- Wave 1: T1\n- Wave 2: T2 — needs T1\n", "- Wave 1: T1\n- Wave 2: T2, T3, T4 — needs T1\n- Wave 3: T5 — needs T2\n- Wave 4: T6 — needs T3\n").replace(/### T1 — Add the greeting[\s\S]*?(?=## Final verification wave)/, `${blocks.join("\n")}\n`);
    };
  const cli = (args: string[]) => spawnSync("bun", [rootCli, ...args], { encoding: "utf8" });
  const COUNTS = "Wave hint: 6 todos in 4 waves, the widest wave 2 with 3 todos";

  test("happy: a plan with six todos in four waves and no Owns prints the counts only, after the summary", () => {
    const root = makeProject();
    writePlan(root, planText(root, { mutate: sixPlan(false) }));
    expect(run(root).errors).toEqual([]);
    const p = cli([PLAN, "--root", root]);
    expect(p.status).toBe(0);
    const out = p.stdout.trimEnd().split("\n");
    expect(out.at(-2)).toContain(": plan mode; 0 errors");
    expect(out.at(-1)).toBe(`${COUNTS}.`);
    expect(p.stdout).toContain("6 todos in 4 waves");
  });

  test("Owns that overlap across consecutive waves name each pair with no dependency between it, and its shared entries", () => {
    const root = makeProject();
    writePlan(root, planText(root, { mutate: sixPlan(true) }));
    const result = run(root);
    expect(result.errors).toEqual([]);
    expect(result.exitCode).toBe(0);
    // T2 and T5 share "src/t2.ts", but T5 depends on T2, so that pair is not named.
    const hint = `${COUNTS}. Shared Owns keep apart T4 and T5 at \`src/shared.ts\`; T5 and T6 at \`src/shared.ts\` and \`src/\`.`;
    expect(waveHint(parsePlan(read(root, PLAN)))).toBe(hint);
    const p = cli([PLAN, "--root", root]);
    expect(p.status).toBe(0);
    expect(p.stdout.trimEnd().split("\n").at(-1)).toBe(hint);
  });

  test("the hint is advice: an invalid plan keeps exit 1, and review, resume, and JSON output print no hint", () => {
    const root = makeProject();
    writePlan(root, planText(root, { mutate: (t) => sixPlan(true)(t).replace("- Depends on: T2.", "- Depends on: T6.") }));
    const p = cli([PLAN, "--root", root]);
    expect(p.status).toBe(1);
    expect(p.stdout).toContain("Wave hint: 6 todos in 4 waves");
    for (const flags of [["--review"], ["--review", "--resume"], ["--json"]]) expect(cli([PLAN, "--root", root, ...flags]).stdout).not.toContain("Wave hint");
    const plain = makeProject();
    writePlan(plain, planText(plain));
    expect(cli([PLAN, "--root", plain]).stdout.trimEnd().split("\n").at(-1)).toBe("Wave hint: 2 todos in 2 waves, the widest wave 1 with 1 todo.");
  });
});

describe("OpenDesign block", () => {
  const OD_ID = "524751c2-5f7b-405e-87b2-70feb7c98913";
  const block = (folder: string, link: string, project = `Fixture UI (\`${OD_ID}\`)`) => `### OpenDesign\n\n- Project: ${project}\n- Folder: \`${folder}\`\n- Link: <${link}> — local; opens while OpenDesign runs\n\n`;
  const withBlock = (root: string, text: string) => planText(root, { mutate: (t) => t.replace("## Execution strategy\n", `${text}## Execution strategy\n`) });
  const odErrors = (root: string) =>
    run(root)
      .errors.filter((e) => e.code === "OPENDESIGN")
      .map((e) => e.message);

  test("a plan that never mentions OpenDesign needs no block", () => {
    const root = makeProject();
    writePlan(root, planText(root));
    expect(odErrors(root)).toEqual([]);
  });

  test("a complete block validates", () => {
    const root = makeProject();
    writePlan(root, withBlock(root, block(`~/design/projects/${OD_ID}`, `http://127.0.0.1:7456/projects/${OD_ID}`)));
    expect(run(root).errors).toEqual([]);
  });

  test("a mention without a block fails, but not in a draft", () => {
    const root = makeProject();
    const text = planText(root, { mutate: (t) => t.replace("Diagram: omitted — a two-file change.", "Diagram: omitted — a two-file change. The screens come from OpenDesign.") });
    writePlan(root, text);
    expect(odErrors(root).some((m) => m.includes("needs a '### OpenDesign' block"))).toBe(true);
    writePlan(root, text.replace(/^status: .*$/m, "status: draft"));
    expect(odErrors(root)).toEqual([]);
  });

  test("a missing line, a missing id, an absolute folder, and a session-only or foreign link each fail", () => {
    const good = `http://127.0.0.1:7456/projects/${OD_ID}`;
    const cases: [string, string][] = [
      ["### OpenDesign\n\n- Project: Fixture UI (`x`)\n\n", "missing '- Folder:'"],
      [block(`~/design/${OD_ID}`, good, "Fixture UI"), "project id in backticks"],
      [block(`/home/someone/design/${OD_ID}`, good), "start with '~/'"],
      [block(`~/design/${OD_ID}`, `http://127.0.0.1:7456/projects/${OD_ID}/conversations/c1/files/index.html`), "session-only"],
      [block(`~/design/${OD_ID}`, "http://127.0.0.1:7456/projects/other"), `must end in '/projects/${OD_ID}'`],
    ];
    for (const [text, message] of cases) {
      const root = makeProject();
      writePlan(root, withBlock(root, text));
      expect(odErrors(root).some((m) => m.includes(message))).toBe(true);
    }
  });
});

describe("field caps", () => {
  test("a field past its soft cap is a gap and the plan still validates", () => {
    const root = makeProject();
    writePlan(root, planText(root, { mutate: (t) => t.replace("- Do: add the flag.", `- Do: ${words(151)}.`) }));
    const result = run(root);
    expect(result.errors).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(result.gaps).toEqual([expect.stringMatching(/^soft cap: .*T2 Do is 151 words \(soft cap 150\)$/)]);
  });

  test("a field past twice its soft cap is a FIELD_CAP error", () => {
    const root = makeProject();
    writePlan(root, planText(root, { mutate: (t) => t.replace("- Do: add the flag.", `- Do: ${words(301)}.`) }));
    expect(run(root).errors.some((e) => e.code === "FIELD_CAP" && e.message.includes("T2 Do is 301 words"))).toBe(true);
  });

  test("backticked commands and paths are not counted", () => {
    const root = makeProject();
    const command = `\`${words(400)}\``;
    writePlan(root, planText(root, { mutate: (t) => t.replace("- Acceptance: `bun test` passes.\n- QA scenario: happy — flag", `- Acceptance: ${command} passes.\n- QA scenario: happy — flag`) }));
    const result = run(root);
    expect(result.errors).toEqual([]);
    expect(result.gaps).toEqual([]);
  });

  test("each capped spec field is measured", () => {
    const cases: [string, (t: string) => string][] = [
      ["T1 Must not", (t) => t.replace("- Must not: break register.", `- Must not: ${words(61)}.`)],
      ["T1 Acceptance", (t) => t.replace("- Acceptance: `bun test` passes.\n- QA scenario: happy — greets", `- Acceptance: ${words(121)}.\n- QA scenario: happy — greets`)],
      ["T1 QA scenario", (t) => t.replace("- QA scenario: happy — greets; failure — empty name.", `- QA scenario: ${words(121)}.`)],
      ["MH1 bullet", (t) => t.replace("- MH1: A greeting.", `- MH1: ${words(41)}.`)],
      ["TL;DR bullet", (t) => t.replace("- Effort: S — fixture.", `- Effort: ${words(61)}.`)],
      ["G1 ledger cell 3", (t) => t.replace("| No greeting |", `| ${words(61)} |`)],
      ["Success criteria G1 cell 3", (t) => t.replace("| G1 | T1 | tests |", `| G1 | T1 | ${words(31)} |`)],
    ];
    for (const [label, mutate] of cases) {
      const root = makeProject();
      writePlan(root, planText(root, { mutate }));
      const result = run(root);
      expect(result.errors).toEqual([]);
      expect(result.gaps.some((g) => g.includes(label))).toBe(true);
    }
  });

  test("a draft is not measured", () => {
    const root = makeProject();
    writePlan(root, planText(root, { status: "draft", mutate: (t) => t.replace("- Do: add the flag.", `- Do: ${words(301)}.`) }));
    const result = run(root);
    expect(result.errors).toEqual([]);
    expect(result.gaps).toEqual([]);
  });

  test("a spec and evidence index over 125 KB together is PLAN_SIZE, outside resume mode", () => {
    const cap = 125 * 1024;
    const pad = (root: string, total: number): void => {
      const used = Buffer.byteLength(read(root, PLAN)) + Buffer.byteLength(read(root, EVIDENCE));
      write(root, EVIDENCE, `${read(root, EVIDENCE)}\n${"x".repeat(total - used - 1)}`);
    };
    const root = makeProject();
    writePlan(root, planText(root));
    pad(root, cap);
    expect(codes(run(root))).toEqual([]);

    pad(root, cap + 1);
    expect(codes(run(root))).toEqual(["PLAN_SIZE"]);
    const p = spawnSync("bun", [rootCli, PLAN, "--root", root], { encoding: "utf8" });
    expect(p.status).toBe(1);
    expect(p.stdout).toContain(`hold ${cap + 1} bytes together; a plan holds at most ${cap}, so cut scope or split it into separate plans`);

    const reviewed = makeProject();
    reviewedPlan(reviewed);
    pad(reviewed, cap + 1);
    const review = run(reviewed, ["--review"]);
    expect(codes(review)).toContain("PLAN_SIZE");
    expect(review.gateEligible).toBe(false);
    expect(codes(run(reviewed, ["--review", "--resume"]))).not.toContain("PLAN_SIZE");
  });
});

describe("Behavior lines", () => {
  const B1 = "- B1 (primary): Given a configured name, when the owner starts the tool, then it greets that name.";
  const B2 = "- B2 (error): Given an empty name, when the owner starts the tool, then it stops and says the name is missing.";
  const SECTION = ["## Behavior", "", B1, B2, "- No alternate case: the tool has one way to start.", "- No recovery case: a failed start changes nothing.", ""];
  type Fixture = { section?: string[]; before?: string; t1?: string | null; t2?: string | null };

  /** Adds a Behavior section, after TL;DR unless `before` names another heading, and `Serves` fields: B1 and B2 for T1, none for T2. */
  const withBehavior =
    ({ section = SECTION, before = "## Scope\n", t1 = "B1, B2", t2 = "none" }: Fixture = {}) =>
    (t: string): string => {
      let out = t.replace(before, `${section.join("\n")}\n${before}`);
      if (t1 !== null) out = out.replace("- Closes gap: G1.\n", `- Closes gap: G1.\n- Serves: ${t1}.\n`);
      if (t2 !== null) out = out.replace("- Closes gap: G2.\n", `- Closes gap: G2.\n- Serves: ${t2}.\n`);
      return out;
    };
  const behaviorPlan = (fixture: Fixture = {}, status?: string): string => {
    const root = makeProject();
    writePlan(root, planText(root, { status, mutate: withBehavior(fixture) }));
    return root;
  };
  const behaviorErrors = (root: string) =>
    run(root)
      .errors.filter((e) => e.code === "BEHAVIOR")
      .map((e) => e.message);
  /** SECTION with one line replaced. */
  const swap = (from: string, to: string) => SECTION.map((l) => (l === from ? to : l));
  const cli = (root: string, ...args: string[]) => spawnSync("bun", [rootCli, PLAN, ...args, "--root", root], { encoding: "utf8" });

  test("a section directly after TL;DR, with Serves fields, validates and is parsed", () => {
    const root = behaviorPlan();
    const result = run(root);
    expect(result.errors).toEqual([]);
    expect(result.gaps).toEqual([]);
    const plan = parsePlan(read(root, PLAN));
    expect(plan.behavior.map((b) => [b.id, b.case])).toEqual([
      ["B1", "primary"],
      ["B2", "error"],
    ]);
    expect(plan.behavior[0].text).toBe("Given a configured name, when the owner starts the tool, then it greets that name.");
    expect(plan.todos.map((t) => [t.id, t.serves])).toEqual([
      ["T0", []],
      ["T1", ["B1", "B2"]],
      ["T2", []],
    ]);
  });

  test("the section is accepted only directly after TL;DR, and only once", () => {
    const moved = run(behaviorPlan({ before: "## Research\n" }));
    expect(moved.errors.map((e) => [e.code, e.message])).toEqual([["BEHAVIOR", "'## Behavior' must come directly after '## TL;DR'"]]);
    const twice = makeProject();
    writePlan(twice, planText(twice, { mutate: (t) => withBehavior()(t).replace("## Research\n", `${SECTION.join("\n")}\n## Research\n`) }));
    expect(behaviorErrors(twice)).toEqual(["section '## Behavior' appears more than once"]);
  });

  test("each line outside a fence or a comment is a Behavior line or an exclusion line", () => {
    const section = [
      "## Behavior",
      "",
      "<!-- The owner approved these lines. -->",
      "<!--",
      "A note that spans lines.",
      "-->",
      "```text",
      "- B9 (happy): an example, not a line",
      "```",
      B1,
      B2,
      "These lines need approval.",
      "- No alternate case: the tool has one way to start.",
      "- No recovery case: a failed start changes nothing.",
      "",
    ];
    const root = behaviorPlan({ section });
    const errors = run(root).errors;
    expect(errors.map((e) => e.code)).toEqual(["BEHAVIOR"]);
    expect(errors[0].message).toBe("a Behavior section line must be '- B<n> (<case>): Given ..., when ..., then ...' or '- No <case> case: <reason>'");
    expect(read(root, PLAN).split("\n")[errors[0].line - 1]).toBe("These lines need approval.");
  });

  test("ids count up from B1", () => {
    expect(behaviorErrors(behaviorPlan({ section: swap(B2, B2.replace("B2", "B3")), t1: "B1, B3" }))).toEqual(["Behavior B3 is out of sequence; ids count up from B1, so expected B2"]);
    expect(behaviorErrors(behaviorPlan({ section: swap(B2, B2.replace("B2", "B1")), t1: "B1" }))).toEqual(["duplicate Behavior line B1"]);
  });

  test("the case is primary, alternate, error, or recovery", () => {
    const section = swap(B2, B2.replace("(error)", "(failure)")).map((l) => l.replace("No recovery case", "No restart case"));
    const errors = behaviorErrors(behaviorPlan({ section }));
    expect(errors).toContain("Behavior B2 has unknown case 'failure'; use primary, alternate, error, recovery");
    expect(errors).toContain("the 'No restart case' line has unknown case 'restart'; use primary, alternate, error, recovery");
  });

  test("Given, when, and then appear in that order", () => {
    const message = "Behavior B1 needs 'Given', 'when', and 'then' in that order";
    const reordered = "- B1 (primary): When the owner starts the tool, given a configured name, then it greets that name.";
    expect(behaviorErrors(behaviorPlan({ section: swap(B1, reordered) }))).toEqual([message]);
    const noThen = B1.replace(", then it greets", " and it greets");
    expect(behaviorErrors(behaviorPlan({ section: swap(B1, noThen) }))).toEqual([message]);
  });

  test("a file path in a Behavior line or an exclusion line is an error", () => {
    const section = swap(B1, B1.replace("a configured name", "a name in `src/app.ts`")).map((l) => l.replace("a failed start changes nothing.", "a failed start leaves ~/notes as it was."));
    expect(behaviorErrors(behaviorPlan({ section }))).toEqual(["Behavior B1 names the file path 'src/app.ts'; say what a user or an operator sees", "the 'No recovery case' line names the file path '~/notes'; say what a user or an operator sees"]);
  });

  test("the path check passes the must-pass words and fails the must-fail words", () => {
    const line = (word: string) => `Given ${word}, when it runs, then it works.`;
    for (const word of ["and/or", "read/write", "v2.1.0", "e.g.", "Node.js", "https://example.com/a.html", "/pricing", "1.0/2.0"]) {
      expect(filePathWords(line(word))).toEqual([]);
    }
    for (const word of ["src/app.ts", "./run.sh", "../shared", "~/notes", "README.md", "package.json", "src/app.ts:12"]) {
      expect(filePathWords(line(word))).toEqual([word.replace(/:12$/, "")]);
    }
    expect(filePathWords('Given `src/app.ts:12-14`, (README.md) and "./run.sh".')).toEqual(["src/app.ts", "README.md", "./run.sh"]);
  });

  test("from planned on, a primary line exists and each other case has a line or an exclusion; a draft is exempt", () => {
    const section = swap(B1, B1.replace("(primary)", "(alternate)")).filter((l) => !l.startsWith("- No recovery case"));
    expect(behaviorErrors(behaviorPlan({ section }))).toEqual(["Behavior needs a primary line", "Behavior has no recovery line and no '- No recovery case: <reason>' line"]);
    expect(behaviorErrors(behaviorPlan({ section }, "draft"))).toEqual([]);
  });

  test("every todo except T0 has Serves after Closes gap, holding none or known Behavior ids", () => {
    const missing = "T2 is missing '- Serves:' after '- Closes gap:'; write none or the Behavior ids it serves";
    expect(behaviorErrors(behaviorPlan({ t2: null }))).toEqual([missing]);
    const early = makeProject();
    writePlan(early, planText(early, { mutate: (t) => withBehavior({ t2: null })(t).replace("- Closes gap: G2.\n", "- Serves: none.\n- Closes gap: G2.\n") }));
    expect(behaviorErrors(early)).toEqual([missing]);
    expect(behaviorErrors(behaviorPlan({ t2: "B1, B7" }))).toEqual(["T2 serves unknown Behavior line B7"]);
    expect(behaviorErrors(behaviorPlan({ t2: "the greeting" }))).toEqual(["T2 Serves names no Behavior id; write none or ids such as B1"]);
  });

  test("every Behavior line is served by at least one todo", () => {
    expect(behaviorErrors(behaviorPlan({ t1: "B1" }))).toEqual(["Behavior B2 is not served by any todo"]);
  });

  test("a Behavior line has the word caps of a Must have bullet", () => {
    const long = (n: number) => swap(B1, `- B1 (primary): Given ${words(n)}, when the owner starts the tool, then it greets that name.`);
    const soft = run(behaviorPlan({ section: long(29) }));
    expect(soft.errors).toEqual([]);
    expect(soft.gaps).toEqual([expect.stringMatching(/^soft cap: .*Behavior B1 is 41 words \(soft cap 40\)$/)]);
    const hard = run(behaviorPlan({ section: long(69) }));
    expect(hard.errors.some((e) => e.code === "FIELD_CAP" && e.message.includes("Behavior B1 is 81 words"))).toBe(true);
  });

  test("a vague word is a gap, never an error, and does not change the verdict", () => {
    const section = swap(B1, B1.replace("then it greets that name.", "then it quickly greets that name, properly."));
    const root = makeProject();
    reviewedPlan(root, {
      mutatePlan: withBehavior({ section }),
      obligations: [{ id: "O1", targets: [...ALL_TARGETS, "behavior:B1", "behavior:B2"], evidenceIds: ["C1", "P1"], observed: "traced", plannedQa: "Q1", status: "verified" }],
    });
    const plan = run(root);
    expect(plan.errors).toEqual([]);
    expect(plan.gaps).toEqual(["vague word 'quickly' in B1", "vague word 'properly' in B1"]);
    const review = run(root, ["--review"]);
    expect(review.errors).toEqual([]);
    expect(review.gaps).toEqual(plan.gaps);
    expect(review.expectedVerdict).toBe("OKAY");
    expect(review.gateEligible).toBe(true);
  });

  test("--todo prints the Behavior lines a todo serves", () => {
    const root = behaviorPlan();
    const t1 = cli(root, "--todo", "T1");
    expect(t1.status).toBe(0);
    expect(t1.stdout).toContain(`Behavior lines it serves:\n\n${B1}\n${B2}\n`);
    expect(cli(root, "--todo", "T2").stdout).not.toContain("Behavior lines it serves:");
  });

  test("each Behavior line is a review target, and --gate-skeleton puts them in one group", () => {
    const root = behaviorPlan();
    const plan = parsePlan(read(root, PLAN), read(root, EVIDENCE));
    expect(requiredTargets(plan, new Map()).filter((t) => t.startsWith("behavior:"))).toEqual(["behavior:B1", "behavior:B2"]);
    const gate = JSON.parse(cli(root, "--gate-skeleton").stdout);
    const groups = gate.obligations.map((o: Obligation) => o.targets).filter((t: string[]) => t.some((x) => x.startsWith("behavior:")));
    expect(groups).toEqual([["behavior:B1", "behavior:B2"]]);
    const uncovered = makeProject();
    reviewedPlan(uncovered, { mutatePlan: withBehavior() });
    const review = run(uncovered, ["--review"]);
    expect(review.gaps).toContain("required target behavior:B1 has no required obligation");
    expect(review.expectedVerdict).toBe("INCOMPLETE");
  });

  test("there is no rule on the number of lines", () => {
    const one = ["## Behavior", "", B1, "- No alternate case: one way to start.", "- No error case: a start cannot fail.", "- No recovery case: nothing to recover.", ""];
    expect(run(behaviorPlan({ section: one, t1: "B1" })).errors).toEqual([]);
    const cases = ["primary", "alternate", "error", "recovery"];
    const nine = Array.from({ length: 9 }, (_, i) => `- B${i + 1} (${cases[i % 4]}): Given name ${i + 1}, when the owner starts the tool, then it greets that name.`);
    const ids = nine.map((_, i) => `B${i + 1}`).join(", ");
    expect(run(behaviorPlan({ section: ["## Behavior", "", ...nine, ""], t1: ids })).errors).toEqual([]);
  });

  test("a plan without the section gets no BEHAVIOR error, no behavior: target, and no Serves requirement", () => {
    const root = makeProject();
    const text = planText(root);
    writePlan(root, text);
    const plan = parsePlan(text, read(root, EVIDENCE));
    expect(plan.behavior).toEqual([]);
    expect(plan.todos.some((t) => "Serves" in t.fields)).toBe(false);
    expect(run(root).errors).toEqual([]);
    expect(requiredTargets(plan, new Map()).some((t) => t.startsWith("behavior:"))).toBe(false);
    const gate = JSON.parse(cli(root, "--gate-skeleton").stdout);
    expect(gate.obligations.flatMap((o: Obligation) => o.targets).sort()).toEqual([...ALL_TARGETS].sort());
    writePlan(root, text.replace("- Closes gap: G1.\n", "- Closes gap: G1.\n- Serves: B7.\n"));
    expect(run(root).errors).toEqual([]);
  });
});

describe("slices", () => {
  const WAVES = ["- T0 runs alone before wave 1.", "- Wave 1: T1", "- Wave 2: T2 — needs T1"];
  const S1 = "- Slice S1 — greeting. Independent test: `bun test` greets a configured name. Branch: `feat/fixture-greeting`";
  const S2 = "- Slice S2 — flag. Independent test: the CLI accepts the flag.";
  /** Two slices: S1 holds wave 1 (T1) and S2 holds wave 2 (T2). */
  const TWO = [WAVES[0], S1, WAVES[1], S2, WAVES[2]];
  /** One slice that holds both waves, so T1 is not its last todo. */
  const ONE = [WAVES[0], S1, WAVES[1], WAVES[2]];
  const KEYS = ["slices", "nextSlice", "sliceStart"];

  /** Replaces the execution strategy's bullet lines. */
  const strategy =
    (bullets: string[]) =>
    (t: string): string =>
      t.replace(`${WAVES.join("\n")}\n`, `${bullets.join("\n")}\n`);
  const slicePlan = (bullets = TWO, status?: string): string => {
    const root = makeProject();
    writePlan(root, planText(root, { status, mutate: strategy(bullets) }));
    return root;
  };
  const sliceErrors = (root: string) =>
    run(root)
      .errors.filter((e) => e.code === "SLICE")
      .map((e) => e.message);
  const cli = (root: string, ...args: string[]) => spawnSync("bun", [rootCli, PLAN, ...args, "--root", root], { encoding: "utf8" });
  /** buildScenario on the two-slice plan. T1, the last todo of S1, records the slice check unless `t1Checks` says otherwise. */
  const sliceBuild = (options: { stopAfter?: "T0"; t1Checks?: unknown[] } = {}) =>
    buildScenario({
      stopAfter: options.stopAfter,
      mutatePlan: strategy(TWO),
      obligations: [{ id: "O1", targets: [...ALL_TARGETS, "slice:S1", "slice:S2"], evidenceIds: ["C1", "P1"], observed: "traced", plannedQa: "Q1", status: "verified" }],
      t1Checks: options.t1Checks ?? [...PASSING, check("slice:S1")],
    });

  test("a slice line holds the wave lines after it, up to the next slice line, and wave numbers stay global", () => {
    const root = slicePlan();
    const result = run(root);
    expect(result.errors).toEqual([]);
    expect(result.gaps).toEqual([]);
    const plan = parsePlan(read(root, PLAN));
    expect(plan.slices.map(({ id, name, test, branch, waves, todos }) => ({ id, name, test, branch, waves, todos }))).toEqual([
      { id: "S1", name: "greeting", test: "`bun test` greets a configured name", branch: "feat/fixture-greeting", waves: [1], todos: ["T1"] },
      { id: "S2", name: "flag", test: "the CLI accepts the flag", branch: null, waves: [2], todos: ["T2"] },
    ]);
    const one = parsePlan(read(slicePlan(ONE), PLAN));
    expect(one.slices.map((s) => [s.id, s.waves, s.todos])).toEqual([["S1", [1, 2], ["T1", "T2"]]]);
  });

  test("a line that starts with the word Slice must parse, with a name and a test that are not empty", () => {
    const form = "a slice line must be '- Slice S<n> — <name>. Independent test: <test>', with an optional '. Branch: `<branch>`' at the end";
    for (const bad of ["- Slice S2: flag, tested by the CLI.", "- Slice S2 — flag.", `${S2.slice(0, -1)}. Branch: feat/fixture-flag`]) {
      expect(sliceErrors(slicePlan([WAVES[0], S1, WAVES[1], bad, WAVES[2]]))).toEqual([form]);
    }
    expect(sliceErrors(slicePlan([WAVES[0], S1, WAVES[1], "- Slice S2 — . Independent test:", WAVES[2]]))).toEqual(["Slice S2 needs a name", "Slice S2 needs an independent test"]);
    const prose = slicePlan([...WAVES, "- Slices: none; the plan ships as one pull request."]);
    expect(run(prose).errors).toEqual([]);
    expect(parsePlan(read(prose, PLAN)).slices).toEqual([]);
  });

  test("the first slice line comes before Wave 1, so every wave is in a slice", () => {
    expect(sliceErrors(slicePlan([WAVES[0], WAVES[1], S1, WAVES[2]]))).toEqual(["the first slice line must come before Wave 1, so every wave is in a slice"]);
  });

  test("ids count up from S1", () => {
    expect(sliceErrors(slicePlan([WAVES[0], S1, WAVES[1], S2.replace("S2", "S3"), WAVES[2]]))).toEqual(["Slice S3 is out of sequence; ids count up from S1, so expected S2"]);
    expect(sliceErrors(slicePlan([WAVES[0], S1, WAVES[1], S2.replace("S2", "S1"), WAVES[2]]))).toEqual(["duplicate slice S1"]);
  });

  test("every slice has at least one wave", () => {
    expect(sliceErrors(slicePlan([WAVES[0], S1, WAVES[1], WAVES[2], S2]))).toEqual(["Slice S2 has no wave"]);
  });

  test("the rules hold from planned on: a draft is exempt", () => {
    const bad = [WAVES[0], WAVES[1], "- Slice S3 — . Independent test:", WAVES[2]];
    expect(sliceErrors(slicePlan(bad)).length).toBe(4);
    expect(sliceErrors(slicePlan(bad, "draft"))).toEqual([]);
  });

  test("slices change neither the order of todos nor the choice of nextTodo", () => {
    const plain = parsePlan(planText(makeProject()));
    const sliced = parsePlan(planText(makeProject(), { mutate: strategy(TWO) }));
    expect(sliced.todos.map((t) => t.id)).toEqual(plain.todos.map((t) => t.id));
    expect(sliced.waves.map(({ wave, todos }) => ({ wave, todos }))).toEqual(plain.waves.map(({ wave, todos }) => ({ wave, todos })));
    for (const stopAfter of ["T0", undefined] as const) {
      const unsliced = run(buildScenario({ stopAfter }).root, ["--review", "--resume"]);
      const twoSlices = run(sliceBuild({ stopAfter }).root, ["--review", "--resume"]);
      expect(twoSlices.errors).toEqual([]);
      expect([twoSlices.nextTodo, twoSlices.activeTodo]).toEqual([unsliced.nextTodo, unsliced.activeTodo]);
    }
  });

  test("every mode's JSON adds slices with id, name, branch, and todos; only resume mode adds nextSlice and sliceStart", () => {
    const want = [
      { id: "S1", name: "greeting", branch: "feat/fixture-greeting", todos: ["T1"] },
      { id: "S2", name: "flag", branch: null, todos: ["T2"] },
    ];
    const { root } = sliceBuild();
    for (const flags of [[], ["--review"]]) {
      const result = run(root, flags);
      expect(result.slices).toEqual(want);
      expect("nextSlice" in result || "sliceStart" in result).toBe(false);
    }
    const resume = JSON.parse(cli(root, "--review", "--resume", "--json").stdout);
    expect(resume.slices).toEqual(want);
    expect([resume.nextSlice, resume.sliceStart]).toEqual(["S2", true]);
  });

  test("sliceStart is true at a slice's first todo, stays true with STATE_DRIFT after a plan-only commit, and is false after a recovery receipt", () => {
    const { root, record, baseline, spec, carry, inputs } = sliceBuild();
    const start = run(root, ["--review", "--resume"]);
    expect(start.errors).toEqual([]);
    expect(start.resumeEligible).toBe(true);
    expect([start.nextTodo, start.activeTodo, start.nextSlice, start.sliceStart]).toEqual(["T2", null, "S2", true]);

    git(root, "add", "--", DIR);
    git(root, "commit", "-q", "-m", "docs(plans): complete fixture slice S1");
    const stopped = run(root, ["--review", "--resume"]);
    expect(codes(stopped)).toEqual(["STATE_DRIFT"]);
    expect(stopped.recoveryRequired).toBe(true);
    expect(stopped.drift.some((d) => d.startsWith("HEAD "))).toBe(true);
    expect([stopped.nextTodo, stopped.activeTodo, stopped.nextSlice, stopped.sliceStart]).toEqual(["T2", null, "S2", true]);

    const recovered = saveSnapshot(root, snapshot(root, "silly-skills/plan-builds/run/T2-recovery", { carry }), spec);
    record.receipts = receipts(baseline, [...inputs, { todo: "T2", event: "recovery", after: recovered, note: "the slice S1 commit; nothing to replay" }]);
    writeBuild(root, record);
    const resumed = run(root, ["--review", "--resume"]);
    expect(resumed.errors).toEqual([]);
    expect(resumed.resumeEligible).toBe(true);
    expect([resumed.nextTodo, resumed.activeTodo, resumed.nextSlice, resumed.sliceStart]).toEqual(["T2", "T2", "S2", false]);
  });

  test("nextSlice is null for T0 and for a final gate", () => {
    const first = sliceBuild({ stopAfter: "T0" });
    first.record.receipts = [];
    writeBuild(first.root, first.record);
    writePlan(first.root, read(first.root, PLAN).replace("- [x] Done", "- [ ] Open"));
    const t0 = run(first.root, ["--review", "--resume"]);
    expect(t0.errors).toEqual([]);
    expect([t0.nextTodo, t0.nextSlice, t0.sliceStart]).toEqual(["T0", null, false]);

    const last = sliceBuild();
    last.record.receipts = receipts(last.baseline, [...last.inputs, { todo: "T2", event: "pass", after: "same", checks: [...PASSING, check("slice:S2")] }]);
    writeBuild(last.root, last.record);
    setBoxes(last.root, ["T2"]);
    const gate = run(last.root, ["--review", "--resume"]);
    expect(gate.errors).toEqual([]);
    expect([gate.nextTodo, gate.nextSlice, gate.sliceStart]).toEqual(["F1", null, false]);
  });

  test("the pass receipt of a slice's last todo needs a passing slice check, or it is MISSING_CHECK", () => {
    const result = run(sliceBuild({ t1Checks: PASSING }).root, ["--review", "--resume"]);
    expect(result.errors.map((e) => [e.code, e.message.includes("'slice:S1'")])).toEqual([["MISSING_CHECK", true]]);
    expect(result.resumeEligible).toBe(false);
    const plan = parsePlan(planText(makeProject(), { mutate: strategy(ONE) }));
    const [t0, t1, t2] = plan.todos;
    expect(requiredCheckIds(t0, plan)).toEqual(["acceptance", "qa:happy"]);
    expect(requiredCheckIds(t1, plan)).toEqual(["acceptance", "qa:happy", "qa:failure"]);
    expect(requiredCheckIds(t2, plan)).toEqual(["acceptance", "qa:happy", "qa:failure", "slice:S1"]);
    expect(requiredCheckIds(t2)).toEqual(["acceptance", "qa:happy", "qa:failure"]);
  });

  test("--todo prints the slice and its branch, and for its last todo the check id and the independent test", () => {
    const root = slicePlan();
    const t1 = cli(root, "--todo", "T1");
    expect(t1.status).toBe(0);
    expect(t1.stdout).toContain("Branch: `feat/fixture-greeting`\nSlice: S1 — greeting\n\n### T1 — Add the greeting");
    expect(t1.stdout).toContain("Checks its pass receipt must record: `acceptance`, `qa:happy`, `qa:failure`, `slice:S1`\nIndependent test of S1, recorded as `slice:S1`: `bun test` greets a configured name\n");
    const t2 = cli(root, "--todo", "T2").stdout;
    expect(t2).toContain("Branch: `feat/fixture`\nSlice: S2 — flag\n");
    expect(t2).toContain("Independent test of S2, recorded as `slice:S2`: the CLI accepts the flag\n");
    const t0 = cli(root, "--todo", "T0").stdout;
    expect(t0).toContain("Branch: `feat/fixture`\n\n### T0");
    expect(t0).not.toContain("Slice:");
    const notLast = cli(slicePlan(ONE), "--todo", "T1").stdout;
    expect(notLast).toContain("Slice: S1 — greeting\n");
    expect(notLast).not.toContain("slice:S1");
    expect(notLast).not.toContain("Independent test");
  });

  test("each slice is a review target, and --gate-skeleton holds the scope's slice in its own group", () => {
    const root = slicePlan();
    const plan = parsePlan(read(root, PLAN), read(root, EVIDENCE));
    expect(requiredTargets(plan, new Map()).filter((t) => t.startsWith("slice:"))).toEqual(["slice:S1", "slice:S2"]);
    const gate = JSON.parse(cli(root, "--gate-skeleton").stdout);
    expect(gate.scope).toBe("S1");
    const groups = gate.obligations.map((o: Obligation) => o.targets).filter((t: string[]) => t.some((x) => x.startsWith("slice:")));
    expect(groups).toEqual([["slice:S1"]]);
    const uncovered = makeProject();
    reviewedPlan(uncovered, { mutatePlan: strategy(TWO) });
    const review = run(uncovered, ["--review"]);
    expect(review.gaps).toContain("required target slice:S1 has no required obligation");
    expect(review.expectedVerdict).toBe("INCOMPLETE");
  });

  test("a plan without slices gets none of the three keys, no slice: target, and no slice check", () => {
    const { root } = buildScenario();
    for (const flags of [[], ["--review"], ["--review", "--resume"]]) {
      const result = run(root, flags);
      for (const key of KEYS) expect(key in result).toBe(false);
    }
    const json = JSON.parse(cli(root, "--review", "--resume", "--json").stdout);
    for (const key of KEYS) expect(key in json).toBe(false);
    const plan = parsePlan(read(root, PLAN), read(root, EVIDENCE));
    expect(plan.slices).toEqual([]);
    expect(requiredTargets(plan, new Map()).some((t) => t.startsWith("slice:"))).toBe(false);
    expect(plan.todos.map((t) => requiredCheckIds(t, plan))).toEqual(plan.todos.map((t) => requiredCheckIds(t)));
    expect(cli(root, "--todo", "T2").stdout).not.toContain("Slice:");
  });

  describe("slice scope", () => {
    /** Marks the given todos Done in a plan's text. */
    const done =
      (ids: string[]) =>
      (t: string): string =>
        ids.reduce((text, id) => text.replace(new RegExp(`(### ${id} — [^\\n]+\\n\\n)- \\[ \\] Open`), "$1- [x] Done"), t);
    const twoSlices = (ids: string[]) => (t: string) => done(ids)(strategy(TWO)(t));
    const FINALS = ["F1.acceptance", "F2.acceptance", "F3.acceptance", "F4.acceptance"];
    const SHARED = ALL_TARGETS.filter((t) => !/^(T\d|dep:|F\d)/.test(t));
    const S1_TARGETS = [...SHARED, "T0.start", "T0.acceptance", "T0.qa", "T1.start", "T1.acceptance", "T1.qa", "dep:T1:T0", "slice:S1"];
    const S2_TARGETS = [...SHARED, "T2.start", "T2.acceptance", "T2.qa", "dep:T2:T1", "slice:S2", ...FINALS];
    const BOTH = [...ALL_TARGETS, "slice:S1", "slice:S2"];
    const covering = (targets: string[]): Obligation[] => [{ id: "O1", targets, evidenceIds: ["C1", "P1"], observed: "traced", plannedQa: "Q1", status: "verified" }];
    const scoped = (scope: string) => (g: Gate) => {
      (g as Record<string, unknown>).scope = scope;
    };
    const skeleton = (ids: string[]) => {
      const root = makeProject();
      writePlan(root, planText(root, { mutate: twoSlices(ids) }));
      const gate = JSON.parse(cli(root, "--gate-skeleton").stdout);
      return { scope: gate.scope, targets: gate.obligations.flatMap((o: Obligation) => o.targets).sort() };
    };
    /** A two-slice plan whose wave 2 holds T2 and `extra` more todos, so S2 holds 1 + extra todos. */
    const bigSlice = (extra: number): string => {
      const ids = Array.from({ length: extra }, (_, i) => `T${i + 3}`);
      const todos = ids
        .map((id) => `### ${id} — Add flag part ${id}\n\n- [ ] Open\n- Do: add a part.\n- Must not: change register.\n- Closes gap: G2.\n- Depends on: T1.\n- References: \`src/app.ts:1-3\`.\n- Acceptance: \`bun test\` passes.\n- QA scenario: happy — works; failure — unknown flag.\n- Strict: no.\n- Commit: no.\n\n`)
        .join("");
      const root = makeProject();
      const mutate = (t: string) =>
        strategy(TWO)(t)
          .replace("- Wave 2: T2 — needs T1", `- Wave 2: ${["T2", ...ids].join(", ")} — needs T1`)
          .replace("## Final verification wave", `${todos}## Final verification wave`);
      writePlan(root, planText(root, { mutate }));
      return root;
    };

    test("planScope and the skeleton follow the first open todo: T0 counts as S1, and all Done gives the last slice", () => {
      expect(skeleton([])).toEqual({ scope: "S1", targets: [...S1_TARGETS].sort() });
      expect(skeleton(["T0", "T1"])).toEqual({ scope: "S2", targets: [...S2_TARGETS].sort() });
      expect(skeleton(["T0", "T1", "T2"])).toEqual({ scope: "S2", targets: [...S2_TARGETS].sort() });
      // T0 open keeps S1 even when T1 is Done.
      expect(skeleton(["T1"]).scope).toBe("S1");
      expect(planScope(parsePlan(planText(makeProject(), { mutate: done(["T0", "T1"]) })))).toBe(null);
      const plain = makeProject();
      writePlan(plain, planText(plain));
      expect("scope" in JSON.parse(cli(plain, "--gate-skeleton").stdout)).toBe(false);
    });

    test("requiredTargets with a scope holds that slice's todos, T0 only in S1, and the final gates only in the last slice", () => {
      const root = makeProject();
      const plan = parsePlan(planText(root, { mutate: strategy(TWO) }), read(root, EVIDENCE));
      expect(requiredTargets(plan, new Map(), "S1").sort()).toEqual(S1_TARGETS.filter((t) => !t.startsWith("contract:")).sort());
      expect(requiredTargets(plan, new Map(), "S2").sort()).toEqual(S2_TARGETS.filter((t) => !t.startsWith("contract:")).sort());
      expect(requiredTargets(plan, new Map(), null)).toEqual(requiredTargets(plan, new Map()));
      expect(requiredTargets(plan, new Map())).toContain("slice:S2");
    });

    test("an S2-scoped OKAY round on the S1-Done plan is gate eligible; the same record without a scope is not", () => {
      const root = makeProject();
      reviewedPlan(root, { mutatePlan: twoSlices(["T0", "T1"]), obligations: covering(S2_TARGETS), mutateGate: scoped("S2") });
      write(root, REVIEWS, read(root, REVIEWS).replace("**Scope:** whole plan;", "**Scope:** slice S2 and shared text;"));
      const result = run(root, ["--review"]);
      expect(result.errors).toEqual([]);
      expect(result.gaps).toEqual([]);
      expect(result.gateEligible).toBe(true);

      const unscoped = makeProject();
      reviewedPlan(unscoped, { mutatePlan: twoSlices(["T0", "T1"]), obligations: covering(S2_TARGETS) });
      const whole = run(unscoped, ["--review"]);
      expect(whole.gaps).toContain("required target T0.start has no required obligation");
      expect(whole.gaps).toContain("required target slice:S1 has no required obligation");
      expect(whole.gateEligible).toBe(false);
    });

    test("an unscoped record that covers both slices is gate eligible, fresh and with S1 Done", () => {
      for (const ids of [[], ["T0", "T1"]]) {
        const root = makeProject();
        reviewedPlan(root, { mutatePlan: twoSlices(ids), obligations: covering(BOTH) });
        const result = run(root, ["--review"]);
        expect(result.errors).toEqual([]);
        expect(result.gateEligible).toBe(true);
      }
    });

    test("a scope that differs from the plan's is SCOPE in review mode; resume mode skips it", () => {
      const root = makeProject();
      reviewedPlan(root, { mutatePlan: twoSlices(["T0", "T1"]), obligations: covering(BOTH), mutateGate: scoped("S1") });
      const p = cli(root, "--review", "--json");
      expect(p.status).toBe(1);
      const result = JSON.parse(p.stdout);
      expect(codes(result)).toEqual(["SCOPE"]);
      expect(result.errors[0].message).toBe('gate record scope "S1" differs from the plan\'s scope S2');
      expect(result.gateEligible).toBe(false);

      const plain = makeProject();
      reviewedPlan(plain, { mutateGate: scoped("S1") });
      expect(codes(run(plain, ["--review"]))).toEqual(["SCOPE"]);

      // Approved at S1 while T0 and T1 were open; the build has since moved the boxes to S2.
      const build = buildScenario({ mutatePlan: strategy(TWO), obligations: covering(BOTH), mutateGate: scoped("S1"), t1Checks: [...PASSING, check("slice:S1")] });
      const resume = run(build.root, ["--review", "--resume"]);
      expect(resume.errors).toEqual([]);
      expect(resume.nextTodo).toBe("T2");
      // T2 lies in S2, which the S1 approval does not cover: a state, not an error.
      expect([resume.sliceReview, resume.resumeEligible]).toEqual(["S2", false]);
    });

    const RECORD = join(repo, "skills/planning/plan-builder/scripts/record-receipt.ts");
    const receipt = (root: string, ...args: string[]) => {
      const p = spawnSync("bun", [RECORD, PLAN, "--root", root, ...args], { encoding: "utf8" });
      return { code: p.status, out: `${p.stdout}${p.stderr}`.trim() };
    };
    /** T1's pass: it is S1's last todo, so it also records the slice check. */
    const PASS_T1 = ["--todo", "T1", "--event", "pass", ...["acceptance", "qa:happy", "qa:failure", "slice:S1"].flatMap((id) => ["--check", JSON.stringify({ id, command: "bun test", exit: 0 })])];
    const editT1 = (root: string): void => writeFileSync(join(root, "src/app.ts"), APP.replace("return register(config);", "return register(`hello ${config}`);"));
    const passes = (root: string, id: string): number => [...read(root, BUILD).matchAll(/```json\n([\s\S]*?)\n```/g)].flatMap((m) => JSON.parse(m[1]).receipts ?? []).filter((r: { todo: string; event: string }) => r.todo === id && r.event === "pass").length;
    /** A two-slice build approved by an S1-scoped round 1, with T0 passed and its todo digest recorded. */
    const s1Build = (options: { stopAfter?: "T0" } = { stopAfter: "T0" }) => digestedScenario({ stopAfter: options.stopAfter, mutatePlan: strategy(TWO), obligations: covering(S1_TARGETS), mutateGate: scoped("S1"), t1Checks: [...PASSING, check("slice:S1")] });
    /** Round 2, an OKAY round scoped to `scope` on the plan as it is, with its citations stamped again unless `restamp` is false. */
    const scopedRound = (root: string, scope: string, obligations: Obligation[], { restamp = true } = {}): void => {
      if (restamp) write(root, EVIDENCE, evidenceText([evidenceIndex(root)]));
      const text = read(root, PLAN).replace("review_round: 1", "review_round: 2");
      writePlan(root, text);
      const gate = gateRecord(root, specOf(root, text), { round: 2, obligations });
      scoped(scope)(gate);
      writeGate(root, gate);
      const first = read(root, REVIEWS).split("### Round 1")[1];
      const rendered = renderRound(gate).replace("**Scope:** whole plan;", `**Scope:** slice ${scope} and shared text;`);
      writeReviews(
        root,
        historyTable([
          [1, "OKAY", 0],
          [2, "OKAY", 0],
        ]),
        [rendered, `### Round 1${first}`],
      );
    };

    test("resume stops at an unreviewed slice: the pass of S1's last todo exits 0, a second pass is refused, and an S2-scoped amend lets the build go on", () => {
      const { root } = s1Build();
      const before = run(root, ["--review", "--resume"]);
      expect([before.errors, before.nextTodo, before.resumeEligible, "sliceReview" in before]).toEqual([[], "T1", true, false]);
      editT1(root);
      expect(receipt(root, ...PASS_T1)).toEqual({ code: 0, out: "RECEIPT: T1 pass seq 2; resumeEligible false; next T2; slice review S2" });
      expect(passes(root, "T1")).toBe(1);
      const again = receipt(root, ...PASS_T1);
      expect(again.code).toBe(1);
      expect(again.out).toContain("T1 already has a pass receipt");
      expect(passes(root, "T1")).toBe(1);

      scopedRound(root, "S2", covering(S2_TARGETS));
      git(root, "add", "--", DIR);
      git(root, "commit", "-q", "-m", "docs(plans): amend fixture plan");
      expect(receipt(root, "--event", "amend", "--note", "review slice S2", "--commit", "HEAD")).toEqual({ code: 0, out: "RECEIPT: plan amend seq 3; resumeEligible true; next T2" });
      const after = run(root, ["--review", "--resume"]);
      expect(after.errors).toEqual([]);
      expect([after.nextTodo, after.nextSlice, after.resumeEligible, "sliceReview" in after]).toEqual(["T2", "S2", true, false]);
    });

    const STAMP = join(repo, "skills/planning/plan-review/scripts/stamp-evidence.ts");
    const AMEND_S2 = ["--event", "amend", "--note", "review slice S2", "--commit", "HEAD"];
    type Index = { citations: { id: string; path?: string; sha256?: string }[]; coverage: { paths: string[] }[] };
    /** The writer's refresh: `edit` changes the evidence index, the citations `ids` lose their hash, and stamp-evidence fills it again. */
    const refresh = (root: string, ids: string[], edit: (index: Index) => void = () => {}): void => {
      const index: Index = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(read(root, EVIDENCE))?.[1] ?? "{}");
      edit(index);
      for (const c of index.citations) if (ids.includes(c.id)) c.sha256 = "";
      write(root, EVIDENCE, evidenceText([index]));
      const p = spawnSync("bun", [STAMP, PLAN, "--root", root], { encoding: "utf8" });
      expect([p.status, p.stdout.includes(`stamped ${ids.length} citation(s): ${ids.join(", ")}`)]).toEqual([0, true]);
    };
    /** A copy of the fixture with its git directory, for a step the fixture itself must not take. */
    const copyOf = (root: string): string => {
      const dir = tempDir();
      cpSync(root, dir, { recursive: true });
      return dir;
    };

    test("slice review sequence: the writer restamps what S1 changed, an S2-scoped OKAY round passes, and the amend starts S2", () => {
      const { root } = s1Build();
      editT1(root);
      expect(receipt(root, ...PASS_T1)).toEqual({ code: 0, out: "RECEIPT: T1 pass seq 2; resumeEligible false; next T2; slice review S2" });

      // Without the writer's refresh, an S2-scoped OKAY round still finds the citations T1 changed.
      const stale = copyOf(root);
      scopedRound(stale, "S2", covering(S2_TARGETS), { restamp: false });
      const review = run(stale, ["--review"]);
      expect([codes(review).includes("CITATION_DRIFT"), review.gateEligible]).toEqual([true, false]);

      // With the S1 record still live, the writer restamps: the plan changed, the boundary stays, and only the plan directory drifted.
      refresh(root, ["C1", "C6"]);
      const refreshed = run(root, ["--review", "--resume"]);
      expect(codes(refreshed)).toContain("SPEC_CHANGED");
      expect(refreshed.sliceReview).toBe("S2");
      expect(refreshed.drift.length).toBeGreaterThan(0);
      expect(refreshed.drift.filter((d: string) => !d.startsWith(`${DIR}/`))).toEqual([]);

      scopedRound(root, "S2", covering(S2_TARGETS), { restamp: false });
      expect(run(root, ["--review"]).gateEligible).toBe(true);
      git(root, "add", "--", DIR);
      git(root, "commit", "-q", "-m", "docs(plans): amend fixture plan");

      // An untracked file outside the plan directory refuses the amend.
      const dirty = copyOf(root);
      write(dirty, "notes.txt", "unrecorded work\n");
      const refused = receipt(dirty, ...AMEND_S2);
      expect(refused.code).toBe(1);
      expect(refused.out).toContain("a plan change may change only the plan directory and HEAD");

      expect(receipt(root, ...AMEND_S2)).toEqual({ code: 0, out: "RECEIPT: plan amend seq 3; resumeEligible true; next T2" });
      const after = run(root, ["--review", "--resume"]);
      expect(after.errors).toEqual([]);
      expect([after.nextTodo, after.nextSlice, after.resumeEligible, "sliceReview" in after]).toEqual(["T2", "S2", true, false]);
    });

    test("slice review after a rename: the writer points the citations at the new path, and the S2 round and the amend go through", () => {
      const { root } = s1Build();
      // T1 renames "src/app.ts", the only file its References cite.
      renameSync(join(root, "src/app.ts"), join(root, "src/greet.ts"));
      expect(receipt(root, ...PASS_T1).out).toContain("; slice review S2");
      expect(codes(run(root, ["--review"]))).toContain("CITATION");

      // The writer names the new path in the plan and the evidence index, then stamps.
      writePlan(root, read(root, PLAN).replaceAll("src/app.ts", "src/greet.ts"));
      refresh(root, ["C1", "C6"], (index) => {
        for (const c of index.citations) if (c.path === "src/app.ts") c.path = "src/greet.ts";
        for (const v of index.coverage) v.paths = v.paths.map((p) => (p === "src/app.ts" ? "src/greet.ts" : p));
      });
      scopedRound(root, "S2", covering(S2_TARGETS), { restamp: false });
      const review = run(root, ["--review"]);
      expect([review.errors, review.gateEligible]).toEqual([[], true]);
      git(root, "add", "--", DIR);
      git(root, "commit", "-q", "-m", "docs(plans): amend fixture plan");
      expect(receipt(root, ...AMEND_S2)).toEqual({ code: 0, out: "RECEIPT: plan amend seq 3; resumeEligible true; next T2" });
      const after = run(root, ["--review", "--resume"]);
      expect([after.nextTodo, after.nextSlice, "sliceReview" in after]).toEqual(["T2", "S2", false]);
    });

    test("an unscoped approval covers every slice, so resume adds no sliceReview", () => {
      const build = buildScenario({ mutatePlan: strategy(TWO), obligations: covering(BOTH), t1Checks: [...PASSING, check("slice:S1")] });
      const result = run(build.root, ["--review", "--resume"]);
      expect(result.errors).toEqual([]);
      expect([result.nextTodo, result.resumeEligible, "sliceReview" in result]).toEqual(["T2", true, false]);
      const json = JSON.parse(cli(build.root, "--review", "--resume", "--json").stdout);
      expect("sliceReview" in json).toBe(false);
    });

    test("with S1 built and only the S1 approval, resume reports sliceReview S2 with no error, and keeps it beside SPEC_CHANGED", () => {
      const { root } = s1Build({});
      const result = run(root, ["--review", "--resume"]);
      expect(result.errors).toEqual([]);
      expect([result.nextTodo, result.activeTodo, result.sliceReview, result.resumeEligible]).toEqual(["T2", null, "S2", false]);
      const p = cli(root, "--review", "--resume", "--json");
      expect(p.status).toBe(0);
      const json = JSON.parse(p.stdout);
      const keys = Object.keys(json);
      expect(keys.indexOf("sliceReview")).toBe(keys.indexOf("sliceStart") + 1);
      expect([json.sliceReview, json.resumeEligible, json.errors]).toEqual(["S2", false, []]);

      // The writer stamps the changed citation again before the S2 review: the spec changed, and the boundary stays.
      write(root, EVIDENCE, evidenceText([evidenceIndex(root)]));
      const restamped = run(root, ["--review", "--resume"]);
      expect(codes(restamped)).toContain("SPEC_CHANGED");
      expect([restamped.sliceReview, restamped.resumeEligible]).toEqual(["S2", false]);
    });

    test("T0 counts as the first slice and a final gate as the last", () => {
      const fresh = s1Build();
      fresh.record.receipts = [];
      writeBuild(fresh.root, fresh.record);
      writePlan(fresh.root, read(fresh.root, PLAN).replace("- [x] Done", "- [ ] Open"));
      const t0 = run(fresh.root, ["--review", "--resume"]);
      expect([t0.nextTodo, "sliceReview" in t0]).toEqual(["T0", false]);

      const last = buildScenario({ mutatePlan: strategy(TWO), obligations: covering(BOTH), mutateGate: scoped("S2"), t1Checks: [...PASSING, check("slice:S1")] });
      last.record.receipts = receipts(last.baseline, [...last.inputs, { todo: "T2", event: "pass", after: "same", checks: [...PASSING, check("slice:S2")] }]);
      writeBuild(last.root, last.record);
      setBoxes(last.root, ["T2"]);
      const gate = run(last.root, ["--review", "--resume"]);
      expect([gate.nextTodo, "sliceReview" in gate]).toEqual(["F1", false]);
    });

    test("a slice that holds more than 12 todos is SLICE_SIZE", () => {
      expect(codes(run(bigSlice(11)))).toEqual([]);
      const root = bigSlice(12);
      expect(codes(run(root))).toEqual(["SLICE_SIZE"]);
      const p = cli(root);
      expect(p.status).toBe(1);
      expect(p.stdout).toContain("Slice S2 holds 13 todos; a slice holds at most 12, so split it");
    });
  });
});

describe("review mode", () => {
  test("a complete evidence-backed OKAY is gate eligible", () => {
    const root = makeProject();
    reviewedPlan(root);
    const result = run(root, ["--review"]);
    expect(result.errors).toEqual([]);
    expect(result.gaps).toEqual([]);
    expect(result.expectedVerdict).toBe("OKAY");
    expect(result.gateEligible).toBe(true);
    expect(result.gateRecordDigest).toMatch(/^[0-9a-f]{64}$/);
  });

  test("a soft-cap gap in the spec does not change the expected verdict", () => {
    const root = makeProject();
    reviewedPlan(root, { mutatePlan: (t) => t.replace("- Do: add the flag.", `- Do: ${words(160)}.`) });
    const result = run(root, ["--review"]);
    expect(result.errors).toEqual([]);
    expect(result.gaps.length).toBe(1);
    expect(result.expectedVerdict).toBe("OKAY");
    expect(result.gateEligible).toBe(true);
  });

  test("an honest REJECT is valid but not eligible", () => {
    const root = makeProject();
    reviewedPlan(root, {
      verdict: "REJECT",
      obligations: [
        { id: "O1", targets: ALL_TARGETS, evidenceIds: ["C1", "P1"], observed: "traced", plannedQa: "Q1", status: "verified" },
        { id: "O2", targets: ["T2.acceptance"], evidenceIds: ["P1"], observed: "flag test cannot fail", plannedQa: "Q1", status: "contradicted" },
      ],
      blockers: [{ id: "B1", obligationIds: ["O2"], location: "T2 Acceptance", failure: "cannot detect a broken flag", evidenceIds: ["P1"], fix: "assert the flag output" }],
    });
    const result = run(root, ["--review"]);
    expect(result.errors).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(result.expectedVerdict).toBe("REJECT");
    expect(result.gateEligible).toBe(false);
  });

  test("an honest INCOMPLETE is valid but not eligible", () => {
    const root = makeProject();
    reviewedPlan(root, {
      verdict: "INCOMPLETE",
      obligations: [
        { id: "O1", targets: ALL_TARGETS.filter((t) => t !== "contract:C5"), evidenceIds: ["C1", "P1"], observed: "traced", plannedQa: "Q1", status: "verified" },
        { id: "O2", targets: ["contract:C5"], evidenceIds: [], observed: "page unreachable", plannedQa: "Q1", status: "unverified" },
      ],
    });
    const result = run(root, ["--review"]);
    expect(result.errors).toEqual([]);
    expect(result.expectedVerdict).toBe("INCOMPLETE");
    expect(result.gateEligible).toBe(false);
  });

  test("a missing reviews file or gate record file is a GATE_RECORD error", () => {
    const root = makeProject();
    reviewedPlan(root);
    rmSync(join(root, GATE));
    expect(run(root, ["--review"]).errors.some((e) => e.code === "GATE_RECORD" && e.file === GATE)).toBe(true);
    const root2 = makeProject();
    reviewedPlan(root2);
    rmSync(join(root2, REVIEWS));
    expect(run(root2, ["--review"]).errors.some((e) => e.code === "GATE_RECORD" && e.file === REVIEWS)).toBe(true);
  });

  test("an OKAY with a deleted required target is inconsistent and not eligible", () => {
    const root = makeProject();
    reviewedPlan(root, { obligations: [{ id: "O1", targets: ALL_TARGETS.filter((t) => t !== "T2.qa"), evidenceIds: ["C1", "P1"], observed: "traced", plannedQa: "Q1", status: "verified" }] });
    const result = run(root, ["--review"]);
    expect(codes(result)).toContain("VERDICT");
    expect(result.gaps.some((g) => g.includes("T2.qa"))).toBe(true);
    expect(result.gateEligible).toBe(false);
  });

  test("marking a target optional does not cover it", () => {
    const root = makeProject();
    reviewedPlan(root, {
      obligations: [
        { id: "O1", targets: ALL_TARGETS.filter((t) => t !== "MH2"), evidenceIds: ["C1", "P1"], observed: "traced", plannedQa: "Q1", status: "verified" },
        { id: "O2", targets: ["MH2"], evidenceIds: ["C1"], observed: "skipped", plannedQa: "Q1", status: "verified", required: false },
      ],
    });
    const result = run(root, ["--review"]);
    expect(result.gaps.some((g) => g.includes("MH2"))).toBe(true);
    expect(result.gateEligible).toBe(false);
  });

  test("a runtime claim verified only by planned QA fails", () => {
    const root = makeProject();
    reviewedPlan(root, { obligations: [{ id: "O1", targets: ALL_TARGETS, evidenceIds: ["Q1"], observed: "the future test will pass", plannedQa: "Q1", status: "verified" }] });
    const result = run(root, ["--review"]);
    expect(codes(result)).toContain("PLANNED_QA_AS_EVIDENCE");
    expect(result.gateEligible).toBe(false);
  });

  test("a contradicted obligation without a detailed blocker fails", () => {
    const root = makeProject();
    reviewedPlan(root, {
      verdict: "REJECT",
      obligations: [
        { id: "O1", targets: ALL_TARGETS, evidenceIds: ["C1", "P1"], observed: "traced", plannedQa: "Q1", status: "verified" },
        { id: "O2", targets: ["T1.qa"], evidenceIds: ["P1"], observed: "failure path missing", plannedQa: "Q1", status: "contradicted" },
      ],
      blockers: [],
    });
    expect(codes(run(root, ["--review"]))).toContain("GATE_BLOCKER");
  });

  test("a rendered verdict that disagrees with the gate record fails", () => {
    const root = makeProject();
    reviewedPlan(root, { renderVerdict: "INCOMPLETE" });
    expect(run(root, ["--review"]).errors.some((e) => e.code === "RENDERED_MISMATCH" && e.file === REVIEWS)).toBe(true);
  });

  const REJECTED: GateOptions = {
    verdict: "REJECT",
    obligations: [
      { id: "O1", targets: ALL_TARGETS, evidenceIds: ["C1", "P1"], observed: "traced", plannedQa: "Q1", status: "verified" },
      { id: "O2", targets: ["T2.acceptance"], evidenceIds: ["P1"], observed: "flag test cannot fail", plannedQa: "Q1", status: "contradicted" },
    ],
    blockers: [{ id: "B1", obligationIds: ["O2"], location: "T2 Acceptance", failure: "cannot detect a broken flag", evidenceIds: ["P1"], fix: "assert the flag output" }],
  };

  test("a round renders only its open obligations and validates", () => {
    const root = makeProject();
    reviewedPlan(root, REJECTED);
    const reviews = read(root, REVIEWS);
    expect(reviews).toContain("#### Open obligations");
    expect(reviews).not.toContain("| O1 |");
    const result = run(root, ["--review"]);
    expect(result.errors).toEqual([]);
    expect(result.expectedVerdict).toBe("REJECT");
  });

  test("an OKAY round with no open obligation needs no rendered list", () => {
    const root = makeProject();
    reviewedPlan(root);
    expect(read(root, REVIEWS)).not.toContain("#### Open obligations");
    expect(run(root, ["--review"]).gateEligible).toBe(true);
  });

  test("an open obligation left out of the rendered list fails", () => {
    const root = makeProject();
    reviewedPlan(root, { ...REJECTED, hide: ["O2"] });
    expect(run(root, ["--review"]).errors.some((e) => e.code === "RENDERED_MISMATCH" && e.message.includes("O2"))).toBe(true);
    const root2 = makeProject();
    const obligations = [...(REJECTED.obligations as Obligation[]), { id: "O3", targets: ["MH2"], evidenceIds: [], observed: "flag contract page unreachable", plannedQa: "Q1", status: "unverified" }];
    reviewedPlan(root2, { ...REJECTED, obligations, hide: ["O3"] });
    const errors = run(root2, ["--review"]).errors;
    expect(errors.some((e) => e.code === "RENDERED_MISMATCH" && e.message === "open obligation O3 is missing from the rendered list")).toBe(true);
  });

  test("duplicate rows cannot hide a wrong status", () => {
    const root = makeProject();
    reviewedPlan(root, REJECTED);
    const reviews = read(root, REVIEWS);
    const row = reviews.split("\n").find((line) => line.startsWith("| O2 |")) as string;
    write(root, REVIEWS, reviews.replace(row, `${row.replace("| contradicted |", "| verified |")}\n${row}`));
    const result = run(root, ["--review"]);
    expect(result.errors.some((e) => e.message.includes("duplicate rendered obligation O2"))).toBe(true);
    expect(result.errors.some((e) => e.message.includes("rendered status of O2 is 'verified'"))).toBe(true);
  });

  test("unknown rendered obligations and an incorrect status are refused", () => {
    const root = makeProject();
    reviewedPlan(root, { ...REJECTED, renderStatus: () => "verified" });
    write(root, REVIEWS, read(root, REVIEWS).replace(/(\| O2 \|[^\n]*\n)/, "$1| O99 | x | P1 | unknown | unknown |\n"));
    const result = run(root, ["--review"]);
    expect(result.errors.some((e) => e.message.includes("rendered status of O2"))).toBe(true);
    expect(result.errors.some((e) => e.message.includes("rendered row O99 is not in the gate record"))).toBe(true);
  });

  test("rounds are newest first and the highest number is the latest", () => {
    const root = makeProject();
    const text = planText(root, { status: "reviewed", reviewRound: 2 });
    writePlan(root, text);
    const r1 = gateRecord(root, specOf(root, text), { ...REJECTED, round: 1 });
    const r2 = gateRecord(root, specOf(root, text), { round: 2 });
    writeGate(root, r2);
    const history = historyTable([
      [1, "REJECT", 1, "B1 T2 flag test cannot fail"],
      [2, "OKAY", 0, "B1 fixed"],
    ]);
    writeReviews(root, history, [renderRound(r2), renderRound(r1, REJECTED)]);
    const result = run(root, ["--review"]);
    expect(result.errors).toEqual([]);
    expect(result.gateEligible).toBe(true);
    // The gate record file holds the latest round only.
    writeGate(root, r1);
    expect(run(root, ["--review"]).errors.some((e) => e.code === "GATE_RECORD" && e.message.includes("does not match the latest round"))).toBe(true);
  });

  test("the history row for the latest round needs a Summary", () => {
    const root = makeProject();
    reviewedPlan(root, { history: historyTable([[1, "OKAY", 0, ""]]) });
    expect(run(root, ["--review"]).errors.some((e) => e.code === "RENDERED_MISMATCH" && e.message.includes("Summary"))).toBe(true);
  });

  test("a gate source the evidence index already cites is refused", () => {
    const root = makeProject();
    reviewedPlan(root, { mutateGate: (g) => (g.sources as unknown[]).push({ path: "src/app.ts", sha256: sha(APP) }) });
    expect(run(root, ["--review"]).errors.some((e) => e.code === "GATE_RECORD" && e.file === GATE && e.message.includes("src/app.ts"))).toBe(true);
  });

  test("gate record prose and blocker paragraphs are capped", () => {
    const root = makeProject();
    reviewedPlan(root, { mutateGate: (g) => ((g.obligations as Obligation[])[0].observed = "x".repeat(250)) });
    const soft = run(root, ["--review"]);
    expect(soft.errors).toEqual([]);
    expect(soft.gaps.some((g) => g.includes("obligation O1 observed is 250 characters"))).toBe(true);
    expect(soft.expectedVerdict).toBe("OKAY");
    const root2 = makeProject();
    reviewedPlan(root2, { mutateGate: (g) => ((g.checks as Record<string, { observed: string }>).A.observed = "x".repeat(401)) });
    expect(codes(run(root2, ["--review"]))).toContain("FIELD_CAP");
    const root3 = makeProject();
    reviewedPlan(root3, { ...REJECTED, blockerText: [`**B1 — T2 — ${words(241)}.**`] });
    expect(run(root3, ["--review"]).errors.some((e) => e.code === "FIELD_CAP" && e.file === REVIEWS)).toBe(true);
  });

  test("editing the plan or its evidence index after review makes the review stale", () => {
    const root = makeProject();
    const text = reviewedPlan(root);
    writePlan(root, text.replace("- Do: add the flag.", "- Do: add two flags."));
    expect(codes(run(root, ["--review"]))).toContain("STALE_REVIEW");
    const root2 = makeProject();
    reviewedPlan(root2);
    write(root2, EVIDENCE, read(root2, EVIDENCE).replace('"counterexample": "empty config name"', '"counterexample": "a null config"'));
    const result = run(root2, ["--review"]);
    expect(codes(result)).toContain("STALE_REVIEW");
    expect(result.gateEligible).toBe(false);
  });

  test("a reviewed source that changed afterwards is drift, even with an unchanged HEAD", () => {
    const root = makeProject();
    reviewedPlan(root);
    const head = git(root, "rev-parse", "HEAD").toString();
    writeFileSync(join(root, "README.md"), `${README}drift\n`);
    writeFileSync(join(root, "src/app.ts"), `${APP}// drift\n`);
    const result = run(root, ["--review"]);
    expect(git(root, "rev-parse", "HEAD").toString()).toBe(head);
    expect(codes(result)).toContain("SOURCE_DRIFT");
    expect(codes(result)).toContain("CITATION_DRIFT");
    expect(result.gateEligible).toBe(false);
  });

  test("an OKAY round must set status: reviewed", () => {
    const root = makeProject();
    reviewedPlan(root, { status: "planned" });
    expect(codes(run(root, ["--review"]))).toContain("STATUS");
  });

  test("unlikely cases", () => {
    // The three rows of evidence-gate.md's Blocker bar table. O2 holds T2.qa;
    // P2 is the outlier's own evidence entry.
    const evidence = [
      { id: "P1", kind: "probe", command: "bun -e 'start(\"x\")'", inputs: "fixture", exit: 0, result: "registered:x", omissions: "none" },
      { id: "P2", kind: "probe", command: "bun -e 'start(\"x\")' twice, the first killed", inputs: "fixture with a stale lock", exit: 0, result: "stops with 'remove the lock'; the rerun registers x", omissions: "none" },
      { id: "Q1", kind: "planned-qa", command: "bun test" },
    ];
    const base: Obligation = { id: "O1", targets: ALL_TARGETS.filter((t) => t !== "T2.qa"), evidenceIds: ["C1", "P1"], observed: "traced", plannedQa: "Q1", status: "verified" };

    // Safe outlier: the status stays verified, and the round lists one line.
    const safe = makeProject();
    reviewedPlan(safe, {
      evidence,
      obligations: [base, { id: "O2", targets: ["T2.qa"], evidenceIds: ["P1", "P2"], observed: "normal run traced; a stale lock stops safely", plannedQa: "Q1", status: "verified" }],
    });
    write(safe, REVIEWS, `${read(safe, REVIEWS)}#### Unlikely cases\n\n- O2 — a run killed halfway leaves a lock; the next run stops with a clear message and a rerun works (P2).\n`);
    expect(read(safe, REVIEWS)).toContain("#### Unlikely cases");
    const okay = run(safe, ["--review"]);
    expect(okay.errors).toEqual([]);
    expect(okay.expectedVerdict).toBe("OKAY");
    expect(okay.gateEligible).toBe(true);

    // Severe case: contradicted, with a labelled blocker that carries the exact text. P3 is the severe probe's own evidence.
    const severeRoot = makeProject();
    const P3 = { id: "P3", kind: "probe", command: "bun -e 'start(\"x\")' twice, the first killed after writing the config", inputs: "fixture with a config", exit: 0, result: "the rerun deletes the config", omissions: "none" };
    reviewedPlan(severeRoot, {
      verdict: "REJECT",
      evidence: [...evidence, P3],
      obligations: [base, { id: "O2", targets: ["T2.qa"], evidenceIds: ["P3"], observed: "the rerun deletes the config", plannedQa: "Q1", status: "contradicted" }],
      blockers: [{ id: "B1", obligationIds: ["O2"], location: "T2 QA scenario", failure: "the rerun deletes the config, which cannot be undone", evidenceIds: ["P3"], fix: "add a failure part for the rerun" }],
      blockerText: ["**B1 — new — T2 — the rerun after a killed run deletes the config, which cannot be undone.** Fix: add a failure part for the rerun.\n   Exact text: `- QA scenario: happy — flag works; failure — unknown flag; rerun — the config survives a killed run.`"],
    });
    const reviews = read(severeRoot, REVIEWS);
    expect(reviews).toContain("**B1 — new — T2");
    expect(reviews).toContain("Exact text: `- QA scenario:");
    const severe = run(severeRoot, ["--review"]);
    expect(severe.errors).toEqual([]);
    expect(severe.expectedVerdict).toBe("REJECT");
    expect(severe.gateEligible).toBe(false);

    // In-domain proof missing: unverified, never verified.
    const missingRoot = makeProject();
    reviewedPlan(missingRoot, {
      verdict: "INCOMPLETE",
      evidence,
      obligations: [base, { id: "O2", targets: ["T2.qa"], evidenceIds: [], observed: "no trace or probe of a normal run", plannedQa: "Q1", status: "unverified" }],
    });
    const missing = run(missingRoot, ["--review"]);
    expect(missing.errors).toEqual([]);
    expect(missing.expectedVerdict).toBe("INCOMPLETE");
    expect(missing.gateEligible).toBe(false);
  });
});

describe("resume mode", () => {
  test("after T1 changes a cited file, normal review reports drift while resume selects T2", () => {
    const { root } = buildScenario();
    const review = run(root, ["--review"]);
    expect(codes(review)).toContain("CITATION_DRIFT");
    expect(review.gateEligible).toBe(false);
    const resume = run(root, ["--review", "--resume"]);
    expect(resume.errors).toEqual([]);
    expect(resume.resumeEligible).toBe(true);
    expect(resume.gateEligible).toBe(false);
    expect(resume.nextTodo).toBe("T2");
    expect(resume.requiredRechecks).toEqual([{ todo: "T2", paths: ["src/app.ts"] }]);
  });

  test("an extra unrecorded byte blocks advancement and asks for recovery", () => {
    const { root } = buildScenario();
    writeFileSync(join(root, "src/app.ts"), `${read(root, "src/app.ts")} `);
    const result = run(root, ["--review", "--resume"]);
    expect(codes(result)).toContain("STATE_DRIFT");
    expect(result.resumeEligible).toBe(false);
    expect(result.recoveryRequired).toBe(true);
    expect(result.drift).toContain("src/app.ts [worktree]");
    expect(result.unresolvedAction).toContain("src/app.ts");
  });

  test("receipt and review appends keep the state identity; an instruction change does not", () => {
    const { root } = buildScenario();
    write(root, REVIEWS, `${read(root, REVIEWS)}\n## Result review\n\n### Result round 1\n\nMATCH\n`);
    write(root, BUILD, `${read(root, BUILD)}\nA build note.\n`);
    expect(run(root, ["--review", "--resume"]).resumeEligible).toBe(true);
    writePlan(root, read(root, PLAN).replace("- Do: add the flag.", "- Do: add the flag and a logger."));
    const changed = run(root, ["--review", "--resume"]);
    expect(codes(changed)).toContain("SPEC_CHANGED");
    expect(changed.resumeEligible).toBe(false);
  });

  test("an unrelated new file in the plan directory is drift", () => {
    const { root } = buildScenario();
    write(root, `${DIR}/notes.md`, "unrecorded work\n");
    const result = run(root, ["--review", "--resume"]);
    expect(result.resumeEligible).toBe(false);
    expect(result.drift).toContain(`${DIR}/notes.md [worktree]`);
  });

  test("a baseline captured without the sibling reports is refused", () => {
    const { root } = buildScenario({ reports: [] });
    const result = run(root, ["--review", "--resume"]);
    expect(result.errors.some((e) => e.code === "BUILD_RECORD" && e.message.includes("as reports"))).toBe(true);
    expect(result.resumeEligible).toBe(false);
  });

  test("a later rejection revokes the approval the build started from", () => {
    const { root } = buildScenario();
    const text = read(root, PLAN).replace("status: reviewed", "status: planned").replace("review_round: 1", "review_round: 2");
    writePlan(root, text);
    const gate = gateRecord(root, specOf(root, text), {
      round: 2,
      verdict: "REJECT",
      obligations: [
        { id: "O1", targets: ALL_TARGETS, evidenceIds: ["C1", "P1"], observed: "traced", plannedQa: "Q1", status: "verified" },
        { id: "O2", targets: ["T2.qa"], evidenceIds: ["P1"], observed: "missing failure path", plannedQa: "Q1", status: "contradicted" },
      ],
      blockers: [{ id: "B1", obligationIds: ["O2"], location: "T2", failure: "no failure path", evidenceIds: ["P1"], fix: "add one" }],
    });
    writeGate(root, gate);
    const old = read(root, REVIEWS).split("### Round 1")[1];
    writeReviews(
      root,
      historyTable([
        [1, "OKAY", 0],
        [2, "REJECT", 1],
      ]),
      [renderRound(gate), `### Round 1${old}`],
    );
    const result = run(root, ["--review", "--resume"]);
    expect(codes(result)).toContain("APPROVAL_CHANGED");
    expect(result.resumeEligible).toBe(false);
  });

  test("a Done box without a passed receipt is forged", () => {
    const { root } = buildScenario();
    setBoxes(root, ["T2"]);
    const result = run(root, ["--review", "--resume"]);
    expect(result.errors.some((e) => e.code === "DONE_WITHOUT_RECEIPT" && e.file === PLAN)).toBe(true);
  });

  test("a passed receipt with an Open box is reconciled, not repeated", () => {
    const { root } = buildScenario();
    writePlan(root, read(root, PLAN).replace("### T1 — Add the greeting\n\n- [x] Done", "### T1 — Add the greeting\n\n- [ ] Open"));
    const result = run(root, ["--review", "--resume"]);
    expect(result.resumeEligible).toBe(true);
    expect(result.reconcileBoxes).toEqual(["T1"]);
    expect(result.nextTodo).toBe("T2");
  });

  test("starting a todo before its dependency passed fails", () => {
    const { root, record, baseline } = buildScenario({ stopAfter: "T0" });
    record.receipts = receipts(baseline, [
      { todo: "T0", event: "pass", after: "same", checks: [check("acceptance"), check("qa:happy")] },
      { todo: "T2", event: "pass", after: "same" },
    ]);
    writeBuild(root, record);
    expect(codes(run(root, ["--review", "--resume"]))).toContain("DEPENDENCY_ORDER");
  });

  test("a tampered blob and a tampered receipt are detected", () => {
    const { root, after } = buildScenario();
    const manifest = JSON.parse(readFileSync(join(root, ".git", (after as Ref).snapshot, "manifest.json"), "utf8"));
    const row = manifest.paths.find((p: { path: string }) => p.path === "src/app.ts");
    writeFileSync(join(root, ".git", (after as Ref).snapshot, "objects", row.worktree.sha256), "tampered\n");
    expect(codes(run(root, ["--review", "--resume"]))).toContain("SNAPSHOT_CORRUPT");

    const second = buildScenario();
    write(second.root, BUILD, read(second.root, BUILD).replace('"note": ""', '"note": "edited later"'));
    expect(codes(run(second.root, ["--review", "--resume"]))).toContain("RECEIPT_CHAIN");
  });

  test("a receipt key outside the schema, such as changedPaths, is refused", () => {
    const { root, record, baseline } = buildScenario({ stopAfter: "T0" });
    record.receipts = receipts(baseline, [{ todo: "T0", event: "pass", after: "same", checks: [check("acceptance"), check("qa:happy")], extra: { changedPaths: [], log: "silly-skills/plan-builds/run/logs/t0.log" } }]);
    writeBuild(root, record);
    const errors = run(root, ["--review", "--resume"]).errors.filter((e) => e.code === "RECEIPT_FIELD");
    expect(errors.length).toBe(1);
    expect(errors[0].message).toContain("changedPaths");
    expect(errors[0].file).toBe(BUILD);
  });

  test("receipt prose is capped: a long observed is a gap, a very long one an error", () => {
    for (const [size, expectError] of [
      [250, false],
      [401, true],
    ] as const) {
      const { root, record, baseline } = buildScenario({ stopAfter: "T0" });
      record.receipts = receipts(baseline, [{ todo: "T0", event: "pass", after: "same", checks: [check("acceptance", "x".repeat(size)), check("qa:happy")] }]);
      writeBuild(root, record);
      const result = run(root, ["--review", "--resume"]);
      expect(codes(result).includes("FIELD_CAP")).toBe(expectError);
      if (!expectError) {
        expect(result.resumeEligible).toBe(true);
        expect(result.gaps.some((g) => g.includes("observed is 250 characters"))).toBe(true);
      }
    }
  });

  test("a Build record from another repository fails", () => {
    const { root, record } = buildScenario();
    record.repository = { kind: "git", rootCommits: ["f".repeat(40)], branch: null };
    writeBuild(root, record);
    expect(codes(run(root, ["--review", "--resume"]))).toContain("REPOSITORY_MISMATCH");
  });

  test("a missing snapshot or a missing build file is an unreadable input", () => {
    const { root, after } = buildScenario();
    rmSync(join(root, ".git", (after as Ref).snapshot), { recursive: true });
    const result = run(root, ["--review", "--resume"]);
    expect(codes(result)).toContain("SNAPSHOT_MISSING");
    expect(result.exitCode).toBe(2);
    expect(result.resumeEligible).toBe(false);
    const second = buildScenario();
    rmSync(join(second.root, BUILD));
    const noBuild = run(second.root, ["--review", "--resume"]);
    expect(noBuild.exitCode).toBe(2);
    expect(noBuild.errors.some((e) => e.code === "BUILD_RECORD" && e.file === BUILD)).toBe(true);
  });

  test("a recovery receipt that matches the workspace resumes only that todo", () => {
    const { root, record, baseline, spec, carry } = buildScenario({ stopAfter: "T0" });
    writeFileSync(join(root, "src/app.ts"), `${APP}// partial\n`);
    const partial = saveSnapshot(root, snapshot(root, "silly-skills/plan-builds/run/T1-recovery", { carry }), spec);
    record.receipts = receipts(baseline, [
      { todo: "T0", event: "pass", after: "same", checks: [check("acceptance"), check("qa:happy")] },
      { todo: "T1", event: "recovery", after: partial, note: "T1 edits from an interrupted attempt; kept" },
    ]);
    writeBuild(root, record);
    const result = run(root, ["--review", "--resume"]);
    expect(result.errors).toEqual([]);
    expect(result.resumeEligible).toBe(true);
    expect(result.activeTodo).toBe("T1");
    expect(result.nextTodo).toBe("T1");
  });

  test("edits with no receipt after them require recovery before the next todo", () => {
    const { root } = buildScenario({ stopAfter: "T0" });
    writeFileSync(join(root, "src/app.ts"), `${APP}// partial\n`);
    const result = run(root, ["--review", "--resume"]);
    expect(result.resumeEligible).toBe(false);
    expect(result.recoveryRequired).toBe(true);
    expect(result.activeTodo).toBeNull();
    expect(result.nextTodo).toBe("T1");
    expect(result.unresolvedAction).toContain("recovery receipt");
  });

  test("a commit whose receipt was lost is drift, not a completed todo", () => {
    const { root } = buildScenario({ stopAfter: "T0" });
    writeFileSync(join(root, "src/app.ts"), `${APP}// committed\n`);
    git(root, "commit", "-q", "-am", "unrecorded");
    const result = run(root, ["--review", "--resume"]);
    expect(result.recoveryRequired).toBe(true);
    expect(result.drift.some((d) => d.startsWith("HEAD "))).toBe(true);
    expect(result.nextTodo).toBe("T1");
  });

  test("a branch created at the same HEAD after the last receipt is not drift", () => {
    const { root } = buildScenario();
    const head = git(root, "rev-parse", "HEAD").toString();
    git(root, "switch", "-q", "-c", "feat/other");
    expect(git(root, "branch", "--show-current").toString().trim()).toBe("feat/other");
    expect(git(root, "rev-parse", "HEAD").toString()).toBe(head);
    const result = run(root, ["--review", "--resume"]);
    expect(result.errors).toEqual([]);
    expect(result.resumeEligible).toBe(true);
    expect(result.drift).toEqual([]);
  });

  test("a Commit: yes todo needs its commit, and the after-state HEAD must be that commit", () => {
    const ok = buildScenario({ t1Commit: true });
    expect(ok.after).not.toBeNull();
    const result = run(ok.root, ["--review", "--resume"]);
    expect(result.errors).toEqual([]);
    expect(result.resumeEligible).toBe(true);
    const missing = buildScenario({ t1Commit: true, omitCommit: true });
    const bad = run(missing.root, ["--review", "--resume"]);
    expect(codes(bad)).toContain("COMMIT");
    expect(bad.resumeEligible).toBe(false);
  });

  test("a recorded failing prerequisite recheck blocks resume; a holding one clears it", () => {
    for (const status of ["fails", "holds"]) {
      const { root, record, baseline, after } = buildScenario();
      record.receipts = receipts(baseline, [
        { todo: "T0", event: "pass", after: "same", checks: [check("acceptance"), check("qa:happy")] },
        { todo: "T1", event: "pass", after: after as Ref },
        { todo: "T2", event: "recovery", after: "same", note: "recheck before T2", prerequisites: [{ targets: ["T2.start"], sources: [{ path: "src/app.ts", sha256: sha(readFileSync(join(root, "src/app.ts"))) }], status, observed: "register signature" }] },
      ]);
      writeBuild(root, record);
      const result = run(root, ["--review", "--resume"]);
      if (status === "fails") {
        expect(codes(result)).toContain("PREREQUISITE_FAILED");
        expect(result.resumeEligible).toBe(false);
      } else {
        expect(result.resumeEligible).toBe(true);
        expect(result.requiredRechecks).toEqual([]);
        expect(result.activeTodo).toBe("T2");
      }
    }
  });

  test("a blocked receipt is a valid checkpoint that does not permit advancement", () => {
    const { root, record, baseline } = buildScenario({ stopAfter: "T0" });
    record.receipts = receipts(baseline, [
      { todo: "T0", event: "pass", after: "same", checks: [check("acceptance"), check("qa:happy")] },
      { todo: "T1", event: "block", after: "same", note: "needs a credential" },
    ]);
    writeBuild(root, record);
    const result = run(root, ["--review", "--resume"]);
    expect(result.errors).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(result.resumeEligible).toBe(false);
    expect(result.unresolvedAction).toContain("needs a credential");
  });
});

describe("submodule", () => {
  const SUB = "lib/engine";
  const HEADER_PATH = `${SUB}/include/engine.h`;
  const NOTES_PATH = `${SUB}/NOTES.md`;
  const HEADER = "int engine_version(void);\nint engine_start(void);\n";
  const EDITED = `${HEADER}int engine_stop(void);\n`;
  /** A repository beside the project, added as the submodule lib/engine and committed. `dirty` edits its header before the plan cites it. */
  const addEngine = (root: string, dirty: boolean): void => {
    const lib = tempDir();
    git(lib, "init", "-q");
    mkdirSync(join(lib, "include"));
    writeFileSync(join(lib, "include/engine.h"), HEADER);
    writeFileSync(join(lib, "NOTES.md"), "# Engine notes\n");
    git(lib, "add", "-A");
    git(lib, "commit", "-q", "-m", "engine");
    git(root, "-c", "protocol.file.allow=always", "submodule", "add", "-q", lib, SUB);
    git(root, "commit", "-q", "-m", "add the engine");
    if (dirty) writeFileSync(join(root, HEADER_PATH), EDITED);
  };
  /**
   * buildScenario on a project with the submodule: the evidence index cites
   * its header, which T2 references, and the gate record names its notes as
   * a source.
   */
  const engineScenario = (options: { dirty?: boolean; stopAfter?: "T0" } = {}): Scenario => {
    let root = "";
    const digest = (path: string): string => sha(readFileSync(join(root, path)));
    return buildScenario({
      stopAfter: options.stopAfter,
      project: (r) => {
        root = r;
        addEngine(r, options.dirty === true);
      },
      mutateIndex: (index) => {
        (index.citations as unknown[]).push({ id: "C7", kind: "source", path: HEADER_PATH, startLine: 1, endLine: 2, sha256: digest(HEADER_PATH) });
        const coverage = (index.coverage as { paths: string[]; citationIds: string[] }[])[0];
        coverage.paths.push(HEADER_PATH);
        coverage.citationIds.push("C7");
      },
      mutateGate: (g) => g.sources.push({ path: NOTES_PATH, sha256: digest(NOTES_PATH) }),
      mutatePlan: (t) => t.replace("`src/app.ts:5-7`, `src/new.ts`.", `\`src/app.ts:5-7\`, \`src/new.ts\`, \`${HEADER_PATH}:1-2\`.`),
    });
  };
  const resume = (root: string) => run(root, ["--review", "--resume"]);
  const unique = (result: { errors: { code: string }[] }): string[] => [...new Set(codes(result))].sort();

  test("resume reads a citation inside a submodule from its checkout, and from the recorded commit once the checkout moves", () => {
    const { root } = engineScenario();
    const clean = resume(root);
    expect(clean.errors).toEqual([]);
    expect([clean.resumeEligible, clean.nextTodo]).toEqual([true, "T2"]);
    expect(clean.requiredRechecks).toEqual([{ todo: "T2", paths: ["src/app.ts"] }]);

    // A new commit in the submodule changes the cited header; the commit the snapshot recorded still holds the cited bytes.
    writeFileSync(join(root, HEADER_PATH), EDITED);
    git(join(root, SUB), "commit", "-q", "-am", "stop");
    const moved = resume(root);
    expect(unique(moved)).toEqual(["STATE_DRIFT"]);
    expect(moved.drift).toEqual([`${SUB} [worktree]`]);

    // The same edit, uncommitted on the recorded commit, reads the same way.
    git(join(root, SUB), "reset", "-q", "--soft", "HEAD~1");
    const dirty = resume(root);
    expect(unique(dirty)).toEqual(["STATE_DRIFT"]);
    expect(dirty.drift).toEqual([`${SUB} [worktree]`]);
  });

  test("a submodule with uncommitted changes at the baseline is read from its checkout until it changes again", () => {
    const { root } = engineScenario({ dirty: true });
    // The test's snapshot writer and the validator compute the same layer for the changed checkout.
    expect(resume(root).errors).toEqual([]);
    writeFileSync(join(root, HEADER_PATH), `${HEADER}int engine_pause(void);\n`);
    const changed = resume(root);
    expect(unique(changed)).toEqual(["APPROVAL_BASELINE_MISMATCH", "CITATION", "STATE_DRIFT"]);
    expect(changed.drift).toEqual([`${SUB} [worktree]`]);
    expect(changed.errors.find((e) => e.code === "CITATION")?.message).toContain(`citation C7: source ${HEADER_PATH} is missing or unreadable`);
  });

  test("a checkout the reference records with changes decides a source inside it, even when a later receipt holds the approved bytes", () => {
    // The gate record approves the notes as committed, through their own path and through a tracked link; the baseline holds the checkout with the notes changed.
    let root = "";
    const s = buildScenario({
      stopAfter: "T0",
      project: (r) => {
        root = r;
        addEngine(r, false);
        symlinkSync(NOTES_PATH, join(r, "NOTES.md"));
        git(r, "add", "--", "NOTES.md");
        git(r, "commit", "-q", "-m", "notes link");
      },
      mutateGate: (g) => {
        const digest = sha(readFileSync(join(root, NOTES_PATH)));
        g.sources.push({ path: NOTES_PATH, sha256: digest }, { path: "NOTES.md", sha256: digest });
      },
      beforeBaseline: (r) => writeFileSync(join(r, NOTES_PATH), "# Changed notes\n"),
    });
    const mismatch = (result: { errors: { code: string; message: string }[] }) =>
      result.errors
        .filter((e) => e.code === "APPROVAL_BASELINE_MISMATCH")
        .map((e) => e.message)
        .sort();
    const WANT = [`approved source NOTES.md does not match the baseline snapshot`, `approved source ${NOTES_PATH} does not match the baseline snapshot`];
    expect(mismatch(resume(s.root))).toEqual(WANT);
    // T1 restores the approved notes, and its snapshot records the clean checkout: the baseline still decides.
    git(join(s.root, SUB), "checkout", "-q", "--", "NOTES.md");
    writeFileSync(join(s.root, "src/app.ts"), APP.replace("return register(config);", "return register(`hello ${config}`);"));
    const after = saveSnapshot(s.root, snapshot(s.root, "silly-skills/plan-builds/run/T1-clean", { carry: s.carry }), s.spec);
    s.record.receipts = receipts(s.baseline, [...s.inputs, { todo: "T1", event: "pass", after }]);
    writeBuild(s.root, s.record);
    const later = resume(s.root);
    expect(later.drift).toEqual([]);
    expect(mismatch(later)).toEqual(WANT);
    expect(later.resumeEligible).toBe(false);
  });

  test("a receipt that moves a submodule asks for a recheck of a pending todo that references a file inside it", () => {
    const s = engineScenario();
    writeFileSync(join(s.root, HEADER_PATH), EDITED);
    git(join(s.root, SUB), "commit", "-q", "-am", "stop");
    const after = saveSnapshot(s.root, snapshot(s.root, "silly-skills/plan-builds/run/T1-engine", { carry: s.carry }), s.spec);
    s.record.receipts = receipts(s.baseline, [s.inputs[0], { ...s.inputs[1], after }]);
    writeBuild(s.root, s.record);
    const result = resume(s.root);
    expect(result.errors).toEqual([]);
    expect(result.requiredRechecks).toEqual([{ todo: "T2", paths: ["src/app.ts", HEADER_PATH] }]);
  });

  test("record-receipt records a pass in a project with a submodule, and a later change inside the submodule is drift", () => {
    const { root } = engineScenario({ stopAfter: "T0" });
    writeFileSync(join(root, "src/app.ts"), APP.replace("return register(config);", "return register(`hello ${config}`);"));
    const checks = ["acceptance", "qa:happy", "qa:failure"].flatMap((id) => ["--check", JSON.stringify({ id, command: "bun test", exit: 0 })]);
    const p = spawnSync("bun", [join(repo, "skills/planning/plan-builder/scripts/record-receipt.ts"), PLAN, "--root", root, "--todo", "T1", "--event", "pass", ...checks], { encoding: "utf8" });
    expect(`${p.stdout}${p.stderr}`.trim()).toBe("RECEIPT: T1 pass seq 2; resumeEligible true; next T2");
    // The baseline from the test's writer and the receipt's capture agree on the submodule, so only "src/app.ts" changed.
    const result = resume(root);
    expect(result.errors).toEqual([]);
    expect(result.requiredRechecks).toEqual([{ todo: "T2", paths: ["src/app.ts"] }]);

    writeFileSync(join(root, SUB, "include/extra.h"), "\n");
    const drift = resume(root);
    expect(unique(drift)).toEqual(["STATE_DRIFT"]);
    expect(drift.drift).toEqual([`${SUB} [worktree]`]);
  });
});

describe("plan change during a build", () => {
  /** T2's Do gains a help text: a change to an open todo. */
  const T2_HELP = (t: string): string => t.replace("- Do: add the flag.", "- Do: add the flag and its help text.");
  /** T1's References narrow to the lines it changed: the one change a built todo may take. */
  const T1_REFS = (t: string): string => t.replace("- References: `src/app.ts:1-3`.", "- References: `src/app.ts:1-2`.");
  /** T1's Do changes: a change a built todo may not take. */
  const T1_DO = (t: string): string => t.replace("- Do: change start.", "- Do: change start and register.");
  const ACTIVE_T2 = "T2 is active; close it with a block receipt before the plan changes";
  const RESULT_ROUND = "the reviews file holds a result review round; a build takes no plan change after its first result review, so later work is a build fix, or a new plan the owner agrees to";
  const resume = (root: string) => run(root, ["--review", "--resume"]);
  const found = (result: { errors: { code: string; message: string }[] }, ...wanted: string[]) => result.errors.filter((e) => wanted.includes(e.code)).map((e) => [e.code, e.message]);
  const addResultRound = (root: string): void => write(root, REVIEWS, `${read(root, REVIEWS)}\n## Result review\n\n### Result round 1\n\nMATCH\n`);

  test("amend: a reviewed change resumes at the next open todo", () => {
    const s = digestedScenario();
    reviewChange(s.root, (t) => T1_REFS(T2_HELP(t)));
    // The writer's and the reviewer's runs accept the change: the built T1 changed only its References.
    expect(run(s.root).errors).toEqual([]);
    const review = run(s.root, ["--review"]);
    expect(review.errors).toEqual([]);
    expect(review.gateEligible).toBe(true);
    // Until an amend receipt records the new approval, the build stops.
    const before = resume(s.root);
    expect(codes(before)).toEqual(expect.arrayContaining(["SPEC_CHANGED", "APPROVAL_CHANGED"]));
    expect(before.resumeEligible).toBe(false);
    recordAmend(s, s.inputs);
    const result = resume(s.root);
    expect(result.errors).toEqual([]);
    expect(result.resumeEligible).toBe(true);
    // The rechecks T1's change asked of T2 are cleared: the new review read the code as it is.
    expect([result.nextTodo, result.activeTodo, result.reconcileBoxes, result.requiredRechecks]).toEqual(["T2", null, [], []]);
    expect("amendRefusal" in result).toBe(false);
    for (const id of ["T0", "T1"]) expect(read(s.root, PLAN)).toMatch(new RegExp(`### ${id} — [^\\n]+\\n\\n- \\[x\\] Done`));
  });

  test("amend: a failed recheck closed by a block receipt no longer stops the build", () => {
    const s = digestedScenario();
    const failing = { targets: ["T2.start"], sources: [{ path: "src/app.ts", sha256: sha(readFileSync(join(s.root, "src/app.ts"))) }], status: "fails", observed: "start now greets; T2's flag premise no longer holds" };
    const recovered: ReceiptInput[] = [...s.inputs, { todo: "T2", event: "recovery", after: "same", note: "recheck before T2", prerequisites: [failing] }];
    writeBuild(s.root, { ...s.record, receipts: receipts(s.baseline, recovered) });
    const stopped = resume(s.root);
    expect(codes(stopped)).toEqual(["PREREQUISITE_FAILED"]);
    expect([stopped.resumeEligible, stopped.activeTodo, stopped.amendRefusal]).toEqual([false, "T2", ACTIVE_T2]);
    // A block receipt closes T2; the failed recheck still stops the build.
    const closed: ReceiptInput[] = [...recovered, { todo: "T2", event: "block", after: "same", note: "T2's premise no longer holds; the plan changes" }];
    writeBuild(s.root, { ...s.record, receipts: receipts(s.baseline, closed) });
    const blocked = resume(s.root);
    expect(codes(blocked)).toEqual(["PREREQUISITE_FAILED"]);
    expect([blocked.resumeEligible, blocked.activeTodo, "amendRefusal" in blocked]).toEqual([false, null, false]);
    // After an OKAY round on the changed plan, the amend receipt lets the build go on with T2.
    reviewChange(s.root, T2_HELP);
    recordAmend(s, closed);
    const result = resume(s.root);
    expect(result.errors).toEqual([]);
    expect(result.resumeEligible).toBe(true);
    expect([result.nextTodo, result.activeTodo, result.requiredRechecks, result.unresolvedAction]).toEqual(["T2", null, [], null]);
  });

  test("amend: citations are checked against the amend snapshot", () => {
    // The changed plan stamps the citations of "src/app.ts", which T1 changed, again: they drift against
    // the baseline before the amend receipt, and hold against its snapshot after it.
    const s = digestedScenario();
    reviewChange(s.root, T2_HELP);
    expect(found(resume(s.root), "CITATION_DRIFT").length).toBe(2);
    recordAmend(s, s.inputs);
    expect(resume(s.root).errors).toEqual([]);
    // Hashes left on the baseline's bytes drift against the amend snapshot, though the baseline matches them.
    const stale = digestedScenario();
    reviewChange(stale.root, T2_HELP, { restamp: false });
    recordAmend(stale, stale.inputs);
    const result = resume(stale.root);
    expect(found(result, "CITATION_DRIFT", "APPROVAL_BASELINE_MISMATCH")).toEqual(["C1", "C6"].map((id) => ["CITATION_DRIFT", `against the amend snapshot of receipt 3: citation ${id}: src/app.ts changed since it was cited (sha256 differs)`]));
    expect(result.resumeEligible).toBe(false);
  });

  test("amend: the resume JSON says why a plan change is refused", () => {
    const noDigest = "receipt 1, the pass receipt of T0, has no todoDigest; a build begun before plan-builder 2.3.0 finishes on its approved plan";
    const recover = (s: Scenario, n: number): void => {
      writeFileSync(join(s.root, "src/cli.ts"), `${CLI}// partial ${n}\n`);
      const partial = saveSnapshot(s.root, snapshot(s.root, `silly-skills/plan-builds/run/T2-recovery-${n}`, { carry: s.carry }), s.spec);
      writeBuild(s.root, { ...s.record, receipts: receipts(s.baseline, [...s.inputs, { todo: "T2", event: "recovery", after: partial, note: "T2 edits from an interrupted attempt; kept" }]) });
    };
    // Digests on every pass receipt, no active todo, and no result review: no key in any mode.
    const s = digestedScenario();
    for (const flags of [[], ["--review"], ["--review", "--resume"]]) expect("amendRefusal" in run(s.root, flags)).toBe(false);
    // An active todo is the reason only while the other two do not hold, and the key does not stop that todo.
    recover(s, 1);
    const active = resume(s.root);
    expect([active.amendRefusal, active.resumeEligible, active.activeTodo]).toEqual([ACTIVE_T2, true, "T2"]);
    addResultRound(s.root);
    expect(resume(s.root).amendRefusal).toBe(RESULT_ROUND);
    // A pass receipt without a digest comes before an active todo, and a result review before both.
    const old = buildScenario();
    recover(old, 2);
    expect(resume(old.root).amendRefusal).toBe(noDigest);
    addResultRound(old.root);
    const cli = spawnSync("bun", [rootCli, PLAN, "--review", "--resume", "--json", "--root", old.root], { encoding: "utf8" });
    expect(JSON.parse(cli.stdout).amendRefusal).toBe(RESULT_ROUND);
    // The receipt command asks the same exported check.
    expect(amendRefusal([{ todo: "T3", event: "recovery" }], null)).toBe("T3 is active; close it with a block receipt before the plan changes");
    expect(
      amendRefusal(
        [
          { todo: "T3", event: "recovery" },
          { todo: "T3", event: "block" },
        ],
        "# Reviews: x\n\n## Review\n",
      ),
    ).toBeNull();
  });

  test("amend refused: a passed todo with a changed Do, in plan, review, and resume modes", () => {
    const s = digestedScenario();
    reviewChange(s.root, T1_DO);
    const line = parsePlan(read(s.root, PLAN)).todos.find((t) => t.id === "T1")?.line;
    const want = [[PLAN, line, "T1 changed after its pass receipt (receipt 2); a built todo keeps its title and every field but References, and undoing built work is a new todo"]];
    const changed = (result: ReturnType<typeof run>) => result.errors.map((e) => [e.file, e.line, e.message]);
    const plan = run(s.root);
    expect(codes(plan)).toEqual(["PASSED_TODO_CHANGED"]);
    expect(changed(plan)).toEqual(want);
    const review = run(s.root, ["--review"]);
    expect(codes(review)).toEqual(["PASSED_TODO_CHANGED"]);
    expect(changed(review)).toEqual(want);
    expect(review.gateEligible).toBe(false);
    recordAmend(s, s.inputs);
    const result = resume(s.root);
    expect(codes(result)).toEqual(["PASSED_TODO_CHANGED"]);
    expect(changed(result)).toEqual(want);
    expect(result.resumeEligible).toBe(false);
  });

  test("amend refused: a code change inside the amend receipt", () => {
    const outside = (paths: string) => [["AMENDMENT", `receipt 3: a plan change may change only the plan directory and HEAD, but ${paths} changed`]];
    // An edit outside the plan directory that no receipt recorded.
    const edited = digestedScenario();
    reviewChange(edited.root, T2_HELP);
    writeFileSync(join(edited.root, "src/cli.ts"), `${CLI}// --greet\n`);
    recordAmend(edited, edited.inputs);
    expect(found(resume(edited.root), "AMENDMENT", "COMMIT")).toEqual(outside("src/cli.ts [worktree]"));
    // A file whose name starts like the line that names a HEAD move is still a path.
    const named = digestedScenario();
    reviewChange(named.root, T2_HELP);
    write(named.root, "HEAD notes", "unrecorded work\n");
    recordAmend(named, named.inputs);
    expect(found(resume(named.root), "AMENDMENT", "COMMIT")).toEqual(outside("HEAD notes [worktree]"));
    // A commit that holds code as well as the plan, named as the receipt's commit.
    const committed = digestedScenario();
    reviewChange(committed.root, T2_HELP);
    writeFileSync(join(committed.root, "src/cli.ts"), `${CLI}// --greet\n`);
    git(committed.root, "add", "--", DIR, "src/cli.ts");
    git(committed.root, "commit", "-q", "-m", "docs(plans): amend fixture plan");
    recordAmend(committed, committed.inputs);
    expect(found(resume(committed.root), "AMENDMENT", "COMMIT")).toEqual(outside("src/cli.ts [head], src/cli.ts [index], src/cli.ts [worktree]"));
    // A plan-only commit moves HEAD, and the receipt must name it.
    const planOnly = digestedScenario();
    reviewChange(planOnly.root, T2_HELP);
    git(planOnly.root, "add", "--", DIR);
    git(planOnly.root, "commit", "-q", "-m", "docs(plans): amend fixture plan");
    const parent = git(planOnly.root, "rev-parse", "HEAD~1").toString().trim();
    recordAmend(planOnly, planOnly.inputs, { commit: { sha: parent } });
    expect(found(resume(planOnly.root), "AMENDMENT", "COMMIT")).toEqual([["COMMIT", `receipt 3: after-state HEAD is not the recorded commit ${parent.slice(0, 12)}`]]);
    recordAmend(planOnly, planOnly.inputs, { commit: { none: "nothing to commit" } });
    expect(found(resume(planOnly.root), "AMENDMENT", "COMMIT")).toEqual([["COMMIT", "receipt 3: an amend receipt names its plan-only commit unless git ignores the plan directory or there is no git"]]);
    recordAmend(planOnly, planOnly.inputs);
    expect(resume(planOnly.root).errors).toEqual([]);
  });

  test("amend refused: a pass receipt without a digest before it", () => {
    const s = buildScenario();
    reviewChange(s.root, T2_HELP);
    recordAmend(s, s.inputs);
    const want = ["T0", "T1"].map((id, i) => ["AMENDMENT", `receipt ${i + 1}: the pass receipt of ${id} has no todoDigest, so no amend receipt may follow it; a build begun before plan-builder 2.3.0 finishes on its approved plan`]);
    const result = resume(s.root);
    expect(found(result, "AMENDMENT")).toEqual(want);
    expect(codes(result)).toEqual(["AMENDMENT", "AMENDMENT"]);
    expect(result.resumeEligible).toBe(false);
    // The writer's run reports it from the build file alone.
    expect(found(run(s.root), "AMENDMENT")).toEqual(want);
  });

  test("amend refused: a round not above the approval in force", () => {
    // The approval the build started from, recorded once more.
    const same = digestedScenario({ stopAfter: "T0" });
    recordAmend(same, same.inputs, { note: "no change" });
    expect(found(resume(same.root), ...codes(resume(same.root)))).toEqual([["AMENDMENT", "receipt 2: the approval's round 1 is not above round 1 of the approval in force"]]);
    // A second amend receipt for the round the first one recorded.
    const twice = digestedScenario();
    reviewChange(twice.root, T2_HELP);
    const once = recordAmend(twice, twice.inputs);
    expect(resume(twice.root).errors).toEqual([]);
    recordAmend(twice, once, { note: "the same change again" });
    const result = resume(twice.root);
    expect(found(result, ...codes(result))).toEqual([["AMENDMENT", "receipt 4: the approval's round 2 is not above round 2 of the approval in force"]]);
    expect(result.resumeEligible).toBe(false);
  });

  test("amend refused: a todo that is still active", () => {
    const s = digestedScenario();
    const active: ReceiptInput[] = [...s.inputs, { todo: "T2", event: "recovery", after: "same", note: "recheck before T2" }];
    writeBuild(s.root, { ...s.record, receipts: receipts(s.baseline, active) });
    expect(resume(s.root).amendRefusal).toBe(ACTIVE_T2);
    reviewChange(s.root, T2_HELP);
    recordAmend(s, active);
    const result = resume(s.root);
    expect(found(result, ...codes(result))).toEqual([["RECEIPT_ORDER", "receipt 4 records a plan change while T2 is still active"]]);
    expect([result.resumeEligible, result.activeTodo]).toEqual([false, "T2"]);
  });

  test("receipt keys: approval belongs to an amend receipt and todoDigest to a pass receipt", () => {
    const s = digestedScenario();
    const misplaced: ReceiptInput = { todo: "T2", event: "block", after: "same", note: "needs a credential", extra: { approval: { specDigest: s.spec }, todoDigest: "0".repeat(64) } };
    writeBuild(s.root, { ...s.record, receipts: receipts(s.baseline, [...s.inputs, misplaced]) });
    expect(found(resume(s.root), "RECEIPT_FIELD")).toEqual([
      ["RECEIPT_FIELD", "receipt 3 has the key 'approval', which only an amend receipt holds"],
      ["RECEIPT_FIELD", "receipt 3 has the key 'todoDigest', which only a pass receipt holds"],
    ]);
    // A pass receipt with its digest, and one written before 2.3.0 without it, both resume.
    expect(resume(digestedScenario().root).errors).toEqual([]);
    expect(resume(buildScenario().root).errors).toEqual([]);
  });

  test("todoDigest covers the id, the title, and every field but References", () => {
    const text = planText(makeProject());
    const t1 = (t: string) => parsePlan(t).todos.find((x) => x.id === "T1") as Todo;
    const digest = todoDigest(t1(text));
    expect(digest).toBe(fixtureTodoDigest(text, "T1"));
    expect(todoDigest(t1(T1_REFS(text)))).toBe(digest);
    expect(todoDigest(t1(text.replace("### T1 — Add the greeting\n\n- [ ] Open", "### T1 — Add the greeting\n\n- [x] Done")))).toBe(digest);
    expect(todoDigest(t1(T1_DO(text)))).not.toBe(digest);
    expect(todoDigest(t1(text.replace("### T1 — Add the greeting", "### T1 — Add a greeting")))).not.toBe(digest);
  });

  test("plan and review modes check built todos from the build file alone", () => {
    const restamp = (root: string): void => write(root, EVIDENCE, evidenceText([evidenceIndex(root)]));
    // A Done box without a pass receipt, and a pass receipt with a digest for a todo the plan does not have.
    const s = digestedScenario();
    restamp(s.root);
    setBoxes(s.root, ["T2"]);
    const extra: ReceiptInput = { todo: "T5", event: "pass", after: "same", extra: { todoDigest: "0".repeat(64) } };
    writeBuild(s.root, { ...s.record, receipts: receipts(s.baseline, [...s.inputs, extra]) });
    for (const flags of [[], ["--review"]]) {
      expect(found(run(s.root, flags), "PASSED_TODO_CHANGED", "DONE_WITHOUT_RECEIPT", "MISSING_CHECK")).toEqual([
        ["PASSED_TODO_CHANGED", "T5 has a pass receipt (receipt 3) but is no longer in the plan; a built todo stays, and undoing built work is a new todo"],
        ["DONE_WITHOUT_RECEIPT", "T2 is marked Done without a passed receipt"],
      ]);
    }
    // Slices that make T1 the last todo of S1 ask its pass receipt for a check it does not hold.
    const sliced = digestedScenario();
    restamp(sliced.root);
    const slices = "- Slice S1 — greeting. Independent test: `bun test` greets a configured name.\n- Wave 1: T1\n- Slice S2 — flag. Independent test: the CLI accepts the flag.\n- Wave 2: T2 — needs T1\n";
    writePlan(sliced.root, read(sliced.root, PLAN).replace("- Wave 1: T1\n- Wave 2: T2 — needs T1\n", slices));
    expect(found(run(sliced.root), ...codes(run(sliced.root)))).toEqual([["MISSING_CHECK", "receipt 2: T1 has no passing 'slice:S1' check, which the plan now asks of it; a plan change must not ask a built todo for a new check"]]);
    // A build file that cannot be parsed is reported in resume mode only.
    write(sliced.root, BUILD, "# Build: Fixture plan\n\n```json\n{ not json\n```\n");
    expect(run(sliced.root).errors).toEqual([]);
    expect(codes(resume(sliced.root))).toContain("BUILD_RECORD");
  });
});

describe("snapshots that take in cited ignored sources", () => {
  const VENDOR = "vendor/lib.d.ts";
  const VENDOR_TEXT = "export declare const lib: string;\n";
  const LINK = "node_modules/pkg";
  const REAL = "node_modules/.pnpm/pkg/index.d.ts";
  const T2_HELP = (t: string): string => t.replace("- Do: add the flag.", "- Do: add the flag and its help text.");
  const resume = (root: string) => run(root, ["--review", "--resume"]);
  const found = (result: { errors: { code: string; message: string }[] }, ...wanted: string[]) => result.errors.filter((e) => wanted.includes(e.code)).map((e) => [e.code, e.message]);
  /** Ignore rules that live outside the working tree, so writing them is no change. */
  const ignore = (root: string, ...patterns: string[]): void => writeFileSync(join(root, ".git/info/exclude"), patterns.map((p) => `${p}\n`).join(""));
  const put = (root: string, rel: string, text: string): void => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  };
  /** A source citation of line 1 of `path`, added to the evidence index. */
  const cite =
    (root: string, path: string, id = "C7") =>
    (index: Record<string, unknown>) => {
      (index.citations as unknown[]).push({ id, kind: "source", path, startLine: 1, endLine: 1, sha256: sha(readFileSync(join(root, path))) });
    };
  const liveLinkAt =
    (root: string) =>
    (p: string): string | null => {
      const abs = join(root, p);
      return lstatSync(abs, { throwIfNoEntry: false })?.isSymbolicLink() ? readlinkSync(abs, "utf8") : null;
    };
  const manifestOf = (root: string, ref: Ref) => JSON.parse(readFileSync(join(root, ".git", ref.snapshot, "manifest.json"), "utf8"));

  test("late include: an amend takes in a cited ignored file", () => {
    const s = digestedScenario({ project: (root) => ignore(root, "/vendor/") });
    put(s.root, VENDOR, VENDOR_TEXT);
    // The new round cites the ignored file, and T2 now references it.
    const t2Vendor = (t: string): string => T2_HELP(t).replace("`src/new.ts`.", `\`src/new.ts\`, \`${VENDOR}:1\`.`);
    reviewChange(s.root, t2Vendor, { mutateIndex: cite(s.root, VENDOR) });
    const inputs = recordAmend(s, s.inputs, { include: [VENDOR] });
    const manifest = manifestOf(s.root, inputs[inputs.length - 1].after as Ref);
    expect(manifest.includes).toEqual([VENDOR]);
    expect(manifest.paths.find((p: { path: string }) => p.path === VENDOR)?.worktree.state).toBe("file");
    const result = resume(s.root);
    expect(result.errors).toEqual([]);
    expect([result.resumeEligible, result.nextTodo, result.requiredRechecks]).toEqual([true, "T2", []]);
  });

  test("late include: a new row that no new include covers", () => {
    // The baseline already includes vendor/, so a new file there is a change; the newly included cache file is not.
    const s = digestedScenario({
      project: (root) => {
        ignore(root, "/vendor/", "/cache/");
        put(root, VENDOR, VENDOR_TEXT);
      },
      include: ["vendor"],
    });
    put(s.root, "vendor/stray.d.ts", "stray\n");
    put(s.root, "cache/lib.d.ts", "cached\n");
    reviewChange(s.root, T2_HELP, { mutateIndex: cite(s.root, "cache/lib.d.ts") });
    recordAmend(s, s.inputs, { include: ["vendor", "cache/lib.d.ts"] });
    const result = resume(s.root);
    expect(found(result, ...codes(result))).toEqual([["AMENDMENT", "receipt 3: a plan change may change only the plan directory and HEAD, but vendor/stray.d.ts [worktree] changed"]]);
    expect(result.resumeEligible).toBe(false);
  });

  test("late include: a later edit of the file asks for a recheck", () => {
    const s = buildScenario({
      stopAfter: "T0",
      project: (root) => {
        ignore(root, "/node_modules/");
        put(root, REAL, VENDOR_TEXT);
        symlinkSync(".pnpm/pkg", join(root, LINK));
      },
      mutatePlan: (t) => t.replace("- References: `src/app.ts:1-3`.", `- References: \`src/app.ts:1-3\`, \`${REAL}\`.`),
    });
    // A receipt takes in the link and the file at its real path: no recheck.
    const taken = saveSnapshot(s.root, snapshot(s.root, "silly-skills/plan-builds/run/T1-take", { carry: s.carry, include: [LINK, REAL] }), s.spec);
    expect(
      manifestOf(s.root, taken)
        .paths.filter((p: { path: string }) => p.path === LINK || p.path === REAL)
        .map((p: { worktree: { state: string } }) => p.worktree.state),
    ).toEqual(["file", "symlink"]);
    const first: ReceiptInput[] = [...s.inputs, { todo: "T1", event: "recovery", after: taken, note: "took in the linked source" }];
    writeBuild(s.root, { ...s.record, receipts: receipts(s.baseline, first) });
    const result = resume(s.root);
    expect(result.errors).toEqual([]);
    expect([result.activeTodo, result.requiredRechecks]).toEqual(["T1", []]);
    // A later receipt that changes the file asks T1, which references its real path, for a recheck.
    writeFileSync(join(s.root, REAL), "export declare const lib: number;\n");
    const changed = saveSnapshot(s.root, snapshot(s.root, "silly-skills/plan-builds/run/T1-edit", { carry: [...s.carry, LINK, REAL], include: [LINK, REAL] }), s.spec);
    writeBuild(s.root, { ...s.record, receipts: receipts(s.baseline, [...first, { todo: "T1", event: "recovery", after: changed, note: "the package changed" }]) });
    const later = resume(s.root);
    expect(later.errors).toEqual([]);
    expect(later.requiredRechecks).toEqual([{ todo: "T1", paths: [REAL] }]);
  });

  test("late include: only a file or link row under an include the previous manifest lacks", () => {
    const row = (path: string, state: string) => ({ path, head: { state: "absent" }, index: { state: "absent" }, worktree: { state } });
    const manifest = (includes: string[], rows: ReturnType<typeof row>[]) => ({ includes, paths: rows }) as unknown as Parameters<typeof lateIncluded>[0];
    const before = manifest(["vendor"], [row("vendor/a.ts", "file")]);
    const after = manifest(["vendor", "cache/", "pkg"], [row("vendor/a.ts", "file"), row("vendor/b.ts", "file"), row("cache/c.ts", "file"), row("cachex/d.ts", "file"), row("pkg", "symlink"), row("cache/gone.ts", "absent"), row("src/e.ts", "file")]);
    expect([...lateIncluded(before, after)].sort()).toEqual(["cache/c.ts", "pkg"]);
    expect(lateIncluded(after, after).size).toBe(0);
  });

  test("cited sources: ignored files, linked files, and the links on their way", () => {
    const root = makeProject();
    ignore(root, "/vendor/", "/node_modules/");
    for (const rel of [VENDOR, "vendor/real.d.ts", "vendor/gate.txt", REAL]) put(root, rel, VENDOR_TEXT);
    symlinkSync(".pnpm/pkg", join(root, LINK));
    symlinkSync("real.d.ts", join(root, "vendor/alias.d.ts"));
    symlinkSync("/etc", join(root, "vendor/out"));
    put(root, "notes.txt", "untracked, not ignored\n");
    const source = (path: string) => ({ kind: "source", path, startLine: 1, endLine: 1 });
    write(root, EVIDENCE, evidenceText([{ schemaVersion: 2, citations: [source("src/app.ts"), source(VENDOR), source(`${LINK}/index.d.ts`), source("vendor/alias.d.ts"), source("notes.txt"), source("vendor/out/hostname"), source("../outside.ts"), { kind: "planned", path: "vendor/planned.d.ts" }] }]));
    writeGate(root, { sources: [{ path: "vendor/gate.txt" }, { path: "README.md" }] });
    expect(citedSources(root, PLAN)).toEqual([REAL, LINK, "vendor/alias.d.ts", "vendor/gate.txt", VENDOR, "vendor/real.d.ts"]);
  });

  test("cited sources: empty outside git and for a missing or malformed file", () => {
    const root = makeProject();
    ignore(root, "/vendor/");
    put(root, VENDOR, VENDOR_TEXT);
    put(root, "vendor/gate.txt", VENDOR_TEXT);
    expect(citedSources(root, PLAN)).toEqual([]);
    write(root, EVIDENCE, "# Evidence index\n\n```json\n{ not json\n```\n");
    write(root, GATE, "{ not json");
    expect(citedSources(root, PLAN)).toEqual([]);
    // Each file stands alone: a malformed gate record leaves the evidence index's sources.
    write(root, EVIDENCE, evidenceText([{ citations: [{ kind: "source", path: VENDOR }] }]));
    expect(citedSources(root, PLAN)).toEqual([VENDOR]);
    writeGate(root, { sources: [{ path: "vendor/gate.txt" }] });
    expect(citedSources(root, PLAN)).toEqual(["vendor/gate.txt", VENDOR]);
    // Outside git nothing is ignored.
    const plain = tempDir();
    cpSync(join(root, "docs"), join(plain, "docs"), { recursive: true });
    cpSync(join(root, "vendor"), join(plain, "vendor"), { recursive: true });
    expect(citedSources(plain, PLAN)).toEqual([]);
  });

  test("resolve links: relative, absolute, and chained targets resolve; a loop and an escape give null", () => {
    const root = "/project";
    const links = (map: Record<string, string>) => (p: string) => map[p] ?? null;
    expect(resolveLinks("src/x.ts", links({}), root)).toEqual({ real: "src/x.ts", links: [] });
    expect(resolveLinks("a/x", links({ a: "b" }), root)).toEqual({ real: "b/x", links: ["a"] });
    expect(resolveLinks("d/a/x", links({ "d/a": "../b" }), root)).toEqual({ real: "b/x", links: ["d/a"] });
    expect(resolveLinks("a/x", links({ a: "/project/c" }), root)).toEqual({ real: "c/x", links: ["a"] });
    expect(resolveLinks("a/x", links({ a: "b", b: "c/d" }), root)).toEqual({ real: "c/d/x", links: ["a", "b"] });
    expect(resolveLinks("a/x", links({ a: "b", b: "a" }), root)).toBeNull();
    expect(resolveLinks("a/x", links({ a: "../out" }), root)).toBeNull();
    expect(resolveLinks("a/x", links({ a: "/projectx/c" }), root)).toBeNull();
    expect(resolveLinks("a/x", links({ a: "/etc" }), root)).toBeNull();
    const chain = (n: number) => links(Object.fromEntries(Array.from({ length: n }, (_, i) => [`l${i}`, `l${i + 1}`])));
    expect(resolveLinks("l0", chain(40), root)?.real).toBe("l40");
    expect(resolveLinks("l0", chain(41), root)).toBeNull();
  });

  test("resolve links: with live links, the real path is the file system's", () => {
    const root = tempDir();
    put(root, "store/pkg/lib/index.d.ts", VENDOR_TEXT);
    mkdirSync(join(root, "node_modules"));
    symlinkSync("../store/pkg", join(root, LINK));
    symlinkSync(join(root, LINK), join(root, "abs"));
    symlinkSync("abs/lib/index.d.ts", join(root, "types.d.ts"));
    for (const path of [`${LINK}/lib/index.d.ts`, "abs/lib/index.d.ts", "types.d.ts", "store/pkg/lib/index.d.ts"]) {
      const walked = resolveLinks(path, liveLinkAt(root), root);
      expect(walked?.real).toBe(relative(realpathSync(root), realpathSync(join(root, path))));
    }
    expect(resolveLinks("types.d.ts", liveLinkAt(root), root)?.links).toEqual(["types.d.ts", "abs", LINK]);
  });

  const TYPES = "export type Name = string;\n";
  /** Tracked links: "types.ts", a gate record source, and "cli.ts" and lib, cited through. */
  const linkedScenario = (options: { stopAfter?: "T0"; beforeBaseline?: (root: string) => void } = {}): Scenario => {
    let root = "";
    return buildScenario({
      stopAfter: options.stopAfter,
      project: (r) => {
        root = r;
        put(r, "src/types.ts", TYPES);
        symlinkSync("src/types.ts", join(r, "types.ts"));
        symlinkSync("src/cli.ts", join(r, "cli.ts"));
        symlinkSync("src", join(r, "lib"));
        git(r, "add", "-A");
        git(r, "commit", "-q", "-m", "links");
      },
      mutateIndex: (index) => {
        cite(root, "cli.ts")(index);
        cite(root, "lib/types.ts", "C8")(index);
      },
      mutateGate: (g) => g.sources.push({ path: "types.ts", sha256: sha(TYPES) }),
      beforeBaseline: options.beforeBaseline,
    });
  };

  test("linked source: a cited path through a recorded link", () => {
    const { root } = linkedScenario();
    const result = resume(root);
    expect(result.errors).toEqual([]);
    expect([result.resumeEligible, result.nextTodo]).toEqual([true, "T2"]);
  });

  test("linked source: a link retargeted after the baseline", () => {
    const { root } = linkedScenario({ stopAfter: "T0" });
    rmSync(join(root, "types.ts"));
    symlinkSync("src/cli.ts", join(root, "types.ts"));
    const result = resume(root);
    expect([...new Set(codes(result))]).toEqual(["STATE_DRIFT"]);
    expect(result.drift).toEqual(["types.ts [worktree]"]);
  });

  test("linked source: a target with other bytes", () => {
    const { root } = linkedScenario({ stopAfter: "T0", beforeBaseline: (r) => writeFileSync(join(r, "src/types.ts"), "export type Name = number;\n") });
    const result = resume(root);
    expect(found(result, "APPROVAL_BASELINE_MISMATCH")).toEqual([["APPROVAL_BASELINE_MISMATCH", "approved source types.ts does not match the baseline snapshot"]]);
    expect(result.resumeEligible).toBe(false);
  });

  const CAPTURE = join(repo, "skills/planning/plan-builder/scripts/capture-build-state.ts");
  const RECORD = join(repo, "skills/planning/plan-builder/scripts/record-receipt.ts");
  const T0_LINE = "RECEIPT: T0 pass seq 1; resumeEligible true; next T1";
  const AMEND_LINE = "RECEIPT: plan amend seq 2; resumeEligible true; next T1";
  /** Runs the receipt command and returns what it printed. */
  const receipt = (root: string, ...args: string[]): string => {
    const p = spawnSync("bun", [RECORD, PLAN, "--root", root, ...args], { encoding: "utf8" });
    return `${p.stdout}${p.stderr}`.trim();
  };
  /** The baseline from the real capture, with `flags` and no include of its own, and T0's pass from the receipt command. */
  const realBuild = (root: string, flags: string[] = []): { line: string; baseline: Ref } => {
    const spec = specOf(root, read(root, PLAN));
    const head = git(root, "rev-parse", "HEAD").toString().trim();
    const p = spawnSync("bun", [CAPTURE, PLAN, "--root", root, "--output", "silly-skills/plan-builds/run/baseline", "--run-id", "fixture-run", "--base-revision", head, "--approved-spec", spec, ...flags], { encoding: "utf8" });
    expect(p.status).toBe(0);
    const out = JSON.parse(p.stdout);
    const baseline = { snapshot: out.snapshot, manifestSha256: out.manifestSha256, stateDigest: out.stateDigest };
    const approval = { specDigest: spec, round: 1, verdict: "OKAY", gateRecordDigest: sha(canon(JSON.parse(read(root, GATE)))) };
    const skill = { name: "plan-builder", version: "1.0.0", sha256: "0".repeat(64) };
    writeBuild(root, { schemaVersion: 2, runId: "fixture-run", runDir: "silly-skills/plan-builds/run", repository: manifestOf(root, baseline).repository, baseRevision: head, approval, baseline, skill, receipts: [] });
    const checks = ["acceptance", "qa:happy"].flatMap((id) => ["--check", JSON.stringify({ id, command: "bun test", exit: 0 })]);
    return { line: receipt(root, "--todo", "T0", "--event", "pass", ...checks), baseline };
  };
  /** Round 2 on T2's changed Do, with `mutateIndex` applied, committed, and recorded by an amend receipt; returns its line and snapshot. */
  const amendCiting = (root: string, mutateIndex: (index: Record<string, unknown>) => void): { line: string; after: Ref } => {
    reviewChange(root, T2_HELP, { mutateIndex });
    git(root, "add", "--", DIR);
    git(root, "commit", "-q", "-m", "docs(plans): amend fixture plan");
    const line = receipt(root, "--event", "amend", "--note", "T2 also prints its help text", "--commit", "HEAD");
    const amend = [...read(root, BUILD).matchAll(/```json\n([\s\S]*?)\n```/g)].flatMap((m) => JSON.parse(m[1]).receipts ?? []).pop();
    return { line, after: amend.after };
  };

  test("cited ignored source: a baseline without an include flag", () => {
    const root = makeProject();
    ignore(root, "/vendor/");
    put(root, VENDOR, VENDOR_TEXT);
    reviewedPlan(root, { mutateIndex: cite(root, VENDOR) });
    const { line, baseline } = realBuild(root);
    expect(line).toBe(T0_LINE);
    const manifest = manifestOf(root, baseline);
    expect(manifest.includes).toEqual([VENDOR]);
    expect(manifest.paths.find((p: { path: string }) => p.path === VENDOR)?.worktree).toMatchObject({ state: "file", sha256: sha(VENDOR_TEXT) });
    const result = resume(root);
    expect(result.errors).toEqual([]);
    expect([result.resumeEligible, result.nextTodo]).toEqual([true, "T1"]);
  });

  test("cited ignored source: an amend takes in a newly cited file", () => {
    const root = makeProject();
    ignore(root, "/vendor/");
    reviewedPlan(root);
    const { line, baseline } = realBuild(root);
    expect(line).toBe(T0_LINE);
    expect(manifestOf(root, baseline).includes).toEqual([]);
    put(root, VENDOR, VENDOR_TEXT);
    const amend = amendCiting(root, cite(root, VENDOR));
    expect(amend.line).toBe(AMEND_LINE);
    expect(manifestOf(root, amend.after).includes).toEqual([VENDOR]);
    expect(resume(root).errors).toEqual([]);
  });

  test("cited ignored source: a linked source", () => {
    const ALIAS = "vendor/alias.d.ts";
    const TARGET = "vendor/real.d.ts";
    /** An ignored link to a file, and a file under an ignored linked directory. */
    const linked = (root: string): void => {
      ignore(root, "/vendor/", "/node_modules/");
      put(root, REAL, VENDOR_TEXT);
      symlinkSync(".pnpm/pkg", join(root, LINK));
      put(root, TARGET, VENDOR_TEXT);
      symlinkSync("real.d.ts", join(root, ALIAS));
    };
    const citeLinked = (root: string) => (index: Record<string, unknown>) => {
      cite(root, `${LINK}/index.d.ts`)(index);
      cite(root, ALIAS, "C8")(index);
    };
    const WANT = { [REAL]: "file", [LINK]: "symlink", [ALIAS]: "symlink", [TARGET]: "file" };
    const rows = (root: string, ref: Ref) =>
      Object.fromEntries(
        manifestOf(root, ref)
          .paths.filter((p: { path: string }) => p.path in WANT)
          .map((p: { path: string; worktree: { state: string } }) => [p.path, p.worktree.state]),
      );

    const atBaseline = makeProject();
    linked(atBaseline);
    reviewedPlan(atBaseline, { mutateIndex: citeLinked(atBaseline) });
    const built = realBuild(atBaseline);
    expect(built.line).toBe(T0_LINE);
    expect(rows(atBaseline, built.baseline)).toEqual(WANT);
    expect(manifestOf(atBaseline, built.baseline).includes).toEqual([REAL, LINK, ALIAS, TARGET]);
    // No row holds a file's bytes under a link's path.
    expect(manifestOf(atBaseline, built.baseline).paths.some((p: { path: string }) => p.path.startsWith(`${LINK}/`))).toBe(false);

    const atAmend = makeProject();
    reviewedPlan(atAmend);
    expect(realBuild(atAmend).line).toBe(T0_LINE);
    linked(atAmend);
    const amend = amendCiting(atAmend, citeLinked(atAmend));
    expect(amend.line).toBe(AMEND_LINE);
    expect(rows(atAmend, amend.after)).toEqual(WANT);

    // The link already lies under an explicit include of its directory.
    const underInclude = makeProject();
    linked(underInclude);
    reviewedPlan(underInclude, { mutateIndex: citeLinked(underInclude) });
    const included = realBuild(underInclude, ["--include", "node_modules"]);
    expect(included.line).toBe(T0_LINE);
    expect(rows(underInclude, included.baseline)).toEqual(WANT);
  });

  const GATE_SOURCE = "vendor/gate.txt";
  const unrecorded = (path: string): string => `${path} [unrecorded: bytes match the approval]`;
  /** The after snapshot of the last receipt in the build file. */
  const lastAfter = (root: string): Ref => [...read(root, BUILD).matchAll(/```json\n([\s\S]*?)\n```/g)].flatMap((m) => JSON.parse(m[1]).receipts ?? []).pop().after;
  /** Adds each path to the gate record's sources, with the digest of its current bytes. */
  const gateSources = (root: string, ...paths: string[]): void => {
    const gate = JSON.parse(read(root, GATE));
    for (const path of paths) gate.sources.push({ path, sha256: sha(readFileSync(join(root, path))) });
    writeGate(root, gate);
  };
  /**
   * A build stopped after an amend that the older skills recorded: round 2
   * cites each `index` path in the evidence index and names each `gate` path
   * as a gate record source, and the test's snapshot writer, which takes in
   * no cited ignored source, records the amend. Every snapshot takes in each
   * `include` path, as `--include` gives it; `amendInclude`, when given,
   * replaces it for the amend, which still carries the baseline's paths.
   */
  const stoppedBuild = (options: { project: (root: string) => void; gate?: string[]; index?: string[]; include?: string[]; amendInclude?: string[] }): Scenario => {
    const s = digestedScenario({
      project: (root) => {
        ignore(root, "/vendor/", "/node_modules/");
        options.project(root);
      },
      include: options.include,
    });
    reviewChange(s.root, T2_HELP, {
      mutateIndex: (index) => {
        for (const [n, path] of (options.index ?? []).entries()) cite(s.root, path, `C${7 + n}`)(index);
      },
    });
    gateSources(s.root, ...(options.gate ?? []));
    recordAmend(s, s.inputs, { include: options.amendInclude ?? options.include });
    return s;
  };

  test("unrecorded source: a stopped build resumes through a recovery receipt", () => {
    const s = stoppedBuild({
      project: (root) => {
        put(root, VENDOR, VENDOR_TEXT);
        put(root, GATE_SOURCE, "gate\n");
      },
      gate: [GATE_SOURCE],
      index: [VENDOR],
    });
    const stopped = resume(s.root);
    expect(stopped.drift).toEqual([unrecorded(GATE_SOURCE), unrecorded(VENDOR)]);
    expect([stopped.recoveryRequired, [...new Set(codes(stopped))]]).toEqual([true, ["STATE_DRIFT"]]);
    expect(stopped.unresolvedAction).toContain("record a recovery receipt");
    expect(receipt(s.root, "--todo", "T2", "--event", "recovery", "--note", "took in the unrecorded sources")).toBe("RECEIPT: T2 recovery seq 4; resumeEligible true; next T2");
    const resumed = resume(s.root);
    expect(resumed.errors).toEqual([]);
    expect([resumed.resumeEligible, resumed.activeTodo]).toEqual([true, "T2"]);
  });

  test("unrecorded source: a baseline that lacks a cited ignored file", () => {
    let root = "";
    const s = buildScenario({
      stopAfter: "T0",
      project: (r) => {
        root = r;
        ignore(r, "/vendor/");
        put(r, VENDOR, VENDOR_TEXT);
      },
      mutateIndex: (index) => cite(root, VENDOR)(index),
    });
    const stopped = resume(s.root);
    expect([stopped.drift, [...new Set(codes(stopped))]]).toEqual([[unrecorded(VENDOR)], ["STATE_DRIFT"]]);
    expect(receipt(s.root, "--todo", "T1", "--event", "recovery", "--note", "took in the unrecorded source")).toBe("RECEIPT: T1 recovery seq 2; resumeEligible true; next T1");
    expect(resume(s.root).errors).toEqual([]);
  });

  test("unrecorded source: a changed gate record source", () => {
    const s = stoppedBuild({ project: (root) => put(root, GATE_SOURCE, "gate\n"), gate: [GATE_SOURCE] });
    writeFileSync(join(s.root, GATE_SOURCE), "changed\n");
    const result = resume(s.root);
    expect([...new Set(codes(result))]).toEqual(["APPROVAL_BASELINE_MISMATCH"]);
    expect([result.resumeEligible, result.drift, result.recoveryRequired]).toEqual([false, [], false]);
  });

  test("unrecorded source: a changed index citation", () => {
    const s = stoppedBuild({ project: (root) => put(root, VENDOR, VENDOR_TEXT), index: [VENDOR] });
    writeFileSync(join(s.root, VENDOR), "export declare const lib: number;\n");
    const result = resume(s.root);
    expect([...new Set(codes(result))]).toEqual(["CITATION_DRIFT"]);
    expect([result.resumeEligible, result.drift, result.recoveryRequired]).toEqual([false, [], false]);
  });

  test("unrecorded source: a linked path", () => {
    const CITED = `${LINK}/index.d.ts`;
    const s = stoppedBuild({
      project: (root) => {
        put(root, REAL, VENDOR_TEXT);
        symlinkSync(".pnpm/pkg", join(root, LINK));
      },
      index: [CITED],
    });
    const stopped = resume(s.root);
    expect([stopped.drift, [...new Set(codes(stopped))]]).toEqual([[unrecorded(CITED)], ["STATE_DRIFT"]]);
    expect(receipt(s.root, "--todo", "T2", "--event", "recovery", "--note", "took in the linked source")).toBe("RECEIPT: T2 recovery seq 4; resumeEligible true; next T2");
    const rows = manifestOf(s.root, lastAfter(s.root))
      .paths.filter((p: { path: string }) => p.path === LINK || p.path === REAL)
      .map((p: { path: string; worktree: { state: string } }) => [p.path, p.worktree.state]);
    expect(rows).toEqual([
      [REAL, "file"],
      [LINK, "symlink"],
    ]);
    expect(resume(s.root).errors).toEqual([]);
  });

  test("unrecorded source: a chain a snapshot holds in part", () => {
    // An ignored link to the tracked directory src, and a tracked link to an ignored file.
    const DIR_LINK = "srclink";
    const FILE_LINK = "types.d.ts";
    const s = stoppedBuild({
      project: (root) => {
        ignore(root, "/vendor/", `/${DIR_LINK}`);
        put(root, "vendor/types.d.ts", VENDOR_TEXT);
        symlinkSync("vendor/types.d.ts", join(root, FILE_LINK));
        git(root, "add", "--", FILE_LINK);
        git(root, "commit", "-q", "-m", "types link");
        symlinkSync("src", join(root, DIR_LINK));
      },
      gate: [`${DIR_LINK}/app.ts`, FILE_LINK],
    });
    const stopped = resume(s.root);
    expect(found(stopped, ...codes(stopped))).toEqual([
      ["APPROVAL_BASELINE_MISMATCH", `approved source ${DIR_LINK}/app.ts does not match the amend snapshot of receipt 3`],
      ["APPROVAL_BASELINE_MISMATCH", `approved source ${FILE_LINK} does not match the amend snapshot of receipt 3`],
    ]);
    expect([stopped.drift, stopped.recoveryRequired]).toEqual([[], false]);

    // A new OKAY round on the plan as it is, recorded by the receipt command, takes in the rest of each chain.
    const line = nextRound(s.root, `${DIR_LINK}/app.ts`, FILE_LINK);
    expect(line).toBe("RECEIPT: plan amend seq 4; resumeEligible true; next T2");
    expect(line).not.toContain("errors:");
  });

  // A tracked link to an ignored file, an ignored link to the tracked src, and an ignored gate record source: no snapshot holds the ignored parts.
  const LIB = "vendor/lib.d.ts";
  const LIB_LINK = "types.d.ts";
  const SRC_LINK = "srclink";
  const PARTIAL = [LIB_LINK, `${SRC_LINK}/app.ts`];
  const partialProject = (root: string): void => {
    ignore(root, "/vendor/", `/${SRC_LINK}`);
    put(root, LIB, VENDOR_TEXT);
    put(root, GATE_SOURCE, "gate\n");
    symlinkSync(LIB, join(root, LIB_LINK));
    git(root, "add", "--", LIB_LINK);
    git(root, "commit", "-q", "-m", "types link");
    symlinkSync("src", join(root, SRC_LINK));
  };
  const PARTIAL_CODE = { gate: "APPROVAL_BASELINE_MISMATCH", index: "CITATION" } as const;
  /** The paths each error of `code` names, sorted. */
  const named = (result: { errors: { code: string; message: string }[] }, code: string): string[] =>
    result.errors
      .filter((e) => e.code === code)
      .map((e) => [GATE_SOURCE, ...PARTIAL].filter((p) => e.message.includes(p)).join(","))
      .sort();

  test("unrecorded source: a recovery for another file leaves a chain held in part a mismatch until a new round", () => {
    for (const kind of ["gate", "index"] as const) {
      for (const retarget of [false, true]) {
        const s = stoppedBuild({ project: partialProject, gate: kind === "gate" ? [GATE_SOURCE, ...PARTIAL] : [GATE_SOURCE], index: kind === "index" ? PARTIAL : [] });
        const stopped = resume(s.root);
        expect([kind, stopped.drift, [...new Set(codes(stopped))].sort()]).toEqual([kind, [unrecorded(GATE_SOURCE)], [PARTIAL_CODE[kind], "STATE_DRIFT"].sort()]);
        expect([kind, named(stopped, PARTIAL_CODE[kind])]).toEqual([kind, [...PARTIAL].sort()]);
        if (retarget) {
          put(s.root, "vendor/copy.d.ts", VENDOR_TEXT);
          rmSync(join(s.root, LIB_LINK));
          symlinkSync("vendor/copy.d.ts", join(s.root, LIB_LINK));
          writeFileSync(join(s.root, LIB), "export declare const lib: number;\n");
        }
        const recovered = receipt(s.root, "--todo", "T2", "--event", "recovery", "--note", "took in the unrecorded source");
        expect([kind, retarget, recovered]).toEqual([kind, retarget, `RECEIPT: T2 recovery seq 4; resumeEligible false; next T2; errors: ${PARTIAL_CODE[kind]}`]);
        const after = resume(s.root);
        expect([kind, retarget, after.drift, [...new Set(codes(after))], named(after, PARTIAL_CODE[kind])]).toEqual([kind, retarget, [], [PARTIAL_CODE[kind]], [...PARTIAL].sort()]);

        expect(receipt(s.root, "--todo", "T2", "--event", "block", "--note", "the plan needs a new round")).toContain("RECEIPT: T2 block seq 5;");
        const line = nextRound(s.root, GATE_SOURCE, ...(kind === "gate" ? PARTIAL : []));
        expect([kind, retarget, line]).toEqual([kind, retarget, "RECEIPT: plan amend seq 6; resumeEligible true; next T2"]);
        expect([kind, retarget, resume(s.root).errors]).toEqual([kind, retarget, []]);
      }
    }
  });

  test("unrecorded source: a recovery for another file leaves a chain whose file an include holds a mismatch", () => {
    const ALIAS = "vendor/alias.d.ts";
    const project = (root: string): void => {
      put(root, LIB, VENDOR_TEXT);
      put(root, GATE_SOURCE, "gate\n");
      symlinkSync("lib.d.ts", join(root, ALIAS));
    };
    for (const amendInclude of [undefined, []]) {
      const s = stoppedBuild({ project, include: [LIB], amendInclude, gate: [GATE_SOURCE, ALIAS] });
      const stopped = resume(s.root);
      expect([stopped.drift, [...new Set(codes(stopped))].sort()]).toEqual([[unrecorded(GATE_SOURCE)], ["APPROVAL_BASELINE_MISMATCH", "STATE_DRIFT"]]);
      expect(receipt(s.root, "--todo", "T2", "--event", "recovery", "--note", "took in the unrecorded source")).toBe("RECEIPT: T2 recovery seq 4; resumeEligible false; next T2; errors: APPROVAL_BASELINE_MISMATCH");
      const after = resume(s.root);
      expect([after.drift, found(after, ...codes(after))]).toEqual([[], [["APPROVAL_BASELINE_MISMATCH", `approved source ${ALIAS} does not match the amend snapshot of receipt 3`]]]);
    }
  });

  test("unrecorded source: a recovery for another file leaves a baseline's chain held in part a mismatch", () => {
    let root = "";
    const s = buildScenario({
      stopAfter: "T0",
      project: (r) => {
        root = r;
        partialProject(r);
      },
      mutateGate: (g) => {
        for (const path of [GATE_SOURCE, ...PARTIAL]) g.sources.push({ path, sha256: sha(readFileSync(join(root, path))) });
      },
    });
    const stopped = resume(s.root);
    expect([stopped.drift, named(stopped, "APPROVAL_BASELINE_MISMATCH")]).toEqual([[unrecorded(GATE_SOURCE)], [...PARTIAL].sort()]);
    expect(receipt(s.root, "--todo", "T1", "--event", "recovery", "--note", "took in the unrecorded source")).toBe("RECEIPT: T1 recovery seq 2; resumeEligible false; next T1; errors: APPROVAL_BASELINE_MISMATCH");
    const after = resume(s.root);
    expect([after.drift, [...new Set(codes(after))], named(after, "APPROVAL_BASELINE_MISMATCH")]).toEqual([[], ["APPROVAL_BASELINE_MISMATCH"], [...PARTIAL].sort()]);
  });

  /** The next OKAY round on the plan as it is, with each `gate` path as a gate record source, recorded by the receipt command as an amend; returns its line. */
  const nextRound = (root: string, ...gate: string[]): string => {
    const round = Number(/review_round: (\d+)/.exec(read(root, PLAN))?.[1]) + 1;
    const plan = read(root, PLAN).replace(`review_round: ${round - 1}`, `review_round: ${round}`);
    const record = gateRecord(root, specOf(root, plan), { round });
    writePlan(root, plan);
    writeGate(root, record);
    gateSources(root, ...gate);
    const older = read(root, REVIEWS)
      .split("\n### Round ")
      .slice(1)
      .map((r) => `### Round ${r}`);
    writeReviews(root, historyTable(Array.from({ length: round }, (_, n): [number, string, number] => [n + 1, "OKAY", 0])), [renderRound(record), ...older]);
    git(root, "add", "--", DIR);
    git(root, "commit", "-q", "-m", "docs(plans): amend fixture plan");
    return receipt(root, "--event", "amend", "--note", `round ${round} on the plan as it is`, "--commit", "HEAD");
  };

  const ALIAS_CHAIN = "vendor/alias";
  const PIVOT = "vendor/pivot";
  const CHAIN_REAL = "vendor/sub/types.ts";
  const DECOY = "vendor/types.ts";
  /** An absolute link whose `..` follows another link: vendor/alias reaches "vendor/sub/types.ts", never the decoy "vendor/types.ts". */
  const absoluteChain = (root: string, decoy = "export type Decoy = 1;\n"): void => {
    put(root, CHAIN_REAL, TYPES);
    mkdirSync(join(root, "vendor/sub/dir"), { recursive: true });
    put(root, DECOY, decoy);
    symlinkSync("sub/dir", join(root, PIVOT));
    // A string, not join: join would drop pivot/.. before the file system sees it.
    symlinkSync(`${root}/${PIVOT}/../types.ts`, join(root, ALIAS_CHAIN));
  };
  const chainRows = (root: string, ref: Ref) =>
    Object.fromEntries(
      manifestOf(root, ref)
        .paths.filter((p: { path: string }) => [ALIAS_CHAIN, PIVOT, CHAIN_REAL, DECOY].includes(p.path))
        .map((p: { path: string; worktree: { state: string } }) => [p.path, p.worktree.state]),
    );
  const CHAIN_ROWS = { [ALIAS_CHAIN]: "symlink", [PIVOT]: "symlink", [CHAIN_REAL]: "file" };

  test("absolute chain: a `..` after a link resolves as the file system does", () => {
    const links = (map: Record<string, string>) => (p: string) => map[p] ?? null;
    expect(resolveLinks(ALIAS_CHAIN, links({ [ALIAS_CHAIN]: "/project/vendor/pivot/../types.ts", [PIVOT]: "sub/dir" }), "/project")).toEqual({ real: CHAIN_REAL, links: [ALIAS_CHAIN, PIVOT] });
    expect(resolveLinks("a/x", links({ a: "/project/c/../../out" }), "/project")).toBeNull();
    // With canStepUp, a `..` cancels only a component it accepts, given the link whose target gave it.
    const asked: [string, string | null][] = [];
    const only = (ok: string) => (c: string, from: string | null) => {
      asked.push([c, from]);
      return c === ok;
    };
    expect(resolveLinks(ALIAS_CHAIN, links({ [ALIAS_CHAIN]: "/project/vendor/pivot/../types.ts", [PIVOT]: "sub/dir" }), "/project", only("vendor/sub/dir"))).toEqual({ real: CHAIN_REAL, links: [ALIAS_CHAIN, PIVOT] });
    expect(asked).toEqual([["vendor/sub/dir", PIVOT]]);
    expect(resolveLinks(ALIAS_CHAIN, links({ [ALIAS_CHAIN]: "/project/vendor/pivot/../types.ts" }), "/project", only("vendor/sub/dir"))).toBeNull();
    expect(asked.at(-1)).toEqual([PIVOT, ALIAS_CHAIN]);
    expect(resolveLinks("a/../b", links({}), "/project", only("x"))).toBeNull();
    expect(asked.at(-1)).toEqual(["a", null]);
    const root = tempDir();
    absoluteChain(root);
    const walked = resolveLinks(ALIAS_CHAIN, liveLinkAt(root), root);
    expect(walked).toEqual({ real: CHAIN_REAL, links: [ALIAS_CHAIN, PIVOT] });
    expect(join(realpathSync(root), CHAIN_REAL)).toBe(realpathSync(join(root, ALIAS_CHAIN)));
  });

  test("absolute chain: T0 records both links and the real file", () => {
    const root = makeProject();
    ignore(root, "/vendor/");
    absoluteChain(root);
    reviewedPlan(root, { mutateGate: (g) => g.sources.push({ path: ALIAS_CHAIN, sha256: sha(TYPES) }) });
    const built = realBuild(root);
    expect(built.line).toBe(T0_LINE);
    expect(chainRows(root, built.baseline)).toEqual(CHAIN_ROWS);
    expect(resume(root).errors).toEqual([]);
  });

  test("absolute chain: a build with no rows resumes through recovery, and a changed real file is a mismatch", () => {
    // The decoy holds the approved bytes, so only the real file's bytes can tell the two apart.
    const s = stoppedBuild({ project: (root) => absoluteChain(root, TYPES), gate: [ALIAS_CHAIN] });
    const stopped = resume(s.root);
    expect([stopped.drift, [...new Set(codes(stopped))]]).toEqual([[unrecorded(ALIAS_CHAIN)], ["STATE_DRIFT"]]);
    expect(receipt(s.root, "--todo", "T2", "--event", "recovery", "--note", "took in the linked source")).toBe("RECEIPT: T2 recovery seq 4; resumeEligible true; next T2");
    expect(chainRows(s.root, lastAfter(s.root))).toEqual(CHAIN_ROWS);
    expect(resume(s.root).errors).toEqual([]);

    const changed = stoppedBuild({ project: (root) => absoluteChain(root, TYPES), gate: [ALIAS_CHAIN] });
    writeFileSync(join(changed.root, CHAIN_REAL), "export type Name = number;\n");
    const result = resume(changed.root);
    expect([...new Set(codes(result))]).toEqual(["APPROVAL_BASELINE_MISMATCH"]);
    expect([result.resumeEligible, result.drift, result.recoveryRequired]).toEqual([false, [], false]);
  });

  test("absolute chain: a snapshot that misses the pivot link keeps the mismatch until a new round", () => {
    // The alias and the decoy are tracked, so the older snapshot holds them, but not the ignored pivot or the real file.
    const tracked = (root: string): void => {
      absoluteChain(root, TYPES);
      git(root, "add", "-f", "--", ALIAS_CHAIN, DECOY);
      git(root, "commit", "-q", "-m", "vendor alias");
    };
    const MISMATCH: Record<string, [string, string]> = {
      gate: ["APPROVAL_BASELINE_MISMATCH", `approved source ${ALIAS_CHAIN} does not match the amend snapshot of receipt 3`],
      index: ["CITATION", ALIAS_CHAIN],
    };
    for (const kind of ["gate", "index"] as const) {
      const options = kind === "gate" ? { gate: [ALIAS_CHAIN] } : { index: [ALIAS_CHAIN] };
      const s = stoppedBuild({ project: tracked, ...options });
      expect(chainRows(s.root, lastAfter(s.root))).toEqual({ [ALIAS_CHAIN]: "symlink", [DECOY]: "file" });
      const stopped = resume(s.root);
      expect([stopped.resumeEligible, stopped.drift, [...new Set(codes(stopped))]]).toEqual([false, [], [MISMATCH[kind][0]]]);
      expect(stopped.errors.map((e: { message: string }) => e.message).join("\n")).toContain(MISMATCH[kind][1]);
      writeFileSync(join(s.root, CHAIN_REAL), "export type Name = number;\n");
      expect([...new Set(codes(resume(s.root)))]).toEqual([MISMATCH[kind][0]]);
      writeFileSync(join(s.root, CHAIN_REAL), TYPES);

      // A new round's amend takes in the pivot and the real file, and the walk then reaches the real file.
      const line = nextRound(s.root, ...(kind === "gate" ? [ALIAS_CHAIN] : []));
      expect(line).toBe("RECEIPT: plan amend seq 4; resumeEligible true; next T2");
      expect(chainRows(s.root, lastAfter(s.root))).toEqual({ ...CHAIN_ROWS, [DECOY]: "file" });
      expect(resume(s.root).errors).toEqual([]);
      writeFileSync(join(s.root, CHAIN_REAL), "export type Name = number;\n");
      expect(resume(s.root).resumeEligible).toBe(false);
    }
  });

  test("absolute chain: an included alias alone keeps the mismatch until a new round", () => {
    // Only the decoy is tracked; every snapshot includes the alias, which an include never walks, but not the pivot or the real file.
    const tracked = (root: string): void => {
      absoluteChain(root, TYPES);
      git(root, "add", "-f", "--", DECOY);
      git(root, "commit", "-q", "-m", "vendor decoy");
    };
    const MISMATCH: Record<string, [string, string]> = {
      gate: ["APPROVAL_BASELINE_MISMATCH", `approved source ${ALIAS_CHAIN} does not match the amend snapshot of receipt 3`],
      index: ["CITATION", ALIAS_CHAIN],
    };
    for (const kind of ["gate", "index"] as const) {
      const options = kind === "gate" ? { gate: [ALIAS_CHAIN] } : { index: [ALIAS_CHAIN] };
      const s = stoppedBuild({ project: tracked, include: [ALIAS_CHAIN], ...options });
      expect(chainRows(s.root, lastAfter(s.root))).toEqual({ [ALIAS_CHAIN]: "symlink", [DECOY]: "file" });
      const stopped = resume(s.root);
      expect([stopped.resumeEligible, stopped.drift, [...new Set(codes(stopped))]]).toEqual([false, [], [MISMATCH[kind][0]]]);
      expect(stopped.errors.map((e: { message: string }) => e.message).join("\n")).toContain(MISMATCH[kind][1]);
      writeFileSync(join(s.root, CHAIN_REAL), "export type Name = number;\n");
      const changed = resume(s.root);
      expect([changed.resumeEligible, changed.drift, [...new Set(codes(changed))]]).toEqual([false, [], [MISMATCH[kind][0]]]);
      writeFileSync(join(s.root, CHAIN_REAL), TYPES);

      const line = nextRound(s.root, ...(kind === "gate" ? [ALIAS_CHAIN] : []));
      expect(line).toBe("RECEIPT: plan amend seq 4; resumeEligible true; next T2");
      expect(chainRows(s.root, lastAfter(s.root))).toEqual({ ...CHAIN_ROWS, [DECOY]: "file" });
      expect(resume(s.root).errors).toEqual([]);
      writeFileSync(join(s.root, CHAIN_REAL), "export type Name = number;\n");
      expect(resume(s.root).resumeEligible).toBe(false);
    }
  });

  test("absolute chain: a tracked pivot resumes at T0 and after a new round", () => {
    // The pivot is tracked, so no include names it, and its target is an empty directory with no row.
    const trackPivot = (root: string): void => {
      absoluteChain(root);
      git(root, "add", "-f", "--", PIVOT);
      git(root, "commit", "-q", "-m", "vendor pivot");
    };
    const root = makeProject();
    ignore(root, "/vendor/");
    trackPivot(root);
    reviewedPlan(root, { mutateGate: (g) => g.sources.push({ path: ALIAS_CHAIN, sha256: sha(TYPES) }) });
    const built = realBuild(root);
    expect(built.line).toBe(T0_LINE);
    expect(chainRows(root, built.baseline)).toEqual(CHAIN_ROWS);
    expect(manifestOf(root, built.baseline).includes).toEqual([ALIAS_CHAIN, CHAIN_REAL]);
    expect(resume(root).errors).toEqual([]);
    // The baseline holds the real file, so a later change to it is drift.
    writeFileSync(join(root, CHAIN_REAL), "export type Name = number;\n");
    expect(resume(root).drift).toEqual([`${CHAIN_REAL} [worktree]`]);

    // An older amend holds only the pivot; a new round's amend takes in the alias and the real file.
    const s = stoppedBuild({ project: trackPivot, gate: [ALIAS_CHAIN] });
    expect([...new Set(codes(resume(s.root)))]).toEqual(["APPROVAL_BASELINE_MISMATCH"]);
    const line = nextRound(s.root, ALIAS_CHAIN);
    expect(line).toBe("RECEIPT: plan amend seq 4; resumeEligible true; next T2");
    expect(chainRows(s.root, lastAfter(s.root))).toEqual(CHAIN_ROWS);
    expect(resume(s.root).errors).toEqual([]);
    writeFileSync(join(s.root, CHAIN_REAL), "export type Name = number;\n");
    expect(resume(s.root).resumeEligible).toBe(false);
  });

  // The capture records each link on the live walk, so its walk may cancel the empty vendor/sub/dir, whichever parts git tracks.
  const CHAIN_PARTS = [ALIAS_CHAIN, PIVOT, CHAIN_REAL];
  for (let mask = 0; mask < 8; mask++) {
    const tracked = CHAIN_PARTS.filter((_, i) => mask & (1 << i));
    test(`absolute chain: a capture with ${tracked.join(" and ") || "nothing"} tracked resumes at T0 and after an amend`, () => {
      const project = (root: string): void => {
        ignore(root, "/vendor/");
        absoluteChain(root);
        if (tracked.length === 0) return;
        git(root, "add", "-f", "--", ...tracked);
        git(root, "commit", "-q", "-m", "vendor parts");
      };
      for (const kind of ["gate", "index"] as const) {
        const root = makeProject();
        project(root);
        reviewedPlan(root, kind === "gate" ? { mutateGate: (g) => g.sources.push({ path: ALIAS_CHAIN, sha256: sha(TYPES) }) } : { mutateIndex: cite(root, ALIAS_CHAIN) });
        const built = realBuild(root);
        expect([kind, built.line]).toEqual([kind, T0_LINE]);
        expect(chainRows(root, built.baseline)).toEqual(CHAIN_ROWS);
        expect([kind, resume(root).errors]).toEqual([kind, []]);
        writeFileSync(join(root, CHAIN_REAL), "export type Name = number;\n");
        expect([kind, resume(root).resumeEligible]).toEqual([kind, false]);
      }
      const root = makeProject();
      project(root);
      reviewedPlan(root);
      expect(realBuild(root).line).toBe(T0_LINE);
      const amend = amendCiting(root, cite(root, ALIAS_CHAIN));
      expect(amend.line).toBe(AMEND_LINE);
      expect(chainRows(root, amend.after)).toEqual(CHAIN_ROWS);
      expect(resume(root).errors).toEqual([]);
      writeFileSync(join(root, CHAIN_REAL), "export type Name = number;\n");
      expect(resume(root).resumeEligible).toBe(false);
    });
  }

  /** Older snapshots, from the test's writer, that cannot show the walk reaches the real file: each keeps the mismatch until a new round. */
  const UNPROVEN: { name: string; track: string[]; include: string[]; amendInclude?: string[] }[] = [
    { name: "includes the alias and the decoy", track: [], include: [ALIAS_CHAIN, DECOY] },
    { name: "carries the alias and the decoy without their include", track: [], include: [ALIAS_CHAIN, DECOY], amendInclude: [] },
    { name: "includes the pivot and the decoy", track: [], include: [PIVOT, DECOY] },
    { name: "includes both links of a chain to a tracked file", track: [CHAIN_REAL], include: [ALIAS_CHAIN, PIVOT] },
    { name: "includes the whole chain", track: [], include: [ALIAS_CHAIN, PIVOT, CHAIN_REAL] },
    { name: "includes a path below the pivot link", track: [], include: [ALIAS_CHAIN, `${PIVOT}/marker.ts`, DECOY] },
  ];
  for (const c of UNPROVEN) {
    test(`absolute chain: an older snapshot that ${c.name} keeps the mismatch until a new round`, () => {
      const MISMATCH: Record<string, [string, string]> = {
        gate: ["APPROVAL_BASELINE_MISMATCH", `approved source ${ALIAS_CHAIN} does not match the amend snapshot of receipt 3`],
        index: ["CITATION", ALIAS_CHAIN],
      };
      const project = (root: string): void => {
        absoluteChain(root, TYPES);
        put(root, "vendor/sub/dir/marker.ts", "marker\n");
        if (c.track.length === 0) return;
        git(root, "add", "-f", "--", ...c.track);
        git(root, "commit", "-q", "-m", "vendor parts");
      };
      for (const kind of ["gate", "index"] as const) {
        const options = kind === "gate" ? { gate: [ALIAS_CHAIN] } : { index: [ALIAS_CHAIN] };
        const s = stoppedBuild({ project, include: c.include, amendInclude: c.amendInclude, ...options });
        const stopped = resume(s.root);
        expect([kind, stopped.resumeEligible, stopped.drift, [...new Set(codes(stopped))]]).toEqual([kind, false, [], [MISMATCH[kind][0]]]);
        expect(stopped.errors.map((e: { message: string }) => e.message).join("\n")).toContain(MISMATCH[kind][1]);
        // A changed real file stays a mismatch; it is drift too where the snapshot holds it.
        writeFileSync(join(s.root, CHAIN_REAL), "export type Name = number;\n");
        const changed = resume(s.root);
        const held = c.include.includes(CHAIN_REAL) || c.track.includes(CHAIN_REAL);
        expect([kind, changed.resumeEligible, changed.drift, [...new Set(codes(changed))].sort()]).toEqual([kind, false, held ? [`${CHAIN_REAL} [worktree]`] : [], held ? [MISMATCH[kind][0], "STATE_DRIFT"].sort() : [MISMATCH[kind][0]]]);
        writeFileSync(join(s.root, CHAIN_REAL), TYPES);

        const line = nextRound(s.root, ...(kind === "gate" ? [ALIAS_CHAIN] : []));
        expect([kind, line]).toEqual([kind, "RECEIPT: plan amend seq 4; resumeEligible true; next T2"]);
        expect(chainRows(s.root, lastAfter(s.root))).toMatchObject(CHAIN_ROWS);
        expect([kind, resume(s.root).errors]).toEqual([kind, []]);
        writeFileSync(join(s.root, CHAIN_REAL), "export type Name = number;\n");
        expect([kind, resume(s.root).resumeEligible]).toEqual([kind, false]);
      }
    });
  }

  test("absolute chain: an older snapshot that includes the directory above the chain shows the walk", () => {
    // The include walks vendor without following a link, so it records both links and every directory it passes is real.
    for (const kind of ["gate", "index"] as const) {
      const options = kind === "gate" ? { gate: [ALIAS_CHAIN] } : { index: [ALIAS_CHAIN] };
      const s = stoppedBuild({ project: (root) => absoluteChain(root), include: ["vendor"], ...options });
      expect(chainRows(s.root, lastAfter(s.root))).toEqual({ ...CHAIN_ROWS, [DECOY]: "file" });
      expect([kind, resume(s.root).errors]).toEqual([kind, []]);
      writeFileSync(join(s.root, CHAIN_REAL), "export type Name = number;\n");
      const changed = resume(s.root);
      expect([kind, changed.drift]).toEqual([kind, [`${CHAIN_REAL} [worktree]`]]);
    }
  });

  /* The rule on `citedSourceReader`, across the cases of result rounds 1 to 6 (D1 to D7) and their neighbours. */
  type Want = "ok" | "mismatch" | "unrecorded" | { codes: string[]; drift: string[] };
  type Step = { act: "recovery" | "round" | ((root: string) => void); eligible?: boolean; want?: Want };
  type Rule = {
    name: string;
    /** Who wrote the reference: an older amend snapshot, the test's own writer at the baseline (T5's independent writer), or the capture at T0. */
    writer: "older amend" | "independent baseline" | "capture";
    project: (root: string) => void;
    cited: string;
    include?: string[];
    amendInclude?: string[];
    /** Gate record sources beside the cited path, in both kinds. */
    alsoGate?: string[];
    first: Want;
    steps?: Step[];
  };
  const commitAll = (root: string, ...paths: string[]): void => {
    git(root, "add", "-f", "--", ...paths);
    git(root, "commit", "-q", "-m", "fixture parts");
  };
  const tracking =
    (...paths: string[]) =>
    (root: string): void => {
      absoluteChain(root, TYPES);
      if (paths.length > 0) commitAll(root, ...paths);
    };
  const PIVOT_LINK = "src/empty";
  /** A tracked link "types.ts" to "src/empty/../types.ts" and a tracked "src/types.ts"; src/empty is an empty directory, or an ignored link to other/inner. */
  const throughEmpty =
    (pivot: "directory" | "ignored link") =>
    (root: string): void => {
      put(root, "src/types.ts", TYPES);
      put(root, "other/types.ts", TYPES);
      mkdirSync(join(root, "other/inner"));
      if (pivot === "directory") mkdirSync(join(root, PIVOT_LINK));
      else symlinkSync("../other/inner", join(root, PIVOT_LINK));
      symlinkSync(`${PIVOT_LINK}/../types.ts`, join(root, "types.ts"));
      ignore(root, "/vendor/", "/other/", `/${PIVOT_LINK}`, `!/${PIVOT_LINK}/`);
      commitAll(root, "types.ts", "src/types.ts");
    };
  const toDirectory = (root: string): void => {
    rmSync(join(root, PIVOT_LINK));
    mkdirSync(join(root, PIVOT_LINK));
  };
  const OTHER = "export type Name = number;\n";
  const RECOVER: Step = { act: "recovery", eligible: true, want: "ok" };
  const ROUND: Step = { act: "round", want: "ok" };
  const RULES: Rule[] = [
    { name: "D1: an ignored chain no snapshot holds resumes through recovery", writer: "older amend", project: tracking(), cited: ALIAS_CHAIN, first: "unrecorded", steps: [RECOVER] },
    { name: "D1: an ignored chain whose real file changed keeps the mismatch", writer: "older amend", project: tracking(), cited: ALIAS_CHAIN, first: "unrecorded", steps: [{ act: (r) => writeFileSync(join(r, CHAIN_REAL), OTHER), want: "mismatch" }] },
    { name: "D1: the capture takes in the ignored chain at T0", writer: "capture", project: tracking(), cited: ALIAS_CHAIN, first: "ok" },
    { name: "D2: tracked alias and decoy without the pivot", writer: "older amend", project: tracking(ALIAS_CHAIN, DECOY), cited: ALIAS_CHAIN, first: "mismatch", steps: [{ act: (r) => writeFileSync(join(r, CHAIN_REAL), OTHER), want: "mismatch" }, { act: (r) => writeFileSync(join(r, CHAIN_REAL), TYPES) }, ROUND] },
    { name: "D2: an explicitly included alias", writer: "older amend", project: tracking(DECOY), cited: ALIAS_CHAIN, include: [ALIAS_CHAIN], first: "mismatch", steps: [ROUND] },
    { name: "D2: an included alias and decoy", writer: "older amend", project: tracking(), cited: ALIAS_CHAIN, include: [ALIAS_CHAIN, DECOY], first: "mismatch", steps: [ROUND] },
    { name: "D2: a carried alias and decoy without their include", writer: "older amend", project: tracking(), cited: ALIAS_CHAIN, include: [ALIAS_CHAIN, DECOY], amendInclude: [], first: "mismatch", steps: [ROUND] },
    { name: "D2: an included whole chain", writer: "older amend", project: tracking(), cited: ALIAS_CHAIN, include: [ALIAS_CHAIN, PIVOT, CHAIN_REAL], first: "mismatch", steps: [ROUND] },
    { name: "D2: an include of the directory above the chain proves the walk", writer: "older amend", project: tracking(), cited: ALIAS_CHAIN, include: ["vendor"], first: "ok" },
    { name: "D2: an ignored link on the way keeps the mismatch", writer: "older amend", project: throughEmpty("ignored link"), cited: "types.ts", first: "mismatch", steps: [ROUND] },
    { name: "D2: an ignored link turned into a directory keeps the mismatch", writer: "older amend", project: throughEmpty("ignored link"), cited: "types.ts", first: "mismatch", steps: [{ act: toDirectory, want: "mismatch" }, ROUND] },
    { name: "D2: the same from the independent writer", writer: "independent baseline", project: throughEmpty("ignored link"), cited: "types.ts", first: "mismatch", steps: [{ act: toDirectory, want: "mismatch" }, ROUND] },
    { name: "D4: a tracked pivot, from the capture", writer: "capture", project: tracking(PIVOT), cited: ALIAS_CHAIN, first: "ok" },
    { name: "D4: a tracked pivot, from an older amend", writer: "older amend", project: tracking(PIVOT), cited: ALIAS_CHAIN, first: "mismatch", steps: [ROUND] },
    { name: "D4: a tracked real file, from the capture", writer: "capture", project: tracking(CHAIN_REAL), cited: ALIAS_CHAIN, first: "ok" },
    { name: "D4: a tracked chain through an empty directory, from the independent writer", writer: "independent baseline", project: tracking(ALIAS_CHAIN, PIVOT, CHAIN_REAL, DECOY), cited: ALIAS_CHAIN, first: "mismatch", steps: [ROUND] },
    { name: "D4: a tracked link through an empty directory, from the independent writer", writer: "independent baseline", project: throughEmpty("directory"), cited: "types.ts", first: "mismatch", steps: [ROUND] },
    { name: "D4: a tracked link through an empty directory, from an older amend", writer: "older amend", project: throughEmpty("directory"), cited: "types.ts", first: "mismatch", steps: [ROUND] },
    { name: "D4: a tracked link through an empty directory, from the capture", writer: "capture", project: throughEmpty("directory"), cited: "types.ts", first: "ok" },
    {
      name: "T5: a tracked link to a file, from the independent writer",
      writer: "independent baseline",
      project: (r) => {
        put(r, "src/types.ts", TYPES);
        symlinkSync("src/types.ts", join(r, "types.ts"));
        commitAll(r, "types.ts", "src/types.ts");
      },
      cited: "types.ts",
      first: "ok",
    },
    {
      name: "T5: a file under a tracked linked directory, from the independent writer",
      writer: "independent baseline",
      project: (r) => {
        put(r, "src/types.ts", TYPES);
        symlinkSync("src", join(r, "lib"));
        commitAll(r, "lib", "src/types.ts");
      },
      cited: "lib/types.ts",
      first: "ok",
    },
    { name: "D6: a recovery for another file leaves a chain held in part", writer: "older amend", project: partialProject, cited: LIB_LINK, alsoGate: [GATE_SOURCE], first: { codes: ["drift", "mismatch"], drift: [unrecorded(GATE_SOURCE)] }, steps: [{ act: "recovery", eligible: false, want: "mismatch" }, ROUND] },
    {
      name: "D6: a recovery for another file leaves a chain whose file an include holds",
      writer: "older amend",
      project: (r) => {
        put(r, LIB, VENDOR_TEXT);
        put(r, GATE_SOURCE, "gate\n");
        symlinkSync("lib.d.ts", join(r, "vendor/alias.d.ts"));
      },
      cited: "vendor/alias.d.ts",
      include: [LIB],
      alsoGate: [GATE_SOURCE],
      first: { codes: ["drift", "mismatch"], drift: [unrecorded(GATE_SOURCE)] },
      steps: [{ act: "recovery", eligible: false, want: "mismatch" }, ROUND],
    },
    { name: "D7: a recovery's include takes in an ignored file", writer: "older amend", project: (r) => put(r, LIB, VENDOR_TEXT), cited: LIB, first: "unrecorded", steps: [RECOVER] },
    {
      name: "D7: a file git takes in before the recovery, then lets go",
      writer: "older amend",
      project: (r) => put(r, LIB, VENDOR_TEXT),
      cited: LIB,
      first: "unrecorded",
      steps: [{ act: (r) => git(r, "add", "-f", "--", LIB) }, RECOVER, { act: (r) => git(r, "rm", "-q", "--cached", "--", LIB), want: { codes: ["drift"], drift: [`${LIB} [index]`] } }, RECOVER],
    },
  ];
  const MISMATCH_CODES = ["APPROVAL_BASELINE_MISMATCH", "CITATION", "CITATION_DRIFT"];
  /** The resume outcome, with each mismatch code as `mismatch`, and every mismatch naming `cited`. */
  const outcome = (root: string, cited: string): { codes: string[]; drift: string[] } => {
    const result = resume(root);
    const mismatches = result.errors.filter((e: { code: string }) => MISMATCH_CODES.includes(e.code));
    expect(mismatches.filter((e: { message: string }) => !e.message.includes(cited))).toEqual([]);
    const kinds = codes(result).map((c) => (MISMATCH_CODES.includes(c) ? "mismatch" : c === "STATE_DRIFT" ? "drift" : c));
    return { codes: [...new Set(kinds)].sort(), drift: result.drift };
  };
  const wanted = (want: Want, cited: string): { codes: string[]; drift: string[] } => (want === "ok" ? { codes: [], drift: [] } : want === "mismatch" ? { codes: ["mismatch"], drift: [] } : want === "unrecorded" ? { codes: ["drift"], drift: [unrecorded(cited)] } : want);
  /** The project with its reference snapshot, for one source kind. */
  const reference = (rule: Rule, kind: "gate" | "index"): string => {
    const gate = [...(kind === "gate" ? [rule.cited] : []), ...(rule.alsoGate ?? [])];
    const index = kind === "index" ? [rule.cited] : [];
    if (rule.writer === "older amend") return stoppedBuild({ project: rule.project, include: rule.include, amendInclude: rule.amendInclude, gate, index }).root;
    let root = "";
    const setup = (r: string): void => {
      root = r;
      ignore(r, "/vendor/", "/node_modules/");
      rule.project(r);
    };
    const mutateGate = (g: Gate): void => {
      for (const path of gate) g.sources.push({ path, sha256: sha(readFileSync(join(root, path))) });
    };
    const mutateIndex = (i: Record<string, unknown>): void => {
      for (const path of index) cite(root, path)(i);
    };
    if (rule.writer === "independent baseline") return digestedScenario({ stopAfter: "T0", project: setup, include: rule.include, mutateGate, mutateIndex }).root;
    root = makeProject();
    setup(root);
    reviewedPlan(root, { mutateGate, mutateIndex });
    realBuild(
      root,
      (rule.include ?? []).flatMap((inc) => ["--include", inc]),
    );
    return root;
  };
  for (const rule of RULES) {
    test(`cited source rule: ${rule.name}`, () => {
      for (const kind of ["gate", "index"] as const) {
        const root = reference(rule, kind);
        expect([kind, "first", outcome(root, rule.cited)]).toEqual([kind, "first", wanted(rule.first, rule.cited)]);
        for (const [n, step] of (rule.steps ?? []).entries()) {
          if (step.act === "recovery") {
            const line = receipt(root, "--todo", String(resume(root).nextTodo), "--event", "recovery", "--note", "took in the unrecorded source");
            expect([kind, n, line]).toEqual([kind, n, expect.stringContaining(`resumeEligible ${step.eligible}`)]);
          } else if (step.act === "round") {
            const active = resume(root).activeTodo;
            if (active) receipt(root, "--todo", active, "--event", "block", "--note", "the plan needs a new round");
            const line = nextRound(root, ...(kind === "gate" ? [rule.cited] : []), ...(rule.alsoGate ?? []));
            expect([kind, n, line]).toEqual([kind, n, expect.stringContaining("resumeEligible true")]);
            expect([kind, n, line]).toEqual([kind, n, expect.not.stringContaining("errors:")]);
          } else step.act(root);
          if (step.want) expect([kind, n, outcome(root, rule.cited)]).toEqual([kind, n, wanted(step.want, rule.cited)]);
        }
      }
    });
  }
});

describe("ignored plan directory", () => {
  const LINE = "Plan directory: ignored by git. Leave it out of every commit.";
  /** T0 with `Commit: yes`, as a 2.1.0 writer leaves it. */
  const T0_COMMIT = (t: string): string => t.replace("- QA scenario: happy — the file exists; failure — n/a.\n- Strict: no.\n- Commit: no.", "- QA scenario: happy — the file exists; failure — n/a.\n- Strict: no.\n- Commit: yes — `docs(plans): add fixture plan`.");
  /** One slice that holds both waves. */
  const ONE_SLICE = (t: string): string => t.replace("- Wave 1: T1\n", "- Slice S1 — greeting. Independent test: `bun test` greets a configured name.\n- Wave 1: T1\n");
  /** An ignore rule for the plan directory, committed. */
  const ignorePlans = (root: string): void => {
    write(root, ".gitignore", "/docs/plans/\n");
    git(root, "add", ".gitignore");
    git(root, "commit", "-q", "-m", "ignore plans");
  };
  /** The plan directory, committed, as T0 does where git tracks plans. */
  const trackPlans = (root: string): void => {
    git(root, "add", "--", DIR);
    git(root, "commit", "-q", "-m", "docs(plans): add fixture plan");
  };
  const T0_PASS: ReceiptInput = { todo: "T0", event: "pass", after: "same", checks: [check("acceptance"), check("qa:happy")], commit: { none: "git ignores the plan directory" } };
  /** buildScenario on a plan whose T0 says Commit: yes, with a T0 pass receipt that names no commit. */
  const scenario = (beforeBaseline: (root: string) => void, options: ScenarioOptions = {}) => {
    const s = buildScenario({ ...options, mutatePlan: T0_COMMIT, beforeBaseline });
    s.record.receipts = receipts(s.baseline, [T0_PASS, ...s.inputs.slice(1)]);
    writeBuild(s.root, s.record);
    return s;
  };
  const resume = (root: string) => run(root, ["--review", "--resume"]);
  const commitErrors = (result: { errors: { code: string; message: string }[] }): string[] => result.errors.filter((e) => e.code === "COMMIT").map((e) => e.message);
  const noCommit = (seq: number, id: string) => `receipt ${seq}: ${id} says Commit: yes but its passed receipt has no commit`;
  const cli = (root: string, ...args: string[]) => spawnSync("bun", [rootCli, PLAN, ...args, "--root", root], { encoding: "utf8" });

  test("the check is true only in a git repository whose ignore rules match an untracked spec", () => {
    const root = makeProject();
    writePlan(root, planText(root));
    expect(planIgnored(root, PLAN)).toBe(false);
    mkdirSync(join(root, ".git/info"), { recursive: true });
    write(root, ".git/info/exclude", "/docs/plans/\n");
    expect(planIgnored(root, PLAN)).toBe(true);
    write(root, ".git/info/exclude", "");
    expect(planIgnored(root, PLAN)).toBe(false);
    ignorePlans(root);
    expect(planIgnored(root, PLAN)).toBe(true);
    git(root, "add", "-f", "--", PLAN);
    git(root, "commit", "-q", "-m", "track the spec");
    expect(planIgnored(root, PLAN)).toBe(false);
    const outside = tempDir();
    mkdirSync(join(outside, DIR), { recursive: true });
    write(outside, ".gitignore", "/docs/plans/\n");
    write(outside, PLAN, "# Fixture plan\n");
    expect(planIgnored(outside, PLAN)).toBe(false);
  });

  test("the JSON has planIgnored: true in plan, review, and resume mode there, before the slice keys, and the existing fixtures have no such key", () => {
    const { root } = scenario(ignorePlans, { stopAfter: "T0" });
    for (const flags of [[], ["--review"], ["--review", "--resume"]]) expect(run(root, flags).planIgnored).toBe(true);
    expect(JSON.parse(cli(root, "--review", "--resume", "--json").stdout).planIgnored).toBe(true);
    const sliced = makeProject();
    ignorePlans(sliced);
    writePlan(sliced, planText(sliced, { mutate: ONE_SLICE }));
    const keys = Object.keys(run(sliced));
    expect(keys.slice(keys.indexOf("exitCode"))).toEqual(["exitCode", "planIgnored", "slices"]);
    const plain = buildScenario();
    for (const flags of [[], ["--review"], ["--review", "--resume"]]) expect("planIgnored" in run(plain.root, flags)).toBe(false);
    expect(cli(plain.root, "--review", "--resume", "--json").stdout).not.toContain("planIgnored");
  });

  test("a Commit: yes T0 whose pass receipt names no commit resumes there, and is a COMMIT error where git tracks the plan", () => {
    const ignored = resume(scenario(ignorePlans, { stopAfter: "T0" }).root);
    expect(ignored.errors).toEqual([]);
    expect(ignored.resumeEligible).toBe(true);
    expect(ignored.nextTodo).toBe("T1");
    const tracked = resume(scenario(trackPlans, { stopAfter: "T0" }).root);
    expect(codes(tracked)).toEqual(["COMMIT"]);
    expect(commitErrors(tracked)).toEqual([noCommit(1, "T0")]);
    expect(tracked.resumeEligible).toBe(false);
    expect("planIgnored" in tracked).toBe(false);
    // A T0 receipt that names a commit is still checked against its after-state HEAD.
    const named = scenario(ignorePlans, { stopAfter: "T0" });
    named.record.receipts = receipts(named.baseline, [{ ...T0_PASS, commit: { sha: "f".repeat(40) } }]);
    writeBuild(named.root, named.record);
    expect(commitErrors(resume(named.root))).toEqual([`receipt 1: after-state HEAD is not the recorded commit ${"f".repeat(12)}`]);
  });

  test("another Commit: yes todo without a commit is a COMMIT error in both", () => {
    const ignored = resume(scenario(ignorePlans, { t1Commit: true, omitCommit: true }).root);
    expect(commitErrors(ignored)).toEqual([noCommit(2, "T1")]);
    expect(ignored.resumeEligible).toBe(false);
    const tracked = resume(scenario(trackPlans, { t1Commit: true, omitCommit: true }).root);
    expect(commitErrors(tracked)).toEqual([noCommit(1, "T0"), noCommit(2, "T1")]);
    expect(tracked.resumeEligible).toBe(false);
  });

  test("--todo prints the plan-directory line directly under the branch only there", () => {
    const root = makeProject();
    writePlan(root, planText(root));
    expect(cli(root, "--todo", "T1").stdout).not.toContain("Plan directory");
    ignorePlans(root);
    const ignored = cli(root, "--todo", "T1");
    expect(ignored.status).toBe(0);
    expect(ignored.stdout).toContain(`Branch: \`feat/fixture\`\n${LINE}\n\n### T1 — Add the greeting`);
    expect(ignored.stdout.split(LINE).length).toBe(2);
    writePlan(root, planText(root, { mutate: ONE_SLICE }));
    expect(cli(root, "--todo", "T1").stdout).toContain(`Branch: \`feat/fixture\`\n${LINE}\nSlice: S1 — greeting\n\n### T1`);
    git(root, "add", "-f", "--", DIR);
    expect(cli(root, "--todo", "T1").stdout).not.toContain("Plan directory");
  });

  test("in that build, a later todo commits its own file, the build resumes, and no commit holds a plan file", () => {
    const { root } = scenario(ignorePlans, { t1Commit: true });
    const result = resume(root);
    expect(result.errors).toEqual([]);
    expect(result.resumeEligible).toBe(true);
    expect(result.nextTodo).toBe("T2");
    const paths = git(root, "log", "--name-only", "--format=").toString().split("\n").filter(Boolean);
    expect(paths).toContain("src/app.ts");
    expect(paths.filter((p) => p.startsWith("docs/plans/"))).toEqual([]);
  });
});

describe("format 2", () => {
  test("format 1 evidence indexes, gate records, and build records are refused with one message", () => {
    const root = makeProject();
    writePlan(root, planText(root, { mutateIndex: (i) => (i.schemaVersion = 1) }));
    const plan = run(root);
    expect(plan.errors.some((e) => e.code === "FORMAT_1" && e.message === FORMAT_1_MESSAGE)).toBe(true);
    const root2 = makeProject();
    reviewedPlan(root2, { mutateGate: (g) => (g.schemaVersion = 1) });
    expect(codes(run(root2, ["--review"]))).toContain("FORMAT_1");
    const { root: root3, record } = buildScenario();
    writeBuild(root3, { ...record, schemaVersion: 1 });
    expect(codes(run(root3, ["--review", "--resume"]))).toContain("FORMAT_1");
  });

  test("a source citation needs no excerpt but needs a stamped sha256", () => {
    const root = makeProject();
    writePlan(root, planText(root));
    expect(run(root).errors).toEqual([]);
    writePlan(root, planText(root, { mutateIndex: (i) => ((i.citations as Record<string, unknown>[])[0].sha256 = "") }));
    expect(run(root).errors.some((e) => e.code === "CITATION" && e.message.includes("stamp-evidence.ts"))).toBe(true);
  });

  test("a todo needs a Strict field that names no or a known strict area", () => {
    const root = makeProject();
    writePlan(root, planText(root, { mutate: (t) => t.replace("- Do: add the flag.", "- Do: add the flag.\n- Strict: security, production.").replace(/(flag works; failure — unknown flag\.\n)- Strict: no\.\n/, "$1") }));
    expect(run(root).errors).toEqual([]);
    writePlan(root, planText(root, { mutate: (t) => t.replace(/(flag works; failure — unknown flag\.\n)- Strict: no\./, "$1- Strict: billing.") }));
    expect(run(root).errors.some((e) => e.code === "TODO" && e.message.includes("unknown strict area 'billing'"))).toBe(true);
    writePlan(root, planText(root, { mutate: (t) => t.replace(/(flag works; failure — unknown flag\.\n)- Strict: no\.\n/, "$1") }));
    expect(run(root).errors.some((e) => e.code === "TODO" && e.message.includes("T2 is missing '- Strict:'"))).toBe(true);
  });

  test("a pass receipt needs a passing acceptance check and one passing check per QA part that is not n/a", () => {
    const { root, record, baseline, after } = buildScenario();
    record.receipts = receipts(baseline, [
      { todo: "T0", event: "pass", after: "same", checks: [check("acceptance"), check("qa:happy")] },
      { todo: "T1", event: "pass", after: after as Ref, checks: [check("acceptance"), check("qa:happy")] },
    ]);
    writeBuild(root, record);
    const result = run(root, ["--review", "--resume"]);
    expect(result.errors.some((e) => e.code === "MISSING_CHECK" && e.message.includes("'qa:failure'"))).toBe(true);
    expect(result.resumeEligible).toBe(false);
  });

  test("a fix receipt follows the last todo, names a final gate, and needs passing checks", () => {
    const build = () => {
      const s = buildScenario();
      setBoxes(s.root, ["T0", "T1", "T2"]);
      return s;
    };
    const ok = build();
    ok.record.receipts = receipts(ok.baseline, [...ok.inputs.slice(0, 1), { todo: "T1", event: "pass", after: ok.after as Ref }, { todo: "T2", event: "pass", after: "same" }, { todo: "F4", event: "fix", after: "same", checks: [check("blocking:D1")] }]);
    writeBuild(ok.root, ok.record);
    const good = run(ok.root, ["--review", "--resume"]);
    expect(good.errors).toEqual([]);
    expect(good.resumeEligible).toBe(true);
    const early = build();
    early.record.receipts = receipts(early.baseline, [...early.inputs.slice(0, 1), { todo: "F4", event: "fix", after: "same", checks: [check("blocking:D1")] }]);
    writeBuild(early.root, early.record);
    expect(run(early.root, ["--review", "--resume"]).errors.some((e) => e.code === "RECEIPT_ORDER" && e.message.includes("before T1, T2 passed"))).toBe(true);
  });

  test("qaLabels and requiredCheckIds read labelled QA parts and skip n/a", () => {
    const parsed = parsePlan(planText(makeProject()));
    const t0 = parsed.todos.find((t) => t.id === "T0") as Todo;
    const t1 = parsed.todos.find((t) => t.id === "T1") as Todo;
    expect(qaLabels(t0)).toEqual(["happy"]);
    expect(requiredCheckIds(t1)).toEqual(["acceptance", "qa:happy", "qa:failure"]);
    expect(requiredCheckIds({ ...t1, fields: { ...t1.fields, "QA scenario": "open the page and see the list" } })).toEqual(["acceptance", "qa"]);
  });
});

describe("stamp-evidence", () => {
  const stamp = join(repo, "skills/planning/plan-review/scripts/stamp-evidence.ts");

  test("fills empty source hashes in split blocks, keeps one-line blocks on one line, and the plan then validates", () => {
    const root = makeProject();
    writePlan(root, planText(root));
    const index = evidenceIndex(root) as Record<string, Record<string, unknown>[]>;
    const filled = index.citations[1].sha256;
    index.citations[0].sha256 = "";
    delete index.citations[5].sha256;
    const blocks = [{ ...index, citations: index.citations.slice(0, 5) }, { citations: [index.citations[5]] }];
    write(root, EVIDENCE, `# Evidence index: Fixture plan\n\n\`\`\`json\n${JSON.stringify(blocks[0], null, 2)}\n\`\`\`\n\n\`\`\`json\n${JSON.stringify(blocks[1])}\n\`\`\`\n`);
    expect(codes(run(root))).toContain("CITATION");
    const p = spawnSync("bun", [stamp, PLAN, "--root", root], { encoding: "utf8" });
    expect(p.status).toBe(0);
    expect(p.stdout).toContain("stamped 2 citation(s): C1, C6");
    const after = read(root, EVIDENCE);
    expect(after).toContain(`{"citations":[{"id":"C6","kind":"source","path":"src/app.ts","startLine":5,"endLine":7,"sha256":"${sha(APP)}"}]}`);
    expect(after).toContain(filled as string);
    expect(run(root).errors).toEqual([]);
    const again = spawnSync("bun", [stamp, PLAN, "--root", root], { encoding: "utf8" });
    expect(again.stdout).toContain("stamped 0 citation(s)");
    expect(read(root, EVIDENCE)).toBe(after);
  });

  test("a missing or unsafe cited file stays empty and exits 1", () => {
    const root = makeProject();
    writePlan(
      root,
      planText(root, {
        mutateIndex: (i) => (i.citations as Record<string, unknown>[]).push({ id: "C7", kind: "source", path: "../outside.ts", startLine: 1, endLine: 1, sha256: "" }),
      }),
    );
    const p = spawnSync("bun", [stamp, PLAN, "--root", root], { encoding: "utf8" });
    expect(p.status).toBe(1);
    expect(p.stdout).toContain("unreadable: C7 (../outside.ts)");
  });

  test("a symlink loop reports a read error and leaves the index untouched", () => {
    const root = makeProject();
    symlinkSync("loop.ts", join(root, "src/loop.ts"));
    writePlan(
      root,
      planText(root, {
        mutateIndex: (i) => (i.citations as Record<string, unknown>[]).push({ id: "C7", kind: "source", path: "src/loop.ts", startLine: 1, endLine: 1, sha256: "" }),
      }),
    );
    const before = read(root, EVIDENCE);
    const p = spawnSync("bun", [stamp, PLAN, "--root", root], { encoding: "utf8" });
    expect(p.status).toBe(2);
    expect(p.stdout).toContain("ELOOP");
    expect(read(root, EVIDENCE)).toBe(before);
  });
});

describe("CLI", () => {
  function cli(script: string, args: string[]) {
    const p = spawnSync("bun", [script, ...args], { encoding: "utf8" });
    return { code: p.status, out: p.stdout, err: p.stderr };
  }

  test("--todo prints one todo with its gaps, dependencies, strict areas, and required checks", () => {
    const root = makeProject();
    writePlan(root, planText(root));
    const result = cli(rootCli, [PLAN, "--todo", "T2", "--root", root]);
    expect(result.code).toBe(0);
    expect(result.out).toContain("### T2 — Add the flag");
    expect(result.out).toContain("| G2 |");
    expect(result.out).toContain("Depends on: T1 — Add the greeting");
    expect(result.out).toContain("Strict areas: none");
    expect(result.out).toContain("`acceptance`, `qa:happy`, `qa:failure`");
    expect(result.out).not.toContain("### T1 — Add the greeting");
    expect(cli(rootCli, [PLAN, "--todo", "F3", "--root", root]).out).toContain("### F3 — Scenario QA");
    expect(cli(rootCli, [PLAN, "--todo", "T7", "--root", root]).code).toBe(2);
    expect(cli(rootCli, [PLAN, "--todo", "nope", "--root", root]).code).toBe(2);
  });

  test("--gate-skeleton covers every required target, and filling it in yields an eligible OKAY", () => {
    const root = makeProject();
    const text = planText(root, { status: "reviewed", reviewRound: 1 });
    writePlan(root, text);
    const result = cli(rootCli, [PLAN, "--gate-skeleton", "--root", root]);
    expect(result.code).toBe(0);
    const gate = JSON.parse(result.out);
    expect(gate.schemaVersion).toBe(2);
    expect(gate.round).toBe(2);
    expect(gate.planDigest).toBe(specOf(root, text));
    expect(gate.obligations.flatMap((o: Obligation) => o.targets).sort()).toEqual([...ALL_TARGETS].sort());
    expect(gate.obligations.find((o: Obligation) => o.targets.includes("T2.start")).targets).toEqual(["T2.start", "T2.acceptance", "T2.qa", "dep:T2:T1"]);
    writePlan(root, text.replace("review_round: 1", "review_round: 2"));
    gate.planDigest = specOf(root, read(root, PLAN));
    gate.evidence = [{ id: "P1", kind: "probe", command: "bun -e 'start(\"x\")'", inputs: "fixture", exit: 0, result: "registered:x", omissions: "none" }];
    for (const o of gate.obligations) Object.assign(o, { status: "verified", evidenceIds: ["C1"], observed: "traced" });
    for (const f of gate.flows) Object.assign(f, { status: "verified", counterexample: "empty config name", evidenceIds: ["P1"] });
    for (const c of Object.values(gate.checks) as Record<string, unknown>[]) Object.assign(c, { status: "verified", evidenceIds: ["C1"], observed: "done" });
    gate.verdict = "OKAY";
    writeGate(root, gate);
    writeReviews(root, historyTable([[2, "OKAY", 0]]), [renderRound(gate)]);
    const review = run(root, ["--review"]);
    expect(review.errors).toEqual([]);
    expect(review.gateEligible).toBe(true);
  });

  test("--help exits 0 and lists every flag", () => {
    const result = cli(rootCli, ["--help"]);
    expect(result.code).toBe(0);
    for (const flag of ["--review", "--resume", "--root", "--json", "--help", "--init", "--grammar"]) expect(result.out).toContain(flag);
  });

  test("bun run validate-plan --help works from the repository", () => {
    const p = spawnSync("bun", ["run", "validate-plan", "--help"], { cwd: repo, encoding: "utf8" });
    expect(p.status).toBe(0);
    expect(p.stdout).toContain("--resume");
  });

  test("invalid arguments and unreadable plans exit 2", () => {
    expect(cli(rootCli, ["plan.md", "--resume"]).code).toBe(2);
    expect(cli(rootCli, []).code).toBe(2);
    expect(cli(rootCli, ["--bogus", "plan.md"]).code).toBe(2);
    expect(cli(rootCli, ["does-not-exist.md", "--root", tempDir()]).code).toBe(2);
  });

  test("text output uses ERROR[CODE] file:line findings and exits 1 on errors", () => {
    const root = makeProject();
    writePlan(root, planText(root, { mutateIndex: (i) => ((i.citations as Record<string, unknown>[])[0].excerpt = "nope") }));
    const result = cli(rootCli, [PLAN, "--root", root]);
    expect(result.code).toBe(1);
    expect(result.out).toMatch(new RegExp(`ERROR\\[EXCERPT\\] ${EVIDENCE.replace(/\//g, "\\/")}:\\d+ `));
  });

  test("a detached copy of the bundled script reports the same JSON as the root entry point", () => {
    const root = makeProject();
    reviewedPlan(root);
    const detached = join(tempDir(), "validate-plan.ts");
    copyFileSync(bundled, detached);
    const a = cli(rootCli, [PLAN, "--review", "--json", "--root", root]);
    const b = cli(detached, [PLAN, "--review", "--json", "--root", root]);
    expect(a.code).toBe(0);
    expect(b.code).toBe(0);
    expect(JSON.parse(b.out)).toEqual(JSON.parse(a.out));
    expect(JSON.parse(a.out).gateEligible).toBe(true);
    expect(readFileSync(detached, "utf8")).not.toContain("../../../../scripts");
    expect(dirname(detached)).not.toContain(repo);
    expect(existsSync(detached)).toBe(true);
  });
});

test("wave state distinguishes a missing file from an unreadable path", () => {
  const root = tempDir();
  expect(readWaveState(root)).toBeNull();
  symlinkSync("wave", join(root, "wave"));
  expect(() => readWaveState(root)).toThrow("ELOOP");
});

describe("skeleton and grammar commands", () => {
  const ARGS = ["--title", "Demo plan", "--slug", "demo", "--request", "Add a demo.", "--intent", "change", "--tier", "standard", "--branch", "feat/demo", "--date", "2026-09-29"];
  const DEMO = "2026-09-29-demo";
  const specRel = (stem: string) => `docs/plans/${stem}/${stem}.md`;
  const evidenceRel = (stem: string) => `docs/plans/${stem}/${stem}.evidence-index.md`;
  const cli = (...args: string[]) => spawnSync("bun", [rootCli, ...args], { encoding: "utf8", env: { ...process.env, TZ: Intl.DateTimeFormat().resolvedOptions().timeZone } });
  const init = (root: string, ...args: string[]) => cli("--init", ...args, "--root", root);
  /** ARGS with the value after `flag` replaced, or without `flag` and its value. */
  const withValue = (flag: string, value: string) => ARGS.map((a, i) => (ARGS[i - 1] === flag ? value : a));
  const without = (flag: string) => ARGS.filter((_, i) => ARGS[i] !== flag && ARGS[i - 1] !== flag);
  /** Every entry under a directory, the Git directory left out, with the bytes of each file and the target of each link. */
  const tree = (root: string, rel = ""): string[] =>
    readdirSync(join(root, rel), { withFileTypes: true })
      .filter((e) => !(rel === "" && e.name === ".git"))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .flatMap((e) => {
        const path = rel === "" ? e.name : `${rel}/${e.name}`;
        if (e.isSymbolicLink()) return [`${path} -> ${readlinkSync(join(root, path))}`];
        if (e.isDirectory()) return [`${path}/`, ...tree(root, path)];
        return [`${path} ${sha(readFileSync(join(root, path)))}`];
      });
  const baselineOf = (evidence: string) => JSON.parse(evidence.split("```json\n")[1].split("\n```")[0]).baseline;
  const localToday = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const SKELETON_ERRORS = ["FLOW", "QUESTIONS", "QUESTIONS"];

  test("--init with the six required values creates the directory and the two files, prints the spec path, and exits 0", () => {
    const root = tempDir();
    const days = [localToday()];
    const p = init(root, "--title", "Demo\n  plan", "--slug", "demo", "--request", 'Add a "demo"\n\tthing.', "--intent", "change", "--tier", "standard", "--branch", "feat/demo");
    days.push(localToday());
    expect(p.status).toBe(0);
    const stem = days.map((day) => `${day}-demo`).find((s) => p.stdout === `${specRel(s)}\n`) as string;
    expect(stem).toBeDefined();
    expect(tree(root)).toEqual(["docs/", "docs/plans/", `docs/plans/${stem}/`, expect.stringMatching(new RegExp(`^docs/plans/${stem}/${stem}\\.evidence-index\\.md `)), expect.stringMatching(new RegExp(`^docs/plans/${stem}/${stem}\\.md `))]);
    const head = read(root, specRel(stem)).split("\n").slice(0, 13);
    expect(head).toEqual(["---", "title: Demo plan", `request: "Add a 'demo' thing."`, "source: chat", `date: ${stem.slice(0, 10)}`, "status: draft", "tier: standard", "intent: change", "branch: feat/demo", "ui: no", "review: optional", "review_round: 0", "---"]);
    const other = tempDir();
    expect(init(other, ...withValue("--tier", "architecture"), "--source", "ticket:ABC-1", "--ui", "yes").status).toBe(0);
    const front = parsePlan(read(other, specRel(DEMO))).frontmatter;
    expect([front.date, front.source, front.ui, front.tier, front.review]).toEqual(["2026-09-29", "ticket:ABC-1", "yes", "architecture", "required"]);
  });

  test("the validator's errors on that skeleton are two QUESTIONS errors and one FLOW error", () => {
    const root = makeProject();
    expect(init(root, ...ARGS).status).toBe(0);
    const result = validatePlan(specRel(DEMO), { root });
    expect(codes(result).sort()).toEqual(SKELETON_ERRORS);
    expect(result.errors.filter((e) => e.code === "QUESTIONS").map((e) => e.message)).toEqual(["'### Product' is empty", "'### Technical' is empty"]);
    expect(result.errors.find((e) => e.code === "FLOW")?.file).toBe(evidenceRel(DEMO));
    expect(result.gaps).toEqual([]);
  });

  test("set to planned, the skeleton reports PLACEHOLDER and TODO errors: the template cannot pass", () => {
    const root = makeProject();
    expect(init(root, ...ARGS).status).toBe(0);
    write(root, specRel(DEMO), read(root, specRel(DEMO)).replace("\nstatus: draft\n", "\nstatus: planned\n"));
    const result = validatePlan(specRel(DEMO), { root });
    expect(codes(result)).toContain("PLACEHOLDER");
    const todo = result.errors.filter((e) => e.code === "TODO").map((e) => e.message);
    for (const field of TODO_FIELDS) expect(todo).toContain(`T1 is missing '- ${field}:'`);
    expect(todo.filter((m) => m.startsWith("T0 "))).toEqual([]);
  });

  test("the spec holds the validator's sections and Scope subsections in order, the gates, the template, and a T0 with the stem and the slug", () => {
    const root = tempDir();
    expect(init(root, ...ARGS).status).toBe(0);
    const text = read(root, specRel(DEMO));
    const parsed = parsePlan(text);
    expect(parsed.sections.map((s) => s.title)).toEqual([SECTIONS[0], "Behavior", ...SECTIONS.slice(1)]);
    const scope = text.slice(text.indexOf("\n## Scope\n"), text.indexOf("\n## Research\n")).split("\n");
    expect(scope.filter((l) => l.startsWith("### ")).map((l) => l.slice(4))).toEqual([...SCOPE_SUBSECTIONS]);
    expect(text).toContain("## Questions\n\n### Product\n\n<!-- todo: product -->\n\n### Technical\n\n<!-- todo: technical -->\n");
    expect(parsed.finals.map((f) => [f.id, f.box])).toEqual([
      ["F1", "Open"],
      ["F2", "Open"],
      ["F3", "Open"],
      ["F4", "Open"],
    ]);
    expect(parsed.todos.map((t) => [t.id, t.title, t.box])).toEqual([
      ["T0", "Copy the plan into the project", "Open"],
      ["T1", "Title", "Open"],
    ]);
    const t0 = parsed.todos[0];
    expect(Object.keys(t0.fields)).toEqual([...TODO_FIELDS]);
    expect(t0.fields.Acceptance).toBe(`\`test -f ${specRel(DEMO)}\` exits 0`);
    expect(t0.fields.Commit).toBe("yes — `docs(plans): add demo plan`");
    const template = text.slice(text.indexOf("### T1 — Title\n"), text.indexOf("\n## Final verification wave\n")).trim().split("\n").slice(2);
    expect(template).toEqual(["- [ ] Open", ...TODO_FIELDS.flatMap((f) => (f === "Closes gap" ? [f, "Serves"] : [f])).map((f) => `- ${f}:`)]);
    expect(text).toEndWith("| Gap | Closed by | Proof |\n| --- | --- | --- |\n\n<!-- todo: success criteria -->\n");
  });

  test("a second call with the same slug creates a directory that ends in -2 and leaves the first byte-identical", () => {
    const root = tempDir();
    expect(init(root, ...ARGS).stdout).toBe(`${specRel(DEMO)}\n`);
    const first = tree(root);
    const again = init(root, ...ARGS);
    expect(again.status).toBe(0);
    expect(again.stdout).toBe(`${specRel(`${DEMO}-2`)}\n`);
    expect(tree(root).filter((e) => !e.startsWith(`docs/plans/${DEMO}-2/`))).toEqual(first);
    const second = read(root, specRel(`${DEMO}-2`));
    expect(second).toContain(`[Evidence index](${DEMO}-2.evidence-index.md)`);
    expect(second).toContain(`- Acceptance: \`test -f ${specRel(`${DEMO}-2`)}\` exits 0`);
    expect(second).toContain("- Commit: yes — `docs(plans): add demo plan`");
    expect(codes(validatePlan(specRel(`${DEMO}-2`), { root })).sort()).toEqual(SKELETON_ERRORS);
    // A name is taken by any kind of entry: a file, and a symlink to nothing.
    write(root, `docs/plans/${DEMO}-3`, "a file\n");
    symlinkSync("missing", join(root, `docs/plans/${DEMO}-4`));
    const taken = tree(root);
    expect(init(root, ...ARGS).stdout).toBe(`${specRel(`${DEMO}-5`)}\n`);
    expect(tree(root).filter((e) => !e.startsWith(`docs/plans/${DEMO}-5/`))).toEqual(taken);
    expect(readdirSync(join(root, "docs/plans")).filter((name) => name.startsWith("."))).toEqual([]);
  });

  test("in a git repository the baseline holds the HEAD revision and the dirty paths; outside git it holds nonGit", () => {
    const root = makeProject();
    write(root, "README.md", "# Fixture\n\nChanged.\n");
    write(root, "notes.txt", "untracked\n");
    expect(init(root, ...ARGS).status).toBe(0);
    const inGit = baselineOf(read(root, evidenceRel(DEMO)));
    expect(inGit.revision).toBe(git(root, "rev-parse", "HEAD").toString().trim());
    expect([...inGit.dirty].sort()).toEqual(["README.md", "notes.txt"]);
    expect(inGit.checks).toEqual([]);
    expect("nonGit" in inGit).toBe(false);
    const outside = tempDir();
    write(outside, "notes.txt", "untracked\n");
    expect(init(outside, ...ARGS).status).toBe(0);
    expect(baselineOf(read(outside, evidenceRel(DEMO)))).toEqual({ nonGit: true, dirty: [], checks: [] });
    expect(codes(validatePlan(specRel(DEMO), { root: outside })).sort()).toEqual(SKELETON_ERRORS);
  });

  test("a slug with a slash or dots, a missing required flag, an unknown tier, and a combination with --json each exit 2 and create nothing", () => {
    const root = tempDir();
    const cases: [string[], string][] = [
      [withValue("--slug", "../x"), "--slug"],
      [withValue("--slug", "a/b"), "--slug"],
      [withValue("--slug", "a.b"), "--slug"],
      [without("--slug"), "--slug"],
      [without("--branch"), "--branch"],
      [withValue("--tier", "huge"), "--tier"],
      [[...ARGS, "--json"], "--json"],
      [withValue("--title", " \n "), "--title"],
      [withValue("--branch", "feat/a b"), "--branch"],
      [withValue("--date", "today"), "--date"],
      [[...ARGS, "--grammar"], "--grammar"],
      [[...ARGS, "--slug", "other"], "--slug"],
      [[...ARGS, "plan.md"], "plan path"],
      [[...ARGS, "--bogus"], "--bogus"],
    ];
    for (const [args, named] of cases) {
      const p = init(root, ...args);
      expect([p.status, p.stdout.trimEnd().split("\n").length, p.stdout.startsWith("error: ")]).toEqual([2, 1, true]);
      expect(p.stdout).toContain(named);
    }
    const stray = cli("--title", "Demo plan", "--root", root);
    expect([stray.status, stray.stdout.trimEnd()]).toEqual([2, "error: --title needs --init"]);
    expect(tree(root)).toEqual([]);
  });

  test("a docs/plans that is a symlink to a directory outside the root exits 2 and writes nothing there", () => {
    const outside = tempDir();
    const root = tempDir();
    mkdirSync(join(root, "docs"));
    symlinkSync(outside, join(root, "docs/plans"));
    const p = init(root, ...ARGS);
    expect([p.status, p.stdout.trimEnd()]).toEqual([2, "error: docs/plans resolves outside the root"]);
    const viaDocs = tempDir();
    symlinkSync(outside, join(viaDocs, "docs"));
    expect(init(viaDocs, ...ARGS).stdout.trimEnd()).toBe("error: docs resolves outside the root");
    expect(readdirSync(outside)).toEqual([]);
    // A symlink that stays inside the root is followed.
    const inside = tempDir();
    mkdirSync(join(inside, "docs"));
    mkdirSync(join(inside, "kept"));
    symlinkSync("../kept", join(inside, "docs/plans"));
    expect(init(inside, ...ARGS).stdout).toBe(`${specRel(DEMO)}\n`);
    expect(readdirSync(join(inside, "kept", DEMO)).sort()).toEqual([`${DEMO}.evidence-index.md`, `${DEMO}.md`]);
  });

  test("--grammar prints the Plan grammar and Field caps sections of the contract as they stand", () => {
    const contract = readFileSync(join(repo, "skills/planning/plan-review/references/validator-contract.md"), "utf8");
    const start = contract.indexOf("\n## Plan grammar\n") + 1;
    const end = contract.indexOf("\n## ", contract.indexOf("\n## Field caps\n") + 1) + 1;
    for (const script of [rootCli, bundled]) {
      const p = spawnSync("bun", [script, "--grammar"], { encoding: "utf8" });
      expect(p.status).toBe(0);
      expect(p.stdout.split("\n")[0]).toBe("## Plan grammar");
      expect(p.stdout).toContain("\n## Field caps\n");
      expect(p.stdout).toContain("\n| Todo `Do` | 150 words | 300 |\n");
      expect(p.stdout.split("\n")).not.toContain("## Evidence index");
      expect(p.stdout).toBe(`${contract.slice(start, end).trimEnd()}\n`);
    }
    for (const extra of [["--root", "."], ["plan.md"], ["--json"], ["--todo", "T1"]]) {
      const p = cli("--grammar", ...extra);
      expect([p.status, p.stdout.trimEnd().split("\n").length, p.stdout.startsWith("error: ")]).toEqual([2, 1, true]);
    }
  });

  test("a copy of the script alone exits 2 for --grammar and still validates a plan", () => {
    const dir = join(tempDir(), "scripts");
    mkdirSync(dir);
    const alone = join(dir, "validate-plan.ts");
    copyFileSync(bundled, alone);
    const grammar = spawnSync("bun", [alone, "--grammar"], { encoding: "utf8" });
    expect(grammar.status).toBe(2);
    expect(grammar.stdout).toStartWith("error: cannot read ");
    const root = makeProject();
    writePlan(root, planText(root));
    const checked = spawnSync("bun", [alone, PLAN, "--root", root, "--json"], { encoding: "utf8" });
    expect(checked.status).toBe(0);
    expect(JSON.parse(checked.stdout).errors).toEqual([]);
  });

  test("--help lists --init and --grammar", () => {
    const p = cli("--help");
    expect(p.status).toBe(0);
    expect(p.stdout).toContain("validate-plan --init --title <title> --slug <slug> --request <text>");
    expect(p.stdout).toContain("validate-plan --grammar\n");
    for (const flag of ["--init", "--grammar", "--title", "--slug", "--request", "--intent", "--tier", "--branch", "--source", "--date", "--ui"]) expect(p.stdout).toContain(flag);
  });
});

describe("Design subsections", () => {
  /** `--todo T2` on the fixture plan, as the validator printed it before it printed Design subsections. */
  const BEFORE_T2 = [
    "# Fixture plan: T2 — Add the flag",
    "",
    "Branch: `feat/fixture`",
    "",
    "### T2 — Add the flag",
    "",
    "- [ ] Open",
    "- Do: add the flag.",
    "- Must not: change register.",
    "- Closes gap: G2.",
    "- Depends on: T1.",
    "- References: `src/cli.ts:1-2`, `src/app.ts:5-7`, `src/new.ts`.",
    "- Acceptance: `bun test` passes.",
    "- QA scenario: happy — flag works; failure — unknown flag.",
    "- Strict: no.",
    "- Commit: no.",
    "",
    "Gaps it closes:",
    "",
    "| G2 | `src/cli.ts:1` and `:2` — the CLI calls start | No flag |",
    "",
    "Depends on: T1 — Add the greeting",
    "",
    "Strict areas: none",
    "Checks its pass receipt must record: `acceptance`, `qa:happy`, `qa:failure`",
    "",
    "Must have and must not have (whole plan):",
    "",
    "- MH1: A greeting.",
    "- MH2: A flag.",
    "- MN1: No network access.",
  ].join("\n");
  const CHECKS = "Checks its pass receipt must record: `acceptance`, `qa:happy`, `qa:failure`";
  const MUST = "Must have and must not have (whole plan):";
  const DIAGRAM = "Diagram: omitted — a two-file change.\n";
  /** A subsection with a deeper heading inside it. */
  const GREETING = ["### Greeting format", "", "The greeting is `hello <name>`.", "", "#### Empty name", "", "An empty name greets `hello`.", ""];
  /** A subsection with a fenced heading inside it, and two blank lines at its end. */
  const FLAG = ["### Flag parsing", "", "```text", "### Not a subsection", "```", "", "The flag is `--greet`, and it takes no value.", "", ""];
  /** GREETING and FLAG as `--todo` prints them, without trailing blank lines. */
  const GREETING_OUT = GREETING.slice(0, -1);
  const FLAG_OUT = FLAG.slice(0, -2);
  /** The fixture plan with these lines after the Design diagram line, and each [from, to] replacement applied. */
  const designPlan = (design: string[], ...swaps: [string, string][]): string => {
    const root = makeProject();
    let text = planText(root).replace(DIAGRAM, `${DIAGRAM}\n${design.join("\n")}`);
    for (const [from, to] of swaps) text = text.replace(from, to);
    writePlan(root, text);
    return root;
  };
  const brief = (root: string, id: string): string => {
    const p = spawnSync("bun", [rootCli, PLAN, "--todo", id, "--root", root], { encoding: "utf8" });
    expect(p.status).toBe(0);
    return p.stdout;
  };
  const headers = (out: string): string[] => out.split("\n").filter((l) => l.startsWith("Design — "));

  test("a todo that names one subsection gets that subsection and no other", () => {
    const root = designPlan([...GREETING, ...FLAG], ["- Do: change start.", '- Do: change start as "Greeting format" in Design says.']);
    const out = brief(root, "T1");
    expect(out).toContain([CHECKS, "", "Design — Greeting format:", "", ...GREETING_OUT, "", MUST, ""].join("\n"));
    expect(headers(out)).toEqual(["Design — Greeting format:"]);
    expect(out).not.toContain("Flag parsing");
  });

  test("a todo that names two gets both, in document order, each once", () => {
    const root = designPlan([...GREETING, ...FLAG], ["- Do: add the flag.", "- Do: add the flag as Flag parsing says, keep the Greeting format, and test the flag parsing."]);
    const out = brief(root, "T2");
    expect(out).toContain([CHECKS, "", "Design — Greeting format:", "", ...GREETING_OUT, "", "Design — Flag parsing:", "", ...FLAG_OUT, "", MUST, ""].join("\n"));
    expect(headers(out)).toEqual(["Design — Greeting format:", "Design — Flag parsing:"]);
  });

  test("a todo that names none gets the output it had before, byte for byte", () => {
    const root = designPlan([...GREETING, ...FLAG]);
    expect(brief(root, "T2")).toBe(`${BEFORE_T2}\n`);
    const plain = makeProject();
    writePlan(plain, planText(plain));
    for (const id of ["T0", "T1", "F1", "F2", "F3", "F4"]) expect(brief(root, id)).toBe(brief(plain, id));
  });

  test("a title written inside backticks, or in another letter case, still matches", () => {
    const ticked = ["### The `--greet` flag", "", "It takes no value.", ""];
    const root = designPlan([...GREETING, ...ticked], ["- Do: change start.", "- Do: change start as `GREETING   Format` says."], ["- Do: add the flag.", "- Do: add the --GREET flag."]);
    const t1 = brief(root, "T1");
    expect(t1).toContain(["", "Design — Greeting format:", "", ...GREETING_OUT, ""].join("\n"));
    expect(headers(t1)).toEqual(["Design — Greeting format:"]);
    const t2 = brief(root, "T2");
    expect(t2).toContain(["", "Design — The `--greet` flag:", "", ...ticked.slice(0, -1), "", MUST].join("\n"));
    expect(headers(t2)).toEqual(["Design — The `--greet` flag:"]);
  });

  test("a title that is only part of a longer word does not match", () => {
    const root = designPlan(["### Greet", "", "Say hello.", "", "### Flag", "", "One flag.", ""], ["- Do: change start.", "- Do: change start; greet2, 2greet, and égreet are ids."]);
    // T1 says greeting, greets, greet2, 2greet, and égreet, and never greet alone.
    expect(headers(brief(root, "T1"))).toEqual([]);
    // T2 says flag between a space and a full stop.
    const t2 = brief(root, "T2");
    expect(headers(t2)).toEqual(["Design — Flag:"]);
    expect(t2).toContain(["", "Design — Flag:", "", "### Flag", "", "One flag.", "", MUST].join("\n"));
  });

  test("a final gate that names a subsection gets it, and so does the UI QA block", () => {
    const ui = "### Automated UI QA\n\n- [ ] Open\n- Do: open the page as the Greeting format says.\n\n";
    const root = designPlan([...GREETING, ...FLAG], ["- Do: run scenarios.", "- Do: run scenarios as Flag parsing says."], ["## Success criteria", `${ui}## Success criteria`]);
    const f3 = brief(root, "F3");
    expect(f3).toContain(["### F3 — Scenario QA", "", "- [ ] Open", "- Do: run scenarios as Flag parsing says.", "", "Design — Flag parsing:", "", ...FLAG_OUT, "", MUST, ""].join("\n"));
    expect(headers(f3)).toEqual(["Design — Flag parsing:"]);
    const block = brief(root, "UI");
    expect(block).toContain(["- Do: open the page as the Greeting format says.", "", "Design — Greeting format:", "", ...GREETING_OUT, "", MUST, ""].join("\n"));
    expect(headers(block)).toEqual(["Design — Greeting format:"]);
    expect(headers(brief(root, "F1"))).toEqual([]);
  });

  test("a plan with no subsection under Design is unchanged", () => {
    const plain = makeProject();
    writePlan(plain, planText(plain));
    expect(brief(plain, "T2")).toBe(`${BEFORE_T2}\n`);
    // A fenced heading and a deeper heading are no subsections, though T2 says flag.
    const other = designPlan(["```markdown", "### Flag", "```", "", "#### Flag", "", "The flag is `--greet`.", ""]);
    expect(brief(other, "T2")).toBe(`${BEFORE_T2}\n`);
    const none = makeProject();
    writePlan(none, planText(none).replace(`## Design\n\n${DIAGRAM}\n`, ""));
    expect(read(none, PLAN)).not.toContain("## Design");
    expect(brief(none, "T2")).toBe(`${BEFORE_T2}\n`);
  });
});

describe("todo brief assumptions", () => {
  const HEADING = "Assumptions (whole plan):";
  const MUST = "Must have and must not have (whole plan):";
  const brief = (root: string, id: string): string => {
    const p = spawnSync("bun", [rootCli, PLAN, "--todo", id, "--root", root], { encoding: "utf8" });
    expect(p.status).toBe(0);
    return p.stdout;
  };
  /** The fixture plan with these lines as a Scope subsection before Must have. */
  const assumptionPlan = (lines: string[]): string => {
    const root = makeProject();
    writePlan(root, planText(root).replace("### Must have\n", `### Assumptions\n\n${lines.join("\n")}\n\n### Must have\n`));
    return root;
  };

  test("--todo prints the assumptions before the Must have lines", () => {
    const root = assumptionPlan(["- A1: the disk does not fill"]);
    expect(read(root, PLAN)).toContain("### Assumptions\n\n- A1: the disk does not fill\n");
    const out = brief(root, "T1");
    expect(out).toContain(["", HEADING, "", "- A1: the disk does not fill", "", MUST, ""].join("\n"));
    expect(out.indexOf(HEADING)).toBeLessThan(out.indexOf(MUST));
    for (const id of ["T0", "T2", "F3"]) expect(brief(root, id)).toContain(`${HEADING}\n\n- A1: the disk does not fill\n\n${MUST}`);
  });

  test("assumptions print only their bullets, and a fenced bullet is none", () => {
    const root = assumptionPlan(["The owner holds these.", "", "- A1: the disk does not fill", "- A2: the clock is right", "", "```text", "- A3: fenced", "```"]);
    const out = brief(root, "T1");
    expect(out).toContain([HEADING, "", "- A1: the disk does not fill", "- A2: the clock is right", "", MUST].join("\n"));
    expect(out).not.toContain("The owner holds these.");
    expect(out).not.toContain("A3");
  });

  test("a plan without assumptions prints neither the heading nor the line", () => {
    const withOne = assumptionPlan(["- A1: the disk does not fill"]);
    const plain = makeProject();
    writePlan(plain, planText(plain));
    expect(read(plain, PLAN)).not.toContain("### Assumptions");
    for (const id of ["T0", "T1", "T2", "F1", "F4"]) {
      const out = brief(plain, id);
      expect(out).not.toContain(HEADING);
      expect(out).not.toContain("A1: the disk does not fill");
      // The only difference the subsection makes is its own block.
      expect(brief(withOne, id).replace(`\n${HEADING}\n\n- A1: the disk does not fill\n`, "")).toBe(out);
    }
  });
});

describe("record-receipt", () => {
  const RECORD = join(repo, "skills/planning/plan-builder/scripts/record-receipt.ts");
  const RUN = ".git/silly-skills/plan-builds/run";
  /** One --check argument for a check that ran `bun test` and exited 0, with any field replaced or added. */
  const arg = (id: string, more: Record<string, unknown> = {}): string[] => ["--check", JSON.stringify({ id, command: "bun test", exit: 0, ...more })];
  /** The checks T1 and T2 need: each has a happy and a failure QA part. */
  const CHECKS = ["acceptance", "qa:happy", "qa:failure"].flatMap((id) => arg(id));
  const NOTE = (text: string): string[] => ["--note", text];
  /** T1's edit, as the build fixture makes it. */
  const editT1 = (root: string): void => writeFileSync(join(root, "src/app.ts"), APP.replace("return register(config);", "return register(`hello ${config}`);"));
  /** Two slices: S1 ends with T1, and S2 holds T2. */
  const SLICES = (t: string): string => t.replace("- Wave 1: T1\n- Wave 2: T2 — needs T1\n", "- Slice S1 — greeting. Independent test: `bun test` greets a configured name.\n- Wave 1: T1\n- Slice S2 — flag. Independent test: the CLI accepts the flag.\n- Wave 2: T2 — needs T1\n");
  /** T0 with `Commit: yes`, as a 2.1.0 writer leaves it. */
  const T0_COMMIT = (t: string): string => t.replace("- QA scenario: happy — the file exists; failure — n/a.\n- Strict: no.\n- Commit: no.", "- QA scenario: happy — the file exists; failure — n/a.\n- Strict: no.\n- Commit: yes — `docs(plans): add fixture plan`.");
  const ignorePlans = (root: string): void => {
    write(root, ".gitignore", "/docs/plans/\n");
    git(root, "add", ".gitignore");
    git(root, "commit", "-q", "-m", "ignore plans");
  };
  const trackPlans = (root: string): void => {
    git(root, "add", "--", DIR);
    git(root, "commit", "-q", "-m", "docs(plans): add fixture plan");
  };
  const obligation = (targets: string[]): Obligation[] => [{ id: "O1", targets, evidenceIds: ["C1", "P1"], observed: "traced", plannedQa: "Q1", status: "verified" }];

  /** Runs the command for a todo or gate; an amend takes no --todo, so its `todo` is the plan. */
  const call = (root: string, todo: string, event: string, ...more: string[]) => {
    const target = event === "amend" ? [] : ["--todo", todo];
    const p = spawnSync("bun", [RECORD, PLAN, "--root", root, ...target, "--event", event, ...more], { encoding: "utf8" });
    return { code: p.status, out: `${p.stdout}${p.stderr}`.trim() };
  };
  /** The receipts of the build file, read without the validator. */
  const recorded = (root: string) => [...read(root, BUILD).matchAll(/```json\n([\s\S]*?)\n```/g)].flatMap((m) => JSON.parse(m[1]).receipts ?? []);
  /** What a refused call leaves as it was: the bytes of the spec and the build file, and the entries of the run directory. */
  const untouched = (root: string) => ({ plan: sha(readFileSync(join(root, PLAN))), build: sha(readFileSync(join(root, BUILD))), run: readdirSync(join(root, RUN)).sort() });
  /** Runs the command, expects one refusal line that changed nothing, and returns the line. */
  const refused = (root: string, todo: string, event: string, ...more: string[]): string => {
    const before = untouched(root);
    const result = call(root, todo, event, ...more);
    expect(result.code).toBe(1);
    expect(result.out).toMatch(new RegExp(`^RECEIPT: REFUSED ${todo} ${event}; [^\\n]+$`));
    expect(untouched(root)).toEqual(before);
    return result.out;
  };
  const resume = (root: string) => run(root, ["--review", "--resume"]);
  /** The codes the validator's resume check reports when the fixture's own receipt writer appends `input` after `inputs`. The build file is restored. */
  const orderCodes = (s: ReturnType<typeof buildScenario>, inputs: ReceiptInput[], input: ReceiptInput): string[] => {
    const original = read(s.root, BUILD);
    writeBuild(s.root, { ...s.record, receipts: receipts(s.baseline, [...inputs, input]) });
    const found = codes(resume(s.root));
    write(s.root, BUILD, original);
    return found;
  };
  /** T2's edit: the CLI gains the flag. */
  const editT2 = (root: string): void => writeFileSync(join(root, "src/cli.ts"), `${CLI}// --greet\n`);
  /** T2's Do gains a help text: a change to an open todo. */
  const T2_HELP = (t: string): string => t.replace("- Do: add the flag.", "- Do: add the flag and its help text.");
  /** T1's Do changes: a change a built todo may not take. */
  const T1_DO = (t: string): string => t.replace("- Do: change start.", "- Do: change start and register.");
  /** A new todo, T3, after T2 in a wave of its own. */
  const ADD_T3 = (t: string): string =>
    t
      .replace("- Wave 2: T2 — needs T1\n", "- Wave 2: T2 — needs T1\n- Wave 3: T3 — needs T2\n")
      .replace(
        "\n## Final verification wave",
        [
          "\n### T3 — Print the help text",
          "",
          "- [ ] Open",
          "- Do: print the help text of the flag.",
          "- Must not: change register.",
          "- Closes gap: G2.",
          "- Depends on: T2.",
          "- References: `src/cli.ts:1-2`.",
          "- Acceptance: `bun test` passes.",
          "- QA scenario: happy — the help prints; failure — an unknown topic.",
          "- Strict: no.",
          "- Commit: no.",
          "",
          "## Final verification wave",
        ].join("\n"),
      );
  /** The review targets of the plan with T3. */
  const T3_TARGETS = [...ALL_TARGETS, "T3.start", "T3.acceptance", "T3.qa", "dep:T3:T2"];
  /** A plan with `ui: yes`, whose last gate is the Automated UI QA todo. */
  const UI_QA = (t: string): string => t.replace("ui: no", "ui: yes").replace("- Do: compare the diff.\n", "- Do: compare the diff.\n\n### Automated UI QA\n\n- [ ] Open\n- Do: open the start page at 375 and 1280 pixels and save a screenshot of each.\n");
  /** The coordinator's plan-only commit of a plan change. */
  const commitPlan = (root: string): void => {
    git(root, "add", "--", DIR);
    git(root, "commit", "-q", "-m", "docs(plans): amend fixture plan");
  };
  const AMEND = [...NOTE("T2 also prints its help text"), "--commit", "HEAD"];
  /** A build ready for its plan change: T0 and T1 passed with their digests, and an OKAY round 2 on a changed T2 is committed. */
  const readyToAmend = (): Scenario => {
    const s = digestedScenario();
    reviewChange(s.root, T2_HELP);
    commitPlan(s.root);
    return s;
  };
  /** The box under each todo or gate heading, as Open or Done. */
  const boxes = (root: string, ids: string[]): string[] => ids.map((id) => new RegExp(`\\n### ${id} — [^\\n]+\\n\\n- \\[[ x]\\] (Open|Done)\\n`).exec(read(root, PLAN))?.[1] ?? "none");
  const manifestOf = (root: string, ref: { snapshot: string }) => JSON.parse(read(root, `.git/${ref.snapshot}/manifest.json`));
  const slopCheck = (observed: string) => ({ id: "slop", command: "slop-scan", exit: 0, expectedExit: 0, passed: true, observed });
  const lastCheck = (r: { checks: { id: string; observed?: string }[] }) => r.checks[r.checks.length - 1];
  /** Hand-built receipts as record-receipt writes them, each pass and fix with its slop check, so the scan's --build form reads them. */
  const scanned = (inputs: ReceiptInput[]): ReceiptInput[] => inputs.map((i) => (i.event === "pass" || i.event === "fix" ? { ...i, checks: [...(i.checks ?? PASSING), slopCheck("clean; 0 changed lines, 0 files")] } : i));
  /** A narrating comment the scan reports as one hit. */
  const addHit = (root: string): void => writeFileSync(join(root, "src/app.ts"), `${read(root, "src/app.ts")}// Added validation\n`);
  const SCAN = join(repo, "skills/planning/plan-builder/scripts/slop-scan.ts");
  const buildScan = (root: string): string[] => spawnSync("bun", [SCAN, PLAN, "--root", root, "--build"], { encoding: "utf8" }).stdout.split("\n");

  test("record-receipt records a pass", () => {
    const { root } = buildScenario({ stopAfter: "T0" });
    editT1(root);
    expect(call(root, "T1", "pass", ...CHECKS)).toEqual({ code: 0, out: "RECEIPT: T1 pass seq 2; resumeEligible true; next T2" });
    const [t0, t1] = recorded(root);
    expect(Object.keys(t1)).toEqual(["seq", "todo", "event", "state", "prev", "before", "after", "checks", "prerequisites", "commit", "note", "todoDigest"]);
    expect([t1.seq, t1.todo, t1.event, t1.state, t1.prev, t1.before]).toEqual([2, "T1", "pass", "passed", sha(canon(t0)), t0.after]);
    expect(t1.after.snapshot).toBe("silly-skills/plan-builds/run/2-T1");
    expect(t1.checks).toEqual([...["acceptance", "qa:happy", "qa:failure"].map((id) => ({ id, command: "bun test", exit: 0, expectedExit: 0, passed: true })), slopCheck("clean; 2 changed lines, 1 files")]);
    expect([t1.prerequisites, t1.commit, t1.note]).toEqual([[], { none: "no commit" }, ""]);
    expect(read(root, PLAN)).toContain("### T1 — Add the greeting\n\n- [x] Done");
    const result = resume(root);
    expect(result.errors).toEqual([]);
    expect([result.resumeEligible, result.nextTodo]).toEqual([true, "T2"]);
  });

  test("record-receipt refuses slop hits that stay without a reason, and records them as kept with one", () => {
    const { root, record, baseline, inputs } = buildScenario({ stopAfter: "T0" });
    record.receipts = receipts(baseline, scanned(inputs));
    writeBuild(root, record);
    editT1(root);
    addHit(root);
    const line = refused(root, "T1", "pass", ...CHECKS);
    expect(line).toStartWith("RECEIPT: REFUSED T1 pass; 1 slop hits stay");
    expect(line).toBe("RECEIPT: REFUSED T1 pass; 1 slop hits stay; fix them, or give the reason as --note, at most 200 characters");
    expect(refused(root, "T1", "pass", ...CHECKS, ...NOTE("x".repeat(201)))).toContain("1 slop hits stay");
    expect(refused(root, "T1", "pass", ...CHECKS, ...NOTE("   "))).toContain("1 slop hits stay");
    // A child's own slop check is refused: the command writes that check itself.
    expect(refused(root, "T1", "pass", ...CHECKS, ...arg("slop"), ...NOTE("kept"))).toContain('the check "slop" is written by this command');
    const reason = "the comment names the rule the validator follows";
    expect(call(root, "T1", "pass", ...CHECKS, ...NOTE(reason))).toEqual({ code: 0, out: "RECEIPT: T1 pass seq 2; resumeEligible true; next T2" });
    const t1 = recorded(root)[1];
    expect(lastCheck(t1)).toEqual(slopCheck("1 kept; 3 changed lines, 1 files"));
    expect(t1.note).toBe(reason);
    expect(resume(root).errors).toEqual([]);
    expect(buildScan(root)).toContain(`kept T1: ${reason}`);
  });

  test("record-receipt accepts a reason of exactly 200 characters", () => {
    const { root } = buildScenario({ stopAfter: "T0" });
    editT1(root);
    addHit(root);
    expect(call(root, "T1", "pass", ...CHECKS, ...NOTE("r".repeat(200))).code).toBe(0);
    expect(lastCheck(recorded(root)[1]).observed).toStartWith("1 kept");
  });

  test("record-receipt counts a kept reason in characters, not UTF-16 units", () => {
    // U+1D49C is one character and two UTF-16 units.
    const wide = "\u{1D49C}";
    for (const [reason, kept] of [
      [`${"r".repeat(199)}${wide}`, true],
      [wide.repeat(200), true],
      [`${"r".repeat(200)}${wide}`, false],
    ] as const) {
      const { root } = buildScenario({ stopAfter: "T0" });
      editT1(root);
      addHit(root);
      if (kept) {
        expect(call(root, "T1", "pass", ...CHECKS, ...NOTE(reason)).code).toBe(0);
        expect(recorded(root)[1].note).toBe(reason);
      } else expect(refused(root, "T1", "pass", ...CHECKS, ...NOTE(reason))).toContain("1 slop hits stay");
    }
  });

  test("record-receipt records a scan that throws as not run, and a missing build record exits 2 before any scan", () => {
    const { root } = buildScenario({ stopAfter: "T0" });
    editT1(root);
    const out: string[] = [];
    const failing = () => {
      throw new Error("git is missing");
    };
    expect(recordMain([PLAN, "--root", root, "--todo", "T1", "--event", "pass", ...CHECKS], (t) => out.push(t), failing)).toBe(0);
    expect(out).toEqual(["RECEIPT: T1 pass seq 2; resumeEligible true; next T2"]);
    expect(lastCheck(recorded(root)[1])).toEqual(slopCheck("not run: git is missing"));
    expect(resume(root).errors).toEqual([]);
    // Without a build record, nothing scans and nothing is recorded.
    rmSync(join(root, BUILD));
    let scans = 0;
    const counting = () => {
      scans++;
      throw new Error("not reached");
    };
    const printed: string[] = [];
    expect(recordMain([PLAN, "--root", root, "--todo", "T2", "--event", "pass", ...CHECKS], (t) => printed.push(t), counting)).toBe(2);
    expect(scans).toBe(0);
    expect(printed[0]).toStartWith("error: cannot read the build record");
  });

  test("record-receipt records a block after a failing pre-commit hook, with no slop check, and resume stops at the todo", () => {
    const { root } = buildScenario({ stopAfter: "T0", t1Commit: true });
    editT1(root);
    const hook = join(root, ".git/hooks/pre-commit");
    mkdirSync(dirname(hook), { recursive: true });
    writeFileSync(hook, "#!/bin/sh\necho 'lint: src/app.ts: 1 error, unsafe template'\nexit 1\n", { mode: 0o755 });
    const head = git(root, "rev-parse", "HEAD").toString().trim();
    const messages: string[] = [];
    for (let i = 0; i < 2; i++) {
      const p = spawnSync("git", ["-c", "commit.gpgSign=false", "commit", "-q", "-am", "feat(app): greet"], { cwd: root, env: GIT_ENV, encoding: "utf8" });
      expect(p.status).toBe(1);
      messages.push(`${p.stdout}${p.stderr}`.trim());
    }
    expect(git(root, "rev-parse", "HEAD").toString().trim()).toBe(head);
    expect(messages[1]).toBe(messages[0]);
    const note = `pre-commit failed twice: ${messages[0]}`;
    expect(call(root, "T1", "block", ...NOTE(note))).toEqual({ code: 0, out: "RECEIPT: T1 block seq 2; resumeEligible false; next T1" });
    const block = recorded(root)[1];
    expect([block.event, block.checks, block.note]).toEqual(["block", [], note]);
    const runs = [resume(root), resume(root)].map((r) => [r.resumeEligible, r.nextTodo]);
    expect(runs).toEqual([
      [false, "T1"],
      [false, "T1"],
    ]);
  });

  test("record-receipt refuses a pass without a required check", () => {
    const { root } = buildScenario({ stopAfter: "T0" });
    editT1(root);
    expect(refused(root, "T1", "pass", ...arg("acceptance"), ...arg("qa:happy"))).toContain('T1 has no passing check "qa:failure"');
    expect(call(root, "T1", "pass", ...CHECKS).code).toBe(0);
    expect(recorded(root).filter((r) => r.todo === "T1").length).toBe(1);
    expect(resume(root).errors).toEqual([]);
  });

  test("record-receipt refuses a failing check, a check with another key, a second pass, and a slice's last todo without its slice check", () => {
    const { root } = buildScenario({ stopAfter: "T0" });
    editT1(root);
    expect(refused(root, "T1", "pass", ...arg("acceptance"), ...arg("qa:happy"), ...arg("qa:failure", { exit: 1 }))).toContain('check "qa:failure" failed: exit 1, expected 0');
    expect(refused(root, "T1", "pass", ...CHECKS, ...arg("lint", { passed: true }))).toContain('check "lint" has the key "passed"');
    expect(call(root, "T1", "pass", ...CHECKS).code).toBe(0);
    expect(refused(root, "T1", "pass", ...CHECKS)).toContain("T1 already has a pass receipt");
    // In a plan whose slice S1 ends with T1, T1's pass also needs the slice's independent test.
    const sliced = buildScenario({ stopAfter: "T0", mutatePlan: SLICES, obligations: obligation([...ALL_TARGETS, "slice:S1", "slice:S2"]) });
    editT1(sliced.root);
    expect(refused(sliced.root, "T1", "pass", ...CHECKS)).toContain('T1 has no passing check "slice:S1"');
    expect(call(sliced.root, "T1", "pass", ...CHECKS, ...arg("slice:S1")).out).toBe("RECEIPT: T1 pass seq 2; resumeEligible true; next T2");
  });

  test("record-receipt needs the commit of a Commit: yes todo, and it must be HEAD", () => {
    const { root } = buildScenario({ stopAfter: "T0", t1Commit: true });
    editT1(root);
    git(root, "commit", "-q", "-am", "feat: greet");
    expect(refused(root, "T1", "pass", ...CHECKS)).toContain("T1 says Commit: yes; name its commit with --commit");
    expect(refused(root, "T1", "pass", ...CHECKS, "--no-commit", "nothing to commit")).toContain("T1 says Commit: yes");
    expect(refused(root, "T1", "pass", ...CHECKS, "--commit", "HEAD~1")).toContain("which is not HEAD");
    expect(refused(root, "T1", "pass", ...CHECKS, "--commit", "no-such-revision")).toContain("does not resolve to a commit");
    expect(refused(root, "T1", "pass", ...CHECKS, "--commit", "--output=x")).toContain("does not resolve to a commit");
    expect(call(root, "T1", "pass", ...CHECKS, "--commit", "HEAD").out).toBe("RECEIPT: T1 pass seq 2; resumeEligible true; next T2");
    expect(recorded(root)[1].commit).toEqual({ sha: git(root, "rev-parse", "HEAD").toString().trim() });
    // The receipt checks no commit message: the subject `feat: greet` has no scope, and the scan stays clean.
    expect(lastCheck(recorded(root)[1])).toEqual(slopCheck("clean; 2 changed lines, 1 files"));
    expect(resume(root).errors).toEqual([]);
  });

  test("record-receipt records a block with its note, and resume is not eligible", () => {
    const { root } = buildScenario({ stopAfter: "T0" });
    expect(refused(root, "T1", "block")).toContain("a block needs --note");
    expect(call(root, "T1", "block", ...NOTE("needs a credential"))).toEqual({ code: 0, out: "RECEIPT: T1 block seq 2; resumeEligible false; next T1" });
    const t1 = recorded(root)[1];
    expect([t1.state, t1.note, t1.checks]).toEqual(["blocked", "needs a credential", []]);
    expect(read(root, PLAN)).toContain("### T1 — Add the greeting\n\n- [ ] Open");
    const result = resume(root);
    expect(result.errors).toEqual([]);
    expect(result.unresolvedAction).toContain("needs a credential");
  });

  test("record-receipt refuses a caller's slop check on a block and a recovery, and keeps their other checks", () => {
    const { root } = buildScenario({ stopAfter: "T0" });
    for (const event of ["block", "recovery"]) expect(refused(root, "T1", event, ...arg("slop"), ...NOTE("kept"))).toContain('the check "slop" is written by this command');
    expect(call(root, "T1", "block", ...arg("lint"), ...NOTE("needs a credential")).code).toBe(0);
    expect(recorded(root)[1].checks.map((c: { id: string }) => c.id)).toEqual(["lint"]);
  });

  test("record-receipt records a broken assumption as a block, and resume stops at that todo", () => {
    const receiptsDoc = readFileSync(join(repo, "skills/planning/plan-builder/references/receipts.md"), "utf8");
    expect(receiptsDoc).toContain("note starts `assumption A<n> broken:`");
    const assume = (t: string): string => t.replace("### Must have\n", "### Assumptions\n\n- A1: the disk does not fill\n\n### Must have\n");
    const { root } = buildScenario({ stopAfter: "T0", mutatePlan: assume });
    editT1(root);
    expect(call(root, "T1", "block", ...NOTE("assumption A1 broken: disk full"))).toEqual({ code: 0, out: "RECEIPT: T1 block seq 2; resumeEligible false; next T1" });
    expect(recorded(root)[1]).toMatchObject({ todo: "T1", event: "block", state: "blocked", note: "assumption A1 broken: disk full" });
    expect(boxes(root, ["T1"])).toEqual(["Open"]);
    const result = resume(root);
    expect([result.resumeEligible, result.nextTodo]).toEqual([false, "T1"]);
  });

  test("record-receipt follows the owner check handoff in receipts.md", () => {
    const doc = readFileSync(join(repo, "skills/planning/plan-builder/references/receipts.md"), "utf8");
    const section = doc.slice(doc.indexOf("## Assumptions and owner checks"), doc.indexOf("\n## Commits"));
    const handoff = /```text\n([\s\S]*?)\n```/.exec(section)?.[1] ?? "";
    // The handoff's branches: the steps before `yes:`, then each answer's steps.
    const [shared, rest] = handoff.split("\nyes:\n");
    const [yes, rest2] = rest.split("\nno or unclear:\n");
    const [no, silent] = rest2.split("\nno answer:\n");
    const actor = (step: string): string => /^\d+\. ([a-z -]+):/.exec(step)?.[1] ?? "none";
    const question = shared.split("\n").find((l) => l.includes("asks the owner")) ?? "";
    expect(actor(question)).toBe("coordinator");
    expect(shared).toContain("TODO-RESULT: OWNER T<n> (<what to look at>; yes when <threshold>)");
    for (const branch of [yes, no, silent]) expect(branch).toMatch(/\n {3}F3: /);
    // Every input is data: the owner's words and both check commands hold double quotes, an apostrophe, `$`, and backticks, and the words hold the lines that would end a here-document. Each must be recorded as given.
    const WORDS = 'the greeting reads "hello", it\'s $HOME and `id`\nWORDS\n)"';
    const ACCEPTANCE = 'bun test scripts/validate-plan.test.ts -t "prior copy"';
    // The happy check is a negative check: it passes when grep finds nothing and exits 1.
    const HAPPY = "grep -c 'it'\\''s \"$HOME\" `id`' src/app.ts";
    // The reason for a kept slop hit, with spaces, double quotes, an apostrophe, `$`, and backticks.
    const KEEP = 'it\'s the "rule" text: $HOME and `id` stay';
    const INPUTS: Record<string, string> = { "<their words>": WORDS, "<Acceptance command>": ACCEPTANCE, "<happy command>": HAPPY, "<happy exit>": "1", "<keep reason>": KEEP };
    // The commands themselves hold no input: no placeholder for one appears on a command line.
    for (const line of handoff.split("\n").filter((l) => l.trim().startsWith("bun "))) for (const input of Object.keys(INPUTS)) expect(line).not.toContain(input);
    const runDirectory = (root: string): string => join(root, ".git/silly-skills/plan-builds/owner");
    const fill = (root: string, text: string): string =>
      (
        [
          ["<this-skill-base>/scripts/record-receipt.ts", RECORD],
          ["<run directory>", runDirectory(root)],
          ["<plan>", PLAN],
          ["T<n>", "T1"],
        ] as [string, string][]
      ).reduce((w, [from, to]) => w.replaceAll(from, to), text);
    /** Does a branch's file writes, as an agent's file tool does: each `<input> ... to <run directory>/...` names a value and its file. */
    const writeInputs = (root: string, branch: string, kept = false): string[] => {
      const written: string[] = [];
      for (const m of branch.matchAll(/(<their words>|<Acceptance command>|<happy command>|<happy exit>|<keep reason>)(?: with its file tool)? to (<run directory>\/[\w/<>]+(?:\.\w+)*)/g)) {
        if (m[1] === "<keep reason>" && !kept) continue;
        const path = fill(root, m[2]);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, `${INPUTS[m[1]]}\n`);
        written.push(m[2]);
      }
      return written;
    };
    /** Each command of a branch: each line that starts with `bun `. */
    const commands = (root: string, branch: string): string[] =>
      branch
        .split("\n")
        .filter((l) => l.trim().startsWith("bun "))
        .map((l) => fill(root, l.trim()));
    /** Runs a command through the shell, as an agent's shell tool does. */
    const runCommand = (root: string, command: string) => {
      const p = spawnSync("sh", ["-c", `${command} --root '${root}'`], { encoding: "utf8" });
      return { code: p.status, out: `${p.stdout}${p.stderr}`.trim() };
    };
    const OWNER_QA = (t: string): string => T1_COMMIT(t).replace("- QA scenario: happy — greets; failure — empty name.", "- QA scenario: happy — greets; owner — the greeting on the start page, yes when it reads hello.");
    const scenario = () => {
      const s = buildScenario({ stopAfter: "T0", mutatePlan: OWNER_QA });
      expect(read(s.root, PLAN)).toContain("owner — the greeting on the start page");
      editT1(s.root);
      return s;
    };

    // Yes: a pass without the owner's answer is refused; the handoff's writes and its one command record one pass holding every check as given.
    const yesRoot = scenario().root;
    git(yesRoot, "commit", "-q", "-am", "feat: greet");
    expect(refused(yesRoot, "T1", "pass", ...arg("acceptance"), ...arg("qa:happy"), "--commit", "HEAD")).toContain('"qa:owner"');
    expect(writeInputs(yesRoot, yes)).toEqual(["<run directory>/owner/T<n>/words", "<run directory>/owner/T<n>/checks/acceptance", "<run directory>/owner/T<n>/checks/qa.happy", "<run directory>/owner/T<n>/exits/qa.happy"]);
    expect(yes.split("\n").find((l) => l.includes("/words"))).toMatch(/^\d+\. coordinator:/);
    const yesCommands = commands(yesRoot, yes);
    expect(yesCommands.length).toBe(1);
    expect(runCommand(yesRoot, yesCommands[0])).toEqual({ code: 0, out: "RECEIPT: T1 pass seq 2; resumeEligible true; next T2" });
    const passes = recorded(yesRoot).filter((r) => r.todo === "T1");
    expect(passes.map((r) => r.event)).toEqual(["pass"]);
    expect(passes[0].checks.map((c: { id: string; command: string; exit: number; expectedExit?: number; observed?: string }) => [c.id, c.command, c.exit, c.expectedExit, c.observed])).toEqual([
      ["acceptance", ACCEPTANCE, 0, 0, undefined],
      ["qa:happy", HAPPY, 1, 1, undefined],
      ["qa:owner", "owner check", 0, 0, `owner: yes — ${WORDS}`],
      ["slop", "slop-scan", 0, 0, "clean; 2 changed lines, 1 files"],
    ]);
    expect(passes[0].note).toBe("");
    expect(boxes(yesRoot, ["T1"])).toEqual(["Done"]);

    // Yes, with a kept slop hit: one owner answer, one commit, and one pass whose note is the note file's text.
    const keptRoot = scenario().root;
    addHit(keptRoot);
    const keptHead = git(keptRoot, "rev-parse", "HEAD").toString().trim();
    git(keptRoot, "commit", "-q", "-am", "feat: greet");
    expect(git(keptRoot, "rev-list", "--count", `${keptHead}..HEAD`).toString().trim()).toBe("1");
    expect(writeInputs(keptRoot, yes, true)).toEqual(["<run directory>/owner/T<n>/words", "<run directory>/owner/T<n>/checks/acceptance", "<run directory>/owner/T<n>/checks/qa.happy", "<run directory>/owner/T<n>/exits/qa.happy", "<run directory>/owner/T<n>/note"]);
    const keptCommands = commands(keptRoot, yes);
    expect(keptCommands.length).toBe(1);
    expect(runCommand(keptRoot, keptCommands[0])).toEqual({ code: 0, out: "RECEIPT: T1 pass seq 2; resumeEligible true; next T2" });
    const keptPasses = recorded(keptRoot).filter((r) => r.todo === "T1");
    expect(keptPasses.map((r) => r.event)).toEqual(["pass"]);
    expect(keptPasses[0].checks.map((c: { id: string }) => c.id)).toEqual(["acceptance", "qa:happy", "qa:owner", "slop"]);
    expect(lastCheck(keptPasses[0])).toEqual(slopCheck("1 kept; 3 changed lines, 1 files"));
    expect(keptPasses[0].note).toBe(KEEP);
    expect(readFileSync(join(runDirectory(keptRoot), "owner/T1/note"), "utf8")).toBe(`${KEEP}\n`);
    expect(boxes(keptRoot, ["T1"])).toEqual(["Done"]);

    // No: the coordinator writes the words, and its block command exits 0, records them as given, and leaves the box Open.
    const noRoot = scenario().root;
    expect(actor(no.trim().split("\n")[0])).toBe("coordinator");
    expect(writeInputs(noRoot, no)).toEqual(["<run directory>/owner/T<n>/words"]);
    const noCommands = commands(noRoot, no);
    expect(noCommands.length).toBe(1);
    expect(runCommand(noRoot, noCommands[0])).toEqual({ code: 0, out: "RECEIPT: T1 block seq 2; resumeEligible false; next T1" });
    expect(recorded(noRoot)[1]).toMatchObject({ event: "block", note: `owner check failed: ${WORDS}` });
    expect(boxes(noRoot, ["T1"])).toEqual(["Open"]);

    // No answer: no command runs, and resume comes back to the todo.
    const silentRoot = scenario().root;
    expect(commands(silentRoot, silent)).toEqual([]);
    expect(writeInputs(silentRoot, silent)).toEqual([]);
    expect(silent).not.toContain("record-receipt");
    expect(recorded(silentRoot).length).toBe(1);
    expect(resume(silentRoot).nextTodo).toBe("T1");
    expect(boxes(silentRoot, ["T1"])).toEqual(["Open"]);
  });

  test("record-receipt records a recovery after an unrecorded edit, and the todo is active", () => {
    const { root } = buildScenario({ stopAfter: "T0" });
    writeFileSync(join(root, "src/app.ts"), `${APP}// partial\n`);
    expect(resume(root).recoveryRequired).toBe(true);
    expect(refused(root, "T1", "recovery")).toContain("a recovery needs --note");
    expect(call(root, "T1", "recovery", ...NOTE("T1 edits from an interrupted attempt; kept"))).toEqual({ code: 0, out: "RECEIPT: T1 recovery seq 2; resumeEligible true; next T1" });
    expect(recorded(root)[1].state).toBe("active");
    const result = resume(root);
    expect(result.errors).toEqual([]);
    expect([result.activeTodo, result.recoveryRequired]).toEqual(["T1", false]);
  });

  test("record-receipt records a fix naming F4 after every todo passed, and refuses a fix naming a todo or with a check that has no command", () => {
    const s = buildScenario();
    s.record.receipts = receipts(s.baseline, [...s.inputs, { todo: "T2", event: "pass", after: "same" }]);
    writeBuild(s.root, s.record);
    setBoxes(s.root, ["T2"]);
    expect(refused(s.root, "T2", "fix", ...arg("blocking:D1"))).toContain("T2 is not a final gate of the plan");
    expect(refused(s.root, "F4", "fix", "--check", JSON.stringify({ id: "blocking:D1", exit: 0 }))).toContain('check "blocking:D1" lacks a command or a numeric exit');
    expect(refused(s.root, "F4", "fix")).toContain("a fix needs a check");
    expect(call(s.root, "F4", "fix", ...arg("blocking:D1"), "--commit", "HEAD")).toEqual({ code: 0, out: "RECEIPT: F4 fix seq 4; resumeEligible true; next F1" });
    expect(recorded(s.root)[3]).toMatchObject({ todo: "F4", event: "fix", state: "passed", commit: { sha: git(s.root, "rev-parse", "HEAD").toString().trim() } });
    expect(recorded(s.root)[3].checks).toEqual([{ id: "blocking:D1", command: "bun test", exit: 0, expectedExit: 0, passed: true }, slopCheck("clean; 0 changed lines, 0 files")]);
    expect(resume(s.root).errors).toEqual([]);
  });

  test("record-receipt records a fix for F4 that keeps a hit after a clean F2, and the scan's --build form lists it", () => {
    const s = buildScenario();
    s.record.receipts = receipts(s.baseline, scanned([...s.inputs, { todo: "T2", event: "pass", after: "same" }]));
    writeBuild(s.root, s.record);
    setBoxes(s.root, ["T2", "F1", "F2", "F3"]);
    const before = buildScan(s.root);
    expect(before[0]).toStartWith("slop: clean");
    expect(before.some((l) => l.startsWith("kept "))).toBe(false);
    // A record whose passes lack the slop check stops the --build form: no fallback reads it.
    s.record.receipts = receipts(s.baseline, [...s.inputs, { todo: "T2", event: "pass", after: "same" }]);
    writeBuild(s.root, s.record);
    expect(buildScan(s.root)[0]).toBe("error: the pass receipt seq 1 has no slop check");
    s.record.receipts = receipts(s.baseline, scanned([...s.inputs, { todo: "T2", event: "pass", after: "same" }]));
    writeBuild(s.root, s.record);
    addHit(s.root);
    expect(refused(s.root, "F4", "fix", ...arg("blocking:D1"))).toContain("1 slop hits stay");
    const reason = "the comment explains why the greeting validates";
    expect(call(s.root, "F4", "fix", ...arg("blocking:D1"), ...NOTE(reason))).toEqual({ code: 0, out: "RECEIPT: F4 fix seq 4; resumeEligible true; next F4" });
    expect(lastCheck(recorded(s.root)[3])).toEqual(slopCheck("1 kept; 1 changed lines, 1 files"));
    expect(buildScan(s.root)).toContain(`kept F4: ${reason}`);
  });

  test("record-receipt carries every earlier snapshot into the capture", () => {
    const { root } = buildScenario({ stopAfter: "T0" });
    editT1(root);
    write(root, "notes.txt", "scratch notes from T1\n");
    expect(call(root, "T1", "pass", ...CHECKS).code).toBe(0);
    rmSync(join(root, "notes.txt"));
    writeFileSync(join(root, "src/cli.ts"), `${CLI}// --greet\n`);
    const recheck = { targets: ["T2.start"], paths: ["src/app.ts"], status: "holds", observed: "register is unchanged" };
    expect(call(root, "T2", "pass", ...CHECKS, "--recheck", JSON.stringify(recheck)).out).toBe("RECEIPT: T2 pass seq 3; resumeEligible true; next F1");
    const [t0, t1, t2] = recorded(root);
    const row = (ref: { snapshot: string }) => JSON.parse(read(root, `.git/${ref.snapshot}/manifest.json`)).paths.find((p: { path: string }) => p.path === "notes.txt");
    // Only T1's snapshot saw notes.txt; T2's snapshot keeps it, as absent, because the capture carried T1's.
    expect(row(t0.after)).toBeUndefined();
    expect(row(t1.after).worktree.state).toBe("file");
    expect(row(t2.after)).toEqual({ path: "notes.txt", head: { state: "absent" }, index: { state: "absent" }, worktree: { state: "absent" } });
    expect(t2.prerequisites).toEqual([{ targets: ["T2.start"], sources: [{ path: "src/app.ts", sha256: sha(readFileSync(join(root, "src/app.ts"))) }], status: "holds", observed: "register is unchanged" }]);
    expect(resume(root).errors).toEqual([]);
  });

  test("record-receipt runs no command", () => {
    const { root } = buildScenario({ stopAfter: "T0" });
    editT1(root);
    const marker = join(root, "marker");
    const command = `touch ${marker} && echo $(touch ${marker}-2) \`touch ${marker}-3\``;
    const r = call(root, "T1", "pass", "--check", JSON.stringify({ id: "acceptance", command, exit: 0, observed: `$(touch ${marker}-4)` }), ...arg("qa:happy"), ...arg("qa:failure"), ...NOTE(`$(touch ${marker}-5)`), "--log", `$(touch ${marker}-6)`);
    expect(r).toEqual({ code: 0, out: "RECEIPT: T1 pass seq 2; resumeEligible true; next T2" });
    const t1 = recorded(root)[1];
    expect(t1.checks[0]).toEqual({ id: "acceptance", command, exit: 0, expectedExit: 0, passed: true, observed: `$(touch ${marker}-4)` });
    expect([t1.note, t1.log]).toEqual([`$(touch ${marker}-5)`, `$(touch ${marker}-6)`]);
    expect(readdirSync(root).filter((name) => name.startsWith("marker"))).toEqual([]);
  });

  test("record-receipt appends one block after one blank line, and the file ends with one newline", () => {
    for (const ending of ["\n", "", "\n\n\n"]) {
      const { root } = buildScenario({ stopAfter: "T0" });
      const kept = read(root, BUILD).replace(/\n+$/, "");
      write(root, BUILD, `${kept}${ending}`);
      editT1(root);
      expect(call(root, "T1", "pass", ...CHECKS).code).toBe(0);
      const text = read(root, BUILD);
      expect(text).toStartWith(kept);
      expect(text.slice(kept.length)).toMatch(/^\n\n```json\n\{"receipts":\[\{"seq":2,[^\n]*\}\]\}\n```\n$/);
    }
  });

  test("record-receipt lets a Commit: yes T0 name no commit only where git ignores the plan directory", () => {
    for (const ignored of [true, false]) {
      const s = buildScenario({ stopAfter: "T0", mutatePlan: T0_COMMIT, beforeBaseline: ignored ? ignorePlans : trackPlans });
      writeBuild(s.root, { ...s.record, receipts: [] });
      writePlan(s.root, read(s.root, PLAN).replace("- [x] Done", "- [ ] Open"));
      const args = [...arg("acceptance"), ...arg("qa:happy"), "--no-commit", "git ignores the plan directory"];
      if (!ignored) {
        expect(refused(s.root, "T0", "pass", ...args)).toContain("T0 says Commit: yes");
        continue;
      }
      expect(call(s.root, "T0", "pass", ...args)).toEqual({ code: 0, out: "RECEIPT: T0 pass seq 1; resumeEligible true; next T1" });
      const [t0] = recorded(s.root);
      expect([t0.prev, t0.before, t0.commit]).toEqual([null, s.baseline, { none: "git ignores the plan directory" }]);
      expect(read(s.root, PLAN)).toContain("### T0 — Copy the plan into the project\n\n- [x] Done");
    }
  });

  test("record-receipt --help exits 0, and no argument exits 2", () => {
    const cli = (...args: string[]) => spawnSync("bun", [RECORD, ...args], { encoding: "utf8" });
    const help = cli("--help");
    expect(help.status).toBe(0);
    expect(help.stdout.split("\n")[0]).toStartWith("Usage: record-receipt");
    expect(cli().status).toBe(2);
    const { root } = buildScenario({ stopAfter: "T0" });
    const base = [PLAN, "--root", root, "--todo", "T1"];
    for (const bad of [
      [...base, "--event", "start"],
      [...base, "--event", "pass", "--check", "[1]"],
      [...base, "--event", "pass", "--check", "{not json"],
      [...base, "--event", "pass", "--bogus"],
      [...base, "--event", "pass", "--commit", "HEAD", "--no-commit", "none"],
      ["../outside.md", "--root", root, "--todo", "T1", "--event", "pass"],
    ]) {
      expect({ bad, status: cli(...bad).status }).toEqual({ bad, status: 2 });
    }
    rmSync(join(root, BUILD));
    expect(cli(...base, "--event", "pass", ...CHECKS).status).toBe(2);
  });

  test("record-receipt refuses an event out of order", () => {
    // T2 depends on T1, which has not passed.
    const s = buildScenario({ stopAfter: "T0" });
    const cases: [string, string[], ReceiptInput][] = [
      ["pass", CHECKS, { todo: "T2", event: "pass", after: "same" }],
      ["block", NOTE("blocked early"), { todo: "T2", event: "block", after: "same", note: "blocked early" }],
      ["recovery", NOTE("T2 edits found"), { todo: "T2", event: "recovery", after: "same", note: "T2 edits found" }],
    ];
    for (const [event, more, input] of cases) {
      expect(refused(s.root, "T2", event, ...more)).toContain("T2 depends on T1, which has no pass receipt");
      expect(orderCodes(s, s.inputs, input)).toContain("DEPENDENCY_ORDER");
    }
    expect(refused(s.root, "F4", "fix", ...arg("blocking:D1"))).toContain("T1, T2 have no pass receipt");
    expect(orderCodes(s, s.inputs, { todo: "F4", event: "fix", after: "same", checks: [check("blocking:D1")] })).toContain("RECEIPT_ORDER");
    editT1(s.root);
    expect(call(s.root, "T1", "pass", ...CHECKS).out).toBe("RECEIPT: T1 pass seq 2; resumeEligible true; next T2");
    expect(call(s.root, "T2", "pass", ...CHECKS).out).toBe("RECEIPT: T2 pass seq 3; resumeEligible true; next F1");
    expect(resume(s.root).errors).toEqual([]);
  });

  test("record-receipt refuses a block or a recovery for a todo that passed", () => {
    const s = buildScenario();
    for (const event of ["block", "recovery"]) {
      expect(refused(s.root, "T1", event, ...NOTE("one more try"))).toContain("T1 already has a pass receipt");
      expect(orderCodes(s, s.inputs, { todo: "T1", event, after: "same", note: "one more try" })).toContain("RECEIPT_ORDER");
    }
  });

  test("record-receipt refuses every event for another todo while one is active", () => {
    // T2 depends only on T0, and a recovery receipt makes T1 active.
    const T2_ON_T0 = (t: string): string => t.replace("- Closes gap: G2.\n- Depends on: T1.", "- Closes gap: G2.\n- Depends on: T0.");
    const s = buildScenario({ stopAfter: "T0", mutatePlan: T2_ON_T0, obligations: obligation(ALL_TARGETS.map((t) => (t === "dep:T2:T1" ? "dep:T2:T0" : t))) });
    writeFileSync(join(s.root, "src/app.ts"), `${APP}// partial\n`);
    const partial = saveSnapshot(s.root, snapshot(s.root, "silly-skills/plan-builds/run/T1-recovery", { carry: s.carry }), s.spec);
    const inputs: ReceiptInput[] = [...s.inputs, { todo: "T1", event: "recovery", after: partial, note: "T1 edits from an interrupted attempt; kept" }];
    writeBuild(s.root, { ...s.record, receipts: receipts(s.baseline, inputs) });
    const active = resume(s.root);
    expect(active.errors).toEqual([]);
    expect(active.activeTodo).toBe("T1");
    const cases: [string, string[], ReceiptInput][] = [
      ["pass", CHECKS, { todo: "T2", event: "pass", after: "same" }],
      ["block", NOTE("blocked early"), { todo: "T2", event: "block", after: "same", note: "blocked early" }],
      ["recovery", NOTE("T2 edits found"), { todo: "T2", event: "recovery", after: "same", note: "T2 edits found" }],
    ];
    for (const [event, more, input] of cases) {
      expect(refused(s.root, "T2", event, ...more)).toContain("T1 is active until its pass or block receipt");
      expect(orderCodes(s, inputs, input)).toContain("RECEIPT_ORDER");
    }
    editT1(s.root);
    expect(call(s.root, "T1", "pass", ...CHECKS).out).toBe("RECEIPT: T1 pass seq 3; resumeEligible true; next T2");
    expect(call(s.root, "T2", "pass", ...CHECKS).out).toBe("RECEIPT: T2 pass seq 4; resumeEligible true; next F1");
    expect(resume(s.root).errors).toEqual([]);
  });

  test("record-receipt writes the todo digest on a pass", () => {
    const { root } = buildScenario({ stopAfter: "T0" });
    editT1(root);
    expect(call(root, "T1", "pass", ...CHECKS, "--log", "silly-skills/plan-builds/run/logs/2-T1.log").code).toBe(0);
    expect(call(root, "T2", "recovery", ...NOTE("T2 edits found")).code).toBe(0);
    expect(call(root, "T2", "block", ...NOTE("needs a credential")).code).toBe(0);
    editT2(root);
    expect(call(root, "T2", "pass", ...CHECKS).out).toBe("RECEIPT: T2 pass seq 5; resumeEligible true; next F1");
    expect(call(root, "F4", "fix", ...arg("blocking:D1")).code).toBe(0);
    const text = read(root, PLAN);
    const digestOf = (id: string): string => todoDigest(parsePlan(text).todos.find((t) => t.id === id) as Todo);
    const [, t1, recovery, block, t2, fix] = recorded(root);
    // After note and before log: the digest of the todo's id, its title, and every field but References.
    expect(Object.keys(t1).slice(-3)).toEqual(["note", "todoDigest", "log"]);
    expect([t1.todoDigest, t2.todoDigest]).toEqual([digestOf("T1"), digestOf("T2")]);
    expect([t1.todoDigest, t2.todoDigest]).toEqual([fixtureTodoDigest(text, "T1"), fixtureTodoDigest(text, "T2")]);
    // A recovery, a block, and a fix receipt hold none.
    expect([recovery, block, fix].map((r) => [r.event, "todoDigest" in r])).toEqual([
      ["recovery", false],
      ["block", false],
      ["fix", false],
    ]);
    expect(resume(root).errors).toEqual([]);
  });

  test("record-receipt records an amend after an OKAY round, reopens the final gates, and resumes at the next todo", () => {
    const { root } = digestedScenario({ stopAfter: "T0", mutatePlan: UI_QA });
    editT1(root);
    expect(call(root, "T1", "pass", ...CHECKS).code).toBe(0);
    editT2(root);
    expect(call(root, "T2", "pass", ...CHECKS).out).toBe("RECEIPT: T2 pass seq 3; resumeEligible true; next F1");
    // The final wave set F1 to F3 and the UI QA gate Done. Then the owner asked for T3, and one OKAY round reviewed the changed plan.
    setBoxes(root, ["F1", "F2", "F3"]);
    writePlan(root, read(root, PLAN).replace("### Automated UI QA\n\n- [ ] Open", "### Automated UI QA\n\n- [x] Done"));
    reviewChange(root, ADD_T3, { obligations: obligation(T3_TARGETS) });
    expect(boxes(root, ["F1", "F2", "F3", "F4"])).toEqual(["Done", "Done", "Done", "Open"]);
    expect(read(root, PLAN)).toContain("### Automated UI QA\n\n- [x] Done\n");
    expect(codes(resume(root))).toEqual(expect.arrayContaining(["SPEC_CHANGED", "APPROVAL_CHANGED"]));
    commitPlan(root);
    expect(call(root, "plan", "amend", ...NOTE("T3 prints the help text"), "--commit", "HEAD")).toEqual({ code: 0, out: "RECEIPT: plan amend seq 4; resumeEligible true; next T3" });
    const [, , t2, amend] = recorded(root);
    expect(Object.keys(amend)).toEqual(["seq", "todo", "event", "state", "prev", "before", "after", "checks", "prerequisites", "commit", "note", "approval"]);
    expect([amend.todo, amend.event, amend.state, amend.prev, amend.before, amend.checks, amend.prerequisites, amend.note]).toEqual(["plan", "amend", "amended", sha(canon(t2)), t2.after, [], [], "T3 prints the help text"]);
    expect(amend.commit).toEqual({ sha: git(root, "rev-parse", "HEAD").toString().trim() });
    // The approval of the round on the plan as it is, and an after-snapshot captured for it.
    expect(amend.approval).toEqual({ specDigest: specOf(root, read(root, PLAN)), round: 2, verdict: "OKAY", gateRecordDigest: sha(canon(JSON.parse(read(root, GATE)))) });
    expect(amend.after.snapshot).toBe("silly-skills/plan-builds/run/4-plan");
    expect(manifestOf(root, amend.after).approvedSpecDigest).toBe(amend.approval.specDigest);
    // The built todos stay Done, and the final gates, the UI QA gate among them, are open again.
    expect(boxes(root, ["T0", "T1", "T2", "T3", "F1", "F2", "F3", "F4"])).toEqual(["Done", "Done", "Done", "Open", "Open", "Open", "Open", "Open"]);
    expect(read(root, PLAN)).toContain("### Automated UI QA\n\n- [ ] Open\n");
    // The build goes on with T3 alone, and its capture names the approval in force.
    writeFileSync(join(root, "src/cli.ts"), `${read(root, "src/cli.ts")}// --help\n`);
    expect(call(root, "T3", "pass", ...CHECKS).out).toBe("RECEIPT: T3 pass seq 5; resumeEligible true; next F1");
    expect(manifestOf(root, recorded(root)[4].after).approvedSpecDigest).toBe(amend.approval.specDigest);
    expect(resume(root).errors).toEqual([]);
  });

  test("record-receipt closes a failed recheck with a block receipt, then records the amend", () => {
    const { root } = digestedScenario();
    // T2's child finds that T1's change broke its premise, and records the failed recheck in a recovery receipt.
    const failed = { targets: ["T2.start"], paths: ["src/app.ts"], status: "fails", observed: "start now greets; T2's flag premise no longer holds" };
    expect(call(root, "T2", "recovery", ...NOTE("recheck before T2"), "--recheck", JSON.stringify(failed))).toEqual({ code: 1, out: "RECEIPT: T2 recovery seq 3; resumeEligible false; next T2; errors: PREREQUISITE_FAILED" });
    // While T2 is active, no plan change is recorded.
    expect(refused(root, "plan", "amend", ...AMEND)).toContain("T2 is active; close it with a block receipt before the plan changes");
    // The block receipt closes T2. It is recorded, though the failed recheck still stops the build.
    expect(call(root, "T2", "block", ...NOTE("T2's premise no longer holds; the plan changes"))).toEqual({ code: 1, out: "RECEIPT: T2 block seq 4; resumeEligible false; next T2; errors: PREREQUISITE_FAILED" });
    expect(recorded(root)[3]).toMatchObject({ seq: 4, todo: "T2", event: "block", state: "blocked" });
    // After an OKAY round on the changed plan, the amend lets the build go on with T2.
    reviewChange(root, T2_HELP);
    commitPlan(root);
    expect(call(root, "plan", "amend", ...AMEND)).toEqual({ code: 0, out: "RECEIPT: plan amend seq 5; resumeEligible true; next T2" });
    const result = resume(root);
    expect([result.errors, result.activeTodo, result.requiredRechecks, result.unresolvedAction]).toEqual([[], null, [], null]);
    // T2 is built from the changed plan, and its pass receipt holds the changed T2's digest.
    editT2(root);
    expect(call(root, "T2", "pass", ...CHECKS).out).toBe("RECEIPT: T2 pass seq 6; resumeEligible true; next F1");
    expect(recorded(root)[5].todoDigest).toBe(fixtureTodoDigest(read(root, PLAN), "T2"));
  });

  test("record-receipt refuses an amend", () => {
    // 1. The reviews file holds a result review round.
    const reviewed = readyToAmend();
    write(reviewed.root, REVIEWS, `${read(reviewed.root, REVIEWS)}\n## Result review\n\n### Result round 1\n\nMATCH\n`);
    expect(refused(reviewed.root, "plan", "amend", ...AMEND)).toContain("the reviews file holds a result review round; a build takes no plan change after its first result review");
    // 2. A pass receipt has no todoDigest: the build began before plan-builder 2.3.0.
    const old = buildScenario();
    reviewChange(old.root, T2_HELP);
    commitPlan(old.root);
    expect(refused(old.root, "plan", "amend", ...AMEND)).toContain("receipt 1, the pass receipt of T0, has no todoDigest; a build begun before plan-builder 2.3.0 finishes on its approved plan");
    // 3. A todo is active.
    const active = digestedScenario();
    expect(call(active.root, "T2", "recovery", ...NOTE("recheck before T2")).code).toBe(0);
    reviewChange(active.root, T2_HELP);
    commitPlan(active.root);
    expect(refused(active.root, "plan", "amend", ...AMEND)).toContain("T2 is active; close it with a block receipt before the plan changes");
    // 4. Review mode does not report gateEligible: true, here because the change altered T1, which passed.
    const built = digestedScenario();
    reviewChange(built.root, T1_DO);
    commitPlan(built.root);
    expect(refused(built.root, "plan", "amend", ...AMEND)).toContain("review mode does not report gateEligible: true for the plan as it is (PASSED_TODO_CHANGED: T1 changed after its pass receipt (receipt 2)");
    // 5. The reviewed round is not above the approval in force: the record's, and then an amend receipt's.
    const unchanged = digestedScenario({ stopAfter: "T0" });
    expect(refused(unchanged.root, "plan", "amend", ...AMEND)).toContain("the reviewed round 1 is not above round 1 of the approval in force");
    const twice = readyToAmend();
    expect(call(twice.root, "plan", "amend", ...AMEND).code).toBe(0);
    expect(refused(twice.root, "plan", "amend", ...AMEND)).toContain("the reviewed round 2 is not above round 2 of the approval in force");
    // 6. Outside the plan directory, something but HEAD changed since the last receipt: a new file that the review
    // does not read, then the same file in the plan's commit. An edit to a cited file stops at refusal 4 instead.
    const edited = readyToAmend();
    write(edited.root, "notes.txt", "unrecorded work\n");
    expect(refused(edited.root, "plan", "amend", ...AMEND)).toContain("a plan change may change only the plan directory and HEAD, but notes.txt [worktree] changed since the last receipt");
    git(edited.root, "add", "--", "notes.txt");
    git(edited.root, "commit", "-q", "-m", "docs(plans): amend fixture plan, with notes");
    expect(refused(edited.root, "plan", "amend", ...AMEND)).toContain("but notes.txt [head], notes.txt [index], notes.txt [worktree] changed since the last receipt");
    editT2(edited.root);
    expect(refused(edited.root, "plan", "amend", ...AMEND)).toContain("(CITATION_DRIFT: citation C2: src/cli.ts changed since it was cited");
    // 7. Git tracks the plan directory, and --commit is missing or does not name HEAD.
    const uncommitted = readyToAmend();
    for (const more of [[], ["--no-commit", "nothing to commit"]]) {
      expect(refused(uncommitted.root, "plan", "amend", ...NOTE("T2 also prints its help text"), ...more)).toContain("git tracks the plan directory, so an amend names its plan-only commit with --commit HEAD");
    }
    expect(refused(uncommitted.root, "plan", "amend", ...NOTE("T2 also prints its help text"), "--commit", "HEAD~1")).toContain("which is not HEAD");
    // The same call with its commit is recorded.
    expect(call(uncommitted.root, "plan", "amend", ...AMEND).out).toBe("RECEIPT: plan amend seq 3; resumeEligible true; next T2");
  });

  test("record-receipt checks the arguments of an amend, which names no commit where git ignores the plan directory", () => {
    const s = digestedScenario({ beforeBaseline: ignorePlans });
    reviewChange(s.root, T2_HELP);
    // An amend takes no --todo, --check, or --recheck: each is a bad argument, and nothing is written.
    const recheck = { targets: ["T2.start"], paths: ["src/app.ts"], status: "holds", observed: "register is unchanged" };
    for (const bad of [["--todo", "T2"], arg("acceptance"), ["--recheck", JSON.stringify(recheck)]]) {
      const before = untouched(s.root);
      expect({ bad, code: call(s.root, "plan", "amend", ...NOTE("T2 also prints its help text"), ...bad).code }).toEqual({ bad, code: 2 });
      expect(untouched(s.root)).toEqual(before);
    }
    expect(refused(s.root, "plan", "amend", "--no-commit", "git ignores the plan directory")).toContain("an amend needs --note");
    expect(call(s.root, "plan", "amend", ...NOTE("T2 also prints its help text"), "--no-commit", "git ignores the plan directory")).toEqual({ code: 0, out: "RECEIPT: plan amend seq 3; resumeEligible true; next T2" });
    expect(recorded(s.root)[2]).toMatchObject({ todo: "plan", event: "amend", commit: { none: "git ignores the plan directory" } });
  });

  /** A finished build: T0 to T2 passed, the final gates Done, and a MATCH result round. The plan directory is not yet committed since T2. */
  const finishedBuild = (beforeBaseline: (root: string) => void): Scenario => {
    const s = digestedScenario({ stopAfter: "T0", beforeBaseline });
    editT1(s.root);
    expect(call(s.root, "T1", "pass", ...CHECKS).code).toBe(0);
    editT2(s.root);
    expect(call(s.root, "T2", "pass", ...CHECKS).out).toBe("RECEIPT: T2 pass seq 3; resumeEligible true; next F1");
    setBoxes(s.root, ["F1", "F2", "F3", "F4"]);
    resultRound(s.root, 1);
    return s;
  };
  const resultRound = (root: string, n: number): void => write(root, REVIEWS, `${read(root, REVIEWS)}${n === 1 ? "\n## Result review\n" : ""}\n### Result round ${n}\n\nMATCH\n`);
  /** The coordinator's plan-only commit after a match. */
  const closeBuild = (root: string): void => {
    git(root, "add", "--", DIR);
    git(root, "commit", "-q", "-m", "docs(plans): complete fixture build");
  };
  const head = (root: string): string => git(root, "rev-parse", "HEAD").toString().trim();
  const commitFile = (root: string, rel: string, text: string, message: string): void => {
    write(root, rel, text);
    git(root, "add", "--", rel);
    git(root, "commit", "-q", "-m", message);
  };

  test("resume: plan-only close accepts the closing commit, again after a fix and a second result round, and not a later source commit", () => {
    const s = finishedBuild(trackPlans);
    closeBuild(s.root);
    const closed = resume(s.root);
    expect(closed.errors).toEqual([]);
    expect([closed.resumeEligible, closed.recoveryRequired, closed.drift, closed.planOnlyClose]).toEqual([true, false, [], 1]);
    const cli = spawnSync("bun", [rootCli, PLAN, "--review", "--resume", "--json", "--root", s.root], { encoding: "utf8" });
    expect(JSON.parse(cli.stdout)).toMatchObject({ resumeEligible: true, planOnlyClose: 1, drift: [] });
    // The owner asks for a fix: the fix child commits its change and records the fix receipt, which takes the closing commit in.
    commitFile(s.root, "src/app.ts", read(s.root, "src/app.ts").replace("registered:", "registered: "), "fix: space the registered name");
    expect(call(s.root, "F4", "fix", ...arg("blocking:D1"), "--commit", "HEAD").code).toBe(0);
    const fixed = resume(s.root);
    expect([fixed.errors, fixed.resumeEligible, "planOnlyClose" in fixed]).toEqual([[], true, false]);
    // A second result round matches, and a second closing commit is accepted the same way.
    resultRound(s.root, 2);
    closeBuild(s.root);
    const again = resume(s.root);
    expect(again.errors).toEqual([]);
    expect([again.resumeEligible, again.drift, again.planOnlyClose]).toEqual([true, [], 1]);
    commitFile(s.root, "README.md", `${README}More.\n`, "docs: more");
    const later = resume(s.root);
    expect(codes(later)).toEqual(["STATE_DRIFT"]);
    expect([later.resumeEligible, later.recoveryRequired, "planOnlyClose" in later]).toEqual([false, true, false]);
  });

  test("resume: plan-only close counts each plan-only commit, and refuses a commit outside the plan directory, a HEAD that does not descend, and an open todo", () => {
    const two = finishedBuild(trackPlans);
    closeBuild(two.root);
    commitFile(two.root, `${DIR}/notes.md`, "closing notes\n", "docs(plans): note the fixture build");
    expect([resume(two.root).errors, resume(two.root).planOnlyClose]).toEqual([[], 2]);
    // A commit that changes a file outside the plan directory, then one that restores it: the state is the same, the commits are not.
    const outside = finishedBuild(trackPlans);
    const recorded = head(outside.root);
    closeBuild(outside.root);
    commitFile(outside.root, "README.md", `${README}More.\n`, "docs: more");
    commitFile(outside.root, "README.md", README, "docs: less");
    const touched = resume(outside.root);
    expect(codes(touched)).toEqual(["STATE_DRIFT"]);
    expect([touched.drift, "planOnlyClose" in touched]).toEqual([[`HEAD ${recorded} → ${head(outside.root)}`], false]);
    // The closing commit's tree on a parent that is not the recorded revision.
    const moved = finishedBuild(trackPlans);
    const base = head(moved.root);
    closeBuild(moved.root);
    const tree = `${head(moved.root)}^{tree}`;
    const elsewhere = git(moved.root, "commit-tree", tree, "-p", `${base}~1`, "-m", "docs(plans): complete fixture build").toString().trim();
    git(moved.root, "reset", "-q", "--soft", elsewhere);
    const notDescended = resume(moved.root);
    expect(codes(notDescended)).toEqual(["STATE_DRIFT"]);
    expect([notDescended.drift, "planOnlyClose" in notDescended]).toEqual([[`HEAD ${base} → ${elsewhere}`], false]);
    // A plan-only commit while T2 is open is drift, as before.
    const open = digestedScenario({ stopAfter: "T0", beforeBaseline: trackPlans });
    editT1(open.root);
    expect(call(open.root, "T1", "pass", ...CHECKS).code).toBe(0);
    closeBuild(open.root);
    const early = resume(open.root);
    expect(codes(early)).toEqual(["STATE_DRIFT"]);
    expect("planOnlyClose" in early).toBe(false);
  });

  test("resume: plan-only close leaves a finished build on an ignored plan directory as it is", () => {
    const s = finishedBuild(ignorePlans);
    const result = resume(s.root);
    expect([result.errors, result.resumeEligible, result.drift, "planOnlyClose" in result]).toEqual([[], true, [], false]);
  });
});

describe("prior copy", () => {
  const PRIOR = `${DIR}/${STEM}.prior.md`;
  const PRIOR_EVIDENCE = `${DIR}/${STEM}.prior.evidence-index.md`;
  const DESIGN = "Diagram: omitted — a two-file change.\n";
  const GREETING = "### Greeting format\n\nThe greeting is `hello <name>`.\n";
  /** T1 names the Design subsection; T3 documents the flag and names nothing the fix touches. */
  const shape = (t: string): string =>
    t
      .replace(DESIGN, `${DESIGN}\n${GREETING}`)
      .replace("- Do: change start.", "- Do: change start to follow the Greeting format.")
      .replace("- Wave 2: T2 — needs T1\n", "- Wave 2: T2 — needs T1\n- Wave 3: T3 — needs T2\n")
      .replace(
        "\n## Final verification wave",
        [
          "\n### T3 — Document the flag",
          "",
          "- [ ] Open",
          "- Do: describe the flag in a comment.",
          "- Must not: touch start.",
          "- Closes gap: G2.",
          "- Depends on: T2.",
          "- References: `src/cli.ts:1-2`.",
          "- Acceptance: `bun test` passes.",
          "- QA scenario: happy — the comment reads well; failure — n/a.",
          "- Strict: no.",
          "- Commit: no.",
          "",
          "## Final verification wave",
        ].join("\n"),
      );
  const TARGETS = [...ALL_TARGETS, "T3.start", "T3.acceptance", "T3.qa", "dep:T3:T2"];
  const cli = (root: string, ...args: string[]) => spawnSync("bun", [rootCli, PLAN, ...args, "--root", root], { encoding: "utf8" });
  /** A git-ignored plan directory holding a REJECT round 1 on the shaped plan. */
  const rejected = (): string => {
    const root = makeProject();
    write(root, ".gitignore", "/docs/plans/\n");
    git(root, "add", ".gitignore");
    git(root, "commit", "-q", "-m", "ignore plans");
    reviewedPlan(root, {
      verdict: "REJECT",
      mutatePlan: shape,
      obligations: [
        { id: "O1", targets: TARGETS.filter((t) => t !== "T2.start"), evidenceIds: ["C1", "P1"], observed: "traced", plannedQa: "Q1", status: "verified" },
        { id: "O2", targets: ["T2.start"], evidenceIds: ["C2"], observed: "the flag has no help text", plannedQa: "Q1", status: "contradicted" },
      ],
      blockers: [{ id: "B1", obligationIds: ["O2"], location: "T2 Do", failure: "the flag has no help text", evidenceIds: ["C2"], fix: "add the help text to T2" }],
    });
    expect(planIgnored(root, PLAN)).toBe(true);
    const review = run(root, ["--review"]);
    expect(review.errors).toEqual([]);
    expect(review.expectedVerdict).toBe("REJECT");
    return root;
  };
  const briefs = (root: string): Record<string, string> =>
    Object.fromEntries(
      ["T1", "T2", "T3"].map((id) => {
        const p = cli(root, "--todo", id);
        expect(p.status).toBe(0);
        return [id, p.stdout];
      }),
    );

  test("prior copy: after a fix, --changes shows the deleted subsection and T2's edit, which lead back to T1 and T2, not T3", () => {
    const root = rejected();
    const captured = briefs(root);
    expect(captured.T1).toContain("Design — Greeting format:");
    const kept = cli(root, "--keep-prior");
    expect({ code: kept.status, out: kept.stdout }).toEqual({ code: 0, out: "prior: kept round 1\n" });
    expect(read(root, PRIOR)).toBe(read(root, PLAN));
    expect(read(root, PRIOR_EVIDENCE)).toBe(read(root, EVIDENCE));
    // The fix: delete the Design subsection and edit T2's Do.
    writePlan(root, read(root, PLAN).replace(`\n${GREETING}`, "").replace("- Do: add the flag.", "- Do: add the flag and its help text."));
    const changes = cli(root, "--changes");
    expect(changes.status).toBe(0);
    expect(changes.stderr).toBe("");
    const out = changes.stdout.split("\n");
    expect(out[0]).toBe("prior: matches round 1");
    expect(out).toContain("-### Greeting format");
    expect(out).toContain("-- Do: add the flag.");
    expect(out).toContain("+- Do: add the flag and its help text.");
    // The todos whose captured or current --todo output holds a removed or added line.
    const changed = out
      .filter((l) => /^[-+]/.test(l) && !/^(---|\+\+\+) /.test(l))
      .map((l) => l.slice(1))
      .filter((l) => l.trim() !== "");
    const current = briefs(root);
    const touched = ["T1", "T2", "T3"].filter((id) => [captured[id], current[id]].some((b) => b.split("\n").some((l) => changed.includes(l))));
    expect(touched).toEqual(["T1", "T2"]);
  });

  test("prior copy: --changes right after --keep-prior prints the match and no hunk", () => {
    const root = rejected();
    expect(cli(root, "--keep-prior").status).toBe(0);
    const changes = cli(root, "--changes");
    expect({ code: changes.status, out: changes.stdout, err: changes.stderr }).toEqual({ code: 0, out: "prior: matches round 1\n", err: "" });
  });

  test("prior copy: with a stale gate record, --keep-prior exits 1 and writes nothing, and --changes reports the copy missing", () => {
    const root = rejected();
    writePlan(root, read(root, PLAN).replace("- Do: add the flag.", "- Do: add two flags."));
    const kept = cli(root, "--keep-prior");
    expect({ code: kept.status, out: kept.stdout }).toEqual({ code: 1, out: "prior: not kept — the spec no longer matches round 1\n" });
    expect(existsSync(join(root, PRIOR))).toBe(false);
    expect(existsSync(join(root, PRIOR_EVIDENCE))).toBe(false);
    const changes = cli(root, "--changes");
    expect({ code: changes.status, out: changes.stdout }).toEqual({ code: 1, out: "prior: missing\n" });
  });

  test("prior copy: a copy that does not match the gate record is a mismatch, and a git failure exits 2", () => {
    const root = rejected();
    expect(cli(root, "--keep-prior").status).toBe(0);
    write(root, PRIOR, read(root, PRIOR).replace("- Do: add the flag.", "- Do: add three flags."));
    const mismatch = cli(root, "--changes");
    expect({ code: mismatch.status, out: mismatch.stdout }).toEqual({ code: 1, out: "prior: mismatch — recheck the whole scope\n" });
    // A prior copy that matches, with the current spec gone: git cannot read it.
    expect(cli(root, "--keep-prior").status).toBe(0);
    rmSync(join(root, PLAN));
    const failed = cli(root, "--changes");
    expect(failed.status).toBe(2);
    expect(failed.stdout).toContain("Could not access");
    // The two commands take no other mode.
    for (const extra of [["--review"], ["--json"], ["--changes"], ["--todo", "T1"]]) expect(cli(root, "--keep-prior", ...extra).status).toBe(2);
  });

  test("prior copy: --keep-prior replaces a link at either copy and never writes through it", () => {
    const root = rejected();
    const outside = mkdtempSync(join(tmpdir(), "prior-target-"));
    const targets = [join(outside, "owner.md"), join(outside, "owner-evidence.md")];
    for (const t of targets) writeFileSync(t, "owner content\n");
    symlinkSync(targets[0], join(root, PRIOR));
    symlinkSync(targets[1], join(root, PRIOR_EVIDENCE));
    const before = readdirSync(join(root, DIR)).sort();
    const kept = cli(root, "--keep-prior");
    expect({ code: kept.status, out: kept.stdout }).toEqual({ code: 0, out: "prior: kept round 1\n" });
    for (const t of targets) expect(readFileSync(t, "utf8")).toBe("owner content\n");
    for (const p of [PRIOR, PRIOR_EVIDENCE]) expect(lstatSync(join(root, p)).isFile()).toBe(true);
    expect(read(root, PRIOR)).toBe(read(root, PLAN));
    expect(read(root, PRIOR_EVIDENCE)).toBe(read(root, EVIDENCE));
    // Only the two copies' entries changed; no staging file is left behind.
    expect(readdirSync(join(root, DIR)).sort()).toEqual(before);
    expect(cli(root, "--changes").stdout).toBe("prior: matches round 1\n");
    // A directory in a copy's place exits 2, and the other copy stays as it was.
    rmSync(join(root, PRIOR));
    mkdirSync(join(root, PRIOR));
    writeFileSync(join(root, PRIOR_EVIDENCE), "older\n");
    const blocked = cli(root, "--keep-prior");
    expect(blocked.status).toBe(2);
    expect(blocked.stdout).toContain("is a directory");
    expect(readFileSync(join(root, PRIOR_EVIDENCE), "utf8")).toBe("older\n");
    rmSync(outside, { recursive: true, force: true });
  });

  /** Runs `--keep-prior` after a fixed shell limit, such as a umask or a file-size limit. */
  const keepUnder = (root: string, limit: string) => spawnSync("sh", ["-c", `${limit} && exec "$0" "$@"`, "bun", rootCli, PLAN, "--keep-prior", "--root", root], { encoding: "utf8" });
  const mode = (root: string, path: string): number => lstatSync(join(root, path)).mode & 0o777;

  test("prior copy: --keep-prior replaces a hard link at a copy without writing the file it shares", () => {
    const root = rejected();
    write(root, "owner.md", "owner content\n");
    linkSync(join(root, "owner.md"), join(root, PRIOR));
    expect(keepUnder(root, "umask 002").status).toBe(0);
    expect(read(root, "owner.md")).toBe("owner content\n");
    expect(lstatSync(join(root, "owner.md")).nlink).toBe(1);
    expect(read(root, PRIOR)).toBe(read(root, PLAN));
  });

  test("prior copy: the copies are private from the start, and replacing a private copy under a 002 umask keeps it 0600", () => {
    const root = rejected();
    expect(keepUnder(root, "umask 002").status).toBe(0);
    for (const p of [PRIOR, PRIOR_EVIDENCE]) expect(mode(root, p)).toBe(0o600);
    // A private older copy, replaced under the same umask, gains no reader or writer.
    for (const p of [PRIOR, PRIOR_EVIDENCE]) writeFileSync(join(root, p), "older\n", { mode: 0o600 });
    for (const p of [PRIOR, PRIOR_EVIDENCE]) expect(mode(root, p)).toBe(0o600);
    const kept = keepUnder(root, "umask 002");
    expect({ code: kept.status, out: kept.stdout }).toEqual({ code: 0, out: "prior: kept round 1\n" });
    for (const p of [PRIOR, PRIOR_EVIDENCE]) expect(mode(root, p)).toBe(0o600);
    expect(read(root, PRIOR)).toBe(read(root, PLAN));
    expect(read(root, PRIOR_EVIDENCE)).toBe(read(root, EVIDENCE));
  });

  test("prior copy: a write that fails after a copy was created removes every copy it created and leaves no other name", () => {
    const root = rejected();
    const dir = join(root, DIR);
    // The evidence index copy is written first; a limit between the two sizes lets it finish and fails the spec copy halfway.
    const evidenceSize = lstatSync(join(root, EVIDENCE)).size;
    const blocks = Math.ceil(evidenceSize / 512);
    expect(blocks * 512).toBeLessThan(lstatSync(join(root, PLAN)).size);
    for (const limit of ["ulimit -f 0", `ulimit -f ${blocks}`]) {
      expect(cli(root, "--keep-prior").status).toBe(0);
      const others = readdirSync(dir)
        .filter((n) => !n.includes(".prior."))
        .sort();
      const failed = keepUnder(root, limit);
      expect(failed.status).toBe(2);
      expect(failed.stdout).toContain("cannot write the prior copy");
      // Neither copy is left, half written or whole, and no other name appeared.
      expect(readdirSync(dir).sort()).toEqual(others);
      expect(cli(root, "--changes").stdout).toBe("prior: missing\n");
    }
  });
});

describe("parallel waves", () => {
  /** One generated todo: its wave, its `Owns` entries (the default `src/<id>.ts`, or none for null), and what else differs from the default. */
  type Spec = { id: string; wave: number; owns?: string[] | null; refs?: string[]; commit?: boolean; qa?: string };
  type WaveOptions = { slice?: boolean; beforeBaseline?: (root: string) => void };
  const depsOf = (t: Spec): string[] => (t.wave === 1 ? ["T0"] : ["T1"]);
  const fileOf = (id: string): string => `src/${id.toLowerCase()}.ts`;
  const block = (t: Spec): string =>
    [
      `### ${t.id} — Part ${t.id}`,
      "",
      "- [ ] Open",
      `- Do: write part ${t.id}.`,
      "- Must not: break register.",
      `- Closes gap: ${t.id === "T1" ? "G1" : "G2"}.`,
      `- Depends on: ${depsOf(t).join(", ")}.`,
      `- References: ${(t.refs ?? ["src/app.ts:1-3"]).map((r) => `\`${r}\``).join(", ")}.`,
      ...(t.owns === null ? [] : [`- Owns: ${(t.owns ?? [fileOf(t.id)]).map((o) => `\`${o}\``).join(", ")}.`]),
      "- Acceptance: `bun test` passes.",
      `- QA scenario: ${t.qa ?? "happy — works; failure — empty name"}.`,
      "- Strict: no.",
      t.commit === false ? "- Commit: no." : `- Commit: yes — \`feat: part ${t.id}\`.`,
      "",
    ].join("\n");
  /** The fixture plan with its two todos replaced by the generated ones, in the waves they name. */
  const wavePlan =
    (specs: Spec[], options: WaveOptions) =>
    (text: string): string => {
      const waves = [...new Set(specs.map((t) => t.wave))].sort();
      const lines = waves.map(
        (w) =>
          `- Wave ${w}: ${specs
            .filter((t) => t.wave === w)
            .map((t) => t.id)
            .join(", ")}${w > 1 ? " — needs T1" : ""}\n`,
      );
      const slice = options.slice ? "- Slice S1 — parts. Independent test: `bun test` passes.\n" : "";
      return text.replace("- Wave 1: T1\n- Wave 2: T2 — needs T1\n", `${slice}${lines.join("")}`).replace(/### T1 — Add the greeting[\s\S]*?(?=## Final verification wave)/, `${specs.map(block).join("\n")}\n`);
    };
  const targetsOf = (specs: Spec[], options: WaveOptions): string[] => [...ALL_TARGETS.filter((t) => !/^(T[12]\.|dep:T[12]:)/.test(t)), ...specs.flatMap((t) => [`${t.id}.start`, `${t.id}.acceptance`, `${t.id}.qa`, ...depsOf(t).map((d) => `dep:${t.id}:${d}`)]), ...(options.slice ? ["slice:S1"] : [])];
  /** An approved build of the generated plan where T0 passed. */
  const waveBuild = (specs: Spec[], options: WaveOptions = {}): Scenario =>
    buildScenario({
      stopAfter: "T0",
      mutatePlan: wavePlan(specs, options),
      obligations: [{ id: "O1", targets: targetsOf(specs, options), evidenceIds: ["C1", "P1"], observed: "traced", plannedQa: "Q1", status: "verified" }],
      beforeBaseline: options.beforeBaseline,
    });
  /** Three todos of wave 1 with disjoint `Owns`, then `more`. */
  const three = (...more: Spec[]): Spec[] => [{ id: "T1", wave: 1 }, { id: "T2", wave: 1 }, { id: "T3", wave: 1 }, ...more];
  const resume = (root: string) => run(root, ["--review", "--resume"]);
  const head = (root: string): string => git(root, "rev-parse", "HEAD").toString().trim();
  /** T<n> builds outside a batch: it commits its own file and records its pass. */
  const passOne = (s: Scenario, id: string): void => {
    write(s.root, fileOf(id), `export const part = "${id}";\n`);
    git(s.root, "add", "--", fileOf(id));
    git(s.root, "commit", "-q", "-m", `feat: part ${id}`);
    const after = saveSnapshot(s.root, snapshot(s.root, `silly-skills/plan-builds/run/${id}`, { carry: s.carry }), s.spec);
    s.inputs.push({ todo: id, event: "pass", after, commit: { sha: head(s.root) } });
    writeBuild(s.root, { ...s.record, receipts: receipts(s.baseline, s.inputs) });
    setBoxes(s.root, [id]);
  };
  const writeWaveState = (root: string, state: unknown): void => {
    const dir = join(root, ".git/silly-skills/plan-builds/run/wave");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "state.json"), `${JSON.stringify(state)}\n`);
  };
  /** The resume JSON as the CLI prints it, compact, so a test can look for the key as text. */
  const compact = (root: string): string => {
    const p = spawnSync("bun", [rootCli, PLAN, "--review", "--resume", "--json", "--root", root], { encoding: "utf8" });
    return JSON.stringify(JSON.parse(p.stdout));
  };
  const COMMIT = "a".repeat(40);

  test("happy: three disjoint todos give three ids, and only resume mode adds the key", () => {
    const { root } = waveBuild(three());
    const result = resume(root);
    expect(result.errors).toEqual([]);
    expect(result.resumeEligible).toBe(true);
    expect(result.nextTodo).toBe("T1");
    expect(result.parallel).toEqual(["T1", "T2", "T3"]);
    expect(compact(root)).toContain('"parallel":["T1","T2","T3"]');
    for (const flags of [[], ["--review"]]) expect("parallel" in run(root, flags)).toBe(false);
    expect(["ready", "receipt"].some((k) => k in result)).toBe(false);
  });

  test("failure: an overlap between the first and the third pending todo gives no parallel key and one advisory line", () => {
    const { root } = waveBuild([
      { id: "T1", wave: 1, owns: ["src/"], refs: ["README.md"] },
      { id: "T2", wave: 1, owns: ["docs/t2.md"], refs: ["README.md"] },
      { id: "T3", wave: 1, owns: ["src/t3.ts"], refs: ["README.md"] },
    ]);
    const result = resume(root);
    expect(result.resumeEligible).toBe(true);
    expect(result.nextTodo).toBe("T1");
    expect("parallel" in result).toBe(false);
    expect(compact(root)).not.toContain('"parallel"');
    expect(result.gaps.filter((g) => g.startsWith("Owns overlap"))).toEqual(["Owns overlap in wave 1: T1 and T3 at `src/` and `src/t3.ts`"]);
  });

  test("four eligible todos give the first three; a missing Owns on the fourth gives none", () => {
    expect(resume(waveBuild(three({ id: "T4", wave: 1 })).root).parallel).toEqual(["T1", "T2", "T3"]);
    const missing = resume(waveBuild(three({ id: "T4", wave: 1, owns: null })).root);
    expect(missing.resumeEligible).toBe(true);
    expect("parallel" in missing).toBe(false);
  });

  test("an owner check or Commit: no on one todo gives no parallel", () => {
    const owner = resume(
      waveBuild([
        { id: "T1", wave: 1 },
        { id: "T2", wave: 1, qa: "happy — works; owner — the page, yes when it reads well" },
      ]).root,
    );
    expect(owner.resumeEligible).toBe(true);
    expect("parallel" in owner).toBe(false);
    const noCommit = resume(
      waveBuild([
        { id: "T1", wave: 1 },
        { id: "T2", wave: 1, commit: false },
      ]).root,
    );
    expect(noCommit.resumeEligible).toBe(true);
    expect("parallel" in noCommit).toBe(false);
  });

  test("an active todo, drift, or a wave marked serial gives no parallel", () => {
    const active = waveBuild(three());
    writeFileSync(join(active.root, fileOf("T1")), "partial\n");
    const partial = saveSnapshot(active.root, snapshot(active.root, "silly-skills/plan-builds/run/T1-recovery", { carry: active.carry }), active.spec);
    active.inputs.push({ todo: "T1", event: "recovery", after: partial, note: "T1 edits from an interrupted attempt; kept" });
    writeBuild(active.root, { ...active.record, receipts: receipts(active.baseline, active.inputs) });
    const activeResult = resume(active.root);
    expect([activeResult.resumeEligible, activeResult.activeTodo, "parallel" in activeResult]).toEqual([true, "T1", false]);

    const drift = waveBuild(three());
    writeFileSync(join(drift.root, "src/cli.ts"), `${CLI}// unrecorded\n`);
    const driftResult = resume(drift.root);
    expect([driftResult.recoveryRequired, "parallel" in driftResult]).toEqual([true, false]);

    const serial = waveBuild(three());
    writeWaveState(serial.root, { wave: 1, serial: true, todos: {} });
    const serialResult = resume(serial.root);
    expect([serialResult.resumeEligible, "parallel" in serialResult]).toEqual([true, false]);
    // A serial mark on another wave does not hold this one back.
    writeWaveState(serial.root, { wave: 2, serial: true, todos: {} });
    expect(resume(serial.root).parallel).toEqual(["T1", "T2", "T3"]);
  });

  test("a required recheck on a pending todo gives no parallel, and none without it", () => {
    const wave2 = (refs: string[]): Spec[] => [
      { id: "T1", wave: 1, owns: null, refs: ["README.md"] },
      { id: "T2", wave: 2, refs },
      { id: "T3", wave: 2, refs: ["README.md"] },
    ];
    const rechecked = waveBuild(wave2([fileOf("T1")]));
    passOne(rechecked, "T1");
    const result = resume(rechecked.root);
    expect(result.resumeEligible).toBe(true);
    expect(result.requiredRechecks).toEqual([{ todo: "T2", paths: [fileOf("T1")] }]);
    expect("parallel" in result).toBe(false);
    const plain = waveBuild(wave2(["README.md"]));
    passOne(plain, "T1");
    expect(resume(plain.root).parallel).toEqual(["T2", "T3"]);
  });

  test("a todo that references a path a sibling owns, or an untracked file, gives no parallel; an unrelated staged file still gives it", () => {
    const sibling = resume(
      waveBuild([
        { id: "T1", wave: 1 },
        { id: "T2", wave: 1, refs: [fileOf("T1")] },
      ]).root,
    );
    expect([sibling.resumeEligible, "parallel" in sibling]).toEqual([true, false]);
    const untracked = resume(
      waveBuild(
        [
          { id: "T1", wave: 1, refs: ["src/draft.ts"] },
          { id: "T2", wave: 1 },
        ],
        { beforeBaseline: (root) => write(root, "src/draft.ts", "draft\n") },
      ).root,
    );
    expect([untracked.resumeEligible, "parallel" in untracked]).toEqual([true, false]);
    const staged = resume(
      waveBuild(
        [
          { id: "T1", wave: 1 },
          { id: "T2", wave: 1 },
        ],
        {
          beforeBaseline: (root) => {
            write(root, "notes.md", "the owner's notes\n");
            git(root, "add", "--", "notes.md");
          },
        },
      ).root,
    );
    expect(staged.resumeEligible).toBe(true);
    expect(staged.parallel).toEqual(["T1", "T2"]);
  });

  test("after T1 passes outside a batch, the rest of its wave gets no parallel, and the next wave gets one", () => {
    const cases: Spec[][] = [
      // T1 lacks Owns.
      [
        { id: "T1", wave: 1, owns: null },
        { id: "T2", wave: 1 },
        { id: "T3", wave: 1 },
        { id: "T4", wave: 2 },
        { id: "T5", wave: 2 },
      ],
      // T1 alone overlaps T2.
      [
        { id: "T1", wave: 1, owns: [fileOf("T1"), fileOf("T2")] },
        { id: "T2", wave: 1 },
        { id: "T3", wave: 1 },
        { id: "T4", wave: 2 },
        { id: "T5", wave: 2 },
      ],
    ];
    for (const specs of cases) {
      const s = waveBuild(specs);
      expect("parallel" in resume(s.root)).toBe(false);
      passOne(s, "T1");
      const rest = resume(s.root);
      expect([rest.resumeEligible, rest.nextTodo, "parallel" in rest]).toEqual([true, "T2", false]);
      passOne(s, "T2");
      passOne(s, "T3");
      const next = resume(s.root);
      expect([next.resumeEligible, next.nextTodo, next.parallel]).toEqual([true, "T4", ["T4", "T5"]]);
    }
  });

  test("a todo that ends a slice stays out of the list and builds after the batch", () => {
    const { root } = waveBuild(
      [
        { id: "T1", wave: 1 },
        { id: "T2", wave: 1 },
        { id: "T3", wave: 1, owns: null },
      ],
      { slice: true },
    );
    const result = resume(root);
    expect(result.errors).toEqual([]);
    expect(result.parallel).toEqual(["T1", "T2"]);
  });

  test("a merged todo keeps its wave parallel; a finished, unmerged commit for nextTodo gives ready", () => {
    const s = waveBuild(three());
    passOne(s, "T1");
    writeWaveState(s.root, { wave: 1, serial: false, todos: { T1: { slot: 1, status: "merged", commit: COMMIT, landed: head(s.root) } } });
    expect(resume(s.root).parallel).toEqual(["T2", "T3"]);
    writeWaveState(s.root, { wave: 1, serial: false, todos: { T1: { slot: 1, status: "merged", commit: COMMIT, landed: head(s.root) }, T2: { slot: 2, status: "ready", commit: COMMIT }, T3: { slot: 3, status: "running" } } });
    const result = resume(s.root);
    expect(result.resumeEligible).toBe(true);
    // The unmerged rest of the batch is launched, so no new batch starts.
    expect([result.nextTodo, result.ready, result.launched, "parallel" in result]).toEqual(["T2", COMMIT, ["T2", "T3"], false]);
    expect(compact(s.root)).toContain(`"ready":"${COMMIT}"`);
    // A blocked todo is not ready.
    writeWaveState(s.root, { wave: 1, serial: true, todos: { T1: { slot: 1, status: "merged", commit: COMMIT, landed: head(s.root) }, T2: { slot: 2, status: "blocked" } } });
    expect(["ready", "parallel"].some((k) => k in resume(s.root))).toBe(false);
  });

  test("a required recheck on nextTodo turns ready into kept, so no child builds the finished todo again", () => {
    const s = waveBuild([
      { id: "T1", wave: 1, owns: null, refs: ["README.md"] },
      { id: "T2", wave: 2, refs: [fileOf("T1")] },
      { id: "T3", wave: 2 },
    ]);
    passOne(s, "T1");
    writeWaveState(s.root, { wave: 2, serial: false, todos: { T2: { slot: 1, status: "ready", commit: COMMIT } } });
    const result = resume(s.root);
    expect(result.nextTodo).toBe("T2");
    expect(result.requiredRechecks.map((r) => r.todo)).toEqual(["T2"]);
    expect(["ready" in result, "parallel" in result, result.kept]).toEqual([false, false, COMMIT]);
    expect(compact(s.root)).toContain(`"kept":"${COMMIT}"`);
    // Without the recheck the same commit is ready, and kept is absent.
    const plain = waveBuild([
      { id: "T1", wave: 1, owns: null, refs: ["README.md"] },
      { id: "T2", wave: 2 },
      { id: "T3", wave: 2 },
    ]);
    passOne(plain, "T1");
    writeWaveState(plain.root, { wave: 2, serial: false, todos: { T2: { slot: 1, status: "ready", commit: COMMIT } } });
    const ready = resume(plain.root);
    expect([ready.ready, "kept" in ready]).toEqual([COMMIT, false]);
  });

  test("a committed todo whose commit is HEAD gives receipt, with that commit's paths in drift", () => {
    const s = waveBuild(three());
    write(s.root, fileOf("T1"), 'export const part = "T1";\n');
    git(s.root, "add", "--", fileOf("T1"));
    git(s.root, "commit", "-q", "-m", "feat: part T1");
    writeWaveState(s.root, { wave: 1, serial: false, todos: { T1: { slot: 1, status: "committed", commit: COMMIT, landed: head(s.root) }, T2: { slot: 2, status: "ready", commit: COMMIT } } });
    const result = resume(s.root);
    expect(result.receipt).toBe("T1");
    expect(result.recoveryRequired).toBe(true);
    expect(result.drift).toEqual(expect.arrayContaining([`${fileOf("T1")} [head]`, `${fileOf("T1")} [index]`, `${fileOf("T1")} [worktree]`]));
    expect("parallel" in result).toBe(false);
    // Once HEAD moves on, the landed commit is no longer the one to record.
    write(s.root, "README.md", `${README}more\n`);
    git(s.root, "commit", "-q", "-am", "other");
    const moved = resume(s.root);
    expect(["receipt" in moved, moved.launched]).toEqual([false, ["T1", "T2"]]);
  });

  test("a launched batch not yet merged gives launched ahead of recovery, and no parallel; a serial wave names nextTodo alone; another wave gives none", () => {
    const s = waveBuild(three());
    // prepare --todos recorded the batch; the children wrote their results, and the merge has not run.
    writeWaveState(s.root, { wave: 1, serial: false, todos: Object.fromEntries(["T1", "T2", "T3"].map((id, k) => [id, { slot: k + 1, status: "running" }])) });
    const clean = resume(s.root);
    expect([clean.nextTodo, clean.launched, "parallel" in clean]).toEqual(["T1", ["T1", "T2", "T3"], false]);
    expect(compact(s.root)).toContain('"launched":["T1","T2","T3"]');
    // Drift in the main checkout asks for recovery, and the batch is still reported, so no child rebuilds T1.
    writeFileSync(join(s.root, "src/cli.ts"), `${CLI}// unrecorded\n`);
    const drift = resume(s.root);
    expect([drift.recoveryRequired, drift.nextTodo, drift.launched, "parallel" in drift]).toEqual([true, "T1", ["T1", "T2", "T3"], false]);
    writeWaveState(s.root, { wave: 1, serial: true, todos: { T1: { slot: 1, status: "running" }, T2: { slot: 2, status: "running" } } });
    expect(resume(s.root).launched).toEqual(["T1"]);
    writeWaveState(s.root, { wave: 2, serial: false, todos: { T4: { slot: 1, status: "running" } } });
    expect("launched" in resume(s.root)).toBe(false);
  });

  const WAVE_KEYS = ["parallel", "ready", "kept", "receipt", "launched"];
  /** The wave keys a resume JSON holds. */
  const waveKeysOf = (result: Record<string, unknown>): string[] => WAVE_KEYS.filter((k) => k in result);
  /** T<n>'s commit lands in the main checkout, as the merge makes it, without its receipt; the landed commit id. */
  const land = (s: Scenario, id: string): string => {
    write(s.root, fileOf(id), `export const part = "${id}";\n`);
    git(s.root, "add", "--", fileOf(id));
    git(s.root, "commit", "-q", "-m", `feat: part ${id}`);
    return head(s.root);
  };
  /** Another commit moves HEAD past the landed one. */
  const moveHead = (s: Scenario): void => {
    write(s.root, "README.md", `${README}more\n`);
    git(s.root, "commit", "-q", "-am", "other");
  };

  test("wave resume: R1, a committed todo whose landed commit is no longer HEAD is named first in launched, with no receipt and no parallel", () => {
    const s = waveBuild(three());
    const landed = land(s, "T1");
    moveHead(s);
    writeWaveState(s.root, { wave: 1, serial: false, todos: { T1: { slot: 1, status: "committed", commit: COMMIT, landed }, T2: { slot: 2, status: "ready", commit: COMMIT }, T3: { slot: 3, status: "running" } } });
    const result = resume(s.root);
    expect([result.nextTodo, result.launched, "receipt" in result, "parallel" in result]).toEqual(["T1", ["T1", "T2", "T3"], false, false]);
    expect(compact(s.root)).toContain('"launched":["T1","T2","T3"]');
  });

  test("wave resume: R2, a merged todo without a pass receipt is named in launched, with no parallel", () => {
    const s = waveBuild(three());
    const landed = land(s, "T1");
    writeWaveState(s.root, { wave: 1, serial: false, todos: { T1: { slot: 1, status: "merged", commit: COMMIT, landed } } });
    const result = resume(s.root);
    expect([result.nextTodo, result.launched, "parallel" in result]).toEqual(["T1", ["T1"], false]);
  });

  test("wave resume: R3, a serial wave whose nextTodo is blocked names nextTodo alone in launched", () => {
    const s = waveBuild(three());
    writeWaveState(s.root, { wave: 1, serial: true, todos: { T1: { slot: 1, status: "blocked" }, T2: { slot: 2, status: "running" } } });
    const result = resume(s.root);
    expect([result.nextTodo, result.launched, "parallel" in result]).toEqual(["T1", ["T1"], false]);
  });

  test("wave resume: R4, a serial wave whose nextTodo is running names nextTodo alone in launched", () => {
    const s = waveBuild(three());
    writeWaveState(s.root, { wave: 1, serial: true, todos: { T1: { slot: 1, status: "running" }, T2: { slot: 2, status: "ready", commit: COMMIT } } });
    const result = resume(s.root);
    expect([result.nextTodo, result.launched, "ready" in result, "parallel" in result]).toEqual(["T1", ["T1"], false, false]);
  });

  test("wave resume: R5, a serial wave whose nextTodo is committed after HEAD moved names nextTodo alone in launched", () => {
    const s = waveBuild(three());
    const landed = land(s, "T1");
    moveHead(s);
    writeWaveState(s.root, { wave: 1, serial: true, todos: { T1: { slot: 1, status: "committed", commit: COMMIT, landed }, T2: { slot: 2, status: "blocked" } } });
    const result = resume(s.root);
    expect([result.nextTodo, result.launched, "receipt" in result, "parallel" in result]).toEqual(["T1", ["T1"], false, false]);
  });

  test("wave resume: R6, a serial wave whose nextTodo failed with handed-over work gives no wave key and asks for recovery", () => {
    const s = waveBuild(three());
    // The merge handed the blocked child's work to the main checkout, uncommitted.
    write(s.root, fileOf("T1"), 'export const part = "T1 partial";\n');
    writeWaveState(s.root, { wave: 1, serial: true, todos: { T1: { slot: 1, status: "failed", commit: null } } });
    const result = resume(s.root);
    expect([result.nextTodo, result.recoveryRequired, waveKeysOf(result)]).toEqual(["T1", true, []]);
  });

  test("wave resume: R7, a serial wave whose nextTodo failed with nothing handed over gives no wave key and no recovery; once it passes, ready holds the sibling's commit", () => {
    const s = waveBuild(three());
    writeWaveState(s.root, { wave: 1, serial: true, todos: { T1: { slot: 1, status: "failed", commit: null }, T2: { slot: 2, status: "ready", commit: COMMIT } } });
    const first = resume(s.root);
    expect([first.resumeEligible, first.nextTodo, first.recoveryRequired, waveKeysOf(first)]).toEqual([true, "T1", false, []]);
    passOne(s, "T1");
    const after = resume(s.root);
    expect([after.resumeEligible, after.nextTodo, after.recoveryRequired, after.ready, waveKeysOf(after)]).toEqual([true, "T2", false, COMMIT, ["ready"]]);
  });

  test("an invalid wave state gives no parallel and one advisory line", () => {
    const s = waveBuild(three());
    const dir = join(s.root, ".git/silly-skills/plan-builds/run/wave");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "state.json"), "{ not json\n");
    const result = resume(s.root);
    expect(result.resumeEligible).toBe(true);
    expect("parallel" in result).toBe(false);
    expect(result.gaps).toContain("The wave state in the run directory is not a valid wave state, so the wave builds one todo at a time");
  });

  const REFUSED = "The git setup can run a project command on a working file, so the wave builds one todo at a time: ";

  test("no project command: X14, the check called alone with a filter driver, a modified file that names it, and a monitor hook returns a reason and runs neither; resume holds no parallel", () => {
    const outside = tempDir();
    const clean = join(outside, "clean-ran");
    const monitor = join(outside, "monitor-ran");
    const hook = join(outside, "monitor-hook");
    writeFileSync(hook, `#!/bin/sh\ntouch '${monitor}'\nexit 1\n`, { mode: 0o755 });
    const s = waveBuild(three(), {
      beforeBaseline: (root) => {
        write(root, ".gitattributes", "data.txt filter=host\n");
        write(root, "data.txt", "aaaa\n");
        git(root, "add", "--", ".gitattributes", "data.txt");
        git(root, "commit", "-q", "-m", "data");
        // The driver and the hook live in the fixture repository's own configuration.
        git(root, "config", "filter.host.clean", `touch '${clean}' && cat`);
        git(root, "config", "core.fsmonitor", hook);
        // Same size, new bytes: git hashes the file through the filter to compare it.
        write(root, "data.txt", "bbbb\n");
      },
    });
    const markers = () => [existsSync(clean), existsSync(monitor)];
    const reset = () => {
      for (const m of [clean, monitor]) rmSync(m, { force: true });
    };
    // A plain git status in this fixture runs both.
    reset();
    git(s.root, "status", "--porcelain");
    expect(markers()).toEqual([true, true]);
    reset();
    expect(conversionRefusal(s.root)).toBe("the git configuration holds a filter driver command, filter.host.clean");
    expect(markers()).toEqual([false, false]);
    // Resume's earlier reads may run the monitor, so no marker is asserted after it.
    const result = resume(s.root);
    expect([result.errors, result.resumeEligible, result.nextTodo, "parallel" in result]).toEqual([[], true, "T1", false]);
    expect(result.gaps).toContain(`${REFUSED}the git configuration holds a filter driver command, filter.host.clean`);
  });

  test("no project command: X15, resume in a checkout that holds a submodule gives no parallel", () => {
    const s = waveBuild(three(), {
      beforeBaseline: (root) => {
        const lib = tempDir();
        git(lib, "init", "-q");
        writeFileSync(join(lib, "engine.h"), "int engine_start(void);\n");
        git(lib, "add", "-A");
        git(lib, "commit", "-q", "-m", "engine");
        git(root, "-c", "protocol.file.allow=always", "submodule", "add", "-q", lib, "lib/engine");
        git(root, "commit", "-q", "-m", "add the engine");
      },
    });
    const result = resume(s.root);
    expect([result.errors, result.resumeEligible, result.nextTodo, "parallel" in result]).toEqual([[], true, "T1", false]);
    expect(result.gaps).toContain(`${REFUSED}HEAD's tree holds a submodule, lib/engine`);
  });

  test("--todo --slot prints the slot rules with the paths and the todo digest filled in", () => {
    const { root } = waveBuild(three({ id: "T4", wave: 1, owns: null }));
    const slot = join(root, ".git/silly-skills/plan-builds/run/slots/1");
    mkdirSync(slot, { recursive: true });
    const cli = (...args: string[]) => spawnSync("bun", [rootCli, PLAN, "--root", root, ...args], { encoding: "utf8" });
    const plain = cli("--todo", "T2");
    const p = cli("--todo", "T2", "--slot", slot);
    expect(p.status).toBe(0);
    const folder = join(root, ".git/silly-skills/plan-builds/run/wave/T2");
    const digest = todoDigest(parsePlan(read(root, PLAN)).todos.find((t) => t.id === "T2") as Todo);
    expect(p.stdout).toStartWith(plain.stdout.trimEnd());
    const rules = p.stdout.slice(plain.stdout.trimEnd().length);
    expect(rules).toContain("Slot rules for T2. They override the ordinary todo child rules:");
    expect(rules).toContain(`in the slot, \`${slot}\`, never in the main checkout`);
    expect(rules).toContain("only the owned paths, `src/t2.ts`,");
    expect(rules).toContain("Never commit the plan directory.");
    expect(rules).toContain(`\`${folder}/checks/<check id>\``);
    expect(rules).toContain(`\`${folder}/commit\``);
    expect(rules).toContain(`\`${folder}/digest\`: \`${digest}\``);
    expect(rules).toContain(`\`${folder}/note\``);
    expect(rules).toContain("Record no receipt, not a block receipt either.");
    expect(rules).toContain("`TODO-RESULT: READY T2 (<sha>)`");
    expect(rules).toContain(`\`${folder}/blocked\``);
    expect(rules).toContain("`TODO-RESULT: BLOCKED T2 (<reason>)`");
    // A todo without Owns, a gate, a missing slot, and --slot without --todo exit 2.
    for (const args of [
      ["--todo", "T4", "--slot", slot],
      ["--todo", "F1", "--slot", slot],
      ["--todo", "T2", "--slot", join(root, "missing")],
      ["--slot", slot],
    ]) {
      const bad = cli(...args);
      expect(bad.status).toBe(2);
      expect(bad.stdout).toStartWith("error: ");
    }
  });
});
