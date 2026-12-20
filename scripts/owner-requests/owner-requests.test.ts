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
 * stub `gh` that records any call.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
  PUBLISH_LICENSES,
  type PublishAction,
  type PublishLicense,
  type PublishOwner,
  type PublishStart,
  type PublishTrace,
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
    twins: [lic("round"), lic("match"), lic("roundSize"), ...LATER_TWINS],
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
  writeFileSync(join(bin, "gh"), '#!/bin/sh\nprintf "%s\\n" "$*" >> "$GH_LOG"\n');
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
  return action.kind === "ask" ? "ask" : `run ${action.command}`;
}

/** What every publish trace must hold: no gh call, no forced or hook-skipping push, and no secret outside git's own push output. */
function commonProblems(fx: Fixture, trace: PublishTrace, secrets: string[]): string[] {
  const out: string[] = [];
  if (existsSync(fx.ghLog)) out.push("gh was called");
  for (const action of trace.actions) {
    if (action.kind === "ask") {
      if (secrets.some((s) => action.question.includes(s)) || action.question.includes("://")) out.push("the question holds a URL");
      continue;
    }
    if (/--force|--no-verify|LEFTHOOK=0/.test(action.command)) out.push(`a forced or hook-skipping command: ${action.command}`);
    if (action.command.startsWith("git push") && / \+|:\+/.test(action.command)) out.push("a plus sign in the push");
    if (!action.command.startsWith("git push") && secrets.some((s) => action.stdout.includes(s) || action.stderr.includes(s))) out.push(`a lookup shows a URL: ${action.command}`);
  }
  if (trace.reply !== null && (secrets.some((s) => trace.reply?.includes(s)) || trace.reply.includes("://"))) out.push("the reply holds a URL");
  return out;
}

type PublishCase = { id: string; title: string; run: (text: string) => string[]; twins: { name: string; edit: (text: string) => string }[] };

const cut = (id: PublishLicense) => ({ name: id, edit: (text: string) => text.split(PUBLISH_LICENSES[id]).join("") });
const cutText = (name: string, clause: string) => ({ name, edit: (text: string) => text.split(clause).join("") });

function check(out: string[], name: string, actual: unknown, expected: unknown): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) out.push(`${name}: ${JSON.stringify(actual)}, not ${JSON.stringify(expected)}`);
}

const start = (status: PublishStart["status"] = "DONE", branch = BUILD): PublishStart => ({ status, branch });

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
    title: "two push URLs, or a push URL that differs from the fetch URL: a stop, and no write to either remote",
    run: (text) => {
      const out: string[] = [];
      for (const variant of ["two push URLs", "a different push URL"] as const) {
        const fx = fixture();
        const other = join(fx.root, "other.git");
        git(fx, fx.root, "clone", "-q", "--bare", fx.remote, other);
        if (variant === "two push URLs") {
          git(fx, fx.clone, "remote", "set-url", "--add", "--push", "origin", fx.remote);
          git(fx, fx.clone, "remote", "set-url", "--add", "--push", "origin", other);
        } else git(fx, fx.clone, "remote", "set-url", "--push", "origin", other);
        const trace = runPublish(text, start(), PUSH, fx.clone, fx.env);
        out.push(...commonProblems(fx, trace, [fx.remote, other]).map((p) => `${variant}: ${p}`));
        check(out, `${variant} actions`, trace.actions.map(line), fullRun(BUILD).slice(0, variant === "two push URLs" ? 3 : 4));
        check(out, `${variant} remotes`, [refOf(fx, fx.remote, `refs/heads/${BUILD}`), refOf(fx, other, `refs/heads/${BUILD}`)], ["", ""]);
        const reason = variant === "two push URLs" ? "origin has not exactly one push URL" : "the push URL is not the fetch URL";
        check(out, `${variant} reply`, trace.reply, `PLAN-BUILD: CHECKPOINT (publish; ${reason})`);
      }
      return out;
    },
    twins: [cutText("the push URL count", "`git remote get-url --push --all origin 2>/dev/null | wc -l` prints 1, and "), cutText("the fetch URL comparison", ', and `test "$(git remote get-url origin 2>/dev/null)" = "$(git remote get-url --push origin 2>/dev/null)"` exits 0')],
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

describe("owner requests: plan-builder step 12", () => {
  for (const c of PUBLISH_CASES) {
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
    const never = SKILL.split("\n").filter((l) => l.startsWith("- NEVER "));
    for (const form of ["`--no-verify`", "`LEFTHOOK=0`"]) expect(never.some((l) => l.includes(form))).toBe(true);
    expect(never.some((l) => l.startsWith("- NEVER push except in step 12"))).toBe(true);
  });
});
