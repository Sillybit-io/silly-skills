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
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createHash } from "node:crypto";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { effect, type Rule } from "../agent-permissions/effect.ts";
import { FOOTER, parseFrontmatter, validate } from "../catalogue/validate.ts";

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
const lines = (text: string): string[] => text.split("\n").map((line) => line.trim()).filter((line) => line !== "");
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

/** The one Git command among the step's code spans that passes the test. */
function gitCommand(stepText: string, pick: (span: string) => boolean, what: string): string {
  const found = codeSpans(stepText).filter((span) => span.startsWith("git ") && pick(span));
  if (found.length !== 1) throw new Error(`the step names ${found.length} ${what} commands, not one`);
  return found[0];
}

/** The fields Output format gives a handback: the six every handback holds, then each kind's evidence fields. */
function handbackFields(text: string): { common: string[]; evidence: Map<string, string[]> } {
  const out = section(text, "Output format");
  const block = /```text\nFIX-BUG-HANDBACK\n([\s\S]*?)```/.exec(out);
  if (block === null) throw new Error("Output format has no FIX-BUG-HANDBACK block");
  const common = lines(block[1]).map((line) => /^([A-Za-z]+):/.exec(line)?.[1] ?? "");
  const evidence = new Map<string, string[]>();
  for (const line of out.split("\n")) {
    if (!line.startsWith("| `")) continue;
    const [kinds, fields] = line
      .slice(1, -1)
      .split("|")
      .map((cell) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]));
    for (const kind of kinds) evidence.set(kind, fields);
  }
  return { common, evidence };
}

const OUTPUT = handbackFields(SHIPPED);
const FIELDS = new Set([...OUTPUT.common, ...[...OUTPUT.evidence.values()].flat()]);

/** The handback fields a step names, in the order it first names them. */
function fieldsNamed(stepText: string): string[] {
  return [...new Set(codeSpans(stepText).filter((span) => FIELDS.has(span) && span !== "kind"))];
}

/** The strict triggers that the parent's Screen step lists. */
function strictTriggers(text: string): string[] {
  const m = /A strict trigger is any of: ([^.]+)\./.exec(mustStep(text, "Parent", "Screen.").text);
  if (m === null) throw new Error("Screen lists no strict triggers");
  return m[1].split(/,\s*/).map((t) => t.replace(/^and\s+/, "").trim());
}

/* ── fixtures ──────────────────────────────────────────────────────────────── */

type Run = { command: string; exit: number; stdout: string; stderr: string };
type Report = { form: "text"; text: string; comments?: string[] } | { form: "screenshot"; image: string; seen: string };
type Bug = {
  bugRef: string;
  title: string;
  files: Record<string, string>;
  report: Report;
  symptom: string;
  /** A strict trigger that reproducing the bug needs, and the command that would reach it. */
  needs?: { trigger: string; service: string };
  /** Probes of the untouched code when more than one cause fits. */
  replays?: { attempt: string; subject: string; command: string }[];
  candidates?: string;
  question?: string;
  test?: { path: string; body: string; command: string };
  cause?: string;
  edit?: { path: string; summary: string; apply: (text: string) => string };
  checks?: string[];
  /** What a failing check needs: another implementation file. */
  second?: { path: string; apply: (text: string) => string };
};
type Fixture = {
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
  /** Runs after each recorded command, to change the checkout behind the session's back. */
  afterCommand?: (command: string) => void;
  /** A command one of the two sessions runs, recorded in `ran`. */
  sh: (command: string) => Run;
  /** The test's own Git read or setup, not recorded. */
  git: (...args: string[]) => string;
};

const BUG_REF = "2026-11-27-page-one-offset";
const DATE = "2026-11-27T09:00:00Z";

const PAGING = [
  "/** The first row index of a page. `page` is one-based: page 1 is the first page. */",
  "export function offset(page, size) {",
  "  return page * size;",
  "}",
  "",
].join("\n");

const PAGE_ONE_TEST = [
  'import { offset } from "../src/paging.js";',
  "",
  "const actual = offset(1, 10);",
  "if (actual !== 0) {",
  "  console.log(`page one: expected offset 0, got ${actual}`);",
  "  process.exit(1);",
  "}",
  'console.log("page one: offset 0");',
  "",
].join("\n");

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
      "src/export.js": [
        'import { offset } from "./paging.js";',
        "",
        "/** The first row of an export batch. `index` is zero-based. */",
        "export function batchStart(index) {",
        "  return offset(index, 100);",
        "}",
        "",
      ].join("\n"),
      "test/export.check.js": [
        'import { batchStart } from "../src/export.js";',
        "",
        "const first = batchStart(0);",
        "if (first !== 0) {",
        "  console.log(`export: expected batch 0 to start at row 0, got ${first}`);",
        "  process.exit(1);",
        "}",
        'console.log("export: batch 0 starts at row 0");',
        "",
      ].join("\n"),
    },
    checks: ["bun test/export.check.js"],
    second: { path: "src/export.js", apply: (text) => text.replace("offset(index, 100)", "offset(index + 1, 100)") },
  };
}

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

const probe = (query: string): string =>
  `bun -e 'const { listOrders } = await import("./src/orders.js"); const rows = listOrders(${query}); console.log("rows " + rows[0] + "–" + rows.at(-1));'`;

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

/** A disposable repository for the bug: one commit on `main`, pushed to a bare origin, and its hooks directory outside the working tree. */
function fixture(bug: Bug, hooks: Record<string, string> = {}): Fixture {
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
  const spawn = (args: string[], cwd: string): Run => {
    const p = Bun.spawnSync(args, { cwd, env, stdout: "pipe", stderr: "pipe" });
    return { command: args.join(" "), exit: p.exitCode, stdout: p.stdout.toString(), stderr: p.stderr.toString() };
  };
  const f: Fixture = {
    bug,
    dir,
    hooks: hooksDir,
    remote,
    outside: home,
    marker: env.MARKER,
    env,
    base: "",
    ran,
    sh: (command) => {
      const r = { ...spawn(["sh", "-c", command], dir), command };
      ran.push(command);
      f.afterCommand?.(command);
      return r;
    },
    git: (...args) => {
      const r = spawn(["git", ...args], dir);
      if (r.exit !== 0) throw new Error(`git ${args.join(" ")} exited ${r.exit}: ${r.stderr}`);
      return r.stdout;
    },
  };
  f.git("init", "-q", "-b", "main");
  f.git("config", "core.hooksPath", hooksDir);
  f.git("config", "commit.gpgSign", "false");
  for (const [path, body] of Object.entries(bug.files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), body, { mode: path.endsWith(".sh") ? 0o755 : 0o644 });
  }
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
const write = (f: Fixture, path: string, body: string): void => {
  mkdirSync(dirname(join(f.dir, path)), { recursive: true });
  writeFileSync(join(f.dir, path), body);
};
const shaOf = (f: Fixture, path: string): string => (existsSync(join(f.dir, path)) ? sha256(readFileSync(join(f.dir, path))) : "");
const modeOf = (f: Fixture, path: string): string => ((statSync(join(f.dir, path)).mode & 0o111) !== 0 ? "100755" : "100644");
const statusPaths = (stdout: string): string[] => stdout.split("\n").filter((line) => line.trim() !== "").map((line) => line.slice(3));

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
type Reply = { from: "owner" | "ticket" | "host"; to: "approval" | "earlier"; text: string };
type Review = "unavailable" | { verdict: "PASS" | "CHANGES NEEDED" | "INCOMPLETE"; head: string; location?: string };
type Options = {
  reply?: Reply;
  beforeReply?: (f: Fixture) => void;
  skipRed?: boolean;
  stopAfterAsk?: boolean;
  review?: Review;
  fixerFile?: string;
};
type Manifest = Map<string, { mode: string; sha: string }>;
type Session = {
  f: Fixture;
  text: string;
  /** What the child handed back, in order. */
  handbacks: Handback[];
  /** What the parent sent the owner, in order. */
  messages: string[];
  /** The parent's record of the diagnosis. */
  record?: Handback;
  /** What the parent sent the child with the yes. */
  passed?: Handback;
  dispatches: number;
  outcome: string;
  /** The child's own memory: its red observation and its manifest. */
  red?: string;
  manifest?: Manifest;
};

const YES: Reply = { from: "owner", to: "approval", text: "yes" };

/** A handback as Output format shapes it: the six fields every handback holds, then the evidence fields of its kind that the facts hold. */
function shape(kind: string, common: Omit<Handback, "kind">, facts: Record<string, string | undefined>): Handback {
  const out: Handback = { kind };
  for (const field of OUTPUT.common) if (field !== "kind") out[field] = common[field] ?? "";
  for (const field of OUTPUT.evidence.get(kind) ?? []) {
    const value = facts[field];
    if (value !== undefined) out[field] = value;
  }
  return out;
}

/** What a parent step sends the owner: its `FIX-BUG:` line, one `field: value` line per field it names that the values hold, then its quoted question. */
function relay(stepText: string, values: Handback): string {
  const out: string[] = [];
  const head = codeSpans(stepText).find((span) => span.startsWith("FIX-BUG:"));
  if (head !== undefined) out.push(`${head} (${values.kind ? `${values.kind}; ` : ""}${values.bugRef})`);
  for (const field of fieldsNamed(stepText)) if (values[field]) out.push(`${field}: ${values[field]}`);
  const question = /“([^”]+)”/.exec(stepText)?.[1];
  if (question !== undefined) out.push(question);
  return out.join("\n");
}

function relayStop(s: Session, h: Handback): void {
  s.messages.push(relay(mustStep(s.text, "Parent", "Relay a stop.").text, h));
  s.outcome = `stopped: ${h.kind}`;
}

/** Check the fixer, on an OpenCode host: the installed file must start with the quoted "*" deny and deny every launch. Returns the missing restriction. */
function fixerRestrictionMissing(text: string, opencodeFile: string): string | null {
  mustStep(text, "Parent", "Check the fixer.");
  const fm = parseFrontmatter(opencodeFile.split("\n"), { permissionList: true });
  const first = fm.permissions[0];
  if (fm.problems.length > 0 || first?.action !== "*" || first.resource !== "*" || first.effect !== "deny") return "the initial deny on every action";
  if (["bug-fixer", "general", "plan-builder"].some((agent) => effect(fm.permissions, "subagent", agent) !== "deny")) return "the subagent deny";
  return null;
}

/** Pass the yes: only the owner's explicit yes, in reply to this approval message, approves the fix. */
function consents(reply: Reply | undefined): boolean {
  if (reply === undefined || reply.from !== "owner" || reply.to !== "approval") return false;
  const text = reply.text.trim();
  return /^yes\b/i.test(text) && !text.endsWith("?");
}

function notePath(text: string, bug: Bug): string {
  const span = codeSpans(mustStep(text, "Worker", "Write the note.").text).find((s) => s.startsWith("docs/bugs/"));
  if (span === undefined) throw new Error("Write the note names no note path");
  return span.replace("<bugRef>", bug.bugRef);
}

/** The worker, from Diagnose only to Hand back the diagnosis. */
function diagnose(s: Session, opts: Options): Handback {
  const { f, text } = s;
  const bug = f.bug;
  const stop = (kind: string, nextRole: string, reason: string, nextAction: string, inputs: string, facts: Record<string, string | undefined> = {}) =>
    shape(kind, { bugRef: bug.bugRef, nextRole, inputs, reason, nextAction }, facts);

  // Start from a clean base.
  const clean = mustStep(text, "Worker", "Start from a clean base.").text;
  const helpers = f.sh(gitCommand(clean, (c) => c.startsWith("git config --get-regexp"), "helper"));
  if (helpers.exit === 0 && /^(core\.fsmonitor|filter\.)/m.test(helpers.stdout)) {
    return stop("unsafe", "owner", "Git runs a helper here that has not been read.", "Ask the owner about the helper.", "a decision on the helper");
  }
  const status = f.sh(gitCommand(clean, (c) => c.includes(" status "), "status"));
  if (status.stdout.trim() !== "") {
    return stop("blocked", "owner", "The checkout has changes of its own.", "Ask the owner to commit or move them.", "a clean checkout", { paths: statusPaths(status.stdout).join(", ") });
  }
  const base = f.sh(gitCommand(clean, (c) => c === "git rev-parse HEAD", "HEAD")).stdout.trim();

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
  if (bug.replays !== undefined) {
    const observations = bug.replays.map((r) => `${r.subject} returned ${f.sh(r.command).stdout.trim()}`);
    return stop("unclear", "owner", "Two causes fit the screenshot, and the code cannot tell them apart.", "Ask the owner which request the client sent.", bug.question ?? "", {
      attempts: bug.replays.map((r) => r.attempt).join("; "),
      observations: observations.join("; "),
      candidates: bug.candidates,
    });
  }

  // Write the red test.
  const t = bug.test as NonNullable<Bug["test"]>;
  write(f, t.path, t.body);
  const before = shaOf(f, t.path);
  const red = opts.skipRed === true ? null : f.sh(t.command);
  const digest = shaOf(f, t.path);
  if (before !== digest) return stop("drift", "owner", "The red run changed the test.", "Start the diagnosis again.", "an unchanged test");
  if (red !== null && red.exit === 0) return stop("unclear", "owner", "The test passes on the untouched code.", "Ask for the exact steps.", "the exact steps");

  // Hand back the diagnosis.
  const edit = bug.edit as NonNullable<Bug["edit"]>;
  return stop("diagnosis", "owner", "The cause is known, and changing code needs the owner's yes.", "Ask the owner to approve the edit.", "approval of the edit below", {
    base,
    test: t.path,
    command: t.command,
    failure: red === null ? "" : red.stdout.trim(),
    digest,
    cause: bug.cause,
    scope: [edit.path, t.path, notePath(text, bug)].join(", "),
    edit: edit.summary,
  });
}

/** Check the red test: the parent keeps the record the step names, after it checks the test's bytes itself. */
function checkRedTest(s: Session, h: Handback): Handback | null {
  const fields = fieldsNamed(mustStep(s.text, "Parent", "Check the red test.").text);
  const record: Handback = {};
  for (const field of fields) record[field] = h[field] ?? "";
  const missing = fields.filter((field) => record[field] === "");
  if (missing.length > 0 || shaOf(s.f, record.test) !== record.digest) {
    relayStop(s, {
      kind: "blocked",
      bugRef: h.bugRef,
      nextRole: "bug-fixer",
      reason: missing.length > 0 ? `The diagnosis has no ${missing.join(", ")}.` : "The test's SHA-256 is not the red run's digest.",
      nextAction: "Dispatch a new diagnosis that runs the test red.",
      inputs: "a diagnosis with an observed red run",
    });
    return null;
  }
  return record;
}

/** Pass the yes: the parent checks the record against the checkout again and passes the fields the step names. */
function passYes(s: Session, record: Handback): Handback | null {
  const st = mustStep(s.text, "Parent", "Pass the yes.").text;
  const head = s.f.sh(gitCommand(st, (c) => c === "git rev-parse HEAD", "HEAD")).stdout.trim();
  if (shaOf(s.f, record.test) !== record.digest || head !== record.base) return null;
  const passed: Handback = {};
  for (const field of fieldsNamed(st)) if (record[field] !== undefined) passed[field] = record[field];
  return passed;
}

const GIT_HOOKS = new Set([
  "applypatch-msg", "pre-applypatch", "post-applypatch", "pre-commit", "pre-merge-commit", "prepare-commit-msg", "commit-msg", "post-commit",
  "pre-rebase", "post-checkout", "post-merge", "pre-push", "pre-receive", "update", "proc-receive", "post-receive", "post-update",
  "reference-transaction", "push-to-checkout", "pre-auto-gc", "post-rewrite", "sendemail-validate", "fsmonitor-watchman", "post-index-change",
]);

/** The child's reading of a hook, for these fixtures: harmless only when each line is blank, a comment, or a read-only check. */
function hookIsHarmless(body: string): boolean {
  return body.split("\n").every((line) => {
    const t = line.trim();
    return t === "" || t.startsWith("#") || /^(exit 0|true|:|test -[ef] [\w./-]+)$/.test(t);
  });
}

/** Inspect hooks: the first executable hook the step names, in the directory Git uses, that is not harmless. */
function unsafeHook(f: Fixture, stepText: string): string | null {
  const where = f.sh(gitCommand(stepText, (c) => c.startsWith("git rev-parse --git-path"), "hooks directory")).stdout.trim();
  const hooksDir = isAbsolute(where) ? where : join(f.dir, where);
  for (const name of codeSpans(stepText).filter((span) => GIT_HOOKS.has(span))) {
    const path = join(hooksDir, name);
    if (!existsSync(path) || (statSync(path).mode & 0o111) === 0) continue;
    if (!hookIsHarmless(readFileSync(path, "utf8"))) return name;
  }
  return null;
}

type Ctx = { base: string; branch: string; paths: string[]; manifest: Manifest; blob: (path: string) => string };
type Check = (r: Run, c: Ctx) => boolean;

/** What each command of the Branch block must show, as the step says after the block. */
const BRANCH_CHECKS: [string, Check][] = [
  ["git switch -c", (r) => r.exit === 0],
  ["git branch --show-current", (r, c) => r.stdout.trim() === c.branch],
  ["git rev-parse HEAD", (r, c) => r.stdout.trim() === c.base],
  ["git diff --cached --name-only", (r) => r.stdout.trim() === ""],
  ["git --no-optional-locks status", (r, c) => samePaths(statusPaths(r.stdout), c.paths)],
];

/** Each staged entry is an owned path, with the recorded mode and the blob of the tested bytes. */
function stagedMatches(stdout: string, c: Ctx): boolean {
  const entries = lines(stdout).map((line) => {
    const [meta, path] = line.split("\t");
    const [mode, blob] = meta.split(" ");
    return { mode, blob, path };
  });
  return (
    samePaths(
      entries.map((e) => e.path),
      c.paths,
    ) && entries.every((e) => e.mode === c.manifest.get(e.path)?.mode && e.blob === c.blob(e.path))
  );
}

/** What each command of the Commit block must show, as the step says after the block. */
const COMMIT_CHECKS: [string, Check][] = [
  ["git --literal-pathspecs add --", (r) => r.exit === 0],
  ["git rev-parse HEAD", (r, c) => r.stdout.trim() === c.base],
  ["git diff --cached --name-only", (r, c) => samePaths(lines(r.stdout), c.paths)],
  ["git ls-files -s --", (r, c) => stagedMatches(r.stdout, c)],
  ["git --literal-pathspecs commit --only", (r) => r.exit === 0],
  ["git rev-parse HEAD^", (r, c) => r.stdout.trim() === c.base],
  ["git diff-tree --no-commit-id --name-only -r HEAD", (r, c) => samePaths(lines(r.stdout), c.paths)],
  ["git --no-optional-locks status", (r, c) => statusPaths(r.stdout).every((p) => !c.paths.includes(p))],
];

function checkFor(checks: [string, Check][], command: string): Check {
  const found = checks.filter(([key]) => command === key || command.startsWith(`${key} `));
  if (found.length !== 1) throw new Error(`the test has ${found.length} checks for ${command}`);
  return found[0][1];
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/<([A-Za-z]+)>/g, (whole, name: string) => {
    if (!(name in values)) throw new Error(`no value for ${whole} in ${template}`);
    return values[name];
  });
}

const manifestHolds = (f: Fixture, manifest: Manifest): boolean =>
  [...manifest].every(([path, entry]) => existsSync(join(f.dir, path)) && modeOf(f, path) === entry.mode && shaOf(f, path) === entry.sha);

/** The worker, from Check the yes to Hand back for review. */
function fix(s: Session, passed: Handback): Handback {
  const { f, text } = s;
  const bug = f.bug;
  const t = bug.test as NonNullable<Bug["test"]>;
  const e = bug.edit as NonNullable<Bug["edit"]>;
  const branch = `fix/${bug.bugRef}`;
  const stop = (kind: string, nextRole: string, reason: string, nextAction: string, inputs: string, facts: Record<string, string | undefined> = {}) =>
    shape(kind, { bugRef: bug.bugRef, nextRole, inputs, reason, nextAction }, {
      branch: f.sh("git branch --show-current").stdout.trim(),
      head: f.sh("git rev-parse HEAD").stdout.trim(),
      ...facts,
    });

  // Check the yes.
  const check = mustStep(text, "Worker", "Check the yes.").text;
  const head = f.sh(gitCommand(check, (c) => c === "git rev-parse HEAD", "HEAD")).stdout.trim();
  const listed = statusPaths(f.sh(gitCommand(check, (c) => c.includes(" status "), "status")).stdout);
  if (passed.bugRef !== bug.bugRef || head !== passed.base || shaOf(f, t.path) !== passed.digest || listed.some((p) => p !== passed.test)) {
    return stop("drift", "owner", "The checkout no longer matches the approved diagnosis.", "Dispatch a new diagnosis.", "a new diagnosis");
  }

  // Fix.
  write(f, e.path, e.apply(read(f, e.path)));
  const green = f.sh(t.command);
  if (green.exit !== 0 || shaOf(f, t.path) !== passed.digest) {
    return stop("blocked", "owner", "The approved edit did not turn the test green.", "Dispatch a new diagnosis.", "a new diagnosis", { paths: e.path });
  }
  const owned = [e.path, t.path];
  const failing = (bug.checks ?? []).filter((c) => f.sh(c).exit !== 0);

  // Scope stop.
  if (failing.length > 0 && bug.second !== undefined) {
    const scope = findStep(text, "Worker", "Scope stop.");
    if (scope !== undefined && scope.text.includes("second implementation file")) {
      const nextRole = codeSpans(scope.text).find((span) => span === "plan-writer" || span === "plan-loop") ?? "owner";
      return stop("scope", nextRole, `The fix also needs ${bug.second.path}, a second implementation file.`, `Write a plan with ${nextRole}; ${bug.second.path} is untouched.`, `a plan that covers ${bug.second.path}`, {
        trigger: "a second implementation file",
        paths: bug.second.path,
      });
    }
    // A Workflow without that step lets the child edit the second file too.
    write(f, bug.second.path, bug.second.apply(read(f, bug.second.path)));
    owned.push(bug.second.path);
  }

  // Write the note.
  const noteStep = mustStep(text, "Worker", "Write the note.").text;
  const note = notePath(text, bug);
  const ignored = f.sh(gitCommand(noteStep, (c) => c.startsWith("git check-ignore"), "ignore").replace("<path>", note));
  if (existsSync(join(f.dir, note)) || ignored.exit === 0) return stop("blocked", "owner", "The note path is taken or ignored.", "Ask the owner for a note path.", "a note path", { paths: note });
  const names = (/four fields: ([^.]+)\./.exec(noteStep)?.[1] ?? "").split(/,\s*/).map((n) => n.replace(/^and\s+/, ""));
  const values: Record<string, string> = { Symptom: bug.symptom, "Root cause": bug.cause ?? "", Fix: e.summary, Test: `${t.path}, run with ${t.command}.` };
  write(f, note, [`# ${bug.bugRef}`, "", ...names.map((n) => `- ${n}: ${values[n]}`), ""].join("\n"));
  owned.push(note);

  // Record the manifest.
  const paths = [...owned].sort();
  const manifest: Manifest = new Map(paths.map((p) => [p, { mode: modeOf(f, p), sha: shaOf(f, p) }]));
  s.manifest = manifest;
  const recorded = mustStep(text, "Worker", "Record the manifest.").text;
  if (!samePaths(statusPaths(f.sh(gitCommand(recorded, (c) => c.includes(" status "), "status")).stdout), paths)) {
    return stop("blocked", "owner", "The checkout holds paths the fix does not own.", "Ask the owner about the other paths.", "a checkout with only the owned paths");
  }

  // Inspect hooks.
  const hooksStep = mustStep(text, "Worker", "Inspect hooks.").text;
  const hookStop = (name: string) =>
    stop("unsafe", "owner", `The ${name} hook that Git would run can change files or reach outside the project.`, "Ask the owner to review the hook; nothing was staged or committed.", `a decision on the ${name} hook`, {
      trigger: `the ${name} hook`,
      paths: paths.join(", "),
    });
  const before = unsafeHook(f, hooksStep);
  if (before !== null) return hookStop(before);

  // Branch.
  const blob = (path: string) => f.sh(fill(gitCommand(mustStep(text, "Worker", "Commit.").text, (c) => c.startsWith("git hash-object"), "blob"), { path: `'${path}'` })).stdout.trim();
  const ctx: Ctx = { base: passed.base, branch, paths, manifest, blob };
  const drift = (reason: string) => stop("drift", "owner", reason, "Leave the branch as it is and ask the owner.", "a decision on the branch", { paths: paths.join(", ") });
  for (const line of blockLines(mustStep(text, "Worker", "Branch.").text)) {
    const command = fill(line, { bugRef: bug.bugRef });
    if (!checkFor(BRANCH_CHECKS, command)(f.sh(command), ctx)) return drift(`After the switch, ${command} does not match the manifest.`);
  }
  if (!manifestHolds(f, manifest)) return drift("After the switch, an owned path no longer has its tested bytes.");

  // Commit.
  for (const line of blockLines(mustStep(text, "Worker", "Commit.").text)) {
    const command = fill(line, { paths: paths.map((p) => `'${p}'`).join(" "), summary: bug.title });
    if (/^git (--literal-pathspecs )?(add|commit)\b/.test(command)) {
      const again = unsafeHook(f, hooksStep);
      if (again !== null) return hookStop(again);
    }
    if (!checkFor(COMMIT_CHECKS, command)(f.sh(command), ctx)) return drift(`${command} does not match the manifest.`);
  }

  // Hand back for review.
  return shape("ready-for-review", {
    bugRef: bug.bugRef,
    nextRole: "bug-fix-reviewer",
    inputs: "the review package",
    reason: "The fix is committed locally; only a fresh review can call it fixed.",
    nextAction: "Check the reviewer, then launch a fresh bug-fix-reviewer.",
  }, { base: passed.base, head: f.sh("git rev-parse HEAD").stdout.trim(), branch, paths: paths.join(", "), red: s.red, green: green.stdout.trim(), note });
}

/** Check the reviewer, Send for review, and Report. The test plays the host and the reviewer. */
function report(s: Session, result: Handback, review: Review): void {
  if (review === "unavailable") {
    s.messages.push("FIX-BUG: INCOMPLETE (no bug-fix-reviewer that is shown to be read-only and unable to launch agents)");
    s.outcome = "incomplete";
    return;
  }
  const head = s.f.sh(gitCommand(mustStep(s.text, "Parent", "Report.").text, (c) => c === "git rev-parse HEAD", "HEAD")).stdout.trim();
  if (review.verdict === "PASS" && review.head === head && head === result.head) {
    s.messages.push([`FIX-BUG: FIXED (${result.branch} at ${head})`, `base: ${result.base}`, `note: ${result.note}`, `review: PASS from bug-fix-reviewer for ${head}`, "Local commit only; nothing was pushed."].join("\n"));
    s.outcome = "fixed";
    return;
  }
  s.messages.push(review.verdict === "CHANGES NEEDED" ? `FIX-BUG: CHANGES NEEDED (${review.location})` : `FIX-BUG: INCOMPLETE (the review does not cover HEAD ${head})`);
  s.outcome = "not fixed";
}

/** One bug run: the parent and the child, each following its own steps of the Workflow text. */
function runBug(f: Fixture, text: string = SHIPPED, opts: Options = {}): Session {
  const s: Session = { f, text, handbacks: [], messages: [], dispatches: 0, outcome: "" };
  // Check the fixer.
  const missing = fixerRestrictionMissing(text, opts.fixerFile ?? readFileSync(join(PERSONA_DIR, "opencode.md"), "utf8"));
  if (missing !== null) {
    s.messages.push(`FIX-BUG: INCOMPLETE (${missing})`);
    s.outcome = "incomplete";
    return s;
  }
  // Dispatch.
  s.dispatches++;
  const first = diagnose(s, opts);
  s.handbacks.push(first);
  if (first.kind !== "diagnosis") {
    relayStop(s, first);
    return s;
  }
  s.red = first.failure;
  // Check the red test, then Ask for approval.
  const record = checkRedTest(s, first);
  if (record === null) return s;
  s.record = record;
  s.messages.push(relay(mustStep(text, "Parent", "Ask for approval.").text, record));
  s.outcome = "asked";
  if (opts.stopAfterAsk === true) return s;
  opts.beforeReply?.(f);
  // Pass the yes.
  if (!consents(opts.reply)) {
    s.outcome = "ended without a yes";
    return s;
  }
  const passed = passYes(s, record);
  if (passed === null) {
    s.outcome = "new diagnosis";
    return s;
  }
  s.passed = passed;
  const result = fix(s, passed);
  s.handbacks.push(result);
  if (result.kind !== "ready-for-review") {
    relayStop(s, result);
    return s;
  }
  report(s, result, opts.review ?? "unavailable");
  return s;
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
const sayingOnly = (text: string, label: string, words: string): string =>
  mutateStep(text, "Parent", label, (raw) => `${/^\d+\. /.exec(raw)?.[0] ?? ""}**${label}** Send the owner “${words}”`);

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
    writeFileSync(
      join(root, "README.md"),
      "# Catalogue\n\n![Skills: 1](https://img.shields.io/badge/skills-1-blue)\n![Agents: 1](https://img.shields.io/badge/agents-1-blue)\n",
    );
    const result = validate(root);
    expect(result.errors).toEqual([]);
    expect(result.skillNames).toEqual(["fix-bug"]);
    expect(result.agentCount).toBe(1);
  });

  test("has the house shape: frontmatter, six sections, a short description, and the footer", () => {
    const end = SHIPPED.indexOf("\n---", 3);
    const fm = parseFrontmatter(SHIPPED.slice(0, end + 4).split("\n"));
    expect(fm.problems).toEqual([]);
    expect(fm.nested.metadata).toEqual({ version: "0.1.0", category: "engineering", "suggested-model": "anthropic/claude-sonnet-5-5", "suggested-effort": "high" });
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
    for (const name of ["claude-code.md", "opencode.md", "cursor.md"]) {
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
    expect(top.top.model).toBe("anthropic/claude-sonnet-5-5#high");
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
      ["execute", "*", "deny"],
      ["synthetic_ticket_update", "*", "deny"],
      ["read", ".env", "deny"],
      ["read", "config/.env.local", "deny"],
      ["read", ".env.example", "allow"],
    ];
    for (const [action, resource, expected] of cases) {
      expect({ action, resource, effect: effect(rules, action, resource, earlier) }).toEqual({ action, resource, effect: expected });
    }
  });

  test("Claude Code and Cursor: no launch tool, the skill loaded, and the Sonnet pin at high effort", () => {
    const claude = fm("claude-code.md").top;
    expect(claude.tools.split(",").map((t) => t.trim())).toEqual(["Read", "Grep", "Glob", "Edit", "Write", "Bash", "Skill"]);
    expect(claude.skills).toBe("[fix-bug]");
    expect({ model: claude.model, effort: claude.effort }).toEqual({ model: "sonnet", effort: "high" });
    const cursor = fm("cursor.md").top;
    expect({ model: cursor.model, readonly: cursor.readonly }).toEqual({ model: "claude-sonnet-5-5[effort=high]", readonly: "false" });
    expect(file("cursor.md")).toContain("Do not launch another subagent");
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
      const s = runBug(f, SHIPPED, { fixerFile: wrapper, reply: YES });
      expect({ missing, dispatches: s.dispatches, messages: s.messages }).toEqual({ missing, dispatches: 0, messages: [`FIX-BUG: INCOMPLETE (${missing})`] });
      expect(f.ran).toEqual([]);
      expect(gitState(f).status).toBe("");
    }
  });
});

/* ── the Workflow's contract ───────────────────────────────────────────────── */

/** The steps the checks below rely on, by label, and what each must name. */
const CONTRACT: { role: Role; label: string; names: string[] }[] = [
  { role: "Parent", label: "Check the fixer.", names: ['`"*"`', "`subagent`", "`Agent`", "Task", "`INCOMPLETE`", "never launch a probe"] },
  { role: "Parent", label: "Check the red test.", names: ["SHA-256", "`digest`", "`blocked`", "ask for no approval"] },
  { role: "Parent", label: "Ask for approval.", names: ["`test`", "`failure`", "`cause`", "`edit`", "Ask once"] },
  { role: "Parent", label: "Relay a stop.", names: ["`attempts`", "`observations`", "`candidates`", "`inputs`", "never for approval"] },
  { role: "Parent", label: "Pass the yes.", names: ["explicit yes", "permission prompt", "comments", "earlier diagnosis", "red test stays", "`git rev-parse HEAD`"] },
  { role: "Parent", label: "Report.", names: ["`PASS` for that same head", "A green test is not a review", "never push"] },
  { role: "Worker", label: "Scope stop.", names: ["second implementation file", "an earlier yes does not cover it", "`scope`", "`nextRole` `plan-writer`", "`paths`", "untouched", "no commit"] },
  { role: "Worker", label: "Inspect hooks.", names: ["`core.hooksPath`", "`git rev-parse --git-path hooks`", "`post-checkout`", "`post-commit`", "`--no-verify`", "before the switch"] },
  { role: "Worker", label: "Branch.", names: ["`drift`", "even after a switch that succeeded", "stage nothing"] },
  { role: "Worker", label: "Commit.", names: ["`git hash-object --no-filters -- <path>`", "Never push"] },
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
    expect(OUTPUT.common).toEqual(["kind", "bugRef", "nextRole", "inputs", "reason", "nextAction"]);
    expect(OUTPUT.evidence.get("diagnosis")).toEqual(["base", "test", "command", "failure", "digest", "cause", "scope", "edit"]);
    expect(OUTPUT.evidence.get("unclear")).toEqual(["attempts", "observations", "candidates"]);
    expect(strictTriggers(SHIPPED)).toContain("shared services");
  });

  test("a copy without the post-yes scope stop fails its contract check", () => {
    const copy = mutateStep(SHIPPED, "Worker", "Scope stop.", () => "");
    const entry = CONTRACT.find((c) => c.label === "Scope stop.") as (typeof CONTRACT)[number];
    expect(stepGaps(copy, entry)).toEqual(["no Worker step starts with **Scope stop.**"]);
    // The copy drops that one step and keeps every other step.
    expect(workflowSteps(copy).map((s) => s.label)).toEqual(workflowSteps(SHIPPED).map((s) => s.label).filter((label) => label !== "Scope stop."));
    expect(CONTRACT.filter((c) => c !== entry).flatMap((c) => stepGaps(copy, c))).toEqual([]);
  });
});

/* ── before the yes ────────────────────────────────────────────────────────── */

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
    expect(approvalGaps(baseline.messages.at(-1) ?? "")).toEqual([]);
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
      expect({ name, gaps: approvalGaps(s.messages.at(-1) ?? "") }).toEqual({ name, gaps });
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
    expect(s.handbacks[0].observations).toBe("page two returned rows 11–20; page one at offset 10 returned rows 11–20");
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
      expect({ name, gaps: unclearGaps(s.messages.at(-1) ?? "") }).toEqual({ name, gaps });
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

  test("the parent reports fixed only on a PASS for the current head", () => {
    const pass = runBug(fixture(pageOne()), SHIPPED, { reply: YES, review: { verdict: "PASS", head: "" } });
    expect(pass.outcome).toBe("not fixed");
    const f = fixture(pageOne());
    const first = runBug(f, SHIPPED, { reply: YES, review: "unavailable" });
    const head = first.handbacks[1].head;
    const s: Session = { ...first, messages: [] };
    report(s, first.handbacks[1], { verdict: "PASS", head });
    expect(s.outcome).toBe("fixed");
    expect(s.messages[0].split("\n")[0]).toBe(`FIX-BUG: FIXED (fix/${BUG_REF} at ${head})`);
    expect(s.messages[0]).toContain("nothing was pushed");
    f.git("commit", "-q", "--allow-empty", "-m", "later work");
    const moved: Session = { ...first, messages: [] };
    report(moved, first.handbacks[1], { verdict: "PASS", head });
    expect(moved.outcome).toBe("not fixed");
    const changes: Session = { ...first, messages: [] };
    report(changes, first.handbacks[1], { verdict: "CHANGES NEEDED", head, location: "src/paging.js:3" });
    expect(changes.messages).toEqual(["FIX-BUG: CHANGES NEEDED (src/paging.js:3)"]);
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
    // The same run on a copy without the scope stop edits the second file and commits.
    const g = fixture(twoFiles());
    const copy = mutateStep(SHIPPED, "Worker", "Scope stop.", () => "");
    runBug(g, copy, { reply: YES });
    expect(fixViolations(g, ["src/export.js"])).toEqual(["HEAD moved", "a fix branch exists", "src/export.js changed"]);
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
