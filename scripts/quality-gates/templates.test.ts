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
 * no case reaches this repository's index or hooks. The guard jobs, the
 * wiring job, and the install line it prints run there too: each refusal,
 * each skip, and what a plain install would delete instead.
 *
 * The last part fills the rules block with the longest command forms and
 * checks its 1024-byte cap.
 */

import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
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

/** The jobs of Design, Guards: no tool, so no capture form. */
const GUARDS = ["branch", "guard-paths", "guard-size", "hooks-installed"];

/** The install line of Design, Guards, as the wiring job prints it before the skill fills <lefthook>. */
const INSTALL_LINE = String.raw`( cd "$(git rev-parse --show-toplevel)" && hooks="$(git rev-parse --git-path hooks)" && if set_by="$(git config --show-scope --show-origin --get core.hooksPath 2>&1)" || [ "$?" -ne 1 ] || [ -L "$hooks" ]; then printf '%s\n' "git hooks directory: $hooks" "core.hooksPath: $set_by" 'Stop: other repositories may use that directory, because core.hooksPath sets it or it is a link. Nothing was installed or changed. This line asks for no change to the directory, to a hook in it, or to the setting: whoever owns them decides' >&2; exit 1; fi && if [ -e .github/hooks/lefthook.json ] || [ -L .github/hooks/lefthook.json ]; then echo '.github/hooks/lefthook.json exists, and lefthook install removes it. Fix: move it away, then run this line again' >&2; exit 1; fi && if found="$(find "$hooks" -type l -print -o -type f -exec grep -l LEFTHOOK {} \; 2>&1)" && [ -z "$found" ]; then <lefthook> install; else printf '%s\n' "$found" 'Each line above names a link in the git hooks directory, a file there that holds LEFTHOOK, or an error while reading it. lefthook install can remove such a hook with no copy. Fix: save what is yours and clear each one by hand, or create the directory when it is missing, then run this line again' >&2; exit 1; fi )`;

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

  test("runs every tool job of pre-commit and check in the capture form, on the right file list", () => {
    const config = frame();
    const tools = (name: string) => jobsOf(config, name).filter((job) => !GUARDS.includes(String(job.name)));
    expect(tools("pre-commit").length).toBeGreaterThan(0);
    expect(tools("check").length).toBeGreaterThan(0);
    for (const job of tools("pre-commit")) {
      const run = runOf(job);
      expect(run).toMatch(CAPTURE);
      expect(run).toContain("{staged_files}");
      expect(run).not.toContain("{all_files}");
    }
    for (const job of tools("check")) {
      const run = runOf(job);
      expect(run).toMatch(CAPTURE);
      expect(run).toContain("{all_files}");
      expect(run).not.toContain("{staged_files}");
    }
  });

  test("holds the guard jobs and the wiring job, each on its hook and file list", () => {
    const config = frame();
    const names = (hook: string) => jobsOf(config, hook).map((job) => job.name);
    expect(names("pre-commit")).toEqual(["branch", "guard-paths", "guard-size", SLOT]);
    expect(names("check")).toEqual(["guard-paths", "guard-size", "hooks-installed", SLOT]);
    const job = (hook: string, name: string) => runOf(jobsOf(config, hook).find((j) => j.name === name) as Job);
    for (const name of ["branch", "guard-paths", "guard-size"]) {
      expect(job("pre-commit", name)).not.toContain("\n");
      expect(job("pre-commit", name)).not.toContain("{all_files}");
    }
    expect(job("pre-commit", "branch")).not.toContain("{staged_files}");
    expect(job("pre-commit", "branch")).toContain("git symbolic-ref -q");
    expect(job("pre-commit", "guard-size")).toContain("git cat-file -s");
    for (const name of ["guard-paths", "guard-size"]) {
      expect(job("pre-commit", name)).toContain("{staged_files}");
      expect(job("check", name)).not.toContain("\n");
      expect(job("check", name)).toBe(job("pre-commit", name).replaceAll("{staged_files}", "{all_files}"));
    }
  });

  test("the wiring job holds the install line of Design, Guards, with no flag and no check-install", () => {
    const run = runOf(jobsOf(frame(), "check").find((job) => job.name === "hooks-installed") as Job);
    expect(run.split("\n")).toContain(INSTALL_LINE);
    expect(run).toContain('[ -x "$hooks/$hook" ]');
    expect(run).toContain("for hook in pre-commit commit-msg;");
    const text = template("lefthook.yml");
    for (const banned of ["--force", "--reset-hooks-path", "check-install", "uninstall"]) expect(text).not.toContain(banned);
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
  root: string;
  repo: string;
  /** git's hooks directory of the repository, as an absolute path. */
  hooks: string;
  marker: string;
  git: (...args: string[]) => Run;
  lefthook: (...args: string[]) => Run;
  /** Any command, from a directory of the repository, with extra variables. */
  run: (args: string[], options?: { dir?: string; env?: Record<string, string> }) => Run;
  write: (path: string, text: string | Uint8Array) => void;
  tool: (name: string) => string;
};

type FixtureOptions = {
  /** The branch `git init` starts on. */
  branch?: string;
  /** Install the hook files with a plain `lefthook install`; false leaves them missing. */
  install?: boolean;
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

/**
 * A repository on a feature branch, its config from the frame, and the hooks
 * installed by the pinned binary. The skill's <lefthook> becomes `lefthook`,
 * which resolves to the pinned binary through a link in a directory put
 * first on PATH.
 */
function fixture(config: (tool: (name: string) => string) => Config, options: FixtureOptions = {}): Fixture {
  const root = mkdtempSync(join(tmpdir(), "quality-gates-templates-"));
  roots.push(root);
  const repo = join(root, "repo");
  const home = join(root, "home");
  const tools = join(root, "tools");
  const bin = join(root, "bin");
  for (const dir of [repo, home, tools, bin]) mkdirSync(dir);
  symlinkSync(lefthookBin(), join(bin, "lefthook"));
  const marker = join(home, "marker");
  const env: Record<string, string> = {
    PATH: `${bin}:${process.env.PATH ?? "/usr/bin:/bin"}`,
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
  const run = (args: string[], options: { dir?: string; env?: Record<string, string> } = {}): Run => {
    const cwd = options.dir === undefined ? repo : join(repo, options.dir);
    const p = Bun.spawnSync(args, { cwd, env: { ...env, ...options.env }, stdout: "pipe", stderr: "pipe" });
    return { exit: p.exitCode, out: p.stdout.toString() + p.stderr.toString() };
  };
  const git = (...args: string[]) => run(["git", ...args]);
  const lefthook = (...args: string[]) => run([lefthookBin(), ...args]);
  const write = (path: string, text: string | Uint8Array) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  };
  const must = (result: Run) => {
    if (result.exit !== 0) throw new Error(result.out);
  };
  must(git("init", "-q", "-b", options.branch ?? "feat/templates"));
  must(git("config", "commit.gpgSign", "false"));
  const hooks = join(repo, ".git", "hooks");
  // git copies sample hooks here from its template directory; a host without one gets an empty directory.
  mkdirSync(hooks, { recursive: true });
  write("a.txt", "one\n");
  write("b.txt", "bee\n");
  const built = config(tool);
  write("lefthook.yml", Bun.YAML.stringify(built, null, 2).replaceAll("<lefthook>", "lefthook"));
  must(git("add", "--", "a.txt", "b.txt", "lefthook.yml"));
  must(run(["git", "commit", "-q", "-m", "chore: start"], { env: { LEFTHOOK: "0" } }));
  if (options.install !== false) {
    must(lefthook("install"));
    for (const name of ["pre-commit", "commit-msg"].filter((hook) => hook in built)) {
      expect(readFileSync(join(hooks, name), "utf8")).toContain("lefthook");
    }
  }
  return { root, repo, hooks, marker, git, lefthook, run, write, tool };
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

// --- Guards and wiring in disposable repositories ------------------------------

/** The frame with its tool slots dropped: the guard jobs, the wiring job, and the commit message check. */
function guards(): Config {
  return configWith({});
}

function linesWith(out: string, text: string): string[] {
  return out.split("\n").filter((line) => line.includes(text));
}

/** Stage one path and commit it by pathspec; on a refusal, take it back out of the index. */
function commitOne(f: Fixture, path: string, env: Record<string, string> = {}): Run {
  expect(f.git("add", "--", path).exit).toBe(0);
  const commit = f.run(["git", "--literal-pathspecs", "commit", "--only", "-q", "-m", "feat(x): add a file", "--", path], { env });
  if (commit.exit !== 0) expect(f.git("reset", "-q", "--", path).exit).toBe(0);
  return commit;
}

/** A refused commit: non-zero, one `Fix:` line that names the path or branch, and no new commit or changed file. */
function expectRefused(f: Fixture, act: () => Run, names: string): void {
  const head = f.git("rev-parse", "HEAD").out;
  const status = f.git("status", "--porcelain", "--untracked-files=all").out;
  const result = act();
  expect(result.exit).not.toBe(0);
  const fixes = linesWith(result.out, "Fix:");
  expect(fixes).toHaveLength(1);
  expect(fixes[0]).toContain(names);
  expect(f.git("rev-parse", "HEAD").out).toBe(head);
  expect(f.git("status", "--porcelain", "--untracked-files=all").out).toBe(status);
}

const WIRING = ["run", "check", "--job", "hooks-installed"];
const LINE_START = '( cd "$(git rev-parse --show-toplevel)"';

/** The install line, taken from the wiring job's output where the hook files are missing. */
function installLineFrom(f: Fixture): string {
  const wiring = f.lefthook(...WIRING);
  expect(wiring.exit).not.toBe(0);
  const lines = wiring.out.split("\n").filter((line) => line.startsWith(LINE_START));
  expect(lines).toHaveLength(1);
  return lines[0] as string;
}

/** The entries of a directory, with each regular file's bytes and mode. */
function snapshot(dir: string): Record<string, string> {
  const entries: Record<string, string> = {};
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    const stat = statSync(path);
    entries[name] = stat.isFile() ? `${stat.mode.toString(8)} ${readFileSync(path, "base64")}` : "dir";
  }
  return entries;
}

describe("the branch job in a disposable repository", () => {
  test("on feat/a-b a small text file, a staged .env.example, and a staged docs/shot.png pass", () => {
    const f = fixture(guards, { branch: "feat/a-b" });
    f.write("a.txt", "two\n");
    expect(commitOne(f, "a.txt")).toEqual({ exit: 0, out: "" });
    f.write(".env.example", "KEY=\n");
    expect(commitOne(f, ".env.example")).toEqual({ exit: 0, out: "" });
    f.write("docs/shot.png", "png\n");
    expect(commitOne(f, "docs/shot.png")).toEqual({ exit: 0, out: "" });
    expect(f.git("status", "--porcelain").out).toBe("");
  });

  test("passes the agent branch forms and every commit type", () => {
    const f = fixture(guards, { branch: "feat/a-b" });
    const branches = ["claude/Any_Name.2", "cursor/abc", "worktree-x_Y", "fix/sil-57-customer-ui", "chore/deps", "test/a1-b2"];
    for (const [i, branch] of branches.entries()) {
      expect(f.git("switch", "-q", "-c", branch).exit).toBe(0);
      f.write("a.txt", `${branch}\n`);
      expect([branch, commitOne(f, "a.txt")]).toEqual([branch, { exit: 0, out: "" }]);
      expect(f.git("rev-list", "--count", "HEAD").out.trim()).toBe(String(i + 2));
    }
  });

  test("skips itself on a detached HEAD and when CI is set", () => {
    const f = fixture(guards, { branch: "main" });
    expect(f.git("checkout", "-q", "--detach").exit).toBe(0);
    f.write("a.txt", "detached\n");
    expect(commitOne(f, "a.txt")).toEqual({ exit: 0, out: "" });
    expect(f.git("switch", "-q", "-C", "main").exit).toBe(0);
    f.write("a.txt", "in CI\n");
    expect(commitOne(f, "a.txt", { CI: "true" })).toEqual({ exit: 0, out: "" });
    f.write("a.txt", "not in CI\n");
    expectRefused(f, () => commitOne(f, "a.txt"), "main");
  });

  test("refuses a commit on main, on master, and on the branch Feature_X", () => {
    for (const branch of ["main", "master", "Feature_X"]) {
      const f = fixture(guards, { branch });
      f.write("a.txt", "two\n");
      expectRefused(f, () => commitOne(f, "a.txt"), branch);
    }
  });
});

describe("the file guards in a disposable repository", () => {
  test("refuse a staged .env, dist/a.js, root shot.png, and 3 MB file, with one Fix: line each", () => {
    const f = fixture(guards, { branch: "feat/a-b" });
    const refused: [string, string | Uint8Array][] = [
      [".env", "KEY=secret\n"],
      ["sub/.env.local", "KEY=secret\n"],
      ["dist/a.js", "x\n"],
      ["pkg/build/a.o", "x\n"],
      ["shot.png", "png\n"],
      ["Photo.JPEG", "jpg\n"],
      ["big.bin", new Uint8Array(3 * 1024 * 1024)],
    ];
    for (const [path, bytes] of refused) {
      f.write(path, bytes);
      expectRefused(f, () => commitOne(f, path), path);
      expect(readFileSync(join(f.repo, path))).toEqual(Buffer.from(bytes));
      rmSync(join(f.repo, path));
    }
    f.write("exactly.bin", new Uint8Array(2097152));
    expect(commitOne(f, "exactly.bin")).toEqual({ exit: 0, out: "" });
    f.write("distant/a.js", "x\n");
    expect(commitOne(f, "distant/a.js")).toEqual({ exit: 0, out: "" });
  });

  test("in the check command, refuse tracked files the same way, and change nothing", () => {
    const f = fixture(guards, { branch: "feat/a-b" });
    f.write(".env", "KEY=secret\n");
    f.write("big.bin", new Uint8Array(3 * 1024 * 1024));
    expect(f.git("add", "--", ".env", "big.bin").exit).toBe(0);
    expect(f.run(["git", "commit", "-q", "-m", "chore: old files"], { env: { LEFTHOOK: "0" } }).exit).toBe(0);
    const paths = f.lefthook("run", "check", "--job", "guard-paths");
    expect(paths.exit).not.toBe(0);
    expect(linesWith(paths.out, "Fix:")).toEqual([expect.stringContaining(".env refused")]);
    const size = f.lefthook("run", "check", "--job", "guard-size");
    expect(size.exit).not.toBe(0);
    expect(linesWith(size.out, "Fix:")).toEqual([expect.stringContaining("big.bin refused")]);
    expect(f.git("status", "--porcelain", "--untracked-files=all").out).toBe("");
  });
});

describe("the wiring job in a disposable repository", () => {
  test("passes silently after an install, and skips itself when CI is set", () => {
    const f = fixture(guards);
    expect(f.lefthook(...WIRING)).toEqual({ exit: 0, out: "" });
    rmSync(join(f.hooks, "pre-commit"));
    expect(f.run([lefthookBin(), ...WIRING], { env: { CI: "true" } })).toEqual({ exit: 0, out: "" });
  });

  test("with the pre-commit hook file deleted, fails, names pre-commit, and prints the install line and its condition", () => {
    const f = fixture(guards);
    rmSync(join(f.hooks, "pre-commit"));
    const before = snapshot(f.hooks);
    const wiring = f.lefthook(...WIRING);
    expect(wiring.exit).not.toBe(0);
    expect(linesWith(wiring.out, "pre-commit:")).toHaveLength(1);
    expect(linesWith(wiring.out, "commit-msg:")).toHaveLength(0);
    expect(linesWith(wiring.out, LINE_START)).toEqual([INSTALL_LINE.replace("<lefthook>", "lefthook")]);
    expect(linesWith(wiring.out, "Condition:")).toHaveLength(1);
    expect(wiring.out.split("\n").map((line) => line.trim())).not.toContain("lefthook install");
    expect(snapshot(f.hooks)).toEqual(before);
  });

  test("with core.hooksPath set to an empty directory, fails with the directory and a Stop: line, and no install line", () => {
    const f = fixture(guards);
    const shared = join(f.root, "shared-hooks");
    mkdirSync(shared);
    expect(f.git("config", "core.hooksPath", shared).exit).toBe(0);
    const wiring = f.lefthook(...WIRING);
    expect(wiring.exit).not.toBe(0);
    expect(linesWith(wiring.out, "pre-commit:")).toHaveLength(1);
    expect(linesWith(wiring.out, "commit-msg:")).toHaveLength(1);
    expect(wiring.out).toContain(`git hooks directory: ${shared}`);
    expect(linesWith(wiring.out, "core.hooksPath: local")).toHaveLength(1);
    expect(linesWith(wiring.out, "Stop:")).toHaveLength(1);
    expect(wiring.out).not.toContain("Fix:");
    expect(wiring.out).not.toContain(LINE_START);
    expect(wiring.out).not.toContain("--reset-hooks-path");
    expect(readdirSync(shared)).toEqual([]);
  });

  test("with core.hooksPath set after an install to the directory of both hook files, still fails with a Stop: line", () => {
    const f = fixture(guards);
    const before = snapshot(f.hooks);
    expect(f.git("config", "core.hooksPath", f.hooks).exit).toBe(0);
    const wiring = f.lefthook(...WIRING);
    expect(wiring.exit).not.toBe(0);
    expect(wiring.out).toContain(`git hooks directory: ${f.hooks}`);
    expect(linesWith(wiring.out, "Stop:")).toHaveLength(1);
    expect(linesWith(wiring.out, "pre-commit:")).toHaveLength(0);
    expect(linesWith(wiring.out, "commit-msg:")).toHaveLength(0);
    expect(wiring.out).not.toContain("Fix:");
    expect(wiring.out).not.toContain(LINE_START);
    expect(snapshot(f.hooks)).toEqual(before);
  });
});

describe("the install line in a disposable repository", () => {
  test("with every look finding nothing, it installs the hook files, and the wiring job then passes", () => {
    const f = fixture(guards, { install: false });
    const wiring = f.lefthook(...WIRING);
    expect(linesWith(wiring.out, "pre-commit:")).toHaveLength(1);
    expect(linesWith(wiring.out, "Condition:")).toHaveLength(1);
    const line = installLineFrom(f);
    expect(line).toBe(INSTALL_LINE.replace("<lefthook>", "lefthook"));
    mkdirSync(join(f.repo, "sub"));
    expect(f.run(["sh", "-c", line], { dir: "sub" }).exit).toBe(0);
    for (const hook of ["pre-commit", "commit-msg"]) {
      expect(readFileSync(join(f.hooks, hook), "utf8")).toContain("LEFTHOOK");
      expect(statSync(join(f.hooks, hook)).mode & 0o111).not.toBe(0);
    }
    expect(f.lefthook(...WIRING)).toEqual({ exit: 0, out: "" });
  });

  test("with an untracked .github/hooks/lefthook.json, it refuses from the root and a subdirectory and keeps the file", () => {
    const f = fixture(guards, { install: false });
    const line = installLineFrom(f);
    const path = ".github/hooks/lefthook.json";
    const bytes = '{"version": 1, "hooks": {"mine": []}}\n';
    f.write(path, bytes);
    mkdirSync(join(f.repo, "sub"));
    const hooksBefore = snapshot(f.hooks);
    for (const dir of [undefined, "sub"]) {
      const result = f.run(["sh", "-c", line], { dir });
      expect(result.exit).not.toBe(0);
      expect(linesWith(result.out, "Fix:")).toHaveLength(1);
      expect(readFileSync(join(f.repo, path), "utf8")).toBe(bytes);
      expect(snapshot(f.hooks)).toEqual(hooksBefore);
      expect(existsSync(join(f.hooks, "pre-commit"))).toBe(false);
    }
    expect(f.git("status", "--porcelain", "--untracked-files=all").out).toBe(`?? ${path}\n`);
  });

  test("a plain lefthook install removes an untracked .github/hooks/lefthook.json", () => {
    const f = fixture(guards, { install: false });
    f.write(".github/hooks/lefthook.json", '{"version": 1, "hooks": {"mine": []}}\n');
    expect(f.lefthook("install").exit).toBe(0);
    expect(existsSync(join(f.repo, ".github/hooks/lefthook.json"))).toBe(false);
  });

  test("with a pre-commit hook file that holds LEFTHOOK and a line of its own, it refuses, names the file, and keeps its bytes", () => {
    const line = installLineFrom(fixture(guards, { install: false }));
    const f = fixture(guards);
    const hook = join(f.hooks, "pre-commit");
    writeFileSync(hook, `${readFileSync(hook, "utf8")}echo mine\n`);
    const before = snapshot(f.hooks);
    const result = f.run(["sh", "-c", line]);
    expect(result.exit).not.toBe(0);
    expect(result.out.split("\n")).toContain(".git/hooks/pre-commit");
    expect(linesWith(result.out, "Fix:")).toHaveLength(1);
    expect(snapshot(f.hooks)).toEqual(before);
    expect(readFileSync(hook, "utf8")).toContain("echo mine");
  });

  test("a plain lefthook install replaces a pre-commit hook file that holds LEFTHOOK and a line of its own", () => {
    const f = fixture(guards);
    const hook = join(f.hooks, "pre-commit");
    writeFileSync(hook, `${readFileSync(hook, "utf8")}echo mine\n`);
    expect(f.lefthook("install").exit).toBe(0);
    expect(readFileSync(hook, "utf8")).toContain("LEFTHOOK");
    expect(readFileSync(hook, "utf8")).not.toContain("echo mine");
  });
});

// --- What a hook install and a hook run leave alone -----------------------------

/** A file outside git's hooks directory that holds LEFTHOOK, and a pre-commit entry there that links to it. */
function linkedPreCommit(f: Fixture): { link: string; target: string; bytes: string } {
  const target = join(f.root, "home", "my-pre-commit");
  const bytes = "#!/bin/sh\n# LEFTHOOK, kept by hand\necho mine\n";
  writeFileSync(target, bytes);
  const link = join(f.hooks, "pre-commit");
  symlinkSync(target, link);
  return { link, target, bytes };
}

/** A hook file's mode and bytes, read through no link. */
function hookState(path: string): string {
  const stat = lstatSync(path);
  if (!stat.isFile()) throw new Error(`${path} is not a regular file`);
  return `${stat.mode.toString(8)} ${readFileSync(path, "base64")}`;
}

describe("what the install line leaves alone", () => {
  test("with pre-commit a link to a file that holds LEFTHOOK, it refuses, names the link, and keeps the link and the file", () => {
    const f = fixture(guards, { install: false });
    const line = installLineFrom(f);
    const { link, target, bytes } = linkedPreCommit(f);
    const before = snapshot(f.hooks);
    const result = f.run(["sh", "-c", line]);
    expect(result.exit).not.toBe(0);
    expect(result.out.split("\n")).toContain(".git/hooks/pre-commit");
    expect(linesWith(result.out, "Fix:")).toHaveLength(1);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readlinkSync(link)).toBe(target);
    expect(readFileSync(target, "utf8")).toBe(bytes);
    expect(snapshot(f.hooks)).toEqual(before);
    expect(existsSync(join(f.hooks, "commit-msg"))).toBe(false);
  });

  test("a plain lefthook install puts a regular file where such a link was", () => {
    const f = fixture(guards, { install: false });
    const { link } = linkedPreCommit(f);
    expect(f.lefthook("install").exit).toBe(0);
    expect(lstatSync(link).isSymbolicLink()).toBe(false);
    expect(lstatSync(link).isFile()).toBe(true);
    expect(readFileSync(link, "utf8")).not.toContain("echo mine");
  });

  test("with git's hooks directory removed, it refuses with a Fix: line and creates no directory", () => {
    const f = fixture(guards, { install: false });
    const line = installLineFrom(f);
    rmSync(f.hooks, { recursive: true });
    const gitDir = join(f.repo, ".git");
    const before = readdirSync(gitDir).sort();
    const status = f.git("status", "--porcelain", "--untracked-files=all").out;
    const result = f.run(["sh", "-c", line]);
    expect(result.exit).not.toBe(0);
    expect(linesWith(result.out, "Fix:")).toHaveLength(1);
    expect(existsSync(f.hooks)).toBe(false);
    expect(readdirSync(gitDir).sort()).toEqual(before);
    expect(f.git("status", "--porcelain", "--untracked-files=all").out).toBe(status);
  });
});

describe("what the wiring job leaves alone", () => {
  test("with the pre-commit hook file not executable, it fails, names pre-commit with a Fix: line, and keeps the file's bytes and mode", () => {
    const f = fixture(guards);
    const hook = join(f.hooks, "pre-commit");
    chmodSync(hook, 0o644);
    const before = snapshot(f.hooks);
    const wiring = f.lefthook(...WIRING);
    expect(wiring.exit).not.toBe(0);
    expect(linesWith(wiring.out, "pre-commit:")).toHaveLength(1);
    expect(linesWith(wiring.out, "Fix:")).toHaveLength(1);
    expect(linesWith(wiring.out, "Fix:")[0]).toContain("pre-commit");
    expect(wiring.out).not.toContain(LINE_START);
    expect(snapshot(f.hooks)).toEqual(before);
    expect(lstatSync(hook).mode & 0o777).toBe(0o644);
  });
});

describe("what a hook run leaves alone under LEFTHOOK_NO_AUTO_INSTALL", () => {
  /** An installed fixture whose pre-commit has a line of its own, a local config that turns auto install on, and no checksum. */
  function autoInstallFixture(): { f: Fixture; hook: string } {
    const f = fixture(guards);
    const hook = join(f.hooks, "pre-commit");
    writeFileSync(hook, `${readFileSync(hook, "utf8")}echo mine\n`);
    f.write("lefthook-local.yml", "no_auto_install: false\n");
    const info = join(f.repo, f.git("rev-parse", "--git-path", "info").out.trim());
    const checksum = join(info, "lefthook.checksum");
    expect(existsSync(checksum)).toBe(true);
    rmSync(checksum);
    return { f, hook };
  }

  test("with the variable set to 1, `lefthook run check` keeps the pre-commit hook file's bytes and mode", () => {
    const { f, hook } = autoInstallFixture();
    const before = hookState(hook);
    f.lefthook("run", "check");
    expect(hookState(hook)).toBe(before);
    expect(readFileSync(hook, "utf8")).toContain("echo mine");
  });

  test("with the variable unset, the same `lefthook run check` replaces the pre-commit hook file and drops its added line", () => {
    const { f, hook } = autoInstallFixture();
    const before = hookState(hook);
    f.run(["env", "-u", "LEFTHOOK_NO_AUTO_INSTALL", lefthookBin(), "run", "check"]);
    expect(hookState(hook)).not.toBe(before);
    expect(readFileSync(hook, "utf8")).toContain("LEFTHOOK");
    expect(readFileSync(hook, "utf8")).not.toContain("echo mine");
  });
});

// --- What a shared hooks directory is left with ---------------------------------

/** The fixture's own global git config file; GIT_CONFIG_GLOBAL names it. */
function globalConfig(f: Fixture): string {
  return join(f.root, "home", "gitconfig");
}

function setGlobalHooksPath(f: Fixture, dir: string): void {
  writeFileSync(globalConfig(f), `[core]\n\thooksPath = ${dir}\n`);
}

type Shared = {
  dir: string;
  /** The file the shared pre-commit script appends to each time it runs. */
  ran: string;
  /** The directory's entries, the link's target, the script's mode and bytes, and the global config's bytes. */
  state: () => unknown;
};

/**
 * A hooks directory outside every repository of the fixture. Its pre-commit
 * is a link to a script outside the directory: the script holds LEFTHOOK and
 * appends a line to a marker file each time it runs.
 */
function sharedHooks(f: Fixture): Shared {
  const dir = join(f.root, "shared-hooks");
  const script = join(f.root, "shared-pre-commit");
  const ran = join(f.root, "shared-ran");
  mkdirSync(dir);
  writeFileSync(script, `#!/bin/sh\n# LEFTHOOK: a shared hook, kept by hand\nprintf 'ran\\n' >> '${ran}'\n`);
  chmodSync(script, 0o755);
  const link = join(dir, "pre-commit");
  symlinkSync(script, link);
  const state = () => ({
    entries: readdirSync(dir)
      .sort()
      .map((name) => `${name} ${lstatSync(join(dir, name)).isSymbolicLink() ? "link" : "other"}`),
    target: readlinkSync(link),
    script: hookState(script),
    config: readFileSync(globalConfig(f), "base64"),
  });
  return { dir, ran, state };
}

/** A second repository beside the fixture's own, with one commit to make. */
function commitInSecondRepo(f: Fixture): Run {
  const second = join(f.root, "second");
  mkdirSync(second);
  const dir = "../second";
  expect(f.run(["git", "init", "-q", "-b", "feat/second"], { dir }).exit).toBe(0);
  writeFileSync(join(second, "c.txt"), "sea\n");
  expect(f.run(["git", "add", "--", "c.txt"], { dir }).exit).toBe(0);
  return f.run(["git", "commit", "-q", "-m", "feat(x): second"], { dir });
}

/** The install line, refused by its first look: the directory, one Stop: line, no Fix:, and no reset flag. */
function expectLineStopped(result: Run, dir: string): void {
  expect(result.exit).not.toBe(0);
  expect(result.out).toContain(`git hooks directory: ${dir}`);
  expect(linesWith(result.out, "Stop:")).toHaveLength(1);
  expect(result.out).not.toContain("Fix:");
  expect(result.out).not.toContain("--reset-hooks-path");
}

/** The wiring job, stopped on a hooks directory elsewhere: the directory, one Stop: line, no Fix:, and no install line. */
function expectWiringStopped(result: Run, dir: string): void {
  expect(result.exit).not.toBe(0);
  expect(result.out).toContain(`git hooks directory: ${dir}`);
  expect(linesWith(result.out, "Stop:")).toHaveLength(1);
  expect(result.out).not.toContain("Fix:");
  expect(result.out).not.toContain(LINE_START);
  expect(result.out).not.toContain("--reset-hooks-path");
}

describe("what a shared hooks directory is left with", () => {
  test("after the wiring job and the install line in one repository, a commit in another still runs the shared pre-commit", () => {
    const line = installLineFrom(fixture(guards, { install: false }));
    const f = fixture(guards, { install: false });
    const shared = sharedHooks(f);
    setGlobalHooksPath(f, shared.dir);
    const before = shared.state();
    const ownBefore = snapshot(f.hooks);
    f.lefthook(...WIRING);
    f.run(["sh", "-c", line]);
    expect(existsSync(shared.ran)).toBe(false);
    expect(commitInSecondRepo(f).exit).toBe(0);
    expect(readFileSync(shared.ran, "utf8")).toBe("ran\n");
    expect(shared.state()).toEqual(before);
    expect(snapshot(f.hooks)).toEqual(ownBefore);
  });

  test("with core.hooksPath in the global config, the install line and the wiring job stop, and no hook file is written", () => {
    const line = installLineFrom(fixture(guards, { install: false }));
    const f = fixture(guards, { install: false });
    const shared = sharedHooks(f);
    setGlobalHooksPath(f, shared.dir);
    const before = shared.state();
    const ownBefore = snapshot(f.hooks);
    expectLineStopped(f.run(["sh", "-c", line]), shared.dir);
    const wiring = f.lefthook(...WIRING);
    expectWiringStopped(wiring, shared.dir);
    expect(linesWith(wiring.out, "commit-msg:")).toHaveLength(1);
    expect(linesWith(wiring.out, "core.hooksPath: global")).toHaveLength(1);
    expect(shared.state()).toEqual(before);
    expect(snapshot(f.hooks)).toEqual(ownBefore);
  });

  test("with core.hooksPath from GIT_CONFIG_COUNT, the install line and the wiring job stop, and no hook file is written", () => {
    const line = installLineFrom(fixture(guards, { install: false }));
    const f = fixture(guards, { install: false });
    const shared = sharedHooks(f);
    const env = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.hooksPath", GIT_CONFIG_VALUE_0: shared.dir };
    const before = shared.state();
    const ownBefore = snapshot(f.hooks);
    expectLineStopped(f.run(["sh", "-c", line], { env }), shared.dir);
    const wiring = f.run([lefthookBin(), ...WIRING], { env });
    expectWiringStopped(wiring, shared.dir);
    expect(linesWith(wiring.out, "commit-msg:")).toHaveLength(1);
    expect(linesWith(wiring.out, "core.hooksPath: command")).toHaveLength(1);
    expect(shared.state()).toEqual(before);
    expect(snapshot(f.hooks)).toEqual(ownBefore);
  });

  test("with the repository's hooks directory a link to a directory elsewhere, the install line and the wiring job stop, and no hook file is written", () => {
    const line = installLineFrom(fixture(guards, { install: false }));
    const f = fixture(guards, { install: false });
    const shared = sharedHooks(f);
    rmSync(f.hooks, { recursive: true });
    symlinkSync(shared.dir, f.hooks);
    const before = shared.state();
    const printed = f.git("rev-parse", "--git-path", "hooks").out.trim();
    expectLineStopped(f.run(["sh", "-c", line]), printed);
    const wiring = f.lefthook(...WIRING);
    expectWiringStopped(wiring, printed);
    expect(linesWith(wiring.out, "commit-msg:")).toHaveLength(1);
    expect(shared.state()).toEqual(before);
    expect(lstatSync(f.hooks).isSymbolicLink()).toBe(true);
    expect(readlinkSync(f.hooks)).toBe(shared.dir);
  });

  test("with both hooks wired in a shared directory, the wiring job stops with the location report and keeps both files", () => {
    const source = fixture(guards);
    const f = fixture(guards, { install: false });
    const dir = join(f.root, "shared-hooks");
    mkdirSync(dir);
    for (const hook of ["pre-commit", "commit-msg"]) {
      const from = join(source.hooks, hook);
      writeFileSync(join(dir, hook), readFileSync(from));
      chmodSync(join(dir, hook), statSync(from).mode & 0o7777);
      expect(hookState(join(dir, hook))).toBe(hookState(from));
    }
    setGlobalHooksPath(f, dir);
    const before = snapshot(dir);
    const config = readFileSync(globalConfig(f), "base64");
    const wiring = f.lefthook(...WIRING);
    expectWiringStopped(wiring, dir);
    expect(linesWith(wiring.out, "pre-commit:")).toHaveLength(0);
    expect(linesWith(wiring.out, "commit-msg:")).toHaveLength(0);
    expect(snapshot(dir)).toEqual(before);
    for (const hook of ["pre-commit", "commit-msg"]) {
      expect(hookState(join(dir, hook))).toBe(hookState(join(source.hooks, hook)));
    }
    expect(readFileSync(globalConfig(f), "base64")).toBe(config);
  });

  test("a plain lefthook install under a global core.hooksPath that names an empty directory fails and leaves it empty", () => {
    const f = fixture(guards, { install: false });
    const empty = join(f.root, "empty-hooks");
    mkdirSync(empty);
    setGlobalHooksPath(f, empty);
    expect(f.lefthook("install").exit).not.toBe(0);
    expect(readdirSync(empty)).toEqual([]);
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
