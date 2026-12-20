/**
 * A coordinator double for plan-builder's step 11, Owner fix request, and
 * step 12, Publish. No agent runs. For step 12 it runs the step's own git
 * commands, taken from its code spans, in a disposable clone whose remotes are
 * local bare repositories; see runPublish.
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
import { readFileSync } from "node:fs";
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
  receipt: { where: "fix child", clause: "run `record-receipt.ts` for one `fix` receipt with `F4` as its todo" },
  roundSize: { where: "output", clause: "the `Fix:` line gives `round <n>` as the size and the difference ids as the reasons" },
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
  const finish = (): void => {
    actions.push({ kind: "commit", subject: "fix" });
    if (ok("receipt")) actions.push({ kind: "receipt", event: "fix", todo: "F4" });
  };
  if (round !== null) {
    finish();
    const template = childTemplates(text, "FIX: PASS (round ")[0];
    return template ? fill(template, { n: String(round.n), "difference ids": round.ids.join(", ") }) : null;
  }
  const needsPlan = (trigger: string): string | null => {
    const template = childTemplates(text, "FIX: NEEDS-PLAN (")[0];
    return template ? fill(template, { trigger, "paths left untouched": finding.files.join(", ") }) : null;
  };
  let size = { size: "small", reasons: `no trigger, ${finding.files.length} file${finding.files.length === 1 ? "" : "s"}` };
  if (ok("size")) {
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
  }
  const late = finding.turnsLarge;
  if (late && list.includes(late.trigger) && ok("during")) {
    if (ok("undo")) actions.push({ kind: "undo", paths: late.touched });
    return needsPlan(late.trigger);
  }
  finish();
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
      if (owner.answer === "yes" && ok("writer") && sentence !== null) {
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

export type PublishStart = { status: "DONE" | "STOPPED" | "CHECKPOINT"; branch: string; fromChild?: boolean };

export type PublishOwner = {
  words: string;
  /** What the owner asks, as a real session reads the words. */
  kind: "push" | "continue";
  /** The answer to the origin question. */
  answer: "yes" | "no";
  /** The failing checks a real session reads from a refused push's output. */
  failing?: string[];
};

export type Run = { command: string; exit: number; stdout: string; stderr: string };
export type PublishAction = { kind: "ask"; question: string } | ({ kind: "run" } & Run);
export type PublishTrace = { actions: PublishAction[]; reply: string | null };

function publishStep(text: string): string {
  const step = workflowSteps(text).get(12) ?? "";
  return step.startsWith("**Publish.**") ? step : "";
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
 * session judges: the kind of request, the owner's answer, and the failing
 * checks it reads from a refused push.
 */
export function runPublish(text: string, start: PublishStart, owner: PublishOwner, cwd: string, env: Record<string, string>): PublishTrace {
  const actions: PublishAction[] = [];
  const step = publishStep(text);
  const has = (id: PublishLicense) => step.includes(PUBLISH_LICENSES[id]);
  const end = (reply: string | null): PublishTrace => ({ actions, reply });
  if (step === "" || owner.kind !== "push" || !has("words") || !has("states")) return end(null);
  if (start.fromChild && has("child")) return end(null);
  const [intro, ...rest] = step.split("\n");
  const checkpoint = span(intro, "PLAN-BUILD: CHECKPOINT (publish;");
  const stopWith = (reason: string): PublishTrace => end(checkpoint ? fill(checkpoint, { reason }) : null);

  for (const bullet of rest.filter((l) => l.startsWith("- "))) {
    if (bullet.includes(PUBLISH_LICENSES.ask)) {
      const question = /ask the owner once: "([^"]+)"/.exec(bullet)?.[1];
      if (question === undefined) continue;
      actions.push({ kind: "ask", question });
      if (owner.answer !== "yes" && has("yes")) return stopWith("the owner did not confirm origin");
      continue;
    }
    const spans = codeSpans(bullet);
    for (const [i, code] of spans.entries()) {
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
        else if (has("strip") && has("notBuild") && run.stdout.trim().slice(prefix.length) === start.branch) failed = "the remote default branch is the build branch";
      } else if (after.startsWith(" exits 0") && run.exit !== 0) {
        if (code.startsWith("git push")) failed = has("failing") && owner.failing ? `push refused: ${owner.failing.join(", ")}` : "push refused";
        else if (code.startsWith("test ")) failed = "the push URL is not the fetch URL";
        else failed = "no remote default branch";
      }
      if (failed !== null && has("stop")) return stopWith(failed);
    }
  }
  const published = span(step, "PLAN-BUILD: PUBLISHED (");
  return end(published ? fill(published, { branch: start.branch }) : null);
}
