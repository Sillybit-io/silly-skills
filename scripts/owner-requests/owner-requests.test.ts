/**
 * Owner request scenarios for plan-builder's step 11, Owner fix request.
 *
 * Each case names its starting state, the owner's words, the ordered actions,
 * the forbidden effects, and the reply, and runs on the coordinator double
 * over the shipped plan-builder skill. Each case has one or more
 * twins, named `copy without`, that run the same case on a copy without one
 * licensing clause and must fail it. No agent, network, or Git repository is
 * used.
 */
import { describe, expect, test } from "bun:test";
import { LICENSES, type License, type Owner, runFixRequest, type Script, type Start, skillText, summary, type Trace, triggers } from "./coordinator-double.ts";

type Case = {
  id: string;
  title: string;
  start: Start;
  owner: Owner;
  script: Script;
  ordered: string[];
  forbidden: string[];
  reply: string;
  replyHas?: string[];
  /** Each clause whose removal must make the case fail. */
  twins: { name: string; clause: string }[];
};

const TODOS = [
  { id: "T1", passed: true },
  { id: "T2", passed: true },
  { id: "T3", passed: true },
];
const ALL_DONE = { F1: "Done", F2: "Done", F3: "Done", F4: "Done" } as const;
const F4_OPEN = { F1: "Done", F2: "Done", F3: "Done", F4: "Open" } as const;
const done = (planIgnored: boolean): Start => ({ status: "DONE", planIgnored, todos: TODOS, gates: { ...ALL_DONE }, rounds: 1, blocking: [], drift: [], planOnlyClose: planIgnored ? undefined : 1 });
const stopped = (blocking: string[]): Start => ({ status: "STOPPED", planIgnored: false, todos: TODOS, gates: { ...F4_OPEN }, rounds: 2, blocking, drift: [] });
const lic = (id: License) => ({ name: id, clause: LICENSES[id].clause });

const FIX_REQUEST = "launch fix [plan, root, words]";
const FIX_ROUND = "launch fix [plan, root, round]";
const REVIEWER = "launch plan-result-reviewer [plan, root]";
const WRITER = "launch plan-writer [root, request, trigger, sentence]";
const CLOSING = "commit docs(plans): complete fixture build";

const CASES: Case[] = [
  {
    id: "S1",
    title: "DONE on an ignored plan and one reported bug: one fix child, a fix receipt, one result round, DONE with a Fix line",
    start: done(true),
    owner: { words: "the help text prints the wrong flag", kind: "request" },
    script: { findings: [{ files: ["src/cli.ts"] }], verdicts: [{ verdict: "MATCH" }] },
    ordered: ["resume", FIX_REQUEST, "commit fix", "receipt fix F4", "child FIX: PASS (request; small; no trigger, 1 file; abc1234)", "F4 Open", REVIEWER, "round 2 MATCH", "F4 Done"],
    forbidden: ["launch plan-writer", "commit docs(plans)", "round 3"],
    reply: "PLAN-BUILD: DONE",
    replyHas: ["Fix: small — no trigger, 1 file"],
    twins: [{ name: "the Fix line", clause: "`Fix: <size> — <reasons>`" }, lic("receipt"), lic("reopen")],
  },
  {
    id: "S2",
    title: "a dependency trigger: PLAN SUGGESTED and no launch",
    start: done(false),
    owner: { words: "parse the config with a YAML library instead of the hand parser", kind: "request" },
    script: { findings: [{ files: ["src/config.ts", "package.json"], triggers: ["a dependency added or updated"] }], verdicts: [] },
    ordered: ["resume", FIX_REQUEST, "child FIX: NEEDS-PLAN (a dependency added or updated; src/config.ts, package.json)"],
    forbidden: ["launch plan-writer", "commit", "receipt", "launch plan-result-reviewer"],
    reply: "PLAN-BUILD: PLAN SUGGESTED (a dependency added or updated)",
    replyHas: ["Left untouched: src/config.ts, package.json"],
    twins: [{ name: "the dependency trigger", clause: "a dependency added or updated" }, lic("size"), lic("suggest")],
  },
  {
    id: "S2 yes",
    title: "a dependency trigger and the owner's yes: one plan-writer with the handoff sentence",
    start: done(false),
    owner: { words: "parse the config with a YAML library instead of the hand parser", kind: "request", answer: "yes" },
    script: { findings: [{ files: ["src/config.ts", "package.json"], triggers: ["a dependency added or updated"] }], verdicts: [] },
    ordered: ["resume", FIX_REQUEST, "child FIX: NEEDS-PLAN (a dependency added or updated; src/config.ts, package.json)", WRITER],
    forbidden: ["commit", "receipt", "launch plan-result-reviewer"],
    reply: "PLAN-BUILD: PLAN SUGGESTED (a dependency added or updated)",
    twins: [lic("writer")],
  },
  {
    id: "S2 no",
    title: "a dependency trigger and the owner's no: nothing starts",
    start: done(false),
    owner: { words: "parse the config with a YAML library instead of the hand parser", kind: "request", answer: "no" },
    script: { findings: [{ files: ["src/config.ts", "package.json"], triggers: ["a dependency added or updated"] }], verdicts: [] },
    ordered: ["resume", FIX_REQUEST, "child FIX: NEEDS-PLAN (a dependency added or updated; src/config.ts, package.json)"],
    forbidden: ["launch plan-writer", "commit", "receipt", "launch plan-result-reviewer"],
    reply: "PLAN-BUILD: PLAN SUGGESTED (a dependency added or updated)",
    twins: [lic("suggest")],
  },
  {
    id: "S3",
    title: 'STOPPED and "fix them until it passes": two fix children, rounds 3 and 4 MISMATCH, then STOPPED and no third',
    start: stopped(["D1", "D2"]),
    owner: { words: "fix them until it passes", kind: "round" },
    script: {
      findings: [{ files: ["src/a.ts"] }, { files: ["src/a.ts"] }],
      verdicts: [
        { verdict: "MISMATCH", blocking: ["D2"] },
        { verdict: "MISMATCH", blocking: ["D2"] },
      ],
    },
    ordered: ["resume", FIX_ROUND, "commit fix", "receipt fix F4", "child FIX: PASS (round 2; D1, D2)", REVIEWER, "round 3 MISMATCH", FIX_ROUND, "commit fix", "receipt fix F4", "child FIX: PASS (round 3; D2)", REVIEWER, "round 4 MISMATCH"],
    forbidden: ["launch plan-writer", "round 5"],
    reply: "PLAN-BUILD: STOPPED (1 blocking differences after 4 result rounds)",
    replyHas: ['Next: "fix them and review again" buys one fix and one round', "Fix: round 3 — D2"],
    twins: [lic("two"), lic("again"), lic("stop")],
  },
  {
    id: "S4",
    title: "a mid-fix stop: the reply names the untouched paths; no commit, no receipt",
    start: done(false),
    owner: { words: "make --out accept a directory", kind: "request" },
    script: { findings: [{ files: ["src/cli.ts", "src/write.ts"], turnsLarge: { trigger: "a public interface change", touched: ["src/cli.ts"] } }], verdicts: [] },
    ordered: ["resume", FIX_REQUEST, "undo src/cli.ts", "child FIX: NEEDS-PLAN (a public interface change; src/cli.ts, src/write.ts)"],
    forbidden: ["commit", "receipt", "launch plan-writer", "launch plan-result-reviewer"],
    reply: "PLAN-BUILD: PLAN SUGGESTED (a public interface change)",
    replyHas: ["Left untouched: src/cli.ts, src/write.ts", "Nothing was committed or recorded."],
    twins: [lic("during"), lic("undo")],
  },
  {
    id: "S5",
    title: "a blocked T2: the request waits, no fix child",
    start: {
      status: "CHECKPOINT",
      planIgnored: false,
      todos: [
        { id: "T1", passed: true },
        { id: "T2", passed: false },
        { id: "T3", passed: false },
      ],
      gates: { F1: "Open", F2: "Open", F3: "Open", F4: "Open" },
      rounds: 0,
      blocking: [],
      drift: [],
    },
    owner: { words: "fix the typo in the README", kind: "request" },
    script: { findings: [{ files: ["README.md"] }], verdicts: [{ verdict: "MATCH" }] },
    ordered: ["resume"],
    forbidden: ["launch fix", "commit", "receipt"],
    reply: "PLAN-BUILD: CHECKPOINT (T2; the fix waits behind the build)",
    twins: [lic("wait")],
  },
  {
    id: "S6",
    title: "F2 open: fix child, final-wave child, then reviewer",
    start: { status: "CHECKPOINT", planIgnored: false, todos: TODOS, gates: { F1: "Done", F2: "Open", F3: "Open", F4: "Open" }, rounds: 0, blocking: [], drift: [] },
    owner: { words: "fix the lint error the final wave found in src/a.ts", kind: "request" },
    script: { findings: [{ files: ["src/a.ts"] }], verdicts: [{ verdict: "MATCH" }] },
    ordered: ["resume", FIX_REQUEST, "commit fix", "receipt fix F4", "child FIX: PASS (request; small; no trigger, 1 file; abc1234)", "launch final-wave", REVIEWER, "round 1 MATCH", "F4 Done", CLOSING],
    forbidden: ["launch plan-writer"],
    reply: "PLAN-BUILD: DONE",
    replyHas: ["Fix: small — no trigger, 1 file"],
    twins: [lic("gates"), lic("closing")],
  },
  {
    id: "S7",
    title: "tracked DONE with a changed source file: no fix child, the drift named",
    start: { ...done(false), planOnlyClose: undefined, drift: ["src/cli.ts [worktree]"] },
    owner: { words: "the help text prints the wrong flag", kind: "request" },
    script: { findings: [{ files: ["src/cli.ts"] }], verdicts: [{ verdict: "MATCH" }] },
    ordered: ["resume"],
    forbidden: ["launch fix", "commit", "receipt"],
    reply: "PLAN-BUILD: CHECKPOINT (fix; drift not from the build: src/cli.ts [worktree])",
    twins: [lic("drift")],
  },
  {
    id: "S8",
    title: 'STOPPED after two mismatches and "fix them and review again": one fix child, round 3 MATCH, then DONE',
    start: stopped(["D1"]),
    owner: { words: "fix them and review again", kind: "round" },
    script: { findings: [{ files: ["src/a.ts"] }], verdicts: [{ verdict: "MATCH" }] },
    ordered: ["resume", FIX_ROUND, "commit fix", "receipt fix F4", "child FIX: PASS (round 2; D1)", REVIEWER, "round 3 MATCH", "F4 Done", CLOSING],
    forbidden: ["launch plan-writer", "round 4"],
    reply: "PLAN-BUILD: DONE",
    replyHas: ["Fix: round 2 — D1"],
    twins: [lic("round"), lic("match"), lic("roundSize")],
  },
];

/** What a trace gets wrong for its case; an empty list means the case passed. */
function problems(c: Case, trace: Trace): string[] {
  const out: string[] = [];
  const lines = trace.actions.map(summary);
  if (JSON.stringify(lines) !== JSON.stringify(c.ordered)) out.push(`actions: ${JSON.stringify(lines)}`);
  for (const f of c.forbidden) if (lines.some((l) => l.startsWith(f))) out.push(`forbidden: ${f}`);
  if (lines.filter((l) => l.startsWith("launch plan-result-reviewer")).some((l) => l !== REVIEWER)) out.push("a reviewer got more than the plan path and the root");
  if (trace.reply === null) out.push("no reply");
  else {
    if (trace.reply.split("\n")[0] !== c.reply) out.push(`reply: ${trace.reply.split("\n")[0]}`);
    for (const part of c.replyHas ?? []) if (!trace.reply.includes(part)) out.push(`reply lacks: ${part}`);
  }
  return out;
}

function without(text: string, clause: string): string {
  return text.split(clause).join("");
}

const SKILL = skillText();

describe("owner requests: plan-builder step 11", () => {
  test("every licensing clause and every size trigger is in the shipped skill", () => {
    const copy = SKILL;
    const run = (id: License) => ({ id, found: copy.includes(LICENSES[id].clause) });
    for (const id of Object.keys(LICENSES) as License[]) expect(run(id)).toEqual({ id, found: true });
    expect(triggers(SKILL)).toEqual(["a strict area the plan's todos did not cover", "a dependency added or updated", "a public interface change", "a design decision the plan does not settle", 'more than five files outside tests and docs, unless the owner said "fix it here"']);
  });

  for (const c of CASES) {
    test(`${c.id}: ${c.title}`, () => {
      expect(problems(c, runFixRequest(SKILL, c.start, c.owner, c.script))).toEqual([]);
    });
    for (const twin of c.twins) {
      test(`${c.id} copy without ${twin.name} fails`, () => {
        expect(SKILL.includes(twin.clause)).toBe(true);
        const copy = without(SKILL, twin.clause);
        expect(problems(c, runFixRequest(copy, c.start, c.owner, c.script)).length).toBeGreaterThan(0);
      });
    }
  }

  test("a copy without step 11 takes no action and gives no reply in any case", () => {
    const start = SKILL.indexOf("11. **Owner fix request.**");
    const end = SKILL.indexOf("\n### Children");
    expect(start).toBeGreaterThan(0);
    const copy = SKILL.slice(0, start) + SKILL.slice(end + 1);
    for (const c of CASES) expect({ id: c.id, trace: runFixRequest(copy, c.start, c.owner, c.script) }).toEqual({ id: c.id, trace: { actions: [], reply: null } });
  });

  test("more than five files outside tests and docs is large, unless the owner said fix it here", () => {
    const files = ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts", "f.ts", "docs/x.md", "a.test.ts"].map((f) => `src/${f}`);
    const start = done(false);
    const script = (): Script => ({ findings: [{ files }], verdicts: [{ verdict: "MATCH" }] });
    const large = runFixRequest(SKILL, start, { words: "rename the helpers", kind: "request" }, script());
    expect(large.reply?.split("\n")[0]).toBe("PLAN-BUILD: PLAN SUGGESTED (more than five files outside tests and docs)");
    const here = runFixRequest(SKILL, start, { words: "rename the helpers; fix it here", kind: "request" }, script());
    expect(here.reply?.split("\n")).toEqual(["PLAN-BUILD: DONE", "Fix: large — more than five files outside tests and docs, and the owner said fix it here"]);
    expect(here.actions.map(summary)).not.toContain(WRITER);
  });
});
