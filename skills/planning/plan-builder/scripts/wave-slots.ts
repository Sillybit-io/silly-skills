#!/usr/bin/env bun
/**
 * wave-slots — makes, reuses, and lists the slot worktrees that hold a
 * parallel wave's todos. `--help` prints the arguments, the output, and the
 * exit codes.
 *
 * A slot is a detached linked worktree at `<run directory>/slots/<k>`, at the
 * main checkout's HEAD; the run directory is the build record's `runDir`. A
 * slot gets its setup until one run succeeds, and then `<k>.ok` beside it
 * records that. The setup comes from the project: the `setup-worktree` keys
 * of `.cursor/worktrees.json`, or without that file, the ignored files that a
 * `.worktreeinclude` list matches, which are copied. Setup commands run only
 * when `--setup-digest` names their digest, so the owner approves each list
 * before it runs. The script installs nothing of its own, never removes a
 * slot or a file in one, and runs git with hooks and the monitor off, so no
 * project command runs apart from an approved setup. `cleanup` prints the
 * removal commands and runs none.
 */

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import type { Stats } from "node:fs";
import { closeSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeSync } from "node:fs";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import type * as Validator from "../../plan-review/scripts/validate-plan.ts";

const VALIDATOR = resolve(dirname(import.meta.path), "../../plan-review/scripts/validate-plan.ts");

export const USAGE = `Usage: wave-slots prepare <plan> --count <n> --todos <T<n>,...> [--setup-digest <sha256>] [--root <project>]
       wave-slots cleanup <plan> [--root <project>]

prepare makes or reuses slots 1 to <n>, at most 3, at <run directory>/slots/<k>,
each a detached worktree at the main checkout's HEAD. A reused slot must be
clean. A slot without <k>.ok gets the project's setup first: the commands of
.cursor/worktrees.json, or else the ignored files .worktreeinclude matches.
Setup commands run only with --setup-digest set to their digest. --todos is
required: it names the <n> todos of the next wave the slots are for, in order,
and the wave state then records each as running in its slot.

Prints one JSON line, {"slots": [{"slot", "path"}]}, and exits 0. Exit 1: a
slot could not be prepared, or the git setup can run a project command on a
working file: the git configuration holds a filter driver command, a
conditional include, or per-worktree configuration, or the checkout holds a
submodule or a nested repository, checked before any slot is made, reused, or
moved. It prints "SLOTS: SERIAL; <reason>" and marks the wave serial in
<run directory>/wave/state.json. A wave the wave state already marks serial
also exits 1, before any slot is touched, and its wave state stays as it was.
Exit 2: a bad argument, such as a missing --todos, or an unreadable input.
Exit 3: the project has setup commands and --setup-digest is missing or
wrong; it prints the commands and their digest, and runs nothing. Exit 4: the
wave state holds a todo of this wave as running, ready, blocked, committed, or
merged without its pass receipt; it prints "LAUNCHED <ids>: <reason>" and
changes nothing.

cleanup prints one "git worktree remove <path>" line per slot and removes
nothing.`;

type V = typeof Validator;
type Args = { command: "prepare" | "cleanup"; plan: string; root: string; count: number; todos: string[]; digest?: string };
/** The setup a project declares: commands to run, or ignored files to copy. A script keeps the bytes its digest covers. */
type Setup = { kind: "none" } | { kind: "commands"; source: string; commands: string[]; digest: string } | { kind: "script"; source: string; script: string; bytes: Buffer; digest: string } | { kind: "copy"; files: string[] };
type Context = { v: V; root: string; runDir: string; head: string; wave: number | null; waveTodos: string[]; passed: Set<string> };

const MAX_SLOTS = 3;
/** Git's variables that name one repository; a command in a slot drops them, and they are the fallback when git cannot list its own. */
const REPOSITORY_ENV = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_COMMON_DIR", "GIT_NAMESPACE", "GIT_PREFIX"];

let localNames: string[] | null = null;

/** The names a wave script drops: those `git rev-parse --local-env-vars` prints, joined with REPOSITORY_ENV, which alone is the fallback. */
export function repositoryEnvNames(): string[] {
  if (localNames === null) {
    const env: Record<string, string | undefined> = { ...process.env };
    for (const name of REPOSITORY_ENV) delete env[name];
    const p = spawnSync("git", ["-c", "core.fsmonitor=false", "rev-parse", "--local-env-vars"], { env, encoding: "utf8" });
    const listed = p.status === 0 ? (p.stdout ?? "").split("\n").filter((name) => /^GIT_[A-Z0-9_]+$/.test(name)) : [];
    localNames = [...new Set([...listed, ...REPOSITORY_ENV])];
  }
  return [...localNames];
}

const MONITOR_OFF: Record<string, string> = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: "false" };

/** Runs `body` with the names of repositoryEnvNames removed from `process.env` and the file system monitor set off there, so in-process git calls such as the receipt command's run no monitor hook; puts each name back after, even when `body` throws. */
export function withoutRepositoryEnv<T>(body: () => T): T {
  const saved = [...new Set([...repositoryEnvNames(), ...Object.keys(MONITOR_OFF)])].map((name) => [name, process.env[name]] as const);
  for (const [name] of saved) delete process.env[name];
  Object.assign(process.env, MONITOR_OFF);
  try {
    return body();
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

/** An expected stop: a message and the exit code it ends with. An exit 1 marks the wave serial unless `mark` is false. */
class Stop extends Error {
  constructor(
    message: string,
    readonly code: 1 | 2 | 3 | 4,
    readonly mark = true,
  ) {
    super(message);
  }
}

function cleanEnv(extra: Record<string, string> = {}): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env, ...extra };
  for (const name of REPOSITORY_ENV) delete env[name];
  return env;
}

/** Git in `cwd`, with hooks off, so a checkout runs no project command. */
function git(cwd: string, args: string[], input?: string): { code: number; out: string; err: string } {
  const p = spawnSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], { cwd, input, env: cleanEnv(), encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return { code: p.status ?? 1, out: p.stdout ?? "", err: (p.stderr ?? "").trim() };
}

const lastLine = (text: string): string => text.split("\n").filter(Boolean).pop() ?? "no message";
const inside = (parent: string, child: string): boolean => child.startsWith(parent + sep);

function parseArgs(argv: string[]): Args | "help" | string {
  if (argv.includes("--help") || argv.includes("-h")) return "help";
  const [command, ...rest] = argv;
  if (command !== "prepare" && command !== "cleanup") return "the first argument must be prepare or cleanup";
  const given: Record<string, string> = {};
  let plan: string | undefined;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (["--count", "--todos", "--setup-digest", "--root"].includes(arg)) {
      const value = rest[++i];
      if (value === undefined || value === "") return `${arg} needs a value`;
      if (arg in given) return `${arg} is given twice`;
      given[arg] = value;
    } else if (arg.startsWith("-")) return `unknown argument ${JSON.stringify(arg)}`;
    else if (plan === undefined) plan = arg;
    else return `unexpected argument ${JSON.stringify(arg)}`;
  }
  if (plan === undefined) return "a plan path is required";
  if (command === "cleanup") {
    if ("--count" in given || "--todos" in given || "--setup-digest" in given) return "cleanup takes only the plan and --root";
    return { command, plan, root: given["--root"] ?? ".", count: 0, todos: [] };
  }
  const count = Number(given["--count"]);
  if (!/^\d+$/.test(given["--count"] ?? "") || count < 1 || count > MAX_SLOTS) return `--count needs a number from 1 to ${MAX_SLOTS}`;
  if (!("--todos" in given)) return "prepare needs --todos, the todos of the next wave the slots are for";
  const todos = given["--todos"].split(",").map((s) => s.trim());
  if (todos.some((id) => !/^T\d+$/.test(id)) || new Set(todos).size !== todos.length) return "--todos needs distinct todo ids such as T1,T2";
  if (todos.length !== count) return `--todos names ${todos.length} todos, but --count is ${count}`;
  return { command, plan, root: given["--root"] ?? ".", count, todos, digest: given["--setup-digest"] };
}

/** The run directory, HEAD, and the wave of the next todo, read from the plan and its build record. */
function load(v: V, args: Args): Context {
  const root = resolve(args.root);
  if (!v.isGitRoot(root)) throw new Stop(`${root} is not the top of a git checkout; slots need git`, 2);
  const planAbs = resolve(root, args.plan);
  if (!inside(root, planAbs)) throw new Stop(`the plan ${JSON.stringify(args.plan)} is outside the root`, 2);
  const planRel = planAbs
    .slice(root.length + 1)
    .split(sep)
    .join("/");
  const files = v.planFiles(planRel);
  let planText: string;
  let buildText: string;
  try {
    planText = readFileSync(planAbs, "utf8");
    buildText = readFileSync(resolve(root, files.build), "utf8");
  } catch {
    throw new Stop(`cannot read the plan ${planRel} or its build record ${files.build}`, 2);
  }
  const merged = v.buildRecord(buildText);
  const record = merged !== null && !("error" in merged) ? merged.value : null;
  if (record === null || typeof record !== "object" || Array.isArray(record)) throw new Stop(`the build record ${files.build} is malformed`, 2);
  const run = resolveRunDir(v, root, (record as Record<string, unknown>).runDir);
  if ("error" in run) throw new Stop(run.error, 2);
  const head = git(root, ["rev-parse", "--verify", "HEAD^{commit}"]);
  if (head.code !== 0) throw new Stop("the main checkout has no HEAD commit", 2);
  const receipts = Array.isArray((record as Record<string, unknown>).receipts) ? ((record as Record<string, unknown>).receipts as Record<string, unknown>[]) : [];
  const plan = v.parsePlan(planText);
  const passed = new Set(receipts.filter((r) => r.event === "pass").map((r) => String(r.todo)));
  const wave = nextWave(plan, receipts);
  const waveTodos = plan.waves.find((w) => w.wave === wave)?.todos ?? [];
  return { v, root: realpathSync(root), runDir: run.dir, head: head.out.trim(), wave, waveTodos, passed };
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/** The record's run directory, canonical and inside the Git directory, with no symbolic link where the wave scripts write. */
export function resolveRunDir(v: V, root: string, named: unknown): { dir: string } | { error: string } {
  if (typeof named !== "string" || named.trim() === "" || named.includes("\0") || named.split(/[\\/]/).includes("..")) return { error: "the build record has no usable runDir" };
  const dir = v.resolveSnapshot(root, named, true);
  if (!existsSync(dir)) return { error: `the run directory ${dir} does not exist` };
  const real = realpathSync(dir);
  const gitDirs = ["--absolute-git-dir", "--git-common-dir"]
    .map((flag) => git(root, ["rev-parse", "--path-format=absolute", flag]))
    .filter((p) => p.code === 0 && existsSync(p.out.trim()))
    .map((p) => realpathSync(p.out.trim()));
  if (!gitDirs.some((g) => inside(g, real))) return { error: `the run directory ${dir} resolves outside the project's Git directory` };
  for (const rel of ["wave", "wave/state.json", "slots"]) {
    if (isLink(join(real, rel))) return { error: `${join(real, rel)} is a symbolic link; the wave scripts write only inside the run directory` };
  }
  return { dir: real };
}

/** Slot k when it is a real directory right under `slots/` and a worktree of this project; never a link or the main checkout. */
export function checkedSlot(root: string, runDir: string, k: number): { path: string } | { error: string } {
  const slots = join(runDir, "slots");
  const slot = join(slots, String(k));
  if (isLink(slots) || isLink(slot)) return { error: `slot ${k}: ${slot} is a symbolic link` };
  if (!existsSync(slot)) return { error: `slot ${k}: ${slot} does not exist` };
  if (realpathSync(slot) !== join(realpathSync(slots), String(k)) || !inside(runDir, realpathSync(slot))) return { error: `slot ${k}: ${slot} resolves outside ${slots}` };
  const top = git(slot, ["rev-parse", "--show-toplevel"]);
  const common = git(slot, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const ours = git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (top.code !== 0 || !existsSync(top.out.trim()) || realpathSync(top.out.trim()) !== realpathSync(slot) || common.code !== 0 || common.out.trim() !== ours.out.trim()) return { error: `slot ${k}: ${slot} is not a worktree of this project` };
  return { path: slot };
}

/** The entry at `path` itself, never what a link points to; null when nothing is there. */
function lstatOrNull(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

/**
 * Makes `dir` below `base`, a directory the caller verified, one level at a time. A level that exists must
 * be a real directory by `lstat`, never a link; a missing level is made alone and checked again. The first
 * level that is not a directory stops it, so nothing is made past it. Returns the refusal, or null.
 */
export function makeDirs(base: string, dir: string, mode = 0o777): string | null {
  if (dir !== base && !inside(base, dir)) return `${dir} is outside ${base}`;
  let at = base;
  for (const part of dir.slice(base.length).split(sep).filter(Boolean)) {
    at = join(at, part);
    let found = lstatOrNull(at);
    if (found === null) {
      try {
        mkdirSync(at, { mode });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") return `cannot make ${at}: ${(error as Error).message}`;
      }
      found = lstatOrNull(at);
    }
    if (found === null || !found.isDirectory()) return `${at} is not a directory; the wave scripts make directories only through real directories`;
  }
  return null;
}

/**
 * Writes `data` to `rel` inside the canonical run directory: into a new private file, created exclusively
 * beside the destination, then renamed over it. A link or a non-directory on the way, or a destination
 * that is not a regular file, is refused before anything is written. Returns the refusal, or null.
 */
export function writeInRun(runDir: string, rel: string, data: string | Buffer, mode = 0o600): string | null {
  const target = join(runDir, rel);
  const dir = dirname(target);
  if (!inside(runDir, target)) return `${target} is outside the run directory`;
  const refused = makeDirs(runDir, dir, 0o700);
  if (refused !== null) return refused;
  try {
    if (realpathSync(dir) !== dir) return `${dir} resolves outside the run directory`;
  } catch (error) {
    return `cannot read ${dir}: ${(error as Error).message}`;
  }
  if ((existsSync(target) || isLink(target)) && !lstatSync(target).isFile()) return `${target} is not a regular file`;
  const temp = join(dir, `.${basename(target)}.${randomBytes(8).toString("hex")}.tmp`);
  let fd: number;
  try {
    fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), mode);
  } catch (error) {
    return `cannot create ${temp}: ${(error as Error).message}`;
  }
  try {
    try {
      const bytes = typeof data === "string" ? Buffer.from(data) : data;
      for (let done = 0; done < bytes.length; ) done += writeSync(fd, bytes, done, bytes.length - done);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, target);
    return null;
  } catch (error) {
    rmSync(temp, { force: true });
    return `cannot write ${target}: ${(error as Error).message}`;
  }
}

/** The wave of the active todo, or else of the first todo without a pass receipt, in T0-then-wave order. */
function nextWave(plan: Validator.ParsedPlan, receipts: Record<string, unknown>[]): number | null {
  const passed = new Set<string>();
  let active: string | null = null;
  for (const r of receipts) {
    if (r.event === "pass") passed.add(String(r.todo));
    if (r.event === "recovery") active = String(r.todo);
    if ((r.event === "pass" || r.event === "block") && r.todo === active) active = null;
  }
  const waves = [...plan.waves].sort((a, b) => a.wave - b.wave);
  const next = active ?? waves.flatMap((w) => w.todos).find((id) => !passed.has(id));
  return waves.find((w) => next !== undefined && w.todos.includes(next))?.wave ?? null;
}

/** Writes the wave state; a refused write is a Stop with exit 1. */
function writeState(ctx: Context, state: Validator.WaveState): void {
  const refused = writeInRun(ctx.runDir, "wave/state.json", `${JSON.stringify(state, null, 2)}\n`);
  if (refused !== null) throw new Stop(refused, 1);
}

/** Marks the next todo's wave serial, keeping its todos. A file that is not a wave state already reads as serial and is left alone. */
function markSerial(ctx: Context): string {
  if (ctx.wave === null) return "no pending wave to mark serial";
  const state = ctx.v.readWaveState(ctx.runDir);
  if (state === "invalid") return `wave ${ctx.wave} reads as serial`;
  const refused = writeInRun(ctx.runDir, "wave/state.json", `${JSON.stringify(state !== null && state.wave === ctx.wave ? { ...state, serial: true } : { wave: ctx.wave, serial: true, todos: {} }, null, 2)}\n`);
  return refused === null ? `wave ${ctx.wave} marked serial` : `wave ${ctx.wave} not marked serial: ${refused}`;
}

/** The statuses of a todo whose work a batch started and no pass receipt finished yet. A failed todo is not one: its work is in the main checkout. */
const UNFINISHED = ["running", "ready", "blocked", "committed", "merged"];

/** The todos of the next wave that the wave state holds as unfinished and that have no pass receipt, in wave order. */
function unfinished(ctx: Context, state: Validator.WaveState | null | "invalid"): string[] {
  if (state === null || state === "invalid" || state.wave !== ctx.wave) return [];
  return ctx.waveTodos.filter((id) => !ctx.passed.has(id) && UNFINISHED.includes(state.todos[id]?.status ?? ""));
}

/** Records the batch: each listed todo as running in its slot, keeping the wave's other entries. */
function recordBatch(ctx: Context, todos: string[]): void {
  const read = ctx.v.readWaveState(ctx.runDir);
  const base = read !== null && read !== "invalid" && read.wave === ctx.wave ? read : { wave: ctx.wave as number, serial: false, todos: {} };
  const state: Validator.WaveState = { ...base, todos: { ...base.todos } };
  todos.forEach((id, i) => {
    state.todos[id] = { slot: i + 1, status: "running", commit: null, landed: null };
  });
  writeState(ctx, state);
}

/** The setup `.cursor/worktrees.json` declares for this platform, or else the copy list of `.worktreeinclude`. */
export function readSetup(root: string, platform: NodeJS.Platform = process.platform): Setup {
  const file = join(root, ".cursor", "worktrees.json");
  if (!existsSync(file)) return copyList(root);
  let config: unknown;
  try {
    config = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Stop(".cursor/worktrees.json is not valid JSON", 1);
  }
  if (config === null || typeof config !== "object" || Array.isArray(config)) throw new Stop(".cursor/worktrees.json is not a JSON object", 1);
  const keys = { darwin: "setup-worktree-unix", linux: "setup-worktree-unix", win32: "setup-worktree-windows" } as Record<string, string>;
  const own = keys[platform];
  const key = own !== undefined && own in config ? own : "setup-worktree";
  const value = (config as Record<string, unknown>)[key];
  if (value === undefined) return { kind: "none" };
  const source = `.cursor/worktrees.json, ${key}`;
  if (Array.isArray(value) && value.every((c) => typeof c === "string")) {
    return { kind: "commands", source, commands: value, digest: digestOf({ key, commands: value }) };
  }
  if (typeof value === "string" && value.trim() !== "") {
    const script = resolve(dirname(file), value);
    if (!inside(root, script)) throw new Stop(`the setup script ${JSON.stringify(value)} is outside the project`, 1);
    let bytes: Buffer;
    try {
      bytes = readFileSync(script);
    } catch {
      throw new Stop(`cannot read the setup script ${JSON.stringify(value)}`, 1);
    }
    const rel = script
      .slice(root.length + 1)
      .split(sep)
      .join("/");
    return { kind: "script", source, script: rel, bytes, digest: digestOf({ key, script: rel, sha256: sha256(bytes) }) };
  }
  throw new Stop(`${key} in .cursor/worktrees.json is neither a list of commands nor a script path`, 1);
}

const sha256 = (data: string | Buffer): string => new Bun.CryptoHasher("sha256").update(data).digest("hex");
const digestOf = (value: unknown): string => sha256(JSON.stringify(value));

/** The untracked files that `.worktreeinclude` matches and that git also ignores; git does the pattern matching. */
function copyList(root: string): Setup {
  const list = join(root, ".worktreeinclude");
  if (!existsSync(list)) return { kind: "none" };
  const matched = git(root, ["ls-files", "-z", "--others", "--ignored", `--exclude-from=${list}`]);
  if (matched.code !== 0) throw new Stop(`git cannot read .worktreeinclude: ${lastLine(matched.err)}`, 1);
  const candidates = matched.out.split("\0").filter(Boolean);
  if (candidates.length === 0) return { kind: "copy", files: [] };
  const ignored = git(root, ["check-ignore", "-z", "--stdin"], `${candidates.join("\0")}\0`);
  if (ignored.code > 1) throw new Stop(`git check-ignore failed: ${lastLine(ignored.err)}`, 1);
  return { kind: "copy", files: ignored.out.split("\0").filter(Boolean).sort() };
}

/** Exit 3 unless the given digest matches the setup commands; a copy list or no setup needs none. */
function approve(setup: Setup, given: string | undefined): void {
  if (setup.kind !== "commands" && setup.kind !== "script") return;
  if (given === setup.digest) return;
  const lines = setup.kind === "commands" ? setup.commands.map((c) => `  ${JSON.stringify(c)}`) : [`  run the script ${JSON.stringify(setup.script)}`];
  const why = given === undefined ? "needs the owner's approval" : "does not match the given --setup-digest";
  throw new Stop([`SETUP: the slot setup from ${setup.source} ${why}. It runs in each new slot, with ROOT_WORKTREE_PATH set to the main checkout:`, ...lines, `setup digest: ${setup.digest}`].join("\n"), 3);
}

/** Makes slot k at HEAD, or checks that the existing one is a clean worktree of this project and moves it to HEAD. */
function placeSlot(ctx: Context, k: number): string {
  const slots = join(ctx.runDir, "slots");
  const refused = makeDirs(ctx.runDir, slots);
  if (refused !== null) throw new Stop(refused, 1);
  if (isLink(slots) || !inside(ctx.runDir, realpathSync(slots))) throw new Stop(`${slots} resolves outside the run directory`, 1);
  const slot = join(slots, String(k));
  if (!existsSync(slot) && !isLink(slot)) {
    const add = git(ctx.root, ["worktree", "add", "--detach", slot, ctx.head]);
    if (add.code !== 0) throw new Stop(`slot ${k}: git worktree add refused: ${lastLine(add.err)}`, 1);
    return slot;
  }
  // Checked before any status or switch, so a slot that resolves elsewhere, such as the main checkout, is never moved.
  const checked = checkedSlot(ctx.root, ctx.runDir, k);
  if ("error" in checked) throw new Stop(checked.error, 1);
  const status = git(slot, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  if (status.code !== 0) throw new Stop(`slot ${k}: git status failed: ${lastLine(status.err)}`, 1);
  const dirty = status.out.split("\0").filter(Boolean);
  if (dirty.length > 0)
    throw new Stop(
      `slot ${k} is dirty: ${dirty
        .slice(0, 5)
        .map((e) => e.slice(3))
        .join(", ")}`,
      1,
    );
  const moved = git(slot, ["switch", "--detach", ctx.head]);
  if (moved.code !== 0) throw new Stop(`slot ${k}: git switch to HEAD failed: ${lastLine(moved.err)}`, 1);
  return slot;
}

/** The slot's identity, so an `.ok` left by a slot the owner removed does not cover a new one at the same path. */
const identity = (slot: string): string => `${statSync(slot).ino}\n`;

function isSetUp(slot: string, ok: string): boolean {
  try {
    return readFileSync(ok, "utf8") === identity(slot);
  } catch {
    return false;
  }
}

/** A copy of the script's approved bytes under the run directory, so what runs is what the owner approved. */
function approvedCopy(runDir: string, setup: Extract<Setup, { kind: "script" }>): string {
  const rel = `setup/${setup.digest}${extname(setup.script)}`;
  const refused = writeInRun(runDir, rel, setup.bytes, 0o700);
  if (refused !== null) throw new Stop(refused, 1);
  return join(runDir, rel);
}

/** Runs the setup in the slot; any failure is a Stop with exit 1. A script runs from its approved copy: through its `#!` line when it has one, else with `sh`. */
export function runSetup(ctx: Pick<Context, "root" | "runDir">, setup: Setup, slot: string, k: number): void {
  const env = cleanEnv({ ROOT_WORKTREE_PATH: ctx.root });
  const ran = (what: string, p: ReturnType<typeof spawnSync>): void => {
    if (p.error) throw new Stop(`slot ${k}: setup ${what} did not start: ${p.error.message}`, 1);
    if (p.status !== 0) throw new Stop(`slot ${k}: setup ${what} exited ${p.status ?? `on ${p.signal}`}`, 1);
  };
  // Setup output goes to stderr, so stdout stays one JSON line.
  const options = { cwd: slot, env, stdio: ["ignore", 2, 2] as ("ignore" | number)[] };
  if (setup.kind === "commands") {
    for (const command of setup.commands) ran(`command ${JSON.stringify(command)}`, spawnSync(command, { ...options, shell: true }));
  } else if (setup.kind === "script") {
    const script = approvedCopy(ctx.runDir, setup);
    const what = `script ${JSON.stringify(setup.script)}`;
    if (process.platform === "win32") ran(what, script.endsWith(".ps1") ? spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script], options) : spawnSync("cmd.exe", ["/d", "/c", script], options));
    else ran(what, setup.bytes.subarray(0, 2).toString("latin1") === "#!" ? spawnSync(script, [], options) : spawnSync("sh", [script], options));
  } else if (setup.kind === "copy") {
    const real = realpathSync(slot);
    for (const rel of setup.files) copyInto(ctx.root, real, rel, k);
  }
}

/** Copies one ignored file or symlink into the slot, never through a symlink and never outside the slot. */
function copyInto(root: string, slot: string, rel: string, k: number): void {
  const source = join(root, rel);
  const target = join(slot, rel);
  const refused = makeDirs(slot, dirname(target));
  if (refused !== null) throw new Stop(`slot ${k}: ${rel} cannot be copied: ${refused}`, 1);
  if (!inside(slot, join(realpathSync(dirname(target)), rel.split("/").pop() as string))) throw new Stop(`slot ${k}: ${rel} would be copied outside the slot`, 1);
  const kind = lstatSync(source);
  const there = existsSync(target) || isLink(target) ? lstatSync(target) : null;
  if (there && !there.isFile()) throw new Stop(`slot ${k}: ${rel} already exists in the slot and is not a regular file`, 1);
  if (kind.isSymbolicLink()) {
    if (!there) symlinkSync(readlinkSync(source), target);
  } else if (kind.isFile()) copyFileSync(source, target);
}

/** A path as one shell word. */
const shellWord = (path: string): string => (/^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replace(/'/g, `'\\''`)}'`);

function prepare(ctx: Context, args: Args): number {
  // Both guards run before any slot is touched. A serial wave builds one todo at a time, so it starts no batch, and its wave state stays as it is.
  const state = ctx.v.readWaveState(ctx.runDir);
  if (state !== null && state !== "invalid" && state.wave === ctx.wave && state.serial) throw new Stop(`wave ${ctx.wave} is marked serial, so it builds one todo at a time; its wave state is unchanged`, 1, false);
  // Unfinished work of the wave is merged first: a new batch would move its slots, start its children over, or merge past its commit.
  const waiting = unfinished(ctx, state);
  if (waiting.length > 0) throw new Stop(`LAUNCHED ${waiting.join(",")}: the wave state holds these todos of wave ${ctx.wave} as launched or landed, without a pass receipt; merge them before any new launch`, 4);
  const outside = args.todos.filter((id) => !ctx.waveTodos.includes(id) || ctx.passed.has(id));
  if (outside.length > 0) throw new Stop(`--todos names ${outside.join(", ")}, not a pending todo of the next wave`, 2);
  const refusal = ctx.v.conversionRefusal(ctx.root);
  if (refusal !== null) throw new Stop(`the git setup can run a project command on a working file: ${refusal}`, 1);
  const setup = readSetup(ctx.root);
  approve(setup, args.digest);
  const slots: { slot: number; path: string }[] = [];
  for (let k = 1; k <= args.count; k++) {
    const slot = placeSlot(ctx, k);
    const ok = join(ctx.runDir, "slots", `${k}.ok`);
    if (isLink(ok)) throw new Stop(`slot ${k}: ${ok} is a symbolic link`, 1);
    if (!isSetUp(slot, ok)) {
      runSetup(ctx, setup, slot, k);
      const refused = writeInRun(ctx.runDir, `slots/${k}.ok`, identity(slot));
      if (refused !== null) throw new Stop(`slot ${k}: ${refused}`, 1);
    }
    slots.push({ slot: k, path: slot });
  }
  recordBatch(ctx, args.todos);
  console.log(JSON.stringify({ slots }));
  return 0;
}

function cleanup(ctx: Context): number {
  for (let k = 1; k <= MAX_SLOTS; k++) {
    const slot = join(ctx.runDir, "slots", String(k));
    if (existsSync(slot)) console.log(`git worktree remove ${shellWord(slot)}`);
  }
  return 0;
}

/** Runs the command with git's repository variables dropped, so every git call, the validator's included, reads the checkout at `--root`. */
export function main(argv: string[]): number {
  return withoutRepositoryEnv(() => runCommand(argv));
}

function runCommand(argv: string[]): number {
  const args = parseArgs(argv);
  if (args === "help") {
    console.log(USAGE);
    return 0;
  }
  if (typeof args === "string") {
    console.log(`error: ${args}\n${USAGE}`);
    return 2;
  }
  if (!existsSync(VALIDATOR)) {
    console.log(`error: the plan-review skill is not installed beside this skill (expected ${VALIDATOR})`);
    return 2;
  }
  const v: V = require(VALIDATOR);
  if (typeof v.readWaveState !== "function" || typeof v.conversionRefusal !== "function") {
    console.log(`error: the plan-review skill beside this skill is older than 5.0.0 and lacks the conversion check, conversionRefusal (${VALIDATOR}); update the planning skills together`);
    return 2;
  }
  let ctx: Context;
  try {
    ctx = load(v, args);
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    console.log(`error: ${error.message}`);
    return 2;
  }
  if (args.command === "cleanup") return cleanup(ctx);
  try {
    return prepare(ctx, args);
  } catch (error) {
    const stop = error instanceof Stop ? error : new Stop(`unexpected error: ${(error as Error).message}`, 1);
    if (stop.code === 1) {
      console.log(`SLOTS: SERIAL; ${stop.message}${stop.mark ? `; ${markSerial(ctx)}` : ""}`);
      return 1;
    }
    console.log(stop.code === 2 ? `error: ${stop.message}` : stop.message);
    return stop.code;
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
