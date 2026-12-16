/**
 * Tests the wave slot script against real git fixtures: slots made under the
 * Git directory, reused at a new HEAD, both setup forms of ".cursor/worktrees.json",
 * the .worktreeinclude copy list, a dirty slot, a refused worktree add, the
 * setup digest, a failed setup that runs again, and cleanup that only prints.
 * Also: the batch that --todos records and the exit 4 that keeps its slots,
 * a run directory or slot that resolves elsewhere, a setup script that runs
 * from its approved bytes, and a link planted where a write lands. The
 * slot writes tests plant a link or a file where a directory would be made.
 * A second prepare of one wave meets exit 4 or the serial refusal, so the
 * tests reach a reused slot or a repeated setup through a later wave, after
 * the build record passes the earlier wave's todos.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSetup, runSetup, writeInRun } from "../../skills/planning/plan-builder/scripts/wave-slots.ts";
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
  write(root, PLAN, "---\ntitle: p\n---\n\n## Execution strategy\n\n- Wave 1: T1, T2\n- Wave 2: T3, T4\n- Wave 3: T5\n- Wave 4: T6\n");
  passed(root);
  write(root, ".gitignore", "made-*\nsetup.log\nallow\n.env.local\nconfig/secret.json\nnotes.txt\n");
  write(root, "app.txt", "one\n");
  for (const [rel, text] of Object.entries(files)) write(root, rel, text);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "init");
  mkdirSync(runDir(root), { recursive: true });
  return root;
}

/** Writes the build record with T0's pass and a pass for each todo named, so a later wave is next. */
function passed(root: string, ...ids: string[]): void {
  const receipts = ["T0", ...ids].map((todo) => ({ todo, event: "pass" }));
  write(root, "docs/plans/p/p.build.md", `# Build\n\n\`\`\`json\n${JSON.stringify({ schemaVersion: 2, runDir: RUN, receipts })}\n\`\`\`\n`);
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
    const r = slots(root, "prepare", "--count", "2", "--todos", "T1,T2");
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

  test("reuses a clean slot at a new HEAD for a later wave without running its setup again, and refuses a second batch of the same wave", () => {
    const command = 'echo run >> "$ROOT_WORKTREE_PATH/setup.log"';
    const root = fixture({ ".cursor/worktrees.json": JSON.stringify({ "setup-worktree": [command] }) });
    const digest = digestIn(slots(root, "prepare", "--count", "1", "--todos", "T1").out);
    expect(slots(root, "prepare", "--count", "1", "--todos", "T1", "--setup-digest", digest).code).toBe(0);
    const same = slots(root, "prepare", "--count", "1", "--todos", "T1", "--setup-digest", digest);
    expect([same.code, same.out.trim()]).toEqual([4, expect.stringMatching(/^LAUNCHED T1:/)]);
    write(root, "app.txt", "two\n");
    git(root, "commit", "-q", "-am", "next");
    passed(root, "T1", "T2");
    const r = slots(root, "prepare", "--count", "1", "--todos", "T3", "--setup-digest", digest);
    expect(r.code).toBe(0);
    const slot = r.json?.slots[0].path as string;
    expect(git(slot, "rev-parse", "HEAD")).toBe(git(root, "rev-parse", "HEAD"));
    expect(readFileSync(join(slot, "app.txt"), "utf8")).toBe("two\n");
    expect(readFileSync(join(root, "setup.log"), "utf8")).toBe("run\n");
  });

  test("runs a command list in the slot with ROOT_WORKTREE_PATH set to the main checkout", () => {
    const root = fixture({ ".cursor/worktrees.json": JSON.stringify({ "setup-worktree-unix": ['printf %s "$ROOT_WORKTREE_PATH" > made-root', "pwd > made-cwd"] }) });
    const r = slots(root, "prepare", "--count", "1", "--todos", "T1", "--setup-digest", digestIn(slots(root, "prepare", "--count", "1", "--todos", "T1").out));
    expect(r.code).toBe(0);
    const slot = r.json?.slots[0].path as string;
    expect(readFileSync(join(slot, "made-root"), "utf8")).toBe(root);
    expect(readFileSync(join(slot, "made-cwd"), "utf8").trim()).toBe(realpathSync(slot));
  });

  test("runs a script named relative to .cursor/worktrees.json", () => {
    const root = fixture({ ".cursor/worktrees.json": JSON.stringify({ "setup-worktree": "setup.sh" }), ".cursor/setup.sh": 'printf %s "$ROOT_WORKTREE_PATH" > made-by-script\n' });
    const first = slots(root, "prepare", "--count", "1", "--todos", "T1");
    expect(first.code).toBe(3);
    expect(first.out).toContain(".cursor/setup.sh");
    const r = slots(root, "prepare", "--count", "1", "--todos", "T1", "--setup-digest", digestIn(first.out));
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
    const r = slots(root, "prepare", "--count", "1", "--todos", "T1");
    expect(r.code).toBe(0);
    const slot = r.json?.slots[0].path as string;
    expect(readFileSync(join(slot, ".env.local"), "utf8")).toBe("KEY=1\n");
    expect(readFileSync(join(slot, "config/secret.json"), "utf8")).toBe("{}\n");
    expect(existsSync(join(slot, "notes.txt"))).toBe(false);
    expect(existsSync(join(slot, "plain.txt"))).toBe(false);
    expect(git(slot, "status", "--porcelain")).toBe("");
  });

  /** A second prepare of the same wave after a batch launched: exit 4 names the unfinished todos, `named`, and the wave state stays as it was. */
  const launchedAgain = (root: string, todos: string, more: string[] = [], named = todos): void => {
    const state = readFileSync(join(runDir(root), "wave/state.json"));
    const r = slots(root, "prepare", "--count", String(todos.split(",").length), "--todos", todos, ...more);
    expect([r.code, r.out.trim()]).toEqual([4, expect.stringMatching(new RegExp(`^LAUNCHED ${named}:`))]);
    expect(readFileSync(join(runDir(root), "wave/state.json")).equals(state)).toBe(true);
  };
  /** A second prepare of a wave marked serial: exit 1 before any slot or setup, with the wave state as it was. */
  const serialAgain = (root: string, wave: number, todos: string, ...more: string[]): void => {
    const state = readFileSync(join(runDir(root), "wave/state.json"));
    const r = slots(root, "prepare", "--count", String(todos.split(",").length), "--todos", todos, ...more);
    expect([r.code, r.out.trim()]).toEqual([1, `SLOTS: SERIAL; wave ${wave} is marked serial, so it builds one todo at a time; its wave state is unchanged`]);
    expect(readFileSync(join(runDir(root), "wave/state.json")).equals(state)).toBe(true);
  };

  test("a dirty slot exits 1 for a later wave, keeps its file, and marks that wave serial", () => {
    const root = fixture();
    const slot = slots(root, "prepare", "--count", "1", "--todos", "T1").json?.slots[0].path as string;
    write(slot, "stray.txt", "owner work\n");
    launchedAgain(root, "T1");
    passed(root, "T1", "T2");
    const r = slots(root, "prepare", "--count", "1", "--todos", "T3");
    expect(r.code).toBe(1);
    expect(r.out).toContain("slot 1 is dirty: stray.txt");
    expect(readFileSync(join(slot, "stray.txt"), "utf8")).toBe("owner work\n");
    expect(readWaveState(runDir(root))).toEqual({ wave: 2, serial: true, todos: {} });
  });

  test("marking serial keeps the todos of a wave state for the same wave", () => {
    const root = fixture();
    write(runDir(root), "wave/state.json", JSON.stringify({ wave: 1, serial: false, todos: { T1: { slot: 1, status: "merged", commit: "abcdef1", landed: "abcdef2" } } }));
    launchedAgain(root, "T1,T2", [], "T1");
    expect(existsSync(join(runDir(root), "slots"))).toBe(false);
    passed(root, "T1", "T2", "T3");
    const state = { wave: 2, serial: false, todos: { T3: { slot: 1, status: "merged", commit: "abcdef3", landed: "abcdef4" } } };
    write(runDir(root), "wave/state.json", JSON.stringify(state));
    write(join(runDir(root), "slots/1"), "not-a-worktree", "x\n");
    const r = slots(root, "prepare", "--count", "1", "--todos", "T4");
    expect(r.code).toBe(1);
    expect(r.out).toContain("is not a worktree of this project");
    expect(readWaveState(runDir(root))).toEqual({ ...state, serial: true });
  });

  test("a refused git worktree add exits 1 with git's reason for a later wave", () => {
    const root = fixture();
    const slot = slots(root, "prepare", "--count", "1", "--todos", "T1").json?.slots[0].path as string;
    rmSync(slot, { recursive: true, force: true });
    launchedAgain(root, "T1");
    passed(root, "T1", "T2");
    const r = slots(root, "prepare", "--count", "1", "--todos", "T3");
    expect(r.code).toBe(1);
    expect(r.out).toContain("slot 1: git worktree add refused:");
    expect(readWaveState(runDir(root))).toMatchObject({ wave: 2, serial: true });
  });

  test("a failed setup exits 1 and names the command, the same wave is then refused as serial, and a later wave's prepare runs it again", () => {
    const root = fixture({ ".cursor/worktrees.json": JSON.stringify({ "setup-worktree": ["exit 1"] }) });
    const digest = digestIn(slots(root, "prepare", "--count", "1", "--todos", "T1").out);
    const failed = (todos: string): void => {
      const r = slots(root, "prepare", "--count", "1", "--todos", todos, "--setup-digest", digest);
      expect(r.code).toBe(1);
      expect(r.out).toContain('slot 1: setup command "exit 1" exited 1');
      expect(existsSync(join(runDir(root), "slots/1.ok"))).toBe(false);
    };
    failed("T1");
    expect(readWaveState(runDir(root))).toMatchObject({ wave: 1, serial: true });
    serialAgain(root, 1, "T1", "--setup-digest", digest);
    passed(root, "T1", "T2");
    failed("T3");
    expect(readWaveState(runDir(root))).toMatchObject({ wave: 2, serial: true });
  });

  test("a slot without .ok is set up in each later wave until a run passes, then the setup is skipped", () => {
    const command = 'test -f "$ROOT_WORKTREE_PATH/allow" && echo run >> "$ROOT_WORKTREE_PATH/setup.log"';
    const root = fixture({ ".cursor/worktrees.json": JSON.stringify({ "setup-worktree": [command] }) });
    const digest = digestIn(slots(root, "prepare", "--count", "1", "--todos", "T1").out);
    for (const [todo, done] of [
      ["T1", []],
      ["T3", ["T1", "T2"]],
    ] as const) {
      passed(root, ...done);
      const r = slots(root, "prepare", "--count", "1", "--todos", todo, "--setup-digest", digest);
      expect(r.code).toBe(1);
      expect(r.out).toContain(`setup command ${JSON.stringify(command)} exited 1`);
    }
    serialAgain(root, 2, "T3", "--setup-digest", digest);
    writeFileSync(join(root, "allow"), "");
    passed(root, "T1", "T2", "T3", "T4");
    expect(slots(root, "prepare", "--count", "1", "--todos", "T5", "--setup-digest", digest).code).toBe(0);
    expect(existsSync(join(runDir(root), "slots/1.ok"))).toBe(true);
    launchedAgain(root, "T5", ["--setup-digest", digest]);
    passed(root, "T1", "T2", "T3", "T4", "T5");
    expect(slots(root, "prepare", "--count", "1", "--todos", "T6", "--setup-digest", digest).code).toBe(0);
    expect(readFileSync(join(root, "setup.log"), "utf8")).toBe("run\n");
  });

  test("without the digest or with a wrong one, prepare exits 3, prints the commands and digest, and runs nothing", () => {
    const command = 'touch "$ROOT_WORKTREE_PATH/made-by-setup"';
    const root = fixture({ ".cursor/worktrees.json": JSON.stringify({ "setup-worktree": [command] }) });
    const missing = slots(root, "prepare", "--count", "1", "--todos", "T1");
    expect(missing.code).toBe(3);
    expect(missing.out).toContain(JSON.stringify(command));
    const digest = digestIn(missing.out);
    const wrong = slots(root, "prepare", "--count", "1", "--todos", "T1", "--setup-digest", "0".repeat(64));
    expect(wrong.code).toBe(3);
    expect(wrong.out).toContain("does not match");
    expect(digestIn(wrong.out)).toBe(digest);
    expect(existsSync(join(root, "made-by-setup"))).toBe(false);
    expect(existsSync(join(runDir(root), "slots/1"))).toBe(false);
    expect(existsSync(join(runDir(root), "wave/state.json"))).toBe(false);
    expect(slots(root, "prepare", "--count", "1", "--todos", "T1", "--setup-digest", digest).code).toBe(0);
    expect(existsSync(join(root, "made-by-setup"))).toBe(true);
  });

  test("a count outside 1 to 3 is exit 2", () => {
    const root = fixture();
    expect(slots(root, "prepare", "--count", "4", "--todos", "T1,T2,T3,T4").code).toBe(2);
    expect(slots(root, "prepare", "--count", "0", "--todos", "T1").code).toBe(2);
    expect(slots(root, "prepare", "--todos", "T1").code).toBe(2);
  });

  test("--todos must name --count pending todos of the next wave", () => {
    const root = fixture();
    for (const args of [
      ["--count", "2", "--todos", "T1"],
      ["--count", "1", "--todos", "T3"],
      ["--count", "2", "--todos", "T1,T1"],
      ["--count", "1", "--todos", "x"],
    ]) {
      expect({ args, code: slots(root, "prepare", ...args).code }).toEqual({ args, code: 2 });
    }
    expect(existsSync(join(runDir(root), "slots"))).toBe(false);
  });

  test("with --todos the batch is recorded, and after its children ran a second prepare exits 4 and moves no slot", () => {
    const root = fixture();
    const first = slots(root, "prepare", "--count", "2", "--todos", "T1,T2");
    expect(first.code).toBe(0);
    expect(readWaveState(runDir(root))).toEqual({
      wave: 1,
      serial: false,
      todos: { T1: { slot: 1, status: "running", commit: null, landed: null }, T2: { slot: 2, status: "running", commit: null, landed: null } },
    });
    // The first child commits in its slot and returns; the coordinator restarts before the merge.
    const slot = first.json?.slots[0].path as string;
    write(slot, "t1.txt", "done\n");
    git(slot, "add", "-A");
    git(slot, "commit", "-q", "-m", "feat: part T1");
    const finished = git(slot, "rev-parse", "HEAD");
    const again = slots(root, "prepare", "--count", "2", "--todos", "T1,T2");
    expect(again.code).toBe(4);
    expect(again.out.trim()).toStartWith("LAUNCHED T1,T2:");
    expect(git(slot, "rev-parse", "HEAD")).toBe(finished);
    expect(readFileSync(join(slot, "t1.txt"), "utf8")).toBe("done\n");
    expect(readWaveState(runDir(root))?.serial).toBe(false);
  });

  test("a run directory outside the Git directory, or a symbolic link for wave, exits 2 and writes nothing there", () => {
    const outside = realpathSync(mkdtempSync(join(tmpdir(), "wave-slots-outside-")));
    dirs.push(outside);
    const root = fixture();
    write(root, "docs/plans/p/p.build.md", `# Build\n\n\`\`\`json\n${JSON.stringify({ schemaVersion: 2, runDir: outside, receipts: [{ todo: "T0", event: "pass" }] })}\n\`\`\`\n`);
    const away = slots(root, "prepare", "--count", "1", "--todos", "T1");
    expect(away.code).toBe(2);
    expect(away.out).toContain("resolves outside the project's Git directory");
    const linked = fixture();
    symlinkSync(outside, join(runDir(linked), "wave"));
    const r = slots(linked, "prepare", "--count", "1", "--todos", "T1");
    expect(r.code).toBe(2);
    expect(r.out).toContain("is a symbolic link");
    expect(readdirSync(outside)).toEqual([]);
    expect(existsSync(join(runDir(linked), "slots"))).toBe(false);
  });

  test("a slot that is a symbolic link to the main checkout exits 1 and leaves the owner's checkout and work untouched", () => {
    const root = fixture();
    write(root, "app.txt", "the owner's edit\n");
    mkdirSync(join(runDir(root), "slots"), { recursive: true });
    symlinkSync(root, join(runDir(root), "slots/1"));
    const head = git(root, "rev-parse", "HEAD");
    const r = slots(root, "prepare", "--count", "1", "--todos", "T1");
    expect(r.code).toBe(1);
    expect(r.out).toContain("slot 1:");
    expect(r.out).toContain("is a symbolic link");
    expect([git(root, "branch", "--show-current").trim(), git(root, "rev-parse", "HEAD"), readFileSync(join(root, "app.txt"), "utf8")]).toEqual(["main", head, "the owner's edit\n"]);
  });

  test("a setup script runs from a copy of the approved bytes, not from the live file", () => {
    const approved = 'printf approved > "$ROOT_WORKTREE_PATH/made-by-script"\n';
    const root = fixture({ ".cursor/worktrees.json": JSON.stringify({ "setup-worktree": "setup.sh" }), ".cursor/setup.sh": approved });
    const setup = readSetup(root);
    writeFileSync(join(root, ".cursor/setup.sh"), 'printf swapped > "$ROOT_WORKTREE_PATH/made-by-script"\n');
    const slot = realpathSync(mkdtempSync(join(tmpdir(), "wave-slots-slot-")));
    dirs.push(slot);
    runSetup({ root, runDir: runDir(root) }, setup, slot, 1);
    expect(readFileSync(join(root, "made-by-script"), "utf8")).toBe("approved");
    const copies = readdirSync(join(runDir(root), "setup"));
    expect(setup.kind).toBe("script");
    if (setup.kind === "script") expect(copies).toEqual([`${setup.digest}.sh`]);
    expect(readFileSync(join(runDir(root), "setup", copies[0]), "utf8")).toBe(approved);
  });

  test("a link planted at a temporary or final name never redirects a write out of the run directory", () => {
    const outside = realpathSync(mkdtempSync(join(tmpdir(), "wave-slots-outside-")));
    dirs.push(outside);
    const victim = join(outside, "victim");
    writeFileSync(victim, "the owner's file\n");
    // The wave state: a link at the old temporary name is never written through.
    const root = fixture();
    mkdirSync(join(runDir(root), "wave"), { recursive: true });
    symlinkSync(victim, join(runDir(root), "wave/state.json.tmp"));
    expect(slots(root, "prepare", "--count", "1", "--todos", "T1").code).toBe(0);
    expect(lstatSync(join(runDir(root), "wave/state.json")).isFile()).toBe(true);
    expect(readWaveState(runDir(root))).toMatchObject({ todos: { T1: { slot: 1, status: "running" } } });
    // The approved script copy: a link at the old temporary name is passed by, and one at the final name is refused.
    const approved = 'printf approved > "$ROOT_WORKTREE_PATH/made-by-script"\n';
    const scripted = fixture({ ".cursor/worktrees.json": JSON.stringify({ "setup-worktree": "setup.sh" }), ".cursor/setup.sh": approved });
    const setup = readSetup(scripted);
    const copy = join(runDir(scripted), `setup/${setup.kind === "script" ? setup.digest : ""}.sh`);
    mkdirSync(join(runDir(scripted), "setup"), { recursive: true });
    symlinkSync(victim, `${copy}.tmp`);
    const slot = realpathSync(mkdtempSync(join(tmpdir(), "wave-slots-slot-")));
    dirs.push(slot);
    runSetup({ root: scripted, runDir: runDir(scripted) }, setup, slot, 1);
    expect(readFileSync(join(scripted, "made-by-script"), "utf8")).toBe("approved");
    rmSync(copy);
    symlinkSync(victim, copy);
    expect(() => runSetup({ root: scripted, runDir: runDir(scripted) }, setup, slot, 1)).toThrow("is not a regular file");
    expect(readFileSync(victim, "utf8")).toBe("the owner's file\n");
  });
});

describe("wave-slots slot writes", () => {
  /** A project whose copy list names the ignored `cache/`, with one slot prepared for wave 1, whose todos then pass, so the prepare of wave 2 copies `cache/deep/item.txt` again. */
  function copyFixture(): { root: string; slot: string } {
    const root = fixture({ ".worktreeinclude": "cache/\n", ".gitignore": "cache\n" });
    write(root, "cache/deep/item.txt", "cached\n");
    const first = slots(root, "prepare", "--count", "1", "--todos", "T1");
    expect(first.code).toBe(0);
    const slot = first.json?.slots[0].path as string;
    expect(readFileSync(join(slot, "cache/deep/item.txt"), "utf8")).toBe("cached\n");
    rmSync(join(runDir(root), "slots/1.ok"));
    rmSync(join(slot, "cache"), { recursive: true });
    passed(root, "T1", "T2");
    return { root, slot };
  }

  const outsideDir = (): string => {
    const outside = realpathSync(mkdtempSync(join(tmpdir(), "wave-slots-outside-")));
    dirs.push(outside);
    writeFileSync(join(outside, "owner.txt"), "the owner's file\n");
    return outside;
  };
  const listing = (dir: string): string[] => readdirSync(dir, { recursive: true }).map(String).sort();

  test("slot writes: P1, a copy list entry two levels below a slot directory that links out of the slot exits 1 and makes nothing there", () => {
    const outside = outsideDir();
    const { root, slot } = copyFixture();
    symlinkSync(outside, join(slot, "cache"));
    const before = listing(outside);
    const r = slots(root, "prepare", "--count", "1", "--todos", "T3");
    expect(r.code).toBe(1);
    expect(r.out).toContain("SLOTS: SERIAL");
    expect(r.out).toContain("cache/deep/item.txt cannot be copied");
    expect(listing(outside)).toEqual(before);
    expect(lstatSync(join(slot, "cache")).isSymbolicLink()).toBe(true);
  });

  test("slot writes: P2, a copy list entry whose parent in the slot is a regular file exits 1 and makes nothing", () => {
    const outside = outsideDir();
    const { root, slot } = copyFixture();
    writeFileSync(join(slot, "cache"), "a file\n");
    const before = listing(slot);
    const outsideBefore = listing(outside);
    const r = slots(root, "prepare", "--count", "1", "--todos", "T3");
    expect(r.code).toBe(1);
    expect(r.out).toContain("SLOTS: SERIAL");
    expect(r.out).toContain("is not a directory");
    expect(listing(outside)).toEqual(outsideBefore);
    expect(listing(slot)).toEqual(before);
    expect(readFileSync(join(slot, "cache"), "utf8")).toBe("a file\n");
    expect(existsSync(join(runDir(root), "slots/1.ok"))).toBe(false);
  });

  test("slot writes: P3, a run-directory write whose directory setup is a link is refused and writes nothing there", () => {
    const outside = outsideDir();
    const approved = 'printf approved > "$ROOT_WORKTREE_PATH/made-by-script"\n';
    const root = fixture({ ".cursor/worktrees.json": JSON.stringify({ "setup-worktree": "setup.sh" }), ".cursor/setup.sh": approved });
    const setup = readSetup(root);
    symlinkSync(outside, join(runDir(root), "setup"));
    const slot = realpathSync(mkdtempSync(join(tmpdir(), "wave-slots-slot-")));
    dirs.push(slot);
    const before = listing(outside);
    expect(() => runSetup({ root, runDir: runDir(root) }, setup, slot, 1)).toThrow("is not a directory");
    expect(writeInRun(runDir(root), "setup/deeper/file", "x\n")).toContain("is not a directory");
    expect(listing(outside)).toEqual(before);
    expect(existsSync(join(root, "made-by-script"))).toBe(false);
  });

  test("slot writes: P4, slots as a link is refused before any slot is made", () => {
    const outside = outsideDir();
    const root = fixture();
    symlinkSync(outside, join(runDir(root), "slots"));
    const before = listing(outside);
    const r = slots(root, "prepare", "--count", "1", "--todos", "T1");
    expect(r.code).toBe(2);
    expect(r.out).toContain("is a symbolic link");
    expect(listing(outside)).toEqual(before);
    expect(worktrees(root).match(/^worktree /gm)).toHaveLength(1);
  });
});

describe("wave-slots same checkout", () => {
  test("same checkout: E5, prepare under a caller's GIT_DIR and GIT_INDEX_FILE exits 0, and both slots are worktrees of the project at --root", () => {
    const root = fixture();
    const other = fixture();
    const otherIndex = join(gitDir(other), "index");
    const indexBefore = readFileSync(otherIndex);
    const p = spawnSync("bun", [SLOTS, "prepare", PLAN, "--root", root, "--count", "2", "--todos", "T1,T2"], { cwd: root, env: { ...GIT_ENV, GIT_DIR: gitDir(other), GIT_INDEX_FILE: otherIndex }, encoding: "utf8" });
    expect(p.status).toBe(0);
    const paths = (JSON.parse(p.stdout.trim()) as { slots: { path: string }[] }).slots.map((s) => s.path);
    expect(paths).toEqual([join(runDir(root), "slots/1"), join(runDir(root), "slots/2")]);
    for (const path of paths) {
      expect(worktrees(root)).toContain(`worktree ${path}\n`);
      expect(git(path, "rev-parse", "--path-format=absolute", "--git-common-dir").trim()).toBe(gitDir(root));
      expect(git(path, "rev-parse", "HEAD")).toBe(git(root, "rev-parse", "HEAD"));
    }
    expect(worktrees(other).match(/^worktree /gm)).toHaveLength(1);
    expect(readFileSync(otherIndex).equals(indexBefore)).toBe(true);
  });
});

describe("wave-slots no project command", () => {
  const REFUSED = "SLOTS: SERIAL; the git setup can run a project command on a working file: ";
  /** A directory outside the fixture for the marker files and the programs that make them. */
  const outside = (): string => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "wave-slots-markers-")));
    dirs.push(dir);
    return dir;
  };
  /** Shows that a plain git call in the fixture makes the marker, then removes it. */
  const firesOnPlainGit = (marker: string, call: () => void): void => {
    rmSync(marker, { force: true });
    call();
    expect(existsSync(marker)).toBe(true);
    rmSync(marker);
  };
  const FILTERED = { ".gitattributes": "data.txt filter=probe\n", "data.txt": "data\n" };
  /** Exit 1 with the reason, no slot, and the wave marked serial. */
  const refused = (root: string, reason: string): void => {
    const r = slots(root, "prepare", "--count", "1", "--todos", "T1");
    expect(r.code).toBe(1);
    expect(r.out).toContain(`${REFUSED}${reason}`);
    expect(existsSync(join(runDir(root), "slots"))).toBe(false);
    expect(readWaveState(runDir(root))).toEqual({ wave: 1, serial: true, todos: {} });
  };

  test("no project command: X5, prepare with a filter driver configured that a path of HEAD names exits 1, makes no slot, and runs no smudge", () => {
    const root = fixture(FILTERED);
    const marker = join(outside(), "smudge-ran");
    git(root, "config", "filter.probe.smudge", `touch '${marker}' && cat`);
    git(root, "config", "filter.probe.clean", "cat");
    firesOnPlainGit(marker, () => {
      rmSync(join(root, "data.txt"));
      git(root, "checkout", "--", "data.txt");
    });
    refused(root, "the git configuration holds a filter driver command, filter.probe.smudge");
    expect(existsSync(marker)).toBe(false);
  });

  test("no project command: X6, prepare with a conditional include that configures the driver only for a linked worktree exits 1, makes no slot, and runs no smudge", () => {
    const root = fixture(FILTERED);
    const dir = outside();
    const marker = join(dir, "smudge-ran");
    const include = join(dir, "linked.gitconfig");
    writeFileSync(include, `[filter "probe"]\n\tsmudge = touch '${marker}' && cat\n\tclean = cat\n`);
    git(root, "config", `includeIf.gitdir:${gitDir(root)}/worktrees/**.path`, include);
    // The main checkout does not take the include; a plain linked worktree does.
    firesOnPlainGit(marker, () => git(root, "worktree", "add", "-q", "--detach", join(dir, "plain"), "HEAD"));
    refused(root, `the git configuration holds a conditional include, includeif.gitdir:${gitDir(root)}/worktrees/**.path`);
    expect(existsSync(marker)).toBe(false);
  });

  test("no project command: X7, prepare with per-worktree configuration turned on exits 1 and makes no slot", () => {
    const root = fixture();
    git(root, "config", "extensions.worktreeConfig", "true");
    refused(root, "the git configuration turns on per-worktree configuration, extensions.worktreeConfig");
  });

  test("no project command: X8, prepare with core.fsmonitor naming a hook exits 0 and never runs the hook", () => {
    const root = fixture();
    const dir = outside();
    const marker = join(dir, "monitor-ran");
    const hook = join(dir, "monitor-hook");
    writeFileSync(hook, `#!/bin/sh\ntouch '${marker}'\nexit 1\n`, { mode: 0o755 });
    git(root, "config", "core.fsmonitor", hook);
    firesOnPlainGit(marker, () => git(root, "status", "--porcelain"));
    const r = slots(root, "prepare", "--count", "2", "--todos", "T1,T2");
    expect(existsSync(marker)).toBe(false);
    expect(r.code).toBe(0);
    expect(r.json?.slots.map((s) => s.slot)).toEqual([1, 2]);
  });

  test("no project command: X12, prepare where HEAD holds a submodule exits 1 and makes no slot", () => {
    const root = fixture();
    const lib = outside();
    git(lib, "init", "-q");
    writeFileSync(join(lib, "engine.h"), "int engine_start(void);\n");
    git(lib, "add", "-A");
    git(lib, "commit", "-q", "-m", "engine");
    git(root, "-c", "protocol.file.allow=always", "submodule", "add", "-q", lib, "lib/engine");
    git(root, "commit", "-q", "-m", "add the engine");
    refused(root, "HEAD's tree holds a submodule, lib/engine");
  });
});

describe("wave-slots unfinished first", () => {
  const statePath = (root: string): string => join(runDir(root), "wave/state.json");

  test("unfinished first: S1, prepare without --todos exits 2 and makes nothing", () => {
    const root = fixture();
    const r = slots(root, "prepare", "--count", "1");
    expect(r.code).toBe(2);
    expect(r.out).toContain("prepare needs --todos");
    expect(existsSync(join(runDir(root), "slots"))).toBe(false);
    expect(existsSync(statePath(root))).toBe(false);
    expect(worktrees(root).match(/^worktree /gm)).toHaveLength(1);
  });

  test("unfinished first: S2, prepare while a todo is committed or merged without a receipt exits 4, names it, and moves no slot", () => {
    for (const status of ["committed", "merged"]) {
      const root = fixture();
      const slot = slots(root, "prepare", "--count", "1", "--todos", "T1").json?.slots[0].path as string;
      const at = git(slot, "rev-parse", "HEAD");
      write(root, "app.txt", "two\n");
      git(root, "commit", "-q", "-am", "T1 landed");
      const landed = git(root, "rev-parse", "HEAD").trim();
      write(runDir(root), "wave/state.json", `${JSON.stringify({ wave: 1, serial: false, todos: { T1: { slot: 1, status, commit: "abcdef1", landed } } })}\n`);
      const state = readFileSync(statePath(root));
      const r = slots(root, "prepare", "--count", "1", "--todos", "T2");
      expect([status, r.code, r.out.trim()]).toEqual([status, 4, expect.stringMatching(/^LAUNCHED T1: /)]);
      expect(git(slot, "rev-parse", "HEAD")).toBe(at);
      expect(readFileSync(statePath(root)).equals(state)).toBe(true);
      expect(existsSync(join(runDir(root), "slots/2"))).toBe(false);
    }
  });

  test("unfinished first: S3, prepare in a serial wave that holds a ready todo exits 1, touches no slot, and leaves the wave state as it was", () => {
    const root = fixture();
    const text = JSON.stringify({ wave: 1, serial: true, todos: { T1: { slot: 1, status: "ready", commit: "abcdef1", landed: null } } });
    write(runDir(root), "wave/state.json", text);
    const r = slots(root, "prepare", "--count", "1", "--todos", "T2");
    expect([r.code, r.out.trim()]).toEqual([1, "SLOTS: SERIAL; wave 1 is marked serial, so it builds one todo at a time; its wave state is unchanged"]);
    expect(readFileSync(statePath(root), "utf8")).toBe(text);
    expect(existsSync(join(runDir(root), "slots"))).toBe(false);
  });
});

describe("wave-slots cleanup", () => {
  test("prints one git worktree remove line per slot and removes nothing", () => {
    const root = fixture();
    const paths = slots(root, "prepare", "--count", "2", "--todos", "T1,T2").json?.slots.map((s) => s.path) ?? [];
    const r = slots(root, "cleanup");
    expect(r.code).toBe(0);
    expect(r.out.trim().split("\n")).toEqual(paths.map((p) => `git worktree remove ${p}`));
    for (const p of paths) {
      expect(existsSync(p)).toBe(true);
      expect(worktrees(root)).toContain(`worktree ${p}\n`);
    }
  });
});
