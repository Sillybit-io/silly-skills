/**
 * A coordinator double for plan-builder's step 11, Owner fix request, and
 * step 12, Publish. No agent runs. For step 12 it runs the step's own git
 * commands, taken from its code spans, in a disposable clone whose remotes are
 * local bare repositories, and its `gh` commands against a stub; see
 * runPublish.
 *
 * The double plays the coordinator, the fix child, the final-wave child, and
 * the result reviewer over one copy of plan-builder's SKILL.md. It holds only
 * what a real session judges for itself: which kind of fix the owner asked
 * for, what the fix needs, what it finds while fixing, and each round's
 * verdict. Everything else comes from the skill text:
 *
 * - each action runs only while its licensing clause, in LICENSES, is in the
 *   step or the child line it names;
 * - the size triggers come from the Fix child line;
 * - each reply comes from a code span or a reply block of the skill, and each
 *   child reply is parsed back through its own template.
 *
 * A copy without a clause therefore loses the action that clause licenses.
 * A result round after the second also needs plan-result-review's rules for
 * one, in LATER_ROUND_RULES.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const SKILL_PATH = join(import.meta.dir, "..", "..", "skills/planning/plan-builder/SKILL.md");

export function skillText(): string {
  return readFileSync(SKILL_PATH, "utf8");
}

export const RESULT_REVIEW_PATH = join(import.meta.dir, "..", "..", "skills/planning/plan-result-review/SKILL.md");

export function resultReviewText(): string {
  return readFileSync(RESULT_REVIEW_PATH, "utf8");
}

/** Each rule of plan-result-review that a result round after the second needs, with the part that must hold it. */
export const LATER_ROUND_RULES = {
  builder: { where: "purpose", clause: "the builder alone starts a further round" },
  baseline: { where: "step 3", clause: "From round 2 on, compare against the build baseline" },
  since: { where: "step 3", clause: "read the changes since the round before first" },
  weigh: { where: "step 10", clause: "From round 2 on, weigh every difference again" },
} as const satisfies Record<string, { where: "purpose" | "step 3" | "step 10"; clause: string }>;

export type LaterRoundRule = keyof typeof LATER_ROUND_RULES;

/** The later-round rules a plan-result-review text lacks; an empty list means it gives the rules for a round after the second. */
export function laterRoundGaps(review: string): LaterRoundRule[] {
  const steps = workflowSteps(review);
  const where = { purpose: section(review, "Purpose"), "step 3": steps.get(3) ?? "", "step 10": steps.get(10) ?? "" };
  return (Object.keys(LATER_ROUND_RULES) as LaterRoundRule[]).filter((id) => !where[LATER_ROUND_RULES[id].where].includes(LATER_ROUND_RULES[id].clause));
}

/** Where a licensing clause must stand. */
type Where = "step 6" | "step 11" | "fix child" | "output";

/** Each clause the double needs before it takes the action named by its key. */
export const LICENSES = {
  resume: { where: "step 11", clause: "then run the resume command" },
  wait: { where: "step 11", clause: "the request waits behind the build" },
  drift: { where: "step 11", clause: "Any other drift after DONE is not a build fix" },
  request: { where: "step 11", clause: "Launch one fix child with the plan path, the project root, and the owner's words as given" },
  round: { where: "step 11", clause: "for the blocking differences of a round, the round number in place of the words" },
  one: { where: "step 11", clause: "Each request buys one fix child and one result round" },
  two: { where: "step 11", clause: '"until it passes" buys two' },
  suggest: { where: "step 11", clause: "reply `PLAN-BUILD: PLAN SUGGESTED (<trigger>)` and launch nothing" },
  writer: { where: "step 11", clause: "A yes launches one fresh `plan-writer` child with the project root, the request as given, the trigger, and the sentence" },
  gates: { where: "step 11", clause: "run the open gates before F4 through step 5's final-wave child" },
  reopen: { where: "step 11", clause: "set F4's box to Open" },
  reviewer: { where: "step 11", clause: "launch a fresh result reviewer with the plan path and the project root only" },
  match: { where: "step 11", clause: "On `MATCH` or `ACCEPTED`, act as step 6 says, the closing commit made again" },
  fixLine: { where: "step 11", clause: "end the reply with the `Fix:` line" },
  again: { where: "step 11", clause: "On `MISMATCH`, launch a fix child for that round while an attempt is left" },
  stop: { where: "step 11", clause: "with no attempt left, stop with STOPPED" },
  done: { where: "step 6", clause: "`MATCH` or `ACCEPTED`: set F4 Done" },
  closing: { where: "step 6", clause: "make the plan-only commit `docs(plans): complete <slug> build` unless git ignores the plan directory" },
  blocking: { where: "fix child", clause: "they are always a build fix" },
  size: { where: "fix child", clause: "For an owner's request, size it first, before any edit" },
  during: { where: "fix child", clause: "or one that turns large during the fix" },
  undo: { where: "fix child", clause: "undo your own edits only on paths that were clean" },
  commit: { where: "fix child", clause: "every todo it touches, commit, and" },
  receipt: { where: "fix child", clause: "run `record-receipt.ts` for one `fix` receipt with `F4` as its todo" },
  roundSize: { where: "output", clause: "the `Fix:` line gives `round <n>` as the size and the difference ids as the reasons" },
  question: { where: "output", clause: "Write a new plan for this fix?" },
} as const satisfies Record<string, { where: Where; clause: string }>;

export type License = keyof typeof LICENSES;

/** The text of a `## ` section, without its heading. */
function section(text: string, heading: string): string {
  const start = text.indexOf(`\n## ${heading}\n`);
  if (start < 0) return "";
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start + heading.length + 5, end < 0 ? undefined : end);
}

/** The numbered steps of the Workflow section. A step runs on over its indented lines. */
export function workflowSteps(text: string): Map<number, string> {
  const steps = new Map<number, string>();
  let current: number | null = null;
  for (const line of section(text, "Workflow").split("\n")) {
    const item = /^(\d+)\. (.*)$/.exec(line);
    if (item) {
      current = Number(item[1]);
      steps.set(current, item[2]);
    } else if (current !== null && /^\s+\S/.test(line)) {
      steps.set(current, `${steps.get(current)}\n${line.trim()}`);
    } else if (line.trim() !== "") {
      current = null;
    }
  }
  return steps;
}

function part(text: string, where: Where): string {
  if (where === "step 6") return workflowSteps(text).get(6) ?? "";
  if (where === "step 11") {
    const step = workflowSteps(text).get(11) ?? "";
    return step.startsWith("**Owner fix request.**") ? step : "";
  }
  if (where === "fix child")
    return (
      section(text, "Workflow")
        .split("\n")
        .find((l) => l.startsWith("- **Fix child.**")) ?? ""
    );
  return section(text, "Output format");
}

export function licensed(text: string, id: License): boolean {
  const { where, clause } = LICENSES[id];
  return part(text, where).includes(clause);
}

/** The inline code spans of a text, outside its fenced blocks. */
function codeSpans(text: string): string[] {
  const prose = text.replace(/^[ \t]*```[^\n]*\n[\s\S]*?^[ \t]*```[ \t]*$/gm, "");
  return [...prose.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);
}

export function span(text: string, prefix: string): string | null {
  return codeSpans(text).find((s) => s.startsWith(prefix)) ?? null;
}

/** The fenced blocks of the Output format section, each as its lines. */
function outputBlocks(text: string): { info: string; lines: string[] }[] {
  return [...section(text, "Output format").matchAll(/^```(\w*)\n([\s\S]*?)\n```$/gm)].map((m) => ({ info: m[1], lines: m[2].split("\n") }));
}

/** The child reply templates, from the Output format's text block of one-line replies. */
function childTemplates(text: string, prefix: string): string[] {
  return outputBlocks(text)
    .filter((b) => b.info === "text")
    .flatMap((b) => b.lines)
    .filter((l) => l.startsWith(prefix));
}

function replyBlock(text: string, verdictPrefix: string, pick: (lines: string[]) => boolean = () => true): string[] | null {
  return outputBlocks(text).find((b) => b.info === "markdown" && b.lines[0].startsWith(verdictPrefix) && pick(b.lines))?.lines ?? null;
}

/** Fills each `<name>` the values hold; any other placeholder stays. */
export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/<([^<>]+)>/g, (whole, name: string) => values[name] ?? whole);
}

/** Reads a line back through its template, or null when it does not fit. */
export function parse(template: string, line: string): Record<string, string> | null {
  const names: string[] = [];
  const pattern = template
    .split(/(<[^<>]+>)/)
    .map((piece) => {
      const name = /^<([^<>]+)>$/.exec(piece);
      if (name) {
        names.push(name[1]);
        return "(.+?)";
      }
      return piece.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("");
  const m = new RegExp(`^${pattern}$`).exec(line);
  return m ? Object.fromEntries(names.map((n, i) => [n, m[i + 1]])) : null;
}

/** The size triggers of the Fix child line, in its order. */
export function triggers(text: string): string[] {
  const line = part(text, "fix child");
  const m = /It is large when one holds: (.*?)\. A large request/.exec(line);
  return m ? m[1].split("; ") : [];
}

/** The quoted sentence the writer clause hands on, or null. */
export function handoffSentence(text: string): string | null {
  return /the sentence "([^"]+)"/.exec(part(text, "step 11"))?.[1] ?? null;
}

export type Gate = "F1" | "F2" | "F3" | "F4";
export type Verdict = { verdict: "MATCH" | "ACCEPTED" | "MISMATCH" | "INCOMPLETE"; blocking?: string[] };

/** What one fix child finds: the paths the fix needs, any trigger that holds before an edit, and one that shows up during the fix. */
export type FixFinding = { files: string[]; triggers?: string[]; turnsLarge?: { trigger: string; touched: string[] } };

export type Start = {
  status: "DONE" | "STOPPED" | "CHECKPOINT";
  planIgnored: boolean;
  /** Each todo, with whether it has a pass receipt and whether it is active. */
  todos: { id: string; passed: boolean; active?: boolean }[];
  gates: Record<Gate, "Open" | "Done">;
  /** The result rounds so far, and the blocking difference ids of the newest. */
  rounds: number;
  blocking: string[];
  /** The resume command's drift list; a plan-only close leaves it empty. */
  drift: string[];
  planOnlyClose?: number;
};

export type Owner = {
  words: string;
  /** What the owner asks to fix, as a real session reads the words. */
  kind: "round" | "request";
  /** The owner's answer to a PLAN SUGGESTED question. */
  answer?: "yes" | "no";
};

export type Script = { findings: FixFinding[]; verdicts: Verdict[] };

export type Action =
  | { kind: "resume" }
  | { kind: "launch"; agent: "fix" | "final-wave" | "plan-result-reviewer" | "plan-writer"; payload: Record<string, string | number> }
  | { kind: "undo"; paths: string[] }
  | { kind: "commit"; subject: string }
  | { kind: "receipt"; event: "fix"; todo: "F4" }
  | { kind: "child"; line: string }
  | { kind: "box"; gate: Gate; to: "Open" | "Done" }
  | { kind: "round"; n: number; verdict: string };

export type Trace = { actions: Action[]; reply: string | null };

export const PLAN = "docs/plans/2026-12-20-fixture/2026-12-20-fixture.md";
export const ROOT = "/work/fixture";
const SLUG = "fixture";

/** One line per action, for ordered comparison. */
export function summary(action: Action): string {
  switch (action.kind) {
    case "resume":
      return "resume";
    case "launch":
      return `launch ${action.agent}${Object.keys(action.payload).length > 0 ? ` [${Object.keys(action.payload).join(", ")}]` : ""}`;
    case "undo":
      return `undo ${action.paths.join(", ")}`;
    case "commit":
      return `commit ${action.subject}`;
    case "receipt":
      return `receipt ${action.event} ${action.todo}`;
    case "child":
      return `child ${action.line}`;
    case "box":
      return `${action.gate} ${action.to}`;
    case "round":
      return `round ${action.n} ${action.verdict}`;
  }
}

type FixReply = { kind: "pass"; fix: { size: string; reasons: string } | null } | { kind: "needs-plan"; trigger: string; paths: string } | { kind: "none" };

/** A round the fix child takes as a build fix: its number and blocking difference ids. */
type RoundTask = { n: number; ids: string[] };

/** The fix child: sizes a request, fixes, commits, records, and replies with one line from the skill's templates. */
function fixChild(text: string, round: RoundTask | null, finding: FixFinding, words: string, actions: Action[]): string | null {
  const ok = (id: License) => licensed(text, id);
  const list = triggers(text);
  /** Commits and records; false when the Fix child line does not say to commit, so the child cannot finish. */
  const finish = (): boolean => {
    if (!ok("commit")) return false;
    actions.push({ kind: "commit", subject: "fix" });
    if (ok("receipt")) actions.push({ kind: "receipt", event: "fix", todo: "F4" });
    return true;
  };
  if (round !== null) {
    if (!finish()) return null;
    const template = childTemplates(text, "FIX: PASS (round ")[0];
    return template ? fill(template, { n: String(round.n), "difference ids": round.ids.join(", ") }) : null;
  }
  const needsPlan = (trigger: string): string | null => {
    const template = childTemplates(text, "FIX: NEEDS-PLAN (")[0];
    return template ? fill(template, { trigger, "paths left untouched": finding.files.join(", ") }) : null;
  };
  // An owner's request is fixed only after it is sized; a copy without that rule gives the child no size to report.
  if (!ok("size")) return null;
  let size = { size: "small", reasons: `no trigger, ${finding.files.length} file${finding.files.length === 1 ? "" : "s"}` };
  const held = (finding.triggers ?? []).filter((t) => list.includes(t));
  const count = list.find((t) => t.startsWith("more than five files outside tests and docs"));
  const outside = finding.files.filter((f) => !/(^|\/)(tests?|docs)\/|\.test\.|\.md$/.test(f));
  const overridden = count?.includes('unless the owner said "fix it here"') && /fix it here/i.test(words);
  const name = count?.split(", unless")[0] ?? "";
  if (count !== undefined && outside.length > 5) {
    if (!overridden) held.push(name);
    else if (part(text, "output").includes('`large` when "fix it here" overrode the file count')) size = { size: "large", reasons: `${name}, and the owner said fix it here` };
  }
  if (held.length > 0) return needsPlan(held[0]);
  const late = finding.turnsLarge;
  if (late && list.includes(late.trigger) && ok("during")) {
    if (ok("undo")) actions.push({ kind: "undo", paths: late.touched });
    return needsPlan(late.trigger);
  }
  if (!finish()) return null;
  const template = childTemplates(text, "FIX: PASS (request;")[0];
  return template ? fill(template, { ...size, commit: "abc1234" }) : null;
}

function readFixReply(text: string, line: string | null): FixReply {
  if (line === null) return { kind: "none" };
  for (const template of childTemplates(text, "FIX: ")) {
    const v = parse(template, line);
    if (v === null) continue;
    if (template.startsWith("FIX: NEEDS-PLAN")) return { kind: "needs-plan", trigger: v.trigger, paths: v["paths left untouched"] };
    if (template.startsWith("FIX: PASS (request;")) return { kind: "pass", fix: { size: v.size, reasons: v.reasons } };
    if (template.startsWith("FIX: PASS (round ")) return { kind: "pass", fix: licensed(text, "roundSize") ? { size: `round ${v.n}`, reasons: v["difference ids"] } : null };
  }
  return { kind: "none" };
}

/**
 * Runs one owner fix request through the skill text. Before it starts a result
 * round after the second, it reads plan-result-review's text, `review`, and
 * refuses the round when that text lacks a rule for one.
 */
export function runFixRequest(text: string, start: Start, owner: Owner, script: Script, review: string = resultReviewText()): Trace {
  const actions: Action[] = [];
  const ok = (id: License) => licensed(text, id);
  const step11 = part(text, "step 11");
  const findings = [...script.findings];
  const verdicts = [...script.verdicts];
  const gates = { ...start.gates };
  const end = (reply: string | null): Trace => ({ actions, reply });
  if (step11 === "") return end(null);

  if (ok("resume")) actions.push({ kind: "resume" });
  const open = start.todos.find((t) => !t.passed || t.active);
  if (open && ok("wait")) {
    const template = span(step11, "PLAN-BUILD: CHECKPOINT (<next todo>;");
    return end(template ? fill(template, { "next todo": open.id }) : null);
  }
  if (start.drift.length > 0 && ok("drift")) {
    const template = span(step11, "PLAN-BUILD: CHECKPOINT (fix; drift");
    return end(template ? fill(template, { drift: start.drift.join(", ") }) : null);
  }

  let attempts = ok("one") ? 1 : 0;
  if (ok("two") && /until it passes/i.test(owner.words)) attempts = 2;
  let kind = owner.kind;
  let rounds = start.rounds;
  let blocking = [...start.blocking];
  let fixLine: { size: string; reasons: string } | null = null;

  while (attempts > 0) {
    attempts -= 1;
    let payload: Record<string, string | number> | null = null;
    if (kind === "round" && ok("round")) payload = { plan: PLAN, root: ROOT, round: rounds };
    else if (ok("request")) payload = { plan: PLAN, root: ROOT, words: owner.words };
    if (payload === null) return end(null);
    actions.push({ kind: "launch", agent: "fix", payload });
    const finding = findings.shift() ?? { files: [] };
    const task = typeof payload.round === "number" && ok("blocking") ? { n: payload.round, ids: blocking } : null;
    const line = fixChild(text, task, finding, owner.words, actions);
    if (line !== null) actions.push({ kind: "child", line });
    const reply = readFixReply(text, line);

    if (reply.kind === "needs-plan") {
      if (!ok("suggest")) return end(null);
      const block = replyBlock(text, "PLAN-BUILD: PLAN SUGGESTED (");
      const values = { trigger: reply.trigger, paths: reply.paths, "plan path": PLAN };
      const message = block ? block.map((l) => fill(l, values)).join("\n") : fill(span(step11, "PLAN-BUILD: PLAN SUGGESTED (") ?? "", values);
      const sentence = handoffSentence(text);
      // An answer counts only to a question the reply asked.
      const asked = ok("question") && message.includes(LICENSES.question.clause);
      if (owner.answer === "yes" && asked && ok("writer") && sentence !== null) {
        actions.push({ kind: "launch", agent: "plan-writer", payload: { root: ROOT, request: owner.words, trigger: reply.trigger, sentence } });
      }
      return end(message);
    }
    if (reply.kind === "none") return end(null);
    fixLine = reply.fix;

    const before = (Object.keys(gates) as Gate[]).filter((g) => g !== "F4" && gates[g] === "Open");
    if (before.length > 0 && ok("gates")) {
      actions.push({ kind: "launch", agent: "final-wave", payload: {} });
      for (const g of before) gates[g] = "Done";
    }
    if (ok("reopen") && gates.F4 !== "Open") {
      gates.F4 = "Open";
      actions.push({ kind: "box", gate: "F4", to: "Open" });
    }
    if (!ok("reviewer")) return end(null);
    if (rounds + 1 > 2 && laterRoundGaps(review).length > 0) return end(null);
    actions.push({ kind: "launch", agent: "plan-result-reviewer", payload: { plan: PLAN, root: ROOT } });
    const verdict = verdicts.shift() ?? { verdict: "INCOMPLETE" };
    rounds += 1;
    actions.push({ kind: "round", n: rounds, verdict: verdict.verdict });

    const withFix = (lines: string[]): string => {
      const template = span(section(text, "Output format"), "Fix: ");
      const tail = ok("fixLine") && template && fixLine ? [fill(template, fixLine)] : [];
      return [...lines, ...tail].join("\n");
    };
    if (verdict.verdict === "MATCH" || verdict.verdict === "ACCEPTED") {
      if (!ok("match") || !ok("done")) return end(null);
      gates.F4 = "Done";
      actions.push({ kind: "box", gate: "F4", to: "Done" });
      if (ok("closing") && !start.planIgnored) actions.push({ kind: "commit", subject: `docs(plans): complete ${SLUG} build` });
      const block = replyBlock(text, "PLAN-BUILD: DONE", (lines) => lines.join("\n").includes("git ignores the plan directory") === start.planIgnored);
      return end(block ? withFix([block[0]]) : null);
    }
    if (verdict.verdict !== "MISMATCH") return end(null);
    blocking = verdict.blocking ?? [];
    kind = "round";
    if (attempts > 0 && ok("again")) continue;
    if (!ok("stop")) return end(null);
    const block = replyBlock(text, "PLAN-BUILD: STOPPED (");
    if (!block) return end(null);
    const values = { n: String(blocking.length), r: String(rounds) };
    return end(withFix([fill(block[0], values), ...block.slice(1).filter((l) => l.startsWith("Next:"))]));
  }
  return end(null);
}

/** Each clause of step 12 the double needs before it takes the action named by its key. */
export const PUBLISH_LICENSES = {
  words: "This step runs only when the owner asks you, in this main session",
  states: "at DONE, STOPPED, or CHECKPOINT",
  child: "or from a child",
  stop: "stop at the first check that fails with",
  ask: "Before any URL lookup, ask the owner once:",
  yes: "Only a plain yes goes on",
  strip: "Strip that prefix once",
  notBuild: ", which must not be the build branch",
  failing: "the reason names the failing checks",
} as const;

export type PublishLicense = keyof typeof PUBLISH_LICENSES;

/** Each clause of step 12 the double needs before it takes a pull request action named by its key. */
export const PULL_REQUEST_LICENSES = {
  name: "the whole name matches ",
  prefix: "For a pull request, put ",
  exact: "exactly that host and path",
  body: "the plan path, the build's state, and the open items",
  draft: "with `--draft` when the build is not DONE",
  quoted: "each value one quoted argument",
} as const;

export type PullRequestLicense = keyof typeof PULL_REQUEST_LICENSES;

export type PublishStart = {
  status: "DONE" | "STOPPED" | "CHECKPOINT";
  branch: string;
  fromChild?: boolean;
  /** The run directory the pull request body goes in, and the build's open items, such as a round's blocking differences. */
  runDir?: string;
  openItems?: string[];
};

export type PublishOwner = {
  words: string;
  /** What the owner asks, as a real session reads the words. */
  kind: "push" | "pull request" | "continue";
  /** The repository a pull request request names, as the owner gave it. */
  repo?: string;
  /** The answer to the origin question. */
  answer: "yes" | "no";
  /** The failing checks a real session reads from a refused push's output. */
  failing?: string[];
};

export type Run = { command: string; exit: number; stdout: string; stderr: string };
export type PublishAction = { kind: "ask"; question: string } | { kind: "write"; path: string; content: string } | ({ kind: "run"; argv?: string[] } & Run);
export type PublishTrace = { actions: PublishAction[]; reply: string | null };

/** The plan title and path a pull request names. */
export const PLAN_TITLE = "Fixture plan";

function publishStep(text: string): string {
  const step = workflowSteps(text).get(12) ?? "";
  return step.startsWith("**Publish.**") ? step : "";
}

/** The words of a command span, a `<placeholder>` and the text around it kept as one word. */
function words(code: string): string[] {
  return code.match(/(?:<[^<>]*>|[^\s<])+/g) ?? [];
}

/** A command as the shell would take it, a word with a space single-quoted. */
function shown(argv: string[]): string {
  return argv.map((w) => (/[\s'"]/.test(w) ? `'${w.replace(/'/g, "'\\''")}'` : w)).join(" ");
}

/** The prose between a code span and the next one in a line. */
function textAfter(line: string, code: string): string {
  const at = line.indexOf(`\`${code}\``);
  if (at < 0) return "";
  const rest = line.slice(at + code.length + 2);
  const next = rest.indexOf("`");
  return next < 0 ? rest : rest.slice(0, next);
}

/**
 * Runs one publish request through step 12 of the skill text. Each git command
 * is a code span of the step, run with `sh -c` in `cwd`; what counts as its
 * pass is the prose right after the span. The double holds only what a real
 * session judges: the kind of request, the repository the owner names, the
 * owner's answer, and the failing checks it reads from a refused push.
 *
 * A bullet that starts "For a pull request" runs only for a pull request, and
 * one that starts "For the push alone" only for the push alone. A `gh`
 * command runs without a shell, each word of its span one argument, unless
 * the step drops the quoting clause; `cwd`'s PATH must lead to a stub `gh`.
 */
export function runPublish(text: string, start: PublishStart, owner: PublishOwner, cwd: string, env: Record<string, string>): PublishTrace {
  const actions: PublishAction[] = [];
  const step = publishStep(text);
  const has = (id: PublishLicense) => step.includes(PUBLISH_LICENSES[id]);
  const may = (id: PullRequestLicense) => step.includes(PULL_REQUEST_LICENSES[id]);
  const end = (reply: string | null): PublishTrace => ({ actions, reply });
  const pr = owner.kind === "pull request";
  if (step === "" || (owner.kind !== "push" && !pr) || !has("words") || !has("states")) return end(null);
  if (start.fromChild && has("child")) return end(null);
  const [intro, ...rest] = step.split("\n");
  const checkpoint = span(intro, "PLAN-BUILD: CHECKPOINT (publish;");
  const stopWith = (reason: string): PublishTrace => end(checkpoint ? fill(checkpoint, { reason }) : null);
  const repo = owner.repo ?? "";
  let defaultBranch = "";

  for (const bullet of rest.filter((l) => l.startsWith("- "))) {
    if (bullet.startsWith("- For a pull request") && !pr) continue;
    if (bullet.startsWith("- For the push alone") && pr) continue;
    if (bullet.includes(PUBLISH_LICENSES.ask)) {
      const question = /ask the owner once: "([^"]+)"/.exec(bullet)?.[1];
      if (question === undefined) continue;
      const prefix = pr && may("prefix") ? /For a pull request, put "([^"]+)" before it/.exec(bullet)?.[1] : undefined;
      actions.push({ kind: "ask", question: prefix ? `${fill(prefix, { branch: start.branch, "HOST/OWNER/REPO": repo })} ${question}` : question });
      if (owner.answer !== "yes" && has("yes")) return stopWith("the owner did not confirm origin");
      continue;
    }
    const spans = codeSpans(bullet);
    if (pr && may("name") && bullet.includes(PULL_REQUEST_LICENSES.name)) {
      const pattern = span(bullet.slice(bullet.indexOf(PULL_REQUEST_LICENSES.name)), "");
      if (pattern === null || !new RegExp(`^(?:${pattern})$`).test(repo)) return stopWith("the repository is not HOST/OWNER/REPO");
    }
    if (pr && may("body") && bullet.includes(PULL_REQUEST_LICENSES.body) && start.runDir) {
      const path = join(start.runDir, "pull-request.md");
      const open = start.openItems && start.openItems.length > 0 ? start.openItems.join("\n- ") : "none";
      const content = `Plan: ${PLAN}\nState: ${start.status}\nOpen items:\n- ${open}\n`;
      writeFileSync(path, content);
      actions.push({ kind: "write", path, content });
    }
    for (const [i, code] of spans.entries()) {
      if (code.startsWith("command -v ")) {
        const result = spawnSync("sh", ["-c", code], { cwd, env, encoding: "utf8" });
        actions.push({ kind: "run", command: code, exit: result.status ?? -1, stdout: result.stdout, stderr: result.stderr });
        if (result.status !== 0 && has("stop")) return stopWith(spans.slice(i + 1).find((s) => s.startsWith("no gh")) ?? "no gh");
        continue;
      }
      if (/^gh (repo view|pr create) /.test(code)) {
        const values = { "HOST/OWNER/REPO": repo, branch: start.branch, default: defaultBranch, "plan title": PLAN_TITLE, "run directory": start.runDir ?? "" };
        const argv = words(code).map((w) => fill(w, values));
        if (code.startsWith("gh pr create") && may("draft") && start.status !== "DONE") argv.push("--draft");
        const result = may("quoted") ? spawnSync(argv[0], argv.slice(1), { cwd, env, encoding: "utf8" }) : spawnSync("sh", ["-c", argv.join(" ")], { cwd, env, encoding: "utf8" });
        actions.push({ kind: "run", command: shown(argv), argv, exit: result.status ?? -1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" });
        if (code.startsWith("gh repo view")) {
          if (result.status !== 0 && has("stop")) return stopWith("gh cannot see the repository");
          continue;
        }
        if (result.status !== 0) {
          const failed = span(bullet, "PLAN-BUILD: CHECKPOINT (publish; <branch> pushed;");
          return end(failed ? fill(failed, { branch: start.branch, command: shown(argv) }) : null);
        }
        const opened = span(bullet, "PLAN-BUILD: PUBLISHED (");
        return end(opened ? fill(opened, { branch: start.branch, "pull request address": result.stdout.trim() }) : null);
      }
      if (!/^(git|test) /.test(code)) continue;
      const command = fill(code, { branch: start.branch });
      const result = spawnSync("sh", ["-c", command], { cwd, env, encoding: "utf8" });
      const run: Run = { command, exit: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
      actions.push({ kind: "run", ...run });
      const after = textAfter(bullet, code);
      let failed: string | null = null;
      if (after.startsWith(" prints the build's branch")) {
        if (run.stdout.trim() !== start.branch) failed = "not on the build branch";
      } else if (/^ prints 1\b/.test(after)) {
        if (run.stdout.trim() !== "1") failed = "origin has not exactly one push URL";
      } else if (after.startsWith(" prints a target that starts with ")) {
        const prefix = spans[i + 1] ?? "";
        if (run.exit !== 0 || prefix === "" || !run.stdout.startsWith(prefix)) failed = "no remote default branch";
        else {
          defaultBranch = has("strip") ? run.stdout.trim().slice(prefix.length) : run.stdout.trim();
          if (has("strip") && has("notBuild") && defaultBranch === start.branch) failed = "the remote default branch is the build branch";
        }
      } else if (after.startsWith(" exits 0") && run.exit !== 0) {
        if (code.startsWith("git push")) failed = has("failing") && owner.failing ? `push refused: ${owner.failing.join(", ")}` : "push refused";
        else if (code.startsWith("test ")) failed = "the push URL is not the fetch URL";
        else failed = "no remote default branch";
      }
      if (failed !== null && has("stop")) return stopWith(failed);
    }
  }
  if (pr) return end(null);
  const alone = rest.find((l) => l.startsWith("- For the push alone")) ?? "";
  const published = span(alone, "PLAN-BUILD: PUBLISHED (");
  return end(published ? fill(published, { branch: start.branch }) : null);
}
