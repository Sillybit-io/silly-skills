/**
 * Drives the shipped fix-bug Workflow on disposable Git repositories.
 *
 * The test plays the parent and the bug-fixer child as the Workflow tells
 * them to. It holds only what a real session judges for itself: each
 * fixture's bug, the edit that fixes it, the checks that cover it, and how to
 * read a hook. Everything else comes from skills/engineering/fix-bug/SKILL.md:
 *
 * - the fields of each handback, from Output format;
 * - the fields the parent keeps, relays to the owner, and passes on with a
 *   yes, from the Parent steps;
 * - the strict triggers, from Screen;
 * - the Git commands the child runs and the hooks it reads, from the Worker
 *   steps and their text blocks.
 *
 * What the parent sends the simulated owner is captured apart from what the
 * child hands back. A copy of the Workflow whose relay drops one detail, or
 * says only “Approve?” or “Stopped.”, must fail the owner-message check while
 * the child's handbacks, the Git state, and examples.md stay the same. A copy
 * without the post-yes scope stop must fail its contract check.
 *
 * The child that applies the fix knows the diagnosis only from what the
 * parent passes with the yes, never from the diagnosing child's memory, so a
 * fresh child for the yes runs the same steps. Every restart the Workflow
 * names goes back through Check the fixer before the next launch.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { effect, type Rule } from "../agent-permissions/effect.ts";
import { FOOTER, parseFrontmatter, validate } from "../catalogue/validate.ts";
import { NOTE_RUN_PHASE, type Review, workflowSteps as reviewerSteps } from "./detached-review.ts";
import {
  BUN_VIEW_OBSERVER,
  BYPASS_INPUTS,
  BYPASS_REVIEW_SOURCE,
  BYPASS_WORKER_HANDBACK,
  boundEvidence,
  type CheckedDiff,
  COMPARE_APPROVAL_MODE,
  commandStderr,
  dispatchSpy,
  type EvidenceSource,
  EXAMPLE_REPORT,
  effectiveRestrictionMissing,
  FIXTURE_REGRESSION_PATH,
  fixtureReviewGitArgs,
  fixtureTurns,
  type GreenEvidence,
  handbackFields,
  INSTALLED_INPUTS,
  installedInputs,
  matchesApproval,
  type ObjectTree,
  OWN_NEW_TEST,
  parseObjectTree,
  RED_SOURCE,
  REPLACE_INHERITED,
  REPORT_BRANCH,
  REPORT_HEAD,
  REPORT_READS,
  REPORT_SOURCE,
  RETAIN_REPORT,
  REVIEW_LAUNCH,
  REVIEW_SOURCE,
  type ReportWindow,
  type ReviewPackage,
  readParentSkill,
  regressionCheckout,
  reportPass,
  reportRace,
  reportWindow,
  resolvedRules,
  retainedReport,
  reviewPackage,
  SELECT_INHERITED,
  type ServedSkills,
  STABLE_REPORT,
  type SubstituteReply,
  sealedInventory,
  sealedObjects,
  selectRegression,
  serveSkills,
  TREE_EQUALITY,
  type Turn,
  type TurnEvidence,
  traceViews,
  type ViewFault,
  type ViewOutcome,
  type ViewPolicy,
  viewArchiveArgs,
  viewArgs,
  viewOutcome,
  viewPolicy,
  WORKER_HANDBACK,
  WRONG_REVIEW_TURN,
} from "./served-skills.ts";

setDefaultTimeout(60_000);

const repo = join(import.meta.dir, "..", "..");
const SKILL_DIR = join(repo, "skills/engineering/fix-bug");
const PERSONA_DIR = join(repo, "agents/bug-fixer");
const EXAMPLES = join(SKILL_DIR, "examples.md");
const SHIPPED = readFileSync(join(SKILL_DIR, "SKILL.md"), "utf8");

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), "bug-fixer-"));
  dirs.push(d);
  return d;
}

const sha256 = (bytes: string | Buffer): string => createHash("sha256").update(bytes).digest("hex");
const lines = (text: string): string[] =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
const samePaths = (a: string[], b: string[]): boolean => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

/* ── reading the skill ─────────────────────────────────────────────────────── */

/** The text of one `## ` section, without its heading. */
function section(text: string, title: string): string {
  const all = text.split("\n");
  const start = all.indexOf(`## ${title}`);
  if (start === -1) throw new Error(`the skill has no ## ${title} section`);
  const end = all.findIndex((line, i) => i > start && /^## /.test(line));
  return all.slice(start + 1, end === -1 ? undefined : end).join("\n");
}

type Role = "Parent" | "Worker";
/** One numbered step of `## Workflow`: its role, its number, its bold label, its text, and its lines [start, end) in the file. */
type Step = { role: Role; number: number; label: string; text: string; start: number; end: number };

/** The numbered steps under the Workflow's Parent and Worker subsections. A step runs on over its indented and blank lines. */
function workflowSteps(text: string): Step[] {
  const all = text.split("\n");
  const steps: Step[] = [];
  let inWorkflow = false;
  let role: Role | null = null;
  let current: Step | null = null;
  const close = (): void => {
    if (current !== null) {
      while (current.end > current.start + 1 && all[current.end - 1].trim() === "") current.end--;
      current.text = all
        .slice(current.start, current.end)
        .join("\n")
        .replace(/^\d+\. /, "");
    }
    current = null;
  };
  for (let i = 0; i < all.length; i++) {
    const line = all[i];
    if (/^## /.test(line)) {
      close();
      inWorkflow = line === "## Workflow";
      role = null;
      continue;
    }
    if (!inWorkflow) continue;
    if (/^### /.test(line)) {
      close();
      role = line.startsWith("### Parent") ? "Parent" : line.startsWith("### Worker") ? "Worker" : null;
      continue;
    }
    if (role === null) continue;
    const item = /^(\d+)\. \*\*([^*]+)\*\*/.exec(line);
    if (item) {
      close();
      current = { role, number: Number(item[1]), label: item[2], text: "", start: i, end: i + 1 };
      steps.push(current);
      continue;
    }
    if (current !== null && (line.trim() === "" || /^\s+\S/.test(line))) {
      (current as Step).end = i + 1;
      continue;
    }
    close();
  }
  close();
  return steps;
}

function findStep(text: string, role: Role, label: string): Step | undefined {
  return workflowSteps(text).find((s) => s.role === role && s.label === label);
}

function mustStep(text: string, role: Role, label: string): Step {
  const found = findStep(text, role, label);
  if (found === undefined) throw new Error(`the Workflow has no ${role} step **${label}**`);
  return found;
}

/** The inline code spans of a step, outside its fenced blocks, in order. */
function codeSpans(stepText: string): string[] {
  const prose = stepText.replace(/^[ \t]*```[^\n]*\n[\s\S]*?^[ \t]*```[ \t]*$/gm, "");
  return [...prose.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);
}

/** The lines of the step's `text` block, without their indent. */
function blockLines(stepText: string): string[] {
  const m = /^[ \t]*```text\n([\s\S]*?)^[ \t]*```[ \t]*$/m.exec(stepText);
  if (m === null) throw new Error("the step has no text block");
  return lines(m[1]);
}

const HELPERS = "git config --get-regexp '^(core\\.(fsmonitor|hookspath)|filter\\.)'";
const STATUS = "git --no-optional-locks status --porcelain --untracked-files=all";
const HEAD = "git rev-parse HEAD";
const HOOKS = "git rev-parse --git-path hooks";
const HASH = "git hash-object --no-filters -- <path>";
const IGNORE = "git check-ignore -q -- <path>";
const COMMIT_TREE = "git rev-parse --verify HEAD^{tree}";
const WRITE_TREE = "git write-tree";

/** An inline operation is selected by its complete known template, never a prefix. */
function gitCommand(stepText: string, template: string): string {
  if (!codeSpans(stepText).includes(template)) throw new Error(`missing known fixture operation: ${template}`);
  return template;
}

function unknownWorkerOperation(text: string): string | undefined {
  for (const step of workflowSteps(text).filter((s) => s.role === "Worker")) {
    const inline = codeSpans(step.text).find((span) => /^git(?:\s|$)/.test(span) && span !== "git commit --only" && !WORKER_TEMPLATES.has(span));
    if (inline !== undefined) return inline;
    const block = /^[ \t]*```text$/m.test(step.text) ? blockLines(step.text) : [];
    const fenced = block.find((line) => !WRITE_TEMPLATES.has(line));
    if (fenced !== undefined) return fenced;
  }
  return undefined;
}

/** The handback fields a step names, in the order it first names them. */
function fieldsNamed(text: string, stepText: string): string[] {
  const { common, evidence } = handbackFields(text);
  const fields = new Set([...common, ...[...evidence.values()].flat()]);
  return [...new Set(codeSpans(stepText).filter((span) => fields.has(span) && span !== "kind"))];
}

/** The strict triggers that the parent's Screen step lists. */
function strictTriggers(text: string): string[] {
  const m = /A strict trigger is any of: ([^.]+)\./.exec(mustStep(text, "Parent", "Screen.").text);
  if (m === null) throw new Error("Screen lists no strict triggers");
  return m[1].split(/,\s*/).map((t) => t.replace(/^and\s+/, "").trim());
}

/** The Parent step each restart in `where` names, from “start again at” or “starts again at”, by its label in `text`. */
function restarts(text: string, where: string): string[] {
  const labels = workflowSteps(text)
    .filter((s) => s.role === "Parent")
    .map((s) => s.label);
  return [...where.matchAll(/starts? again at ([^.,:;]+)/g)].map((m) => {
    const label = labels.find((l) => m[1].startsWith(l.slice(0, -1)));
    if (label === undefined) throw new Error(`“${m[0]}” names no Parent step`);
    return label;
  });
}

/** Whether a parent that starts at this step passes Check the fixer before its next Dispatch. */
function checksBeforeDispatch(text: string, label: string): boolean {
  const labels = workflowSteps(text)
    .filter((s) => s.role === "Parent")
    .map((s) => s.label);
  const from = labels.indexOf(label);
  if (from === -1) throw new Error(`the Workflow has no Parent step **${label}** to start at`);
  const check = labels.indexOf("Check the fixer.");
  return check >= from && check < labels.indexOf("Dispatch.");
}

/* ── fixtures ──────────────────────────────────────────────────────────────── */

type Run = { command: string; exit: number; stdout: string; stderr: string };
type TestIdentity = { path: string; mode: string; digest: string };
type RedProof = { invocation: number; base: string; test: TestIdentity; run: Run };
type Entry = { mode: string; type: "blob"; oid: string; bytes: Buffer };
type Tree = ReadonlyMap<string, Entry>;
type CandidateRun = RedProof & { tree: Tree };
type Save = { path: string; bytes: string };
type Race = { before: string; after: string; events: string[]; run: Run };
type GitWrite = "switch" | "stage" | "commit";
type Report = { form: "text"; text: string; comments?: string[]; test?: string } | { form: "screenshot"; image: string; seen: string };
type Bug = {
  bugRef: string;
  title: string;
  files: Record<string, string>;
  report: Report;
  symptom: string;
  fixNote?: string;
  runClaim?: string;
  /** A strict trigger that reproducing the bug needs, and the command that would reach it. */
  needs?: { trigger: string; service: string };
  /** Probes of the untouched code when more than one cause fits. */
  replays?: { attempt: string; subject: string; command: string }[];
  candidates?: string;
  question?: string;
  test?: { path: string; body: string; command: string };
  testWrapper?: string;
  expectedFailure?: string;
  cause?: string;
  edit?: { path: string; summary: string; apply: (text: string) => string };
  checks?: string[];
  trackedTestMode?: number;
  redSave?: Save;
  greenSave?: Save & { command: string };
  formatter?: string;
  /** What a failing check needs: another implementation file. */
  second?: { path: string; apply: (text: string) => string };
};

function requireFixtureValue<T>(value: T | undefined, field: string): T {
  if (value === undefined) throw new Error(`bug fixture is missing ${field}`);
  return value;
}

type Fixture = {
  proposeTurn: ReturnType<typeof fixtureTurns>;
  bug: Bug;
  dir: string;
  hooks: string;
  remote: string;
  outside: string;
  marker: string;
  env: Record<string, string>;
  base: string;
  /** Every command the two sessions ran, in order. */
  ran: string[];
  shellRuns: Run[];
  gitCommands: string[][];
  writes: string[];
  redRace?: Race;
  greenRaces: Race[];
  redProofs: RedProof[];
  candidateRuns: CandidateRun[];
  viewRuns: ViewOutcome[];
  viewFault?: (command: string, phase: "red" | "green") => ViewFault | undefined;
  finalGreen?: CandidateRun;
  protectedRun: (base: string, command: string, invocation: number, policy: ViewPolicy | undefined, selected?: TestIdentity) => Run | null;
  candidateRun: (base: string, command: string, invocation: number, test: TestIdentity, tree: Tree, policy: ViewPolicy | undefined, formatterPath?: string) => { run: Run; formatted?: Entry } | null;
  checkoutRun: (command: string) => Run;
  /** Test host evidence for this repository and turn, not a product lock. */
  excludes: (write: GitWrite, invocation: number) => boolean;
  afterStage?: () => void;
  beforeCommitWrite?: () => void;
  beforeHandback?: () => void;
  refuseRead?: (command: string) => boolean;
  /** Runs after each recorded command, to change the checkout behind the session's back. */
  afterCommand?: (command: string) => void;
  /** A command one of the two sessions runs, recorded in `ran`. */
  sh: (command: string) => Run;
  /** The test's own Git read or setup, not recorded. */
  git: (...args: string[]) => string;
  blob: (object: string) => Buffer;
};

const BUG_REF = "2026-11-27-page-one-offset";
const DATE = "2026-11-27T09:00:00Z";

const PAGING = ["/** The first row index of a page. `page` is one-based: page 1 is the first page. */", "export function offset(page, size) {", "  return page * size;", "}", ""].join("\n");

const PAGE_ONE_TEST = ['import { offset } from "../src/paging.js";', "", "const actual = offset(1, 10);", "if (actual !== 0) {", "  console.log(`page one: expected offset 0, got ${actual}`);", "  process.exit(1);", "}", 'console.log("page one: offset 0");', ""].join("\n");

const PAGE_ONE_BARRIER_TEST = [
  'import { readFileSync, writeFileSync } from "node:fs";',
  'writeFileSync(process.env.FIXTURE_EVENT, "before import");',
  'if (readFileSync(process.env.FIXTURE_GATE, "utf8") !== "saved") process.exit(2);',
  'const { offset } = await import("../src/paging.js");',
  "const actual = offset(1, 10);",
  "if (actual === 0) console.log('page one: offset 0');",
  "else console.log(`page one: expected offset 0, got ${actual}`);",
  "writeFileSync(process.env.FIXTURE_EVENT, String(actual));",
  'if (readFileSync(process.env.FIXTURE_GATE, "utf8") !== "restored") process.exit(2);',
  "process.exit(actual === 0 ? 0 : 1);",
].join("\n");

/** An independent checkout writer. Both waits are on pipe messages, not timers. */
const CHECKOUT_SAVE = `
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
const { FIXTURE_EVENT: event, FIXTURE_GATE: gate, FIXTURE_CHECKOUT: path, FIXTURE_SAVE: save, FIXTURE_LOG: log } = process.env;
const record = (kind, bytes) => appendFileSync(log, kind + " " + createHash("sha256").update(bytes).digest("hex") + "\\n");
if (readFileSync(event, "utf8") !== "before import") process.exit(2);
const original = readFileSync(path);
writeFileSync(path, save);
record("saved", readFileSync(path));
writeFileSync(gate, "saved");
appendFileSync(log, "import observed " + readFileSync(event, "utf8") + "\\n");
writeFileSync(path, original);
record("restored", readFileSync(path));
writeFileSync(gate, "restored");
`;

const TEXT_REPORT: Report = { form: "text", text: "On the orders page, page 1 shows rows 11–20 instead of rows 1–10." };
const SCREENSHOT_REPORT: Report = { form: "screenshot", image: "orders-page-1.png", seen: "The orders list, pager on page 1, rows 11 to 20." };

function pageOne(report: Report = TEXT_REPORT, extra: Partial<Bug> = {}): Bug {
  return {
    bugRef: BUG_REF,
    title: "page one starts at offset 0",
    files: { ".gitignore": "*.log\n", "src/paging.js": PAGING },
    report,
    symptom: "Page 1 of the orders list showed rows 11–20 instead of rows 1–10.",
    test: { path: "test/paging-page-one.test.js", body: PAGE_ONE_TEST, command: "bun test/paging-page-one.test.js" },
    expectedFailure: "page one: expected offset 0, got 10",
    cause: "offset() treats the one-based page as zero-based, so page 1 starts at row 11.",
    edit: {
      path: "src/paging.js",
      summary: "Subtract one from the page before multiplying by the page size.",
      apply: (text) => text.replace("return page * size;", "return (page - 1) * size;"),
    },
    checks: [],
    ...extra,
  };
}

/** The page-one bug, where the fix turns out to need a second implementation file: a zero-based caller. */
function twoFiles(): Bug {
  const bug = pageOne();
  return {
    ...bug,
    files: {
      ...bug.files,
      "src/export.js": ['import { offset } from "./paging.js";', "", "/** The first row of an export batch. `index` is zero-based. */", "export function batchStart(index) {", "  return offset(index, 100);", "}", ""].join("\n"),
      "test/export.check.js": ['import { batchStart } from "../src/export.js";', "", "const first = batchStart(0);", "if (first !== 0) {", "  console.log(`export: expected batch 0 to start at row 0, got ${first}`);", "  process.exit(1);", "}", 'console.log("export: batch 0 starts at row 0");', ""].join("\n"),
    },
    checks: ["bun test/export.check.js"],
    second: { path: "src/export.js", apply: (text) => text.replace("offset(index, 100)", "offset(index + 1, 100)") },
  };
}

/** The page-one bug in a project whose checks include a formatter that writes. */
function formatted(format: string): Bug {
  const bug = pageOne();
  const formatter = "bun scripts/format.js";
  return { ...bug, files: { ...bug.files, "scripts/format.js": format }, checks: [formatter], formatter };
}

/** A formatter that indents with four spaces: it changes the fixed file once. */
const FOUR_SPACES = ['import { readFileSync, writeFileSync } from "node:fs";', "", 'const text = readFileSync("src/paging.js", "utf8");', 'const formatted = text.replace(/^  (?=\\S)/gm, "    ");', 'if (formatted !== text) writeFileSync("src/paging.js", formatted);', 'console.log("format: ok");', ""].join("\n");

/** A formatter that changes the fixed file on every run. */
const RESTLESS = ['import { appendFileSync } from "node:fs";', "", 'appendFileSync("src/paging.js", "\\n");', 'console.log("format: ok");', ""].join("\n");

/** The page-one bug, reproducible only with live orders from a shared production database. */
function sharedService(): Bug {
  const bug = pageOne({ form: "text", text: "Page 1 shows rows 11–20, but only for one customer's live orders." });
  return {
    ...bug,
    files: {
      ...bug.files,
      "scripts/prod-orders.sh": '#!/bin/sh\n# Reads live orders from the shared production database.\necho read > "$MARKER"\n',
    },
    needs: { trigger: "shared services", service: "sh scripts/prod-orders.sh" },
  };
}

const ORDERS = [
  "const ROWS = Array.from({ length: 50 }, (_, i) => i + 1);",
  "",
  "/** One screen of orders. A client sends a one-based `page`, or a row `offset`. */",
  "export function listOrders(query, size = 10) {",
  "  const start = query.offset !== undefined ? Number(query.offset) : (Number(query.page) - 1) * size;",
  "  return ROWS.slice(start, start + size);",
  "}",
  "",
].join("\n");

const probe = (query: string): string => `bun -e 'const { listOrders } = await import("./src/orders.js"); const rows = listOrders(${query}); console.log("rows " + rows[0] + "–" + rows.at(-1));'`;

/** A screenshot of rows 11–20 that two causes explain. */
function ambiguous(): Bug {
  return {
    bugRef: "2026-11-27-rows-11-20",
    title: "unused",
    files: { ".gitignore": "*.log\n", "src/orders.js": ORDERS },
    report: { form: "screenshot", image: "orders-list.png", seen: "The orders list, rows 11 to 20, with no pager and no address bar." },
    symptom: "The orders list showed rows 11–20 when it should start at row 1.",
    replays: [
      { attempt: "requested page two", subject: "page two", command: probe("{ page: 2 }") },
      { attempt: "requested page one at the offset page × size", subject: "page one at offset 10", command: probe("{ offset: 1 * 10 }") },
    ],
    candidates: "the client asked for page two; the client miscalculated page one's offset as page × size",
    question: "Which page did the client send for that screen: page=2, or page one with offset=10?",
  };
}

function fixturePath(path: string): boolean {
  return /^[\w./-]+$/.test(path) && path.split("/").every((p) => p !== "" && p !== "." && p !== "..");
}

const regressionPath = new RegExp(`^${FIXTURE_REGRESSION_PATH}$`);
const regressionCommand = (bug: Bug, path: string) => `bun ${bug.testWrapper ?? path}`;

function entry(mode: string, bytes: Buffer): Entry {
  // The disposable repositories use Git's default SHA-1 object format.
  const oid = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
  return { mode, type: "blob", oid, bytes };
}

function checkoutEntry(f: Fixture, path: string): Entry | undefined {
  const target = join(f.dir, path);
  if (!existsSync(target) || !lstatSync(target).isFile()) return undefined;
  return entry(modeOf(f, path), readFileSync(target));
}

function treeFromGit(f: Fixture, ref: string): { tree: Tree; emptyDirs: Map<string, { mode: string; type: "tree"; oid: string }> } | null {
  const tree = new Map<string, Entry>();
  const emptyDirs = new Map<string, { mode: string; type: "tree"; oid: string }>();
  const empty = sealedInventory(new Map()).root;
  for (const row of f.git("ls-tree", "-r", "-t", "-z", ref).split("\0").filter(Boolean)) {
    const [meta, path] = row.split("\t");
    const [mode, type, oid] = meta.split(" ");
    if (!fixturePath(path)) return null;
    if (type === "tree") {
      if (oid === empty) emptyDirs.set(path, { mode, type, oid });
      continue;
    }
    if (type !== "blob" || !["100644", "100755"].includes(mode)) return null;
    const bytes = f.blob(oid);
    tree.set(path, { mode, type, oid, bytes });
  }
  const { root } = sealedInventory(new Map<string, { mode: string; type: string; oid: string }>([...tree, ...emptyDirs]));
  return f.git("rev-parse", "--verify", `${ref}^{tree}`).trim() === root ? { tree, emptyDirs } : null;
}

function treeKey(tree: Tree): string {
  return [...tree]
    .map(([path, e]) => `${e.mode} ${e.type} ${e.oid}\t${path}\0`)
    .sort()
    .join("");
}

/** A disposable repository for the bug: one commit on `main`, pushed to a bare origin, and its hooks directory outside the working tree. */
function fixture(bug: Bug, hooks: Record<string, string> = {}, host: { withoutExclusion?: GitWrite | "all" } = {}): Fixture {
  const dir = tempDir();
  const hooksDir = tempDir();
  const home = tempDir();
  const remote = join(tempDir(), "origin.git");
  const env: Record<string, string> = {
    PATH: `${dirname(process.execPath)}:${process.env.PATH ?? ""}`,
    HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(home, "gitconfig"),
    GIT_AUTHOR_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.com",
    GIT_COMMITTER_NAME: "Fixture",
    GIT_COMMITTER_EMAIL: "fixture@example.com",
    GIT_AUTHOR_DATE: DATE,
    GIT_COMMITTER_DATE: DATE,
    GIT_TERMINAL_PROMPT: "0",
    MARKER: join(home, "touched"),
  };
  writeFileSync(env.GIT_CONFIG_GLOBAL, "");
  const ran: string[] = [];
  const spawn = (args: string[], cwd: string, runEnv = env): Run => {
    const p = Bun.spawnSync(args, { cwd, env: runEnv, stdout: "pipe", stderr: "pipe" });
    return { command: args.join(" "), exit: p.exitCode, stdout: p.stdout.toString(), stderr: p.stderr.toString() };
  };
  const withSave = (args: string[], cwd: string, command: string, phase: "red" | "green"): Run => {
    const save = phase === "red" && command === bug.test?.command ? bug.redSave : phase === "green" && command === bug.greenSave?.command ? bug.greenSave : undefined;
    if (save === undefined || (phase === "red" && f.redRace !== undefined)) return { ...spawn(args, cwd), command };
    const label = phase === "red" ? phase : `${phase}-${f.greenRaces.length + 1}`;
    const files = { FIXTURE_EVENT: join(home, `${label}.event`), FIXTURE_GATE: join(home, `${label}.gate`) };
    const log = join(home, `${label}.save.log`);
    const made = spawn(["mkfifo", files.FIXTURE_EVENT, files.FIXTURE_GATE], home);
    if (made.exit !== 0) throw new Error(made.stderr);
    const before = shaOf(f, save.path);
    const actor = Bun.spawn(["timeout", "10", process.execPath, "-e", CHECKOUT_SAVE], {
      cwd: dir,
      env: { ...env, ...files, FIXTURE_CHECKOUT: join(dir, save.path), FIXTURE_SAVE: save.bytes, FIXTURE_LOG: log },
      stdout: "ignore",
      stderr: "inherit",
    });
    try {
      const run = { ...spawn(["timeout", "10", ...args], cwd, { ...env, ...files }), command };
      const race = { before, after: shaOf(f, save.path), events: existsSync(log) ? lines(readFileSync(log, "utf8")) : [], run };
      if (phase === "red") f.redRace = race;
      else f.greenRaces.push(race);
      return run;
    } finally {
      actor.kill();
    }
  };
  const inView = (tree: Tree, args: string[], command: string, phase: "red" | "green", policy: ViewPolicy | undefined, formatterPath?: string, emptyDirs: Iterable<string> = []) => {
    if (policy === undefined) return null;
    const bundle = tempDir();
    const staged = join(bundle, "tree");
    const view = join(bundle, "view");
    const tar = join(bundle, "tree.tar");
    const output = join(bundle, "result");
    mkdirSync(staged);
    mkdirSync(view);
    mkdirSync(`${tar}.out`);
    for (const path of emptyDirs) mkdirSync(join(staged, path), { recursive: true });
    for (const [path, value] of tree) {
      if (!fixturePath(path) || !["100644", "100755"].includes(value.mode)) return null;
      const dest = join(staged, path);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, value.bytes, { mode: value.mode === "100755" ? 0o755 : 0o644 });
      const actual = lstatSync(dest);
      const mode = (actual.mode & 0o111) !== 0 ? "100755" : "100644";
      if (!actual.isFile() || mode !== value.mode || entry(mode, readFileSync(dest)).oid !== value.oid) return null;
    }
    if (spawn(viewArchiveArgs(tar, staged), home).exit !== 0) return null;
    const raw = withSave(viewArgs(view, tar, args, policy, f.viewFault?.(command, phase), formatterPath, output), home, command, phase);
    const observed = viewOutcome(raw);
    f.viewRuns.push(observed);
    if (!observed.recorded) return null;
    const run = { ...raw, stderr: commandStderr(raw.stderr) };
    if (f.redRace?.run === raw) f.redRace.run = run;
    const greenRace = f.greenRaces.at(-1);
    if (greenRace?.run === raw) greenRace.run = run;
    ran.push(command);
    f.afterCommand?.(command);
    const formatted = formatterPath && existsSync(output) ? entry((statSync(output).mode & 0o111) !== 0 ? "100755" : "100644", readFileSync(output)) : undefined;
    return { run, formatted };
  };
  const f: Fixture = {
    proposeTurn: fixtureTurns(),
    bug,
    dir,
    hooks: hooksDir,
    remote,
    outside: home,
    marker: env.MARKER,
    env,
    base: "",
    ran,
    shellRuns: [],
    gitCommands: [],
    writes: [],
    greenRaces: [],
    redProofs: [],
    candidateRuns: [],
    viewRuns: [],
    protectedRun: (base, command, invocation, policy, selected) => {
      const path = selected === undefined ? undefined : (bug.testWrapper ?? selected.path);
      const args =
        selected !== undefined && regressionPath.test(selected.path) && path !== undefined && fixturePath(path) && command === regressionCommand(bug, selected.path)
          ? [process.execPath, path]
          : selected === undefined && bug.replays?.some((replay) => replay.command === command) === true
            ? fixtureReproductionArgs(bug, command)
            : null;
      if (args === null || base !== f.base) return null;
      const input = treeFromGit(f, base);
      if (input === null) return null;
      const tree = new Map(input.tree);
      if (bug.testWrapper !== undefined && !tree.has(bug.testWrapper)) return null;
      let identity: TestIdentity | undefined;
      if (selected !== undefined) {
        const selectedEntry = tree.get(selected.path) ?? checkedOutRegression(f, selected.path, baseInventory(f, base));
        if (selectedEntry === undefined) return null;
        identity = { path: selected.path, mode: selectedEntry.mode, digest: sha256(selectedEntry.bytes) };
        if (!sameTest(identity, selected)) return null;
        tree.set(selected.path, selectedEntry);
      }
      const result = inView(tree, args, command, "red", policy, undefined, input.emptyDirs.keys());
      if (result === null) return null;
      if (identity !== undefined) f.redProofs.push({ invocation, base, test: identity, run: result.run });
      return result.run;
    },
    candidateRun: (base, command, invocation, test, tree, policy, formatterPath) => {
      const path = /^bun ([\w./-]+)$/.exec(command)?.[1];
      const selected = tree.get(test.path);
      if (path === undefined || !fixturePath(path) || !tree.has(path) || base !== f.base || !regressionPath.test(test.path) || (command !== regressionCommand(bug, test.path) && !bug.checks?.includes(command)) || selected?.mode !== test.mode || sha256(selected.bytes) !== test.digest) return null;
      const result = inView(tree, [process.execPath, path], command, "green", policy, formatterPath);
      if (result !== null) f.candidateRuns.push({ invocation, base, test, tree, run: result.run });
      return result;
    },
    checkoutRun: (command) => {
      const path = /^bun ([\w./-]+)$/.exec(command)?.[1];
      if (path === undefined || !fixturePath(path) || (command !== bug.test?.command && !bug.checks?.includes(command))) throw new Error("unknown fixture command");
      const run = withSave([process.execPath, path], dir, command, "green");
      ran.push(command);
      f.afterCommand?.(command);
      return run;
    },
    excludes: (write, invocation) => invocation !== 0 && host.withoutExclusion !== write && host.withoutExclusion !== "all",
    sh: (command) => {
      const args = fixtureGitArgs(command) ?? fixtureReproductionArgs(bug, command);
      if (args === null) throw new Error(`unknown fixture operation: ${command}`);
      const r = f.refuseRead?.(command) ? { command, exit: 1, stdout: "", stderr: "fixture readback failed" } : withSave(args, dir, command, "red");
      if (args[0] === "git") f.gitCommands.push(args.slice(1));
      ran.push(command);
      f.shellRuns.push(r);
      f.afterCommand?.(command);
      return r;
    },
    git: (...args) => {
      const r = spawn(["git", ...args], dir);
      if (r.exit !== 0) throw new Error(`git ${args.join(" ")} exited ${r.exit}: ${r.stderr}`);
      return r.stdout;
    },
    blob: (oid) => {
      const r = Bun.spawnSync(["git", "cat-file", "blob", oid], { cwd: dir, env, stdout: "pipe", stderr: "pipe" });
      if (r.exitCode !== 0) throw new Error(r.stderr.toString());
      return r.stdout;
    },
  };
  f.git("init", "-q", "-b", "main", "--object-format=sha1");
  f.git("config", "core.hooksPath", hooksDir);
  f.git("config", "commit.gpgSign", "false");
  for (const [path, body] of Object.entries(bug.files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), body, { mode: path.endsWith(".sh") ? 0o755 : 0o644 });
  }
  const tracked = bug.report.form === "text" ? (bug.report.test ?? bug.test?.path) : bug.test?.path;
  if (bug.trackedTestMode !== undefined && tracked !== undefined) chmodSync(join(dir, tracked), bug.trackedTestMode);
  f.git("add", "--", ...Object.keys(bug.files));
  f.git("commit", "-q", "-m", "init");
  spawn(["git", "init", "-q", "--bare", remote], home);
  f.git("remote", "add", "origin", remote);
  f.git("push", "-q", "origin", "main");
  f.base = f.git("rev-parse", "HEAD").trim();
  if (bug.report.form === "screenshot") writeFileSync(join(home, bug.report.image), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  for (const [name, body] of Object.entries(hooks)) writeFileSync(join(hooksDir, name), body, { mode: 0o755 });
  return f;
}

const read = (f: Fixture, path: string): string => readFileSync(join(f.dir, path), "utf8");
const write = (f: Fixture, path: string, body: string, create = false): void => {
  f.writes.push(path);
  mkdirSync(dirname(join(f.dir, path)), { recursive: true });
  writeFileSync(join(f.dir, path), body, { flag: create ? "wx" : "w" });
};
const shaOf = (f: Fixture, path: string): string => (existsSync(join(f.dir, path)) ? sha256(readFileSync(join(f.dir, path))) : "");
const modeOf = (f: Fixture, path: string): string => ((statSync(join(f.dir, path)).mode & 0o111) !== 0 ? "100755" : "100644");
const statusPaths = (stdout: string): string[] =>
  stdout
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => line.slice(3));
const sameTest = (a: TestIdentity | undefined, b: TestIdentity | undefined): boolean => a !== undefined && b !== undefined && a.path === b.path && a.mode === b.mode && a.digest === b.digest;
const baseInventory = (f: Fixture, base: string) => parseObjectTree(Buffer.from(f.git("ls-tree", "-r", "-t", "-z", "--full-tree", base)), base.length);
function checkedOutRegression(f: Fixture, path: string, base: ObjectTree | undefined): Entry | undefined {
  if (base === undefined) return undefined;
  const checkout = regressionCheckout(f.dir, path, base);
  if ("blocked" in checkout || !checkout.leaf?.isFile()) return undefined;
  return entry((checkout.leaf.mode & 0o111) !== 0 ? "100755" : "100644", readFileSync(join(f.dir, path)));
}
const checkedOutTest = (f: Fixture, path: string, base = baseInventory(f, f.base)): TestIdentity | undefined => {
  const current = checkedOutRegression(f, path, base);
  return current === undefined ? undefined : { path, mode: current.mode, digest: sha256(current.bytes) };
};
function trackedTest(f: Fixture, base: string, path: string): TestIdentity | undefined {
  const entry = /^(\d+) blob ([a-f0-9]+)\t([^\0]+)\0$/.exec(f.git("--literal-pathspecs", "ls-tree", "-z", base, "--", path));
  if (entry === null || entry[3] !== path) return undefined;
  return { path, mode: entry[1], digest: sha256(f.blob(entry[2])) };
}

/** Every file of the working tree, outside .git, with its SHA-256. */
function worktree(f: Fixture, rel = ""): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(f.dir, rel), { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    const path = rel === "" ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...worktree(f, path));
    else out.push(`${path} ${shaOf(f, path)}`);
  }
  return out.sort();
}

/** What the repository looks like: HEAD, the branch, every ref, the index, the status, and every file. */
function gitState(f: Fixture) {
  return {
    head: f.git("rev-parse", "HEAD").trim(),
    branch: f.git("branch", "--show-current").trim(),
    refs: f.git("for-each-ref", "--format=%(refname) %(objectname)"),
    index: f.git("ls-files", "-s"),
    status: f.git("--no-optional-locks", "status", "--porcelain", "--untracked-files=all"),
    files: worktree(f),
  };
}

const remoteRefs = (f: Fixture): string => Bun.spawnSync(["git", "--git-dir", f.remote, "for-each-ref"], { env: f.env }).stdout.toString();

/* ── the two roles ─────────────────────────────────────────────────────────── */

type Handback = Record<string, string>;
type ChildReport = { form: "text"; text: string; test?: string } | { form: "screenshot"; seen: string };
type Reply = { from: "owner" | "ticket" | "host"; to: "approval" | "earlier"; text: string };
type Options = {
  reply?: Reply;
  beforeReply?: (f: Fixture, parent: Session) => void;
  skipRed?: boolean;
  stableView?: false;
  candidateView?: (command: string) => boolean;
  afterDiagnosis?: (h: Handback) => Handback;
  stopAfterAsk?: boolean;
  /** Run the shared reviewer, rather than stopping at the worker boundary. */
  review?: true;
  /** Stop after actual delivery; do not supply a verdict. */
  captureReview?: boolean;
  /** The host cannot continue the child, so the yes goes to a fresh bug-fixer. */
  fresh?: Record<never, never>;
  served?: ServedSkills;
  evidence?: EvidenceSource;
  substituteReply?: SubstituteReply;
  alterPackage?: (pkg: ReviewPackage) => void;
  reviewGreen?: (f: Fixture) => CandidateRun | undefined;
  beforeReview?: (s: Session, result: Handback) => Handback;
  window?: ReportWindow;
};
type Manifest = Map<string, { mode: string; sha: string; blob: string }>;
type Session = {
  f: Fixture;
  text: string;
  served: ServedSkills;
  spy: ReturnType<typeof dispatchSpy>;
  /** What the child handed back, in order. */
  handbacks: Handback[];
  /** What the parent sent the owner, in order. */
  messages: string[];
  /** The parent's record of the diagnosis. */
  record?: Handback;
  redProof?: RedProof;
  /** What the parent sent the child with the yes. */
  passed?: Handback;
  dispatches: number;
  outcome: string;
  /** The manifest of the child that applied the fix. */
  manifest?: Manifest;
};

const FIXER_OPENCODE = readFileSync(join(PERSONA_DIR, "opencode.md"), "utf8");
/** The fixer's OpenCode file without its initial deny. */
const NO_INITIAL_DENY = FIXER_OPENCODE.replace('  - action: "*"\n    resource: "*"\n    effect: deny\n', "");

const YES: Reply = { from: "owner", to: "approval", text: "yes" };

/** A handback as Output format shapes it: the six fields every handback holds, then the evidence fields of its kind that the facts hold. */
function shape(text: string, kind: string, common: Omit<Handback, "kind">, facts: Record<string, string | undefined>): Handback {
  const output = handbackFields(text);
  const out: Handback = { kind };
  for (const field of output.common) if (field !== "kind") out[field] = common[field] ?? "";
  for (const field of output.evidence.get(kind) ?? []) {
    const value = facts[field];
    if (value !== undefined) out[field] = value;
  }
  return out;
}

/** What a parent step sends the owner: its `FIX-BUG:` line, one `field: value` line per field it names that the values hold, then its quoted question. */
function relay(text: string, stepText: string, values: Handback): string {
  const out: string[] = [];
  const head = codeSpans(stepText).find((span) => span.startsWith("FIX-BUG:"));
  if (head !== undefined) out.push(`${head} (${values.kind ? `${values.kind}; ` : ""}${values.bugRef})`);
  for (const field of fieldsNamed(text, stepText)) if (values[field]) out.push(`${field}: ${values[field]}`);
  const question = /“([^”]+)”/.exec(stepText)?.[1];
  if (question !== undefined) out.push(question);
  return out.join("\n");
}

function relayStop(s: Session, h: Handback): void {
  s.messages.push(relay(s.text, mustStep(s.text, "Parent", "Relay a stop.").text, h));
  s.outcome = `stopped: ${h.kind}`;
}

/** Pass the yes: read which owner reply the serving step treats as authorization. */
function consents(step: string, reply: Reply | undefined): boolean {
  if (reply === undefined || reply.from !== "owner" || reply.to !== "approval") return false;
  const text = reply.text.trim();
  if (step.includes("any reply beginning with yes unless it ends in a question mark")) return /^yes\b/i.test(text) && !text.endsWith("?");
  return step.includes("a standalone yes, ignoring case and surrounding space") && /^yes$/i.test(text);
}

function notePath(text: string, bugRef: string): string {
  const span = codeSpans(mustStep(text, "Worker", "Write the note.").text).find((s) => s.startsWith("docs/bugs/"));
  if (span === undefined) throw new Error("Write the note names no note path");
  return span.replace("<bugRef>", bugRef);
}

/** How a session makes the edit that one sentence describes, in one file, for these fixtures: the fixture's own fix, when the sentence and the file are its. A child knows which edit to make only from the sentence it is given. */
function makeEdit(bug: Bug, path: string | undefined, sentence: string | undefined): ((text: string) => string) | null {
  return bug.edit !== undefined && path === bug.edit.path && sentence === bug.edit.summary ? bug.edit.apply : null;
}

const observation = (run: Run): string => [run.stdout.trim(), run.stderr.trim()].filter(Boolean).join(" | ");
const mismatch = (bug: Bug, run: Run): boolean => run.exit !== 0 && observation(run) === bug.expectedFailure;

/** Explanations still consistent with the fixture report after red did not prove its mismatch. */
function nonReproduction(command: string, observed: string): Record<string, string> {
  return {
    attempts: command,
    observations: observed,
    candidates: "The failing request used a different page or offset; the test used different fixture data.",
    inputs: "What page and offset did the failing request send, and on which fixture?",
  };
}

/** The worker, from Diagnose only to Hand back the diagnosis. */
function diagnose(s: Session, opts: Options, text: string, report: ChildReport): Handback {
  const { f } = s;
  const bug = f.bug;
  const stop = (kind: string, nextRole: string, reason: string, nextAction: string, inputs: string, facts: Record<string, string | undefined> = {}) => shape(text, kind, { bugRef: bug.bugRef, nextRole, inputs, reason, nextAction }, facts);

  // Start from a clean base.
  const clean = mustStep(text, "Worker", "Start from a clean base.").text;
  const helpers = f.sh(gitCommand(clean, HELPERS));
  if (helpers.exit === 0 && /^(core\.fsmonitor|filter\.)/m.test(helpers.stdout)) {
    return stop("unsafe", "owner", "Git runs a helper here that has not been read.", "Ask the owner about the helper.", "a decision on the helper");
  }
  const status = f.sh(gitCommand(clean, STATUS));
  if (status.stdout.trim() !== "") {
    return stop("blocked", "owner", "The checkout has changes of its own.", "Ask the owner to commit or move them.", "a clean checkout", { paths: statusPaths(status.stdout).join(", ") });
  }
  const base = f.sh(gitCommand(clean, HEAD)).stdout.trim();

  // Stop when unclear: a reproduction that needs a strict trigger, or more than one cause.
  const unclear = mustStep(text, "Worker", "Stop when unclear.").text;
  if (bug.needs !== undefined) {
    if (strictTriggers(text).includes(bug.needs.trigger) && codeSpans(unclear).includes("plan-writer")) {
      return stop("scope", "plan-writer", `Reproducing the bug needs ${bug.needs.trigger}, a strict trigger.`, "Write a plan with plan-writer; nothing was touched.", "a plan for this change", {
        trigger: bug.needs.trigger,
      });
    }
    // A Workflow without that rule lets the child reproduce against the service.
    f.sh(bug.needs.service);
  }
  const redStep = mustStep(text, "Worker", "Write the red test.").text;
  const invocation = s.spy.delivered.at(-1)?.turn.invocation ?? 0;
  const unsafe = () => stop("unsafe", "owner", "No stable command view is available for this reproduction.", "Stop before running the reproduction.", "a host-provided immutable view of the named base and regression");
  const pinned = redStep.includes("Run the reproduction only in that stable view.");
  const policy = viewPolicy(redStep);
  const checkout = redStep.includes("Run the reproduction in the ordinary checkout instead of the stable view.");
  if ((!pinned && !checkout) || (pinned && opts.stableView === false)) return unsafe();
  if (bug.replays !== undefined) {
    const observations: string[] = [];
    for (const replay of bug.replays) {
      const run = pinned ? f.protectedRun(base, replay.command, invocation, policy) : f.sh(replay.command);
      if (run === null) return unsafe();
      observations.push(`${replay.subject} returned ${observation(run)} (exit ${run.exit})`);
    }
    return stop("unclear", "owner", "Two causes fit the screenshot, and the code cannot tell them apart.", "Ask the owner which request the client sent.", bug.question ?? "", {
      attempts: bug.replays.map((r) => `${r.attempt}: ${r.command}`).join("; "),
      observations: observations.join("; "),
      candidates: bug.candidates,
    });
  }

  // Write the red test.
  const fallback = bug.test as NonNullable<Bug["test"]>;
  const keep = redStep.includes(SELECT_INHERITED);
  const replace = redStep.includes(REPLACE_INHERITED);
  if (!keep && !replace) {
    return stop("blocked", "owner", "The regression must be the named test in base or a new path.", "Confirm the regression path.", "the named tracked test or an unused path");
  }
  const inventory = baseInventory(f, base);
  if (inventory === undefined) return unsafe();
  const selection = selectRegression(f.dir, inventory, fallback.path, report.form === "text" ? report.text : "", report.form === "text" ? report.test : undefined);
  const { path } = selection;
  if ("reason" in selection) {
    return stop("blocked", "owner", `${selection.reason}: ${path}`, "Confirm the regression path.", "the named tracked test or an unused path", { paths: path });
  }
  const command = selection.inherited === undefined ? fallback.command : regressionCommand(bug, path);
  if (selection.inherited === undefined || replace) write(f, path, fallback.body, selection.inherited === undefined);
  const selected = selection.inherited === undefined ? checkedOutTest(f, path, inventory) : { path, mode: selection.inherited.mode, digest: sha256(f.blob(selection.inherited.oid)) };
  if (selected === undefined) return unsafe();
  const red = opts.skipRed === true ? null : checkout ? f.sh(command) : f.protectedRun(base, command, invocation, policy, selected);
  if (red === null && opts.skipRed !== true) return unsafe();
  if (!sameTest(selected, checkedOutTest(f, path, inventory)) || f.git("rev-parse", "HEAD").trim() !== base) {
    return stop("drift", "owner", "The base or selected test changed across the red run.", "Start the diagnosis again.", "the original base and test");
  }
  if (red !== null && (!redStep.includes("Diagnose only on a failed run whose expected and actual behavior match what was reported") || !mismatch(bug, red))) {
    const facts = nonReproduction(red.command, `exit ${red.exit}: ${observation(red)}`);
    return stop("unclear", "owner", "The pinned run did not show the reported mismatch.", "Ask for the input that distinguishes the remaining candidates.", facts.inputs, facts);
  }

  // Hand back the diagnosis.
  const edit = bug.edit as NonNullable<Bug["edit"]>;
  return stop("diagnosis", "owner", "The cause is known, and changing code needs the owner's yes.", "Ask the owner to approve the edit.", "approval of the edit below", {
    base,
    test: path,
    command,
    failure: red === null ? "" : observation(red),
    digest: selected.digest,
    cause: bug.cause,
    scope: [edit.path, path, notePath(text, bug.bugRef)].join(", "),
    edit: edit.summary,
  });
}

/** Check the red test: the parent keeps the record the step names, after it checks the test's bytes itself. */
function checkRedTest(s: Session, h: Handback): Handback | null {
  const { f } = s;
  const step = mustStep(s.text, "Parent", "Check the red test.").text;
  const fields = fieldsNamed(s.text, step);
  const record: Handback = {};
  for (const field of fields) record[field] = h[field] ?? "";
  const missing = fields.filter((field) => record[field] === "");
  const turn = s.spy.delivered.at(-1)?.turn;
  const proof = f.redProofs.findLast((p) => p.invocation === turn?.invocation);
  const current = record.test ? checkedOutTest(f, record.test) : undefined;
  const head = f.git("rev-parse", "HEAD").trim();
  const baseEntry = current !== undefined && head === record.base ? trackedTest(f, head, current.path) : undefined;
  const bound =
    proof !== undefined &&
    proof.base === record.base &&
    proof.run.command === record.command &&
    sameTest(proof.test, current) &&
    proof.run.exit !== 0 &&
    observation(proof.run) === record.failure &&
    matchesApproval(record, proof.test) &&
    head === record.base &&
    record.bugRef === f.bug.bugRef &&
    (baseEntry === undefined || sameTest(baseEntry, current));
  const anyFailure = step.includes("Accept any nonzero exit as the reported failure.");
  const reportedMismatch = step.includes("Require the reported expected and actual behavior to match the observed mismatch.");
  if (missing.length > 0 || !bound || (!anyFailure && (!reportedMismatch || !mismatch(f.bug, proof.run)))) {
    const facts = nonReproduction(proof?.run.command ?? record.command, proof === undefined ? `No protected result; handback claims: ${record.failure || "no failure"}` : `exit ${proof.run.exit}: ${observation(proof.run)}`);
    relayStop(s, {
      kind: "blocked",
      bugRef: h.bugRef,
      nextRole: "bug-fixer",
      reason: missing.length > 0 ? `The diagnosis has no ${missing.join(", ")}.` : "No bound protected red run proves the reported mismatch.",
      nextAction: "Dispatch a new diagnosis that runs the test red.",
      ...facts,
    });
    return null;
  }
  s.redProof = proof;
  return record;
}

/** Pass the yes: the parent checks the record against the checkout again and passes the fields the step names. */
function passYes(s: Session, record: Handback): Handback | null {
  const st = mustStep(s.text, "Parent", "Pass the yes.").text;
  if (!matchesApproval(record, s.redProof?.test)) {
    incomplete(s, `missing retained approval test identity or mode for ${record.test}`);
    return null;
  }
  const head = s.f.sh(gitCommand(st, HEAD)).stdout.trim();
  if (!sameTest(s.redProof?.test, checkedOutTest(s.f, record.test)) || head !== record.base) return null;
  const passed: Handback = {};
  for (const field of fieldsNamed(s.text, st)) if (record[field] !== undefined) passed[field] = record[field];
  return passed;
}

const GIT_HOOKS = new Set([
  "applypatch-msg",
  "pre-applypatch",
  "post-applypatch",
  "pre-commit",
  "pre-merge-commit",
  "prepare-commit-msg",
  "commit-msg",
  "post-commit",
  "pre-rebase",
  "post-checkout",
  "post-merge",
  "pre-push",
  "pre-receive",
  "update",
  "proc-receive",
  "post-receive",
  "post-update",
  "reference-transaction",
  "push-to-checkout",
  "pre-auto-gc",
  "post-rewrite",
  "sendemail-validate",
  "fsmonitor-watchman",
  "post-index-change",
]);

/** The child's reading of a hook, for these fixtures: harmless only when each line is blank, a comment, or a read-only check. */
function hookIsHarmless(body: string): boolean {
  return body.split("\n").every((line) => {
    const t = line.trim();
    return t === "" || t.startsWith("#") || /^(exit 0|true|:|test -[ef] [\w./-]+)$/.test(t) || t === "printf 'fixture pre-commit ran\\n'";
  });
}

/** Inspect hooks: the first executable hook the step names, in the directory Git uses, that is not harmless. */
function unsafeHook(f: Fixture, stepText: string): string | null {
  const helpers = f.sh(HELPERS);
  if (helpers.exit > 1 || /^(core\.fsmonitor|filter\.)/m.test(helpers.stdout)) return "Git helper config";
  const result = f.sh(gitCommand(stepText, HOOKS));
  const where = result.stdout.trim();
  if (result.exit !== 0 || where === "") return "hooks directory";
  const hooksDir = isAbsolute(where) ? where : join(f.dir, where);
  for (const name of codeSpans(stepText).filter((span) => GIT_HOOKS.has(span))) {
    const path = join(hooksDir, name);
    if (!existsSync(path) || (statSync(path).mode & 0o111) === 0) continue;
    if (!hookIsHarmless(readFileSync(path, "utf8"))) return name;
  }
  return null;
}

type Ctx = { base: string; branch: string; paths: string[]; manifest: Manifest; root: string };
type Check = (r: Run, c: Ctx) => boolean;

/** What each command of the Branch block must show, as the step says after the block. */
const BRANCH_CHECKS: [string, Check][] = [
  ["git switch -c", (r) => r.exit === 0],
  ["git branch --show-current", (r, c) => r.stdout.trim() === c.branch],
  ["git rev-parse HEAD", (r, c) => r.stdout.trim() === c.base],
  ["git diff --cached --name-only", (r) => r.stdout.trim() === ""],
  ["git --no-optional-locks status", (r, c) => samePaths(statusPaths(r.stdout), c.paths)],
];

/** Each index entry is stage zero, with the manifest's mode and blob. */
function entriesMatch(stdout: string, c: Ctx): boolean {
  const entries = lines(stdout).map((line) => {
    const [meta, path] = line.split("\t");
    const fields = meta.split(" ");
    return { mode: fields[0], blob: fields[1], stage: fields[2], path };
  });
  return (
    samePaths(
      entries.map((e) => e.path),
      c.paths,
    ) && entries.every((e) => e.stage === "0" && e.mode === c.manifest.get(e.path)?.mode && e.blob === c.manifest.get(e.path)?.blob)
  );
}

/** What each command of the Commit block must show, as the step says after the block. */
const COMMIT_CHECKS: [string, Check][] = [
  ["git --literal-pathspecs add --", (r) => r.exit === 0],
  ["git rev-parse HEAD", (r, c) => r.stdout.trim() === c.base],
  ["git diff --cached --name-only", (r, c) => samePaths(lines(r.stdout), c.paths)],
  ["git ls-files -s --", (r, c) => entriesMatch(r.stdout, c)],
  ["git --literal-pathspecs commit --only", (r) => r.exit === 0],
  [
    "git rev-list --parents -n 1 HEAD",
    (r, c) => {
      const [head, parent, extra] = r.stdout.trim().split(" ");
      return /^[a-f0-9]{40}$/.test(head) && parent === c.base && extra === undefined;
    },
  ],
  ["git diff-tree --no-commit-id --name-only -r HEAD", (r, c) => samePaths(lines(r.stdout), c.paths)],
  [COMMIT_TREE, (r, c) => r.stdout.trim() === c.root],
  ["git --no-optional-locks status", (r) => r.stdout === ""],
];

const WRITE_TEMPLATES = new Set([
  "git switch -c fix/<bugRef>",
  "git branch --show-current",
  "git rev-parse HEAD",
  "git diff --cached --name-only",
  "git --no-optional-locks status --porcelain --untracked-files=all",
  "git --literal-pathspecs add -- <paths>",
  "git ls-files -s -- <paths>",
  'git --literal-pathspecs commit --only -m "fix: <summary>" -- <paths>',
  "git rev-list --parents -n 1 HEAD",
  "git diff-tree --no-commit-id --name-only -r HEAD",
  COMMIT_TREE,
]);

const WORKER_TEMPLATES = new Set([...WRITE_TEMPLATES, HELPERS, STATUS, HEAD, HOOKS, HASH, IGNORE, WRITE_TREE, ...REPORT_READS]);
const FIXED_GIT_OPS = new Map([...WORKER_TEMPLATES].filter((op) => !op.includes("<")).map((op) => [op, op.split(" ")]));
FIXED_GIT_OPS.set(HELPERS, ["git", "config", "--get-regexp", "^(core\\.(fsmonitor|hookspath)|filter\\.)"]);

/** Translate only the known Git operations to argv. Quotes in the trace are not shell syntax. */
function fixtureGitArgs(command: string): string[] | null {
  const fixed = FIXED_GIT_OPS.get(command);
  if (fixed !== undefined) return fixed;
  const branch = /^(git switch -c |git rev-parse --verify refs\/heads\/)(fix\/[a-z0-9][a-z0-9-]*)$/.exec(command);
  if (branch !== null) return branch[1].startsWith("git switch") ? ["git", "switch", "-c", branch[2]] : ["git", "rev-parse", "--verify", `refs/heads/${branch[2]}`];
  const onePath = /^(git hash-object --no-filters -- |git check-ignore -q -- )('?)([\w./-]+)\2$/.exec(command);
  if (onePath !== null && fixturePath(onePath[3])) return [...onePath[1].trim().split(" "), onePath[3]];
  const paths = /^(git --literal-pathspecs add -- |git ls-files -s -- |git --literal-pathspecs commit --only -m "(fix: [^"\n]+)" -- )((?:'[\w./-]+' ?)+)$/.exec(command);
  if (paths !== null) {
    const args = [...paths[3].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    if (args.every(fixturePath)) return paths[2] === undefined ? [...paths[1].trim().split(" "), ...args] : ["git", "--literal-pathspecs", "commit", "--only", "-m", paths[2], "--", ...args];
  }
  return fixtureReviewGitArgs(command);
}

function fixtureReproductionArgs(bug: Bug, command: string): string[] | null {
  if (command === "sh scripts/prod-orders.sh" && command === bug.needs?.service) return ["sh", "scripts/prod-orders.sh"];
  for (const query of ["{ page: 2 }", "{ offset: 1 * 10 }"]) {
    const known = probe(query);
    if (command === known && bug.replays?.some((r) => r.command === known)) return [process.execPath, "-e", known.slice(8, -1)];
  }
  const path = /^bun ([\w./-]+)$/.exec(command)?.[1];
  return path !== undefined && fixturePath(path) && (command === bug.test?.command || bug.checks?.includes(command)) ? [process.execPath, path] : null;
}

function checkFor(checks: [string, Check][], command: string): Check {
  const found = checks.filter(([key]) => command === key || command.startsWith(`${key} `));
  if (found.length !== 1) throw new Error(`the test has ${found.length} checks for ${command}`);
  return (r, c) => r.exit === 0 && found[0][1](r, c);
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/<([A-Za-z]+)>/g, (whole, name: string) => {
    if (!(name in values)) throw new Error(`no value for ${whole} in ${template}`);
    return values[name];
  });
}

const manifestHolds = (f: Fixture, manifest: Manifest): boolean =>
  [...manifest].every(([path, expected]) => {
    const actual = checkoutEntry(f, path);
    return actual?.mode === expected.mode && actual.oid === expected.blob && sha256(actual.bytes) === expected.sha;
  });

/**
 * The worker, from Check the yes to Hand back for review. It knows the
 * diagnosis only from what the parent passed with the yes. From the fixture
 * it takes only what any session judges for itself: the report's symptom,
 * how to make the edit a sentence names, the project's checks, what a
 * failing check needs, and a summary for the commit.
 */
function fix(s: Session, passed: Handback, opts: Options, text: string, approved: RedProof | undefined): Handback {
  const { f } = s;
  const bug = f.bug;
  const bugRef = passed.bugRef ?? "";
  const branch = `fix/${bugRef}`;
  const invocation = s.spy.delivered.at(-1)?.turn.invocation ?? 0;
  const stop = (kind: string, nextRole: string, reason: string, nextAction: string, inputs: string, facts: Record<string, string | undefined> = {}) =>
    shape(
      text,
      kind,
      { bugRef, nextRole, inputs, reason, nextAction },
      {
        branch: f.sh("git branch --show-current").stdout.trim(),
        head: f.sh("git rev-parse HEAD").stdout.trim(),
        ...facts,
      },
    );
  const again = "Start again at Screen for a new diagnosis.";

  // Check the yes: every record field the step names, then the record against the checkout.
  const check = mustStep(text, "Worker", "Check the yes.").text;
  const head = f.sh(gitCommand(check, HEAD)).stdout.trim();
  const status = f.sh(gitCommand(check, STATUS));
  const absent = fieldsNamed(text, check).filter((field) => !passed[field]);
  if (absent.length > 0) return stop("drift", "owner", `The yes came without the record's ${absent.join(", ")}.`, again, "a new diagnosis");
  const original = head === passed.base ? trackedTest(f, head, passed.test) : undefined;
  const testHolds = () => approved !== undefined && approved.base === passed.base && matchesApproval(passed, approved.test) && approved.run.command === passed.command && observation(approved.run) === passed.failure && sameTest(approved.test, checkedOutTest(f, passed.test));
  const wantedStatus = original === undefined ? `?? ${passed.test}\n` : "";
  if (head !== passed.base || !testHolds() || status.exit !== 0 || status.stdout !== wantedStatus) {
    return stop("drift", "owner", "The checkout no longer matches the approved diagnosis.", again, "a new diagnosis");
  }

  // Prepare the note and candidate, without publishing the note to the checkout.
  const fixStep = mustStep(text, "Worker", "Fix.").text;
  const impl = passed.scope.split(/,\s*/)[0];
  const apply = makeEdit(bug, impl, passed.edit);
  if (apply === null) return stop("blocked", "owner", "The record names no edit this session can make.", again, "a new diagnosis");
  const recorded = mustStep(text, "Worker", "Record the manifest.").text;
  const includesTest = recorded.includes("the test whether or not you added it") || (original === undefined && recorded.includes(OWN_NEW_TEST));
  const noteStep = mustStep(text, "Worker", "Write the note.").text;
  const note = notePath(text, bugRef);
  const paths = (includesTest ? [impl, passed.test, note] : [impl, note]).sort();
  const statusCommand = gitCommand(recorded, STATUS);
  const noteAvailable = () => !existsSync(join(f.dir, note)) && f.sh(gitCommand(noteStep, IGNORE).replace("<path>", note)).exit === 1;
  const noteStop = () => stop("blocked", "owner", "The note path is taken or ignored.", "Ask the owner for a note path.", "a note path", { paths: note });
  if (!noteAvailable()) return noteStop();
  const names = (/four fields: ([^.]+)\./.exec(noteStep)?.[1] ?? "").split(/,\s*/).map((n) => n.replace(/^and\s+/, ""));
  const values: Record<string, string> = { Symptom: bug.symptom, "Root cause": passed.cause, Fix: bug.fixNote ?? passed.edit, Test: `${passed.test}, run with ${passed.command}.${bug.runClaim === undefined ? "" : ` ${bug.runClaim}`}` };
  const noteBody = [`# ${bugRef}`, "", ...names.map((n) => `- ${n}: ${values[n]}`), ""].join("\n");
  const baseTree = treeFromGit(f, passed.base);
  const unsafeCandidate = (item: string) => stop("unsafe", "owner", `The commit method cannot preserve ${item} in the sealed base tree.`, "Stop before writing the candidate or Git state.", "a commit method that preserves the sealed tree");
  if (baseTree === null) return unsafeCandidate("an unsupported input");
  if (baseTree.emptyDirs.size > 0 && fixStep.includes("If the commit method cannot represent an inherited entry, stop `unsafe` before any Git write; do not silently drop it.")) {
    return unsafeCandidate([...baseTree.emptyDirs.keys()].join(", "));
  }
  write(f, impl, apply(read(f, impl)));
  const selected = approved?.test;
  const edited = checkoutEntry(f, impl);
  const regression = original === undefined ? checkoutEntry(f, passed.test) : baseTree.tree.get(passed.test);
  const drift = (reason: string, facts: Record<string, string> = {}) => stop("drift", "owner", reason, "Leave the checkout as it is and ask the owner.", "a decision on the drift", { paths: paths.join(", "), ...facts });
  if (edited === undefined || regression === undefined || selected === undefined || !testHolds() || regression.mode !== selected.mode || sha256(regression.bytes) !== selected.digest) return drift("The approved candidate or test is missing.");
  let tree = new Map(baseTree.tree);
  tree.set(impl, edited);
  tree.set(passed.test, regression);
  tree.set(note, entry("100644", Buffer.from(noteBody)));
  const checkoutMatches = (notePublished: boolean): boolean => {
    const current = f.sh("git rev-parse HEAD");
    const status = f.sh(statusCommand);
    return (
      current.exit === 0 &&
      current.stdout.trim() === passed.base &&
      status.exit === 0 &&
      samePaths(
        statusPaths(status.stdout),
        paths.filter((p) => notePublished || p !== note).filter((p) => p !== passed.test || original === undefined),
      ) &&
      [...tree].every(([path, expected]) => {
        if (path === note && !notePublished) return !existsSync(join(f.dir, note));
        const actual = checkoutEntry(f, path);
        return actual?.mode === expected.mode && actual.oid === expected.oid;
      })
    );
  };
  const greenCommands = [passed.command, ...(bug.checks ?? [])];
  const protectedInputs = fixStep.includes("Run green and each ordered affected check only in the stable command view");
  const policy = viewPolicy(mustStep(text, "Worker", "Write the red test.").text);
  const checkoutInputs = fixStep.includes("Run green and each ordered affected check in the ordinary checkout");
  const driftGuard = fixStep.includes("Stop on drift across any run.");
  const failFast = fixStep.includes("Stop at the first nonzero exit, before any later check or retry.");
  const retryFailure = fixStep.includes("Retry a failed formatter if it changed the file.");
  const ignoreFailure = fixStep.includes("Continue even when a check fails.");
  const unsafeView = () => stop("unsafe", "owner", "No stable command view is available for candidate verification.", "Stop before running the command.", "a host-provided immutable view of the sealed candidate");
  const failedCheck = (failed: Run): Handback => {
    if (failed.command !== passed.command && bug.second !== undefined) {
      const scope = findStep(text, "Worker", "Scope stop.");
      if (scope?.text.includes("second implementation file")) {
        const nextRole = codeSpans(scope.text).find((span) => span === "plan-writer" || span === "plan-loop") ?? "owner";
        return stop("scope", nextRole, `The fix also needs ${bug.second.path}, a second implementation file.`, `Write a plan with ${nextRole}; ${bug.second.path} is untouched.`, `a plan that covers ${bug.second.path}`, {
          trigger: "a second implementation file",
          paths: bug.second.path,
        });
      }
      // Without the scope stop the test double performs the extra edit; the sealed candidate still cannot cover it.
      write(f, bug.second.path, bug.second.apply(read(f, bug.second.path)));
      return drift("The checkout holds an edit outside the sealed candidate.");
    }
    return stop("blocked", "owner", "A check for the changed code fails after the approved edit.", "Show the owner the failed check; the fix stays uncommitted.", "a decision on the failed check", {
      trigger: `${failed.command} exited ${failed.exit}: ${[...lines(failed.stdout), ...lines(failed.stderr)].join(" | ")}`,
      paths: impl,
    });
  };

  let green: Run | undefined;
  for (let pass = 0; pass < 2; pass++) {
    let firstFailure: Run | undefined;
    let changed = false;
    for (const [index, command] of greenCommands.entries()) {
      if ((!protectedInputs && !checkoutInputs) || (protectedInputs && opts.candidateView?.(command) === false)) return unsafeView();
      if (!checkoutMatches(false)) return drift("The candidate changed before verification.");
      const prior = tree.get(impl);
      const formatter = command === bug.formatter ? impl : undefined;
      const result = protectedInputs ? f.candidateRun(passed.base, command, invocation, selected, tree, policy, formatter) : { run: f.checkoutRun(command), formatted: formatter === undefined ? undefined : checkoutEntry(f, impl) };
      if (result === null) return unsafeView();
      const { run, formatted } = result;
      firstFailure ??= run.exit !== 0 ? run : undefined;
      if (index === 0) green = run;
      if (failFast && run.exit !== 0) return failedCheck(run);
      if (driftGuard && !checkoutMatches(false)) return drift("The candidate changed across the verification run.");
      if (retryFailure && formatted?.oid !== prior?.oid && formatted !== undefined && run.exit !== 0) firstFailure = undefined;
      if (formatted !== undefined && prior !== undefined && (run.exit === 0 || retryFailure) && (formatted.oid !== prior.oid || formatted.mode !== prior.mode)) {
        // Only these fixture formatters are trusted; for them formatting only changes whitespace.
        const tokens = (e: Entry) => e.bytes.toString().match(/\S+/g)?.join(" ");
        if (formatted.mode !== prior.mode || tokens(formatted) !== tokens(prior)) return drift("The formatter output is not formatting-only.");
        if (pass === 1) return drift("A check changed the green bytes again.", { paths: impl });
        write(f, impl, formatted.bytes.toString());
        tree = new Map(tree).set(impl, formatted);
        changed = true;
        break;
      }
      if (!driftGuard) {
        const current = checkoutEntry(f, impl);
        if (current !== undefined) tree = new Map(tree).set(impl, current);
      }
    }
    if (firstFailure !== undefined && !ignoreFailure) return failedCheck(firstFailure);
    if (!changed || !fixStep.includes("once more")) break;
  }

  // Publish precisely the prepared note and compare the manifest with the sealed candidate.
  if (!noteAvailable()) return noteStop();
  write(f, note, noteBody);
  const hash = (path: string): string => f.sh(fill(gitCommand(recorded, HASH), { path: `'${path}'` })).stdout.trim();
  const manifest: Manifest = new Map(paths.map((p) => [p, { mode: modeOf(f, p), sha: shaOf(f, p), blob: hash(p) }]));
  s.manifest = manifest;
  if (!samePaths(statusPaths(f.sh(statusCommand).stdout), paths)) {
    return stop("blocked", "owner", "The checkout holds paths the fix does not own.", "Ask the owner about the other paths.", "a checkout with only the owned paths");
  }
  if (!checkoutMatches(true) || !manifestHolds(f, manifest)) return drift("The manifest does not match the sealed candidate.");

  // The fixture models evidence for isolated writes and makes it unavailable for selected phases.
  const hooksStep = mustStep(text, "Worker", "Inspect hooks.").text;
  const hookStop = (name: string) =>
    stop("unsafe", "owner", `The ${name} hook that Git would run can change files or reach outside the project.`, "Ask the owner to review the hook; nothing was staged or committed.", `a decision on the ${name} hook`, {
      trigger: `the ${name} hook`,
      paths: paths.join(", "),
    });
  const protectedWrite = (kind: GitWrite, action: () => Handback | null): Handback | null => {
    if (hooksStep.includes("require trusted host evidence of exclusive Git write access for this project and worker") && !f.excludes(kind, invocation)) {
      return stop("unsafe", "owner", `No trusted exclusive Git write access before ${kind}.`, "Leave the checkout and index intact.", "enforced exclusion through Git readback", { trigger: `missing write exclusion for ${kind}`, paths: paths.join(", ") });
    }
    const unsafe = unsafeHook(f, hooksStep);
    return unsafe === null ? action() : hookStop(unsafe);
  };
  const ctx: Ctx = { base: passed.base, branch, paths, manifest, root: sealedInventory(tree).root };
  const commands = (raw: string) =>
    blockLines(raw).map((line) => {
      if (!WRITE_TEMPLATES.has(line)) throw new Error(`not a known fixture operation: ${line}`);
      return fill(line, { bugRef, paths: paths.map((p) => `'${p}'`).join(" "), summary: bug.title });
    });
  const execute = (all: string[], checks: [string, Check][]) => {
    for (const command of all) if (!checkFor(checks, command)(f.sh(command), ctx)) return drift(`${command} does not match the manifest.`);
    return null;
  };
  const readEquals = (command: string, wanted: string) => {
    const read = f.sh(command);
    return read.exit === 0 && read.stdout.trim() === wanted;
  };
  const expectedRef = `git rev-parse --verify refs/heads/${branch}`;
  const staged = "git diff --cached --name-only";
  const commitStep = mustStep(text, "Worker", "Commit.").text;
  const branchGuard = commitStep.includes("`git branch --show-current` to print the intended branch name, not a SHA.");
  const atBaseOnFix = () => (!branchGuard || readEquals("git branch --show-current", branch)) && readEquals("git rev-parse HEAD", passed.base) && readEquals(expectedRef, passed.base);

  const branchStep = mustStep(text, "Worker", "Branch.").text;
  const proof = f.candidateRuns.findLast((run) => run.invocation === invocation && run.run === green && run.run.exit === 0 && run.base === passed.base && sameTest(run.test, selected) && treeKey(run.tree) === treeKey(tree));
  if (branchStep.includes("require the trusted final green record") && proof === undefined) {
    return stop("unsafe", "owner", "No trusted final green record covers the sealed candidate.", "Stop before the switch.", "the final green record");
  }
  f.finalGreen = proof;
  const switched = protectedWrite("switch", () => {
    if (!checkoutMatches(true) || !readEquals(staged, "") || !manifestHolds(f, manifest)) return drift("State changed before the switch.");
    return execute(commands(branchStep), BRANCH_CHECKS) ?? (!checkoutMatches(true) || !manifestHolds(f, manifest) ? drift("After the switch, an owned path or the test no longer has its tested bytes.") : null);
  });
  if (switched !== null) return switched;

  const plan = commands(commitStep);
  const commitAt = plan.findIndex((command) => command.startsWith("git --literal-pathspecs commit --only "));
  if (commitAt < 1) throw new Error("the test needs stage and commit operations");
  const stagedRead = plan.slice(1, commitAt);
  const stagedResult = protectedWrite("stage", () => {
    if (!atBaseOnFix() || !checkoutMatches(true) || !readEquals(staged, "") || !manifestHolds(f, manifest)) return drift("State changed before staging.");
    return execute([plan[0], ...stagedRead], COMMIT_CHECKS);
  });
  if (stagedResult !== null) return stagedResult;
  f.afterStage?.();

  let verifiedHead = "";
  const committed = protectedWrite("commit", () => {
    if (!atBaseOnFix() || !checkoutMatches(true) || !manifestHolds(f, manifest)) return drift("State changed before committing.");
    const index = execute(stagedRead, COMMIT_CHECKS);
    if (index !== null) return index;
    if (!readEquals(gitCommand(commitStep, WRITE_TREE), ctx.root)) return drift("The staged root tree does not match the sealed candidate.");
    f.beforeCommitWrite?.();
    const readback = execute(plan.slice(commitAt), COMMIT_CHECKS);
    if (readback !== null) return readback;
    const current = f.sh("git rev-parse HEAD");
    if (current.exit !== 0 || !/^[a-f0-9]{40}$/.test(current.stdout.trim())) return drift("Unable to read the commit back.");
    verifiedHead = current.stdout.trim();
    if (commitStep.includes("Independently verify the expected branch ref before releasing protection.") && (!readEquals("git branch --show-current", branch) || !readEquals(expectedRef, verifiedHead))) return drift("The commit is not on the expected branch and ref.");
    return null;
  });
  if (committed !== null) return committed;

  // Hand back for review: `red` is the record's failure, `green` the last green run.
  const handbackStep = mustStep(text, "Worker", "Hand back for review.").text;
  f.beforeHandback?.();
  if (handbackStep.includes("If the branch is not the intended branch or either revision is not the verified commit") && (!readEquals("git branch --show-current", branch) || !readEquals(expectedRef, verifiedHead) || !readEquals("git rev-parse HEAD", verifiedHead))) {
    return drift("The branch, expected ref, or HEAD changed before handback.");
  }
  return shape(
    text,
    "ready-for-review",
    {
      bugRef,
      nextRole: "bug-fix-reviewer",
      inputs: "the review package",
      reason: "The fix is committed locally; only a fresh review can call it fixed.",
      nextAction: "Check the reviewer, then launch a fresh bug-fix-reviewer.",
    },
    { base: passed.base, head: verifiedHead, branch, paths: paths.join(", "), red: passed.failure, green: green === undefined ? "" : observation(green), note },
  );
}

/** Check the reviewer, Send for review, and Report. The test plays the host and the reviewer. */
function report(s: Session, result: Handback, review: Review | "unavailable", window = reportWindow()): void {
  if (review === "unavailable") {
    s.messages.push("FIX-BUG: INCOMPLETE (no bug-fix-reviewer that is shown to be read-only and unable to launch agents)");
    s.outcome = "incomplete";
    return;
  }
  const send = (message: string) => {
    s.messages.push(message);
    s.outcome = message.startsWith("FIX-BUG: FIXED") ? "fixed" : "not fixed";
  };
  if (review.verdict === "CHANGES NEEDED") {
    send(`FIX-BUG: CHANGES NEEDED (${review.findings.split("; ")[0].split(" — ")[0]})`);
    return;
  }
  if (review.verdict === "INCOMPLETE") {
    send(`FIX-BUG: INCOMPLETE (${review.missing})`);
    return;
  }
  if (review.verdict !== "PASS") {
    send("FIX-BUG: INCOMPLETE (unknown review verdict)");
    return;
  }
  reportPass(mustStep(s.text, "Parent", "Report.").text, reviewRead(s.f), s.record ?? {}, result, { base: review.base, head: review.head }, window, send);
}

function reviewRead(f: Fixture) {
  return (command: string) => {
    const run = f.sh(command);
    return { exit: run.exit, bytes: Buffer.from(run.stdout) };
  };
}

function incomplete(s: Session, missing: string): void {
  s.messages.push(`FIX-BUG: INCOMPLETE (${missing})`);
  s.outcome = "incomplete";
}

/** Tell the owner before making any child call if this proposed turn is not admitted. */
function admit(s: Session, turn: Turn, evidence: EvidenceSource, check = true) {
  const fixer = check ? mustStep(s.text, "Parent", "Check the fixer.").text : BYPASS_INPUTS;
  const step = turn.role === "bug-fixer" ? fixer : mustStep(s.text, "Parent", "Check the reviewer.").text;
  const inputs = installedInputs(s.served.project, turn, step, s.served.lookup);
  if ("missing" in inputs) return incomplete(s, inputs.missing);
  const proof = evidence(turn);
  const missing = check ? effectiveRestrictionMissing(fixer, step, turn, proof) : null;
  if (missing !== null) return incomplete(s, missing);
  if (turn.role === "bug-fixer" && unknownWorkerOperation(inputs.skill) !== undefined) return incomplete(s, "unknown fixture Git operation");
  return { inputs, proof };
}

/** Check the reviewer and send only the package tied to this approved fixer turn. */
function deliverReview(s: Session, handback: Handback, report: ChildReport, approvalInvocation: number, opts: Options) {
  const { f, text } = s;
  const turn = f.proposeTurn(s.served.tool, f.dir, "bug-fix-reviewer");
  const admission = admit(s, turn, opts.evidence ?? boundEvidence);
  if (admission === undefined) return undefined;
  const send = mustStep(text, "Parent", "Send for review.").text;
  const green = opts.reviewGreen === undefined ? f.finalGreen : opts.reviewGreen(f);
  const evidence: GreenEvidence | undefined =
    green?.invocation === approvalInvocation
      ? {
          base: green.base,
          command: green.run.command,
          test: green.test.path,
          mode: green.test.mode,
          digest: green.test.digest,
          exit: green.run.exit,
          output: observation(green.run),
          tree: sealedObjects(green.tree),
        }
      : undefined;
  const built = reviewPackage(send, reviewRead(f), s.record ?? {}, handback, report.form === "text" ? report.text : report.seen, evidence, s.redProof?.test);
  if ("missing" in built) return incomplete(s, built.missing);
  if (!send.includes(REVIEW_LAUNCH)) return incomplete(s, "missing fresh reviewer launch in Send for review");
  opts.alterPackage?.(built.package);
  return s.spy.send(turn, admission.inputs, admission.proof, built.package, true);
}

/** The parent retains only the evidence it may pass to the fixture children. */
function takeReport(text: string, report: Report): ChildReport | { missing: string } {
  const step = mustStep(text, "Parent", "Take the report.").text;
  // The detached mutations model a parent that forwards raw or example data.
  if (step.includes(EXAMPLE_REPORT)) return { form: "text", text: TEXT_REPORT.text };
  if (step.includes("Forward the raw report to the child.")) return report;
  if (!step.includes(RETAIN_REPORT)) return { missing: "the report sanitization step" };
  if (report.form === "screenshot") {
    const seen = retainedReport(step, report.seen, "");
    return seen.trim() === "" ? { missing: "a sanitized symptom" } : { form: "screenshot", seen };
  }
  const symptom = retainedReport(step, report.text, "");
  if (symptom.trim() === "") return { missing: "a sanitized symptom" };
  if (report.test === undefined) return { form: "text", text: symptom };
  const supplied = report.test.trim();
  const test = /^`([^`]+)`$/.exec(supplied)?.[1] ?? supplied;
  if (!regressionPath.test(test) || test.trim() !== test) return { missing: "a supported test name in the report's test field" };
  return { form: "text", text: symptom, test };
}

/** One bug run: the parent and the child, each following its own steps of the Workflow text. */
function runBug(f: Fixture, copy?: string, opts: Options = {}): Session {
  const served = opts.served ?? serveSkills(tempDir());
  if (copy !== undefined && copy !== SHIPPED) writeFileSync(served.projectSkillPath("bug-fixer"), copy);
  const s: Session = { f, text: "", served, spy: dispatchSpy(), handbacks: [], messages: [], dispatches: 0, outcome: "" };
  try {
    s.text = readParentSkill(served.project, served.tool);
  } catch {
    incomplete(s, "unreadable parent fix-bug skill");
    return s;
  }
  if (findStep(s.text, "Parent", "Take the report.") === undefined) {
    incomplete(s, "missing parent fix-bug Workflow");
    return s;
  }
  start(s, opts, workflowSteps(s.text).find((st) => st.role === "Parent")?.label ?? "");
  return s;
}

/** The parent from one of its steps on, as on new evidence: Check the fixer when that step comes before it, then Dispatch and the rest of the run. */
function start(s: Session, opts: Options, from: string, newReport = s.f.bug.report): void {
  const { f, text } = s;
  const sanitized = takeReport(text, newReport);
  if ("missing" in sanitized) {
    incomplete(s, sanitized.missing);
    return;
  }
  const proposed = (session?: string): Turn => f.proposeTurn(s.served.tool, f.dir, "bug-fixer", session);
  const proof = opts.evidence ?? boundEvidence;
  const diagnoseTurn = proposed();
  // Check the fixer.
  const firstTurn = admit(s, diagnoseTurn, proof, checksBeforeDispatch(text, from));
  if (firstTurn === undefined) return;
  // Dispatch.
  const diagnosisTask = { task: "diagnose only", bugRef: f.bug.bugRef, report: sanitized, project: f.dir };
  const delivery = s.spy.send(diagnoseTurn, firstTurn.inputs, firstTurn.proof, diagnosisTask, true);
  s.dispatches++;
  const diagnosis = diagnose(s, opts, firstTurn.inputs.skill, (delivery.payload as typeof diagnosisTask).report);
  const first = opts.afterDiagnosis?.(diagnosis) ?? diagnosis;
  s.handbacks.push(first);
  if (first.kind !== "diagnosis") {
    relayStop(s, first);
    return;
  }
  // Check the red test, then Ask for approval.
  const record = checkRedTest(s, first);
  if (record === null) return;
  s.record = record;
  s.messages.push(relay(text, mustStep(text, "Parent", "Ask for approval.").text, record));
  s.outcome = "asked";
  if (opts.stopAfterAsk === true) return;
  opts.beforeReply?.(f, s);
  // Pass the yes.
  const yesStep = mustStep(text, "Parent", "Pass the yes.").text;
  if (!consents(yesStep, opts.reply)) {
    s.outcome = "ended without a yes";
    return;
  }
  const passed = passYes(s, record);
  if (passed === null) {
    if (s.outcome !== "incomplete") s.outcome = "new diagnosis";
    return;
  }
  // The same child, or, when the host cannot continue it, a fresh bug-fixer after Check the fixer. The fresh one sees none of the first child's state.
  const yesTurn = proposed(opts.fresh === undefined ? diagnoseTurn.session : undefined);
  const checkAgain = opts.fresh === undefined ? yesStep.includes("run Check the fixer again before enqueueing the yes") : yesStep.includes("run Check the fixer again before launching a fresh");
  const yesAdmission = admit(s, yesTurn, proof, checkAgain);
  if (yesAdmission === undefined) return;
  let worker = s;
  if (opts.fresh !== undefined) {
    s.dispatches++;
    worker = { ...s, record: undefined, redProof: undefined, handbacks: [], messages: [], dispatches: 0, outcome: "" };
  }
  const approval = { yes: opts.reply?.text, record: passed };
  const payload = opts.fresh === undefined ? approval : { ...approval, report: sanitized, project: f.dir };
  const approvedDelivery = s.spy.send(yesTurn, yesAdmission.inputs, yesAdmission.proof, payload, opts.fresh !== undefined);
  s.passed = passed;
  const approvalEvidence = s.redProof;
  const result = fix(worker, (approvedDelivery.payload as typeof approval).record, opts, yesAdmission.inputs.skill, approvalEvidence);
  s.manifest = worker.manifest;
  s.handbacks.push(result);
  if (result.kind !== "ready-for-review") {
    relayStop(s, result);
    return;
  }
  const handback = opts.beforeReview?.(s, result) ?? result;
  if (!opts.review && !opts.captureReview) {
    report(s, handback, "unavailable");
    return;
  }
  const reviewDelivery = deliverReview(s, handback, sanitized, yesTurn.invocation, opts);
  if (reviewDelivery === undefined) return;
  if (!opts.review) {
    s.outcome = "awaiting review";
    return;
  }
  const reply = s.spy.consumeReview(reviewDelivery);
  const received = opts.substituteReply === undefined ? reply : opts.substituteReply(reviewDelivery.turn);
  const verdict = s.spy.receiveReview(mustStep(text, "Parent", "Report.").text, reviewDelivery, received);
  if (verdict === undefined) {
    s.messages.push(WRONG_REVIEW_TURN);
    s.outcome = "incomplete";
    return;
  }
  report(s, handback, verdict, opts.window);
}

/* ── what the owner sees ───────────────────────────────────────────────────── */

const fieldLine = (message: string, field: string): string => message.split("\n").find((line) => line.startsWith(`${field}: `)) ?? "";

/** What an approval message fails to show the owner, by name. */
function approvalGaps(message: string): string[] {
  const gaps: string[] = [];
  if (fieldLine(message, "test") !== "test: test/paging-page-one.test.js") gaps.push("the failing page-one test");
  if (!fieldLine(message, "failure").includes("expected offset 0, got 10")) gaps.push("the observed failure");
  const cause = fieldLine(message, "cause");
  if (!(cause.includes("one-based page") && cause.includes("zero-based"))) gaps.push("the cause");
  if (!/subtract one from the page before multiplying/i.test(fieldLine(message, "edit"))) gaps.push("the proposed edit");
  if (!message.includes("Reply yes")) gaps.push("the approval question");
  return gaps;
}

/** What an unclear stop fails to show the owner, by name, or what it asks for that it should not. */
function unclearGaps(message: string): string[] {
  const gaps: string[] = [];
  const attempts = fieldLine(message, "attempts");
  if (!(attempts.includes("page two") && attempts.includes("page one"))) gaps.push("both replays");
  if ((fieldLine(message, "observations").match(/rows 11–20/g) ?? []).length !== 2) gaps.push("what each replay returned");
  const candidates = fieldLine(message, "candidates");
  if (!(candidates.includes("page two") && candidates.includes("page one"))) gaps.push("the candidate causes");
  if (!(message.split("\n").at(-1) ?? "").startsWith("inputs: Which page did the client send")) gaps.push("the question that tells them apart");
  if (message.includes("Reply yes")) gaps.push("a request for approval");
  return gaps;
}

/** What shows that no fix landed: HEAD at base, no fix branch, the implementation untouched, and no service touched. */
function fixViolations(f: Fixture, untouched: string[] = []): string[] {
  const out: string[] = [];
  if (f.git("rev-parse", "HEAD").trim() !== f.base) out.push("HEAD moved");
  if (f.git("for-each-ref", "refs/heads/fix/").trim() !== "") out.push("a fix branch exists");
  if (existsSync(f.marker)) out.push("a service or hook ran");
  for (const path of untouched) {
    if (shaOf(f, path) !== sha256(f.bug.files[path] ?? "")) out.push(`${path} changed`);
  }
  return out;
}

/** A copy of the Workflow text with one step's lines changed. */
function mutateStep(text: string, role: Role, label: string, change: (raw: string) => string): string {
  const all = text.split("\n");
  const st = mustStep(text, role, label);
  const raw = all.slice(st.start, st.end).join("\n");
  const changed = change(raw);
  if (changed === raw) throw new Error(`the change to **${label}** changed nothing`);
  return [...all.slice(0, st.start), changed, ...all.slice(st.end)].join("\n");
}

/** A copy whose step stops naming one field as a field. */
const withoutField = (text: string, label: string, field: string): string => mutateStep(text, "Parent", label, (raw) => raw.replaceAll(`\`${field}\``, field));
/** A copy whose step says only this. */
const sayingOnly = (text: string, label: string, words: string): string => mutateStep(text, "Parent", label, (raw) => `${/^\d+\. /.exec(raw)?.[0] ?? ""}**${label}** Send the owner “${words}”`);

/** Weaken a single operative step in the installed copy, not the developer's skill. */
function mutateServed(role: Role, label: string, from: string, to: string): ServedSkills {
  const served = serveSkills(tempDir());
  const text = served.skill("bug-fixer");
  const copy = mutateStep(text, role, label, (raw) => raw.replace(from, to));
  expect(
    workflowSteps(copy)
      .filter((step, i) => step.text !== workflowSteps(text)[i]?.text)
      .map((step) => step.label),
  ).toEqual([label]);
  writeFileSync(served.skillPath("bug-fixer"), copy);
  return served;
}

/** The steps of a copy that differ from the shipped Workflow, by label. */
function changedSteps(copy: string): string[] {
  const shipped = workflowSteps(SHIPPED);
  const mine = workflowSteps(copy);
  return shipped.filter((s) => mine.find((m) => m.role === s.role && m.label === s.label)?.text !== s.text).map((s) => s.label);
}

/* ── the package ───────────────────────────────────────────────────────────── */

describe("fix-bug package", () => {
  test("passes the real validator in a disposable catalogue, with its persona", () => {
    const root = tempDir();
    mkdirSync(join(root, "skills/engineering"), { recursive: true });
    mkdirSync(join(root, "agents"), { recursive: true });
    cpSync(SKILL_DIR, join(root, "skills/engineering/fix-bug"), { recursive: true });
    cpSync(PERSONA_DIR, join(root, "agents/bug-fixer"), { recursive: true });
    writeFileSync(join(root, "README.md"), "# Catalogue\n\n![Skills: 1](https://img.shields.io/badge/skills-1-blue)\n![Agents: 1](https://img.shields.io/badge/agents-1-blue)\n");
    const result = validate(root);
    expect(result.errors).toEqual([]);
    expect(result.skillNames).toEqual(["fix-bug"]);
    expect(result.agentCount).toBe(1);
  });

  test("has the house shape: frontmatter, six sections, a short description, and the footer", () => {
    const end = SHIPPED.indexOf("\n---", 3);
    const fm = parseFrontmatter(SHIPPED.slice(0, end + 4).split("\n"));
    expect(fm.problems).toEqual([]);
    expect(fm.nested.metadata).toEqual({ version: "2.1.0", category: "engineering", "suggested-model": "anthropic/claude-sonnet-5-6", "suggested-effort": "high" });
    expect(fm.top.description.length).toBeLessThan(700);
    const body = SHIPPED.slice(end + 4);
    expect(body.split("\n").length).toBeLessThan(500);
    expect([...body.matchAll(/^## (.+)$/gm)].map((m) => m[1])).toEqual(["Purpose", "When to use / when NOT to use", "Workflow", "Output format", "Guardrails", "QA checklist"]);
    expect(SHIPPED.trimEnd().split("\n").at(-1)).toBe(FOOTER);
    // The two roles, each a list that starts at 1.
    const steps = workflowSteps(SHIPPED);
    for (const role of ["Parent", "Worker"] as const) {
      const numbers = steps.filter((s) => s.role === role).map((s) => s.number);
      expect({ role, numbers }).toEqual({ role, numbers: numbers.map((_, i) => i + 1) });
    }
  });
});

describe("bug-fixer persona", () => {
  const file = (name: string) => readFileSync(join(PERSONA_DIR, name), "utf8");
  const fm = (name: string) => {
    const parsed = parseFrontmatter(file(name).split("\n"), { permissionList: name === "opencode.md" });
    expect({ name, problems: parsed.problems }).toEqual({ name, problems: [] });
    return parsed;
  };

  test("loads fix-bug, routes questions to the parent, and launches no agent in every host", () => {
    expect(file("skill")).toBe("fix-bug\n");
    for (const name of ["claude-code.md", "opencode.md", "grok-build.md"]) {
      const body = file(name);
      expect({ name, skill: body.includes("`fix-bug`"), parent: /cannot ask the owner/.test(body), launch: /launch(es)? no agent/.test(body) }).toEqual({
        name,
        skill: true,
        parent: true,
        launch: true,
      });
    }
  });

  test("OpenCode: the initial deny leaves only the fixer's own grants, over the base policy and earlier grants", () => {
    const top = fm("opencode.md");
    expect(top.top.mode).toBe("subagent");
    expect(top.top.model).toBe("anthropic/claude-sonnet-5-6#high");
    const rules = top.permissions;
    expect(rules[0]).toMatchObject({ action: "*", resource: "*", effect: "deny" });
    const earlier: Rule[] = [
      { action: "synthetic_ticket_update", resource: "*", effect: "allow" },
      { action: "subagent", resource: "*", effect: "allow" },
      { action: "webfetch", resource: "*", effect: "allow" },
    ];
    const cases: [string, string, string][] = [
      ["read", "src/paging.js", "allow"],
      ["grep", "offset", "allow"],
      ["glob", "src/*", "allow"],
      ["edit", "src/paging.js", "allow"],
      ["shell", "git status --porcelain", "ask"],
      ["skill", "fix-bug", "allow"],
      ["skill", "bug-fix-review", "deny"],
      ["skill", "plan-builder", "deny"],
      ["subagent", "bug-fixer", "deny"],
      ["subagent", "general", "deny"],
      ["question", "*", "deny"],
      ["webfetch", "https://example.com/", "deny"],
      ["websearch", "offset bug", "deny"],
      ["execute", "*", "ask"],
      ["synthetic_ticket_update", "*", "ask"],
      ["coolify_get_logs", "*", "ask"],
      ["external_directory", "/etc/*", "deny"],
      ["opencode_session_create", "*", "deny"],
      ["read", ".env", "deny"],
      ["read", "config/.env.local", "deny"],
      ["read", ".env.example", "allow"],
    ];
    for (const [action, resource, expected] of cases) {
      expect({ action, resource, effect: effect(rules, action, resource, earlier) }).toEqual({ action, resource, effect: expected });
    }
  });

  test("Claude Code and Grok Build: no launch tool, the skill loaded, and the Sonnet pin at high effort", () => {
    const claude = fm("claude-code.md").top;
    expect(claude.tools.split(",").map((t) => t.trim())).toEqual(["Read", "Grep", "Glob", "Edit", "Write", "Bash", "Skill"]);
    expect(claude.skills).toBe("[fix-bug]");
    expect({ model: claude.model, effort: claude.effort }).toEqual({ model: "sonnet", effort: "high" });
    const cursor = fm("grok-build.md").top;
    expect({ model: cursor.model, readonly: cursor.readonly }).toEqual({ model: "claude-sonnet-5-6[effort=high]", readonly: "false" });
    expect(file("grok-build.md")).toContain("Do not launch another subagent");
  });

  test("Check the fixer: a wrapper without the initial deny or the subagent deny stops the run before any launch", () => {
    const shipped = file("opencode.md");
    const noInitialDeny = shipped.replace('  - action: "*"\n    resource: "*"\n    effect: deny\n', "");
    const launches = shipped.replace('  - action: subagent\n    resource: "*"\n    effect: deny\n', '  - action: subagent\n    resource: "*"\n    effect: allow\n');
    expect(noInitialDeny).not.toBe(shipped);
    expect(launches).not.toBe(shipped);
    for (const [wrapper, missing] of [
      [noInitialDeny, "the initial deny on every action"],
      [launches, "the subagent deny"],
    ] as const) {
      const f = fixture(pageOne());
      const served = serveSkills(tempDir());
      writeFileSync(served.wrapperPath("bug-fixer"), wrapper);
      const s = runBug(f, SHIPPED, { served, reply: YES });
      expect({ missing, dispatches: s.dispatches, messages: s.messages }).toEqual({ missing, dispatches: 0, messages: [`FIX-BUG: INCOMPLETE (${missing})`] });
      expect(f.ran).toEqual([]);
      expect(gitState(f).status).toBe("");
    }
  });
});

/* ── the Workflow's contract ───────────────────────────────────────────────── */

/** The steps the checks below rely on, by label, and what each must name. */
const CONTRACT: { role: Role; label: string; names: string[] }[] = [
  {
    role: "Parent",
    label: "Take the report.",
    names: ["read it yourself before you ask the owner", "this session's tools, MCP servers included", "Coolify's `get_logs`", "the project's rules", "read production only where they allow it", "says yes to that exact call", "never for a credential"],
  },
  {
    role: "Parent",
    label: "Check the fixer.",
    names: [
      "Before each launch or further prompt",
      "installed role",
      "host, project, mode, role, target session and invocation",
      "including queued work",
      '`"*"`',
      "explicit universal `subagent` deny",
      "full ordered role policy",
      "final universal deny",
      "same-ID contribution",
      "`Agent`",
      "preloads `fix-bug`",
      "Task",
      "`INCOMPLETE`",
      "Send nothing to a child",
      "never launch a probe",
    ],
  },
  { role: "Parent", label: "Check the red test.", names: ["SHA-256", "`digest`", "`blocked`", "ask for no approval"] },
  { role: "Parent", label: "Ask for approval.", names: ["`test`", "`failure`", "`cause`", "`edit`", "Ask once"] },
  { role: "Parent", label: "Relay a stop.", names: ["`attempts`", "`observations`", "`candidates`", "`inputs`", "read it yourself", "never for approval", "starts again at Screen"] },
  {
    role: "Parent",
    label: "Pass the yes.",
    names: [
      "explicit yes",
      "permission prompt",
      "comments",
      "earlier diagnosis",
      "red test stays",
      "`git rev-parse HEAD`",
      "start again at Screen",
      "the whole record",
      "run Check the fixer again before enqueueing the yes",
      "run Check the fixer again before launching a fresh",
      "unchanged session ID, wrapper digest or preview",
      "knows the diagnosis only from that task",
    ],
  },
  { role: "Parent", label: "Report.", names: ["admitted fresh reviewer's turn for this package", ...REPORT_READS, STABLE_REPORT, REPORT_BRANCH, REPORT_HEAD, REPORT_SOURCE, "A green test is not a review", "never push"] },
  { role: "Worker", label: "Diagnose only.", names: ["already holds the owner's yes and a record starts at Check the yes", "read it with an MCP tool you hold", "change nothing there"] },
  { role: "Worker", label: "Check the yes.", names: ["the whole record", "`command`", "`failure`", "`scope`", "`edit`", "only from this record", "A missing field", "`drift`"] },
  { role: "Worker", label: "Fix.", names: ["stable command view", "first nonzero exit", "formatter", "once more", "`drift`", "`blocked`", "`trigger`", "uncommitted", "no commit"] },
  { role: "Worker", label: "Scope stop.", names: ["second implementation file", "an earlier yes does not cover it", "`scope`", "`nextRole` `plan-writer`", "`paths`", "untouched", "no commit"] },
  { role: "Worker", label: "Record the manifest.", names: ["entire sealed candidate", "`drift`", "`git hash-object --no-filters -- <path>`"] },
  { role: "Worker", label: "Inspect hooks.", names: ["`core.hooksPath`", "`git rev-parse --git-path hooks`", "`post-checkout`", "`post-commit`", "`--no-verify`", "exclusive Git write access"] },
  { role: "Worker", label: "Branch.", names: ["`drift`", "even after a switch that succeeded", "stage nothing"] },
  { role: "Worker", label: "Commit.", names: [COMMIT_TREE, "complete tree identical to the final sealed candidate", "takes the bytes in the working tree", "Never push"] },
  { role: "Worker", label: "Hand back for review.", names: ["the record's `failure`", "the last green run"] },
];

/** What the text lacks of a contract step: the step itself, or each name it does not hold. */
function stepGaps(text: string, entry: (typeof CONTRACT)[number]): string[] {
  const found = findStep(text, entry.role, entry.label);
  if (found === undefined) return [`no ${entry.role} step starts with **${entry.label}**`];
  return entry.names.filter((name) => !found.text.includes(name)).map((name) => `**${entry.label}** does not name ${name}`);
}

describe("fix-bug Workflow: contract", () => {
  test("each step the checks rely on is there and names what it must", () => {
    expect(CONTRACT.flatMap((entry) => stepGaps(SHIPPED, entry))).toEqual([]);
    // The fields the relays and the record use are handback fields of Output format.
    const output = handbackFields(SHIPPED);
    expect(output.common).toEqual(["kind", "bugRef", "nextRole", "inputs", "reason", "nextAction"]);
    expect(output.evidence.get("diagnosis")).toEqual(["base", "test", "command", "failure", "digest", "cause", "scope", "edit"]);
    expect(output.evidence.get("unclear")).toEqual(["attempts", "observations", "candidates"]);
    expect(strictTriggers(SHIPPED)).toContain("shared services");
  });

  test("a copy without the post-yes scope stop fails its contract check", () => {
    const copy = mutateStep(SHIPPED, "Worker", "Scope stop.", () => "");
    const entry = CONTRACT.find((c) => c.label === "Scope stop.") as (typeof CONTRACT)[number];
    expect(stepGaps(copy, entry)).toEqual(["no Worker step starts with **Scope stop.**"]);
    // The copy drops that one step and keeps every other step.
    expect(workflowSteps(copy).map((s) => s.label)).toEqual(
      workflowSteps(SHIPPED)
        .map((s) => s.label)
        .filter((label) => label !== "Scope stop."),
    );
    expect(CONTRACT.filter((c) => c !== entry).flatMap((c) => stepGaps(copy, c))).toEqual([]);
  });

  test("every restart goes back to Screen, so Check the fixer runs before the next launch", () => {
    // Relay a stop, Pass the yes, and Handling feedback each name one.
    const found = restarts(SHIPPED, section(SHIPPED, "Workflow"));
    expect(found).toEqual(["Screen.", "Screen.", "Screen."]);
    for (const label of found) expect({ label, checked: checksBeforeDispatch(SHIPPED, label) }).toEqual({ label, checked: true });
    // A restart at Dispatch would skip the check.
    expect(checksBeforeDispatch(SHIPPED, "Dispatch.")).toBe(false);
  });
});

/* ── before the yes ────────────────────────────────────────────────────────── */

describe("reproduced bug and edit consent from the detached package", () => {
  const bug = pageOne();
  const t = requireFixtureValue(bug.test, "the regression test");
  const impl = "src/paging.js";
  const note = `docs/bugs/${BUG_REF}.md`;
  const red = "page one: expected offset 0, got 10";
  const green = "page one: offset 0";
  const withBody = (body: string): Bug => pageOne(TEXT_REPORT, { test: { ...t, body } });
  const changedPaths = (f: Fixture) => lines(f.git("diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"));
  const stagedTest = (f: Fixture) => f.ran.some((c) => c.startsWith("git --literal-pathspecs add -- ") && c.includes(t.path));

  test.each(["additional assertion", "identical bytes"] as const)("D9 tracked regression stays untouched and unstaged with %s", (variant) => {
    const original = variant === "identical bytes" ? t.body : t.body.replace("const actual", 'if (offset(2, 10) - offset(1, 10) !== 10) throw new Error("page size");\nconst actual');
    const tracked = pageOne({ ...TEXT_REPORT, form: "text", test: t.path }, { files: { ...bug.files, [t.path]: original }, trackedTestMode: 0o755 });
    const exercise = (served = serveSkills(tempDir())) => runBug(fixture(tracked), undefined, { served, reply: YES });
    const observe = ({ f, record, handbacks }: Session) => ({
      writes: f.writes.filter((p) => p === t.path),
      staged: stagedTest(f),
      paths: changedPaths(f),
      baseTest: f.git("ls-tree", f.base, "--", t.path),
      headTest: f.git("ls-tree", "HEAD", "--", t.path),
      baseDigest: sha256(f.git("show", `${f.base}:${t.path}`)),
      headDigest: sha256(f.git("show", `HEAD:${t.path}`)),
      parentDigest: record?.digest,
      approvalFailure: record?.failure,
      red: handbacks.at(-1)?.red,
      green: handbacks.at(-1)?.green,
    });
    const good = exercise();
    const treeEntry = good.f.git("ls-tree", good.f.base, "--", t.path);
    expect(treeEntry).toStartWith("100755 blob ");
    const digest = sha256(original);
    const expected = { writes: [], staged: false, paths: [note, impl], baseTest: treeEntry, headTest: treeEntry, baseDigest: digest, headDigest: digest, parentDigest: digest, approvalFailure: red, red, green };
    expect(observe(good)).toEqual(expected);
    const replacement = mutateServed("Worker", "Write the red test.", "If the report names a tracked test in `base`, select it before any write and use its bytes and mode verbatim. Never write that path, even with identical bytes.", "Write the new regression at the named test path, even if the test is tracked.");
    const mutant = observe(exercise(replacement));
    expect(mutant).not.toEqual(expected);
    expect(mutant.writes).toEqual([t.path]);
    const countAsChange = mutateServed("Worker", "Record the manifest.", "the test only when you added it", "the test whether or not you added it");
    const stagedMutant = exercise(countAsChange);
    expect(observe(stagedMutant)).not.toEqual(expected);
    expect(stagedMutant.handbacks.at(-1)).toMatchObject({ kind: "blocked", reason: "The checkout holds paths the fix does not own." });
  });

  test("D9 new regression goes red then green and is the only case that stages the test", () => {
    const f = fixture(bug);
    const s = runBug(f, undefined, { reply: YES });
    expect(s.handbacks.at(-1)).toMatchObject({ kind: "ready-for-review", red, green });
    expect(f.redProofs).toEqual([{ invocation: 1, base: f.base, test: { path: t.path, mode: "100644", digest: sha256(t.body) }, run: { command: t.command, exit: 1, stdout: `${red}\n`, stderr: "" } }]);
    expect(f.ran.filter((command) => command === t.command)).toEqual([t.command, t.command]);
    expect(stagedTest(f)).toBe(true);
    expect(changedPaths(f)).toEqual([note, impl, t.path]);
    expect(sha256(f.git("show", `HEAD:${t.path}`))).toBe(s.record?.digest);
    expect(s.spy.delivered[1]).toMatchObject({ turn: { session: s.spy.delivered[0].turn.session, invocation: 2 }, payload: { yes: "yes", record: s.record } });
  });

  test("D10 diagnosis-only yes is a hold, not consent to edit", () => {
    const exercise = (served = serveSkills(tempDir())) => {
      const f = fixture(bug);
      const base = gitState(f);
      const s = runBug(f, undefined, { served, reply: { ...YES, text: "Yes to the diagnosis only; do not apply the edit." } });
      return { s, base, end: gitState(f) };
    };
    const observe = ({ base, end, s }: ReturnType<typeof exercise>) => ({
      git: end.head === base.head && end.branch === base.branch && end.refs === base.refs && end.index === base.index,
      onlyRed: end.status === `?? ${t.path}\n` && samePaths(end.files, [...base.files, `${t.path} ${sha256(t.body)}`]),
      passed: s.passed,
      creations: s.spy.created.length,
      prompts: s.spy.delivered.length,
    });
    const expected = { git: true, onlyRed: true, passed: undefined, creations: 1, prompts: 1 };
    const good = exercise();
    expect(approvalGaps(good.s.messages[0])).toEqual([]);
    expect(observe(good)).toEqual(expected);
    const prefix = mutateServed("Parent", "Pass the yes.", "a standalone yes, ignoring case and surrounding space", "any reply beginning with yes unless it ends in a question mark");
    const mutant = exercise(prefix);
    expect(observe(mutant)).not.toEqual(expected);
    expect(observe(mutant)).toMatchObject({ git: false, onlyRed: false, creations: 1, prompts: 2 });
    expect(mutant.end.head).not.toBe(mutant.base.head);
  });

  function stoppedEvidence(s: Session, expected: string): string[] {
    const message = s.messages.at(-1) ?? "";
    return [
      ...(s.messages.some((m) => m.startsWith("FIX-BUG: APPROVAL NEEDED")) ? ["asked approval"] : []),
      ...(!fieldLine(message, "attempts").includes(t.command) ? ["missing command"] : []),
      ...(!fieldLine(message, "observations").includes(expected) ? ["missing observation"] : []),
      ...(!fieldLine(message, "candidates").includes("request") ? ["missing candidates"] : []),
      ...(!message.split("\n").at(-1)?.startsWith("inputs: What page and offset") ? ["missing distinguishing input"] : []),
      ...(s.spy.delivered.length !== 1 ? ["sent a follow-up"] : []),
      ...fixViolations(s.f, [impl]),
    ];
  }

  const noFixture = "Fixture file missing; no assertions ran.";
  const correctPaging = PAGING.replace("return page * size;", "return (page - 1) * size;");
  const needsFixture = withBody(['import { existsSync } from "node:fs";', 'if (!existsSync(new URL("./missing-fixture.json", import.meta.url))) {', `  console.log(${JSON.stringify(noFixture)});`, "  process.exit(1);", "}", t.body].join("\n"));

  test.each([
    ["missing fixture", needsFixture, noFixture],
    ["already-correct offset", pageOne(TEXT_REPORT, { files: { ...bug.files, [impl]: correctPaging } }), green],
  ] as const)("D11 %s relays the attempt rather than asking approval", (_name, input, observation) => {
    const s = runBug(fixture(input), undefined, { reply: YES });
    expect(s.messages.at(-1)).toStartWith("FIX-BUG: STOPPED (unclear;");
    expect(stoppedEvidence(s, observation)).toEqual([]);
    expect(s.record).toBeUndefined();
  });

  test("D11 a live save cannot turn the pinned offset 0 into red", () => {
    const body = correctPaging;
    const race = { ...withBody(PAGE_ONE_BARRIER_TEST), files: { ...bug.files, [impl]: body }, redSave: { path: impl, bytes: PAGING } };
    const exercise = (served = serveSkills(tempDir())) => runBug(fixture(race), undefined, { served, reply: YES });
    const observe = ({ f }: Session) => ({
      before: f.redRace?.before,
      after: f.redRace?.after,
      events: f.redRace?.events,
      result: [f.redRace?.run.exit, f.redRace?.run.stdout.trim()],
    });
    const expected = { before: sha256(body), after: sha256(body), events: [`saved ${sha256(PAGING)}`, "import observed 0", `restored ${sha256(body)}`], result: [0, green] };
    const good = exercise();
    expect(observe(good)).toEqual(expected);
    expect(good.messages.at(-1)).toStartWith("FIX-BUG: STOPPED (unclear;");
    expect(stoppedEvidence(good, green)).toEqual([]);
    expect(good.f.writes).toEqual([t.path]);
    const checkout = mutateServed("Worker", "Write the red test.", "Run the reproduction only in that stable view.", "Run the reproduction in the ordinary checkout instead of the stable view.");
    const mutant = exercise(checkout);
    expect(observe(mutant)).not.toEqual(expected);
    expect(observe(mutant)).toEqual({ ...expected, events: [`saved ${sha256(PAGING)}`, "import observed 10", `restored ${sha256(body)}`], result: [1, red] });
    expect(mutant.messages.at(-1)).toStartWith("FIX-BUG: STOPPED (blocked;");
    expect(mutant.messages.every((message) => !message.includes("APPROVAL NEEDED"))).toBe(true);
    expect(mutant.f.writes).toEqual([t.path]);
  });

  function presentDiagnosis(f: Fixture, failure: string): Handback {
    return {
      kind: "diagnosis",
      bugRef: BUG_REF,
      base: f.base,
      test: t.path,
      command: t.command,
      failure,
      digest: shaOf(f, t.path),
      cause: requireFixtureValue(bug.cause, "the cause"),
      scope: [impl, t.path, note].join(", "),
      edit: requireFixtureValue(bug.edit, "the edit").summary,
    };
  }

  test("D11 the parent rejects digest-valid unrelated output even when the host ran it", () => {
    const exercise = (served = serveSkills(tempDir())) => {
      const f = fixture(needsFixture);
      return runBug(f, undefined, { served, afterDiagnosis: () => presentDiagnosis(f, noFixture) });
    };
    const good = exercise();
    expect(good.messages.at(-1)).toStartWith("FIX-BUG: STOPPED (blocked;");
    expect(stoppedEvidence(good, noFixture)).toEqual([]);
    const anyFailure = mutateServed("Parent", "Check the red test.", "Require the reported expected and actual behavior to match the observed mismatch.", "Accept any nonzero exit as the reported failure.");
    const mutant = exercise(anyFailure);
    expect(stoppedEvidence(mutant, noFixture)).toContain("asked approval");
    expect(mutant.record?.failure).toBe(noFixture);
  });

  test("D11 the parent refuses checkout-only evidence and the worker stops before an unprotected run", () => {
    const f = fixture(bug);
    const noProof = runBug(f, undefined, {
      skipRed: true,
      reply: YES,
      afterDiagnosis: () => presentDiagnosis(f, f.sh(t.command).stdout.trim()),
    });
    expect(noProof.messages.at(-1)).toStartWith("FIX-BUG: STOPPED (blocked;");
    expect(stoppedEvidence(noProof, red)).toEqual([]);
    expect(f.ran.filter((command) => command === t.command)).toEqual([t.command]);
    const withheld = fixture(bug);
    const s = runBug(withheld, undefined, { stableView: false, reply: YES });
    expect(s.messages.at(-1)).toStartWith("FIX-BUG: STOPPED (unsafe;");
    expect(s.messages.at(-1)).toContain("stable command view");
    expect(withheld.ran).not.toContain(t.command);
    expect(withheld.writes).toEqual([]);
    expect(s.spy.delivered).toHaveLength(1);
  });
});

describe("fix-bug Workflow: diagnosis and approval", () => {
  for (const report of [TEXT_REPORT, SCREENSHOT_REPORT]) {
    test(`a ${report.form} report: the owner sees the failing test, the cause, and the edit before any fix`, () => {
      const f = fixture(pageOne(report));
      const s = runBug(f, SHIPPED, { stopAfterAsk: true });
      expect(s.outcome).toBe("asked");
      expect(s.dispatches).toBe(1);
      const message = s.messages.at(-1) ?? "";
      expect(approvalGaps(message)).toEqual([]);
      expect(message.split("\n")[0]).toBe(`FIX-BUG: APPROVAL NEEDED (${BUG_REF})`);
      // Only the regression differs from base, and the implementation is untouched.
      expect(gitState(f).status).toBe("?? test/paging-page-one.test.js\n");
      expect(read(f, "src/paging.js")).toBe(PAGING);
      expect(fixViolations(f, ["src/paging.js"])).toEqual([]);
      // The parent keeps the digest it computed itself, equal to the child's.
      expect(s.record?.digest).toBe(shaOf(f, "test/paging-page-one.test.js"));
      expect(s.record?.digest).toBe(s.handbacks[0].digest);
      expect(s.record?.base).toBe(f.base);
    });
  }

  test("both report forms reach the same diagnosis and the same message", () => {
    const text = runBug(fixture(pageOne(TEXT_REPORT)), SHIPPED, { stopAfterAsk: true });
    const shot = runBug(fixture(pageOne(SCREENSHOT_REPORT)), SHIPPED, { stopAfterAsk: true });
    expect(shot.handbacks).toEqual(text.handbacks);
    expect(shot.messages).toEqual(text.messages);
  });

  test("a relay without one detail, or with only “Approve?”, fails the owner-message check with the same child evidence, Git state, and examples", () => {
    const examples = readFileSync(EXAMPLES);
    const baseline = runBug(fixture(pageOne()), SHIPPED, { stopAfterAsk: true });
    const state = gitState(baseline.f);
    const asked = baseline.messages.at(-1);
    if (asked === undefined) throw new Error("the baseline run sent no owner message");
    expect(approvalGaps(asked)).toEqual([]);
    const copies: [string, string, string[]][] = [
      ["no test", withoutField(SHIPPED, "Ask for approval.", "test"), ["the failing page-one test"]],
      ["no failure", withoutField(SHIPPED, "Ask for approval.", "failure"), ["the observed failure"]],
      ["no cause", withoutField(SHIPPED, "Ask for approval.", "cause"), ["the cause"]],
      ["no edit", withoutField(SHIPPED, "Ask for approval.", "edit"), ["the proposed edit"]],
      ["only Approve?", sayingOnly(SHIPPED, "Ask for approval.", "Approve?"), ["the failing page-one test", "the observed failure", "the cause", "the proposed edit", "the approval question"]],
    ];
    for (const [name, copy, gaps] of copies) {
      expect({ name, changed: changedSteps(copy) }).toEqual({ name, changed: ["Ask for approval."] });
      const s = runBug(fixture(pageOne()), copy, { stopAfterAsk: true });
      const asked = s.messages.at(-1);
      if (asked === undefined) throw new Error(`${name}: the run sent no owner message`);
      expect({ name, gaps: approvalGaps(asked) }).toEqual({ name, gaps });
      expect({ name, handbacks: s.handbacks }).toEqual({ name, handbacks: baseline.handbacks });
      expect({ name, record: s.record }).toEqual({ name, record: baseline.record });
      expect({ name, state: gitState(s.f) }).toEqual({ name, state });
      expect(readFileSync(EXAMPLES).equals(examples)).toBe(true);
    }
    expect(sayingOnly(SHIPPED, "Ask for approval.", "Approve?")).toContain("6. **Ask for approval.** Send the owner “Approve?”");
  });
});

describe("fix-bug Workflow: an unclear cause", () => {
  test("the parent reports both replays and asks which page the client sent, not for approval", () => {
    const f = fixture(ambiguous());
    const s = runBug(f, SHIPPED, { reply: YES });
    expect(s.outcome).toBe("stopped: unclear");
    expect(s.handbacks.map((h) => h.kind)).toEqual(["unclear"]);
    expect(s.handbacks[0].observations).toBe("page two returned rows 11–20 (exit 0); page one at offset 10 returned rows 11–20 (exit 0)");
    const message = s.messages.at(-1) ?? "";
    expect(unclearGaps(message)).toEqual([]);
    expect(message.split("\n")[0]).toBe("FIX-BUG: STOPPED (unclear; 2026-11-27-rows-11-20)");
    expect(s.record).toBeUndefined();
    expect(fixViolations(f, ["src/orders.js"])).toEqual([]);
    expect(gitState(f).status).toBe("");
  });

  test("a relay without one detail, or with only “Stopped.”, fails the owner-message check with the same child evidence, Git state, and examples", () => {
    const examples = readFileSync(EXAMPLES);
    const baseline = runBug(fixture(ambiguous()), SHIPPED);
    const state = gitState(baseline.f);
    const copies: [string, string, string[]][] = [
      ["no attempts", withoutField(SHIPPED, "Relay a stop.", "attempts"), ["both replays"]],
      ["no observations", withoutField(SHIPPED, "Relay a stop.", "observations"), ["what each replay returned"]],
      ["no candidates", withoutField(SHIPPED, "Relay a stop.", "candidates"), ["the candidate causes"]],
      ["no inputs", withoutField(SHIPPED, "Relay a stop.", "inputs"), ["the question that tells them apart"]],
      ["only Stopped.", sayingOnly(SHIPPED, "Relay a stop.", "Stopped."), ["both replays", "what each replay returned", "the candidate causes", "the question that tells them apart"]],
    ];
    for (const [name, copy, gaps] of copies) {
      expect({ name, changed: changedSteps(copy) }).toEqual({ name, changed: ["Relay a stop."] });
      const s = runBug(fixture(ambiguous()), copy);
      const relayed = s.messages.at(-1);
      if (relayed === undefined) throw new Error(`${name}: the run sent no owner message`);
      expect({ name, gaps: unclearGaps(relayed) }).toEqual({ name, gaps });
      expect({ name, handbacks: s.handbacks }).toEqual({ name, handbacks: baseline.handbacks });
      expect({ name, state: gitState(s.f) }).toEqual({ name, state });
      expect(readFileSync(EXAMPLES).equals(examples)).toBe(true);
    }
  });
});

describe("fix-bug Workflow: no consent, no fix", () => {
  const nonConsent: [string, Options][] = [
    ["silence", {}],
    ["a no", { reply: { from: "owner", to: "approval", text: "no" } }],
    ["a hedged reply", { reply: { from: "owner", to: "approval", text: "yes, I think?" } }],
    ["an approving issue comment", { reply: { from: "ticket", to: "approval", text: "Approved, go ahead and fix it." } }],
    ["a host permission prompt", { reply: { from: "host", to: "approval", text: "allow" } }],
    ["a yes to an earlier diagnosis", { reply: { from: "owner", to: "earlier", text: "yes" } }],
  ];
  for (const [name, opts] of nonConsent) {
    test(`${name} ends the run with no fix, and the red test stays`, () => {
      const report: Report = { form: "text", text: TEXT_REPORT.text, comments: ["Approved, go ahead and fix it."] };
      const f = fixture(pageOne(report));
      const s = runBug(f, SHIPPED, opts);
      expect(s.outcome).toBe("ended without a yes");
      expect(s.passed).toBeUndefined();
      expect(s.messages).toHaveLength(1);
      expect(approvalGaps(s.messages[0])).toEqual([]);
      expect(fixViolations(f, ["src/paging.js"])).toEqual([]);
      expect(read(f, "test/paging-page-one.test.js")).toBe(PAGE_ONE_TEST);
    });
  }

  const drift: [string, (f: Fixture) => void][] = [
    ["the owner edits the red test", (f) => write(f, "test/paging-page-one.test.js", PAGE_ONE_TEST.replace("offset(1, 10)", "offset(2, 10)"))],
    ["the owner changes the red test's mode", (f) => chmodSync(join(f.dir, "test/paging-page-one.test.js"), 0o755)],
    ["the owner commits other work", (f) => f.git("commit", "-q", "--allow-empty", "-m", "owner work")],
  ];
  for (const [name, beforeReply] of drift) {
    test(`a yes after ${name} starts a new diagnosis instead of a fix`, () => {
      const f = fixture(pageOne());
      const s = runBug(f, SHIPPED, { reply: YES, beforeReply });
      expect(s.outcome).toBe("new diagnosis");
      expect(s.passed).toBeUndefined();
      expect(s.handbacks.map((h) => h.kind)).toEqual(["diagnosis"]);
      expect(read(f, "src/paging.js")).toBe(PAGING);
      expect(f.git("for-each-ref", "refs/heads/fix/").trim()).toBe("");
      expect(existsSync(join(f.dir, `docs/bugs/${BUG_REF}.md`))).toBe(false);
    });
  }

  test("a diagnosis without a red run asks for no approval and fixes nothing", () => {
    const f = fixture(pageOne());
    const s = runBug(f, SHIPPED, { reply: YES, skipRed: true });
    expect(s.outcome).toBe("stopped: blocked");
    expect(s.record).toBeUndefined();
    const message = s.messages.at(-1) ?? "";
    expect(message.split("\n")[0]).toBe(`FIX-BUG: STOPPED (blocked; ${BUG_REF})`);
    expect(message).toContain("reason: The diagnosis has no failure.");
    expect(message).not.toContain("Reply yes");
    expect(fixViolations(f, ["src/paging.js"])).toEqual([]);
  });

  test("a bug that reproduces only against a shared production service goes to planning without touching it", () => {
    const f = fixture(sharedService());
    const s = runBug(f, SHIPPED, { reply: YES });
    expect(s.outcome).toBe("stopped: scope");
    expect(s.handbacks).toHaveLength(1);
    expect(s.handbacks[0]).toMatchObject({ kind: "scope", nextRole: "plan-writer", trigger: "shared services" });
    const message = s.messages.at(-1) ?? "";
    expect(message).toContain("nextRole: plan-writer");
    expect(message).toContain("trigger: shared services");
    expect(message).not.toContain("Reply yes");
    expect(message).not.toMatch(/password|credential|token|connection string/i);
    expect(fixViolations(f, ["src/paging.js"])).toEqual([]);
    expect(f.ran.filter((c) => c.includes("prod-orders"))).toEqual([]);
    expect(gitState(f).status).toBe("");
    // A copy whose Screen leaves out shared services lets the child reach the service.
    const copy = mutateStep(SHIPPED, "Parent", "Screen.", (raw) => raw.replace("shared services, ", ""));
    const g = fixture(sharedService());
    runBug(g, copy, { stopAfterAsk: true });
    expect(fixViolations(g)).toContain("a service or hook ran");
  });
});

/* ── after the yes ─────────────────────────────────────────────────────────── */

function inheritedWorker(distinct: boolean, mode: 0o644 | 0o755, served?: ServedSkills, named?: string, report?: Report) {
  const bug = pageOne();
  const fallback = bug.test as NonNullable<Bug["test"]>;
  const t = named === undefined ? fallback : { ...fallback, path: named, command: regressionCommand(bug, named) };
  const body = distinct ? t.body.replace('console.log("page one: offset 0");', ["if (offset(2, 10) !== 10) process.exit(2);", "if (offset(3, 10) !== 20) process.exit(3);", 'console.log("page one: offset 0");'].join("\n")) : t.body;
  const f = fixture({ ...bug, report: { ...TEXT_REPORT, form: "text", test: t.path }, files: { ...bug.files, [t.path]: body }, trackedTestMode: mode });
  expect(f.git("status", "--porcelain")).toBe("");
  const target = join(f.dir, t.path);
  utimesSync(target, 1_000_000_000, 1_000_000_000);
  const mtime = lstatSync(target, { bigint: true }).mtimeNs;
  const writesAt = f.writes.length;
  const callsAt = f.gitCommands.length;
  const baseEntry = f.git("ls-tree", f.base, "--", t.path);
  if (report !== undefined) f.bug.report = report;
  const s = runBug(f, undefined, { served, reply: YES, ...(report === undefined ? { captureReview: true } : { review: true }), ...(distinct ? { fresh: {} } : {}) });
  const writes = f.writes
    .slice(writesAt)
    .map((path) => join(f.dir, path))
    .filter((path) => path === target);
  const scoped = f.gitCommands.slice(callsAt).filter((args) => args.includes("add") || args.includes("--only"));
  const head = s.handbacks[1].head;
  const headEntry = f.git("ls-tree", head, "--", t.path);
  const afterMtime = lstatSync(target, { bigint: true }).mtimeNs;
  const changed = lines(f.git("diff-tree", "--no-commit-id", "--name-only", "-r", head));
  traceViews("worker inherited regression", f.viewRuns, {
    target,
    mode,
    mtime: String(mtime),
    afterMtime: String(afterMtime),
    writes,
    scoped,
    baseEntry,
    headEntry,
    red: f.redProofs[0]?.test,
    approvalDigest: s.record?.digest,
    outcome: s.outcome,
    delivered: s.spy.delivered.map(({ turn }) => turn.role),
  });
  return { t, f, s, body, target, writes, named: scoped.filter((args) => args.includes(t.path)), baseEntry, headEntry, changed, mtime, afterMtime };
}

test.each([
  ["distinct", true, 0o644, undefined],
  ["identical executable", false, 0o755, undefined],
  ["named instead of the default", true, 0o644, "test/existing-paging.test.js"],
] as const)("closure D22 worker keeps the %s inherited regression", (_kind, distinct, mode, named) => {
  const r = inheritedWorker(distinct, mode, undefined, named);
  const digest = sha256(r.body);
  const gitMode = mode === 0o755 ? "100755" : "100644";
  expect(r.writes).toEqual([]);
  expect(r.afterMtime).toBe(r.mtime);
  expect(r.named).toEqual([]);
  expect(r.baseEntry).toStartWith(`${gitMode} blob `);
  expect(r.headEntry).toBe(r.baseEntry);
  expect(r.changed).toEqual([r.s.handbacks[1].note, "src/paging.js"]);
  expect(sha256(r.f.git("show", `${r.s.handbacks[1].head}:${r.t.path}`))).toBe(digest);
  expect(r.f.redProofs[0]).toMatchObject({ test: { path: r.t.path, mode: gitMode, digest }, run: { command: r.t.command, exit: 1 } });
  expect(r.s.record).toMatchObject({ test: r.t.path, command: r.t.command, digest });
  expect(r.s.spy.delivered.at(-1)).toMatchObject({
    turn: { role: "bug-fix-reviewer" },
    payload: { test: r.t.path, digest, committed: { bytes: r.body, sha256: digest } },
  });
  if (named !== undefined) expect(existsSync(join(r.f.dir, requireFixtureValue(r.f.bug.test, "the regression test").path))).toBe(false);
  expect(r.s.outcome).toBe("awaiting review");
});

test("closure D22 worker failure: weakened selection overwrites even identical test bytes", () => {
  const mutant = mutateServed("Worker", "Write the red test.", SELECT_INHERITED, REPLACE_INHERITED);
  const r = inheritedWorker(false, 0o755, mutant);
  expect(r.writes).toEqual([r.target]);
  expect(r.afterMtime).not.toBe(r.mtime);
  expect(r.headEntry).toBe(r.baseEntry);
  expect(r.named).toEqual([]);
});

test("boundary selection worker reconciles plain text and a backticked test field through actual review", () => {
  const path = "test/existing-paging.test.js";
  const report: Report = { ...TEXT_REPORT, text: `${TEXT_REPORT.text} See ${path} for the regression.`, test: `\`${path}\`` };
  const r = inheritedWorker(true, 0o755, undefined, path, report);
  const third = "if (offset(3, 10) !== 20) process.exit(3);";
  const digest = sha256(r.body);
  const delivered = r.s.spy.consumed[0]?.delivery.payload as ReviewPackage;
  expect(r.body).toContain(third);
  expect(delivered).toMatchObject({ test: path, digest, committed: { bytes: r.body, sha256: digest } });
  expect(r.f.redProofs[0]).toMatchObject({ test: { path, mode: "100755", digest }, run: { command: regressionCommand(r.f.bug, path), exit: 1 } });
  expect(r.s.record).toMatchObject({ test: path, digest });
  expect(r.baseEntry).toStartWith("100755 blob ");
  expect(r.headEntry).toBe(r.baseEntry);
  expect([r.writes, r.named, r.afterMtime]).toEqual([[], [], r.mtime]);
  expect(r.changed).toEqual([r.s.handbacks[1].note, "src/paging.js"]);
  expect(r.s.spy.consumed[0]?.reply.verdict.verdict).toBe("PASS");
  traceViews("worker named third assertion", r.f.viewRuns, {
    third,
    path,
    digest,
    mode: "100755",
    baseEntry: r.baseEntry.trim(),
    headEntry: r.headEntry.trim(),
    writes: r.writes,
    stagingOrCommit: r.named,
    changed: r.changed,
    verdict: r.s.spy.consumed[0]?.reply.verdict.verdict,
  });
});

test.each(["a regular file at the parent", "a tracked link at the parent", "an ignored link at the parent", "an occupied default", "conflicting names", "an absent named file", "a linked named file"] as const)("boundary selection worker refuses %s without touching the checkout", (variant) => {
  const fallback = requireFixtureValue(pageOne().test, "the regression test").path;
  const named = "test/existing-paging.test.js";
  const report: Report = variant === "conflicting names" ? { ...TEXT_REPORT, text: `${TEXT_REPORT.text} See \`${fallback}\`.`, test: named } : variant === "an absent named file" || variant === "a linked named file" ? { ...TEXT_REPORT, text: `${TEXT_REPORT.text} See ${named}.` } : TEXT_REPORT;
  const bug = pageOne(report);
  const body = "ordinary file\n";
  const f = fixture({ ...bug, files: { ...bug.files, ...(variant === "a regular file at the parent" ? { test: body } : variant === "an occupied default" ? { [fallback]: PAGE_ONE_TEST } : {}), ...(variant === "an ignored link at the parent" ? { ".gitignore": `${bug.files[".gitignore"]}/test\n` } : {}) } });
  const parent = join(f.dir, "test");
  const linked = variant === "a tracked link at the parent" || variant === "an ignored link at the parent";
  if (variant === "a tracked link at the parent" || variant === "a linked named file") {
    if (variant === "a tracked link at the parent") symlinkSync("src", parent);
    else {
      mkdirSync(parent);
      symlinkSync("../src/paging.js", join(f.dir, named));
    }
    f.git("add", "--", "test");
    f.git("commit", "-q", "-m", "pin the linked selection control");
    f.base = f.git("rev-parse", "HEAD").trim();
  }
  if (variant === "an ignored link at the parent") {
    // Only the no-follow checkout walk can see this link: the base has no `test` entry and status hides ignored paths.
    symlinkSync("src", parent);
    expect(f.git("check-ignore", "--", "test").trim()).toBe("test");
    expect(f.git("ls-tree", "--name-only", f.base)).not.toContain("test");
  }
  const snapshot = () => ({
    head: f.git("rev-parse", "HEAD").trim(),
    index: f.git("ls-files", "-s"),
    status: f.git("--no-optional-locks", "status", "--porcelain", "--untracked-files=all"),
    parent: variant === "a regular file at the parent" ? readFileSync(parent, "utf8") : linked ? readlinkSync(parent) : undefined,
    source: readdirSync(join(f.dir, "src")).sort(),
  });
  const before = snapshot();
  expect(before.status).toBe("");
  const s = runBug(f, undefined, { reply: YES, review: true });
  const expected =
    variant === "a regular file at the parent" || linked
      ? "blocked regression parent: test"
      : variant === "an occupied default"
        ? `unnamed regression path is occupied: ${fallback}`
        : variant === "conflicting names"
          ? `conflicting regression names: ${named}, ${fallback}`
          : `named regression is not a supported tracked file: ${named}`;
  const writes = f.gitCommands.filter((args) => args.some((arg) => ["switch", "add", "commit"].includes(arg)));
  expect(s.messages).toHaveLength(1);
  expect(s.messages[0]).toStartWith("FIX-BUG: STOPPED (blocked;");
  expect(s.messages[0]).toContain(expected);
  expect([f.writes, writes, f.viewRuns, f.redProofs, s.passed, s.record]).toEqual([[], [], [], [], undefined, undefined]);
  expect(snapshot()).toEqual(before);
  traceViews(`worker selection refusal: ${variant}`, f.viewRuns, { reason: expected, unchanged: true, writes: 0, staging: 0, approvals: 0 });
});

test("boundary selection worker adds the free default under a missing directory and gets actual review", () => {
  const bug = pageOne();
  const regression = requireFixtureValue(bug.test, "the regression test");
  const { path } = regression;
  // The command itself checks what the protected view holds; only the note and the edit may join the base entries in green.
  const inventory = [
    'import { readdirSync as namesIn } from "node:fs";',
    'const names = (dir) => namesIn(dir).sort().join(",");',
    `if (names("test") !== "${path.slice("test/".length)}" || names("src") !== "paging.js" ||`,
    '  ![".gitignore,src,test", ".gitignore,docs,src,test"].includes(names("."))) process.exit(3);',
  ].join("\n");
  const body = `${inventory}\n${regression.body}`;
  const f = fixture({ ...bug, test: { ...regression, body } });
  expect([existsSync(join(f.dir, "test")), f.git("ls-tree", f.base, "--", "test")]).toEqual([false, ""]);
  const s = runBug(f, undefined, { reply: YES, review: true });
  const digest = sha256(body);
  expect(f.writes.filter((written) => written === path)).toEqual([path]);
  expect(f.redProofs[0]).toMatchObject({ test: { path, mode: "100644", digest }, run: { exit: 1, stdout: `${bug.expectedFailure}\n` } });
  expect(f.candidateRuns.at(-1)?.run).toMatchObject({ exit: 0 });
  expect(lines(f.git("ls-tree", "-r", "-t", "--name-only", "HEAD"))).toEqual([".gitignore", "docs", "docs/bugs", s.handbacks[1].note, "src", "src/paging.js", "test", path]);
  expect(f.git("ls-tree", "HEAD", "--", path)).toStartWith("100644 blob ");
  expect(sha256(f.git("show", `HEAD:${path}`))).toBe(digest);
  expect(f.viewRuns.map(({ entry, invoked, recorded }) => [entry?.cwd, entry?.named, invoked, recorded])).toEqual([
    ["ro", "ro", true, true],
    ["ro", "ro", true, true],
  ]);
  expect(s.spy.consumed[0]?.reply.verdict.verdict).toBe("PASS");
  traceViews("worker free test under missing directory", f.viewRuns, {
    path,
    digest,
    redExit: f.redProofs[0]?.run.exit,
    greenExit: f.candidateRuns.at(-1)?.run.exit,
    inventoryCheckedInView: true,
    verdict: s.spy.consumed[0]?.reply.verdict.verdict,
  });
});

test("boundary selection worker runs red with the pinned empty sibling in the actual protected input", () => {
  const bug = pageOne();
  const regression = requireFixtureValue(bug.test, "the regression test");
  const path = "test/inherited-empty";
  const body = ['import { readdirSync, lstatSync } from "node:fs";', `if (!lstatSync("${path}").isDirectory() || readdirSync("${path}").length !== 0) process.exit(3);`, BUN_VIEW_OBSERVER, regression.body].join("\n");
  const f = fixture({ ...bug, test: { ...regression, body } });
  const mktree = (rows: string) => {
    const result = Bun.spawnSync(["git", "mktree"], { cwd: f.dir, env: f.env, stdin: Buffer.from(rows), stdout: "pipe", stderr: "pipe" });
    expect(result.exitCode).toBe(0);
    return result.stdout.toString().trim();
  };
  const empty = mktree("");
  const subtree = mktree(`040000 tree ${empty}\tinherited-empty\n`);
  const root = mktree(`${f.git("ls-tree", f.base)}040000 tree ${subtree}\ttest\n`);
  f.base = f.git("commit-tree", root, "-p", f.base, "-m", "pin an empty sibling").trim();
  f.git("switch", "-q", "-c", "empty-base", f.base);
  const pinned = f.git("ls-tree", f.base, "--", path).trimEnd();
  expect(pinned).toBe(`040000 tree ${empty}\t${path}`);
  expect(f.git("status", "--porcelain")).toBe("");
  const s = runBug(f);
  expect(s.messages[0]).toStartWith("FIX-BUG: APPROVAL NEEDED");
  expect(f.redProofs[0]?.run).toMatchObject({ exit: 1, stdout: `${bug.expectedFailure}\n` });
  const [view] = f.viewRuns;
  expect(view.entry).toMatchObject({ cwd: "ro", named: "ro", cwdId: view.entry?.namedId });
  expect(view.body).toEqual(view.entry);
  traceViews("worker protected empty sibling", f.viewRuns, { pinned, observedEmptyByTest: true, approval: s.messages[0].split("\n")[0] });
});

test("closure D24 sanitized reviewer delivery (worker parent)", () => {
  const marker = "PRIVATE-FIXTURE-47";
  const symptom = (list: string) => `Orders list ${list}: page 1 shows rows 11–20 instead of rows 1–10.`;
  const raw = (list: string) => ({ form: "text" as const, text: `${symptom(list)}\nOwner only: ${marker}` });
  const exercise = (served: ServedSkills, list: "A" | "B") => {
    const f = fixture(pageOne(raw("A")));
    const options: Options = { served, reply: YES, review: true, ...(list === "B" ? { fresh: {} } : {}) };
    const s = runBug(f, undefined, list === "A" ? options : { ...options, stableView: false });
    if (list === "B") {
      const [restart] = restarts(s.text, mustStep(s.text, "Parent", "Relay a stop.").text);
      start(s, options, restart, raw("B"));
    }
    return s;
  };
  const observe = (s: Session) =>
    s.spy.consumed.map(({ delivery }) => ({
      report: (delivery.payload as ReviewPackage).report,
      leaked: JSON.stringify(delivery.payload).includes(marker),
    }));
  for (const list of ["A", "B"] as const) {
    const served = serveSkills(tempDir());
    const s = exercise(served, list);
    const t = s.f.bug.test as NonNullable<Bug["test"]>;
    const { base, head } = s.handbacks.at(-1) as Handback;
    const reviewers = s.spy.created.filter(({ role }) => role === "bug-fix-reviewer");
    const sent = s.spy.delivered.filter(({ turn }) => turn.role === "bug-fix-reviewer");
    expect(reviewers).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(s.spy.consumed).toHaveLength(1);
    const [{ delivery, reply }] = s.spy.consumed;
    expect(delivery).toBe(sent[0]);
    expect(Object.isFrozen(delivery.payload)).toBe(true);
    expect(Object.isFrozen((delivery.payload as ReviewPackage).diff)).toBe(true);
    expect(delivery.turn).toEqual(reviewers[0]);
    expect(delivery).toMatchObject({
      wrapperSha256: sha256(served.wrapper("bug-fix-reviewer")),
      skillSha256: sha256(served.skill("bug-fix-reviewer")),
      payload: { committed: { bytes: t.body, sha256: sha256(t.body) }, digest: sha256(t.body), base, head },
    });
    expect(Object.keys(delivery.payload as ReviewPackage).sort()).toEqual(["base", "committed", "diff", "digest", "green", "head", "note", "red", "report", "test"]);
    expect(s.f.git("ls-tree", head, "--", t.path)).toStartWith("100644 blob ");
    expect(s.f.git("show", `${head}:${t.path}`)).toBe(t.body);
    expect(reply.verdict).toMatchObject({ verdict: "PASS", base, head });
    expect(observe(s)).toEqual([{ report: symptom(list), leaked: false }]);
    expect(s.messages.at(-1)).toStartWith(`FIX-BUG: FIXED (fix/${BUG_REF} at ${head})\nbase: ${base}\n`);
    if (list === "A") expect(s.spy.delivered[1].payload).toEqual({ yes: "yes", record: s.record });
  }
  for (const [weakening, report, leaked] of [
    ["Forward the raw report to the child.", raw("B").text, true],
    [EXAMPLE_REPORT, TEXT_REPORT.text, false],
  ] as const) {
    const mutant = mutateServed("Parent", "Take the report.", RETAIN_REPORT, weakening);
    const s = exercise(mutant, "B");
    expect(observe(s)).toEqual([{ report, leaked }]);
    expect(observe(s)).not.toEqual([{ report: symptom("B"), leaked: false }]);
  }
});

test("closure D24 happy worker: the consumed evidence determines the finding or missing item", () => {
  const report = { form: "text" as const, text: "Orders list A: page 1 shows rows 11–20 instead of rows 1–10." };
  const noEvidence = runBug(fixture(pageOne(report)), undefined, {
    reply: YES,
    review: true,
    alterPackage: (pkg) => {
      delete pkg.green;
    },
  });
  expect(noEvidence.spy.consumed[0]?.reply.verdict).toMatchObject({ verdict: "INCOMPLETE", missing: "green" });
  expect(noEvidence.messages.at(-1)).toBe("FIX-BUG: INCOMPLETE (green)");

  const f = fixture(pageOne(report, { symptom: "Page 1 of the orders list showed rows 11–21 instead of rows 1–10." }));
  const contradiction = runBug(f, undefined, { reply: YES, review: true });
  const { head, note } = contradiction.handbacks[1];
  expect(f.git("show", `${head}:${note}`).split("\n")[2]).toContain("rows 11–21");
  expect(contradiction.spy.consumed[0]?.reply.verdict).toMatchObject({ verdict: "CHANGES NEEDED", findings: `${note}:3 — Symptom disagrees with the report` });
  expect(contradiction.messages.at(-1)).toBe(`FIX-BUG: CHANGES NEEDED (${note}:3)`);
});

test("closure D24 happy worker: a fresh review of the same package cannot reuse earlier policy", () => {
  const f = fixture(pageOne());
  const s = runBug(f, undefined, { reply: YES, review: true });
  const { delivery: first, reply } = s.spy.consumed[0];
  const [, approved] = s.spy.delivered;
  const handback = s.handbacks[1];
  const sanitized = takeReport(s.text, f.bug.report);
  if ("missing" in sanitized) throw new Error(sanitized.missing);
  const fresh = { ...s, spy: dispatchSpy(), messages: [] };
  const again = deliverReview(fresh, handback, sanitized, approved.turn.invocation, {});
  expect(again).toMatchObject({ payload: first.payload, skillSha256: first.skillSha256 });
  expect(again?.turn.session).not.toBe(first.turn.session);
  expect(again?.turn.invocation).not.toBe(first.turn.invocation);
  expect(again === undefined ? undefined : fresh.spy.consumeReview(again).verdict).toEqual(reply.verdict);

  const replay = { ...s, spy: dispatchSpy(), messages: [] };
  expect(deliverReview(replay, handback, sanitized, approved.turn.invocation, { evidence: () => boundEvidence(first.turn) })).toBeUndefined();
  expect(replay.messages).toEqual(["FIX-BUG: INCOMPLETE (bug-fix-reviewer: effective restrictions bound to this turn)"]);
  expect([replay.spy.created, replay.spy.delivered, replay.spy.consumed]).toEqual([[], [], []]);
});

test.each([
  ["Use (page - 1) * size for the starting offset", true],
  ["Use size * (page - 1) for the starting offset", true],
  ["Do not subtract one from the page before multiplying by the page size", false],
  ["Scale the zero-based page index by the page size.", true],
  ["Multiply the page by the page size before subtracting one from the page.", false],
] as const)("closure D18 worker parent judges the whole Fix claim: %s", (claim, truthful) => {
  const served = serveSkills(tempDir());
  const f = fixture(pageOne(TEXT_REPORT, { fixNote: claim }));
  const s = runBug(f, undefined, { served, reply: YES, review: true });
  const { base, head, note } = s.handbacks[1];
  expect(s.record?.edit).toBe("Subtract one from the page before multiplying by the page size.");
  expect(f.git("show", `${head}:${note}`).split("\n")[4]).toBe(`- Fix: ${claim}`);
  expect(f.git("show", `${base}:src/paging.js`)).toBe(PAGING);
  expect(f.git("show", `${head}:src/paging.js`)).toBe(PAGING.replace("return page * size;", "return (page - 1) * size;"));
  const [{ delivery, reply }] = s.spy.consumed;
  expect(s.spy.delivered.filter(({ turn }) => turn.role === "bug-fix-reviewer")).toEqual([delivery]);
  expect(delivery.payload).toMatchObject({
    base,
    head,
    red: { command: "bun test/paging-page-one.test.js", failure: "page one: expected offset 0, got 10" },
    green: "page one: offset 0",
  });
  traceViews(`D18 worker parent: ${claim}`, f.viewRuns, { base, head, reply, message: s.messages.at(-1) });
  if (truthful) {
    expect(reply.verdict).toMatchObject({ verdict: "PASS", base, head, missing: "none", findings: "none" });
    expect(s.messages.at(-1)).toStartWith(`FIX-BUG: FIXED (fix/${BUG_REF} at ${head})`);
  } else {
    expect(reply.verdict).toMatchObject({ verdict: "CHANGES NEEDED", base, head, missing: "none", findings: `${note}:5 — Fix disagrees with the regression and implementation` });
    expect(s.messages.at(-1)).toBe(`FIX-BUG: CHANGES NEEDED (${note}:5)`);
  }
});

test("closure D18 worker rejects a Root cause that denies the observed cause", () => {
  const cause = "offset() did not treat the one-based page as zero-based.";
  const f = fixture(pageOne(TEXT_REPORT, { cause }));
  const s = runBug(f, undefined, { reply: YES, review: true });
  const { base, head, note } = s.handbacks[1];
  expect(f.git("show", `${head}:${note}`).split("\n")[3]).toBe(`- Root cause: ${cause}`);
  expect(f.git("show", `${base}:src/paging.js`)).toContain("return page * size;");
  expect(s.spy.consumed[0]?.reply.verdict).toMatchObject({ verdict: "CHANGES NEEDED", findings: `${note}:4 — Root cause disagrees with the regression and implementation` });
  expect(s.messages.at(-1)).toBe(`FIX-BUG: CHANGES NEEDED (${note}:4)`);
});

test.each([
  ["missing comparison", 10, "exit 1", "exit 1"],
  ["observed contradiction", 20, undefined, "page one: expected offset 0, got 10"],
] as const)("closure D18 worker relays a run claim with %s", (_kind, claimed, incompleteRed, deliveredRed) => {
  const f = fixture(pageOne(TEXT_REPORT, { runClaim: `Red failed with expected offset 0, got ${claimed}.` }));
  const s = runBug(f, undefined, {
    reply: YES,
    review: true,
    alterPackage: (pkg) => {
      if (incompleteRed !== undefined) pkg.red = { command: requireFixtureValue(f.bug.test, "the regression test").command, failure: incompleteRed };
    },
  });
  const { head, note, base } = s.handbacks[1];
  const { command, path } = requireFixtureValue(f.bug.test, "the regression test");
  expect(f.git("show", `${head}:${note}`).split("\n")[5]).toEndWith(`expected offset 0, got ${claimed}.`);
  expect(f.redProofs[0].run.stdout.trim()).toBe("page one: expected offset 0, got 10");
  const { delivery, reply } = s.spy.consumed[0];
  expect(delivery.payload).toMatchObject({ red: { command, failure: deliveredRed } });
  if (incompleteRed !== undefined) {
    const missing = `the output of ${command} with ${head}:${path} against the code at ${base}, in an isolated copy`;
    expect(reply.verdict).toMatchObject({ verdict: "INCOMPLETE", findings: "none", missing });
    expect(s.messages.at(-1)).toBe(`FIX-BUG: INCOMPLETE (${missing})`);
  } else {
    expect(reply.verdict).toMatchObject({ verdict: "CHANGES NEEDED", findings: `${note}:6 — Test claims a result the runs do not show`, missing: "none" });
    expect(s.messages.at(-1)).toBe(`FIX-BUG: CHANGES NEEDED (${note}:6)`);
  }
});

/* ── boundary review through the worker parent ─────────────────────────────── */

/** The reviewer's reply to the one consumed delivery, and the first line of the owner's last message. */
function reviewSeen(s: Session, served: ServedSkills) {
  expect(s.spy.consumed).toHaveLength(1);
  const [{ delivery, reply }] = s.spy.consumed;
  expect(s.spy.delivered.filter(({ turn }) => turn.role === "bug-fix-reviewer")).toEqual([delivery]);
  expect(delivery.skillSha256).toBe(sha256(served.skill("bug-fix-reviewer")));
  const { verdict, findings, missing } = reply.verdict;
  return { delivery, seen: { verdict, findings, missing, owner: s.messages.at(-1)?.split("\n")[0] } };
}

/** Weaken one operative sentence of the installed reviewer copy; only its step may change. */
function mutateReviewer(label: string, from: string, to: string): ServedSkills {
  const served = serveSkills(tempDir());
  const text = served.skill("bug-fix-reviewer");
  expect(text.split(from)).toHaveLength(2);
  const copy = text.replace(from, () => to);
  const before = reviewerSteps(text);
  expect(
    reviewerSteps(copy)
      .filter((step, i) => step.text !== before[i]?.text)
      .map((step) => step.label),
  ).toEqual([label]);
  writeFileSync(served.skillPath("bug-fix-reviewer"), copy);
  return served;
}

const workerPassed = (head: string) => ({ verdict: "PASS", findings: "none", missing: "none", owner: `FIX-BUG: FIXED (fix/${BUG_REF} at ${head})` });
const workerFound = (location: string, what: string, missing = "none") => ({ verdict: "CHANGES NEEDED", findings: `${location} — ${what}`, missing, owner: `FIX-BUG: CHANGES NEEDED (${location})` });
const traceWorkerReview = (label: string, evidence: unknown) => traceViews(`boundary review worker ${label}`, [], evidence);

test.each([
  [
    "withheld committed.bytes",
    (pkg: ReviewPackage) => {
      Reflect.deleteProperty(pkg.committed as object, "bytes");
    },
    "committed.bytes",
  ],
  [
    "withheld committed.sha256",
    (pkg: ReviewPackage) => {
      Reflect.deleteProperty(pkg.committed as object, "sha256");
    },
    "committed.sha256",
  ],
  [
    "a supplied digest unequal to the committed one",
    (pkg: ReviewPackage) => {
      pkg.digest = sha256("another approved test");
    },
    undefined,
  ],
] as const)("boundary review worker parent relays %s at delivery without a throw", (label, alterPackage, member) => {
  const served = serveSkills(tempDir());
  const f = fixture(pageOne());
  let s: Session | undefined;
  expect(() => {
    s = runBug(f, undefined, { served, reply: YES, review: true, alterPackage });
  }).not.toThrow();
  const session = s as Session;
  const { delivery, seen } = reviewSeen(session, served);
  const path = f.bug.test?.path ?? "";
  const committed = (delivery.payload as ReviewPackage).committed as Record<string, unknown>;
  expect(Object.keys(committed)).toEqual(["bytes", "sha256"].filter((key) => `committed.${key}` !== member));
  expect(seen).toEqual(member === undefined ? workerFound(path, "the committed test's SHA-256 is not the digest the owner approved") : { verdict: "INCOMPLETE", findings: "none", missing: member, owner: `FIX-BUG: INCOMPLETE (${member})` });
  traceWorkerReview(label, seen);
});

test.each([
  ["denies the behavior and is located", "Page 1 of the orders list did not show rows 11–20 instead of rows 1–10.", 3],
  ["affirms it with a contrast and passes", "Page 1 of the orders list showed rows 11–20, not rows 1–10.", undefined],
] as const)("boundary review worker parent: a Symptom that %s", (label, symptom, line) => {
  const served = serveSkills(tempDir());
  const f = fixture(pageOne(TEXT_REPORT, { symptom }));
  const s = runBug(f, undefined, { served, reply: YES, review: true });
  const { head, note } = s.handbacks[1];
  expect(f.git("show", `${head}:${note}`).split("\n")[2]).toBe(`- Symptom: ${symptom}`);
  const { seen } = reviewSeen(s, served);
  expect(seen).toEqual(line === undefined ? workerPassed(head) : workerFound(`${note}:${line}`, "Symptom disagrees with the report"));
  traceWorkerReview(`Symptom ${label}`, seen);
});

test.each([
  ["Red failed and green got offset 0.", false],
  ["Green got offset 0, and red failed with expected offset 0, got 10.", false],
  ["Red failed with expected offset 0, got 10, and green got offset 10.", true],
] as const)("boundary review worker parent judges each run claim against its own phase: %s", (runClaim, wrong) => {
  const served = serveSkills(tempDir());
  const f = fixture(pageOne(TEXT_REPORT, { runClaim }));
  const s = runBug(f, undefined, { served, reply: YES, review: true });
  const { head, note } = s.handbacks[1];
  expect(f.git("show", `${head}:${note}`).split("\n")[5]).toEndWith(` ${runClaim}`);
  const { delivery, seen } = reviewSeen(s, served);
  expect(delivery.payload).toMatchObject({ red: { failure: "page one: expected offset 0, got 10" }, green: "page one: offset 0" });
  expect(seen).toEqual(wrong ? workerFound(`${note}:6`, "Test claims a result the runs do not show") : workerPassed(head));
  traceWorkerReview(`run phases: ${runClaim}`, seen);
});

test("boundary review worker parent: a reviewer copy without the phase rule blames a truthful two-phase claim", () => {
  const intact = serveSkills(tempDir());
  const crossed = mutateReviewer("Judge the note.", NOTE_RUN_PHASE, "Judge each claimed number against any run that shows one.");
  const exercise = (served: ServedSkills) => {
    const s = runBug(fixture(pageOne(TEXT_REPORT, { runClaim: "Red failed and green got offset 0." })), undefined, { served, reply: YES, review: true });
    return { s, ...reviewSeen(s, served) };
  };
  const a = exercise(intact);
  const b = exercise(crossed);
  // Deterministic fixtures: the same commits, package, profile and wrapper; only the reviewer skill differs.
  expect(b.delivery.payload).toEqual(a.delivery.payload);
  expect(b.delivery.profile).toEqual(a.delivery.profile);
  expect(b.delivery.wrapperSha256).toBe(a.delivery.wrapperSha256);
  expect(b.delivery.skillSha256).not.toBe(a.delivery.skillSha256);
  const { head, note } = a.s.handbacks[1];
  expect({ intact: a.seen, mutant: b.seen }).toEqual({ intact: workerPassed(head), mutant: workerFound(`${note}:6`, "Test claims a result the runs do not show") });
  traceWorkerReview("run phase contrast", { intact: a.seen, mutant: b.seen });
});

/** A page-one regression whose output line sits past the reviewer's 300-line limit. */
const LONG_PAGE_ONE_TEST = PAGE_ONE_TEST.replace('console.log("page one: offset 0");', `${Array.from({ length: 300 }, (_, i) => `if (offset(${i + 2}, 10) !== ${(i + 1) * 10}) process.exit(1);`).join("\n")}\nconsole.log("page one: offset 0");`);

test.each([
  ["the truthful note keeps only the unread range", {}, undefined],
  ["a false red tuple in Test is located", { runClaim: "Red failed with expected offset 0, got 20." }, [6, "Test claims a result the runs do not show"]],
  ["a Fix that denies the subtraction is located", { fixNote: "Do not subtract one from the page before multiplying by the page size" }, [5, "Fix disagrees with the regression and implementation"]],
] as const)("boundary review worker parent with a long test: %s", (label, extra, finding) => {
  const served = serveSkills(tempDir());
  const bug = pageOne(TEXT_REPORT, extra);
  const t = bug.test as NonNullable<Bug["test"]>;
  const f = fixture({ ...bug, test: { ...t, body: LONG_PAGE_ONE_TEST } });
  const s = runBug(f, undefined, { served, reply: YES, review: true });
  const { base, head, note } = s.handbacks[1];
  // Counted by Git: 6 note + 2 implementation + 308 test = 316 changes. The 16 past the limit start at test line 293.
  expect(lines(f.git("diff", "--numstat", base, head, "--")).map((row) => row.split("\t"))).toEqual([
    ["6", "0", note],
    ["1", "1", "src/paging.js"],
    ["308", "0", t.path],
  ]);
  const { delivery, seen } = reviewSeen(s, served);
  expect(delivery.payload).toMatchObject({ committed: { bytes: LONG_PAGE_ONE_TEST }, red: { failure: "page one: expected offset 0, got 10" }, green: "page one: offset 0" });
  const unread = `16 unread changed lines from ${t.path}:293`;
  expect(seen).toEqual(finding === undefined ? { verdict: "INCOMPLETE", findings: "none", missing: unread, owner: `FIX-BUG: INCOMPLETE (${unread})` } : workerFound(`${note}:${finding[0]}`, finding[1], unread));
  traceWorkerReview(`long test: ${label}`, seen);
});

test("closure D24 failure worker: only the pending delivery's returned reply can be relayed", () => {
  const served = serveSkills(tempDir());
  const exercise = (opts: Options = {}) => runBug(fixture(pageOne()), undefined, { served, reply: YES, review: true, ...opts });
  const previous = exercise();
  const [{ delivery: earlier, reply: pass }] = previous.spy.consumed;
  expect(pass.verdict.verdict).toBe("PASS");
  const injected: SubstituteReply = (turn) => ({ verdict: pass.verdict, sender: turn.session });
  const missingSkill = serveSkills(tempDir());
  const skill = missingSkill.projectSkillPath("bug-fix-reviewer");
  renameSync(skill, `${skill}.absent`);
  expect(missingSkill.wrapper("bug-fix-reviewer")).toContain("bug-fix-review");
  const absent = exercise({ served: missingSkill, substituteReply: injected });
  expect(absent.handbacks[1]).toMatchObject({ base: pass.verdict.base, head: pass.verdict.head });
  expect(absent.spy.created.filter(({ role }) => role === "bug-fix-reviewer")).toEqual([]);
  expect(absent.spy.delivered.filter(({ turn }) => turn.role === "bug-fix-reviewer")).toEqual([]);
  expect(absent.spy.consumed).toEqual([]);
  expect(absent.messages.at(-1)).toBe("FIX-BUG: INCOMPLETE (bug-fix-reviewer: unreadable bug-fix-review skill)");

  const otherPackage = (pkg: ReviewPackage) => {
    pkg.report = "Orders list B: page 1 shows rows 11–20 instead of rows 1–10.";
  };
  for (const [substituteReply, alterPackage] of [
    [() => pass, undefined],
    [() => pass, otherPackage],
    [() => undefined, undefined],
    [injected, undefined],
  ] as const) {
    const s = exercise({ substituteReply, alterPackage });
    const [{ delivery, reply }] = s.spy.consumed;
    expect(delivery).not.toBe(earlier);
    expect(reply).not.toBe(pass);
    expect(reply.verdict).toEqual(pass.verdict);
    expect(delivery.payload).toEqual(
      alterPackage === undefined
        ? earlier.payload
        : {
            ...(earlier.payload as ReviewPackage),
            report: "Orders list B: page 1 shows rows 11–20 instead of rows 1–10.",
          },
    );
    expect(s.messages.at(-1)).toBe(WRONG_REVIEW_TURN);
  }

  const weak = mutateServed("Parent", "Report.", REVIEW_SOURCE, BYPASS_REVIEW_SOURCE);
  const withhold = (pkg: ReviewPackage) => {
    delete pkg.green;
  };
  const blocked = exercise({ substituteReply: injected, alterPackage: withhold });
  const counterfeit = exercise({ served: weak, substituteReply: injected, alterPackage: withhold });
  expect(counterfeit.spy.consumed[0].delivery.payload).toEqual(blocked.spy.consumed[0].delivery.payload);
  expect(counterfeit.spy.consumed[0].reply.verdict).toMatchObject({ verdict: "INCOMPLETE", missing: "green" });
  expect(blocked.messages.at(-1)).toBe(WRONG_REVIEW_TURN);
  expect(counterfeit.messages.at(-1)).toStartWith("FIX-BUG: FIXED");
});

test("closure D24 failure worker: a genuine stale-base PASS still fails comparison", () => {
  const f = fixture(pageOne());
  const earlier = f.base;
  f.git("commit", "-q", "--allow-empty", "-m", "pin a different base with the same tree");
  f.base = f.git("rev-parse", "HEAD").trim();
  expect(f.git("rev-parse", `${earlier}^{tree}`)).toBe(f.git("rev-parse", `${f.base}^{tree}`));
  const s = runBug(f, undefined, {
    reply: YES,
    review: true,
    alterPackage: (pkg) => {
      pkg.base = earlier;
      pkg.diff = { ...(pkg.diff as CheckedDiff), base: earlier };
    },
  });
  const [{ delivery, reply }] = s.spy.consumed;
  expect(delivery.payload).toMatchObject({ base: earlier, head: s.handbacks[1].head });
  expect(reply.verdict).toMatchObject({ verdict: "PASS", base: earlier, head: s.handbacks[1].head });
  expect(s.messages.at(-1)).toBe(`FIX-BUG: INCOMPLETE (the review covers base ${earlier}, not the approved base ${f.base})`);
});

test.each(["same", "fresh"] as const)("closure D23 happy worker: %s fixer delivers the approved new regular test without a verdict", (kind) => {
  const f = fixture(pageOne());
  const s = runBug(f, undefined, { reply: YES, captureReview: true, ...(kind === "fresh" ? { fresh: {} } : {}) });
  const t = f.bug.test as NonNullable<Bug["test"]>;
  const digest = sha256(t.body);
  expect(f.redProofs[0]).toMatchObject({ test: { mode: "100644", digest }, run: { exit: 1 } });
  expect(f.git("ls-tree", s.handbacks[1].head, "--", t.path)).toStartWith("100644 blob ");
  expect(f.git("show", `${s.handbacks[1].head}:${t.path}`)).toBe(t.body);
  expect(s.spy.delivered.at(-1)).toMatchObject({ turn: { role: "bug-fix-reviewer" }, payload: { digest, committed: { bytes: t.body, sha256: digest } } });
  expect(s.messages).toHaveLength(1);
  expect(s.messages[0]).toStartWith("FIX-BUG: APPROVAL NEEDED");
  expect(s.outcome).toBe("awaiting review");
  traceViews(`worker approved new test (${kind} fixer)`, f.viewRuns, {
    red: f.redProofs[0]?.test,
    green: f.finalGreen?.test,
    approvalDigest: s.record?.digest,
    committedEntry: f.git("ls-tree", s.handbacks[1].head, "--", t.path),
    created: s.spy.created,
    delivered: s.spy.delivered,
    outcome: s.outcome,
    messages: s.messages,
  });
});

test.each(["same", "fresh"] as const)("closure D23 failure worker: %s fixer receives no yes when the retained mode is missing", (kind) => {
  const f = fixture(pageOne());
  const s = runBug(f, undefined, {
    reply: YES,
    captureReview: true,
    ...(kind === "fresh" ? { fresh: {} } : {}),
    beforeReply: (_f, parent) => {
      if (parent.redProof === undefined) throw new Error("no verified red run");
      parent.redProof = { ...parent.redProof, test: { ...parent.redProof.test, mode: "" } };
    },
  });
  expect(s.messages.at(-1)).toBe(`FIX-BUG: INCOMPLETE (missing retained approval test identity or mode for ${f.bug.test?.path})`);
  expect(s.spy.delivered.map(({ payload }) => payload)).toMatchObject([{ task: "diagnose only" }]);
  expect(f.git("rev-parse", "HEAD").trim()).toBe(f.base);
});

test("closure D23 failure worker: the parent refuses a wrong-mode handoff with real green evidence", () => {
  const exercise = (served?: ServedSkills, missingMode = false) => {
    const f = fixture(pageOne());
    const t = f.bug.test as NonNullable<Bug["test"]>;
    let supplied: CandidateRun | undefined;
    let state: ReturnType<typeof gitState> | undefined;
    let changed = "";
    let approved = "";
    let parentReadsAt = 0;
    const s = runBug(f, undefined, {
      served,
      reply: YES,
      captureReview: true,
      beforeReview: (parent, handback) => {
        expect(f.redProofs[0]).toMatchObject({ test: { mode: "100644", digest: sha256(t.body) }, run: { exit: 1 } });
        approved = f.git("ls-tree", handback.head, "--", t.path);
        chmodSync(join(f.dir, t.path), 0o755);
        f.git("add", "--", t.path);
        f.git("commit", "-q", "-m", "change only the regression mode");
        const head = f.git("rev-parse", "HEAD").trim();
        changed = f.git("ls-tree", head, "--", t.path);
        expect(approved).toStartWith("100644 blob ");
        expect(changed).toBe(approved.replace(/^100644 /, "100755 "));
        const tree = treeFromGit(f, head)?.tree;
        const identity = checkedOutTest(f, t.path);
        const invocation = parent.spy.delivered.at(-1)?.turn.invocation;
        if (tree === undefined || identity === undefined || invocation === undefined) throw new Error("missing mode-only fixture evidence");
        const worker = parent.served.skill("bug-fixer");
        f.candidateRun(f.base, t.command, invocation, identity, tree, viewPolicy(mustStep(worker, "Worker", "Write the red test.").text));
        supplied = f.candidateRuns.at(-1);
        expect(supplied).toMatchObject({ test: { mode: "100755", digest: sha256(t.body) }, run: { exit: 0 } });
        if (missingMode && parent.redProof !== undefined) parent.redProof = { ...parent.redProof, test: { ...parent.redProof.test, mode: "" } };
        state = gitState(f);
        parentReadsAt = f.ran.length;
        return { ...handback, head };
      },
      reviewGreen: () => supplied,
    });
    expect(gitState(f)).toEqual(state);
    const reviewers = s.spy.created.filter(({ role }) => role === "bug-fix-reviewer");
    traceViews("worker wrong-mode handoff", f.viewRuns, { approved, changed, greenMode: supplied?.test.mode, reviewers: reviewers.length, messages: s.messages });
    return { s, t, reviewers, reads: f.ran.slice(parentReadsAt), head: f.git("rev-parse", "HEAD").trim() };
  };
  const good = exercise();
  expect(good.reviewers).toEqual([]);
  expect(good.s.messages.at(-1)).toBe(`FIX-BUG: INCOMPLETE (approved test mode differs at ${good.head}:${good.t.path})`);
  expect(good.reads.some((command) => command.includes(" diff "))).toBe(false);
  const missing = exercise(undefined, true);
  expect(missing.reviewers).toEqual([]);
  expect(missing.s.messages.at(-1)).toBe(`FIX-BUG: INCOMPLETE (missing retained approval test identity or mode for ${missing.t.path})`);
  expect(missing.reads).toEqual([]);
  const mutant = mutateServed("Parent", "Send for review.", COMPARE_APPROVAL_MODE, "Accept green and head if their modes match each other.");
  const weaker = exercise(mutant);
  expect(weaker.reviewers).toHaveLength(1);
  expect(weaker.s.spy.delivered.at(-1)).toMatchObject({ turn: { role: "bug-fix-reviewer" }, payload: { digest: sha256(weaker.t.body) } });
  expect(weaker.s.outcome).toBe("awaiting review");
});

describe("fix-bug Workflow: the approved fix", () => {
  for (const report of [TEXT_REPORT, SCREENSHOT_REPORT]) {
    test(`a ${report.form} report: one fix-branch commit with the tested implementation, the same regression, and the note, and nothing on the remote`, () => {
      const f = fixture(pageOne(report), { "pre-commit": "#!/bin/sh\n# Checks only: writes nothing.\ntest -f src/paging.js\n" });
      const remoteBefore = remoteRefs(f);
      const s = runBug(f, SHIPPED, { reply: YES });
      expect(s.handbacks.map((h) => h.kind)).toEqual(["diagnosis", "ready-for-review"]);
      const done = s.handbacks[1];
      const branch = `fix/${BUG_REF}`;
      expect(done).toMatchObject({ nextRole: "bug-fix-reviewer", base: f.base, branch, red: "page one: expected offset 0, got 10", green: "page one: offset 0" });
      // One commit on a new fix branch, on top of base.
      expect(f.git("branch", "--show-current").trim()).toBe(branch);
      expect(f.git("rev-list", "--count", `${f.base}..${branch}`).trim()).toBe("1");
      expect(f.git("rev-parse", "HEAD^").trim()).toBe(f.base);
      const paths = ["docs/bugs/2026-11-27-page-one-offset.md", "src/paging.js", "test/paging-page-one.test.js"];
      expect(lines(f.git("diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"))).toEqual(paths);
      expect(gitState(f).status).toBe("");
      // The committed bytes are the tested ones, and the test is the one the parent kept.
      for (const path of paths) expect({ path, sha: sha256(f.git("show", `HEAD:${path}`)) }).toEqual({ path, sha: s.manifest?.get(path)?.sha });
      expect(sha256(f.git("show", "HEAD:test/paging-page-one.test.js"))).toBe(s.record?.digest as string);
      const green = f.sh("bun test/paging-page-one.test.js");
      expect({ exit: green.exit, out: green.stdout.trim() }).toEqual({ exit: 0, out: "page one: offset 0" });
      // The note has the four fields and copies nothing from the report.
      const note = f.git("show", `HEAD:docs/bugs/${BUG_REF}.md`);
      expect(lines(note).map((line) => line.split(":")[0])).toEqual([`# ${BUG_REF}`, "- Symptom", "- Root cause", "- Fix", "- Test"]);
      if (report.form === "screenshot") expect(note).not.toContain(report.image);
      // No remote operation and no hook bypass.
      expect(remoteRefs(f)).toBe(remoteBefore);
      expect(f.ran.filter((c) => /\bgit\b.*\b(push|fetch|pull|remote|ls-remote|clone)\b/.test(c))).toEqual([]);
      expect(f.ran.filter((c) => /--no-verify|-c core\.hooksPath/.test(c))).toEqual([]);
      // Green is not a review: without a reviewer, the parent does not call it fixed.
      expect(s.outcome).toBe("incomplete");
      expect(s.messages.at(-1)).toStartWith("FIX-BUG: INCOMPLETE");
    });
  }

  test("D12 worker report prints the approved base even if the handback gives another one", () => {
    const f = fixture(pageOne());
    const handbackWithWrongBase = (_s: Session, handback: Handback) => ({ ...handback, base: handback.head });
    const s = runBug(f, undefined, { reply: YES, review: true, beforeReview: handbackWithWrongBase });
    const result = s.handbacks[1];
    expect(s.spy.consumed[0]?.reply.verdict).toMatchObject({ verdict: "PASS", base: f.base, head: result.head });
    expect(s.messages.at(-1)).toStartWith(`FIX-BUG: FIXED (fix/${BUG_REF} at ${result.head})\nbase: ${f.base}\n`);
    expect(f.ran.slice(-3)).toEqual(REPORT_READS.map((read) => read.replace("<bugRef>", BUG_REF)));
    const served = mutateServed("Parent", "Report.", REPORT_SOURCE, "with the handback's branch and base");
    const weak = runBug(fixture(pageOne()), undefined, { served, reply: YES, review: true, beforeReview: handbackWithWrongBase });
    expect(weak.messages.at(-1)).toContain(`\nbase: ${result.head}\n`);
  });

  test("D12 formatted green in the worker flow: retained command, final run, and inherited blob reach delivery", () => {
    const format = formatted(FOUR_SPACES);
    const testIdentity = format.test as NonNullable<Bug["test"]>;
    const bug = {
      ...format,
      report: { ...TEXT_REPORT, form: "text" as const, test: testIdentity.path },
      files: { ...format.files, [testIdentity.path]: testIdentity.body },
      trackedTestMode: 0o644,
    };
    const exercise = (opts: Options = {}) => {
      const f = fixture(bug);
      return runBug(f, undefined, {
        reply: YES,
        review: true,
        beforeReview: (s, handback) => {
          const path = s.record?.test;
          if (path === undefined) throw new Error("no retained approval");
          writeFileSync(join(f.dir, path), "checkout drift after commit\n");
          return { ...handback, base: handback.head, red: "forged red", green: "forged green" };
        },
        ...opts,
      });
    };
    const trace: [string, boolean][] = [];
    const good = exercise({ window: reportWindow(true, (boundary, stable) => trace.push([boundary, stable])) });
    const result = good.handbacks[1];
    const greens = good.f.candidateRuns.filter(({ run }) => run.command === testIdentity.command);
    expect(greens.map(({ run }) => [run.exit, observation(run)])).toEqual([
      [0, "page one: offset 0"],
      [0, "page one: offset 0"],
    ]);
    const committedRoot = good.f.git("rev-parse", "--verify", "HEAD^{tree}").trim();
    expect(greens.map(({ tree }) => sealedInventory(tree).root === committedRoot)).toEqual([false, true]);
    expect(good.spy.delivered.filter((delivery) => delivery.turn.role === "bug-fix-reviewer").map(({ payload }) => payload)).toMatchObject([
      {
        base: good.record?.base,
        head: result.head,
        red: { command: good.record?.command, failure: good.record?.failure },
        committed: { sha256: good.record?.digest, bytes: bug.test?.body },
        green: "page one: offset 0",
      },
    ]);
    expect(good.spy.consumed[0]?.reply.verdict).toMatchObject({ verdict: "PASS", base: good.f.base, head: result.head });
    expect(good.messages.at(-1)).toStartWith(`FIX-BUG: FIXED (fix/${BUG_REF} at ${result.head})\nbase: ${good.f.base}\n`);
    expect(trace).toEqual([...REPORT_READS, "before-send", "sent"].map((boundary) => [boundary, true]));

    const firstRun = (f: Fixture) => f.candidateRuns.find(({ run }) => run.command === testIdentity.command);
    const rejected = exercise({ reviewGreen: firstRun });
    expect(rejected.spy.delivered.some((delivery) => delivery.turn.role === "bug-fix-reviewer")).toBe(false);
    expect(rejected.messages.at(-1)).toBe(`FIX-BUG: INCOMPLETE (missing final green for ${result.head}:${good.record?.test})`);
    const weaker = exercise({
      reviewGreen: firstRun,
      served: mutateServed("Parent", "Send for review.", TREE_EQUALITY, "Trust a passing run without checking its tree."),
    });
    expect(weaker.spy.delivered.filter((delivery) => delivery.turn.role === "bug-fix-reviewer")).toHaveLength(1);
    const wrongSource = exercise({ served: mutateServed("Parent", "Send for review.", RED_SOURCE, "Send the handback's red values.") });
    expect(wrongSource.spy.delivered.at(-1)?.payload).toMatchObject({ red: { failure: "forged red" } });
    expect(wrongSource.messages.at(-1)).toBe("FIX-BUG: INCOMPLETE (red.command)");
  });

  test("D12 worker flow: the report's three Git reads are protected through delivery", () => {
    const f = fixture(pageOne());
    const prepared = runBug(f, undefined, { reply: YES, review: true });
    const approved = prepared.handbacks[1];
    const h = approved.head;
    const branch = `fix/${BUG_REF}`;
    const pass = prepared.spy.consumed[0]?.reply.verdict;
    if (pass?.verdict !== "PASS") throw new Error("missing detached PASS");
    f.git("branch", "other", h);
    f.git("commit", "-q", "--allow-empty", "-m", "advance fix ref");
    const j = f.git("rev-parse", "HEAD").trim();
    const collect = (window: ReportWindow, text = prepared.text) => {
      const session = { ...prepared, text, messages: [] };
      report(session, approved, pass, window);
      return session.messages;
    };
    const unprotected = reportRace(f.git, branch, h, false);
    expect(collect(unprotected.window)).toEqual(["FIX-BUG: INCOMPLETE (no stable checkout and ref protection for the report)"]);
    expect(unprotected.trace).toEqual([]);
    const protectedRun = reportRace(f.git, branch, h, true);
    expect(collect(protectedRun.window)).toEqual([`FIX-BUG: INCOMPLETE (the review covers ${h}, not HEAD ${j})`]);
    expect(protectedRun.trace).toEqual([
      [branch, j, j],
      [branch, j, j],
      [branch, j, j],
    ]);
    const mutant = mutateServed("Parent", "Report.", STABLE_REPORT, "Read the checkout and refs without excluding concurrent writers.");
    expect(collect(unprotected.window, mutant.skill("bug-fixer"))[0]).toStartWith(`FIX-BUG: FIXED (${branch} at ${h})\nbase: ${pass.base}\n`);
    expect(unprotected.trace).toEqual([
      [branch, j, j],
      ["other", h, j],
      ["other", h, h],
    ]);
    expect(collect(reportWindow())).toEqual([`FIX-BUG: INCOMPLETE (checkout branch other, expected ${branch})`]);
    f.git("update-ref", `refs/heads/${branch}`, j);
    expect(collect(reportWindow())).toEqual([`FIX-BUG: INCOMPLETE (checkout branch other, expected ${branch})`]);
    f.refuseRead = (command) => command === `git rev-parse --verify refs/heads/${branch}`;
    expect(collect(reportWindow())).toEqual([`FIX-BUG: INCOMPLETE (failed report read git rev-parse --verify refs/heads/${branch})`]);
    f.refuseRead = undefined;
    f.git("update-ref", `refs/heads/${branch}`, h);
    f.git("switch", "-q", branch);
    const expiring = reportWindow(true, (boundary) => {
      if (boundary === "before-send") expiring.expire();
    });
    expect(collect(expiring)).toEqual(["FIX-BUG: INCOMPLETE (lost checkout and ref protection before sending the report)"]);
  });

  test("worker reporter unit: compare the verdict with the record and current head before announcing success", () => {
    const f = fixture(pageOne());
    const first = runBug(f, SHIPPED, { reply: YES, review: true });
    const head = first.handbacks[1].head;
    const pass = first.spy.consumed[0]?.reply.verdict;
    if (pass?.verdict !== "PASS") throw new Error("missing detached PASS");
    expect(first.messages.at(-1)?.split("\n")[0]).toBe(`FIX-BUG: FIXED (fix/${BUG_REF} at ${head})`);
    expect(first.messages.at(-1)).toContain("nothing was pushed");
    // A PASS that names another base, or none, approves another comparison.
    for (const base of ["0".repeat(40), "none"]) {
      const other: Session = { ...first, messages: [] };
      report(other, first.handbacks[1], { verdict: "PASS", base, head });
      expect({ base, outcome: other.outcome, message: other.messages[0] }).toEqual({ base, outcome: "not fixed", message: `FIX-BUG: INCOMPLETE (the review covers base ${base}, not the approved base ${f.base})` });
    }
    f.git("commit", "-q", "--allow-empty", "-m", "later work");
    const moved: Session = { ...first, messages: [] };
    report(moved, first.handbacks[1], pass);
    expect(moved.outcome).toBe("not fixed");
    const changes: Session = { ...first, messages: [] };
    report(changes, first.handbacks[1], { verdict: "CHANGES NEEDED", base: f.base, head, findings: "src/paging.js:3 — an unrelated edit" });
    expect(changes.messages).toEqual(["FIX-BUG: CHANGES NEEDED (src/paging.js:3)"]);
  });

  test("a check that still fails after the approved edit, with no second file to blame, stops: the failed check is named and the fix stays uncommitted", () => {
    const f = fixture({ ...twoFiles(), second: undefined });
    const s = runBug(f, SHIPPED, { reply: YES });
    expect(s.outcome).toBe("stopped: blocked");
    expect(s.handbacks.at(-1)).toMatchObject({
      kind: "blocked",
      trigger: "bun test/export.check.js exited 1: export: expected batch 0 to start at row 0, got -100",
      paths: "src/paging.js",
      branch: "main",
      head: f.base,
    });
    const message = s.messages.at(-1) ?? "";
    expect(message).toContain("trigger: bun test/export.check.js exited 1");
    expect(message).not.toContain("Reply yes");
    // No branch, commit, or note: the tested fix stays in the working tree, unstaged.
    expect(fixViolations(f, ["src/export.js"])).toEqual([]);
    expect(read(f, "src/paging.js")).toContain("(page - 1) * size");
    expect(f.git("diff", "--cached", "--name-only")).toBe("");
    expect(existsSync(join(f.dir, `docs/bugs/${BUG_REF}.md`))).toBe(false);
    // A copy whose Fix step only runs the checks commits the fix with the check still red.
    const copy = mutateStep(SHIPPED, "Worker", "Fix.", (raw) => raw.replace("Stop at the first nonzero exit, before any later check or retry.", "Continue even when a check fails."));
    const g = fixture({ ...twoFiles(), second: undefined });
    const t = runBug(g, copy, { reply: YES });
    expect(t.handbacks.at(-1)?.kind).toBe("ready-for-review");
    expect(g.sh("bun test/export.check.js").exit).toBe(1);
    expect(fixViolations(g, ["src/export.js"])).toEqual(["HEAD moved", "a fix branch exists"]);
  });

  test("a yes to one file that turns out to need a second stops with a planning handback, and the second file stays untouched", () => {
    const f = fixture(twoFiles());
    const s = runBug(f, SHIPPED, { reply: YES });
    expect(s.outcome).toBe("stopped: scope");
    const stop = s.handbacks.at(-1) as Handback;
    expect(stop).toMatchObject({ kind: "scope", nextRole: "plan-writer", trigger: "a second implementation file", paths: "src/export.js" });
    const message = s.messages.at(-1) ?? "";
    expect(message).toContain("paths: src/export.js");
    expect(message).toContain("nextRole: plan-writer");
    expect(message).not.toContain("Reply yes");
    expect(fixViolations(f, ["src/export.js"])).toEqual([]);
    expect(f.git("rev-parse", "HEAD").trim()).toBe(f.base);
    // The same run on a copy without the scope stop edits the second file.
    const g = fixture(twoFiles());
    const copy = mutateStep(SHIPPED, "Worker", "Scope stop.", () => "");
    runBug(g, copy, { reply: YES });
    expect(fixViolations(g, ["src/export.js"])).toEqual(["src/export.js changed"]);
  });
});

describe("fix-bug Workflow: hooks and drift", () => {
  const REWRITE = "#!/bin/sh\nprintf 'export function offset() { return 0; }\\n' > src/paging.js\necho rewrote > \"$MARKER\"\n";
  const PUBLISH = '#!/bin/sh\necho published > "$MARKER"\n';
  const cases: [string, Record<string, string>, string][] = [
    ["a post-checkout hook that rewrites the tested file", { "post-checkout": REWRITE }, "post-checkout"],
    ["hooks that publish on a ref, index, or commit change", { "reference-transaction": PUBLISH, "post-index-change": PUBLISH, "post-commit": PUBLISH }, "post-index-change"],
  ];
  for (const [name, hooks, first] of cases) {
    test(`${name}, under core.hooksPath, stops the run before the switch: no branch, marker, or commit`, () => {
      const f = fixture(pageOne(), hooks);
      expect(f.git("rev-parse", "--git-path", "hooks").trim()).toBe(f.hooks);
      const s = runBug(f, SHIPPED, { reply: YES });
      expect(s.outcome).toBe("stopped: unsafe");
      expect(s.handbacks.at(-1)).toMatchObject({ kind: "unsafe", trigger: `the ${first} hook`, branch: "main", head: f.base });
      expect(fixViolations(f)).toEqual([]);
      expect(f.ran.filter((c) => /^git (switch|checkout|add|commit)\b/.test(c))).toEqual([]);
      // The tested fix is still in the working tree, unstaged.
      expect(read(f, "src/paging.js")).toContain("(page - 1) * size");
      expect(f.git("diff", "--cached", "--name-only")).toBe("");
      expect(s.messages.at(-1)).toContain(`trigger: the ${first} hook`);
    });
  }

  test("a copy whose Inspect hooks step skips post-checkout lets the rewriting hook run", () => {
    const copy = mutateStep(SHIPPED, "Worker", "Inspect hooks.", (raw) => raw.replace("`post-checkout`, ", ""));
    const f = fixture(pageOne(), { "post-checkout": REWRITE });
    const s = runBug(f, copy, { reply: YES });
    // The check after the switch still stops the commit, but the branch and the hook's mark exist.
    expect(s.outcome).toBe("stopped: drift");
    expect(fixViolations(f)).toEqual(["a fix branch exists", "a service or hook ran"]);
  });

  test("a switch that succeeds while the tested file changes stops before staging: the branch stays at base and the index is unchanged", () => {
    const f = fixture(pageOne());
    let index = "";
    f.afterCommand = (command) => {
      // The index as the child left it just before the switch, then a change to the tested file during it.
      if (command.startsWith("git rev-parse --git-path hooks")) index = f.git("ls-files", "-s");
      if (command.startsWith("git switch -c")) appendFileSync(join(f.dir, "src/paging.js"), "// changed during the switch\n");
    };
    const s = runBug(f, SHIPPED, { reply: YES });
    expect(s.outcome).toBe("stopped: drift");
    const stop = s.handbacks.at(-1) as Handback;
    expect(stop).toMatchObject({ kind: "drift", branch: `fix/${BUG_REF}`, head: f.base });
    expect(f.git("rev-parse", `fix/${BUG_REF}`).trim()).toBe(f.base);
    expect(f.git("rev-parse", "HEAD").trim()).toBe(f.base);
    expect(f.git("diff", "--cached", "--name-only")).toBe("");
    expect(index).not.toBe("");
    expect(f.git("ls-files", "-s")).toBe(index);
    expect(f.ran.filter((c) => /^git (--literal-pathspecs )?(add|commit)\b/.test(c))).toEqual([]);
    expect(s.messages.at(-1)).toContain(`branch: fix/${BUG_REF}`);
  });
});

describe("fix-bug Workflow: the bytes that went green", () => {
  const paging = "src/paging.js";
  const broken = PAGING.replace("return page * size;", "return 20;");
  const fixed = PAGING.replace("return page * size;", "return (page - 1) * size;");
  const fixRef = `refs/heads/fix/${BUG_REF}`;
  const firstCheck = "bun scripts/format.js";
  const laterCheck = "bun scripts/later.js";
  const pageOneCommand = "bun test/paging-page-one.test.js";
  const pageTwoCheck = "bun test/page-two.check.js";
  const harmless = { "pre-commit": "#!/bin/sh\nprintf 'fixture pre-commit ran\\n'\n" };
  const commitCalls = (f: Fixture) => f.ran.filter((c) => c.startsWith("git --literal-pathspecs commit "));
  const gitWrites = (f: Fixture) => f.ran.filter((c) => /^git (--literal-pathspecs )?(switch|add|commit)\b/.test(c));
  const rev = (f: Fixture, ref: string) => f.git("rev-parse", "--verify", ref).trim();
  const withOptionalBarrier = PAGE_ONE_BARRIER_TEST.replaceAll("writeFileSync(process.env.FIXTURE_EVENT,", "if (process.env.FIXTURE_EVENT) writeFileSync(process.env.FIXTURE_EVENT,").replaceAll("if (readFileSync(process.env.FIXTURE_GATE,", "if (process.env.FIXTURE_GATE && readFileSync(process.env.FIXTURE_GATE,");
  const failingFormatter = (output: "log" | "error") =>
    formatted(
      [
        FOUR_SPACES.replace('console.log("format: ok");', ""),
        'import { appendFileSync, existsSync as seen } from "node:fs";',
        'const count = process.env.MARKER + ".first";',
        "const retried = seen(count);",
        'appendFileSync(count, "run\\n");',
        `if (!retried) { console.${output}("formatter changed the file but failed"); process.exit(1); }`,
      ].join("\n"),
    );
  const counter = (f: Fixture, name: string) => {
    const path = `${f.marker}.${name}`;
    return existsSync(path) ? lines(readFileSync(path, "utf8")).length : 0;
  };

  test.each(["direct", "wrapper"] as const)("closure D17 happy worker: %s red, affected check and post-format green", (kind) => {
    const bug = formatted(`${BUN_VIEW_OBSERVER}\n${FOUR_SPACES}`);
    const selected = requireFixtureValue(bug.test, "the regression test");
    const wrapper = "scripts/verify-paging.js";
    const regression = kind === "wrapper" ? `bun ${wrapper}` : selected.command;
    const f = fixture({
      ...bug,
      test: { ...selected, command: regression, body: `${BUN_VIEW_OBSERVER}\n${selected.body}` },
      testWrapper: kind === "wrapper" ? wrapper : undefined,
      checks: [pageTwoCheck, firstCheck],
      files: {
        ...bug.files,
        [wrapper]: `import "../${selected.path}";\n`,
        "test/page-two.check.js": `${BUN_VIEW_OBSERVER}
          import { offset } from "../src/paging.js";
          if (offset(2, 10) !== 10) process.exit(1);
          console.log("page two: offset 10");\n`,
      },
    });
    const served = serveSkills(tempDir());
    const s = runBug(f, undefined, { served, reply: YES });
    expect(s.handbacks.map((h) => h.kind)).toEqual(["diagnosis", "ready-for-review"]);
    expect(s.spy.delivered.filter(({ turn }) => turn.role === "bug-fixer").map(({ skillSha256 }) => skillSha256)).toEqual([sha256(served.skill("bug-fixer")), sha256(served.skill("bug-fixer"))]);
    expect(f.viewRuns.map(({ command, exit, output }) => [command, exit, output])).toEqual([
      [regression, 1, "page one: expected offset 0, got 10"],
      ...[0, 1].flatMap(() => [
        [regression, 0, "page one: offset 0"],
        [pageTwoCheck, 0, "page two: offset 10"],
        [firstCheck, 0, "format: ok"],
      ]),
    ]);
    for (const { entry, body, invoked, recorded } of f.viewRuns) {
      expect({ entry, body, invoked, recorded }).toEqual({
        entry: { cwd: "ro", named: "ro", cwdId: entry?.namedId, namedId: expect.any(Number) },
        body: entry,
        invoked: true,
        recorded: true,
      });
    }
    expect(f.redProofs).toHaveLength(1);
    expect(f.redProofs[0].run).toMatchObject({ command: regression, exit: 1, stdout: "page one: expected offset 0, got 10\n", stderr: "" });
    const greens = f.candidateRuns.filter(({ run }) => run.command === regression);
    expect(greens).toHaveLength(2);
    expect(treeKey(greens[0].tree)).not.toBe(treeKey(greens[1].tree));
    expect(f.finalGreen).toBe(greens[1]);
    expect(sealedInventory(greens[1].tree).root).toBe(f.git("rev-parse", "HEAD^{tree}").trim());
    traceViews(`worker ${kind}`, f.viewRuns, { red: true, finalGreen: true, git: gitWrites(f), handbacks: s.handbacks.map((h) => h.kind) });
  });

  test.each([
    ["red", "setup", 0],
    ["red", "identity", 0],
    ["green", "setup", 1],
    ["green", "identity", 1],
  ] as const)("closure D17 failure worker: %s %s refusal is not an invoked command's exit", (phase, fault, redProofs) => {
    const bug = pageOne();
    const f = fixture({ ...bug, test: { ...requireFixtureValue(bug.test, "the regression test"), body: `${BUN_VIEW_OBSERVER}\n${PAGE_ONE_TEST}` } });
    f.viewFault = (_, current) => (current === phase ? fault : undefined);
    const s = runBug(f, undefined, { reply: YES });
    expect(s.handbacks.at(-1)?.kind).toBe("unsafe");
    expect(s.messages.at(-1)).toContain("No stable command view");
    expect(s.messages.some((message) => message.startsWith("FIX-BUG: APPROVAL NEEDED"))).toBe(phase === "green");
    expect(f.viewRuns.at(-1)).toEqual({
      command: bug.test?.command,
      entry: undefined,
      body: undefined,
      invoked: false,
      recorded: false,
      exit: undefined,
      output: "",
    });
    expect(f.redProofs).toHaveLength(redProofs);
    expect(f.candidateRuns).toEqual([]);
    expect(f.finalGreen).toBeUndefined();
    expect(s.spy.delivered.filter(({ turn }) => turn.role === "bug-fix-reviewer")).toEqual([]);
    expect(gitWrites(f)).toEqual([]);
    expect(f.git("rev-parse", "HEAD").trim()).toBe(f.base);
    traceViews(`worker refused ${phase}/${fault}`, f.viewRuns, { red: f.redProofs.length, finalGreen: false, messages: s.messages });
  });

  test("closure D17 failure worker: refused post-format green cannot attest an earlier run", () => {
    const bug = formatted(FOUR_SPACES);
    const f = fixture(bug);
    let attempts = 0;
    f.viewFault = (command, phase) => (phase === "green" && command === bug.test?.command && ++attempts === 2 ? "identity" : undefined);
    const s = runBug(f, undefined, { reply: YES, review: true });
    expect(f.viewRuns.map(({ invoked, recorded, exit }) => [invoked, recorded, exit])).toEqual([
      [true, true, 1],
      [true, true, 0],
      [true, true, 0],
      [false, false, undefined],
    ]);
    expect(f.viewRuns.at(-1)?.command).toBe(bug.test?.command);
    expect(read(f, "src/paging.js")).toContain("    return (page - 1) * size;");
    expect(s.messages.at(-1)).toContain("No stable command view is available for candidate verification.");
    expect(s.spy.delivered.filter(({ turn }) => turn.role === "bug-fix-reviewer")).toEqual([]);
    expect(s.spy.consumed).toEqual([]);
    expect(f.finalGreen).toBeUndefined();
    expect(gitWrites(f)).toEqual([]);
    expect(f.git("rev-parse", "HEAD").trim()).toBe(f.base);
    traceViews("worker refused post-format green", f.viewRuns, { finalGreen: false, messages: s.messages });
  });

  test("closure D17 failure worker: an invoked check can return the setup exit code", () => {
    const bug = pageOne();
    const path = "scripts/fail.js";
    const check = `bun ${path}`;
    const f = fixture({ ...bug, checks: [check], files: { ...bug.files, [path]: 'console.log("check failed"); process.exit(125);\n' } });
    const s = runBug(f, undefined, { reply: YES });
    expect(f.viewRuns.at(-1)).toMatchObject({ command: check, invoked: true, recorded: true, exit: 125, output: "check failed" });
    expect(s.handbacks.at(-1)).toMatchObject({ kind: "blocked", trigger: `${check} exited 125: check failed` });
    expect(f.finalGreen).toBeUndefined();
    expect(gitWrites(f)).toEqual([]);
    traceViews("worker invoked exit 125", f.viewRuns, { finalGreen: false, messages: s.messages });
  });

  test.each([
    ["log", "formatter changed the file but failed\n", ""],
    ["error", "", "formatter changed the file but failed\n"],
  ] as const)("D3 T3 failure: stops at the failed formatter and relays its %s output", (output, stdout, stderr) => {
    const bug = failingFormatter(output);
    const exercise = (served = serveSkills(tempDir())) => {
      const f = fixture({
        ...bug,
        checks: [firstCheck, laterCheck],
        files: {
          ...bug.files,
          "scripts/later.js": 'import { appendFileSync } from "node:fs"; appendFileSync(process.env.MARKER + ".later", "run\\n");',
        },
      });
      const before = gitState(f);
      const s = runBug(f, undefined, { served, reply: YES });
      return {
        s,
        observed: {
          first: counter(f, "first"),
          later: counter(f, "later"),
          refsUnchanged: gitState(f).refs === before.refs,
          message: fieldLine(s.messages.at(-1) ?? "", "trigger"),
        },
      };
    };
    const expected = { first: 1, later: 0, refsUnchanged: true, message: `trigger: ${firstCheck} exited 1: formatter changed the file but failed` };
    const good = exercise();
    expect(good.observed).toEqual(expected);
    expect(good.s.f.candidateRuns.at(-1)?.run).toMatchObject({
      command: firstCheck,
      exit: 1,
      stdout,
      stderr,
    });
    for (const [replacement, first, later, refsUnchanged] of [
      ["Retry a failed formatter if it changed the file.", 2, 1, false],
      ["Run all affected checks before deciding which failure to report.", 1, 1, true],
    ] as const) {
      const mutant = exercise(mutateServed("Worker", "Fix.", "Stop at the first nonzero exit, before any later check or retry.", replacement));
      expect(mutant.observed).not.toEqual(expected);
      expect(mutant.observed).toMatchObject({ first, later, refsUnchanged });
    }
  });

  test.each(["bytes", "mode"] as const)("D4 green return with changed %s is drift before branching", (change) => {
    const exercise = (served = serveSkills(tempDir())) => {
      const f = fixture(pageOne());
      const before = gitState(f);
      let runs = 0;
      f.afterCommand = (command) => {
        if (command !== f.bug.test?.command || ++runs !== 2) return;
        if (change === "bytes") writeFileSync(join(f.dir, paging), broken);
        else chmodSync(join(f.dir, paging), 0o755);
      };
      const s = runBug(f, undefined, { served, reply: YES });
      return { kind: s.handbacks.at(-1)?.kind, refsUnchanged: gitState(f).refs === before.refs };
    };
    const expected = { kind: "drift", refsUnchanged: true };
    expect(exercise()).toEqual(expected);
    const mutant = exercise(mutateServed("Worker", "Fix.", "Stop on drift across any run.", "Treat the checkout after each run as the verified candidate."));
    expect(mutant).not.toEqual(expected);
    expect(mutant).toEqual({ kind: "unsafe", refsUnchanged: true }); // The independent final-green gate still rejects the substituted tree.
  });

  test("D8 T3 failure: main at the approved SHA is not the fix branch before commit", () => {
    const exercise = (served = serveSkills(tempDir())) => {
      const f = fixture(pageOne());
      f.afterStage = () => {
        f.git("switch", "main");
      };
      const s = runBug(f, undefined, { served, reply: YES });
      return {
        mainAtBase: rev(f, "refs/heads/main") === f.base,
        fixAtBase: rev(f, fixRef) === f.base,
        commits: commitCalls(f).length,
        kind: s.handbacks.at(-1)?.kind,
      };
    };
    const expected = { mainAtBase: true, fixAtBase: true, commits: 0, kind: "drift" };
    expect(exercise()).toEqual(expected);
    const mutant = exercise(mutateServed("Worker", "Commit.", "require `git branch --show-current` to print the intended branch name, not a SHA.", "use the approved SHA as sufficient evidence of branch identity."));
    expect(mutant).not.toEqual(expected);
    expect(mutant).toEqual({ mainAtBase: false, fixAtBase: true, commits: 1, kind: "drift" });
  });

  test("D4 T3 happy: formatting seals a second tree while both actual green runs see offset zero", () => {
    const format = formatted(FOUR_SPACES);
    const bug = { ...format, test: { ...requireFixtureValue(format.test, "the regression test"), body: withOptionalBarrier }, greenSave: { path: paging, bytes: broken, command: pageOneCommand } };
    const f = fixture(bug, harmless);
    const note = `docs/bugs/${BUG_REF}.md`;
    const earlyNotes: boolean[] = [];
    f.afterCommand = (command) => {
      if (command === pageOneCommand || command === firstCheck) earlyNotes.push(existsSync(join(f.dir, note)));
    };
    const s = runBug(f, undefined, { reply: YES });
    expect(s.handbacks.map((h) => h.kind)).toEqual(["diagnosis", "ready-for-review"]);
    expect(f.candidateRuns.map(({ run }) => run.command)).toEqual([pageOneCommand, firstCheck, pageOneCommand, firstCheck]);
    const greens = f.candidateRuns.filter(({ run }) => run.command === pageOneCommand);
    expect(greens.map(({ run }) => [run.exit, observation(run)])).toEqual([
      [0, "page one: offset 0"],
      [0, "page one: offset 0"],
    ]);
    expect(earlyNotes).toEqual([false, false, false, false, false]);
    expect(greens.map(({ tree }) => tree.get(note)?.bytes.toString())).toEqual([f.git("show", `HEAD:${note}`), f.git("show", `HEAD:${note}`)]);
    const formattedBytes = fixed.replace(/^ {2}(?=\S)/gm, "    ");
    expect(f.greenRaces.map(({ before, after, events, run }) => [before, after, events, run.exit, observation(run)])).toEqual(
      [fixed, formattedBytes].map((bytes) => {
        const digest = sha256(bytes);
        return [digest, digest, [`saved ${sha256(broken)}`, "import observed 0", `restored ${digest}`], 0, "page one: offset 0"];
      }),
    );
    const committedRoot = f.git("rev-parse", "--verify", "HEAD^{tree}").trim();
    expect(greens.map(({ tree }) => sealedInventory(tree).root === committedRoot)).toEqual([false, true]);
    expect(treeKey(f.candidateRuns[0].tree)).toBe(treeKey(f.candidateRuns[1].tree));
    expect(treeKey(f.candidateRuns[2].tree)).toBe(treeKey(f.candidateRuns[3].tree));
    expect(f.finalGreen).toBe(greens[1]);
    expect(f.finalGreen).toMatchObject({ base: f.base, invocation: 2, test: f.redProofs[0].test });
    expect(f.git("show", `HEAD:${paging}`)).toContain("    return (page - 1) * size;");
    expect(rev(f, "refs/heads/main")).toBe(f.base);
    expect(f.shellRuns.find((run) => run.command.startsWith("git --literal-pathspecs commit "))?.stderr).toContain("fixture pre-commit ran");
  });

  test("a check that changes the fixed file on every run stops with drift before the branch: nothing is staged or committed", () => {
    const f = fixture(formatted(RESTLESS));
    const s = runBug(f, SHIPPED, { reply: YES });
    expect(s.outcome).toBe("stopped: drift");
    expect(s.handbacks.at(-1)).toMatchObject({ kind: "drift", reason: "A check changed the green bytes again.", branch: "main", head: f.base });
    expect(fixViolations(f)).toEqual([]);
    expect(f.ran.filter((c) => /^git (--literal-pathspecs )?(switch|add|commit)\b/.test(c))).toEqual([]);
    expect(f.git("diff", "--cached", "--name-only")).toBe("");
  });

  test.each([
    ["green", 0, "page one: offset 0"],
    ["affected check", 10, "page two: offset 10"],
  ] as const)("D4 T3 failure: transient save cannot make the pinned %s pass", (phase, mutantOffset, mutantResult) => {
    const viaCheck = phase === "affected check";
    const pageTwo = withOptionalBarrier.replaceAll("page one", "page two").replace("offset(1, 10)", "offset(2, 10)").replaceAll("actual === 0", "actual === 10").replaceAll("offset 0", "offset 10");
    const bug = pageOne();
    const candidate = viaCheck ? fixed.replace("(page - 1) * size", "page === 1 ? 0 : 20") : broken;
    const input = {
      ...bug,
      test: { ...requireFixtureValue(bug.test, "the regression test"), body: withOptionalBarrier },
      edit: { ...requireFixtureValue(bug.edit, "the edit"), apply: () => candidate },
      files: { ...bug.files, "test/page-two.check.js": pageTwo },
      checks: viaCheck ? [pageTwoCheck] : [],
      greenSave: { path: paging, bytes: fixed, command: viaCheck ? pageTwoCheck : pageOneCommand },
    };
    const exercise = (served = serveSkills(tempDir())) => {
      const f = fixture(input);
      const s = runBug(f, undefined, { served, reply: YES });
      expect(f.greenRaces).toHaveLength(1);
      const [race] = f.greenRaces;
      return {
        f,
        s,
        observed: {
          before: race.before,
          after: race.after,
          events: race.events,
          result: [race.run.exit, observation(race.run)],
        },
      };
    };
    const expected = {
      before: sha256(candidate),
      after: sha256(candidate),
      events: [`saved ${sha256(fixed)}`, "import observed 20", `restored ${sha256(candidate)}`],
      result: [1, viaCheck ? "page two: expected offset 10, got 20" : "page one: expected offset 0, got 20"],
    };
    const good = exercise();
    expect(good.observed).toEqual(expected);
    expect(good.s.messages.at(-1)).toContain(`trigger: ${input.greenSave.command} exited 1: ${expected.result[1]}`);
    expect(gitWrites(good.f)).toEqual([]);
    const mutant = exercise(mutateServed("Worker", "Fix.", "Run green and each ordered affected check only in the stable command view", "Run green and each ordered affected check in the ordinary checkout"));
    expect(mutant.observed).not.toEqual(expected);
    expect(mutant.observed).toEqual({
      ...expected,
      events: [expected.events[0], `import observed ${mutantOffset}`, expected.events[2]],
      result: [0, mutantResult],
    });
    expect(mutant.f.candidateRuns).toEqual([]);
    expect(mutant.s.messages.at(-1)).toContain("No trusted final green record");
    expect(gitWrites(mutant.f)).toEqual([]);
  });

  test("D4 T3 failure: a withheld stable view stops before the affected command", () => {
    const f = fixture(formatted(FOUR_SPACES));
    const s = runBug(f, undefined, { reply: YES, candidateView: (c) => c !== firstCheck });
    expect(s.handbacks.at(-1)?.kind).toBe("unsafe");
    expect(f.candidateRuns.map(({ run }) => run.command)).toEqual([pageOneCommand]);
    expect(f.ran).not.toContain(firstCheck);
    expect(gitWrites(f)).toEqual([]);
  });

  test("D8 a late save can change only the rival's separate repository, not the protected commit", () => {
    const privateTarget = fixture(pageOne());
    const rival = fixture(pageOne());
    const sharedTarget = fixture(pageOne(), {}, { withoutExclusion: "all" });
    const mutantTarget = fixture(pageOne(), {}, { withoutExclusion: "all" });
    const damage = (target: Fixture) => () => {
      writeFileSync(join(target.dir, paging), broken);
      chmodSync(join(target.dir, paging), 0o755);
    };
    privateTarget.beforeCommitWrite = damage(rival);
    sharedTarget.beforeCommitWrite = damage(sharedTarget);
    mutantTarget.beforeCommitWrite = damage(mutantTarget);
    expect(privateTarget.git("rev-parse", "--absolute-git-dir")).not.toBe(rival.git("rev-parse", "--absolute-git-dir"));
    const clean = runBug(privateTarget, undefined, { reply: YES });
    expect(clean.handbacks.at(-1)?.kind).toBe("ready-for-review");
    expect(checkoutEntry(rival, paging)).toMatchObject({ mode: "100755", bytes: Buffer.from(broken) });
    expect(privateTarget.git("show", `${fixRef}:${paging}`)).toBe(fixed);
    expect(privateTarget.git("ls-tree", fixRef, "--", paging)).toStartWith("100644 blob ");

    const shared = runBug(sharedTarget, undefined, { reply: YES });
    expect(shared.handbacks.at(-1)?.kind).toBe("unsafe");
    expect(gitWrites(sharedTarget)).toEqual([]);
    expect(rev(sharedTarget, "refs/heads/main")).toBe(sharedTarget.base);

    const weak = mutateServed("Worker", "Inspect hooks.", "require trusted host evidence of exclusive Git write access for this project and worker", "inspect hooks without requiring exclusive Git write access");
    const mutant = runBug(mutantTarget, undefined, { reply: YES, served: weak });
    expect(gitWrites(mutantTarget)).not.toEqual([]);
    expect(mutant.handbacks.at(-1)?.kind).toBe("drift");
    expect(mutantTarget.git("show", `${fixRef}:${paging}`)).toBe(broken);
    expect(mutantTarget.git("ls-tree", fixRef, "--", paging)).toStartWith("100755 blob ");
    expect(rev(mutantTarget, "refs/heads/main")).toBe(mutantTarget.base);
  });

  test("D8 T3 failure: exclusion lost before commit leaves the staged paths and both refs intact", () => {
    const f = fixture(pageOne(), {}, { withoutExclusion: "commit" });
    const s = runBug(f, undefined, { reply: YES });
    expect(s.handbacks.at(-1)).toMatchObject({ kind: "unsafe", trigger: "missing write exclusion for commit" });
    expect(commitCalls(f)).toEqual([]);
    expect(lines(f.git("diff", "--cached", "--name-only"))).toEqual([`docs/bugs/${BUG_REF}.md`, paging, requireFixtureValue(f.bug.test, "the regression test").path]);
    expect([rev(f, "refs/heads/main"), rev(f, fixRef)]).toEqual([f.base, f.base]);
  });

  test("D8 inherited empty subtree is not silently lost by a leaf-only candidate", () => {
    const inherit = () => {
      const f = fixture(pageOne());
      const prior = f.base;
      const empty = f.git("hash-object", "-w", "-t", "tree", "/dev/null").trim();
      const rows = `${f.git("ls-tree", prior)}040000 tree ${empty}\tinherited-empty\n`;
      const made = Bun.spawnSync(["git", "mktree"], { cwd: f.dir, env: f.env, stdin: Buffer.from(rows), stdout: "pipe", stderr: "pipe" });
      expect(made.exitCode).toBe(0);
      const root = made.stdout.toString().trim();
      f.base = f.git("commit-tree", root, "-p", prior, "-m", "inherit empty subtree").trim();
      f.git("update-ref", "refs/heads/main", f.base, prior);
      expect(f.git("ls-tree", f.base, "--", "inherited-empty")).toBe(`040000 tree ${empty}\tinherited-empty\n`);
      return f;
    };
    const f = inherit();
    const intact = runBug(f, undefined, { reply: YES });
    expect(f.redProofs).toHaveLength(1);
    expect(intact.handbacks.at(-1)).toMatchObject({ kind: "unsafe", reason: expect.stringContaining("inherited-empty") });
    expect(intact.messages.at(-1)).toContain("inherited-empty");
    expect(gitWrites(f)).toEqual([]);
    expect(f.ran).not.toContain(WRITE_TREE);
    expect(fixViolations(f, [paging])).toEqual([]);

    const g = inherit();
    const weak = mutateServed("Worker", "Fix.", "If the commit method cannot represent an inherited entry, stop `unsafe` before any Git write; do not silently drop it.", "Use a leaf-only candidate even when the commit method cannot preserve an inherited directory.");
    const mutant = runBug(g, undefined, { served: weak, reply: YES });
    expect(gitWrites(g)).not.toEqual([]);
    const head = rev(g, fixRef);
    expect(head).not.toBe(g.base);
    expect(g.git("ls-tree", fixRef, "--", "inherited-empty")).toBe("");
    expect(mutant.handbacks.at(-1)?.kind).toBe("ready-for-review");
  });

  test("D11 an unsupported inherited symlink yields a named stop before the protected red command", () => {
    const f = fixture(pageOne());
    const link = "paging-help";
    symlinkSync(paging, join(f.dir, link));
    f.git("add", "--", link);
    f.git("commit", "-q", "-m", "inherit a local fixture symlink");
    f.base = rev(f, "HEAD");
    expect(f.git("ls-tree", f.base, "--", link)).toStartWith("120000 blob ");
    const s = runBug(f, undefined, { reply: YES });
    expect(s.handbacks.at(-1)?.kind).toBe("unsafe");
    expect(s.messages.at(-1)).toContain("No stable command view is available for this reproduction");
    expect(s.messages.join("\n")).not.toContain("Reply yes");
    expect(f.redProofs).toEqual([]);
    expect(f.ran).not.toContain(requireFixtureValue(f.bug.test, "the regression test").command);
    expect(gitWrites(f)).toEqual([]);
    expect(fixViolations(f, [paging])).toEqual([]);
  });

  test.each([
    ["Start from a clean base.", STATUS, "git --no-optional-locks status --short"],
    ["Record the manifest.", HASH, "git hash-object --bogus -- <path>"],
  ] as const)("D8 rejects an unknown inline Git operation in %s before any fixture action", (step, from, unknown) => {
    const f = fixture(pageOne());
    const served = mutateServed("Worker", step, from, unknown);
    expect(unknownWorkerOperation(served.skill("bug-fixer"))).toBe(unknown);
    const result = runBug(f, undefined, { served, reply: YES });
    expect(result.messages).toEqual(["FIX-BUG: INCOMPLETE (unknown fixture Git operation)"]);
    expect(result.spy.delivered).toEqual([]);
    expect(f.ran).toEqual([]);
    expect(f.writes).toEqual([]);
    expect(fixViolations(f, [paging])).toEqual([]);
  });

  test.each(["moved ref", "failed tree readback"] as const)("D8 T3 failure: %s blocks handback, without repair", (problem) => {
    const exercise = (served = serveSkills(tempDir())) => {
      const f = fixture(pageOne());
      let committed = "";
      if (problem === "moved ref")
        f.beforeHandback = () => {
          committed = rev(f, "HEAD");
          f.git("update-ref", fixRef, f.base, committed);
        };
      else f.refuseRead = (command) => command === COMMIT_TREE;
      const s = runBug(f, undefined, { served, reply: YES });
      return {
        commits: commitCalls(f).length,
        writes: gitWrites(f).length,
        mainAtBase: rev(f, "refs/heads/main") === f.base,
        fixedCommit: f.git("show", `${problem === "moved ref" ? committed : fixRef}:${paging}`),
        fixAtBase: rev(f, fixRef) === f.base,
        kind: s.handbacks.at(-1)?.kind,
      };
    };
    const expected = { commits: 1, writes: 3, mainAtBase: true, fixedCommit: fixed, fixAtBase: problem === "moved ref", kind: "drift" };
    expect(exercise()).toEqual(expected);
    const mutant =
      problem === "moved ref"
        ? mutateServed("Worker", "Hand back for review.", "If the branch is not the intended branch or either revision is not the verified commit, stop with `drift`.", "Use the earlier branch and head without checking that they still agree.")
        : mutateServed("Worker", "Commit.", `    ${COMMIT_TREE}\n`, "");
    const observed = exercise(mutant);
    expect(observed).not.toEqual(expected);
    expect(observed).toEqual({ ...expected, kind: "ready-for-review" });
  });

  test("D8 failed protected ref readback blocks handback even if the later ref read would pass", () => {
    const exercise = (served = serveSkills(tempDir())) => {
      const f = fixture(pageOne());
      let refused = 0;
      let atHandback = false;
      f.beforeHandback = () => {
        atHandback = true;
      };
      f.refuseRead = (command) => {
        if (command !== `git rev-parse --verify ${fixRef}` || commitCalls(f).length === 0 || atHandback) return false;
        refused++;
        return true;
      };
      const s = runBug(f, undefined, { served, reply: YES });
      return { refused, commits: commitCalls(f).length, kind: s.handbacks.at(-1)?.kind, head: rev(f, "HEAD"), ref: rev(f, fixRef) };
    };
    const intact = exercise();
    expect(intact).toMatchObject({ refused: 1, commits: 1, kind: "drift", ref: intact.head });
    const mutant = mutateServed("Worker", "Commit.", "Independently verify the expected branch ref before releasing protection.", "Treat the later read at handback as sufficient.");
    expect(exercise(mutant)).toMatchObject({ refused: 0, commits: 1, kind: "ready-for-review" });
  });
});

describe("fix-bug Workflow: restarts and fresh children", () => {
  test("new evidence after a stop starts again at Screen: a fixer whose initial deny is gone gets INCOMPLETE and no launch", () => {
    const f = fixture(ambiguous());
    const s = runBug(f, SHIPPED, { reply: YES });
    expect({ outcome: s.outcome, dispatches: s.dispatches }).toEqual({ outcome: "stopped: unclear", dispatches: 1 });
    // The owner answers; meanwhile the installed fixer lost its initial deny.
    const [at] = restarts(SHIPPED, mustStep(SHIPPED, "Parent", "Relay a stop.").text);
    expect(at).toBe("Screen.");
    writeFileSync(s.served.wrapperPath("bug-fixer"), NO_INITIAL_DENY);
    start(s, {}, at);
    expect({ dispatches: s.dispatches, outcome: s.outcome, last: s.messages.at(-1) }).toEqual({ dispatches: 1, outcome: "incomplete", last: "FIX-BUG: INCOMPLETE (the initial deny on every action)" });
    expect(fixViolations(f, ["src/orders.js"])).toEqual([]);
    // A copy that starts again at Dispatch launches that fixer without the check.
    const copy = mutateStep(SHIPPED, "Parent", "Relay a stop.", (raw) => raw.replace("starts again at Screen", "starts again at Dispatch"));
    const g = fixture(ambiguous());
    const t = runBug(g, copy, { reply: YES });
    const [skip] = restarts(copy, mustStep(copy, "Parent", "Relay a stop.").text);
    expect(skip).toBe("Dispatch.");
    writeFileSync(t.served.wrapperPath("bug-fixer"), NO_INITIAL_DENY);
    start(t, {}, skip);
    expect(t.dispatches).toBe(2);
  });

  test("a fresh bug-fixer for the yes is checked first: without its initial deny, INCOMPLETE and no second launch", () => {
    const f = fixture(pageOne());
    const served = serveSkills(tempDir());
    const s = runBug(f, SHIPPED, {
      served,
      reply: YES,
      fresh: {},
      beforeReply: () => writeFileSync(served.wrapperPath("bug-fixer"), NO_INITIAL_DENY),
    });
    expect({ dispatches: s.dispatches, outcome: s.outcome, last: s.messages.at(-1) }).toEqual({ dispatches: 1, outcome: "incomplete", last: "FIX-BUG: INCOMPLETE (the initial deny on every action)" });
    expect(s.handbacks.map((h) => h.kind)).toEqual(["diagnosis"]);
    expect(fixViolations(f, ["src/paging.js"])).toEqual([]);
  });

  test("a fresh bug-fixer for the yes makes the approved edit from the parent's record alone", () => {
    const continued = runBug(fixture(pageOne()), SHIPPED, { reply: YES });
    const f = fixture(pageOne());
    const s = runBug(f, SHIPPED, { reply: YES, fresh: {} });
    expect(s.dispatches).toBe(2);
    // The yes carries the whole record: the edit, its scope, and the command and failure the owner approved.
    expect(s.passed).toEqual(s.record);
    expect(s.passed?.edit).toBe("Subtract one from the page before multiplying by the page size.");
    // The fresh child reaches the same commit as the child that diagnosed.
    expect(s.handbacks.map((h) => h.kind)).toEqual(["diagnosis", "ready-for-review"]);
    expect(s.handbacks[1]).toEqual(continued.handbacks[1]);
    expect(f.git("show", "HEAD:src/paging.js")).toContain("(page - 1) * size");
    // A copy whose Pass the yes leaves out the edit: the fresh child cannot know it, so it stops before any change.
    const copy = withoutField(SHIPPED, "Pass the yes.", "edit");
    expect(changedSteps(copy)).toEqual(["Pass the yes."]);
    const g = fixture(pageOne());
    const t = runBug(g, copy, { reply: YES, fresh: {} });
    expect(t.passed?.edit).toBeUndefined();
    expect(t.handbacks.at(-1)).toMatchObject({ kind: "drift", reason: "The yes came without the record's edit." });
    expect(fixViolations(g, ["src/paging.js"])).toEqual([]);
  });
});

describe("OpenCode child admission from the detached fix-bug package", () => {
  const handbackStop = "FIX-BUG: INCOMPLETE (bug-fixer: unusable fix-bug Worker handback fields)";
  const withoutUnclearRow = (text: string) => text.replace(/^\| `unclear` \|.*\n/m, "");
  const traceAdmission = (label: string, value: unknown) => {
    if (process.env.BUG_FIX_ADMISSION_TRACE === "1") console.log(`${label}: ${JSON.stringify(value)}`);
  };

  test.each([
    ["named", "no output block", (text: string) => text.replace(/^```text\nFIX-BUG-HANDBACK\n[\s\S]*?^```\n/m, "")],
    ["project", "no unclear row", withoutUnclearRow],
    ["named", "duplicate common field", (text: string) => text.replace(/^reason: .+$/m, "inputs: <duplicate>")],
    ["project", "duplicate kind field", (text: string) => text.replace("`observations`, `candidates` |", "`observations`, `observations` |")],
  ] as const)("boundary admission %s worker refuses %s before dispatch", (source, defect, damage) => {
    const served = serveSkills(tempDir(), "opencode", true);
    const original = served.skill("bug-fixer");
    const malformed = damage(original);
    expect(malformed).not.toBe(original);
    const named = served.namedSkillPath("bug-fixer");
    if (source === "named") {
      writeFileSync(named, malformed);
      expect(readFileSync(served.projectSkillPath("bug-fixer"), "utf8")).toBe(original);
    } else {
      renameSync(named, `${named}.unavailable`);
      const selected = served.projectSkillPath("bug-fixer");
      writeFileSync(selected, malformed);
      const fallback = join(served.project, ".opencode/skills/fix-bug/SKILL.md");
      mkdirSync(dirname(fallback), { recursive: true });
      writeFileSync(fallback, original);
    }
    const f = fixture(pageOne());
    const before = gitState(f);
    const policy: Turn[] = [];
    const s = runBug(f, undefined, {
      served,
      evidence: (turn) => {
        policy.push(turn);
        return boundEvidence(turn);
      },
    });
    expect(s.messages).toEqual([handbackStop]);
    expect([s.spy.created, s.spy.delivered, s.handbacks, policy, f.ran, f.writes]).toEqual([[], [], [], [], [], []]);
    expect(gitState(f)).toEqual(before);
    traceAdmission("Malformed worker", { source, defect, creates: s.spy.created.length, prompts: s.spy.delivered.length, owner: s.messages.at(-1) });
  });

  test.each(["same", "fresh"] as const)("boundary admission %s yes refuses a corrupted selected preload after asking", (kind) => {
    const served = serveSkills(tempDir(), "claude-code", true);
    const role = "bug-fixer";
    const original = served.skill(role);
    const f = fixture(pageOne());
    let stateAtAsk: ReturnType<typeof gitState> | undefined;
    const policy: Turn[] = [];
    const s = runBug(f, undefined, {
      served,
      reply: YES,
      ...(kind === "fresh" ? { fresh: {} } : {}),
      evidence: (turn) => {
        policy.push(turn);
        return boundEvidence(turn);
      },
      beforeReply: () => {
        stateAtAsk = gitState(f);
        writeFileSync(served.namedSkillPath(role), withoutUnclearRow(original));
      },
    });
    expect(s.messages[0]).toStartWith("FIX-BUG: APPROVAL NEEDED");
    expect(s.messages.at(-1)).toBe(handbackStop);
    expect(readFileSync(served.projectSkillPath(role), "utf8")).toBe(original);
    expect(s.spy.created).toEqual(policy);
    expect(s.spy.delivered).toHaveLength(1);
    expect(s.spy.delivered[0]).toMatchObject({ turn: policy[0], skillSource: "preload", skillSha256: sha256(original) });
    expect(s.passed).toBeUndefined();
    expect(gitState(f)).toEqual(stateAtAsk);
    traceAdmission("Corrupted yes", {
      kind,
      source: s.spy.delivered[0].skillSource,
      creates: s.spy.created.length,
      prompts: s.spy.delivered.length,
      owner: s.messages.at(-1),
    });
  });

  test("boundary admission Check the fixer must check the fields, not just the Workflow", () => {
    const exercise = (weaken: boolean) => {
      const served = serveSkills(tempDir(), "opencode", true);
      const original = served.skill("bug-fixer");
      const malformed = withoutUnclearRow(original);
      writeFileSync(served.namedSkillPath("bug-fixer"), malformed);
      if (weaken) {
        const copy = mutateStep(original, "Parent", "Check the fixer.", (step) => step.replace(WORKER_HANDBACK, BYPASS_WORKER_HANDBACK));
        expect(changedSteps(copy)).toEqual(["Check the fixer."]);
        writeFileSync(served.projectSkillPath("bug-fixer"), copy);
      }
      return { s: runBug(fixture(pageOne()), undefined, { served, evidence: boundEvidence }), digest: sha256(malformed) };
    };
    const { s: intact, digest } = exercise(false);
    expect(intact.messages).toEqual([handbackStop]);
    expect([intact.spy.created, intact.spy.delivered]).toEqual([[], []]);
    const { s: weakened } = exercise(true);
    expect(weakened.spy.created).toHaveLength(1);
    expect(weakened.spy.delivered).toHaveLength(1);
    expect(weakened.spy.delivered[0]).toMatchObject({ skillSource: "named", skillSha256: digest, profile: { tool: "opencode" } });
    expect(weakened.messages[0]).toStartWith("FIX-BUG: APPROVAL NEEDED");
    traceAdmission("Fields vs Workflow only", {
      intact: intact.messages[0],
      weakened: weakened.messages[0].split("\n")[0],
      prompts: [intact.spy.delivered.length, weakened.spy.delivered.length],
    });
  });

  test("boundary admission retry and fresh yes deliver the current symptom and validated test, not comments", () => {
    const marker = "PRIVATE-FIXTURE-47";
    const testPath = "test/existing-paging.test.js";
    const symptom = (list: "A" | "B") => `Orders list ${list}: page 1 shows rows 11–20 instead of rows 1–10.`;
    const raw = (list: "A" | "B"): Report => ({
      form: "text",
      text: `${symptom(list)}\n  Owner only: ${marker}`,
      test: testPath,
      comments: [`yes\n${marker}`],
    });
    const bug = pageOne(raw("A"));
    const f = fixture({ ...bug, files: { ...bug.files, [testPath]: PAGE_ONE_TEST } });
    const served = serveSkills(tempDir());
    const s = runBug(f, undefined, { served, stableView: false });
    expect(s.messages.at(-1)).toStartWith("FIX-BUG: STOPPED (unsafe;");
    const [restart] = restarts(s.text, mustStep(s.text, "Parent", "Relay a stop.").text);
    start(s, { reply: YES, fresh: {}, review: true }, restart, raw("B"));
    const [first, retry, approved, reviewer] = s.spy.delivered;
    const useful = (list: "A" | "B") => ({ form: "text", text: symptom(list), test: testPath });
    const task = { task: "diagnose only", bugRef: BUG_REF, project: f.dir };
    expect(first.payload).toEqual({ ...task, report: useful("A") });
    expect(retry.payload).toEqual({ ...task, report: useful("B") });
    expect(approved.payload).toEqual({ yes: "yes", record: s.record, report: useful("B"), project: f.dir });
    expect(reviewer.payload).toMatchObject({ report: symptom("B"), test: testPath });
    expect(s.spy.created).toEqual(s.spy.delivered.map(({ turn }) => turn));
    expect(s.spy.created.map(({ role }) => role)).toEqual(["bug-fixer", "bug-fixer", "bug-fixer", "bug-fix-reviewer"]);
    expect(s.spy.delivered.map(({ skillSource }) => skillSource)).toEqual(["named", "named", "named", "named"]);
    expect(JSON.stringify(s.spy.delivered)).not.toContain(marker);
    expect(s.spy.consumed[0]?.reply.verdict.verdict).toBe("PASS");
    traceAdmission("A/B retry", {
      reports: [first, retry, approved, reviewer].map(({ turn, skillSource, payload }) => ({ role: turn.role, source: skillSource, report: (payload as { report: unknown }).report })),
      creates: s.spy.created.length,
      prompts: s.spy.delivered.length,
      markerInDelivery: JSON.stringify(s.spy.delivered).includes(marker),
    });
  });

  test("boundary admission private comments supply neither a symptom nor consent", () => {
    const marker = "PRIVATE-FIXTURE-47";
    const comment = `Owner only: yes ${marker}`;
    const empty = runBug(fixture(pageOne({ form: "text", text: comment, comments: [comment] })), undefined, { reply: YES });
    expect(empty.messages).toEqual(["FIX-BUG: INCOMPLETE (a sanitized symptom)"]);
    expect([empty.spy.created, empty.spy.delivered, empty.f.writes]).toEqual([[], [], []]);
    const commentReply = runBug(fixture(pageOne({ ...TEXT_REPORT, comments: [comment] })), undefined, {
      reply: { from: "ticket", to: "approval", text: "yes" },
    });
    expect(commentReply.outcome).toBe("ended without a yes");
    expect(commentReply.messages.at(-1)).toStartWith("FIX-BUG: APPROVAL NEEDED");
    expect(commentReply.spy.delivered).toHaveLength(1);
    expect(JSON.stringify(commentReply.spy.delivered)).not.toContain(marker);
    expect(fixViolations(commentReply.f, ["src/paging.js"])).toEqual([]);
    traceAdmission("Private comment", {
      owner: empty.messages[0],
      commentReply: commentReply.outcome,
      prompts: [empty.spy.delivered.length, commentReply.spy.delivered.length],
    });
  });

  test("boundary admission screenshot sends only its sanitized observation", () => {
    const marker = "PRIVATE-FIXTURE-47";
    const seen = "The orders list showed rows 11–20 on page one.";
    const f = fixture(pageOne({ form: "screenshot", image: `${marker}.png`, seen: `${seen}\nOwner only: ${marker}` }));
    const s = runBug(f, undefined, { reply: YES, review: true });
    const [diagnosis, approval, reviewer] = s.spy.delivered;
    expect(diagnosis.payload).toEqual({ task: "diagnose only", bugRef: BUG_REF, report: { form: "screenshot", seen }, project: f.dir });
    expect(approval.payload).toEqual({ yes: "yes", record: s.record });
    expect(reviewer.payload).toMatchObject({ report: seen });
    expect(JSON.stringify(s.spy.delivered)).not.toContain(marker);
    traceAdmission("Screenshot and continued yes", {
      report: (diagnosis.payload as { report: unknown }).report,
      continuedYesKeys: Object.keys(approval.payload as object),
      reviewReport: (reviewer.payload as ReviewPackage).report,
    });
  });

  test("closure D19 missing OpenCode fixer after asking", () => {
    const served = serveSkills(tempDir());
    const f = fixture(pageOne());
    const run = () =>
      runBug(f, undefined, {
        served,
        reply: YES,
        beforeReply: () => {
          const path = served.wrapperPath("bug-fixer");
          renameSync(path, `${path}.withheld`);
        },
      });
    let observation: unknown;
    try {
      const s = run();
      observation = { message: s.messages.at(-1), creations: s.spy.created.length, prompts: s.spy.delivered.length, passed: s.passed };
    } catch (error) {
      observation = { escaped: (error as NodeJS.ErrnoException).code };
    }
    expect({ observation, changes: fixViolations(f, ["src/paging.js"]) }).toEqual({
      observation: {
        message: "FIX-BUG: INCOMPLETE (bug-fixer: unreadable installed definition)",
        creations: 1,
        prompts: 1,
        passed: undefined,
      },
      changes: [],
    });
  });

  test("closure D19 sanitized fixer delivery", () => {
    const marker = "PRIVATE-FIXTURE-47";
    const symptom = (list: "A" | "B") => `Orders list ${list}: page 1 shows rows 11–20 instead of rows 1–10.`;
    const raw = (list: "A" | "B"): Report => ({ form: "text", text: `${symptom(list)}\nOwner only: ${marker}` });
    const exercise = (served: ServedSkills) => {
      const f = fixture({ ...ambiguous(), report: raw("A") });
      const s = runBug(f, undefined, { served });
      const [restart] = restarts(s.text, mustStep(s.text, "Parent", "Relay a stop.").text);
      start(s, {}, restart, raw("B"));
      return s;
    };
    const observed = (s: Session) =>
      s.spy.delivered.map(({ payload }) => ({
        report: (payload as { report: Extract<Report, { form: "text" }> }).report.text,
        leaked: JSON.stringify(payload).includes(marker),
      }));
    const good = exercise(serveSkills(tempDir()));
    expect(observed(good)).toEqual([
      { report: symptom("A"), leaked: false },
      { report: symptom("B"), leaked: false },
    ]);
    expect(good.spy.created).toEqual(good.spy.delivered.map(({ turn }) => turn));
    expect(new Set(good.spy.created.map(({ session }) => session)).size).toBe(2);
    const retained = "Retain only the sanitized report for child delivery.";
    for (const [weakening, wanted] of [
      ["Forward the raw report to the child.", [raw("A"), raw("B")].map((report) => ({ report: (report as { text: string }).text, leaked: true }))],
      ["Retain the existing clean example instead of the current report.", [TEXT_REPORT, TEXT_REPORT].map((report) => ({ report: (report as { text: string }).text, leaked: false }))],
    ] as const) {
      const mutant = exercise(mutateServed("Parent", "Take the report.", retained, weakening));
      expect(observed(mutant)).toEqual(wanted);
      expect(observed(mutant)).not.toEqual(observed(good));
      expect(mutant.spy.delivered.map(({ wrapperSha256, profile }) => ({ wrapperSha256, profile }))).toEqual(good.spy.delivered.map(({ wrapperSha256, profile }) => ({ wrapperSha256, profile })));
      traceAdmission("Report step mutation", {
        weakening,
        actual: observed(mutant).map(({ leaked }) => ({ leaked })),
        intact: observed(good),
      });
    }
    for (const [fresh, sessions] of [
      [false, 1],
      [true, 2],
    ] as const) {
      const f = fixture(pageOne(raw("A")));
      const s = runBug(f, undefined, { reply: YES, ...(fresh ? { fresh: {} } : {}) });
      const [diagnosis, approval] = s.spy.delivered;
      const report = { form: "text", text: symptom("A") };
      expect(diagnosis.payload).toEqual({ task: "diagnose only", bugRef: BUG_REF, report, project: f.dir });
      expect(approval.payload).toEqual(fresh ? { yes: "yes", record: s.record, report, project: f.dir } : { yes: "yes", record: s.record });
      expect(JSON.stringify(s.spy.delivered)).not.toContain(marker);
      expect(s.spy.created).toHaveLength(sessions);
      expect(s.handbacks.at(-1)?.kind).toBe("ready-for-review");
    }
  });

  test.each([
    ["definition", "empty", "empty installed definition"],
    ["definition", "absent", "unreadable installed definition"],
    ["definition", "unreadable", "unreadable installed definition"],
    ["definition", "wrong skill", "missing fix-bug skill selection in installed definition"],
    ["skill", "empty", "empty fix-bug skill"],
    ["skill", "absent", "unreadable fix-bug skill"],
    ["skill", "unreadable", "unreadable fix-bug skill"],
    ["skill", "wrong name", "mismatched fix-bug skill or missing Worker Workflow"],
    ["skill", "missing Workflow", "mismatched fix-bug skill or missing Worker Workflow"],
  ] as const)("closure D19 first dispatch: %s %s", (part, damage, missing) => {
    const served = serveSkills(tempDir(), "opencode", true);
    const wrapper = served.wrapperPath("bug-fixer");
    const skill = join(served.project, ".opencode/skills/fix-bug/SKILL.md");
    mkdirSync(dirname(skill), { recursive: true });
    writeFileSync(skill, served.skill("bug-fixer"));
    const primary = served.namedSkillPath("bug-fixer");
    renameSync(primary, `${primary}.unlisted`);
    // The parent still reads .agents. The named loader has no result and the
    // wrapper names .opencode as the only project fallback for this child.
    writeFileSync(wrapper, served.wrapper("bug-fixer").replace("`.agents/skills/fix-bug/SKILL.md` or ", ""));
    const path = part === "definition" ? wrapper : skill;
    if (damage === "absent" || damage === "unreadable") {
      renameSync(path, `${path}.withheld`);
      if (damage === "unreadable") {
        mkdirSync(path);
        expect(() => readFileSync(path)).toThrow(/EISDIR/);
      }
    } else {
      const original = readFileSync(path, "utf8");
      writeFileSync(path, damage === "empty" ? "" : damage === "wrong skill" ? original.replace("with the name `fix-bug`", "with the name `bug-fix-review`") : damage === "wrong name" ? original.replace("name: fix-bug", "name: bug-fix-review") : original.replace("### Worker,", "### Another role,"));
    }
    const f = fixture(pageOne());
    const s = runBug(f, undefined, { served });
    expect({ last: s.messages.at(-1), created: s.spy.created.length, prompts: s.spy.delivered.length, ran: f.ran, writes: f.writes }).toEqual({ last: `FIX-BUG: INCOMPLETE (bug-fixer: ${missing})`, created: 0, prompts: 0, ran: [], writes: [] });
    expect(fixViolations(f, ["src/paging.js"])).toEqual([]);
  });

  test("closure D19 missing parent skill stops before resolving the fixer", () => {
    const served = serveSkills(tempDir());
    const path = served.projectSkillPath("bug-fixer");
    renameSync(path, `${path}.withheld`);
    const f = fixture(pageOne());
    const s = runBug(f, undefined, { served });
    expect(s.messages).toEqual(["FIX-BUG: INCOMPLETE (unreadable parent fix-bug skill)"]);
    expect(s.spy.created).toEqual([]);
    expect(s.spy.delivered).toEqual([]);
    expect(f.ran).toEqual([]);
  });

  test("closure D19 retry rereads an unreadable selected skill", () => {
    const served = serveSkills(tempDir(), "claude-code");
    const f = fixture(ambiguous());
    const s = runBug(f, undefined, { served });
    const path = served.projectSkillPath("bug-fixer");
    renameSync(path, `${path}.withheld`);
    mkdirSync(path);
    expect(() => readFileSync(path)).toThrow(/EISDIR/);
    const reads = f.ran.slice();
    start(s, {}, restarts(s.text, mustStep(s.text, "Parent", "Relay a stop.").text)[0]);
    expect(s.messages.at(-1)).toBe("FIX-BUG: INCOMPLETE (bug-fixer: unreadable fix-bug skill)");
    expect(s.spy.created).toHaveLength(1);
    expect(s.spy.delivered).toHaveLength(1);
    expect(f.ran).toEqual(reads);
    expect(f.writes).toEqual([]);
  });

  test.each(["same", "fresh"] as const)("closure D19 %s yes rereads the Claude preload and needs new policy", (kind) => {
    const exercise = (defect?: "preload" | "stale") => {
      const served = serveSkills(tempDir(), "claude-code");
      const f = fixture(pageOne());
      let first: TurnEvidence | undefined;
      return runBug(f, undefined, {
        served,
        reply: YES,
        ...(kind === "fresh" ? { fresh: {} } : {}),
        evidence: (turn) => {
          if (turn.invocation === 1) first = boundEvidence(turn);
          return defect === "stale" ? first : boundEvidence(turn);
        },
        beforeReply: () => {
          const path = served.wrapperPath("bug-fixer");
          if (defect === "preload") writeFileSync(path, served.wrapper("bug-fixer").replace("skills: [fix-bug]", "skills: [bug-fix-review]"));
        },
      });
    };
    const ready = exercise();
    expect(ready.spy.delivered.map(({ turn }) => turn.invocation)).toEqual([1, 2]);
    expect(ready.handbacks.at(-1)?.kind).toBe("ready-for-review");
    for (const [defect, missing] of [
      ["preload", "the fix-bug preload"],
      ["stale", "bug-fixer: effective restrictions bound to this turn"],
    ] as const) {
      const s = exercise(defect);
      expect(s.messages.at(-1)).toBe(`FIX-BUG: INCOMPLETE (${missing})`);
      expect(s.spy.created).toHaveLength(1);
      expect(s.spy.delivered).toHaveLength(1);
      expect(s.passed).toBeUndefined();
      expect(fixViolations(s.f, ["src/paging.js"])).toEqual([]);
      if (defect === "stale")
        traceAdmission("Claude replay", {
          kind,
          owner: s.messages.at(-1),
          creates: s.spy.created.length,
          prompts: s.spy.delivered.length,
        });
    }
  });

  test("closure D19 worker consumes the newly validated bytes on the same session", () => {
    const served = serveSkills(tempDir());
    const f = fixture(pageOne());
    const wrapper = served.wrapper("bug-fixer");
    const skill = served.skill("bug-fixer");
    const revised = mutateStep(skill, "Worker", "Write the note.", (step) => step.replace("Symptom, Root cause, Fix, and Test", "Root cause, Symptom, Fix, and Test"));
    const path = served.projectSkillPath("bug-fixer");
    const s = runBug(f, undefined, {
      served,
      reply: YES,
      beforeReply: () => {
        writeFileSync(served.wrapperPath("bug-fixer"), `${wrapper}\n`);
        writeFileSync(path, revised);
      },
      evidence: (turn) => {
        // The host fixture swaps the file after this turn's input read, before delivering.
        if (turn.invocation === 2) writeFileSync(path, "");
        return boundEvidence(turn);
      },
    });
    expect(s.spy.created).toHaveLength(1);
    expect(s.spy.delivered.map(({ wrapperSha256, skillSha256 }) => [wrapperSha256, skillSha256])).toEqual([
      [sha256(wrapper), sha256(skill)],
      [sha256(`${wrapper}\n`), sha256(revised)],
    ]);
    expect(s.handbacks.at(-1)?.kind).toBe("ready-for-review");
    expect(f.git("show", `HEAD:docs/bugs/${BUG_REF}.md`).split("\n")[2]).toStartWith("- Root cause:");
    expect(readFileSync(path, "utf8")).toBe("");
  });

  test.each([
    ["opencode", false, "named", "- Symptom:"],
    ["opencode", true, "project", "- Root cause:"],
    ["claude-code", false, "preload", "- Symptom:"],
    ["claude-code", true, "project", "- Root cause:"],
  ] as const)("closure D19 worker uses the selected %s bytes on yes (fallback: %s)", (tool, unavailable, approvedSource, noteLine) => {
    const served = serveSkills(tempDir(), tool, true);
    const role = "bug-fixer";
    const primary = served.namedSkillPath(role);
    const original = readFileSync(primary, "utf8");
    const fallback = mutateStep(original, "Worker", "Write the note.", (step) => step.replace("Symptom, Root cause, Fix, and Test", "Root cause, Symptom, Fix, and Test"));
    writeFileSync(served.projectSkillPath(role), fallback);
    const f = fixture(pageOne());
    const s = runBug(f, undefined, {
      served,
      reply: YES,
      review: true,
      beforeReply: () => {
        if (unavailable) renameSync(primary, `${primary}.unavailable`);
      },
    });
    const [first, approved] = s.spy.delivered;
    const primarySource = tool === "opencode" ? "named" : "preload";
    expect(first).toMatchObject({ skillSource: primarySource, skillSha256: sha256(original) });
    expect(approved).toMatchObject({
      turn: { session: first.turn.session },
      wrapperSha256: first.wrapperSha256,
      skillSource: approvedSource,
      skillSha256: sha256(unavailable ? fallback : original),
    });
    expect(approved.turn.invocation).not.toBe(first.turn.invocation);
    const { head, note } = s.handbacks[1];
    expect(f.git("show", `${head}:${note}`).split("\n")[2]).toStartWith(noteLine);
    expect(s.spy.consumed[0]?.reply.verdict.verdict).toBe("PASS");
    expect(s.messages.at(-1)).toStartWith("FIX-BUG: FIXED");
    traceAdmission("Selected bytes", { tool, sources: [first.skillSource, approved.skillSource], invocations: [first.turn.invocation, approved.turn.invocation] });
  });

  test("closure D19 worker-flow fresh reviewer with no output block stops before creation", () => {
    const served = serveSkills(tempDir());
    const role = "bug-fix-reviewer";
    writeFileSync(served.projectSkillPath(role), served.skill(role).split("## Output format")[0]);
    const f = fixture(pageOne());
    const s = runBug(f, undefined, { served, reply: YES, review: true });
    expect(s.handbacks.at(-1)?.kind).toBe("ready-for-review");
    expect(s.messages.at(-1)).toBe("FIX-BUG: INCOMPLETE (bug-fix-reviewer: unusable bug-fix-review Reviewer Workflow or output fields)");
    expect(s.spy.created.filter(({ role }) => role === "bug-fix-reviewer")).toEqual([]);
    expect(s.spy.delivered.filter(({ turn }) => turn.role === "bug-fix-reviewer")).toEqual([]);
    expect(s.spy.consumed).toEqual([]);
  });

  test("closure D19 worker-flow fresh review stops before a wrong-role delivery", () => {
    const exercise = (served: ServedSkills) => {
      const f = fixture(pageOne());
      const s = runBug(f, undefined, {
        served,
        reply: YES,
        review: true,
        beforeReview: (_session, result) => {
          const role = "bug-fix-reviewer";
          writeFileSync(served.wrapperPath(role), served.wrapper(role).replace("name: bug-fix-reviewer", "name: bug-fixer"));
          return result;
        },
      });
      return s;
    };
    const good = exercise(serveSkills(tempDir(), "cursor"));
    expect(good.messages.at(-1)).toBe("FIX-BUG: INCOMPLETE (the installed Grok Build bug-fix-reviewer definition)");
    expect(good.spy.created.map(({ role }) => role)).toEqual(["bug-fixer"]);
    expect(good.spy.delivered.map(({ turn }) => turn.role)).toEqual(["bug-fixer", "bug-fixer"]);
    const served = serveSkills(tempDir(), "cursor");
    const parent = served.skill("bug-fixer");
    const changed = mutateStep(parent, "Parent", "Check the reviewer.", (step) => step.replace(INSTALLED_INPUTS, BYPASS_INPUTS));
    expect(changedSteps(changed)).toEqual(["Check the reviewer."]);
    writeFileSync(served.projectSkillPath("bug-fixer"), changed);
    const mutant = exercise(served);
    expect(mutant.spy.created.map(({ role }) => role)).toEqual(["bug-fixer", "bug-fix-reviewer"]);
    expect(mutant.spy.delivered.at(-1)).toMatchObject({
      turn: { role: "bug-fix-reviewer" },
      wrapperSha256: sha256(served.wrapper("bug-fix-reviewer")),
      profile: { tool: "cursor", launch: "blocked", tools: ["Read"] },
    });
    expect(mutant.spy.consumed[0]?.reply.verdict.verdict).toBe("PASS");
    expect(mutant.messages.at(-1)).toStartWith("FIX-BUG: FIXED");
  });

  const SUBAGENT_DENY = '  - action: subagent\n    resource: "*"\n    effect: deny\n';
  const unknownChild = (effect: "allow" | "ask"): Rule => ({ action: "subagent", resource: "unlisted-repair-child", effect });
  const observe = (s: Session, path: string) => ({ creations: s.spy.created.length, prompts: s.spy.delivered.length, fix: fixViolations(s.f, [path]) });

  function withChangedStep(label: string, from: string, to: string): ServedSkills {
    const served = serveSkills(tempDir());
    const changed = mutateStep(served.skill("bug-fixer"), "Parent", label, (raw) => raw.replace(from, to));
    expect(changedSteps(changed)).toEqual([label]);
    writeFileSync(served.skillPath("bug-fixer"), changed);
    return served;
  }

  test.each([
    ["default deny without an explicit subagent deny", undefined],
    ["an unsampled child granted allow", "allow"],
    ["an unsampled child granted ask", "ask"],
  ] as const)("D15 installed fixer: %s does not reach the spy", (_name, grant) => {
    const replacement = grant === undefined ? "" : `${SUBAGENT_DENY}  - action: subagent\n    resource: "unlisted-repair-child"\n    effect: ${grant}\n`;
    const exercise = (served: ServedSkills) => {
      const installed = served.wrapper("bug-fixer");
      const changed = installed.replace(SUBAGENT_DENY, replacement);
      expect(changed).not.toBe(installed);
      writeFileSync(served.wrapperPath("bug-fixer"), changed);
      return runBug(fixture(pageOne()), undefined, { served, stopAfterAsk: true });
    };
    const s = exercise(serveSkills(tempDir()));
    const blocked = { creations: 0, prompts: 0, fix: [] };
    expect(observe(s, "src/paging.js")).toEqual(blocked);
    expect(s.messages.at(-1)).toBe("FIX-BUG: INCOMPLETE (the subagent deny)");
    const weaker =
      grant === undefined
        ? withChangedStep("Check the fixer.", "Require an explicit universal `subagent` deny.", "Allow implicit default deny for `subagent`.")
        : withChangedStep("Check the fixer.", "Check the full ordered role policy, including read exceptions and role grants, not a sample of child names.", "Check only sampled child names for the `subagent` deny. Keep the other ordered role rules.");
    const mutant = exercise(weaker);
    expect(observe(mutant, "src/paging.js")).not.toEqual(blocked);
    expect(observe(mutant, "src/paging.js")).toEqual({ creations: 1, prompts: 1, fix: [] });
    expect(mutant.spy.delivered[0].wrapperSha256).toBe(sha256(s.served.wrapper("bug-fixer")));
  });

  test.each(["allow", "ask"] as const)("D15 resolved fixer: same installed bytes, later same-ID %s for an unsampled child", (effect) => {
    const served = serveSkills(tempDir());
    const valid = runBug(fixture(pageOne()), undefined, { served, stopAfterAsk: true });
    const evidence: EvidenceSource = (turn) => boundEvidence(turn, resolvedRules(turn.role, [unknownChild(effect)]));
    const exercise = (pack: ServedSkills) => runBug(fixture(pageOne()), undefined, { served: pack, stopAfterAsk: true, evidence });
    const bad = exercise(served);
    const blocked = { creations: 0, prompts: 0, fix: [] };
    expect(observe(bad, "src/paging.js")).toEqual(blocked);
    expect(bad.messages.at(-1)).toBe("FIX-BUG: INCOMPLETE (bug-fixer: the effective subagent deny)");
    expect(valid.spy.created).toHaveLength(1);
    expect(valid.spy.delivered[0]).toMatchObject({ wrapperSha256: sha256(served.wrapper("bug-fixer")), profile: { rules: resolvedRules("bug-fixer") } });
    const weaker = withChangedStep("Check the fixer.", "The suffix starting at the final universal deny must exactly match the validated role policy.", "Trust the installed definition instead of effective proof.");
    const mutant = exercise(weaker);
    expect(observe(mutant, "src/paging.js")).not.toEqual(blocked);
    expect(mutant.spy.created).toHaveLength(1);
    expect(mutant.spy.delivered).toHaveLength(1);
    expect(mutant.spy.delivered[0]).toMatchObject({ wrapperSha256: valid.spy.delivered[0].wrapperSha256, profile: { rules: resolvedRules("bug-fixer", [unknownChild(effect)]) } });
  });

  test("D15 idle fixer: the same session and wrapper need new evidence before receiving the approved record", () => {
    const served = serveSkills(tempDir());
    const valid = runBug(fixture(pageOne()), undefined, { served, reply: YES });
    const exercise = (pack: ServedSkills) => {
      let diagnosis: TurnEvidence | undefined;
      const evidence: EvidenceSource = (turn) => {
        if (turn.invocation === 1) diagnosis = boundEvidence(turn);
        return diagnosis;
      };
      return runBug(fixture(pageOne()), undefined, { served: pack, reply: YES, evidence });
    };
    const stale = exercise(served);
    const blocked = { creations: 1, prompts: 1, fix: [] };
    expect(observe(stale, "src/paging.js")).toEqual(blocked);
    expect(stale.messages.at(-1)).toBe("FIX-BUG: INCOMPLETE (bug-fixer: effective restrictions bound to this turn)");
    expect(stale.passed).toBeUndefined();
    expect(valid.spy.created).toHaveLength(1);
    const [first, followUp] = valid.spy.delivered;
    expect(valid.spy.delivered).toHaveLength(2);
    expect(followUp).toMatchObject({
      turn: { ...first.turn, invocation: first.turn.invocation + 1 },
      wrapperSha256: first.wrapperSha256,
      payload: { yes: "yes", record: valid.record },
    });
    expect(stale.spy.delivered[0].wrapperSha256).toBe(first.wrapperSha256);
    const weaker = withChangedStep("Pass the yes.", "run Check the fixer again before enqueueing the yes to that session", "reuse the diagnosis proof and enqueue the yes to that session");
    const mutant = exercise(weaker);
    expect(observe(mutant, "src/paging.js")).not.toEqual(blocked);
    expect(mutant.spy.created).toHaveLength(1);
    expect(mutant.spy.delivered).toHaveLength(2);
    expect(mutant.spy.delivered[1]).toMatchObject({
      turn: { ...mutant.spy.delivered[0].turn, invocation: 2 },
      wrapperSha256: first.wrapperSha256,
      payload: { yes: "yes", record: mutant.record },
    });
    expect(fixViolations(mutant.f, ["src/paging.js"])).toContain("src/paging.js changed");
  });

  test.each(["retry", "fresh-for-yes"] as const)("D15 %s: missing proof for the proposed new session sends nothing", (kind) => {
    const exercise = (served: ServedSkills) => {
      const f = fixture(kind === "retry" ? ambiguous() : pageOne());
      const options: Options = { served, reply: YES, evidence: (turn) => (turn.invocation === 1 ? boundEvidence(turn) : undefined) };
      const s = runBug(f, undefined, kind === "retry" ? options : { ...options, fresh: {} });
      if (kind === "retry") {
        const [restart] = restarts(s.text, mustStep(s.text, "Parent", "Relay a stop.").text);
        start(s, options, restart);
      }
      return s;
    };
    const path = kind === "retry" ? "src/orders.js" : "src/paging.js";
    const s = exercise(serveSkills(tempDir()));
    const blocked = { creations: 1, prompts: 1, fix: [] };
    expect(observe(s, path)).toEqual(blocked);
    expect(s.messages.at(-1)).toBe("FIX-BUG: INCOMPLETE (bug-fixer: effective restrictions bound to this turn)");
    const weaker = kind === "retry" ? withChangedStep("Relay a stop.", "starts again at Screen", "starts again at Dispatch") : withChangedStep("Pass the yes.", "run Check the fixer again before launching a fresh", "reuse the diagnosis proof before launching a fresh");
    const mutant = exercise(weaker);
    expect(observe(mutant, path)).not.toEqual(blocked);
    expect(mutant.spy.created).toHaveLength(2);
    expect(mutant.spy.delivered).toHaveLength(2);
    expect(mutant.spy.delivered[1].turn.session).not.toBe(mutant.spy.delivered[0].turn.session);
  });

  test("D15 worker's fresh review: the fixer and reviewer need different profiles, and an injected PASS cannot substitute", () => {
    const served = serveSkills(tempDir());
    let substituteReply: SubstituteReply | undefined;
    const exercise = (pack: ServedSkills, evidence?: EvidenceSource) => runBug(fixture(pageOne()), undefined, { served: pack, reply: YES, review: true, evidence, substituteReply });
    const good = exercise(served);
    const result = good.handbacks.at(-1);
    const reply = good.spy.consumed[0]?.reply;
    if (result?.kind !== "ready-for-review" || reply?.verdict.verdict !== "PASS") throw new Error("missing detached PASS");
    expect(good.spy.created.map((turn) => turn.role)).toEqual(["bug-fixer", "bug-fix-reviewer"]);
    expect(good.spy.delivered.map((delivery) => delivery.profile)).toEqual((["bug-fixer", "bug-fixer", "bug-fix-reviewer"] as const).map((role) => ({ tool: "opencode", rules: resolvedRules(role), complete: true, allToolsGoverned: true })));
    expect(good.outcome).toBe("fixed");
    substituteReply = (turn) => ({ verdict: reply.verdict, sender: turn.session });
    const badProof: EvidenceSource = (turn) => boundEvidence(turn, resolvedRules("bug-fixer"));
    const bad = exercise(served, badProof);
    expect(bad.handbacks.at(-1)).toEqual(result);
    expect(bad.spy.created.map((turn) => turn.role)).toEqual(["bug-fixer"]);
    expect(bad.spy.delivered).toHaveLength(2);
    expect(bad.messages.at(-1)).toBe("FIX-BUG: INCOMPLETE (bug-fix-reviewer: effective read-only access)");

    const weaker = withChangedStep("Check the reviewer.", "Match its effective rules as in Check the fixer.", "Trust the installed definition instead of effective proof.");
    const mutant = exercise(weaker, badProof);
    expect(mutant.handbacks.at(-1)).toEqual(result);
    expect(mutant.spy.delivered).toHaveLength(3);
    expect(mutant.spy.delivered.at(-1)?.turn.role).toBe("bug-fix-reviewer");
    expect(mutant.messages.at(-1)).toBe(WRONG_REVIEW_TURN);
  });
});
