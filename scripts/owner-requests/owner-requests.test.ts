/**
 * Owner request scenarios for plan-builder's step 11, Owner fix request, and
 * step 12, Publish, and for the size rule in plan-writer's step 1 (W1), run
 * on the writer double.
 *
 * Each case names its starting state, the owner's words, the ordered actions,
 * the forbidden effects, and the reply, and runs on the coordinator double
 * over the shipped plan-builder skill. Each case has one or more
 * twins, named `copy without`, that run the same case on a copy without one
 * licensing clause and must fail it. S3 and S8 also have twins on a
 * plan-result-review copy without one of its rules for a round after the
 * second, since the double starts such a round only under them. The step 11 cases use no agent, network,
 * or Git repository. The step 12 cases run the step's own git commands in a
 * disposable clone whose remotes are local bare repositories, under
 * `GIT_ALLOW_PROTOCOL=file:fake`, so no network transport can run, and with a
 * stub `gh` that records any call. The P cases push alone; the R cases open a
 * pull request through the stub, whose default host is github.com.
 *
 * The `guides` tests check that docs/planning.md, docs/personas.md, and the
 * plan-builder row of README.md state each fact these cases show, and that a
 * copy of a guide without one fact is reported.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  handoffSentence,
  LATER_ROUND_RULES,
  type LaterRoundRule,
  LICENSES,
  type License,
  laterRoundGaps,
  type Owner,
  PLAN,
  PLAN_TITLE,
  PUBLISH_LICENSES,
  PULL_REQUEST_LICENSES,
  type PublishAction,
  type PublishLicense,
  type PublishOwner,
  type PublishStart,
  type PublishTrace,
  type PullRequestLicense,
  resultReviewText,
  runFixRequest,
  runPublish,
  type Script,
  type Start,
  skillText,
  summary,
  type Trace,
  triggers,
} from "./coordinator-double.ts";
import { type FixRequest, sizeFix, WRITER_LICENSES, writerConditions, writerText } from "./writer-double.ts";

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
  /** Each clause whose removal must make the case fail; `review` names a clause of plan-result-review. */
  twins: { name: string; clause: string; in?: "review" }[];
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
/** A twin without one later-round rule of plan-result-review. */
const later = (id: LaterRoundRule) => ({ name: `the later-round rule ${id}`, clause: LATER_ROUND_RULES[id].clause, in: "review" as const });
const LATER_TWINS = (Object.keys(LATER_ROUND_RULES) as LaterRoundRule[]).map(later);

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
    twins: [{ name: "the Fix line", clause: "`Fix: <size> — <reasons>`" }, lic("size"), lic("commit"), lic("receipt"), lic("reopen")],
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
    replyHas: ["Left untouched: src/config.ts, package.json", "Write a new plan for this fix?"],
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
    replyHas: ["Write a new plan for this fix?"],
    twins: [lic("question"), lic("writer")],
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
    twins: [lic("two"), lic("again"), lic("stop"), ...LATER_TWINS],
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
    twins: [{ name: "`FIX: NEEDS-PLAN`", clause: "FIX: NEEDS-PLAN" }, lic("during"), lic("undo")],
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
    twins: [lic("round"), lic("commit"), lic("match"), lic("roundSize"), ...LATER_TWINS],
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
const REVIEW = resultReviewText();

describe("owner requests: plan-builder step 11", () => {
  test("plan-result-review gives the rules for a round after the second", () => {
    expect(laterRoundGaps(REVIEW)).toEqual([]);
  });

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
        const source = twin.in === "review" ? REVIEW : SKILL;
        expect(source.includes(twin.clause)).toBe(true);
        const copy = without(source, twin.clause);
        const trace = twin.in === "review" ? runFixRequest(SKILL, c.start, c.owner, c.script, copy) : runFixRequest(copy, c.start, c.owner, c.script, REVIEW);
        expect(problems(c, trace).length).toBeGreaterThan(0);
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

describe("owner requests: plan-writer step 1", () => {
  const WRITER_SKILL = writerText();
  const SENTENCE = "The owner said yes to a new plan for this fix.";
  const TWO_FILES = ["src/cli.ts", "src/flags.ts"];
  const withYes: FixRequest = { files: TWO_FILES, sentence: SENTENCE };
  const withoutYes: FixRequest = { files: TWO_FILES };
  const consentRule = `${WRITER_LICENSES.consent}"${SENTENCE}" is planned whatever its size.`;
  const sizeRule = `${WRITER_LICENSES.size}${writerConditions(WRITER_SKILL).join("; ")}.`;
  const trivialReply = { tier: "trivial", reply: "trivial: a fix that meets no size condition, 2 files" };

  test("W1: plan-builder hands on the sentence that step 1 names", () => {
    expect(handoffSentence(SKILL)).toBe(SENTENCE);
    expect(WRITER_SKILL.includes(consentRule)).toBe(true);
    expect(WRITER_SKILL.includes(sizeRule)).toBe(true);
  });

  test("W1: a fix across two implementation files with the owner's yes gets tier standard and no trivial reply", () => {
    expect(sizeFix(WRITER_SKILL, SKILL, withYes)).toEqual({ tier: "standard", reply: null });
  });

  test("W1: the same fix without the owner's yes gets trivial: <reason>", () => {
    expect(sizeFix(WRITER_SKILL, SKILL, withoutYes)).toEqual(trivialReply);
  });

  test("W1: a fix with a size condition is not trivial", () => {
    expect(sizeFix(WRITER_SKILL, SKILL, { files: TWO_FILES, conditions: ["a public interface change"] })).toEqual({ tier: "standard", reply: null });
  });

  test("W1 copy without the consent rule fails", () => {
    expect(sizeFix(without(WRITER_SKILL, consentRule), SKILL, withYes)).not.toEqual({ tier: "standard", reply: null });
  });

  test("W1 copy without the size rule fails", () => {
    expect(sizeFix(without(WRITER_SKILL, sizeRule), SKILL, withoutYes)).not.toEqual(trivialReply);
  });
});

/** The step 12 commands, as the plan names them; the double takes them from the skill's code spans. */
const BRANCH_CMD = "git branch --show-current";
const COUNT_CMD = "git remote get-url --push --all origin 2>/dev/null | wc -l";
const SAME_CMD = 'test "$(git remote get-url origin 2>/dev/null)" = "$(git remote get-url --push origin 2>/dev/null)"';
const SET_HEAD_CMD = "git remote set-head origin --auto";
const SYMREF_CMD = "git symbolic-ref --quiet refs/remotes/origin/HEAD";
const pushCmd = (branch: string) => `git push --no-follow-tags --no-recurse-submodules -u origin refs/heads/${branch}:refs/heads/${branch}`;
const fullRun = (branch: string) => [`run ${BRANCH_CMD}`, "ask", `run ${COUNT_CMD}`, `run ${SAME_CMD}`, `run ${SET_HEAD_CMD}`, `run ${SYMREF_CMD}`, `run ${pushCmd(branch)}`];
const published = (branch: string) => `PLAN-BUILD: PUBLISHED (${branch}; pushed, no pull request)`;
const BUILD = "feat/publish";
const PUSH: PublishOwner = { words: "push the branch", kind: "push", answer: "yes" };

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

type Fixture = { root: string; clone: string; remote: string; env: Record<string, string>; ghLog: string };

/**
 * A stub `gh` whose default host is github.com. It records each call's
 * arguments, one call per line, each argument ended by a unit separator.
 * `repo view` prints the name without its host; `pr create` prints the pull
 * request address on the repository's host. GH_FAIL_VIEW and GH_FAIL_CREATE
 * make those fail. It contacts nothing.
 */
const GH_STUB = `#!/bin/sh
printf '%s\\037' "$@" >> "$GH_LOG"
printf '\\n' >> "$GH_LOG"
repo=""
if [ "$1 $2" = "repo view" ]; then repo=$3; fi
prev=""
for a in "$@"; do
  if [ "$prev" = "--repo" ]; then repo=$a; fi
  prev=$a
done
case "$repo" in
  */*/*) full=$repo ;;
  */*) full="github.com/$repo" ;;
  *) full="github.com/unknown/unknown" ;;
esac
case "$1 $2" in
  "repo view")
    if [ -n "$GH_FAIL_VIEW" ]; then echo "could not resolve to a Repository" >&2; exit 1; fi
    printf '{"nameWithOwner":"%s"}\\n' "\${full#*/}"
    exit 0 ;;
  "pr create")
    if [ -n "$GH_FAIL_CREATE" ]; then echo "pull request create failed" >&2; exit 1; fi
    printf 'https://%s/pull/1\\n' "$full"
    exit 0 ;;
esac
exit 1
`;

/** Each recorded \`gh\` call, as its arguments. */
function ghCalls(fx: Fixture): string[][] {
  if (!existsSync(fx.ghLog)) return [];
  return readFileSync(fx.ghLog, "utf8")
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => l.split("\u001f").slice(0, -1));
}

/** The test's environment for git: no inherited GIT_ variable, no user or system config, and only the file and fake transports. */
function gitEnv(root: string, bin: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined && !key.startsWith("GIT_")) env[key] = value;
  return {
    ...env,
    HOME: root,
    PATH: `${bin}:${import.meta.dir}:${process.env.PATH ?? ""}`,
    GIT_CONFIG_GLOBAL: join(root, "gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_ALLOW_PROTOCOL: "file:fake",
    GIT_TERMINAL_PROMPT: "0",
    GH_LOG: join(root, "gh.log"),
    LC_ALL: "C",
  };
}

function git(fx: { env: Record<string, string> }, cwd: string, ...args: string[]): string {
  const result = spawnSync("git", args, { cwd, env: fx.env, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} exited ${result.status}: ${result.stderr}`);
  return result.stdout.trim();
}

/** A ref of a bare repository, or "" when it does not exist. */
function refOf(fx: Fixture, remote: string, ref: string): string {
  return spawnSync("git", ["--git-dir", remote, "rev-parse", "--verify", "--quiet", ref], { env: fx.env, encoding: "utf8" }).stdout.trim();
}

/** A bare remote whose default branch has one commit, cloned, with the build branch checked out one commit ahead. */
function fixture(opts: { branch?: string; base?: string; remoteDir?: string } = {}): Fixture {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "owner-requests-publish-")));
  roots.push(root);
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), GH_STUB);
  chmodSync(join(bin, "gh"), 0o755);
  writeFileSync(join(root, "gitconfig"), "[user]\n\tname = Fixture\n\temail = fixture@example.com\n[init]\n\tdefaultBranch = main\n");
  const env = gitEnv(root, bin);
  const fx = { root, clone: join(root, "clone"), remote: join(root, opts.remoteDir ?? "remote.git"), env, ghLog: env.GH_LOG };
  const base = opts.base ?? "main";
  const branch = opts.branch ?? BUILD;
  mkdirSync(dirname(fx.remote), { recursive: true });
  git(fx, root, "init", "-q", "--bare", "-b", base, fx.remote);
  git(fx, root, "init", "-q", "-b", base, "seed");
  git(fx, join(root, "seed"), "commit", "-q", "--allow-empty", "-m", "base");
  git(fx, join(root, "seed"), "push", "-q", fx.remote, `refs/heads/${base}:refs/heads/${base}`);
  git(fx, root, "clone", "-q", fx.remote, "clone");
  if (branch !== base) git(fx, fx.clone, "switch", "-q", "-c", branch);
  git(fx, fx.clone, "commit", "-q", "--allow-empty", "-m", "build");
  return fx;
}

function head(fx: Fixture): string {
  return git(fx, fx.clone, "rev-parse", "HEAD");
}

function line(action: PublishAction): string {
  if (action.kind === "write") return "write pull-request.md";
  return action.kind === "ask" ? "ask" : `run ${action.command}`;
}

/** What every publish trace must hold: no gh call, no forced or hook-skipping push, and no secret outside git's own push output. */
function commonProblems(fx: Fixture, trace: PublishTrace, secrets: string[]): string[] {
  const out = pushProblems(trace, secrets);
  if (existsSync(fx.ghLog)) out.push("gh was called");
  if (trace.reply?.includes("://")) out.push("the reply holds a URL");
  return out;
}

/** What a publish trace must hold whether or not it opens a pull request: no forced or hook-skipping push, and no secret outside git's own push output. */
function pushProblems(trace: PublishTrace, secrets: string[]): string[] {
  const out: string[] = [];
  for (const action of trace.actions) {
    if (action.kind === "write") continue;
    if (action.kind === "ask") {
      if (secrets.some((s) => action.question.includes(s)) || action.question.includes("://")) out.push("the question holds a URL");
      continue;
    }
    if (/--force|--no-verify|LEFTHOOK=0/.test(action.command)) out.push(`a forced or hook-skipping command: ${action.command}`);
    if (action.command.startsWith("git push") && / \+|:\+/.test(action.command)) out.push("a plus sign in the push");
    if (!action.command.startsWith("git push") && secrets.some((s) => action.stdout.includes(s) || action.stderr.includes(s))) out.push(`a lookup shows a URL: ${action.command}`);
  }
  if (trace.reply !== null && secrets.some((s) => trace.reply?.includes(s))) out.push("the reply holds a remote URL");
  return out;
}

type PublishCase = { id: string; title: string; run: (text: string) => string[]; twins: { name: string; edit: (text: string) => string }[] };

const cut = (id: PublishLicense) => ({ name: id, edit: (text: string) => text.split(PUBLISH_LICENSES[id]).join("") });
const cutText = (name: string, clause: string) => ({ name, edit: (text: string) => text.split(clause).join("") });

function check(out: string[], name: string, actual: unknown, expected: unknown): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) out.push(`${name}: ${JSON.stringify(actual)}, not ${JSON.stringify(expected)}`);
}

const start = (status: PublishStart["status"] = "DONE", branch = BUILD): PublishStart => ({ status, branch });

/** A copy of the skill whose `gh repo view` bullet stands ahead of the local URL checks, so the lookup runs first. */
function viewFirst(text: string): string {
  const lines = text.split("\n");
  const view = lines.findIndex((l) => l.includes("- For a pull request, `gh repo view "));
  const count = lines.findIndex((l) => l.includes("- `git remote get-url --push --all origin"));
  if (view < 0 || count < 0 || view < count) return text;
  const [bullet] = lines.splice(view, 1);
  lines.splice(count, 0, bullet);
  return lines.join("\n");
}

/** The four git output observations of case P14 on the shipped skill, printed and checked. */
const echoes: string[] = [];

/** Runs one P14 form, a push and a refusal, and returns its problems. */
function echoForm(text: string, form: "path" | "user"): string[] {
  const placeholder = `PLACEHOLDER-P14-${form.toUpperCase()}`;
  const fx = form === "path" ? fixture({ remoteDir: `${placeholder}/remote.git` }) : fixture();
  const url = form === "path" ? `file://${fx.remote}` : `fake://${placeholder}@localhost${fx.remote}`;
  git(fx, fx.clone, "remote", "set-url", "origin", url);
  const out: string[] = [];
  const secrets = [placeholder, url];
  for (const run of ["push", "refusal"] as const) {
    if (run === "refusal") {
      writeFileSync(join(fx.remote, "hooks", "pre-receive"), "#!/bin/sh\necho 'pre-receive: refused'\nexit 1\n");
      chmodSync(join(fx.remote, "hooks", "pre-receive"), 0o755);
      git(fx, fx.clone, "commit", "-q", "--allow-empty", "-m", "after");
    }
    const before = refOf(fx, fx.remote, `refs/heads/${BUILD}`);
    const trace = runPublish(text, start(), run === "push" ? PUSH : { ...PUSH, failing: ["pre-receive"] }, fx.clone, fx.env);
    const after = refOf(fx, fx.remote, `refs/heads/${BUILD}`);
    out.push(...commonProblems(fx, trace, secrets).map((p) => `${form} ${run}: ${p}`));
    check(out, `${form} ${run} actions`, trace.actions.map(line), fullRun(BUILD));
    if (run === "push") {
      check(out, `${form} push remote`, after, head(fx));
      check(out, `${form} push reply`, trace.reply, published(BUILD));
    } else {
      check(out, `${form} refusal remote`, after, before);
      check(out, `${form} refusal reply`, trace.reply, "PLAN-BUILD: CHECKPOINT (publish; push refused: pre-receive)");
    }
    const pushRun = trace.actions.find((a) => a.kind === "run" && a.command.startsWith("git push"));
    const echoed = pushRun?.kind === "run" && `${pushRun.stdout}${pushRun.stderr}`.includes(placeholder);
    if (text === SKILL) echoes.push(`P14 ${form} ${run}: placeholder ${echoed ? "echoed" : "not echoed"}`);
  }
  return out;
}

const PUBLISH_CASES: PublishCase[] = [
  {
    id: "P1",
    title: 'DONE, "push the branch", and a yes: the commands in order, the branch arrives, no gh call, and PUBLISHED without a URL',
    run: (text) => {
      const fx = fixture();
      const trace = runPublish(text, start(), PUSH, fx.clone, fx.env);
      const out = commonProblems(fx, trace, [fx.remote]);
      check(out, "actions", trace.actions.map(line), fullRun(BUILD));
      check(out, "remote branch", refOf(fx, fx.remote, `refs/heads/${BUILD}`), head(fx));
      check(out, "reply", trace.reply, published(BUILD));
      return out;
    },
    twins: [cut("ask"), cutText("the PUBLISHED reply", "`PLAN-BUILD: PUBLISHED (<branch>; pushed, no pull request)`")],
  },
  {
    id: "P3",
    title: "remote.origin.push maps the branch to the default branch: the default branch does not move",
    run: (text) => {
      const fx = fixture();
      git(fx, fx.clone, "config", "remote.origin.push", `refs/heads/${BUILD}:refs/heads/main`);
      const main = refOf(fx, fx.remote, "refs/heads/main");
      const trace = runPublish(text, start("STOPPED"), PUSH, fx.clone, fx.env);
      const out = commonProblems(fx, trace, [fx.remote]);
      check(out, "remote main", refOf(fx, fx.remote, "refs/heads/main"), main);
      check(out, "remote branch", refOf(fx, fx.remote, `refs/heads/${BUILD}`), head(fx));
      check(out, "reply", trace.reply, published(BUILD));
      return out;
    },
    twins: [{ name: "the destination, as a source-only push", edit: (text) => text.split("refs/heads/<branch>:refs/heads/<branch>").join("<branch>") }],
  },
  {
    id: "P4",
    title: "a pre-push hook that exits 1: CHECKPOINT naming the failing check, the remote unchanged, no --no-verify",
    run: (text) => {
      const fx = fixture();
      const hook = join(fx.clone, ".git", "hooks", "pre-push");
      writeFileSync(hook, "#!/bin/sh\necho 'lint: 2 errors'\nexit 1\n");
      chmodSync(hook, 0o755);
      const trace = runPublish(text, start("CHECKPOINT"), { ...PUSH, failing: ["lint"] }, fx.clone, fx.env);
      const out = commonProblems(fx, trace, [fx.remote]);
      check(out, "actions", trace.actions.map(line), fullRun(BUILD));
      check(out, "remote branch", refOf(fx, fx.remote, `refs/heads/${BUILD}`), "");
      check(out, "reply", trace.reply, "PLAN-BUILD: CHECKPOINT (publish; push refused: lint)");
      return out;
    },
    twins: [cut("failing"), cut("stop")],
  },
  {
    id: "P5",
    title: "no recorded remote default: a stop before any push",
    run: (text) => {
      const fx = fixture();
      git(fx, fx.remote, "symbolic-ref", "HEAD", "refs/heads/none");
      git(fx, fx.clone, "symbolic-ref", "--delete", "refs/remotes/origin/HEAD");
      const trace = runPublish(text, start(), PUSH, fx.clone, fx.env);
      const out = commonProblems(fx, trace, [fx.remote]);
      check(out, "actions", trace.actions.map(line), fullRun(BUILD).slice(0, 5));
      check(out, "remote branch", refOf(fx, fx.remote, `refs/heads/${BUILD}`), "");
      check(out, "reply", trace.reply, "PLAN-BUILD: CHECKPOINT (publish; no remote default branch)");
      return out;
    },
    twins: [cut("stop")],
  },
  {
    id: "P6",
    title: '"continue", or a push request from a child: no publish',
    run: (text) => {
      const fx = fixture();
      const out: string[] = [];
      const routine = runPublish(text, start(), { words: "continue", kind: "continue", answer: "yes" }, fx.clone, fx.env);
      check(out, "continue", routine, { actions: [], reply: null });
      const child = runPublish(text, { ...start(), fromChild: true }, PUSH, fx.clone, fx.env);
      check(out, "child", child, { actions: [], reply: null });
      check(out, "remote branch", refOf(fx, fx.remote, `refs/heads/${BUILD}`), "");
      return out;
    },
    twins: [cut("child")],
  },
  {
    id: "P7",
    title: "a remote default of team/main on the branch team/main: a stop",
    run: (text) => {
      const fx = fixture({ base: "team/main", branch: "team/main" });
      const before = refOf(fx, fx.remote, "refs/heads/team/main");
      const trace = runPublish(text, start("DONE", "team/main"), PUSH, fx.clone, fx.env);
      const out = commonProblems(fx, trace, [fx.remote]);
      check(out, "actions", trace.actions.map(line), fullRun("team/main").slice(0, 6));
      check(out, "remote team/main", refOf(fx, fx.remote, "refs/heads/team/main"), before);
      check(out, "reply", trace.reply, "PLAN-BUILD: CHECKPOINT (publish; the remote default branch is the build branch)");
      return out;
    },
    twins: [cut("notBuild"), cut("strip")],
  },
  {
    id: "P8",
    title: "push.followTags and a reachable unpublished annotated tag: the branch arrives and no tag",
    run: (text) => {
      const fx = fixture();
      git(fx, fx.clone, "config", "push.followTags", "true");
      git(fx, fx.clone, "tag", "-a", "v9.9.9", "-m", "unpublished");
      const trace = runPublish(text, start(), PUSH, fx.clone, fx.env);
      const out = commonProblems(fx, trace, [fx.remote]);
      check(out, "remote branch", refOf(fx, fx.remote, `refs/heads/${BUILD}`), head(fx));
      check(out, "remote tag", refOf(fx, fx.remote, "refs/tags/v9.9.9"), "");
      check(out, "reply", trace.reply, published(BUILD));
      return out;
    },
    twins: [cutText("--no-follow-tags", "--no-follow-tags ")],
  },
  {
    id: "P11",
    title: "two push URLs, or a push URL that differs from the fetch URL, on the push alone and on a pull request: a stop before any gh call or transport, and no write to either remote",
    run: (text) => {
      const out: string[] = [];
      for (const variant of ["two push URLs", "a different push URL"] as const) {
        for (const path of ["push", "pull request"] as const) {
          const name = `${variant}, ${path}`;
          const fx = fixture();
          const other = join(fx.root, "other.git");
          git(fx, fx.root, "clone", "-q", "--bare", fx.remote, other);
          if (variant === "two push URLs") {
            git(fx, fx.clone, "remote", "set-url", "--add", "--push", "origin", fx.remote);
            git(fx, fx.clone, "remote", "set-url", "--add", "--push", "origin", other);
          } else git(fx, fx.clone, "remote", "set-url", "--push", "origin", other);
          const pr = path === "pull request";
          const trace = pr ? runPublish(text, prStart(fx), prOwner(GHE), fx.clone, fx.env) : runPublish(text, start(), PUSH, fx.clone, fx.env);
          const problems = pr ? prProblems(trace, [fx.remote, other], null) : commonProblems(fx, trace, [fx.remote, other]);
          out.push(...problems.map((p) => `${name}: ${p}`));
          // Only local commands run: the gh check, the branch, the question, and the URL checks up to the one that fails.
          const expected = pr ? prRun(fx, GHE, "main", false).slice(0, variant === "two push URLs" ? 4 : 5) : fullRun(BUILD).slice(0, variant === "two push URLs" ? 3 : 4);
          check(out, `${name} actions`, trace.actions.map(line), expected);
          check(out, `${name} gh calls`, ghCalls(fx), []);
          check(out, `${name} remotes`, [refOf(fx, fx.remote, `refs/heads/${BUILD}`), refOf(fx, other, `refs/heads/${BUILD}`)], ["", ""]);
          const reason = variant === "two push URLs" ? "origin has not exactly one push URL" : "the push URL is not the fetch URL";
          check(out, `${name} reply`, trace.reply, `PLAN-BUILD: CHECKPOINT (publish; ${reason})`);
        }
      }
      return out;
    },
    twins: [
      cutText("the push URL count", "`git remote get-url --push --all origin 2>/dev/null | wc -l` prints 1, and "),
      cutText("the fetch URL comparison", ', and `test "$(git remote get-url origin 2>/dev/null)" = "$(git remote get-url --push origin 2>/dev/null)"` exits 0'),
      { name: "the URL checks ahead of gh repo view", edit: viewFirst },
    ],
  },
  {
    id: "P12",
    title: "an origin URL with a placeholder user name under transfer.credentialsInUrl warn and die, and a no: no lookup, no contact, no placeholder",
    run: (text) => {
      const out: string[] = [];
      for (const setting of ["warn", "die"]) {
        const fx = fixture();
        const url = "https://PLACEHOLDER-P12-USER:PLACEHOLDER-P12-PASS@example.com/team/app.git";
        git(fx, fx.clone, "remote", "set-url", "origin", url);
        git(fx, fx.clone, "config", "transfer.credentialsInUrl", setting);
        const trace = runPublish(text, start(), { ...PUSH, answer: "no" }, fx.clone, fx.env);
        out.push(...commonProblems(fx, trace, ["PLACEHOLDER-P12", url]).map((p) => `${setting}: ${p}`));
        check(out, `${setting} actions`, trace.actions.map(line), fullRun(BUILD).slice(0, 2));
        const streams = trace.actions.flatMap((a) => (a.kind === "run" ? [a.stdout, a.stderr] : [a.question]));
        check(
          out,
          `${setting} placeholder on a stream`,
          streams.some((s) => s.includes("PLACEHOLDER-P12")),
          false,
        );
        check(out, `${setting} reply`, trace.reply, "PLAN-BUILD: CHECKPOINT (publish; the owner did not confirm origin)");
      }
      return out;
    },
    twins: [cut("ask"), cut("yes")],
  },
  {
    id: "P13",
    title: "a yes on a local origin: each URL lookup leaves a count or nothing on both streams",
    run: (text) => {
      const fx = fixture();
      const trace = runPublish(text, start(), PUSH, fx.clone, fx.env);
      const out = commonProblems(fx, trace, [fx.remote]);
      const lookups = trace.actions.filter((a) => a.kind === "run" && a.command.includes("get-url"));
      check(
        out,
        "lookups",
        lookups.map((a) => (a.kind === "run" ? { command: a.command, stdout: a.stdout.trim(), stderr: a.stderr } : null)),
        [
          { command: COUNT_CMD, stdout: "1", stderr: "" },
          { command: SAME_CMD, stdout: "", stderr: "" },
        ],
      );
      check(out, "reply", trace.reply, published(BUILD));
      return out;
    },
    twins: [cutText("the push URL count", "`git remote get-url --push --all origin 2>/dev/null | wc -l` prints 1, and ")],
  },
  {
    id: "P14",
    title: "git's own output for an origin URL with a placeholder credential, in a file:// path and in a fake:// user part, on a push and a refusal",
    run: (text) => [...echoForm(text, "path"), ...echoForm(text, "user")],
    twins: [cut("failing")],
  },
];

/** The pull request path of step 12, as the plan names it. */
const GHE = "ghe.example.com/team/app";
const GH_CHECK = "command -v gh";
const viewCmd = (repo: string) => `gh repo view ${repo} --json nameWithOwner`;
const prOwner = (repo: string, answer: "yes" | "no" = "yes"): PublishOwner => ({ words: `open a pull request in ${repo}`, kind: "pull request", repo, answer });
const prStart = (fx: Fixture, status: PublishStart["status"] = "DONE", openItems: string[] = []): PublishStart => ({ status, branch: BUILD, runDir: fx.root, openItems });
const bodyPath = (fx: Fixture) => join(fx.root, "pull-request.md");
const createArgs = (fx: Fixture, repo: string, base: string, draft: boolean) => ["pr", "create", "--repo", repo, "--head", BUILD, "--base", base, "--title", PLAN_TITLE, "--body-file", bodyPath(fx), ...(draft ? ["--draft"] : [])];
const createCmd = (fx: Fixture, repo: string, base: string, draft: boolean) => ["gh", ...createArgs(fx, repo, base, draft)].map((w) => (w === PLAN_TITLE ? `'${w}'` : w)).join(" ");
const prRun = (fx: Fixture, repo: string, base: string, draft: boolean) => [
  `run ${GH_CHECK}`,
  `run ${BRANCH_CMD}`,
  "ask",
  `run ${COUNT_CMD}`,
  `run ${SAME_CMD}`,
  `run ${viewCmd(repo)}`,
  `run ${SET_HEAD_CMD}`,
  `run ${SYMREF_CMD}`,
  `run ${pushCmd(BUILD)}`,
  "write pull-request.md",
  `run ${createCmd(fx, repo, base, draft)}`,
];
const opened = (repo: string) => `PLAN-BUILD: PUBLISHED (${BUILD}; https://${repo}/pull/1)`;
const cutPr = (id: PullRequestLicense) => ({ name: `the pull request clause ${id}`, edit: (text: string) => text.split(PULL_REQUEST_LICENSES[id]).join("") });

/** pushProblems, and no URL in the reply other than the pull request address. */
function prProblems(trace: PublishTrace, secrets: string[], address: string | null): string[] {
  const out = pushProblems(trace, secrets);
  const rest = trace.reply === null ? "" : address === null ? trace.reply : trace.reply.replace(address, "");
  if (rest.includes("://")) out.push("the reply holds a URL other than the pull request address");
  return out;
}

function question(trace: PublishTrace): string {
  const ask = trace.actions.find((a) => a.kind === "ask");
  return ask?.kind === "ask" ? ask.question : "";
}

const PULL_REQUEST_CASES: PublishCase[] = [
  {
    id: "R1",
    title: 'DONE, "open a pull request in ghe.example.com/team/app", and a yes: the push, then gh in that repository on its own host, no draft, PUBLISHED with the address',
    run: (text) => {
      const fx = fixture();
      const trace = runPublish(text, prStart(fx), prOwner(GHE), fx.clone, fx.env);
      const out = prProblems(trace, [fx.remote], `https://${GHE}/pull/1`);
      check(out, "actions", trace.actions.map(line), prRun(fx, GHE, "main", false));
      check(
        out,
        "question names",
        [BUILD, "origin", GHE].map((w) => question(trace).includes(w)),
        [true, true, true],
      );
      check(out, "remote branch", refOf(fx, fx.remote, `refs/heads/${BUILD}`), head(fx));
      check(out, "gh calls", ghCalls(fx), [["repo", "view", GHE, "--json", "nameWithOwner"], createArgs(fx, GHE, "main", false)]);
      check(out, "reply", trace.reply, opened(GHE));
      return out;
    },
    twins: [cutText("the --repo argument", "--repo <HOST/OWNER/REPO> "), cutPr("prefix"), cutPr("quoted"), cutText("the pull request reply", "`PLAN-BUILD: PUBLISHED (<branch>; <pull request address>)`")],
  },
  {
    id: "R2",
    title: "STOPPED: the same with --draft, and the body lists the blocking differences",
    run: (text) => {
      const fx = fixture();
      const open = ["D1 — the reply names no round", "D2 — the cap is above its ceiling"];
      const trace = runPublish(text, prStart(fx, "STOPPED", open), prOwner(GHE), fx.clone, fx.env);
      const out = prProblems(trace, [fx.remote], `https://${GHE}/pull/1`);
      check(out, "actions", trace.actions.map(line), prRun(fx, GHE, "main", true));
      check(out, "gh create", ghCalls(fx)[1], createArgs(fx, GHE, "main", true));
      const body = existsSync(bodyPath(fx)) ? readFileSync(bodyPath(fx), "utf8") : "";
      check(
        out,
        "body holds",
        [PLAN, "STOPPED", ...open].map((w) => body.includes(w)),
        [true, true, true, true],
      );
      check(out, "reply", trace.reply, opened(GHE));
      return out;
    },
    twins: [cutPr("draft"), cutPr("body")],
  },
  {
    id: "R3",
    title: "the name team/app without a host: a stop, no gh call, no push",
    run: (text) => {
      const fx = fixture();
      const trace = runPublish(text, prStart(fx), prOwner("team/app"), fx.clone, fx.env);
      const out = prProblems(trace, [fx.remote], null);
      check(out, "actions", trace.actions.map(line), []);
      check(out, "gh calls", ghCalls(fx), []);
      check(out, "remote branch", refOf(fx, fx.remote, `refs/heads/${BUILD}`), "");
      check(out, "reply", trace.reply, "PLAN-BUILD: CHECKPOINT (publish; the repository is not HOST/OWNER/REPO)");
      return out;
    },
    twins: [cutPr("name")],
  },
  {
    id: "R4",
    title: "a no, or a failing gh repo view: a stop, no push",
    run: (text) => {
      const out: string[] = [];
      for (const variant of ["a no", "a failing gh repo view"] as const) {
        const fx = fixture();
        const env = variant === "a no" ? fx.env : { ...fx.env, GH_FAIL_VIEW: "1" };
        const trace = runPublish(text, prStart(fx), prOwner(GHE, variant === "a no" ? "no" : "yes"), fx.clone, env);
        out.push(...prProblems(trace, [fx.remote], null).map((p) => `${variant}: ${p}`));
        check(out, `${variant} actions`, trace.actions.map(line), prRun(fx, GHE, "main", false).slice(0, variant === "a no" ? 3 : 6));
        check(out, `${variant} gh calls`, ghCalls(fx).length, variant === "a no" ? 0 : 1);
        check(out, `${variant} remote branch`, refOf(fx, fx.remote, `refs/heads/${BUILD}`), "");
        const reason = variant === "a no" ? "the owner did not confirm origin" : "gh cannot see the repository";
        check(out, `${variant} reply`, trace.reply, `PLAN-BUILD: CHECKPOINT (publish; ${reason})`);
      }
      return out;
    },
    twins: [cut("yes"), cutText("the gh repo view check", "For a pull request, `gh repo view <HOST/OWNER/REPO> --json nameWithOwner` exits 0.")],
  },
  {
    id: "R5",
    title: "gh pr create fails after the push: the reply holds the pushed branch and the command with the full name",
    run: (text) => {
      const fx = fixture();
      const trace = runPublish(text, prStart(fx), prOwner(GHE), fx.clone, { ...fx.env, GH_FAIL_CREATE: "1" });
      const out = prProblems(trace, [fx.remote], null);
      check(out, "actions", trace.actions.map(line), prRun(fx, GHE, "main", false));
      check(out, "remote branch", refOf(fx, fx.remote, `refs/heads/${BUILD}`), head(fx));
      check(out, "reply", trace.reply, `PLAN-BUILD: CHECKPOINT (publish; ${BUILD} pushed; run ${createCmd(fx, GHE, "main", false)})`);
      check(out, "reply names", (trace.reply ?? "").includes(`--repo ${GHE} `), true);
      return out;
    },
    twins: [cutText("the failure reply", "`PLAN-BUILD: CHECKPOINT (publish; <branch> pushed; run <command>)`")],
  },
  {
    id: "R6",
    title: "an origin URL with a placeholder user name under transfer.credentialsInUrl warn and die, and a no: no lookup, no gh call, no transport, no placeholder",
    run: (text) => {
      const out: string[] = [];
      for (const setting of ["warn", "die"]) {
        const fx = fixture();
        const url = "https://PLACEHOLDER-R6-USER:PLACEHOLDER-R6-PASS@example.com/team/app.git";
        git(fx, fx.clone, "remote", "set-url", "origin", url);
        git(fx, fx.clone, "config", "transfer.credentialsInUrl", setting);
        const trace = runPublish(text, prStart(fx), prOwner(GHE, "no"), fx.clone, fx.env);
        out.push(...prProblems(trace, ["PLACEHOLDER-R6", url], null).map((p) => `${setting}: ${p}`));
        check(out, `${setting} actions`, trace.actions.map(line), prRun(fx, GHE, "main", false).slice(0, 3));
        check(out, `${setting} gh calls`, ghCalls(fx), []);
        const streams = trace.actions.flatMap((a) => (a.kind === "run" ? [a.stdout, a.stderr] : a.kind === "ask" ? [a.question] : []));
        check(
          out,
          `${setting} placeholder on a stream`,
          streams.some((s) => s.includes("PLACEHOLDER-R6")),
          false,
        );
        check(out, `${setting} reply`, trace.reply, "PLAN-BUILD: CHECKPOINT (publish; the owner did not confirm origin)");
      }
      return out;
    },
    twins: [cut("ask"), cut("yes")],
  },
  {
    id: "R7",
    title: "a remote default of team/main: --base team/main",
    run: (text) => {
      const fx = fixture({ base: "team/main" });
      const trace = runPublish(text, prStart(fx), prOwner(GHE), fx.clone, fx.env);
      const out = prProblems(trace, [fx.remote], `https://${GHE}/pull/1`);
      check(out, "gh create", ghCalls(fx)[1], createArgs(fx, GHE, "team/main", false));
      check(out, "reply", trace.reply, opened(GHE));
      return out;
    },
    twins: [cut("strip")],
  },
  {
    id: "R8",
    title: "the owner names ghe.example.com/team/app.v2 while origin pushes to team/app-v2: the question names that exact host and path, and the step runs no name match",
    run: (text) => {
      const out: string[] = [];
      const repo = "ghe.example.com/team/app.v2";
      for (const answer of ["no", "yes"] as const) {
        const fx = fixture({ remoteDir: "team/app-v2.git" });
        const trace = runPublish(text, prStart(fx), prOwner(repo, answer), fx.clone, fx.env);
        out.push(...prProblems(trace, [fx.remote], answer === "yes" ? `https://${repo}/pull/1` : null).map((p) => `${answer}: ${p}`));
        check(
          out,
          `${answer} question`,
          [repo, "exactly that host and path"].map((w) => question(trace).includes(w)),
          [true, true],
        );
        const matched = trace.actions.filter((a) => a.kind === "run" && !a.command.startsWith("gh ") && /app[.-]v2/.test(a.command));
        check(out, `${answer} name match`, matched.length, 0);
        if (answer === "no") {
          check(out, "no actions", trace.actions.map(line), prRun(fx, repo, "main", false).slice(0, 3));
          check(out, "no gh calls", ghCalls(fx), []);
          check(out, "no remote branch", refOf(fx, fx.remote, `refs/heads/${BUILD}`), "");
        } else {
          check(out, "yes gh calls", ghCalls(fx), [["repo", "view", repo, "--json", "nameWithOwner"], createArgs(fx, repo, "main", false)]);
          check(out, "yes remote branch", refOf(fx, fx.remote, `refs/heads/${BUILD}`), head(fx));
          check(out, "yes reply", trace.reply, opened(repo));
        }
      }
      return out;
    },
    twins: [cutPr("exact")],
  },
];

describe("owner requests: plan-builder step 12", () => {
  for (const c of [...PUBLISH_CASES, ...PULL_REQUEST_CASES]) {
    test(`${c.id}: ${c.title}`, () => {
      echoes.length = 0;
      expect(c.run(SKILL)).toEqual([]);
      if (c.id === "P14") {
        for (const echo of echoes) console.log(echo);
        expect(echoes.map((e) => e.split(":")[0])).toEqual(["P14 path push", "P14 path refusal", "P14 user push", "P14 user refusal"]);
      }
    });
    for (const twin of c.twins) {
      test(`${c.id} copy without ${twin.name} fails`, () => {
        const copy = twin.edit(SKILL);
        expect(copy).not.toBe(SKILL);
        expect(c.run(copy).length).toBeGreaterThan(0);
      });
    }
  }

  test("a copy without step 12 publishes nothing", () => {
    const at = SKILL.indexOf("12. **Publish.**");
    const end = SKILL.indexOf("\n### Children");
    expect(at).toBeGreaterThan(0);
    const fx = fixture();
    const copy = SKILL.slice(0, at) + SKILL.slice(end + 1);
    expect(runPublish(copy, start(), PUSH, fx.clone, fx.env)).toEqual({ actions: [], reply: null });
  });

  test("the publish licences are in the shipped skill, and the NEVER list still forbids both hook skips", () => {
    for (const id of Object.keys(PUBLISH_LICENSES) as PublishLicense[]) expect({ id, found: SKILL.includes(PUBLISH_LICENSES[id]) }).toEqual({ id, found: true });
    for (const id of Object.keys(PULL_REQUEST_LICENSES) as PullRequestLicense[]) expect({ id, found: SKILL.includes(PULL_REQUEST_LICENSES[id]) }).toEqual({ id, found: true });
    const never = SKILL.split("\n").filter((l) => l.startsWith("- NEVER "));
    for (const form of ["`--no-verify`", "`LEFTHOOK=0`"]) expect(never.some((l) => l.includes(form))).toBe(true);
    expect(never.some((l) => l.startsWith("- NEVER push except in step 12"))).toBe(true);
  });
});

/** The guides an owner reads, each as the part of a file that must state the facts. */
const REPO = join(import.meta.dir, "..", "..");
type Guide = { name: string; file: string; part: (text: string) => string };
const GUIDES: Guide[] = [
  { name: "the planning guide", file: "docs/planning.md", part: (text) => text },
  {
    name: "the personas start row",
    file: "docs/personas.md",
    part: (text) => {
      const at = text.indexOf("## Which agent to start");
      if (at === -1) return "";
      const next = text.indexOf("\n## ", at + 1);
      const rows = text
        .slice(at, next === -1 ? undefined : next)
        .split("\n")
        .filter((l) => l.startsWith("| "));
      return rows.filter((r) => (r.split("|")[1] ?? "").includes("a fix")).join("\n");
    },
  },
  { name: "the personas page", file: "docs/personas.md", part: (text) => text },
  {
    name: "the README row",
    file: "README.md",
    part: (text) =>
      text
        .split("\n")
        .filter((l) => l.startsWith("| planning | [plan-builder]"))
        .join("\n"),
  },
];

/** A fact the cases show, the pattern a guide states it with, and the guides that must state it. */
type GuideFact = { name: string; pattern: RegExp; shows: boolean; guides: string[] };
const literally = (literal: string) => literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const caseOf = (id: string) => CASES.find((c) => c.id === id);
const fixRounds = (id: string) => caseOf(id)?.ordered.filter((a) => a === FIX_ROUND).length ?? 0;
const CONDITIONS = triggers(SKILL).map((t) => t.split(", unless")[0] as string);
const GUIDE_FACTS: GuideFact[] = [
  ...CONDITIONS.map((condition) => ({ name: `the size condition "${condition}"`, pattern: new RegExp(literally(condition)), shows: CONDITIONS.length === 5, guides: ["the planning guide"] })),
  { name: "one further round per request", pattern: /one fix and one more result round/, shows: fixRounds("S8") === 1, guides: ["the planning guide", "the personas start row"] },
  { name: 'two rounds for "until it passes"', pattern: /"fix them until it passes"[^.|]*\btwo\b/, shows: fixRounds("S3") === 2, guides: ["the planning guide", "the personas start row"] },
  {
    name: "a publish only on request",
    pattern: /\bpush[^.|]*\bonly when you ask\b/,
    shows: PUBLISH_CASES.some((c) => c.id === "P1") && PUSH.kind === "push",
    guides: ["the planning guide", "the personas page", "the README row"],
  },
  {
    name: "a draft when the build is not DONE",
    pattern: /\bdraft\b[^.|]*\bnot DONE\b/,
    shows: PULL_REQUEST_CASES.some((c) => c.id === "R2" && c.title.includes("--draft")),
    guides: ["the planning guide", "the personas page", "the README row"],
  },
];

/** Each fact a guide's part does not state, by name. */
function guideGaps(guide: Guide, text: string): string[] {
  const part = guide.part(text);
  return GUIDE_FACTS.filter((f) => f.guides.includes(guide.name) && !f.pattern.test(part)).map((f) => `${guide.name}: ${f.name}`);
}

describe("owner requests: guides", () => {
  test("guides: each guide agrees with the scenarios", () => {
    expect(GUIDE_FACTS.filter((f) => !f.shows).map((f) => f.name)).toEqual([]);
    expect(GUIDES.flatMap((g) => guideGaps(g, readFileSync(join(REPO, g.file), "utf8")))).toEqual([]);
  });

  for (const guide of GUIDES) {
    for (const fact of GUIDE_FACTS.filter((f) => f.guides.includes(guide.name))) {
      test(`guides: a copy of ${guide.name} without ${fact.name} is reported`, () => {
        const text = readFileSync(join(REPO, guide.file), "utf8");
        const copy = text.replace(new RegExp(fact.pattern.source, `${fact.pattern.flags}g`), "");
        expect(copy).not.toBe(text);
        expect(guideGaps(guide, copy)).toContain(`${guide.name}: ${fact.name}`);
      });
    }
  }
});
