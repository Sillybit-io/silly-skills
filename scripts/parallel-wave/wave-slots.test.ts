/**
 * Tests wave-slots.ts against real git fixtures: slots made under the Git
 * directory, reused at a new HEAD, both setup forms of .cursor/worktrees.json,
 * the .worktreeinclude copy list, a dirty slot, a refused worktree add, the
 * setup digest, a failed setup that runs again, and cleanup that only prints.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSetup } from "../../skills/planning/plan-builder/scripts/wave-slots.ts";
import { readWaveState } from "../../skills/planning/plan-review/scripts/validate-plan.ts";

setDefaultTimeout(60_000);

const SLOTS = join(import.meta.dir, "../../skills/planning/plan-builder/scripts/wave-slots.ts");
const PLAN = "docs/plans/p/p.md";
const RUN = "silly-skills/plan-builds/r1";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete (GIT_ENV as Record<string, string | undefined>)[name];

function git(cwd: string, ...args: string[]): string {
  const p = spawnSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8" });
  if (p.status !== 0) throw new Error(`git ${args.join(" ")}: ${p.stderr}`);
  return p.stdout;
}

function write(root: string, rel: string, text: string): void {
  mkdirSync(join(root, rel, ".."), { recursive: true });
  writeFileSync(join(root, rel), text);
}

/** A git project with a plan whose next wave is wave 1, a build record, and its run directory under the Git directory. */
function fixture(files: Record<string, string> = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "wave-slots-")));
  dirs.push(root);
  git(root, "init", "-q", "-b", "main");
  write(root, PLAN, "---\ntitle: p\n---\n\n## Execution strategy\n\n- Wave 1: T1, T2\n- Wave 2: T3\n");
  write(root, "docs/plans/p/p.build.md", `# Build\n\n\`\`\`json\n${JSON.stringify({ schemaVersion: 2, runDir: RUN, receipts: [{ todo: "T0", event: "pass" }] })}\n\`\`\`\n`);
  write(root, ".gitignore", "made-*\nsetup.log\nallow\n.env.local\nconfig/secret.json\nnotes.txt\n");
  write(root, "app.txt", "one\n");
  for (const [rel, text] of Object.entries(files)) write(root, rel, text);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "init");
  mkdirSync(runDir(root), { recursive: true });
  return root;
}

const gitDir = (root: string): string => git(root, "rev-parse", "--absolute-git-dir").trim();
const runDir = (root: string): string => join(gitDir(root), RUN);

function slots(root: string, ...args: string[]): { code: number; out: string; json?: { slots: { slot: number; path: string }[] } } {
  const p = spawnSync("bun", [SLOTS, args[0], PLAN, "--root", root, ...args.slice(1)], { cwd: root, env: GIT_ENV, encoding: "utf8" });
  const out = p.stdout + p.stderr;
  let json: { slots: { slot: number; path: string }[] } | undefined;
  try {
    json = JSON.parse(p.stdout.trim());
  } catch {
    json = undefined;
  }
  return { code: p.status ?? 1, out, json };
}

const digestIn = (out: string): string => (/setup digest: ([0-9a-f]{64})/.exec(out) as RegExpExecArray)[1];
const worktrees = (root: string): string => git(root, "worktree", "list", "--porcelain");

describe("wave-slots prepare", () => {
  test("makes two slots under the Git directory, and git worktree list shows both", () => {
    const root = fixture();
    const r = slots(root, "prepare", "--count", "2");
    expect(r.code).toBe(0);
    expect(r.out.trim().split("\n")).toHaveLength(1);
    const paths = r.json?.slots.map((s) => s.path) ?? [];
    expect(paths).toEqual([join(runDir(root), "slots/1"), join(runDir(root), "slots/2")]);
    for (const p of paths) {
      expect(p.startsWith(`${gitDir(root)}/`)).toBe(true);
      expect(worktrees(root)).toContain(`worktree ${p}\n`);
      expect(git(p, "rev-parse", "HEAD")).toBe(git(root, "rev-parse", "HEAD"));
    }
    expect(existsSync(join(runDir(root), "slots/1.ok"))).toBe(true);
    expect(existsSync(join(runDir(root), "slots/2.ok"))).toBe(true);
  });

  test("reuses a clean slot at a new HEAD without running its setup again", () => {
    const command = 'echo run >> "$ROOT_WORKTREE_PATH/setup.log"';
    const root = fixture({ ".cursor/worktrees.json": JSON.stringify({ "setup-worktree": [command] }) });
    const digest = digestIn(slots(root, "prepare", "--count", "1").out);
    expect(slots(root, "prepare", "--count", "1", "--setup-digest", digest).code).toBe(0);
    write(root, "app.txt", "two\n");
    git(root, "commit", "-q", "-am", "next");
    const r = slots(root, "prepare", "--count", "1", "--setup-digest", digest);
    expect(r.code).toBe(0);
    const slot = r.json?.slots[0].path as string;
    expect(git(slot, "rev-parse", "HEAD")).toBe(git(root, "rev-parse", "HEAD"));
    expect(readFileSync(join(slot, "app.txt"), "utf8")).toBe("two\n");
    expect(readFileSync(join(root, "setup.log"), "utf8")).toBe("run\n");
  });

  test("runs a command list in the slot with ROOT_WORKTREE_PATH set to the main checkout", () => {
    const root = fixture({ ".cursor/worktrees.json": JSON.stringify({ "setup-worktree-unix": ['printf %s "$ROOT_WORKTREE_PATH" > made-root', "pwd > made-cwd"] }) });
    const r = slots(root, "prepare", "--count", "1", "--setup-digest", digestIn(slots(root, "prepare", "--count", "1").out));
    expect(r.code).toBe(0);
    const slot = r.json?.slots[0].path as string;
    expect(readFileSync(join(slot, "made-root"), "utf8")).toBe(root);
    expect(readFileSync(join(slot, "made-cwd"), "utf8").trim()).toBe(realpathSync(slot));
  });

  test("runs a script named relative to .cursor/worktrees.json", () => {
    const root = fixture({ ".cursor/worktrees.json": JSON.stringify({ "setup-worktree": "setup.sh" }), ".cursor/setup.sh": 'printf %s "$ROOT_WORKTREE_PATH" > made-by-script\n' });
    const first = slots(root, "prepare", "--count", "1");
    expect(first.code).toBe(3);
    expect(first.out).toContain(".cursor/setup.sh");
    const r = slots(root, "prepare", "--count", "1", "--setup-digest", digestIn(first.out));
    expect(r.code).toBe(0);
    expect(readFileSync(join(r.json?.slots[0].path as string, "made-by-script"), "utf8")).toBe(root);
  });

  test("picks the platform key, and else setup-worktree", () => {
    const root = fixture({ ".cursor/worktrees.json": JSON.stringify({ "setup-worktree-unix": ["unix"], "setup-worktree-windows": ["windows"], "setup-worktree": ["any"] }) });
    const commands = (platform: NodeJS.Platform) => {
      const s = readSetup(root, platform);
      return s.kind === "commands" ? s.commands : [];
    };
    expect(commands("linux")).toEqual(["unix"]);
    expect(commands("darwin")).toEqual(["unix"]);
    expect(commands("win32")).toEqual(["windows"]);
    expect(commands("freebsd")).toEqual(["any"]);
    write(root, ".cursor/worktrees.json", JSON.stringify({ "setup-worktree": ["any"] }));
    expect(commands("linux")).toEqual(["any"]);
  });

  test("without worktrees.json, copies the ignored files .worktreeinclude matches, and only those", () => {
    const root = fixture({ ".worktreeinclude": ".env.local\nconfig/\nplain.txt\n" });
    write(root, ".env.local", "KEY=1\n");
    write(root, "config/secret.json", "{}\n");
    write(root, "notes.txt", "ignored, not listed\n");
    write(root, "plain.txt", "listed, not ignored\n");
    const r = slots(root, "prepare", "--count", "1");
    expect(r.code).toBe(0);
    const slot = r.json?.slots[0].path as string;
    expect(readFileSync(join(slot, ".env.local"), "utf8")).toBe("KEY=1\n");
    expect(readFileSync(join(slot, "config/secret.json"), "utf8")).toBe("{}\n");
    expect(existsSync(join(slot, "notes.txt"))).toBe(false);
    expect(existsSync(join(slot, "plain.txt"))).toBe(false);
    expect(git(slot, "status", "--porcelain")).toBe("");
  });

  test("a dirty slot exits 1, keeps its file, and marks the wave serial", () => {
    const root = fixture();
    const slot = slots(root, "prepare", "--count", "1").json?.slots[0].path as string;
    write(slot, "stray.txt", "owner work\n");
    const r = slots(root, "prepare", "--count", "1");
    expect(r.code).toBe(1);
    expect(r.out).toContain("slot 1 is dirty: stray.txt");
    expect(readFileSync(join(slot, "stray.txt"), "utf8")).toBe("owner work\n");
    expect(readWaveState(runDir(root))).toEqual({ wave: 1, serial: true, todos: {} });
  });

  test("marking serial keeps the todos of a wave state for the same wave", () => {
    const root = fixture();
    const state = { wave: 1, serial: false, todos: { T1: { slot: 1, status: "ready", commit: "abcdef1", landed: null } } };
    write(runDir(root), "wave/state.json", JSON.stringify(state));
    write(join(runDir(root), "slots/1"), "not-a-worktree", "x\n");
    const r = slots(root, "prepare", "--count", "1");
    expect(r.code).toBe(1);
    expect(r.out).toContain("is not a worktree of this project");
    expect(readWaveState(runDir(root))).toEqual({ ...state, serial: true });
  });

  test("a refused git worktree add exits 1 with git's reason", () => {
    const root = fixture();
    const slot = slots(root, "prepare", "--count", "1").json?.slots[0].path as string;
    rmSync(slot, { recursive: true, force: true });
    const r = slots(root, "prepare", "--count", "1");
    expect(r.code).toBe(1);
    expect(r.out).toContain("slot 1: git worktree add refused:");
    expect(readWaveState(runDir(root))).toMatchObject({ wave: 1, serial: true });
  });

  test("a failed setup exits 1 and names the command, and the next prepare runs it again", () => {
    const root = fixture({ ".cursor/worktrees.json": JSON.stringify({ "setup-worktree": ["exit 1"] }) });
    const digest = digestIn(slots(root, "prepare", "--count", "1").out);
    for (let run = 0; run < 2; run++) {
      const r = slots(root, "prepare", "--count", "1", "--setup-digest", digest);
      expect(r.code).toBe(1);
      expect(r.out).toContain('slot 1: setup command "exit 1" exited 1');
      expect(existsSync(join(runDir(root), "slots/1.ok"))).toBe(false);
    }
    expect(readWaveState(runDir(root))).toMatchObject({ wave: 1, serial: true });
  });

  test("a slot without .ok is set up until a run passes, then the setup is skipped", () => {
    const command = 'test -f "$ROOT_WORKTREE_PATH/allow" && echo run >> "$ROOT_WORKTREE_PATH/setup.log"';
    const root = fixture({ ".cursor/worktrees.json": JSON.stringify({ "setup-worktree": [command] }) });
    const digest = digestIn(slots(root, "prepare", "--count", "1").out);
    for (let run = 0; run < 2; run++) {
      const r = slots(root, "prepare", "--count", "1", "--setup-digest", digest);
      expect(r.code).toBe(1);
      expect(r.out).toContain(`setup command ${JSON.stringify(command)} exited 1`);
    }
    writeFileSync(join(root, "allow"), "");
    expect(slots(root, "prepare", "--count", "1", "--setup-digest", digest).code).toBe(0);
    expect(existsSync(join(runDir(root), "slots/1.ok"))).toBe(true);
    expect(slots(root, "prepare", "--count", "1", "--setup-digest", digest).code).toBe(0);
    expect(readFileSync(join(root, "setup.log"), "utf8")).toBe("run\n");
  });

  test("without the digest or with a wrong one, prepare exits 3, prints the commands and digest, and runs nothing", () => {
    const command = 'touch "$ROOT_WORKTREE_PATH/made-by-setup"';
    const root = fixture({ ".cursor/worktrees.json": JSON.stringify({ "setup-worktree": [command] }) });
    const missing = slots(root, "prepare", "--count", "1");
    expect(missing.code).toBe(3);
    expect(missing.out).toContain(JSON.stringify(command));
    const digest = digestIn(missing.out);
    const wrong = slots(root, "prepare", "--count", "1", "--setup-digest", "0".repeat(64));
    expect(wrong.code).toBe(3);
    expect(wrong.out).toContain("does not match");
    expect(digestIn(wrong.out)).toBe(digest);
    expect(existsSync(join(root, "made-by-setup"))).toBe(false);
    expect(existsSync(join(runDir(root), "slots/1"))).toBe(false);
    expect(existsSync(join(runDir(root), "wave/state.json"))).toBe(false);
    expect(slots(root, "prepare", "--count", "1", "--setup-digest", digest).code).toBe(0);
    expect(existsSync(join(root, "made-by-setup"))).toBe(true);
  });

  test("a count outside 1 to 3 is exit 2", () => {
    const root = fixture();
    expect(slots(root, "prepare", "--count", "4").code).toBe(2);
    expect(slots(root, "prepare", "--count", "0").code).toBe(2);
    expect(slots(root, "prepare").code).toBe(2);
  });
});

describe("wave-slots cleanup", () => {
  test("prints one git worktree remove line per slot and removes nothing", () => {
    const root = fixture();
    const paths = slots(root, "prepare", "--count", "2").json?.slots.map((s) => s.path) ?? [];
    const r = slots(root, "cleanup");
    expect(r.code).toBe(0);
    expect(r.out.trim().split("\n")).toEqual(paths.map((p) => `git worktree remove ${p}`));
    for (const p of paths) {
      expect(existsSync(p)).toBe(true);
      expect(worktrees(root)).toContain(`worktree ${p}\n`);
    }
  });
});
