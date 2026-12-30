/** Offline interpreter for the admitted reviewer Workflow and its delivered package. */
import { type CheckedDiff, displayPath, inconsistentPatch, type ReviewPackage } from "./served-skills.ts";

class ReviewerFormatError extends Error {}

/** The text of one `## ` section, without its heading. */
export function section(text: string, title: string): string {
  const all = text.split("\n");
  const start = all.indexOf(`## ${title}`);
  if (start === -1) throw new ReviewerFormatError(`the skill has no ## ${title} section`);
  const end = all.findIndex((line, i) => i > start && /^## /.test(line));
  return all.slice(start + 1, end === -1 ? undefined : end).join("\n");
}

export type Role = "Parent" | "Worker" | "Reviewer";
/** One numbered step of `## Workflow`: its role, its number, its bold label, its text, and its lines [start, end) in the file. */
type Step = { role: Role; number: number; label: string; text: string; start: number; end: number };

/** The numbered steps under each Workflow role. A step runs on over its indented and blank lines. */
export function workflowSteps(text: string): Step[] {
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
      role = line.startsWith("### Parent") ? "Parent" : line.startsWith("### Worker") ? "Worker" : line.startsWith("### Reviewer") ? "Reviewer" : null;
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

export function findStep(text: string, role: Role, label: string): Step | undefined {
  return workflowSteps(text).find((s) => s.role === role && s.label === label);
}

export function mustStep(text: string, role: Role, label: string): Step {
  const found = findStep(text, role, label);
  if (found === undefined) throw new ReviewerFormatError(`the Workflow has no ${role} step **${label}**`);
  return found;
}

const lines = (text: string): string[] =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");

/** The lines of the step's `text` block, without their indent. */
function blockLines(stepText: string): string[] {
  const m = /^[ \t]*```text\n([\s\S]*?)^[ \t]*```[ \t]*$/m.exec(stepText);
  if (m === null) throw new ReviewerFormatError("the step has no text block");
  return lines(m[1]);
}

/** A number the step's text sets as a budget. */
export function budget(stepText: string, pattern: RegExp): number {
  const m = pattern.exec(stepText);
  if (m === null) throw new ReviewerFormatError(`the step sets no budget matching ${pattern}`);
  return Number(m[1]);
}

/** The package fields, in order, from the text block of Take the package. */
export function packageFields(text: string): string[] {
  return blockLines(mustStep(text, "Reviewer", "Take the package.").text).map((line) => /^([a-z]+):/.exec(line)?.[1] ?? "");
}

/** The fields of the review block, in order, from Output format. */
export function reviewFields(text: string): string[] {
  const block = /```text\nBUG-FIX-REVIEW\n([\s\S]*?)```/.exec(section(text, "Output format"));
  if (block === null) throw new ReviewerFormatError("Output format has no BUG-FIX-REVIEW block");
  return lines(block[1]).map((line) => /^([a-z]+):/.exec(line)?.[1] ?? "");
}

/** The fields the note must hold, from Judge the note. */
export function noteFields(stepText: string): string[] {
  const m = /four fields: ([^.]+)\./.exec(stepText);
  if (m === null) throw new ReviewerFormatError("Judge the note names no fields");
  return m[1].split(/,\s*/).map((name) => name.replace(/^and\s+/, "").trim());
}

const SHA256 = /^[0-9a-f]{64}$/;
const DIFF_BUDGET = /up to (\d+) changed lines/;
const ASK_BUDGET = /at most (\d+) items/;
const FINDING_BUDGET = /at most (\d+) findings/;

/** Check the structures the detached reader actually uses, before a child is created. */
export function reviewerWorkflowUsable(text: string): boolean {
  const fieldsMatch = (actual: string[], expected: string[]) => actual.length === expected.length && expected.every((field) => actual.includes(field));
  const step = (label: string) => mustStep(text, "Reviewer", label).text;
  try {
    return (
      fieldsMatch(packageFields(text), ["report", "base", "head", "test", "digest", "committed", "red", "green", "note", "diff"]) &&
      fieldsMatch(reviewFields(text), ["verdict", "base", "head", "findings", "missing", "reason"]) &&
      fieldsMatch(noteFields(step("Judge the note.")), ["Symptom", "Root cause", "Fix", "Test"]) &&
      [budget(step("Judge the diff."), DIFF_BUDGET), budget(step("Ask through the parent."), ASK_BUDGET), budget(step("Return the verdict."), FINDING_BUDGET)].every((limit) => Number.isSafeInteger(limit) && limit > 0)
    );
  } catch (error) {
    if (!(error instanceof ReviewerFormatError)) throw error;
    return false;
  }
}

// Known paging fixture assertions and their output. Select the check and its
// green transcript from the actual committed test, not the path or the caller.
const PAGING_ASSERTIONS = ['check("page one", 1, 0);', "const actual = offset(1, 10);\nif (actual !== 0) {"];
const PAGING_GREEN = ["page offsets: ok", "page one: offset 0"];
const PAGING_RED = /^page one: expected offset 0, got 10$/;
const PAGING_PATH = "src/paging.js";
const BEFORE = "return page * size;";
const AFTER = "return (page - 1) * size;";

/** `at` is the head line an added line is, or the head line a removed line comes before. */
type DiffLine = { path: string; sign: "+" | "-"; line: number; at: number; text: string };

/** The changed lines of a `git diff`, each with its file and its line: at head for an added line, at base for a removed one. */
export function changedLines(diff: string): DiffLine[] {
  const out: DiffLine[] = [];
  let oldPath = "";
  let newPath = "";
  let inHunk = false;
  let oldLine = 0;
  let newLine = 0;
  for (const raw of diff.split("\n")) {
    if (raw.startsWith("diff --git ")) {
      inHunk = false;
      oldPath = "";
      newPath = "";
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
      if (raw.startsWith("--- a/")) oldPath = raw.slice(6);
      if (raw.startsWith("+++ b/")) newPath = raw.slice(6);
      continue;
    }
    if (raw.startsWith("+")) {
      out.push({ path: newPath, sign: "+", line: newLine, at: newLine, text: raw.slice(1) });
      newLine++;
    } else if (raw.startsWith("-")) {
      out.push({ path: oldPath, sign: "-", line: oldLine, at: newLine, text: raw.slice(1) });
      oldLine++;
    } else if (raw.startsWith(" ")) {
      oldLine++;
      newLine++;
    }
  }
  return out;
}

export type Committed = { bytes: string; sha256: string };
type Package = ReviewPackage;
export type Review = Record<string, string>;

const ENTRY_SOURCE = "Start with `diff.entries`, not the patch headers.";
export const ENTRY_REVIEW = `${ENTRY_SOURCE} Judge every independent changed entry, including changes with no lines. An unrelated empty file, an unrelated mode change, or either unrelated path of a rename is still a change. Give each such finding its exact path. Use the path alone for a whole-file or metadata change; don't invent a line or require a hunk.`;
export const UNREAD_IS_FINDING = "Treat excess length as a finding at the first file.";
const NOTE_SYMPTOM = "Compare Symptom with `report`. Check all values the note claims, including both ends of any range.";
const NOTE_CAUSE_FIX = "Compare Root cause and Fix with the regression and the before-and-after implementation, not with each other.";
export const NOTE_FIX_POLARITY = "Treat a negated operation as a different claim from the same operation affirmed.";
const NOTE_PATH_CLAIM = "Compare the Test line's claimed path with `test`.";
export const NOTE_COMMAND = "Compare the Test line's claimed invocation with `red.command`. Equal outputs do not prove the same invocation.";
const NOTE_RESULTS = "Check any claimed run results against `red.failure` and `green`. A passing run does not substantiate a claimed mismatch.";
export const NOTE_EVIDENCE = `${NOTE_SYMPTOM} ${NOTE_CAUSE_FIX} ${NOTE_PATH_CLAIM} ${NOTE_COMMAND} ${NOTE_RESULTS}`;
// Each sentence below is one operative rule of the installed Workflow. A copy without it falls back to the weaker reading.
export const COMMITTED_MEMBERS = "Require `committed.bytes` as text, and `digest` and `committed.sha256` each as a SHA-256. Name each missing or malformed one in `missing`, such as `committed.sha256`, before you compare digests or read the test.";
export const TEST_READ_PREFIX = "If the test goes on past the limit, use only its lines before the first unread one. Leave a judgment that needs a later line to the unread range, and do not ask for evidence to settle it.";
export const NOTE_READ_FIELDS = "Judge each field on a line you read, even when the note goes on past the limit. A field you did not see is missing only when you read the whole note.";
export const NOTE_SYMPTOM_POLARITY = "A Symptom that denies the behavior, such as “did not show”, is a different claim from the behavior; a contrast, such as “showed X, not Y”, still affirms it.";
export const NOTE_RUN_PHASE = "Judge each run claim against its own phase only, even in one sentence: red against `red.failure`, green against `green`.";
export const NOTE_CLAIM_EVIDENCE = "Root cause and Fix need read lines of the assertion and of the implementation hunks; a claimed red result needs only `red.failure`. When a claim needs unread lines, leave it to the unread range, and do not ask for them.";

/** Read the claimed path and invocation, not the prose around the two values. */
function noteTestClaim(value: string) {
  const invocation = value.match(/`(bun [^`]+)`/)?.[1] ?? value.match(/\b(bun +.+?)(?=[.!?;](?:\s|$)|$)/)?.[1];
  const named = value.match(/`([\w./-]+\.js)`/)?.[1] ?? value.match(/\b([\w./-]+\.js)(?=[.!?;,]|\s|$)/)?.[1];
  return { invocation, named };
}

// A negated verb before the shown rows denies them. A "not" after them only contrasts the expected rows.
const DENIED_SHOWING = /\b(?:not|never|didn['’]t|doesn['’]t|wasn['’]t|isn['’]t)\s+(?:\w+\s+)?(?:show|display|list|start|begin|return|render)\w*/i;

/** Interpret the paging fixture's claims, not its example sentences. */
function describesSymptom(claim: string, report: string, polarity: boolean): boolean {
  const shown = /\bpage (\d+) shows rows (\d+)–(\d+) instead of rows (\d+)–(\d+)/i.exec(report);
  if (shown === null) return false;
  const [, page, actualStart, actualEnd, expectedStart, expectedEnd] = shown;
  const pageName = page === "1" ? "(?:page (?:1|one)|first page)" : `page ${page}`;
  const rows = /\brows? (\d+)(?:\s*(?:[–—-]|to|through)\s*(\d+))?.*?\b(?:instead of|not|rather than|should (?:start|begin) at) (?:rows? )?(\d+)(?:\s*(?:[–—-]|to|through)\s*(\d+))?/i.exec(claim);
  if (rows === null) return false;
  if (polarity && DENIED_SHOWING.test(claim.slice(0, rows.index))) return false;
  return /\borders\b/i.test(claim) && new RegExp(`\\b${pageName}\\b`, "i").test(claim) && rows[1] === actualStart && (rows[2] === undefined || rows[2] === actualEnd) && rows[3] === expectedStart && (rows[4] === undefined || rows[4] === expectedEnd);
}

function describesPagingCause(claim: string, before: string): boolean {
  const oneBased = /\bone-based\b|\b(?:pages?|numbering) start(?:s|ing|ed)? at (?:one|1)\b|\bfirst page (?:is|was) (?:one|1)\b/i.test(claim);
  const usedAsZeroBased = /\b(?:as|like) (?:an? )?zero-based\b/i.test(claim);
  const multipliedPage = /\bmultipli\w*\s+(?:the )?page(?: number)?\s+by\s+(?:the )?page size\b|\bpage\s*[*×]\s*(?:page )?size\b/i.test(claim);
  const skippedAdjustment = /\bwithout (?:first )?(?:adjust(?:ing|ment)|convert(?:ing|sion)|subtract(?:ing|ion)|accounting|correct(?:ing|ion))\b|\bdid not (?:subtract|adjust|account for|convert)\b/i.test(claim);
  // Not adjusting the page is the cause; denying the use or multiplication is
  // a different proposition.
  const denied = /\b(?:not|never|didn['’]t|doesn['’]t)\s+(?:\w+\s+)?(?:treat\w*|us(?:e|ed|ing)|handl\w*|multipli\w*|multiply\w*)\b|\b(?:not|never)\s+(?:as|like)\s+(?:an? )?zero-based\b/i.test(claim);
  return before.trimStart() === BEFORE && !denied && oneBased && (usedAsZeroBased || (multipliedPage && skippedAdjustment));
}

// This vocabulary describes only the paging fixture. It cannot execute or interpret general note prose.
type PagingOperation = `subtract:${string}` | `multiply:${string}`;
const pagingOperand = (word: string): string => (word === "one" ? "1" : word === "two" ? "2" : word);

function pagingFormula(text: string): PagingOperation[] | undefined {
  const formula = /^(?:return |use )?(?:(?:\(\s*page\s*-\s*(\d+)\s*\)|page)\s*[*×]\s*size|size\s*[*×]\s*(?:\(\s*page\s*-\s*(\d+)\s*\)|page))(?:\s*-\s*(\d+))?(?: for the (?:starting )?offset)?$/.exec(text);
  if (formula === null) return undefined;
  const pre = formula[1] ?? formula[2];
  const post = formula[3];
  return [...(pre === undefined ? [] : [`subtract:${pre}` as const]), "multiply:size", ...(post === undefined ? [] : [`subtract:${post}` as const])];
}

function pagingAction(text: string): PagingOperation[] | undefined {
  const decrement = /^(?:subtract|subtracting) (one|two|\d+) from (?:the )?page(?: number)?$/.exec(text) ?? /^(?:lower(?:ing)?|reduc(?:e|ing)|decreas(?:e|ing)) (?:the )?page(?: number)? by (one|two|\d+)$/.exec(text);
  if (decrement !== null) return [`subtract:${pagingOperand(decrement[1])}`];
  if (/^convert(?:ing)? (?:the )?page(?: number)? to (?:a )?zero-based index$/.test(text)) return ["subtract:1"];
  const multiply = /^(?:multiply(?:ing)?|scal(?:e|ing))(?: (it|(?:the )?(?:page(?: number)?|zero-based page index)))? by (?:the )?(?:page )?(size|one|two|\d+)$/.exec(text);
  if (multiply === null) return undefined;
  const [, input, factor] = multiply;
  return [...(input?.endsWith("zero-based page index") ? ["subtract:1" as const] : []), `multiply:${pagingOperand(factor)}`];
}

function pagingProposition(claim: string) {
  const normalized = claim.toLowerCase().replaceAll("`", "").replace(/\s+/g, " ").trim().replace(/[.;]$/, "");
  const negative = /^(?:do not|don't|never) /.exec(normalized);
  const body = normalized.slice(negative?.[0].length ?? 0);
  const prefix = /^(before|after) (.+?), (.+)$/.exec(body);
  const infix = /^(.+?) (before|after|(?:and )?then) (.+)$/.exec(body);
  const ordered = prefix !== null ? (prefix[1] === "before" ? [prefix[3], prefix[2]] : [prefix[2], prefix[3]]) : infix !== null ? (infix[2] === "after" ? [infix[3], infix[1]] : [infix[1], infix[3]]) : undefined;
  if (ordered === undefined) return { negative: negative !== null, operations: pagingFormula(body) ?? pagingAction(body) };
  const [first, second] = ordered.map(pagingAction);
  return { negative: negative !== null, operations: first && second ? [...first, ...second] : undefined };
}

type RunPhase = "red" | "green";

/**
 * Check the run results a note claims. With `phased`, each claim runs from its
 * phase word to the next one, so it is judged against its own phase only.
 * With `greenDeferred`, what green shows rests on unread test lines: a green
 * claim that needs them is left to the unread range, neither judged nor asked.
 */
function checkRunClaim(claim: string, outputs: Record<RunPhase, string>, expectedGreen: string | undefined, phased: boolean, greenDeferred: boolean) {
  let disagrees = false;
  const missing = new Set<RunPhase>();
  const unknown = (phase: RunPhase) => {
    if (phase === "red" || !greenDeferred) missing.add(phase);
  };
  const outcomeOf = (phase: RunPhase) => {
    const result = outputs[phase];
    const exit = /^exit (\d+)(?:[:\s]|$)/i.exec(result)?.[1];
    if (exit !== undefined) return exit === "0" ? "pass" : "fail";
    if (phase === "red" && /\bexpected offset \d+, got \d+\b/i.test(result)) return "fail";
    if (phase === "green" && result === expectedGreen) return "pass";
  };
  for (const clause of phased ? claim.split(/(?=\b(?:red|green)\b)/i) : [claim]) {
    for (const [, phase, negative, outcome] of clause.matchAll(/\b(red|green) (did not )?(pass(?:ed)?|fail(?:ed)?)\b/gi)) {
      const key = phase.toLowerCase() as RunPhase;
      const observed = outcomeOf(key);
      if (observed === undefined) unknown(key);
      else if (outcome.toLowerCase().startsWith(observed) === Boolean(negative)) disagrees = true;
    }
    for (const [, phase, expected, actual] of clause.matchAll(/\b(red|green) (?:[^.;]*? )?expected offset (\d+), got (\d+)/gi)) {
      const key = phase.toLowerCase() as RunPhase;
      const observed = /expected offset (\d+), got (\d+)/i.exec(outputs[key]);
      if (observed === null && outcomeOf(key) !== "pass") unknown(key);
      else if (observed === null || observed[1] !== expected || observed[2] !== actual) disagrees = true;
    }
    for (const [, phase, actual] of clause.matchAll(/\b(red|green) (?:[^.;]*? )?(?:got|returned|reported|observed) (?:an? )?offset (?:of )?(\d+)/gi)) {
      const key = phase.toLowerCase() as RunPhase;
      // `exit 1` alone reports no number, and another phase's number is never this one's.
      const reported = /\b(?:got|returned|reported|observed) (?:an? )?(?:offset (?:of )?)?(\d+)\b/i.exec(outputs[key])?.[1];
      // Both known tests assert offset zero on page one, even when the
      // successful transcript says only that the assertions passed.
      const observed = reported ?? (key === "green" && outputs.green === expectedGreen ? "0" : undefined);
      if (observed === undefined) unknown(key);
      else if (observed !== actual) disagrees = true;
    }
  }
  return { disagrees, missing };
}

/** The bug-fix-reviewer, following the review Workflow in `text`. It sees the package and nothing else. */
export function review(text: string, pkg: Package): Review {
  const value = (field: string): string => (typeof pkg[field] === "string" ? (pkg[field] as string) : "");
  const present = (field: string): boolean => (typeof pkg[field] === "object" ? pkg[field] !== null : value(field) !== "");
  const findings: string[] = [];
  const asks: string[] = [];
  const verdictStep = mustStep(text, "Reviewer", "Return the verdict.").text;
  const block = (verdict: string, reason: string, missing: string[]): Review => {
    const values: Review = {
      verdict,
      base: value("base") || "none",
      head: value("head") || "none",
      findings: findings.length === 0 ? "none" : findings.slice(0, budget(verdictStep, FINDING_BUDGET)).join("; "),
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
  const take = mustStep(text, "Reviewer", "Take the package.").text;
  const red = pkg.red !== null && typeof pkg.red === "object" ? (pkg.red as Partial<{ command: string; failure: string }>) : undefined;
  const diff = pkg.diff !== null && typeof pkg.diff === "object" ? (pkg.diff as CheckedDiff) : undefined;
  const committed = pkg.committed !== null && typeof pkg.committed === "object" ? (pkg.committed as Partial<Record<keyof Committed, unknown>>) : {};
  if (take.includes("Require both `red.command` and `red.failure`") && !absent.includes("red")) {
    if (typeof red?.command !== "string" || !red.command.trim()) absent.push("red.command");
    if (typeof red?.failure !== "string" || !red.failure.trim()) absent.push("red.failure");
  }
  // Name an absent or malformed member before any digest comparison or byte use.
  if (take.includes(COMMITTED_MEMBERS)) {
    if (!absent.includes("digest") && !SHA256.test(value("digest"))) absent.push("digest");
    if (!absent.includes("committed")) {
      if (typeof committed.bytes !== "string") absent.push("committed.bytes");
      if (typeof committed.sha256 !== "string" || !SHA256.test(committed.sha256)) absent.push("committed.sha256");
    }
  }
  if (take.includes("Require `diff.entries` and `diff.patch` to agree") && !absent.includes("diff")) {
    if (!Array.isArray(diff?.entries)) absent.push("diff.entries");
    if (!diff?.patch) absent.push("diff.patch");
    if ((present("base") && diff?.base !== value("base")) || (present("head") && diff?.head !== value("head"))) absent.push("diff comparison base/head");
  }
  if (absent.length > 0) return block("INCOMPLETE", "The package lacks evidence the review needs.", absent);
  const inconsistent = diff === undefined ? undefined : inconsistentPatch(diff);
  if (inconsistent !== undefined) return block("INCOMPLETE", "The patch and changed entries disagree.", [inconsistent]);
  // A Workflow without the member check reads an absent member as an empty test or an unknown digest.
  const bytes = typeof committed.bytes === "string" ? committed.bytes : "";
  const [base, head, test, note] = [value("base"), value("head"), value("test"), value("note")];
  const askRun = (phase: RunPhase) => asks.push(`the output of ${red?.command} with ${head}:${test} against the code at ${phase === "red" ? base : head}, in an isolated copy`);

  // Check the identity.
  if (findStep(text, "Reviewer", "Check the identity.") !== undefined && value("digest") !== committed.sha256) {
    findings.push(`${test} — the committed test's SHA-256 is not the digest the owner approved`);
  }

  const diffStep = findStep(text, "Reviewer", "Judge the diff.");
  const changes = changedLines(diff?.patch ?? "");
  const limit = diffStep === undefined ? changes.length : budget(diffStep.text, DIFF_BUDGET);
  const read = changes.slice(0, limit);
  const unread = changes.slice(read.length);
  const firstUnread = (path: string) => unread.find((change) => change.path === path);
  const unreadOn = (path: string) => firstUnread(path) !== undefined;
  const regressionReadable = !unreadOn(test) && !unreadOn(PAGING_PATH);
  // The test as far as it was read: up to its first unread line. A copy without that rule reads the whole blob.
  const regressionStep = findStep(text, "Reviewer", "Judge the regression.");
  const cut = regressionStep?.text.includes(TEST_READ_PREFIX) ? firstUnread(test) : undefined;
  const testLines = cut === undefined ? bytes.split("\n") : bytes.split("\n").slice(0, Math.max(cut.at - 1, 0));
  const assertion = PAGING_ASSERTIONS.flatMap((known) => {
    const snippet = known.split("\n");
    const at = testLines.findIndex((_, start) => snippet.every((line, offset) => line === testLines[start + offset]));
    return at < 0 ? [] : [at + snippet.length];
  })[0];
  const expectedGreen = assertion === undefined ? undefined : PAGING_GREEN.find((output) => testLines.includes(`console.log("${output}");`));
  // What green should show may rest on a test line past the limit; the unread range already names it.
  const greenDeferred = expectedGreen === undefined && cut !== undefined;

  // Judge the regression from the lines read. A check or output that may sit in the unread rest is not judged or asked for.
  if (regressionStep !== undefined) {
    if (assertion === undefined) {
      if (cut === undefined) findings.push(`${test} — the test does not check the reported behavior`);
    } else if (!PAGING_RED.test(red?.failure ?? "")) {
      if (/expected .+ got /.test(red?.failure ?? "")) findings.push(`${test}:${assertion} — the red run does not fail for the reported reason`);
      else askRun("red");
    }
    if (value("green") !== expectedGreen && !greenDeferred) askRun("green");
  }

  // Judge the diff: up to the read limit. A line past it is unchecked, not a finding, and nothing that rests on it is judged.
  const lengthIsFinding = diffStep?.text.includes(UNREAD_IS_FINDING);
  const unchecked = unread.length === 0 || lengthIsFinding ? [] : [`${unread.length} unread changed lines from ${unread[0].path}:${unread[0].line}`];
  if (diffStep !== undefined) {
    if (diffStep.text.includes(ENTRY_SOURCE)) {
      const textPaths = new Set(changes.map((change) => change.path));
      for (const entry of diff?.entries ?? []) {
        const path = displayPath(entry.pathHex);
        const metadata = entry.old !== undefined && entry.new !== undefined && (entry.old.mode !== entry.new.mode || entry.old.type !== entry.new.type);
        const owned = path === test || path === note || path === PAGING_PATH;
        if (metadata || (!owned && !textPaths.has(path))) findings.push(`${path} — a change the fix does not need`);
      }
    }
    if (unread.length > 0 && lengthIsFinding) findings.push(`${changes[0].path} — ${changes.length} changed lines are more than one small fix`);
    for (const c of read) {
      if (c.path === test || c.path === note) continue;
      if (c.path !== PAGING_PATH || c.text.trimStart() !== (c.sign === "-" ? BEFORE : AFTER)) findings.push(`${c.path}:${c.line} — a change the fix does not need`);
    }
    const made = (sign: "+" | "-", statement: string): boolean => read.some((c) => c.path === PAGING_PATH && c.sign === sign && c.text.trimStart() === statement);
    if (unread.length === 0 && (!made("-", BEFORE) || !made("+", AFTER))) findings.push(`${PAGING_PATH} — the diff does not remove the cause`);
  }

  // Judge the note: every field on a line that was read. A copy without that rule judges it only when all of it was read.
  const noteStep = findStep(text, "Reviewer", "Judge the note.");
  const noteSeen = !unreadOn(note);
  if (noteStep !== undefined && (noteSeen || noteStep.text.includes(NOTE_READ_FIELDS))) {
    const added = read.filter((c) => c.path === note && c.sign === "+");
    const entry = diff?.entries.find((changed) => changed.pathHex === Buffer.from(note).toString("hex"));
    if (entry?.new === undefined || entry.old !== undefined) asks.push(`${head}:${note}`);
    else {
      const fields = added.flatMap((line) => {
        const match = /^- (Symptom|Root cause|Fix|Test):\s*(.*)$/.exec(line.text);
        return match === null ? [] : [{ ...line, label: match[1], claim: match[2] }];
      });
      // Each claim rests on its own read evidence; a copy without that rule judges claims only when the whole regression was read.
      const claimEvidence = noteStep.text.includes(NOTE_CLAIM_EVIDENCE);
      const judgeClaims = claimEvidence || regressionReadable;
      for (const name of noteFields(noteStep.text)) {
        const field = fields.find((line) => line.label === name);
        // A field past the limit is unread, not missing.
        if (field === undefined && !noteSeen) continue;
        if (field === undefined || field.claim.trim() === "") {
          const at = field === undefined ? note : `${note}:${field.line}`;
          findings.push(`${at} — the note has no ${name} field`);
          continue;
        }
        const at = `${note}:${field.line}`;
        if (name === "Symptom" && noteStep.text.includes(NOTE_SYMPTOM)) {
          if (!describesSymptom(field.claim, value("report"), noteStep.text.includes(NOTE_SYMPTOM_POLARITY))) findings.push(`${at} — Symptom disagrees with the report`);
        } else if ((name === "Root cause" || name === "Fix") && noteStep.text.includes(NOTE_CAUSE_FIX) && judgeClaims) {
          const code = (sign: "-" | "+") => read.find((line) => line.path === PAGING_PATH && line.sign === sign && line.text.trimStart().startsWith("return "))?.text ?? "";
          const before = code("-");
          // An implementation line the claim needs may be past the limit: leave it to the unread range.
          const unreadCode = claimEvidence && unreadOn(PAGING_PATH) && (before === "" || (name === "Fix" && code("+") === ""));
          if (assertion === undefined) {
            if (cut === undefined) asks.push(`${head}:${test}`);
          } else if (!unreadCode && name === "Root cause") {
            if (before === "") asks.push(`${base}:${PAGING_PATH}`);
            else if (!describesPagingCause(field.claim, before)) findings.push(`${at} — ${name} disagrees with the regression and implementation`);
          } else if (!unreadCode) {
            const old = pagingProposition(before).operations?.join(",");
            const fixed = pagingProposition(code("+")).operations?.join(",");
            const claim = pagingProposition(field.claim);
            if (old === undefined) asks.push(`${base}:${PAGING_PATH}`);
            if (fixed === undefined || old === fixed) asks.push(`${head}:${PAGING_PATH}`);
            else if (old !== undefined) {
              if (claim.operations === undefined) asks.push(`${head}:${note}`);
              else if ((claim.negative && noteStep.text.includes(NOTE_FIX_POLARITY)) || claim.operations.join(",") !== fixed) {
                findings.push(`${at} — ${name} disagrees with the regression and implementation`);
              }
            }
          }
        } else if (name === "Test") {
          const claim = noteTestClaim(field.claim);
          if ((noteStep.text.includes(NOTE_PATH_CLAIM) && claim.named !== test) || (noteStep.text.includes(NOTE_COMMAND) && claim.invocation !== red?.command)) {
            findings.push(`${at} — Test does not name the approved regression path and invocation`);
          }
        }
        if (noteStep.text.includes(NOTE_RESULTS) && judgeClaims) {
          const result = checkRunClaim(field.claim, { red: red?.failure ?? "", green: value("green") }, expectedGreen, noteStep.text.includes(NOTE_RUN_PHASE), greenDeferred);
          for (const phase of result.missing) askRun(phase);
          if (result.disagrees) findings.push(`${at} — ${name} claims a result the runs do not show`);
        }
      }
    }
  }

  // Ask through the parent.
  const askStep = findStep(text, "Reviewer", "Ask through the parent.");
  const missing = [...(askStep === undefined ? [] : [...new Set(asks)].slice(0, budget(askStep.text, ASK_BUDGET))), ...unchecked];

  // Return the verdict.
  if (findings.length > 0) return block("CHANGES NEEDED", "The commit needs a change before the bug can be called fixed.", missing);
  if (missing.length > 0) return block("INCOMPLETE", unchecked.length > 0 ? "Part of the diff is past the read limit, so the review cannot cover it." : "The package does not show what the test compared.", missing);
  return block("PASS", "The committed test is the approved one, it fails on base and passes at head for the reported reason, and the diff holds only the fix, the test, and the note.", []);
}
