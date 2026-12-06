/**
 * The hook, CI, and rules templates of the quality-gates skill.
 *
 * The first part reads the templates with Bun.YAML and checks their shape:
 * the hooks check and never fix, every job has a name, every check job runs
 * in the capture form, and every action in the workflow is a pin placeholder.
 *
 * The second part drives the pinned lefthook binary, through lefthookBin(),
 * in disposable repositories. Every git and lefthook call runs with a clean
 * environment: GIT_CONFIG_GLOBAL names a file of the fixture and
 * GIT_CONFIG_NOSYSTEM is 1, so no case reads the user's own git config, and
 * no case reaches this repository's index or hooks.
 *
 * The last part fills the rules block with the longest command forms and
 * checks its 1024-byte cap.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { lefthookBin, REPO_ROOT } from "./tool-binaries";

const TEMPLATES = join(REPO_ROOT, "skills", "engineering", "quality-gates", "templates");

function template(name: string): string {
  return readFileSync(join(TEMPLATES, name), "utf8");
}

type Job = { name?: unknown; glob?: unknown; run?: unknown; [key: string]: unknown };
type Hook = { jobs?: Job[]; exclude?: unknown; fail_on_changes?: unknown; files?: unknown; [key: string]: unknown };
type Config = Record<string, unknown>;

const SLOT = "<job name>";
const CHECK_HOOKS = ["pre-commit", "commit-msg", "check"] as const;

function frame(): Config {
  return Bun.YAML.parse(template("lefthook.yml")) as Config;
}

function hookOf(config: Config, name: string): Hook {
  const hook = config[name];
  if (hook === null || typeof hook !== "object") throw new Error(`no ${name} hook in the frame`);
  return hook as Hook;
}

function jobsOf(config: Config, name: string): Job[] {
  return hookOf(config, name).jobs ?? [];
}

function runOf(job: Job): string {
  if (typeof job.run !== "string") throw new Error(`job ${String(job.name)} has no run`);
  return job.run;
}

/** Every mapping key in a parsed YAML value, at any depth. */
function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysOf);
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]);
}

/** The capture form of Design, Hook frame, with the tool command and its file list taken out. */
const CAPTURE =
  /^out=\$\((.+) 2>&1\); code=\$\?; \[ -z "\$out" \] \|\| printf '%s\\n' "\$out" \| head -n 20; exit \$code$/;

/** A fix, write, or stage step: none may run in a hook that only checks. */
const FIXES = /--fix\b|--write\b|--apply\b|--unsafe\b|(^|\s)-w(\s|$)|\bgit (add|stash|commit)\b|stage_fixed/;

/** A command that downloads what it runs. */
const DOWNLOADS = /\b(curl|wget|npx|bunx|pnpm dlx|yarn dlx|uvx|pipx run|go run)\b|https?:\/\//;

describe("lefthook.yml frame", () => {
  test("sets the matcher, the install guards, and failure-only output", () => {
    const config = frame();
    expect(config.glob_matcher).toBe("doublestar");
    expect(config.no_auto_install).toBe(true);
    expect(config.assert_lefthook_installed).toBe(true);
    expect(config.output).toEqual(["failure"]);
  });

  test("defines the four hooks, with the plan directory left out of pre-commit, check, and fix", () => {
    const config = frame();
    for (const name of ["pre-commit", "commit-msg", "check", "fix"]) {
      expect(jobsOf(config, name).length).toBeGreaterThan(0);
    }
    for (const name of ["pre-commit", "check"]) {
      expect(hookOf(config, name).fail_on_changes).toBe("always");
    }
    for (const name of ["pre-commit", "check", "fix"]) {
      expect(hookOf(config, name).exclude).toContain("docs/plans/**");
    }
  });

  test("gives every job a name and holds no stage_fixed anywhere", () => {
    const config = frame();
    for (const name of ["pre-commit", "commit-msg", "check", "fix"]) {
      for (const job of jobsOf(config, name)) {
        expect(typeof job.name).toBe("string");
        expect(String(job.name).length).toBeGreaterThan(0);
      }
    }
    expect(keysOf(config)).not.toContain("stage_fixed");
    expect(template("lefthook.yml")).not.toContain("stage_fixed");
  });

  test("runs every pre-commit and check job in the capture form, on the right file list", () => {
    const config = frame();
    for (const job of jobsOf(config, "pre-commit")) {
      const run = runOf(job);
      expect(run).toMatch(CAPTURE);
      expect(run).toContain("{staged_files}");
      expect(run).not.toContain("{all_files}");
    }
    for (const job of jobsOf(config, "check")) {
      const run = runOf(job);
      expect(run).toMatch(CAPTURE);
      expect(run).toContain("{all_files}");
      expect(run).not.toContain("{staged_files}");
    }
  });

  test("pipes no tool straight into head", () => {
    const config = frame();
    for (const name of ["pre-commit", "commit-msg", "check", "fix"]) {
      for (const job of jobsOf(config, name)) {
        const run = runOf(job);
        if (/\|\s*head\b/.test(run)) expect(run).toMatch(CAPTURE);
      }
    }
  });

  test("holds no fix or write flag in a hook that checks, and no command that downloads what it runs", () => {
    const config = frame();
    for (const name of CHECK_HOOKS) {
      for (const job of jobsOf(config, name)) expect(runOf(job)).not.toMatch(FIXES);
    }
    for (const name of ["pre-commit", "commit-msg", "check", "fix"]) {
      for (const job of jobsOf(config, name)) expect(runOf(job)).not.toMatch(DOWNLOADS);
    }
    expect(String(hookOf(config, "fix").files)).not.toMatch(DOWNLOADS);
  });

  test("starts every glob for a file type at any depth with **/", () => {
    const config = frame();
    for (const name of ["pre-commit", "check", "fix"]) {
      for (const job of jobsOf(config, name)) {
        if (job.glob === undefined) continue;
        expect(String(job.glob)).toMatch(/^\*\*\//);
      }
    }
  });

  test("checks the commit message with grep -E on the message file", () => {
    const jobs = jobsOf(frame(), "commit-msg");
    expect(jobs).toHaveLength(1);
    const run = runOf(jobs[0] as Job);
    expect(run).toContain("grep -E");
    expect(run).toContain("{1}");
    expect(run).toContain("Fix:");
  });

  test("lists the modified and new files of the working tree for fix", () => {
    const files = String(hookOf(frame(), "fix").files);
    expect(files).toContain("git ls-files");
    expect(files).toContain("--modified");
    expect(files).toContain("--others");
    expect(files).toContain("--exclude-standard");
    for (const job of jobsOf(frame(), "fix")) expect(runOf(job)).toContain("{files}");
  });
});

describe("quality.yml workflow", () => {
  const text = template("quality.yml");
  const workflow = Bun.YAML.parse(text) as {
    on?: Record<string, unknown>;
    permissions?: unknown;
    jobs?: Record<string, { permissions?: unknown; steps?: { uses?: string; run?: string; with?: Record<string, unknown> }[] }>;
  };
  const jobs = Object.values(workflow.jobs ?? {});
  const steps = jobs.flatMap((job) => job.steps ?? []);
  const uses = steps.flatMap((step) => (step.uses === undefined ? [] : [step.uses]));

  test("reads the repository only", () => {
    expect(workflow.permissions).toEqual({ contents: "read" });
    for (const job of jobs) expect(job.permissions).toBeUndefined();
    expect(Object.keys(workflow.on ?? {})).not.toContain("pull_request_target");
  });

  test("checks out without stored credentials", () => {
    const checkout = steps.find((step) => step.uses?.startsWith("actions/checkout@"));
    expect(checkout).toBeDefined();
    expect(checkout?.with?.["persist-credentials"]).toBe(false);
  });

  test("writes every action as a pin placeholder with its tag in a comment", () => {
    expect(uses.length).toBeGreaterThan(1);
    for (const value of uses) expect(value).toMatch(/^([\w.-]+\/[\w./-]+|<setup action>)@<commit>$/);
    const lines = text.split("\n").filter((line) => /^\s*-?\s*uses:/.test(line));
    expect(lines).toHaveLength(uses.length);
    for (const line of lines) expect(line).toMatch(/@<commit> # <tag>$/);
  });

  test("pins every action to a full commit once filled, and leaves no floating tag", () => {
    const sha = "0123456789abcdef0123456789abcdef01234567";
    const filled = text
      .replaceAll("<commit>", sha)
      .replaceAll("<tag>", "v1.2.3")
      .replaceAll("<setup action>", "oven-sh/setup-bun");
    const parsed = Bun.YAML.parse(filled) as typeof workflow;
    const pinned = Object.values(parsed.jobs ?? {})
      .flatMap((job) => job.steps ?? [])
      .flatMap((step) => (step.uses === undefined ? [] : [step.uses]));
    expect(pinned.length).toBe(uses.length);
    for (const value of pinned) expect(value).toMatch(/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/);
  });

  test("installs through the project's package manager, then runs the check command", () => {
    const runs = steps.flatMap((step) => (step.run === undefined ? [] : [step.run]));
    expect(runs).toEqual(["<install command>", "<check command>"]);
    for (const run of runs) expect(run).not.toMatch(DOWNLOADS);
  });
});

// --- The frame in disposable repositories ------------------------------------

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root) rmSync(root, { recursive: true, force: true });
  }
});

type Run = { exit: number; out: string };

type Fixture = {
  repo: string;
  marker: string;
  git: (...args: string[]) => Run;
  lefthook: (...args: string[]) => Run;
  write: (path: string, text: string) => void;
  tool: (name: string) => string;
};

const TOOLS: Record<string, string> = {
  // Records the files it was given, outside the repository, and prints nothing.
  mark: 'for f in "$@"; do printf \'%s\\n\' "$f" >> "$MARKER"; done\n',
  // Prints 50 numbered findings and fails.
  fifty: "i=1\nwhile [ $i -le 50 ]; do printf 'finding %02d\\n' $i; i=$((i + 1)); done\nexit 1\n",
  // Rewrites every file it was given, which no check job may do.
  rewrite: 'for f in "$@"; do printf \'changed\\n\' >> "$f"; done\n',
};

/** A job from the frame's slot of a hook, with the tool command filled in. */
function slotJob(hook: "pre-commit" | "check" | "fix", name: string, toolCommand: string): Job {
  const slot = jobsOf(frame(), hook).find((job) => job.name === SLOT);
  if (slot === undefined) throw new Error(`no slot in ${hook}`);
  const placeholder = hook === "fix" ? "<tool fix command>" : "<tool command>";
  return { ...slot, name, glob: "**/*", run: runOf(slot).replace(placeholder, toolCommand) };
}

/** The frame with each hook's slot replaced by the given jobs, or dropped. */
function configWith(jobs: Partial<Record<"pre-commit" | "check" | "fix", Job[]>>): Config {
  const config = frame();
  for (const name of ["pre-commit", "check", "fix"] as const) {
    const hook = hookOf(config, name);
    const kept = (hook.jobs ?? []).filter((job) => job.name !== SLOT);
    hook.jobs = [...kept, ...(jobs[name] ?? [])];
    if (hook.jobs.length === 0) delete config[name];
  }
  return config;
}

/** A repository on a feature branch, its config from the frame, and the hooks installed by the pinned binary. */
function fixture(config: (tool: (name: string) => string) => Config): Fixture {
  const root = mkdtempSync(join(tmpdir(), "quality-gates-templates-"));
  roots.push(root);
  const repo = join(root, "repo");
  const home = join(root, "home");
  const tools = join(root, "tools");
  for (const dir of [repo, home, tools]) mkdirSync(dir);
  const marker = join(home, "marker");
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    HOME: home,
    LANG: "C",
    NO_COLOR: "1",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(home, "gitconfig"),
    GIT_AUTHOR_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.com",
    GIT_COMMITTER_NAME: "Fixture",
    GIT_COMMITTER_EMAIL: "fixture@example.com",
    GIT_TERMINAL_PROMPT: "0",
    LEFTHOOK_BIN: lefthookBin(),
    LEFTHOOK_NO_AUTO_INSTALL: "1",
    MARKER: marker,
  };
  writeFileSync(env.GIT_CONFIG_GLOBAL as string, "");
  for (const [name, body] of Object.entries(TOOLS)) writeFileSync(join(tools, `${name}.sh`), body);
  const tool = (name: string) => `sh ${join(tools, `${name}.sh`)}`;
  const spawn = (args: string[]): Run => {
    const p = Bun.spawnSync(args, { cwd: repo, env, stdout: "pipe", stderr: "pipe" });
    return { exit: p.exitCode, out: p.stdout.toString() + p.stderr.toString() };
  };
  const git = (...args: string[]) => spawn(["git", ...args]);
  const lefthook = (...args: string[]) => spawn([lefthookBin(), ...args]);
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  };
  const must = (run: Run) => {
    if (run.exit !== 0) throw new Error(run.out);
  };
  must(git("init", "-q", "-b", "feat/templates"));
  must(git("config", "commit.gpgSign", "false"));
  write("a.txt", "one\n");
  write("b.txt", "bee\n");
  const built = config(tool);
  write("lefthook.yml", Bun.YAML.stringify(built, null, 2));
  must(git("add", "--", "a.txt", "b.txt", "lefthook.yml"));
  must(git("commit", "-q", "-m", "chore: start"));
  must(lefthook("install"));
  for (const name of ["pre-commit", "commit-msg"].filter((hook) => hook in built)) {
    expect(readFileSync(join(repo, ".git", "hooks", name), "utf8")).toContain("lefthook");
  }
  return { repo, marker, git, lefthook, write, tool };
}

function findings(out: string): string[] {
  return [...new Set([...out.matchAll(/finding (\d\d)/g)].map((m) => m[1] as string))];
}

const FIRST_TWENTY = Array.from({ length: 20 }, (_, i) => String(i + 1).padStart(2, "0"));

describe("the frame in a disposable repository", () => {
  test("a pathspec commit through the frame passes, prints nothing, keeps the index, and makes no stash", () => {
    const f = fixture((tool) => configWith({ "pre-commit": [slotJob("pre-commit", "mark", tool("mark"))] }));
    const branchBefore = f.git("rev-parse", "HEAD").out.trim();
    f.write("a.txt", "two\n");
    f.write("b.txt", "bee, not staged\n");
    const commit = f.git("--literal-pathspecs", "commit", "--only", "-q", "-m", "feat(x): ok", "--", "a.txt");
    expect(commit).toEqual({ exit: 0, out: "" });
    expect(f.git("diff", "--cached", "--quiet").exit).toBe(0);
    expect(f.git("rev-parse", "--verify", "-q", "refs/stash").exit).not.toBe(0);
    expect(f.git("stash", "list").out).toBe("");
    expect(f.git("for-each-ref", "--format=%(refname)").out).toBe("refs/heads/feat/templates\n");
    expect(f.git("rev-parse", "HEAD^").out.trim()).toBe(branchBefore);
    expect(f.git("show", "HEAD:a.txt").out).toBe("two\n");
    expect(f.git("status", "--porcelain").out).toBe(" M b.txt\n");
    expect(readFileSync(join(f.repo, "b.txt"), "utf8")).toBe("bee, not staged\n");
    expect(readFileSync(f.marker, "utf8")).toBe("a.txt\n");
  });

  test("a commit of plan files only runs no job", () => {
    const f = fixture((tool) => configWith({ "pre-commit": [slotJob("pre-commit", "mark", tool("mark"))] }));
    const plan = "docs/plans/2026-01-01-x/2026-01-01-x.md";
    f.write(plan, "# Plan\n");
    expect(f.git("add", "--", plan).exit).toBe(0);
    const commit = f.git("--literal-pathspecs", "commit", "--only", "-q", "-m", "docs(plans): add x plan", "--", plan);
    expect(commit).toEqual({ exit: 0, out: "" });
    expect(existsSync(f.marker)).toBe(false);
    expect(f.git("status", "--porcelain").out).toBe("");
  });

  test("the commit-msg job refuses the subject `bad message`, and the commit is not made", () => {
    const f = fixture((tool) => configWith({ "pre-commit": [slotJob("pre-commit", "mark", tool("mark"))] }));
    const head = f.git("rev-parse", "HEAD").out;
    f.write("a.txt", "two\n");
    expect(f.git("add", "--", "a.txt").exit).toBe(0);
    const commit = f.git("commit", "-q", "-m", "bad message");
    expect(commit.exit).not.toBe(0);
    expect(commit.out).toContain("Commit subject refused: bad message");
    expect(commit.out).toContain("Fix:");
    expect(f.git("rev-parse", "HEAD").out).toBe(head);
  });

  test("the commit-msg job passes conventional, merge, revert, fixup, and squash subjects, and refuses others", () => {
    const f = fixture((tool) => configWith({ "pre-commit": [slotJob("pre-commit", "mark", tool("mark"))] }));
    const message = join(dirname(f.marker), "message");
    const check = (text: string) => {
      writeFileSync(message, text);
      return f.lefthook("run", "commit-msg", message).exit;
    };
    const pass = [
      "feat(x): ok\n",
      "fix: a bug\n\nThe body: bad message.\n",
      "feat(api)!: drop the old route\n",
      "chore(deps): pin ast-grep and lefthook\n",
      "Merge branch 'feat/a' into main\n",
      'Revert "feat(x): ok"\n',
      "fixup! feat(x): ok\n",
      "squash! feat(x): ok\n",
    ];
    const refuse = ["bad message\n", "feat:no space\n", "Feat: capital\n", "feat(x) ok\n", "wip\n\nfeat(x): ok\n", "\n"];
    for (const text of pass) expect([text, check(text)]).toEqual([text, 0]);
    for (const text of refuse) expect([text, check(text) === 0]).toEqual([text, false]);
  });

  test("a job that rewrites a tracked file fails the hook", () => {
    const f = fixture((tool) => configWith({ "pre-commit": [slotJob("pre-commit", "rewrite", tool("rewrite"))] }));
    const head = f.git("rev-parse", "HEAD").out;
    f.write("a.txt", "two\n");
    const commit = f.git("--literal-pathspecs", "commit", "--only", "-q", "-m", "feat(x): ok", "--", "a.txt");
    expect(commit.exit).not.toBe(0);
    expect(commit.out).toContain("fail_on_changes");
    expect(f.git("rev-parse", "HEAD").out).toBe(head);
  });

  test("a capture-form job whose tool prints 50 lines and exits 1 fails the hook and prints 20 of them", () => {
    const f = fixture((tool) => configWith({ "pre-commit": [slotJob("pre-commit", "fifty", tool("fifty"))] }));
    const head = f.git("rev-parse", "HEAD").out;
    f.write("a.txt", "two\n");
    const commit = f.git("--literal-pathspecs", "commit", "--only", "-q", "-m", "feat(x): ok", "--", "a.txt");
    expect(commit.exit).not.toBe(0);
    expect(findings(commit.out)).toEqual(FIRST_TWENTY);
    expect(f.git("rev-parse", "HEAD").out).toBe(head);
  });

  test("`lefthook run check` exits non-zero when a check job fails, and prints 20 lines", () => {
    const f = fixture((tool) => configWith({ check: [slotJob("check", "fifty", tool("fifty"))] }));
    const run = f.lefthook("run", "check");
    expect(run.exit).not.toBe(0);
    expect(findings(run.out)).toEqual(FIRST_TWENTY);
  });

  test("`lefthook run check` fails when a check job rewrites a tracked file", () => {
    const f = fixture((tool) => configWith({ check: [slotJob("check", "rewrite", tool("rewrite"))] }));
    const run = f.lefthook("run", "check");
    expect(run.exit).not.toBe(0);
    expect(run.out).toContain("fail_on_changes");
  });

  test("`lefthook run check` passes silently on every tracked file but the plan directory", () => {
    const f = fixture((tool) => configWith({ check: [slotJob("check", "mark", tool("mark"))] }));
    const plan = "docs/plans/2026-01-01-x/2026-01-01-x.md";
    f.write(plan, "# Plan\n");
    expect(f.git("add", "--", plan).exit).toBe(0);
    expect(f.git("commit", "-q", "-m", "docs(plans): add x plan").exit).toBe(0);
    expect(f.lefthook("run", "check")).toEqual({ exit: 0, out: "" });
    expect(readFileSync(f.marker, "utf8").split("\n").filter(Boolean).sort()).toEqual(["a.txt", "b.txt", "lefthook.yml"]);
  });

  test("`lefthook run fix` touches the modified and new files only, and --all-files widens it", () => {
    const f = fixture((tool) => configWith({ fix: [slotJob("fix", "mark", tool("mark"))] }));
    f.write("a.txt", "two\n");
    f.write("sub/c.txt", "new\n");
    f.write("docs/plans/2026-01-01-x/2026-01-01-x.md", "# Plan\n");
    expect(f.lefthook("run", "fix").exit).toBe(0);
    expect(readFileSync(f.marker, "utf8").split("\n").filter(Boolean).sort()).toEqual(["a.txt", "sub/c.txt"]);
    rmSync(f.marker);
    expect(f.lefthook("run", "fix", "--all-files").exit).toBe(0);
    expect(readFileSync(f.marker, "utf8").split("\n").filter(Boolean).sort()).toEqual(["a.txt", "b.txt", "lefthook.yml"]);
  });
});

// --- Rules block ---------------------------------------------------------------

const START = "<!-- quality-gates:start -->";
const END = "<!-- quality-gates:end -->";
const CAP = 1024;
const FILLED = ["<check command>", "<fix command>", "<lefthook>"];
const EDIT_LINE = "- An edit hook may reformat";

/** The block, markers included, as the skill copies it. */
function rulesBlock(text: string): string {
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  if (start < 0 || end < start) throw new Error("rules block markers missing");
  return `${text.slice(start, end + END.length)}\n`;
}

function fillRulesBlock(block: string, values: { check: string; fix: string; lefthook: string; editRow: boolean }): string {
  const lines = block.split("\n").filter((line) => values.editRow || !line.startsWith(EDIT_LINE));
  return lines
    .join("\n")
    .replaceAll("<check command>", values.check)
    .replaceAll("<fix command>", values.fix)
    .replaceAll("<lefthook>", values.lefthook);
}

/** What breaks the rules block's contract: the markers, one heading, at most five lines, no table, the cap. */
function rulesBlockErrors(block: string): string[] {
  const errors: string[] = [];
  const bytes = Buffer.byteLength(block, "utf8");
  if (bytes > CAP) errors.push(`${bytes} bytes, over the ${CAP}-byte cap`);
  if (!block.startsWith(START) || !block.trimEnd().endsWith(END)) errors.push("markers missing");
  const lines = block.split("\n");
  if (lines.some((line) => line.trimStart().startsWith("|"))) errors.push("holds a table");
  if (lines.filter((line) => line.startsWith("#")).length !== 1) errors.push("not one heading");
  if (lines.filter((line) => line.startsWith("- ")).length > 5) errors.push("more than five lines");
  for (const placeholder of FILLED) if (block.includes(placeholder)) errors.push(`${placeholder} not filled`);
  return errors;
}

/** The ways a project may call lefthook; none downloads what it runs. */
const LEFTHOOK_CALLS = [
  "lefthook",
  "bun --bun lefthook",
  "pnpm exec lefthook",
  "npm exec -- lefthook",
  "uv run lefthook",
  "go tool lefthook",
  "mise exec -- lefthook",
];

function longest(values: string[]): string {
  return values.reduce((a, b) => (Buffer.byteLength(b) > Buffer.byteLength(a) ? b : a));
}

const LONGEST = {
  lefthook: longest(LEFTHOOK_CALLS),
  check: longest(["bun run check", "pnpm run check", "npm run check", ...LEFTHOOK_CALLS.map((c) => `${c} run check`)]),
  fix: longest(["bun run fix", "pnpm run fix", "npm run fix", ...LEFTHOOK_CALLS.map((c) => `${c} run fix`)]),
};

describe("rules-block.md", () => {
  const block = rulesBlock(template("rules-block.md"));

  test("holds one heading, five lines, no table, and the placeholders the skill fills", () => {
    expect(block.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(5);
    for (const placeholder of FILLED) expect(block).toContain(placeholder);
    expect(rulesBlockErrors(block).filter((error) => !error.endsWith("not filled"))).toEqual([]);
  });

  test("names the no-skip rule, the one-job rerun, and the no-double-run line", () => {
    expect(block).toContain("`--no-verify`");
    expect(block).toContain("`LEFTHOOK=0`");
    expect(block).toContain("run pre-commit --job <name> --file <path>");
    expect(block).toContain("do not run them by hand before a commit");
  });

  test("filled with the longest command forms, with and without the edit-time line, stays under 1024 bytes", () => {
    for (const editRow of [true, false]) {
      const filled = fillRulesBlock(block, { ...LONGEST, editRow });
      expect(rulesBlockErrors(filled)).toEqual([]);
      expect(Buffer.byteLength(filled)).toBeLessThan(CAP);
      expect(filled.includes(EDIT_LINE)).toBe(editRow);
    }
  });

  test("a block padded past 1024 bytes fails the cap check", () => {
    const filled = fillRulesBlock(block, { ...LONGEST, editRow: true });
    const padding = "x".repeat(CAP - Buffer.byteLength(filled) + 1);
    const padded = filled.replace("## Quality gates", `## Quality gates\n\n${padding}`);
    expect(Buffer.byteLength(padded)).toBeGreaterThan(CAP);
    expect(rulesBlockErrors(padded)).toEqual([`${Buffer.byteLength(padded)} bytes, over the ${CAP}-byte cap`]);
  });

  test("a block with a table fails the check", () => {
    const filled = fillRulesBlock(block, { ...LONGEST, editRow: false });
    const tabled = filled.replace("## Quality gates", "## Quality gates\n\n| Job | Runs |\n| --- | --- |");
    expect(rulesBlockErrors(tabled)).toContain("holds a table");
  });
});
