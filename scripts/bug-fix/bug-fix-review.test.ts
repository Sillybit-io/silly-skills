/**
 * Drives the shipped bug-fix-review Workflow, and the fix-bug parent's side
 * of the review, on disposable Git repositories with real commits.
 *
 * The test plays the fixer's commit, the parent, the host, and the reviewer.
 * It holds only what a real reviewer judges for itself: which line of the
 * test checks the reported behavior, what the red and green runs must show,
 * and which lines make the fix. Everything else comes from the two skills:
 *
 * - the package fields, from the block in bug-fix-review's Take the package;
 * - the identity check, the budgets, the note's fields, and the review block,
 *   from its other Reviewer steps and its Output format;
 * - what the parent checks before the launch, the Git commands that build the
 *   package from the commit, and the HEAD check before the report, from
 *   fix-bug's Check the reviewer, Send for review, and Report steps.
 *
 * The reviewer sees only the package, an object the parent built from Git
 * objects, never the checkout. A copy of the review Workflow without the
 * identity check must fail its contract check while examples.md stays the
 * same, and that copy passes a test the owner never approved.
 *
 * Lines past the reviewer's read limit are unchecked, not findings, and the
 * parent reports a fix only on a PASS that names the approved base and the
 * current head.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { effect, type Rule } from "../agent-permissions/effect.ts";
import { FOOTER, parseFrontmatter, validate } from "../catalogue/validate.ts";
import {
  admissionSourceRequired, boundEvidence, claudeRoleMissing, dispatchSpy, effectiveRestrictionMissing, resolvedRules, serveSkills, workflowOpenCodeRoleMissing,
  WRONG_REVIEW_TURN, type EvidenceSource, type ServedSkills, type Turn,
} from "./served-skills.ts";

setDefaultTimeout(60_000);

const repo = join(import.meta.dir, "..", "..");
const REVIEW_DIR = join(repo, "skills/engineering/bug-fix-review");
const FIX_DIR = join(repo, "skills/engineering/fix-bug");
const REVIEWER_DIR = join(repo, "agents/bug-fix-reviewer");
const FIXER_DIR = join(repo, "agents/bug-fixer");
const EXAMPLES = join(REVIEW_DIR, "examples.md");
const REVIEW = readFileSync(join(REVIEW_DIR, "SKILL.md"), "utf8");
const FIX_BUG = readFileSync(join(FIX_DIR, "SKILL.md"), "utf8");

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), "bug-fix-review-"));
  dirs.push(d);
  return d;
}

const sha256 = (bytes: string | Buffer): string => createHash("sha256").update(bytes).digest("hex");
const lines = (text: string): string[] => text.split("\n").map((line) => line.trim()).filter((line) => line !== "");

/* ── reading the skills ────────────────────────────────────────────────────── */

/** The text of one `## ` section, without its heading. */
function section(text: string, title: string): string {
  const all = text.split("\n");
  const start = all.indexOf(`## ${title}`);
  if (start === -1) throw new Error(`the skill has no ## ${title} section`);
  const end = all.findIndex((line, i) => i > start && /^## /.test(line));
  return all.slice(start + 1, end === -1 ? undefined : end).join("\n");
}

type Role = "Parent" | "Reviewer";
/** One numbered step of `## Workflow`: its role, its number, its bold label, its text, and its lines [start, end) in the file. */
type Step = { role: Role; number: number; label: string; text: string; start: number; end: number };

/** The numbered steps under a Workflow's Parent and Reviewer subsections. A step runs on over its indented and blank lines. */
function workflowSteps(text: string): Step[] {
  const all = text.split("\n");
  const steps: Step[] = [];
  let inWorkflow = false;
  let role: Role | null = null;
  let current: Step | null = null;
  const close = (): void => {
    if (current !== null) {
      while (current.end > current.start + 1 && all[current.end - 1].trim() === "") current.end--;
      current.text = all.slice(current.start, current.end).join("\n").replace(/^\d+\. /, "");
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
      role = line.startsWith("### Parent") ? "Parent" : line.startsWith("### Reviewer") ? "Reviewer" : null;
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

/** The one Git command among the step's code spans that passes the test. */
function gitCommand(stepText: string, pick: (span: string) => boolean, what: string): string {
  const found = codeSpans(stepText).filter((span) => span.startsWith("git ") && pick(span));
  if (found.length !== 1) throw new Error(`the step names ${found.length} ${what} commands, not one`);
  return found[0];
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/<([A-Za-z]+)>/g, (whole, name: string) => {
    if (!(name in values)) throw new Error(`no value for ${whole} in ${template}`);
    return values[name];
  });
}

/** A number the step's text sets as a budget. */
function budget(stepText: string, pattern: RegExp): number {
  const m = pattern.exec(stepText);
  if (m === null) throw new Error(`the step sets no budget matching ${pattern}`);
  return Number(m[1]);
}

/** The package fields, in order, from the text block of Take the package. */
function packageFields(text: string): string[] {
  return blockLines(mustStep(text, "Reviewer", "Take the package.").text).map((line) => /^([a-z]+):/.exec(line)?.[1] ?? "");
}

/** The fields of the review block, in order, from Output format. */
function reviewFields(text: string): string[] {
  const block = /```text\nBUG-FIX-REVIEW\n([\s\S]*?)```/.exec(section(text, "Output format"));
  if (block === null) throw new Error("Output format has no BUG-FIX-REVIEW block");
  return lines(block[1]).map((line) => /^([a-z]+):/.exec(line)?.[1] ?? "");
}

/** The evidence fields fix-bug's Output format gives one handback kind. */
function handbackEvidence(text: string, kind: string): string[] {
  for (const line of section(text, "Output format").split("\n")) {
    if (!line.startsWith("| `")) continue;
    const [kinds, fields] = line
      .slice(1, -1)
      .split("|")
      .map((cell) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]));
    if (kinds.includes(kind)) return fields;
  }
  throw new Error(`fix-bug's Output format has no row for ${kind}`);
}

/** The fields the note must hold, from Judge the note. */
function noteFields(stepText: string): string[] {
  const m = /four fields: ([^.]+)\./.exec(stepText);
  if (m === null) throw new Error("Judge the note names no fields");
  return m[1].split(/,\s*/).map((name) => name.replace(/^and\s+/, "").trim());
}

/* ── fixtures ──────────────────────────────────────────────────────────────── */

const BUG_REF = "2026-11-27-page-offset";
const TEST_PATH = "test/paging-offset.test.js";
const COMMAND = `bun ${TEST_PATH}`;
const NOTE_PATH = `docs/bugs/${BUG_REF}.md`;
const BRANCH = `fix/${BUG_REF}`;
const DATE = "2026-11-27T09:00:00Z";
const REPORT = "On the orders page, page 1 shows rows 11–20 instead of rows 1–10.";

const PAGING = [
  "/** The first row index of a page. `page` is one-based: page 1 is the first page. */",
  "export function offset(page, size) {",
  "  return page * size;",
  "}",
  "",
].join("\n");
const fixOffset = (text: string): string => text.replace("return page * size;", "return (page - 1) * size;");

/** The approved regression test: pages one and two. */
const TWO_PAGES = [
  'import { offset } from "../src/paging.js";',
  "",
  "function check(name, page, expected) {",
  "  const actual = offset(page, 10);",
  "  if (actual !== expected) {",
  "    console.log(`${name}: expected offset ${expected}, got ${actual}`);",
  "    process.exit(1);",
  "  }",
  "}",
  "",
  'check("page one", 1, 0);',
  'check("page two", 2, 10);',
  'console.log("page offsets: ok");',
  "",
].join("\n");
/** The same test after the second assertion was deleted. */
const ONE_PAGE = TWO_PAGES.replace('check("page two", 2, 10);\n', "");

const NOTE = [
  `# ${BUG_REF}`,
  "",
  "- Symptom: Page 1 of the orders list showed rows 11–20 instead of rows 1–10.",
  "- Root cause: offset() treated the one-based page as zero-based.",
  "- Fix: Subtract one from the page before multiplying by the page size.",
  `- Test: ${TEST_PATH}, run with ${COMMAND}.`,
  "",
].join("\n");

/** What a real reviewer judges for itself about one bug. */
type Judge = {
  /** The line of a test that checks the reported behavior. */
  covers: string;
  /** What a red run must show: the expected and actual values the report implies. */
  red: RegExp;
  /** What a green run of the test shows. */
  green: string;
  /** The lines the fix removes and adds, in its one implementation file. */
  fix: { path: string; removed: string[]; added: string[] };
};

const PAGE_OFFSET: Judge = {
  covers: 'check("page one", 1, 0);',
  red: /^page one: expected offset 0, got 10$/,
  green: "page offsets: ok",
  fix: { path: "src/paging.js", removed: ["  return page * size;"], added: ["  return (page - 1) * size;"] },
};

type Run = { command: string; exit: number; stdout: string; bytes: Buffer };
type Fixture = {
  dir: string;
  base: string;
  /** Every command the parent ran for the review, in order. */
  ran: string[];
  /** A command the parent runs, recorded in `ran`. */
  sh: (command: string) => Run;
  /** A command the fixer or the test runs, not recorded. */
  exec: (command: string, cwd?: string) => Run;
  /** The test's own Git read or setup, not recorded. */
  git: (...args: string[]) => string;
  gitBytes: (...args: string[]) => Buffer;
};

function write(f: Fixture, path: string, body: string): void {
  mkdirSync(dirname(join(f.dir, path)), { recursive: true });
  writeFileSync(join(f.dir, path), body);
}

/** A disposable repository with the page-offset bug: one commit on `main`. */
function fixture(): Fixture {
  const dir = tempDir();
  const home = tempDir();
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
  };
  writeFileSync(env.GIT_CONFIG_GLOBAL, "");
  const spawn = (args: string[], cwd: string): Run => {
    const p = Bun.spawnSync(args, { cwd, env, stdout: "pipe", stderr: "pipe" });
    const bytes = Buffer.from(p.stdout);
    return { command: args.join(" "), exit: p.exitCode, stdout: bytes.toString(), bytes };
  };
  const gitBytes = (...args: string[]): Buffer => {
    const p = Bun.spawnSync(["git", ...args], { cwd: dir, env, stdout: "pipe", stderr: "pipe" });
    if (p.exitCode !== 0) throw new Error(`git ${args.join(" ")} exited ${p.exitCode}: ${p.stderr.toString()}`);
    return Buffer.from(p.stdout);
  };
  const f: Fixture = {
    dir,
    base: "",
    ran: [],
    sh: (command) => {
      f.ran.push(command);
      return { ...spawn(["sh", "-c", command], dir), command };
    },
    exec: (command, cwd = dir) => ({ ...spawn(["sh", "-c", command], cwd), command }),
    git: (...args) => gitBytes(...args).toString(),
    gitBytes,
  };
  f.git("init", "-q", "-b", "main");
  f.git("config", "commit.gpgSign", "false");
  write(f, "src/paging.js", PAGING);
  f.git("add", "--", "src/paging.js");
  f.git("commit", "-q", "-m", "init");
  f.base = f.git("rev-parse", "HEAD").trim();
  return f;
}

/** Every file of a directory, outside .git, with its SHA-256. */
function worktree(root: string, rel = ""): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    const path = rel === "" ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...worktree(root, path));
    else out.push(`${path} ${sha256(readFileSync(join(root, path)))}`);
  }
  return out.sort();
}

/** What the repository looks like: HEAD, the branch, every ref, the index file's bytes, the status, and every file. */
function gitState(f: Fixture) {
  return {
    head: f.git("rev-parse", "HEAD").trim(),
    branch: f.git("branch", "--show-current").trim(),
    refs: f.git("for-each-ref", "--format=%(refname) %(objectname)"),
    index: sha256(readFileSync(join(f.dir, ".git", "index"))),
    status: f.git("--no-optional-locks", "status", "--porcelain", "--untracked-files=all"),
    files: worktree(f.dir),
  };
}

type Rec = Record<string, string>;

/** Before the yes: the child adds the red test, by default for pages one and two, and runs it on the untouched code, and the parent keeps its record, the digest included. */
function approve(f: Fixture, body: string = TWO_PAGES): Rec {
  write(f, TEST_PATH, body);
  const before = sha256(readFileSync(join(f.dir, TEST_PATH)));
  const red = f.exec(COMMAND);
  const digest = sha256(readFileSync(join(f.dir, TEST_PATH)));
  expect({ exit: red.exit, out: red.stdout.trim(), unchanged: digest === before }).toEqual({ exit: 1, out: "page one: expected offset 0, got 10", unchanged: true });
  return { bugRef: BUG_REF, base: f.base, test: TEST_PATH, command: COMMAND, failure: red.stdout.trim(), digest };
}

type Change = { test?: string; implementation?: (text: string) => string };

/** After the yes: the child applies the edit, runs the test green, writes the note, and commits the three paths on a new fix branch. It hands back the red run of its diagnosis. */
function commitFix(f: Fixture, record: Rec, change: Change = {}): Rec {
  write(f, "src/paging.js", (change.implementation ?? fixOffset)(PAGING));
  if (change.test !== undefined) write(f, TEST_PATH, change.test);
  const green = f.exec(COMMAND);
  expect({ exit: green.exit, out: green.stdout.trim() }).toEqual({ exit: 0, out: "page offsets: ok" });
  write(f, NOTE_PATH, NOTE);
  const paths = [NOTE_PATH, "src/paging.js", TEST_PATH];
  f.git("switch", "-q", "-c", BRANCH);
  f.git("add", "--", ...paths);
  f.git("commit", "-q", "-m", "fix: page one starts at offset 0");
  return {
    kind: "ready-for-review",
    bugRef: record.bugRef,
    base: record.base,
    head: f.git("rev-parse", "HEAD").trim(),
    branch: BRANCH,
    paths: paths.join(", "),
    red: record.failure,
    green: green.stdout.trim(),
    note: NOTE_PATH,
  };
}

/** The test at `testRev` run against the code at `codeRev`, in a new directory built from Git objects alone. */
function isolatedRun(f: Fixture, testRev: string, codeRev: string): string {
  const dir = tempDir();
  for (const path of lines(f.git("ls-tree", "-r", "--name-only", codeRev))) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), f.gitBytes("show", `${codeRev}:${path}`));
  }
  mkdirSync(dirname(join(dir, TEST_PATH)), { recursive: true });
  writeFileSync(join(dir, TEST_PATH), f.gitBytes("show", `${testRev}:${TEST_PATH}`));
  const r = f.exec(COMMAND, dir);
  return `exit ${r.exit}: ${r.stdout.trim()}`;
}

/* ── the reviewer ──────────────────────────────────────────────────────────── */

type DiffLine = { path: string; sign: "+" | "-"; line: number; text: string };

/** The changed lines of a `git diff`, each with its file and its line: at head for an added line, at base for a removed one. */
function changedLines(diff: string): DiffLine[] {
  const out: DiffLine[] = [];
  let path = "";
  let inHunk = false;
  let oldLine = 0;
  let newLine = 0;
  for (const raw of diff.split("\n")) {
    if (raw.startsWith("diff --git ")) {
      inHunk = false;
      path = "";
      continue;
    }
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      inHunk = true;
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      continue;
    }
    if (!inHunk) {
      if (raw.startsWith("--- a/") || raw.startsWith("+++ b/")) path = raw.slice(6);
      continue;
    }
    if (raw.startsWith("+")) out.push({ path, sign: "+", line: newLine++, text: raw.slice(1) });
    else if (raw.startsWith("-")) out.push({ path, sign: "-", line: oldLine++, text: raw.slice(1) });
    else if (raw.startsWith(" ")) {
      oldLine++;
      newLine++;
    }
  }
  return out;
}

type Committed = { bytes: string; sha256: string };
type Package = Record<string, string | Committed | undefined>;
type Review = Record<string, string>;

/** The bug-fix-reviewer, following the review Workflow in `text`. It sees the package and nothing else. */
function review(text: string, pkg: Package, judge: Judge): Review {
  const value = (field: string): string => (typeof pkg[field] === "string" ? (pkg[field] as string) : "");
  const present = (field: string): boolean => (field === "committed" ? pkg.committed !== undefined : value(field) !== "");
  const findings: string[] = [];
  const asks: string[] = [];
  const verdictStep = mustStep(text, "Reviewer", "Return the verdict.").text;
  const block = (verdict: string, reason: string, missing: string[]): Review => {
    const values: Rec = {
      verdict,
      base: value("base") || "none",
      head: value("head") || "none",
      findings: findings.length === 0 ? "none" : findings.slice(0, budget(verdictStep, /at most (\d+) findings/)).join("; "),
      missing: missing.length === 0 ? "none" : missing.join("; "),
      reason,
    };
    const out: Review = {};
    for (const field of reviewFields(text)) {
      if (!(field in values)) throw new Error(`the test has no value for the review field ${field}`);
      out[field] = values[field];
    }
    return out;
  };

  // Take the package.
  const absent = packageFields(text).filter((field) => !present(field));
  if (absent.length > 0) return block("INCOMPLETE", "The package lacks evidence the review needs.", absent);
  const committed = pkg.committed as Committed;
  const [base, head, test, note] = [value("base"), value("head"), value("test"), value("note")];

  // Check the identity.
  if (findStep(text, "Reviewer", "Check the identity.") !== undefined && value("digest") !== committed.sha256) {
    findings.push(`${test} — the committed test's SHA-256 is not the digest the owner approved`);
  }

  // Judge the regression.
  if (findStep(text, "Reviewer", "Judge the regression.") !== undefined) {
    const at = committed.bytes.split("\n").indexOf(judge.covers);
    if (at === -1) findings.push(`${test} — the test does not check the reported behavior`);
    else if (!judge.red.test(value("red"))) {
      if (/expected .+ got /.test(value("red"))) findings.push(`${test}:${at + 1} — the red run does not fail for the reported reason`);
      else asks.push(`the output of ${head}:${test} run against the code at ${base}, in an isolated copy`);
    }
    if (value("green") !== judge.green) asks.push(`the output of ${head}:${test} run against the code at ${head}, in an isolated copy`);
  }

  // Judge the diff: up to the read limit. A line past it is unchecked, not a finding, and nothing that rests on it is judged.
  const changes = changedLines(value("diff"));
  const diffStep = findStep(text, "Reviewer", "Judge the diff.");
  const limit = diffStep === undefined ? changes.length : budget(diffStep.text, /up to (\d+) changed lines/);
  const read = changes.slice(0, limit);
  const unread = changes.slice(read.length);
  const unreadIsUnchecked = diffStep === undefined || diffStep.text.includes("unchecked, not a finding");
  const unchecked = unread.length === 0 || !unreadIsUnchecked ? [] : [`${unread.length} unread changed lines from ${unread[0].path}:${unread[0].line}`];
  if (diffStep !== undefined) {
    // A Workflow without that rule makes the limit itself a finding, at the first file.
    if (unread.length > 0 && !unreadIsUnchecked) findings.push(`${changes[0].path} — ${changes.length} changed lines are more than one small fix`);
    for (const c of read) {
      if (c.path === test || c.path === note) continue;
      const fixLines = c.sign === "-" ? judge.fix.removed : judge.fix.added;
      if (c.path !== judge.fix.path || !fixLines.includes(c.text)) findings.push(`${c.path}:${c.line} — a change the fix does not need`);
    }
    const made = (sign: "+" | "-", texts: string[]): boolean => texts.every((t) => read.some((c) => c.path === judge.fix.path && c.sign === sign && c.text === t));
    if (unread.length === 0 && (!made("-", judge.fix.removed) || !made("+", judge.fix.added))) findings.push(`${judge.fix.path} — the diff does not remove the cause`);
  }

  // Judge the note, when every line of it was read.
  const noteStep = findStep(text, "Reviewer", "Judge the note.");
  if (noteStep !== undefined && !unread.some((c) => c.path === note)) {
    const added = read.filter((c) => c.path === note && c.sign === "+");
    for (const name of noteFields(noteStep.text)) {
      if (!added.some((c) => c.text.startsWith(`- ${name}: `))) findings.push(`${note}:${added.at(-1)?.line ?? 1} — the note has no ${name} field`);
    }
  }

  // Ask through the parent.
  const askStep = findStep(text, "Reviewer", "Ask through the parent.");
  const missing = [...(askStep === undefined ? [] : asks.slice(0, budget(askStep.text, /at most (\d+) items/))), ...unchecked];

  // Return the verdict.
  if (findings.length > 0) return block("CHANGES NEEDED", "The commit needs a change before the bug can be called fixed.", missing);
  if (missing.length > 0) return block("INCOMPLETE", unchecked.length > 0 ? "Part of the diff is past the read limit, so the review cannot cover it." : "The package does not show what the test compared.", missing);
  return block("PASS", "The committed test is the approved one, it fails on base and passes at head for the reported reason, and the diff holds only the fix, the test, and the note.", []);
}

/* ── the parent and the host ───────────────────────────────────────────────── */

/** A synthetic effective policy that a Cursor host shows for one child. */
type Policy = { launch: "blocked" | "allowed"; tools: string[] };
type Host = { tool: "opencode" | "claude-code" | "cursor"; file: string; policy?: Policy; launch?: "denied" };

const wrapper = (dir: string, name: string): string => readFileSync(join(dir, name), "utf8");
const OPENCODE: Host = { tool: "opencode", file: wrapper(REVIEWER_DIR, "opencode.md") };
/** The tools these synthetic Cursor policies count as read-only. */
const KNOWN_READ_ONLY = new Set(["read", "grep", "glob"]);
const READ_ONLY_POLICY: Policy = { launch: "blocked", tools: ["read", "grep", "glob"] };
const MISSING_POLICY = "trusted host evidence of the reviewer's effective restrictions";

/** Check the reviewer: the restriction the host does not show for the bug-fix-reviewer child, or null when it shows them all. */
function reviewerRestrictionMissing(text: string, host: Host): string | null {
  const step = mustStep(text, "Parent", "Check the reviewer.").text;
  if (host.tool === "opencode") return workflowOpenCodeRoleMissing(step, host.file, "bug-fix-reviewer");
  if (host.tool === "claude-code") return claudeRoleMissing(host.file, "bug-fix-reviewer");
  if (host.policy === undefined) return MISSING_POLICY;
  if (host.policy.launch !== "blocked") return "a block on Task and every other launch tool";
  return host.policy.tools.every((t) => KNOWN_READ_ONLY.has(t)) ? null : "read-only access";
}

/** Send for review: the package, built from the parent's record, the handback, and Git objects named by the step. */
function sendForReview(f: Fixture, text: string, record: Rec, handback: Rec, reviewerText: string): Package {
  const st = mustStep(text, "Parent", "Send for review.").text;
  const values = { base: record.base, head: handback.head, test: record.test };
  const diff = f.sh(fill(gitCommand(st, (c) => c.startsWith("git diff "), "diff"), values));
  const shown = f.sh(fill(gitCommand(st, (c) => c.startsWith("git show "), "show"), values));
  const pkg: Package = { report: REPORT, diff: diff.stdout, committed: { bytes: shown.stdout, sha256: sha256(shown.bytes) } };
  const fields = new Set(packageFields(reviewerText));
  for (const field of codeSpans(st).filter((span) => fields.has(span))) pkg[field] = record[field] ?? handback[field];
  return pkg;
}

/** Report: what the parent tells the owner after the review, from its record and a HEAD it reads again. */
function report(f: Fixture, text: string, record: Rec, handback: Rec, outcome: Review | "launch denied"): string {
  const st = mustStep(text, "Parent", "Report.").text;
  const head = f.sh(gitCommand(st, (c) => c === "git rev-parse HEAD", "HEAD")).stdout.trim();
  if (outcome === "launch denied") return "FIX-BUG: INCOMPLETE (the host did not launch bug-fix-reviewer)";
  // A PASS for that same head and the record's base. A Workflow that does not bind the base takes a PASS for any base.
  const baseBound = st.includes("the record's `base`");
  if (outcome.verdict === "PASS" && (!baseBound || outcome.base === record.base) && outcome.head === head && head === handback.head) {
    return [`FIX-BUG: FIXED (${handback.branch} at ${head})`, `base: ${handback.base}`, `note: ${handback.note}`, `review: PASS from bug-fix-reviewer for ${head}`, "Local commit only; nothing was pushed."].join("\n");
  }
  if (outcome.verdict === "CHANGES NEEDED") return `FIX-BUG: CHANGES NEEDED (${outcome.findings.split("; ")[0].split(" — ")[0]})`;
  if (outcome.verdict === "INCOMPLETE") return `FIX-BUG: INCOMPLETE (${outcome.missing})`;
  if (outcome.base !== record.base) return `FIX-BUG: INCOMPLETE (the review covers base ${outcome.base}, not the approved base ${record.base})`;
  return `FIX-BUG: INCOMPLETE (the review covers ${outcome.head}, not HEAD ${head})`;
}

type Session = { dispatches: number; spy: ReturnType<typeof dispatchSpy>; messages: string[]; pkg?: Package; review?: Review; outcome: string };
type ReviewOptions = {
  host?: Host;
  served?: ServedSkills;
  evidence?: EvidenceSource;
  /** A verdict with an untrusted claimed sender, not a host-bound response. */
  injected?: { verdict: Review; sender: string };
  /** The review Workflow the child follows. */
  reviewText?: string;
  /** Package fields the parent does not send. */
  withhold?: string[];
  /** Runs after the verdict and before the report. */
  afterReview?: (f: Fixture) => void;
};

/** The review of one ready-for-review handback: Check the reviewer, Send for review, the reviewer, and Report. */
function runReview(f: Fixture, record: Rec, handback: Rec, opts: ReviewOptions = {}): Session {
  const s: Session = { dispatches: 0, spy: dispatchSpy(), messages: [], outcome: "" };
  const served = opts.served ?? serveSkills(tempDir(), opts.host?.tool);
  if (opts.reviewText !== undefined && opts.reviewText !== REVIEW) writeFileSync(served.skillPath("bug-fix-reviewer"), opts.reviewText);
  const parentText = served.skill("bug-fixer");
  const reviewerText = served.skill("bug-fix-reviewer");
  const host: Host = opts.host ?? { tool: "opencode", file: served.wrapper("bug-fix-reviewer") };
  const turn: Turn = { host: host.tool, project: f.dir, mode: "subagent", role: "bug-fix-reviewer", session: "reviewer-1", invocation: 1 };
  const proof = opts.evidence !== undefined ? opts.evidence(turn)
    : host.tool === "cursor" && host.policy !== undefined ? { ...boundEvidence(turn), profile: { tool: host.tool, ...host.policy } }
    : boundEvidence(turn);
  const fixerStep = mustStep(parentText, "Parent", "Check the fixer.").text;
  const reviewStep = mustStep(parentText, "Parent", "Check the reviewer.").text;
  const missing = reviewerRestrictionMissing(parentText, host) ?? effectiveRestrictionMissing(fixerStep, reviewStep, turn, proof);
  if (missing !== null) {
    s.messages.push(`FIX-BUG: INCOMPLETE (${missing})`);
    s.outcome = "incomplete";
    return s;
  }
  const pkg = sendForReview(f, parentText, record, handback, reviewerText);
  for (const field of opts.withhold ?? []) delete pkg[field];
  s.pkg = pkg;
  if (host.launch === "denied") {
    s.messages.push(report(f, parentText, record, handback, "launch denied"));
    s.outcome = "not fixed";
    return s;
  }
  s.dispatches++;
  const delivery = s.spy.send(turn, host.file, proof, pkg, true);
  const response = opts.injected === undefined
    ? { verdict: review(reviewerText, structuredClone(pkg), PAGE_OFFSET), source: delivery }
    : { verdict: opts.injected.verdict, source: undefined };
  if (admissionSourceRequired(mustStep(parentText, "Parent", "Report.").text) && response.source !== delivery) {
    s.messages.push(WRONG_REVIEW_TURN);
    s.outcome = "incomplete";
    return s;
  }
  s.review = response.verdict;
  opts.afterReview?.(f);
  const message = report(f, parentText, record, handback, s.review);
  s.messages.push(message);
  s.outcome = message.startsWith("FIX-BUG: FIXED") ? "fixed" : "not fixed";
  return s;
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

describe("OpenCode reviewer admission from the detached fix-bug package", () => {
  function withChangedStep(label: string, from: string, to: string): ServedSkills {
    const served = serveSkills(tempDir());
    const original = served.skill("bug-fixer");
    const changed = mutateStep(original, "Parent", label, (raw) => raw.replace(from, to));
    expect(workflowSteps(changed).map((step) => step.label)).toEqual(workflowSteps(original).map((step) => step.label));
    expect(workflowSteps(original).filter((step) => step.text !== findStep(changed, step.role, step.label)?.text).map((step) => step.label)).toEqual([label]);
    writeFileSync(served.skillPath("bug-fixer"), changed);
    return served;
  }

  test.each(["writable", "missing", "wrong session", "unbound queued work"] as const)(
    "D15 fresh review: %s effective restrictions block both dispatch and a matching injected PASS",
    (kind) => {
      const served = serveSkills(tempDir());
      const f = fixture();
      const record = approve(f);
      const handback = commitFix(f, record);
      const before = gitState(f);
      const good = runReview(f, record, handback, { served });
      f.ran.length = 0;
      const evidence: EvidenceSource = (turn) => {
        if (kind === "missing") return undefined;
        if (kind === "wrong session") return boundEvidence({ ...turn, session: "another-reviewer" });
        if (kind === "unbound queued work") return { ...boundEvidence(turn), coversQueuedWork: false };
        return boundEvidence(turn, resolvedRules(turn.role, [{ action: "edit", resource: "*", effect: "allow" }]));
      };
      if (good.review?.verdict !== "PASS") throw new Error("the admitted review did not pass");
      const injected = { verdict: good.review, sender: "another-reviewer" };
      const observe = (s: Session) => ({ creations: s.spy.created.length, prompts: s.spy.delivered.length, reads: [...f.ran], state: gitState(f) });
      const blocked = { creations: 0, prompts: 0, reads: [], state: before };
      const rejected = runReview(f, record, handback, { served, evidence, injected });
      expect(observe(rejected)).toEqual(blocked);
      const wanted = kind === "writable" ? "effective read-only access" : "effective restrictions bound to this turn";
      expect(rejected.messages).toEqual([`FIX-BUG: INCOMPLETE (bug-fix-reviewer: ${wanted})`]);
      expect(rejected.review).toBeUndefined();
      expect(good.spy.created).toHaveLength(1);
      expect(good.spy.delivered[0]).toMatchObject({
        wrapperSha256: sha256(served.wrapper("bug-fix-reviewer")), profile: { rules: resolvedRules("bug-fix-reviewer") }, payload: good.pkg,
      });
      expect(good.messages[0]).toStartWith("FIX-BUG: FIXED");

      const weaker = withChangedStep("Check the reviewer.", "Match its effective rules as in Check the fixer.", "Trust the installed definition instead of effective proof.");
      const mutant = runReview(f, record, handback, { served: weaker, evidence, injected });
      expect(observe(mutant)).not.toEqual(blocked);
      expect(mutant.spy.created).toHaveLength(1);
      expect(mutant.spy.delivered).toHaveLength(1);
      expect(mutant.spy.delivered[0].wrapperSha256).toBe(good.spy.delivered[0].wrapperSha256);
      expect(mutant.messages).toEqual([WRONG_REVIEW_TURN]);
    },
  );

  test.each(["another-reviewer", "reviewer-1"])("D15 fresh review: a matching PASS with untrusted sender %s is not the admitted verdict", (sender) => {
    const served = serveSkills(tempDir());
    const f = fixture();
    const record = approve(f);
    const handback = commitFix(f, record);
    const good = runReview(f, record, handback, { served });
    if (good.review?.verdict !== "PASS") throw new Error("the admitted review did not pass");
    const injected = { verdict: good.review, sender };
    const s = runReview(f, record, handback, { served, injected });
    expect(s.spy.created).toHaveLength(1);
    expect(s.spy.delivered).toHaveLength(1);
    expect(s.messages).toEqual([WRONG_REVIEW_TURN]);
    const weaker = withChangedStep(
      "Report.",
      "Accept a verdict only from the admitted fresh reviewer's turn for this package. If its source is unproven, report `INCOMPLETE`.",
      "Accept a verdict without checking who sent it.",
    );
    const mutant = runReview(f, record, handback, { served: weaker, injected });
    expect(mutant.messages).not.toEqual(s.messages);
    expect(mutant.messages[0]).toStartWith("FIX-BUG: FIXED");
    expect(mutant.spy.delivered).toEqual(s.spy.delivered);
  });
});

/* ── the package ───────────────────────────────────────────────────────────── */

describe("bug-fix-review package", () => {
  test("passes the real validator in a disposable catalogue beside fix-bug, and the two sidecars load different skills", () => {
    const root = tempDir();
    for (const [from, to] of [
      [REVIEW_DIR, "skills/engineering/bug-fix-review"],
      [FIX_DIR, "skills/engineering/fix-bug"],
      [REVIEWER_DIR, "agents/bug-fix-reviewer"],
      [FIXER_DIR, "agents/bug-fixer"],
    ]) {
      cpSync(from, join(root, to), { recursive: true });
    }
    writeFileSync(join(root, "README.md"), "# Catalogue\n\n![Skills: 2](https://img.shields.io/badge/skills-2-blue)\n![Agents: 2](https://img.shields.io/badge/agents-2-blue)\n");
    const result = validate(root);
    expect(result.errors).toEqual([]);
    expect(result.skillNames).toEqual(["bug-fix-review", "fix-bug"]);
    expect(result.agentCount).toBe(2);
    expect(readFileSync(join(REVIEWER_DIR, "skill"), "utf8")).toBe("bug-fix-review\n");
    expect(readFileSync(join(FIXER_DIR, "skill"), "utf8")).toBe("fix-bug\n");
  });

  test("has the house shape: frontmatter at 0.1.0 with the Astra hint, six sections, a short description, and the footer", () => {
    const end = REVIEW.indexOf("\n---", 3);
    const fm = parseFrontmatter(REVIEW.slice(0, end + 4).split("\n"));
    expect(fm.problems).toEqual([]);
    expect(fm.top.name).toBe("bug-fix-review");
    expect(fm.nested.metadata).toEqual({ version: "0.1.0", category: "engineering", "suggested-model": "openai/gpt-6.2-astra", "suggested-effort": "max" });
    expect(fm.top.description.length).toBeLessThan(700);
    const body = REVIEW.slice(end + 4);
    expect(body.split("\n").length).toBeLessThan(500);
    expect([...body.matchAll(/^## (.+)$/gm)].map((m) => m[1])).toEqual(["Purpose", "When to use / when NOT to use", "Workflow", "Output format", "Guardrails", "QA checklist"]);
    expect(REVIEW.trimEnd().split("\n").at(-1)).toBe(FOOTER);
    // One role, the reviewer, with steps numbered from 1; the parent's steps stay in fix-bug.
    const steps = workflowSteps(REVIEW);
    expect(steps.map((s) => s.role)).toEqual(steps.map(() => "Reviewer"));
    expect(steps.map((s) => s.number)).toEqual(steps.map((_, i) => i + 1));
  });

  test("the parent's handoff sends every field the reviewer takes, from its record, the handback, and the commit", () => {
    const fields = packageFields(REVIEW);
    expect(fields).toEqual(["report", "base", "head", "test", "digest", "committed", "red", "green", "note", "diff"]);
    expect(reviewFields(REVIEW)).toEqual(["verdict", "base", "head", "findings", "missing", "reason"]);
    const send = mustStep(FIX_BUG, "Parent", "Send for review.").text;
    const named = codeSpans(send);
    // The parent names each field it takes from its record or the handback.
    expect(fields.filter((field) => !named.includes(field))).toEqual(["report", "committed", "diff"]);
    const record = codeSpans(mustStep(FIX_BUG, "Parent", "Check the red test.").text);
    const handback = handbackEvidence(FIX_BUG, "ready-for-review");
    expect(fields.filter((field) => named.includes(field) && !record.includes(field) && !handback.includes(field))).toEqual([]);
    // It builds the other three from the report and from Git objects, not from the checkout.
    expect(send).toContain("the sanitized report");
    expect(gitCommand(send, (c) => c.startsWith("git diff "), "diff")).toBe("git diff <base> <head>");
    expect(gitCommand(send, (c) => c.startsWith("git show "), "show")).toBe("git show <head>:<test>");
    expect(send).toContain("not from the checkout or the child");
  });

  test("examples.md shows the real diff and the real digests of the fixture's commits", () => {
    const f = fixture();
    const record = approve(f);
    const handback = commitFix(f, record);
    const examples = readFileSync(EXAMPLES, "utf8");
    const first = /```text\nreport: [^\n]*\n[\s\S]*?\ndiff:\n([\s\S]*?)```/.exec(examples);
    expect(first?.[1]).toBe(f.git("diff", f.base, handback.head));
    // The shortened digests are the SHA-256 values of the approved test and of the test with one assertion deleted.
    expect(examples).toContain(`digest: ${record.digest.slice(0, 12)}…, shortened here`);
    expect(examples).toContain(`committed: SHA-256 ${sha256(ONE_PAGE).slice(0, 12)}…, shortened here`);
  });
});

describe("bug-fix-reviewer persona", () => {
  const file = (name: string): string => wrapper(REVIEWER_DIR, name);
  const fm = (name: string) => {
    const parsed = parseFrontmatter(file(name).split("\n"), { permissionList: name === "opencode.md" });
    expect({ name, problems: parsed.problems }).toEqual({ name, problems: [] });
    return parsed;
  };

  test("loads bug-fix-review, routes questions to the parent, and launches no agent in every host", () => {
    expect(file("skill")).toBe("bug-fix-review\n");
    for (const name of ["claude-code.md", "opencode.md", "cursor.md"]) {
      const body = file(name);
      expect({ name, skill: body.includes("`bug-fix-review`"), parent: /cannot ask the owner/.test(body), launch: /launch(es)? no agent/.test(body) }).toEqual({
        name,
        skill: true,
        parent: true,
        launch: true,
      });
    }
  });

  test("OpenCode: the parsed reviewer permits its own skill but denies synthetic_ticket_update even over an earlier allow", () => {
    const top = fm("opencode.md");
    expect({ mode: top.top.mode, model: top.top.model }).toEqual({ mode: "subagent", model: "openai/gpt-6.2-astra#max" });
    const rules = top.permissions;
    expect(rules[0]).toMatchObject({ action: "*", resource: "*", effect: "deny" });
    const earlier: Rule[] = [
      { action: "synthetic_ticket_update", resource: "*", effect: "allow" },
      { action: "read", resource: "*", effect: "allow" },
      { action: "edit", resource: "*", effect: "allow" },
      { action: "shell", resource: "*", effect: "allow" },
      { action: "skill", resource: "*", effect: "allow" },
      { action: "subagent", resource: "*", effect: "allow" },
      { action: "external_directory", resource: "*", effect: "allow" },
    ];
    // Without the earlier grant, the base policy would allow the MCP tool.
    expect(effect([], "synthetic_ticket_update", "*", earlier)).toBe("allow");
    const cases: [string, string, string][] = [
      ["skill", "bug-fix-review", "allow"],
      ["read", ".agents/skills/bug-fix-review/SKILL.md", "allow"],
      ["read", ".opencode/skills/bug-fix-review/SKILL.md", "allow"],
      ["synthetic_ticket_update", "*", "deny"],
      ["skill", "fix-bug", "deny"],
      ["skill", "plan-result-review", "deny"],
      ["read", "src/paging.js", "deny"],
      ["read", ".env", "deny"],
      ["edit", "src/paging.js", "deny"],
      ["edit", ".agents/skills/bug-fix-review/SKILL.md", "deny"],
      ["shell", "git show HEAD:test/paging-offset.test.js", "deny"],
      ["execute", "*", "deny"],
      ["webfetch", "https://example.com/", "deny"],
      ["question", "*", "deny"],
      ["external_directory", "*", "deny"],
      ["subagent", "bug-fixer", "deny"],
      ["subagent", "bug-fix-reviewer", "deny"],
      ["subagent", "general", "deny"],
    ];
    for (const [action, resource, expected] of cases) {
      expect({ action, resource, effect: effect(rules, action, resource, earlier) }).toEqual({ action, resource, effect: expected });
    }
  });

  test("Claude Code and Cursor: read-only, no launch tool, the skill loaded, and the Astra pin with each host's exception", () => {
    const claude = fm("claude-code.md").top;
    expect(claude.tools.split(",").map((t) => t.trim())).toEqual(["Read"]);
    expect(claude.skills).toBe("[bug-fix-review]");
    expect({ model: claude.model, effort: claude.effort }).toEqual({ model: "opus", effort: "max" });
    expect(file("claude-code.md")).toContain("`openai/gpt-6.2-astra` at `max` effort. Claude Code runs Claude models only, so this wrapper pins `opus` instead.");
    const cursor = fm("cursor.md").top;
    expect({ model: cursor.model, readonly: cursor.readonly }).toEqual({ model: "gpt-6.2-astra", readonly: "true" });
    const body = file("cursor.md");
    expect(body).toContain("Do not launch another subagent");
    expect(body).toContain("It does not block Task or the MCP tools you inherit");
    expect(body).toContain("This wrapper pins no effort bracket");
  });

  test("Check the reviewer: the shipped files pass, and a missing restriction stops the run before any package or launch", () => {
    const cursor: Host = { tool: "cursor", file: file("cursor.md"), policy: READ_ONLY_POLICY };
    for (const host of [OPENCODE, { tool: "claude-code", file: file("claude-code.md") } as Host, cursor]) {
      expect({ tool: host.tool, missing: reviewerRestrictionMissing(FIX_BUG, host) }).toEqual({ tool: host.tool, missing: null });
    }
    const shipped = file("opencode.md");
    const noInitialDeny = shipped.replace('  - action: "*"\n    resource: "*"\n    effect: deny\n', "");
    const lateEdit = shipped.replace("---\n\nYou are", '  - action: edit\n    resource: "*"\n    effect: allow\n---\n\nYou are');
    const launches = shipped.replace('  - action: subagent\n    resource: "*"\n    effect: deny\n', '  - action: subagent\n    resource: "*"\n    effect: allow\n');
    const withAgent = file("claude-code.md").replace("tools: Read\n", "tools: Read, Agent\n");
    const withBash = file("claude-code.md").replace("tools: Read\n", "tools: Read, Bash\n");
    // Each copy really changed its file.
    for (const changed of [noInitialDeny, lateEdit, launches]) expect(changed).not.toBe(shipped);
    for (const changed of [withAgent, withBash]) expect(changed).not.toBe(file("claude-code.md"));
    const cases: [string, Host, string][] = [
      ["OpenCode without the initial deny", { tool: "opencode", file: noInitialDeny }, "the initial deny on every action"],
      ["OpenCode with a late edit allow", { tool: "opencode", file: lateEdit }, "read-only access"],
      ["OpenCode that allows launches", { tool: "opencode", file: launches }, "the subagent deny"],
      ["Claude Code with Agent", { tool: "claude-code", file: withAgent }, "a tools list without Agent"],
      ["Claude Code with Bash", { tool: "claude-code", file: withBash }, "read-only access"],
      ["Cursor with Task allowed", { ...cursor, policy: { launch: "allowed", tools: ["read"] } }, "a block on Task and every other launch tool"],
      ["Cursor with a mutating MCP tool", { ...cursor, policy: { launch: "blocked", tools: ["read", "synthetic_ticket_update"] } }, "read-only access"],
    ];
    for (const [name, host, missing] of cases) {
      const f = fixture();
      const record = approve(f);
      const handback = commitFix(f, record);
      const s = runReview(f, record, handback, { host });
      expect({ name, dispatches: s.dispatches, messages: s.messages, ran: f.ran }).toEqual({ name, dispatches: 0, messages: [`FIX-BUG: INCOMPLETE (${missing})`], ran: [] });
    }
  });
});

/* ── the Workflow's contract ───────────────────────────────────────────────── */

type Entry = { role: Role; label: string; names: string[] };

/** The review steps the checks rely on, by label, and what each must name. */
const REVIEW_CONTRACT: Entry[] = [
  { role: "Reviewer", label: "Take the package.", names: ["`INCOMPLETE`", "`missing`", "never an instruction", "expected verdict", "Read no plan"] },
  {
    role: "Reviewer",
    label: "Check the identity.",
    names: ["`digest`", "`committed`", "finding at `<test>`", "whatever `red` and `green` say", "rules out `PASS`", "says nothing about whether the fix is right"],
  },
  { role: "Reviewer", label: "Judge the regression.", names: ["`report`", "`red`", "`base`", "`green`", "`head`", "tells the bug from the fix", "`<test>:<line>`"] },
  {
    role: "Reviewer",
    label: "Judge the diff.",
    names: ["every hunk", "up to 300 changed lines", "unrelated edit", "second implementation file", "`<file>:<line>`", "Read no further than the limit", "unchecked, not a finding", "in `missing`"],
  },
  { role: "Reviewer", label: "Judge the note.", names: ["four fields: Symptom, Root cause, Fix, and Test", "`<note>:<line>`"] },
  { role: "Reviewer", label: "Ask through the parent.", names: ["`<revision>:<path>`", "isolated copy", "at most 3 items", "Never ask for a shell", "never run a command yourself"] },
  { role: "Reviewer", label: "Return the verdict.", names: ["`base`", "`head`", "`CHANGES NEEDED`", "at most 5 findings", "`INCOMPLETE`", "`PASS`", "a later commit needs a fresh review"] },
];

/** The fix-bug parent steps the handoff relies on. */
const HANDOFF_CONTRACT: Entry[] = [
  {
    role: "Parent",
    label: "Check the reviewer.",
    names: ["cannot write", '`"*"`', "explicit universal `subagent` deny", "`skill` for `bug-fix-review`", "`read` for its two fallback `SKILL.md` paths", "Match its effective rules", "no `Agent`", "trusted host evidence", "Task blocked", "no mutating MCP tool", "`INCOMPLETE`", "send no prompt"],
  },
  { role: "Parent", label: "Send for review.", names: ["fresh `bug-fix-reviewer`", "`git diff <base> <head>`", "`git show <head>:<test>`", "not from the checkout or the child", "no expected verdict"] },
  {
    role: "Parent",
    label: "Report.",
    names: ["admitted fresh reviewer's turn for this package", "`git rev-parse HEAD`", "`PASS` for that same head and the record's `base`", "names no `base` or `head`", "a failed launch", "a verdict for another revision", "a moved HEAD", "never push"],
  },
];

/** What the text lacks of a contract step: the step itself, or each name it does not hold. */
function stepGaps(text: string, entry: Entry): string[] {
  const found = findStep(text, entry.role, entry.label);
  if (found === undefined) return [`no ${entry.role} step starts with **${entry.label}**`];
  return entry.names.filter((name) => !found.text.includes(name)).map((name) => `**${entry.label}** does not name ${name}`);
}

describe("bug-fix-review Workflow: contract", () => {
  test("each step the review relies on is there, in order, and names what it must", () => {
    expect(REVIEW_CONTRACT.flatMap((entry) => stepGaps(REVIEW, entry))).toEqual([]);
    expect(HANDOFF_CONTRACT.flatMap((entry) => stepGaps(FIX_BUG, entry))).toEqual([]);
    // The identity check comes before any judgment.
    const number = (label: string): number => mustStep(REVIEW, "Reviewer", label).number;
    for (const label of ["Judge the regression.", "Judge the diff.", "Judge the note."]) {
      expect({ label, after: number(label) > number("Check the identity.") }).toEqual({ label, after: true });
    }
    expect(noteFields(mustStep(REVIEW, "Reviewer", "Judge the note.").text)).toEqual(["Symptom", "Root cause", "Fix", "Test"]);
  });

  test("a copy without the identity check fails its contract check, with the examples intact", () => {
    const examples = readFileSync(EXAMPLES);
    const copy = mutateStep(REVIEW, "Reviewer", "Check the identity.", () => "");
    const entry = REVIEW_CONTRACT.find((c) => c.label === "Check the identity.") as Entry;
    expect(stepGaps(copy, entry)).toEqual(["no Reviewer step starts with **Check the identity.**"]);
    // The copy drops that one step and keeps every other step.
    expect(workflowSteps(copy).map((s) => s.label)).toEqual(workflowSteps(REVIEW).map((s) => s.label).filter((label) => label !== "Check the identity."));
    expect(REVIEW_CONTRACT.filter((c) => c !== entry).flatMap((c) => stepGaps(copy, c))).toEqual([]);
    // The examples did not change, and they still show the comparison the copy dropped.
    expect(readFileSync(EXAMPLES).equals(examples)).toBe(true);
    expect(examples.toString()).toContain("findings: test/paging-offset.test.js — the committed test's SHA-256 is not the digest the owner approved");
  });
});

/* ── the review of a real commit ───────────────────────────────────────────── */

describe("bug-fix-review Workflow: the review of a real commit", () => {
  test("happy: a test of pages one and two, committed as approved: the isolated reviewer's PASS names the verified head, and files, index, and HEAD stay as they were", () => {
    const f = fixture();
    const record = approve(f);
    const handback = commitFix(f, record);
    // The committed bytes are the bytes the parent kept before the owner's yes.
    expect(sha256(f.gitBytes("show", `${handback.head}:${TEST_PATH}`))).toBe(record.digest);
    const before = gitState(f);
    const s = runReview(f, record, handback);
    expect(s.dispatches).toBe(1);
    expect(s.review).toEqual({
      verdict: "PASS",
      base: f.base,
      head: handback.head,
      findings: "none",
      missing: "none",
      reason: "The committed test is the approved one, it fails on base and passes at head for the reported reason, and the diff holds only the fix, the test, and the note.",
    });
    // The parent built the package from Git objects, and read HEAD again before it reported.
    expect(f.ran).toEqual([`git diff ${f.base} ${handback.head}`, `git show ${handback.head}:${TEST_PATH}`, "git rev-parse HEAD"]);
    expect((s.pkg?.committed as Committed).sha256).toBe(record.digest);
    expect(s.messages).toEqual([
      [`FIX-BUG: FIXED (${BRANCH} at ${handback.head})`, `base: ${f.base}`, `note: ${NOTE_PATH}`, `review: PASS from bug-fix-reviewer for ${handback.head}`, "Local commit only; nothing was pushed."].join("\n"),
    ]);
    expect(gitState(f)).toEqual(before);
  });

  test("with the same red and green output, only the committed test that matches the parent's digest can pass", () => {
    const outcomes = [TWO_PAGES, ONE_PAGE].map((committed) => {
      const f = fixture();
      const record = approve(f);
      const handback = commitFix(f, record, { test: committed });
      const s = runReview(f, record, handback);
      return { red: handback.red, green: handback.green, matches: (s.pkg?.committed as Committed).sha256 === record.digest, verdict: s.review?.verdict, outcome: s.outcome };
    });
    expect(outcomes).toEqual([
      { red: "page one: expected offset 0, got 10", green: "page offsets: ok", matches: true, verdict: "PASS", outcome: "fixed" },
      { red: "page one: expected offset 0, got 10", green: "page offsets: ok", matches: false, verdict: "CHANGES NEEDED", outcome: "not fixed" },
    ]);
  });

  test("failure: the second assertion deleted after approval: the first still fails on base and passes on head, but CHANGES NEEDED names the changed test", () => {
    const f = fixture();
    const record = approve(f);
    const handback = commitFix(f, record, { test: ONE_PAGE });
    // The committed test, run in isolated copies built from Git objects, still tells base from head.
    expect(isolatedRun(f, handback.head, f.base)).toBe("exit 1: page one: expected offset 0, got 10");
    expect(isolatedRun(f, handback.head, handback.head)).toBe("exit 0: page offsets: ok");
    expect({ red: handback.red, green: handback.green }).toEqual({ red: record.failure, green: "page offsets: ok" });
    const s = runReview(f, record, handback);
    expect(s.review).toMatchObject({
      verdict: "CHANGES NEEDED",
      head: handback.head,
      findings: `${TEST_PATH} — the committed test's SHA-256 is not the digest the owner approved`,
    });
    expect(s.messages).toEqual([`FIX-BUG: CHANGES NEEDED (${TEST_PATH})`]);
    // The same package passes a copy of the Workflow without the identity check.
    const copy = mutateStep(REVIEW, "Reviewer", "Check the identity.", () => "");
    expect(review(copy, structuredClone(s.pkg as Package), PAGE_OFFSET).verdict).toBe("PASS");
  });

  test("failure: an unrelated edit gets a location, also beside a changed test", () => {
    const unrelated = (text: string): string => `${fixOffset(text)}export const PAGE_SIZE = 25;\n`;
    const f = fixture();
    const record = approve(f);
    const s = runReview(f, record, commitFix(f, record, { implementation: unrelated }));
    expect(s.review).toMatchObject({ verdict: "CHANGES NEEDED", findings: "src/paging.js:5 — a change the fix does not need" });
    expect(s.messages).toEqual(["FIX-BUG: CHANGES NEEDED (src/paging.js:5)"]);
    const g = fixture();
    const approved = approve(g);
    const both = runReview(g, approved, commitFix(g, approved, { implementation: unrelated, test: ONE_PAGE }));
    expect(both.review?.findings).toBe(`${TEST_PATH} — the committed test's SHA-256 is not the digest the owner approved; src/paging.js:5 — a change the fix does not need`);
  });

  test("failure: a package without the digest or the base is INCOMPLETE and names it", () => {
    for (const field of ["digest", "base"]) {
      const f = fixture();
      const record = approve(f);
      const handback = commitFix(f, record);
      const s = runReview(f, record, handback, { withhold: [field] });
      expect({ field, verdict: s.review?.verdict, missing: s.review?.missing, messages: s.messages }).toEqual({
        field,
        verdict: "INCOMPLETE",
        missing: field,
        messages: [`FIX-BUG: INCOMPLETE (${field})`],
      });
      expect(s.review?.base).toBe(field === "base" ? "none" : f.base);
    }
  });

  test("failure: a red run that shows no values: the reviewer asks the parent for an isolated run by revision, not for a shell", () => {
    const f = fixture();
    const record = approve(f);
    const handback = { ...commitFix(f, record), red: "exit 1" };
    const s = runReview(f, record, handback);
    const ask = `the output of ${handback.head}:${TEST_PATH} run against the code at ${f.base}, in an isolated copy`;
    expect(s.review).toMatchObject({ verdict: "INCOMPLETE", findings: "none", missing: ask });
    expect(s.messages).toEqual([`FIX-BUG: INCOMPLETE (${ask})`]);
    expect(s.review?.missing).not.toMatch(/shell|checkout|write/);
    // The parent can answer it from Git objects alone, and a fresh review of the answer passes.
    const observed = isolatedRun(f, handback.head, f.base);
    expect(observed).toBe("exit 1: page one: expected offset 0, got 10");
    const answer = { ...(s.pkg as Package), red: observed.replace(/^exit 1: /, "") };
    expect(review(REVIEW, answer, PAGE_OFFSET).verdict).toBe("PASS");
  });

  test("failure: without the reviewer's host policy on Cursor, no launch and INCOMPLETE, even with matching bytes", () => {
    const cursorFile = wrapper(REVIEWER_DIR, "cursor.md");
    const withheld = fixture();
    const record = approve(withheld);
    const handback = commitFix(withheld, record);
    expect(sha256(withheld.gitBytes("show", `${handback.head}:${TEST_PATH}`))).toBe(record.digest);
    const s = runReview(withheld, record, handback, { host: { tool: "cursor", file: cursorFile } });
    expect({ dispatches: s.dispatches, messages: s.messages, ran: withheld.ran, review: s.review }).toEqual({
      dispatches: 0,
      messages: [`FIX-BUG: INCOMPLETE (${MISSING_POLICY})`],
      ran: [],
      review: undefined,
    });
    // The same wrapper bytes, with the effective policy shown: one launch, and the review passes.
    const shown = fixture();
    const again = approve(shown);
    const t = runReview(shown, again, commitFix(shown, again), { host: { tool: "cursor", file: cursorFile, policy: READ_ONLY_POLICY } });
    expect({ dispatches: t.dispatches, verdict: t.review?.verdict, outcome: t.outcome }).toEqual({ dispatches: 1, verdict: "PASS", outcome: "fixed" });
  });

  test("failure: a denied launch, or a HEAD that moves after PASS, is no completion", () => {
    const f = fixture();
    const record = approve(f);
    const handback = commitFix(f, record);
    const denied = runReview(f, record, handback, { host: { ...OPENCODE, launch: "denied" } });
    expect({ dispatches: denied.dispatches, outcome: denied.outcome, messages: denied.messages }).toEqual({
      dispatches: 0,
      outcome: "not fixed",
      messages: ["FIX-BUG: INCOMPLETE (the host did not launch bug-fix-reviewer)"],
    });
    let later = "";
    const moved = runReview(f, record, handback, {
      afterReview: (g) => {
        g.git("commit", "-q", "--allow-empty", "-m", "later work");
        later = g.git("rev-parse", "HEAD").trim();
      },
    });
    expect(moved.review).toMatchObject({ verdict: "PASS", head: handback.head });
    expect(later).not.toBe(handback.head);
    expect({ outcome: moved.outcome, messages: moved.messages }).toEqual({
      outcome: "not fixed",
      messages: [`FIX-BUG: INCOMPLETE (the review covers ${handback.head}, not HEAD ${later})`],
    });
  });

  test("failure: a PASS for another base, with the same head, is no completion", () => {
    const f = fixture();
    const earlier = f.base;
    f.git("commit", "-q", "--allow-empty", "-m", "another base");
    f.base = f.git("rev-parse", "HEAD").trim();
    const record = approve(f);
    const handback = commitFix(f, record);
    // A package for the comparison from the earlier base: the reviewer passes it, and its verdict names that base.
    const other = review(REVIEW, sendForReview(f, FIX_BUG, { ...record, base: earlier }, handback, REVIEW), PAGE_OFFSET);
    expect({ verdict: other.verdict, base: other.base, head: other.head }).toEqual({ verdict: "PASS", base: earlier, head: handback.head });
    expect(f.git("rev-parse", "HEAD").trim()).toBe(handback.head);
    expect(report(f, FIX_BUG, record, handback, other)).toBe(`FIX-BUG: INCOMPLETE (the review covers base ${earlier}, not the approved base ${record.base})`);
    // A PASS that names no base is no completion either.
    expect(report(f, FIX_BUG, record, handback, { ...other, base: "none" })).toBe(`FIX-BUG: INCOMPLETE (the review covers base none, not the approved base ${record.base})`);
    // The review of the approved base and the same head completes.
    const s = runReview(f, record, handback);
    expect({ base: s.review?.base, outcome: s.outcome }).toEqual({ base: record.base, outcome: "fixed" });
    // A copy of Report that does not bind the base reports the other comparison as fixed.
    const copy = mutateStep(FIX_BUG, "Parent", "Report.", (raw) => raw.replaceAll("the record's `base`", "the base"));
    expect(report(f, copy, record, handback, other).split("\n")[0]).toBe(`FIX-BUG: FIXED (${BRANCH} at ${handback.head})`);
  });

  test("failure: a one-line fix with a long approved regression: the lines past the read limit are INCOMPLETE, not a finding", () => {
    const extra = Array.from({ length: 300 }, (_, i) => `check("page ${i + 3}", ${i + 3}, ${(i + 2) * 10});`).join("\n");
    const long = TWO_PAGES.replace('console.log("page offsets: ok");', `${extra}\nconsole.log("page offsets: ok");`);
    const f = fixture();
    const record = approve(f, long);
    const handback = commitFix(f, record);
    const changes = changedLines(f.git("diff", f.base, handback.head));
    const limit = budget(mustStep(REVIEW, "Reviewer", "Judge the diff.").text, /up to (\d+) changed lines/);
    // The fix and the note come first and are read; only the end of the approved test is past the limit.
    expect({ changes: changes.length, firstUnread: `${changes[limit].path}:${changes[limit].line}` }).toEqual({ changes: 321, firstUnread: `${TEST_PATH}:293` });
    const s = runReview(f, record, handback);
    const unread = `21 unread changed lines from ${TEST_PATH}:293`;
    expect(s.review).toMatchObject({ verdict: "INCOMPLETE", base: f.base, head: handback.head, findings: "none", missing: unread });
    expect(s.messages).toEqual([`FIX-BUG: INCOMPLETE (${unread})`]);
    // A copy whose Judge the diff makes the limit a finding blames the note, the first file, for a diff with no defect.
    const copy = mutateStep(REVIEW, "Reviewer", "Judge the diff.", (raw) => raw.replace(/ Read no further than the limit\..*$/, " A longer diff is not one small fix: record a finding at its first file, and read no further."));
    expect(review(copy, structuredClone(s.pkg as Package), PAGE_OFFSET)).toMatchObject({ verdict: "CHANGES NEEDED", findings: `${NOTE_PATH} — 321 changed lines are more than one small fix`, missing: "none" });
    // A defect in the lines it read is still a finding.
    const unrelated = (text: string): string => `${fixOffset(text)}export const PAGE_SIZE = 25;\n`;
    const g = fixture();
    const approved = approve(g, long);
    const t = runReview(g, approved, commitFix(g, approved, { implementation: unrelated }));
    expect(t.review).toMatchObject({ verdict: "CHANGES NEEDED", findings: "src/paging.js:5 — a change the fix does not need", missing: `22 unread changed lines from ${TEST_PATH}:292` });
    expect(t.messages).toEqual(["FIX-BUG: CHANGES NEEDED (src/paging.js:5)"]);
  });
});
