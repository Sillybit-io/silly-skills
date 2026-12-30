#!/usr/bin/env bun
/**
 * merge-wave — merges the slot commits of a parallel wave into the main
 * checkout, one todo at a time, in todo order, and records one pass receipt
 * per todo. `--help` prints the arguments, the printed lines, and the exit
 * codes.
 *
 * It reads what each slot child wrote under `<run directory>/wave/T<n>/`:
 * `commit`, `digest`, `checks/<check id>`, `note`, and `blocked`, and keeps
 * each todo's status in `<run directory>/wave/state.json`. It applies a
 * commit with `git cherry-pick --no-commit`, commits only that commit's paths
 * and a tracked plan directory, and records the pass through record-receipt's
 * `main`. It runs git and the receipt command and nothing else: a check's
 * command is data, never run. It never resets, reverts, or amends.
 */

import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import type * as Validator from "../../plan-review/scripts/validate-plan.ts";
import { main as recordMain } from "./record-receipt.ts";
import { checkedSlot, resolveRunDir, withoutRepositoryEnv, writeInRun } from "./wave-slots.ts";

const VALIDATOR = resolve(dirname(import.meta.path), "../../plan-review/scripts/validate-plan.ts");

export const USAGE = `Usage: merge-wave <plan> --todos <T<n>,...> [--confirmed] [--root <project>]

Takes the todos of one wave in todo order. For each, it reads what its slot
child wrote under <run directory>/wave/T<n>/ and goes on from the wave state.

Before a ready, blocked, or --confirmed todo, the validator's conversion check
must find no filter driver command, conditional include, or per-worktree
configuration in the git configuration, and no submodule or nested repository
in the checkout; otherwise git could run a project command on a working file.

A ready todo is checked first: its digest file must hold the todo's digest
now, its checks must hold every required check id as passing, and its commit
must have one parent in the main checkout's history, stay inside the todo's
Owns, touch no path with uncommitted changes in the main checkout, apply
cleanly, and change no path that changed in the main checkout since the
commit's parent, so no file-level merge runs. Then the
commit is applied with git cherry-pick --no-commit and committed with its own
message, with only its paths and the plan directory when git tracks it. The
pass is recorded with the child's checks and note and --commit HEAD. It prints
"MERGED T<n> <sha> seq <n>".

A todo whose commit landed without its receipt is retried with --confirmed
only: the owner confirms the landed commit first. Before it applies anything,
the run stops with "CHECKPOINT T<n>: <reason>" for a todo the wave state holds
as committed or merged without its pass receipt, unless that todo is the first
listed one without a receipt, so no sibling merges past it. It exits 2 and
changes nothing when the wave state is another wave's and holds a todo as
running, ready, blocked, committed, or merged without its pass receipt.

A blocked child's work is handed over only when it is whole. With a reported
commit: the wave state names its slot, the slot's HEAD is that commit, the
slot holds no staged, changed, or untracked file, and the commit passes the
commit checks above; then it is applied with git cherry-pick --no-commit.
Without one: the slot's HEAD is in the main checkout's history, and its staged
edits go to the index and the rest to the working files. The child's own
checks and digest are not asked for.

Exit 0: every todo is merged. Exit 1: "FALLBACK T<n>: <reason>"; the child was
blocked or a hook refused the commit, all of its work is in the main checkout,
uncommitted, the todo is held as failed, and the wave is marked serial. A
later run prints FALLBACK for a failed todo and applies nothing. Exit 2:
"CHECKPOINT T<n>: <reason>". A refusal applies nothing: a refused conversion
check, a failed check, a landed commit whose receipt was refused, or a blocked
child's work that cannot be handed over whole, which stays in the slot the
reason names. A file system failure before the first write, such as a
temporary directory that cannot be made, is such a refusal too: the reason
names the slot and says nothing was applied. Any other stop after the run
read a blocked child's result and before its handoff, a first wave state save
that fails included, adds a CHECKPOINT line for that todo that names its slot
and its commit and says nothing of it was applied. A cherry-pick or a handoff apply that fails after a write says
the main checkout may hold part of the work and names every path; nothing is
undone, and a retry is refused while those paths hold changes. A handoff whose
wave state cannot be saved afterwards says the main checkout already holds the
work and names its slot, its commit when there is one, and every path. A
CHECKPOINT leaves the wave's serial flag and a blocked todo's status as they
were. Exit 2 also follows a bad argument or an unreadable input.`;

type V = typeof Validator;
type Args = { plan: string; root: string; todos: string[]; confirmed: boolean };
type Context = { v: V; root: string; planRel: string; plan: Validator.ParsedPlan; runDir: string; passed: Set<string>; planDir: string };
type Outcome = { kind: "merged" | "fallback" | "checkpoint"; lines: string[] };

class Stop extends Error {}

/** The environment of every git call: `main` has dropped the variables that name another repository or index; `extra` adds one, such as a temporary index. */
function gitEnv(extra: Record<string, string>): Record<string, string | undefined> {
  return { ...process.env, ...extra };
}

/** Hooks and the file system monitor off, so git runs no project command. */
const QUIET = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];

/** Git in `cwd`, the root unless a slot is read. Hooks are off, except for the commit, where `hooks` keeps them. `input` goes to its stdin, as a patch for `git apply`. */
function git(cwd: string, args: string[], hooks = false, extra: Record<string, string> = {}, input?: Buffer): { code: number; out: string; err: string } {
  const p = spawnSync("git", [...(hooks ? [] : QUIET), ...args], { cwd, env: gitEnv(extra), input, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return { code: p.status ?? 1, out: p.stdout ?? "", err: `${p.stderr ?? ""}${p.stdout ?? ""}`.trim() };
}

const lastLine = (text: string): string => text.split("\n").filter(Boolean).pop() ?? "no message";
const nul = (text: string): string[] => text.split("\0").filter(Boolean);
/** A path as one shell word. */
const shellWord = (s: string): string => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

function parseArgs(argv: string[]): Args | "help" | string {
  if (argv.includes("--help") || argv.includes("-h")) return "help";
  let plan: string | undefined;
  let todos: string | undefined;
  let root: string | undefined;
  let confirmed = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--confirmed") confirmed = true;
    else if (arg === "--todos" || arg === "--root") {
      const value = argv[++i];
      if (value === undefined || value === "") return `${arg} needs a value`;
      if ((arg === "--todos" ? todos : root) !== undefined) return `${arg} is given twice`;
      if (arg === "--todos") todos = value;
      else root = value;
    } else if (arg.startsWith("-")) return `unknown argument ${JSON.stringify(arg)}`;
    else if (plan === undefined) plan = arg;
    else return `unexpected argument ${JSON.stringify(arg)}`;
  }
  if (plan === undefined) return "a plan path is required";
  const ids = (todos ?? "").split(",").map((s) => s.trim());
  if (todos === undefined || ids.some((id) => !/^T\d+$/.test(id))) return "--todos needs todo ids such as T1,T2";
  if (new Set(ids).size !== ids.length) return "--todos names a todo twice";
  return { plan, root: root ?? ".", todos: ids, confirmed };
}

function load(v: V, args: Args): Context {
  const root = resolve(args.root);
  if (!v.isGitRoot(root)) throw new Stop(`${root} is not the top of a git checkout`);
  const planAbs = resolve(root, args.plan);
  if (!planAbs.startsWith(root + sep)) throw new Stop(`the plan ${JSON.stringify(args.plan)} is outside the root`);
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
    throw new Stop(`cannot read the plan ${planRel} or its build record ${files.build}`);
  }
  const merged = v.buildRecord(buildText);
  const record = merged !== null && !("error" in merged) ? (merged.value as Record<string, unknown>) : null;
  if (record === null || typeof record !== "object" || Array.isArray(record)) throw new Stop(`the build record ${files.build} is malformed`);
  const run = resolveRunDir(v, root, record.runDir);
  if ("error" in run) throw new Stop(run.error);
  const runDir = run.dir;
  const receipts = Array.isArray(record.receipts) ? (record.receipts as Record<string, unknown>[]) : [];
  const passed = new Set(receipts.filter((r) => r.event === "pass").map((r) => String(r.todo)));
  return { v, root, planRel, plan: v.parsePlan(planText), runDir, passed, planDir: files.dir };
}

/** The listed todos in wave order, all of one wave, each with `Owns` and `Commit: yes`. */
function orderTodos(ctx: Context, ids: string[]): { wave: number; todos: Validator.Todo[] } {
  const wave = ctx.plan.waves.find((w) => w.todos.includes(ids[0]));
  if (!wave) throw new Stop(`${ids[0]} is in no wave of the plan`);
  const outside = ids.filter((id) => !wave.todos.includes(id));
  if (outside.length > 0) throw new Stop(`${outside.join(", ")} not in wave ${wave.wave} with ${ids[0]}; one run merges one wave`);
  const todos = wave.todos.filter((id) => ids.includes(id)).map((id) => ctx.plan.todos.find((t) => t.id === id) as Validator.Todo);
  for (const t of todos) {
    if (!t || t.owns.length === 0 || !t.commit) throw new Stop(`${t?.id ?? "a todo"} needs Owns and Commit: yes to merge from a slot`);
  }
  return { wave: wave.wave, todos };
}

/** True when the path is one an `Owns` entry names: the same file, a file under a directory entry, or a glob match, where `*` stays in one segment and `**` does not. */
export function ownsPath(owns: readonly string[], path: string): boolean {
  return owns.some((raw) => {
    const entry = raw.replace(/^(\.\/)+/, "");
    if (entry.includes("*")) {
      const source = entry
        .split(/(\*\*|\*)/)
        .map((part) => (part === "**" ? ".*" : part === "*" ? "[^/]*" : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")))
        .join("");
      return new RegExp(`^${source}$`).test(path);
    }
    return entry.endsWith("/") ? path.startsWith(entry) : path === entry;
  });
}

/* ── wave state ───────────────────────────────────────────────────────────── */

function writeState(ctx: Context, state: Validator.WaveState): void {
  const refused = writeInRun(ctx.runDir, "wave/state.json", `${JSON.stringify(state, null, 2)}\n`);
  if (refused !== null) throw new Stop(refused);
}

/** The statuses of a todo whose work a batch started and no pass receipt finished yet. A failed todo is not one: its work is in the main checkout. */
const UNFINISHED = ["running", "ready", "blocked", "committed", "merged"];

/** The wave state of this wave: the file's when it describes it, or a new one. Another wave's state that holds an unfinished todo is never replaced. */
function startState(ctx: Context, wave: number): Validator.WaveState {
  const read = ctx.v.readWaveState(ctx.runDir);
  if (read === "invalid") throw new Stop(`${ctx.v.waveStatePath(ctx.runDir)} is not a valid wave state`);
  if (read !== null && read.wave === wave) return read;
  const open = read === null ? [] : Object.entries(read.todos).filter(([id, t]) => UNFINISHED.includes(t.status) && !ctx.passed.has(id));
  if (open.length > 0) throw new Stop(`wave ${read?.wave} still holds ${open[0][0]} as ${open[0][1].status} without its pass receipt; merge that wave first`);
  return { wave, serial: false, todos: {} };
}

/** A todo the wave state holds as committed or merged without its receipt, other than `first`, the first listed todo without one: merging past it would leave its commit unrecorded. */
function landedBefore(ctx: Context, state: Validator.WaveState, order: string[], first: string | undefined): string | null {
  const ids = [...order.filter((id) => id in state.todos), ...Object.keys(state.todos).filter((id) => !order.includes(id))];
  return ids.find((id) => id !== first && !ctx.passed.has(id) && ["committed", "merged"].includes(state.todos[id].status)) ?? null;
}

/** A file a slot child wrote, without its final newline, or null. */
function childFile(ctx: Context, id: string, name: string): string | null {
  const path = join(ctx.runDir, "wave", id, name);
  try {
    return readFileSync(path, "utf8").replace(/\n$/, "");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Stop(`cannot read ${path}: ${(error as Error).message}`);
    return null;
  }
}

/** Takes in what the child wrote, for a todo the wave state does not hold as done or failed. */
function ingest(ctx: Context, state: Validator.WaveState, id: string): void {
  const kept = state.todos[id];
  if (kept && ["committed", "merged", "blocked", "failed"].includes(kept.status)) return;
  const commit = childFile(ctx, id, "commit")?.trim() ?? null;
  const sha = commit !== null && /^[0-9a-f]{7,64}$/.test(commit) ? commit : null;
  const status = childFile(ctx, id, "blocked") !== null ? "blocked" : sha !== null ? "ready" : "running";
  state.todos[id] = { slot: kept?.slot ?? null, status, commit: sha, landed: null };
}

/* ── checks before anything is applied ─────────────────────────────────────── */

/** The child's checks, each a JSON object, as record-receipt takes them; a missing or failing required check stops the merge. */
function childChecks(ctx: Context, todo: Validator.Todo): string[] {
  const dir = join(ctx.runDir, "wave", todo.id, "checks");
  let names: string[];
  try {
    names = readdirSync(dir).sort();
  } catch {
    throw new Stop("no checks were written");
  }
  const checks: Record<string, unknown>[] = [];
  for (const name of names) {
    let value: unknown;
    try {
      value = JSON.parse(readFileSync(join(dir, name), "utf8"));
    } catch {
      throw new Stop(`checks/${name} is not JSON`);
    }
    if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Stop(`checks/${name} is not one JSON object`);
    checks.push(value as Record<string, unknown>);
  }
  if (checks.some((c) => c.id === "slop")) throw new Stop("a check is named slop, which the receipt command writes itself");
  const passing = (id: string) => checks.some((c) => c.id === id && Number.isInteger(c.exit) && c.exit === ((c.expectedExit as number | undefined) ?? 0));
  const missing = ctx.v.requiredCheckIds(todo, ctx.plan).filter((id) => !passing(id));
  if (missing.length > 0) throw new Stop(`no passing check ${missing.join(", ")}`);
  return checks.map((c) => JSON.stringify(c));
}

/** The digest file must hold the todo's digest now, so a todo changed after its child ran is not merged. */
function checkDigest(ctx: Context, todo: Validator.Todo): void {
  const digest = childFile(ctx, todo.id, "digest")?.trim();
  if (digest === undefined) throw new Stop("no digest file was written");
  if (digest !== ctx.v.todoDigest(todo)) throw new Stop("the todo changed after its child ran: its digest differs");
}

/** The paths the slot commit changes, after checking that it is one commit with one parent, inside `Owns`. */
function commitPaths(ctx: Context, todo: Validator.Todo, sha: string): string[] {
  const parents = git(ctx.root, ["rev-list", "--parents", "-n", "1", `${sha}^{commit}`]);
  if (parents.code !== 0) throw new Stop(`the commit ${sha} does not exist`);
  const ids = parents.out.trim().split(/\s+/);
  if (ids.length !== 2) throw new Stop(`the commit ${sha} does not have exactly one parent`);
  if (!inMainHistory(ctx, ids[1])) throw new Stop(`the commit's parent ${ids[1]} is not in the main checkout's history`);
  const diff = git(ctx.root, ["diff-tree", "-r", "-z", "--name-only", "--no-renames", `${sha}^`, sha]);
  if (diff.code !== 0) throw new Stop(`git cannot list the commit ${sha}: ${lastLine(diff.err)}`);
  const paths = nul(diff.out);
  if (paths.length === 0) throw new Stop(`the commit ${sha} changes nothing`);
  const outside = paths.filter((p) => !ownsPath(todo.owns, p));
  if (outside.length > 0) throw new Stop(`the commit changes ${outside.slice(0, 5).join(", ")}, outside Owns`);
  return paths;
}

/** True when the commit is an ancestor of the main checkout's HEAD, or HEAD itself. */
function inMainHistory(ctx: Context, commit: string): boolean {
  const p = git(ctx.root, ["merge-base", "--is-ancestor", commit, "HEAD"]);
  if (p.code > 1) throw new Stop(`git cannot compare ${commit} with HEAD: ${lastLine(p.err)}`);
  return p.code === 0;
}

function gitBytes(cwd: string, args: string[], extra: Record<string, string> = {}): { code: number; out: Buffer } {
  const p = spawnSync("git", [...QUIET, ...args], { cwd, env: gitEnv(extra), maxBuffer: 256 * 1024 * 1024 });
  return { code: p.status ?? 1, out: p.stdout ?? Buffer.alloc(0) };
}

/** Stops when a path holds uncommitted changes in the main checkout. */
function checkClean(ctx: Context, paths: string[]): void {
  const status = git(ctx.root, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames", "--", ...paths.map((p) => `:(literal)${p}`)]);
  if (status.code !== 0) throw new Stop(`git status failed: ${lastLine(status.err)}`);
  const dirty = nul(status.out).map((e) => e.slice(3));
  if (dirty.length > 0) throw new Stop(`${dirty.slice(0, 5).join(", ")} holds uncommitted changes in the main checkout`);
}

/** Stops unless `git apply <mode>` takes the patch in the main checkout as it is now; the same git environment then applies it. An empty patch has nothing to apply. */
function checkPatch(ctx: Context, patch: Buffer | null, mode: string[], refused: string): void {
  if (patch === null) throw new Stop(`${refused}: git cannot read it`);
  if (patch.length === 0) return;
  const check = git(ctx.root, ["apply", "--check", ...mode, "-"], false, {}, patch);
  if (check.code !== 0) throw new Stop(`${refused}: ${lastLine(check.err)}`);
}

/**
 * Stops when a commit path holds uncommitted changes in the main checkout, when the commit does not apply cleanly there,
 * or when a commit path differs between the commit's parent and HEAD. The cherry-pick then takes each path whole, so no merge driver runs.
 */
function checkApplies(ctx: Context, sha: string, paths: string[]): void {
  checkClean(ctx, paths);
  const patch = gitBytes(ctx.root, ["diff-tree", "-p", "--binary", "--full-index", "--no-renames", "--no-ext-diff", "--no-textconv", `${sha}^`, sha]);
  checkPatch(ctx, patch.code === 0 ? patch.out : null, ["--index"], "the commit does not apply cleanly");
  const moved = git(ctx.root, ["diff-tree", "-r", "-z", "--name-only", "--no-renames", `${sha}^`, "HEAD", "--", ...paths.map((p) => `:(literal)${p}`)]);
  if (moved.code !== 0) throw new Stop(`git cannot compare the commit's parent with HEAD: ${lastLine(moved.err)}`);
  const changed = nul(moved.out);
  if (changed.length > 0) throw new Stop(`${changed.slice(0, 5).join(", ")} changed in the main checkout since the commit's parent, and the merge runs no file-level merge`);
}

/** The reason the git setup can run a project command on a working file, from the validator's conversion check, or null. Asked before git reads or writes a working file for a todo. */
function conversion(ctx: Context): string | null {
  const refusal = ctx.v.conversionRefusal(ctx.root);
  return refusal === null ? null : `the git setup can run a project command on a working file: ${refusal}`;
}

/** `applied` and `none` end in FALLBACK; `stop` is a CHECKPOINT, a refusal or a part-way failure, as its text says. */
type HandOff = { kind: "none" | "stop"; text: string } | { kind: "applied"; text: string; source: string; paths: string[] };

/** Slot reads take no optional lock, so git never writes the slot's index. */
const SLOT_READS = { GIT_OPTIONAL_LOCKS: "0" };

/** The slot's staged, changed, and untracked paths, read without writing to the slot. */
function slotEdits(at: string): string[] {
  const untracked = git(at, ["ls-files", "-z", "--others", "--exclude-standard"], false, SLOT_READS);
  if (untracked.code !== 0) throw new Stop(`git cannot list the slot: ${lastLine(untracked.err)}`);
  const staged = git(at, ["diff-index", "--cached", "-z", "--name-only", "--no-renames", "HEAD"], false, SLOT_READS);
  const unstaged = git(at, ["diff-files", "-z", "--name-only", "--no-renames"], false, SLOT_READS);
  if (staged.code !== 0 || unstaged.code !== 0) throw new Stop(`git cannot compare the slot: ${lastLine(`${staged.err}\n${unstaged.err}`)}`);
  return [...new Set([...nul(staged.out), ...nul(unstaged.out), ...nul(untracked.out)])].sort();
}

function slotHead(at: string): string {
  const p = git(at, ["rev-parse", "--verify", "HEAD^{commit}"], false, SLOT_READS);
  if (p.code !== 0) throw new Stop(`git cannot read the slot's HEAD: ${lastLine(p.err)}`);
  return p.out.trim();
}

/** The text of anything thrown: a Stop's reason, or a file system error, such as a failed temporary directory, with its message. */
const thrown = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const pathList = (paths: string[]): string => `${paths.slice(0, 5).join(", ")}${paths.length > 5 ? `, and ${paths.length - 5} more` : ""}`;

/** The line of a write that failed part-way: nothing is undone, and a retry is refused while the paths hold changes. */
const partWay = (what: string, layers: string, paths: string[]): HandOff => ({
  kind: "stop",
  text: `${what}; the main checkout's ${layers} may hold part of the work, on ${paths.join(", ")}; nothing was undone, and a retry is refused while those paths hold changes`,
});

/** A blocked child's reported commit, applied only when it is all of the child's work; its own checks and digest are not asked for. */
function handCommit(ctx: Context, todo: Validator.Todo, sha: string, k: number | null): HandOff {
  const where = `its commit ${sha}${k === null ? "" : ` in slot ${k}`}`;
  let paths: string[];
  try {
    const refused = conversion(ctx);
    if (refused !== null) throw new Stop(refused);
    if (k === null) throw new Stop("the wave state names no slot");
    const slot = checkedSlot(ctx.root, ctx.runDir, k);
    if ("error" in slot) throw new Stop(slot.error);
    const full = git(ctx.root, ["rev-parse", "--verify", `${sha}^{commit}`]);
    if (full.code !== 0) throw new Stop(`the commit ${sha} does not exist`);
    const at = slotHead(slot.path);
    if (at !== full.out.trim()) throw new Stop(`the slot's HEAD is ${at}, not the reported commit`);
    const edits = slotEdits(slot.path);
    if (edits.length > 0) throw new Stop(`the slot also holds uncommitted edits: ${pathList(edits)}`);
    paths = commitPaths(ctx, todo, sha);
    checkApplies(ctx, sha, paths);
  } catch (error) {
    // Nothing is written before the cherry-pick, so any failure here, a file system one too, leaves the commit where it is.
    return { kind: "stop", text: `${where} was not applied: ${thrown(error)}` };
  }
  const pick = git(ctx.root, ["cherry-pick", "--no-commit", sha]);
  if (pick.code !== 0) return partWay(`git cherry-pick --no-commit of ${where.slice("its ".length)} failed: ${lastLine(pick.err)}`, "index and working files", paths);
  return { kind: "applied", text: "its changes stay in the main checkout, uncommitted", source: where.slice("its ".length), paths };
}

/** A blocked child without a commit, when the slot's HEAD is in the main checkout's history: its staged layer goes to the main index, its working layer to the working files. */
function handOff(ctx: Context, todo: Validator.Todo, k: number | null): HandOff {
  const keep = (why: string): HandOff => ({ kind: "stop", text: `it made no commit, and its edits stay ${k === null ? "where it left them" : `in slot ${k}`}: ${why}` });
  // Before the first apply nothing is written, so a file system failure keeps the edits in the slot, with what was thrown and that nothing was applied.
  const unwritten = (error: unknown): HandOff => keep(error instanceof Stop ? error.message : `${thrown(error)}; nothing was applied`);
  let at: string;
  let paths: string[];
  try {
    const refused = conversion(ctx);
    if (refused !== null) throw new Stop(refused);
    if (k === null) throw new Stop("the wave state names no slot");
    const slot = checkedSlot(ctx.root, ctx.runDir, k);
    if ("error" in slot) throw new Stop(slot.error);
    at = slot.path;
    const top = slotHead(at);
    if (!inMainHistory(ctx, top)) return { kind: "stop", text: `it reported no commit, but slot ${k} holds commit ${top}, which is not in the main checkout's history; its work stays in slot ${k}` };
    paths = slotEdits(at);
  } catch (error) {
    return unwritten(error);
  }
  if (paths.length === 0) return { kind: "none", text: `it made no commit and left no edits in slot ${k}, so nothing was applied` };
  const outside = paths.filter((p) => !ownsPath(todo.owns, p));
  if (outside.length > 0) return keep(`${outside.slice(0, 5).join(", ")} outside Owns`);
  const reads = SLOT_READS;
  let temp: string | null = null;
  try {
    let index: { code: number; out: Buffer };
    let files: { code: number; out: Buffer };
    try {
      temp = mkdtempSync(join(tmpdir(), "merge-wave-"));
      // The working layer is read through a copy of the slot's index, so the slot's own index stays as it is.
      const indexFile = git(at, ["rev-parse", "--path-format=absolute", "--git-path", "index"]);
      if (indexFile.code !== 0) throw new Stop(`git cannot name the slot's index: ${lastLine(indexFile.err)}`);
      const copy = { ...reads, GIT_INDEX_FILE: join(temp, "index") };
      copyFileSync(indexFile.out.trim(), copy.GIT_INDEX_FILE);
      const add = git(at, ["add", "-A", "--", ...paths.map((p) => `:(literal)${p}`)], false, copy);
      if (add.code !== 0) throw new Stop(lastLine(add.err));
      const patch = ["diff-index", "--cached", "-p", "--binary", "--full-index", "--no-renames", "--no-ext-diff", "--no-textconv", "HEAD"];
      index = gitBytes(at, patch, reads);
      files = gitBytes(at, patch, copy);
      if (index.code !== 0 || files.code !== 0) throw new Stop("git cannot read its edits");
      checkClean(ctx, paths);
      checkPatch(ctx, index.out, ["--cached"], "they do not apply cleanly");
      checkPatch(ctx, files.out, [], "they do not apply cleanly");
    } catch (error) {
      return unwritten(error);
    }
    // git apply --cached writes the index whole or not at all, so a refused first apply leaves the main checkout as it was.
    const toIndex = index.out.length === 0 ? null : git(ctx.root, ["apply", "--cached", "-"], false, {}, index.out);
    if (toIndex !== null && toIndex.code !== 0) return keep(`git apply --cached failed: ${lastLine(toIndex.err)}`);
    const toFiles = files.out.length === 0 ? null : git(ctx.root, ["apply", "-"], false, {}, files.out);
    if (toFiles !== null && toFiles.code !== 0) {
      const after = toIndex === null ? "" : " after its staged edits reached the index";
      return partWay(`git apply of its working edits in slot ${k} failed${after}: ${lastLine(toFiles.err)}`, "index and working files", paths);
    }
    return { kind: "applied", text: `its edits in slot ${k} stay in the main checkout, uncommitted`, source: `slot ${k}`, paths };
  } finally {
    // A temporary copy left behind changes nothing in the handoff, so a failed removal never hides what was applied.
    try {
      if (temp !== null) rmSync(temp, { recursive: true, force: true });
    } catch {}
  }
}

/* ── merge ────────────────────────────────────────────────────────────────── */

const head = (ctx: Context): string => git(ctx.root, ["rev-parse", "--verify", "HEAD^{commit}"]).out.trim();

function planTracked(ctx: Context): boolean {
  return ctx.planDir !== "" && !ctx.v.planIgnored(ctx.root, ctx.planRel) && nul(git(ctx.root, ["ls-files", "-z", "--", `:(literal)${ctx.planDir}`]).out).length > 0;
}

/** Records the pass of a landed commit, which is HEAD, through record-receipt's main, and marks the todo merged once its receipt is written. */
function record(ctx: Context, state: Validator.WaveState, todo: Validator.Todo, rest: string[]): Outcome {
  const landed = head(ctx);
  const printed: string[] = [];
  let note: string | null;
  let checks: string[];
  try {
    note = childFile(ctx, todo.id, "note");
    checkDigest(ctx, todo);
    checks = childChecks(ctx, todo);
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    return landedCheckpoint(ctx, todo, rest, landed, error.message);
  }
  const argv = [ctx.planRel, "--root", ctx.root, "--todo", todo.id, "--event", "pass", "--commit", "HEAD", ...checks.flatMap((c) => ["--check", c]), ...(note === null ? [] : ["--note", note])];
  const code = recordMain(argv, (t) => printed.push(t));
  const line = printed.join(" ");
  const seq = new RegExp(`^RECEIPT: ${todo.id} pass seq (\\d+)`).exec(line)?.[1];
  if (seq === undefined) return landedCheckpoint(ctx, todo, rest, landed, line.replace(/^RECEIPT: REFUSED \S+ pass; /, "") || `the receipt command exited ${code}`);
  markMerged(ctx, state, todo.id);
  const merged = `MERGED ${todo.id} ${landed} seq ${seq}`;
  if (code !== 0) return { kind: "checkpoint", lines: [merged, `CHECKPOINT ${todo.id}: the resume check after its receipt reports: ${line}`] };
  return { kind: "merged", lines: [merged] };
}

function landedCheckpoint(ctx: Context, todo: Validator.Todo, rest: string[], landed: string, why: string): Outcome {
  const command = ["bun", import.meta.path, ctx.planRel, "--todos", [todo.id, ...rest].join(","), "--root", ctx.root, "--confirmed"].map(shellWord).join(" ");
  return { kind: "checkpoint", lines: [`CHECKPOINT ${todo.id}: ${why}`, `landed commit: ${landed}`, `after the owner's yes, write the reason to ${join(ctx.runDir, "wave", todo.id, "note")} and run: ${command}`] };
}

/** Applies a checked commit and commits it with its own message; a refused commit falls back, with the changes left applied. */
function land(ctx: Context, state: Validator.WaveState, todo: Validator.Todo, sha: string, paths: string[]): Outcome | null {
  const before = head(ctx);
  const pick = git(ctx.root, ["cherry-pick", "--no-commit", sha]);
  if (pick.code !== 0) return { kind: "checkpoint", lines: [`CHECKPOINT ${todo.id}: git cherry-pick --no-commit failed: ${lastLine(pick.err)}; the main checkout may hold part of it`] };
  const pathspec = [...paths, ...(planTracked(ctx) ? [ctx.planDir] : [])];
  const commit = git(ctx.root, ["--literal-pathspecs", "commit", "--only", "-q", "-C", sha, "--", ...pathspec], true);
  const after = head(ctx);
  if (after === before) {
    state.todos[todo.id] = { ...state.todos[todo.id], status: "failed" };
    state.serial = true;
    writeState(ctx, state);
    return { kind: "fallback", lines: [`FALLBACK ${todo.id}: the commit was refused: ${lastLine(commit.err)}; its changes stay in the main checkout, uncommitted`] };
  }
  state.todos[todo.id] = { ...state.todos[todo.id], status: "committed", landed: after };
  writeState(ctx, state);
  const files = nul(git(ctx.root, ["diff-tree", "-r", "-z", "--name-only", "--no-renames", "--no-commit-id", "--root", after]).out);
  const allowed = (p: string) => paths.includes(p) || (ctx.planDir !== "" && p.startsWith(`${ctx.planDir}/`));
  const stray = files.filter((p) => !allowed(p));
  if (stray.length > 0 || paths.some((p) => !files.includes(p))) {
    return { kind: "checkpoint", lines: [`CHECKPOINT ${todo.id}: the new commit ${after} does not hold exactly the slot commit's paths and the plan directory${stray.length > 0 ? `: ${stray.slice(0, 5).join(", ")}` : ""}`] };
  }
  return null;
}

/** The reason a blocked child wrote, on one line. */
const blockedReason = (ctx: Context, id: string): string => (childFile(ctx, id, "blocked") ?? "").replace(/\s+/g, " ").trim() || "the child is blocked";

/** The CHECKPOINT of a blocked todo whose handoff the merge did not reach: where it stopped, where the work stays, and that none of it was applied. */
function keptLine(ctx: Context, state: Validator.WaveState, id: string, at: string | null, error: string | null): string {
  const { slot, commit } = state.todos[id];
  const where = slot === null ? "where the child left it, as the wave state names no slot" : `in slot ${slot}`;
  const work = commit === null ? `it made no commit, and its edits stay ${where}` : `its commit ${commit} stays ${where}`;
  return `CHECKPOINT ${id}: ${blockedReason(ctx, id)}; the merge stopped${at === null ? "" : ` at ${at}`} before its handoff${error === null ? "" : `: ${error}`}; ${work}; nothing of it was applied`;
}

/** A blocked child whose work is whole: it is left uncommitted, the todo failed, the wave serial. Otherwise, or when that state cannot be saved, a CHECKPOINT changes neither. */
function fallBack(ctx: Context, state: Validator.WaveState, todo: Validator.Todo): Outcome {
  const reason = blockedReason(ctx, todo.id);
  const entry = state.todos[todo.id];
  const handed = entry.commit === null ? handOff(ctx, todo, entry.slot) : handCommit(ctx, todo, entry.commit, entry.slot);
  if (handed.kind === "stop") return { kind: "checkpoint", lines: [`CHECKPOINT ${todo.id}: ${reason}; ${handed.text}`] };
  try {
    writeState(ctx, { ...state, serial: true, todos: { ...state.todos, [todo.id]: { ...entry, status: "failed" } } });
  } catch (error) {
    // Any failure, a file system one too, ends here: the work may already be in the main checkout, so it is reported, never thrown.
    const held = `the wave state still holds ${todo.id} as blocked, because it could not be saved: ${thrown(error)}`;
    const line =
      handed.kind === "none"
        ? `${handed.text}, but ${held}; run the merge again once the wave state can be written`
        : `the main checkout already holds its work from ${handed.source}, uncommitted, on ${handed.paths.join(", ")}, but ${held}; nothing was undone. Do not merge ${todo.id} again: finish it from the main checkout, or reconcile those paths by hand first`;
    return { kind: "checkpoint", lines: [`CHECKPOINT ${todo.id}: ${reason}; ${line}`] };
  }
  state.todos[todo.id] = { ...entry, status: "failed" };
  state.serial = true;
  return { kind: "fallback", lines: [`FALLBACK ${todo.id}: ${reason}; ${handed.text}`] };
}

function mergeOne(ctx: Context, state: Validator.WaveState, todo: Validator.Todo, args: Args, rest: string[]): Outcome {
  const entry = state.todos[todo.id];
  if (entry.status === "blocked") return fallBack(ctx, state, todo);
  if (entry.status === "failed") return { kind: "fallback", lines: [`FALLBACK ${todo.id}: its work was left in the main checkout earlier, uncommitted`] };
  if (entry.status === "running") return { kind: "checkpoint", lines: [`CHECKPOINT ${todo.id}: its child wrote neither a commit nor blocked`] };
  if (entry.status === "merged") return { kind: "checkpoint", lines: [`CHECKPOINT ${todo.id}: the wave state holds it as merged, but it has no pass receipt`] };
  if (entry.status === "committed") {
    // The commit landed and its receipt did not: only the owner's yes retries the receipt, and the commit is never made again.
    if (entry.landed !== head(ctx)) return { kind: "checkpoint", lines: [`CHECKPOINT ${todo.id}: its landed commit ${entry.landed} is no longer HEAD`] };
    if (!args.confirmed) return landedCheckpoint(ctx, todo, rest, entry.landed, "the commit landed without its receipt; the owner confirms it before the receipt is retried");
    // The receipt command reads the working files.
    const refused = conversion(ctx);
    if (refused !== null) return landedCheckpoint(ctx, todo, rest, entry.landed, refused);
    return record(ctx, state, todo, rest);
  }
  const sha = entry.commit as string;
  try {
    const refused = conversion(ctx);
    if (refused !== null) throw new Stop(refused);
    checkDigest(ctx, todo);
    childChecks(ctx, todo);
    childFile(ctx, todo.id, "note");
    checkApplies(ctx, sha, commitPaths(ctx, todo, sha));
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    return { kind: "checkpoint", lines: [`CHECKPOINT ${todo.id}: ${error.message}`] };
  }
  const landed = land(ctx, state, todo, sha, commitPaths(ctx, todo, sha));
  if (landed !== null) return landed;
  return record(ctx, state, todo, rest);
}

function markMerged(ctx: Context, state: Validator.WaveState, id: string): void {
  state.todos[id] = { ...state.todos[id], status: "merged" };
  ctx.passed.add(id);
  writeState(ctx, state);
}

function run(v: V, args: Args, write: (text: string) => void): number {
  const ctx = load(v, args);
  const { wave, todos } = orderTodos(ctx, args.todos);
  const state = startState(ctx, wave);
  for (const t of todos) if (!ctx.passed.has(t.id)) ingest(ctx, state, t.id);
  // From the first read of a blocked result until its own handoff reports, every stop names where that todo's work stays.
  const waiting = new Set(todos.filter((t) => !ctx.passed.has(t.id) && state.todos[t.id].status === "blocked").map((t) => t.id));
  let at: string | null = null;
  const stop = (lines: string[], error: string | null = null): number => {
    for (const line of [...lines, ...[...waiting].map((id) => keptLine(ctx, state, id, at, error))]) write(line);
    return 2;
  };
  try {
    // Before anything is applied or written: only the first listed todo without a receipt may be a landed one.
    const order = ctx.plan.waves.find((w) => w.wave === wave)?.todos ?? [];
    const first = todos.find((t) => !ctx.passed.has(t.id))?.id;
    const stuck = landedBefore(ctx, state, order, first);
    if (stuck !== null) {
      at = stuck;
      return stop([`CHECKPOINT ${stuck}: the wave state holds it as ${state.todos[stuck].status} without its pass receipt; merge it first, with --todos ${stuck}, before ${todos.map((t) => t.id).join(",")}`]);
    }
    writeState(ctx, state);
    for (let i = 0; i < todos.length; i++) {
      const todo = todos[i];
      // A todo that passed, in this wave or serially after a fallback, is done.
      if (ctx.passed.has(todo.id)) continue;
      // A blocked todo's own handoff reports every end it meets, its slot and commit included.
      waiting.delete(todo.id);
      at = todo.id;
      const outcome = mergeOne(
        ctx,
        state,
        todo,
        args,
        todos.slice(i + 1).map((t) => t.id),
      );
      if (outcome.kind === "checkpoint") return stop(outcome.lines);
      for (const line of outcome.lines) write(line);
      if (outcome.kind === "fallback") return 1;
    }
    return 0;
  } catch (error) {
    if (waiting.size === 0) throw error;
    // Nothing of a waiting todo was applied yet, so a failure of any kind, the first wave state save included, keeps its work where it is.
    return stop([], thrown(error));
  }
}

/** Runs the merge with git's repository variables dropped, so every git call, the receipt command's in-process ones included, reads the checkout at `--root`. */
export function main(argv: string[], write: (text: string) => void = (t) => console.log(t)): number {
  return withoutRepositoryEnv(() => runCommand(argv, write));
}

function runCommand(argv: string[], write: (text: string) => void): number {
  const args = parseArgs(argv);
  if (args === "help") {
    write(USAGE);
    return 0;
  }
  if (typeof args === "string") {
    write(`error: ${args}\n${USAGE}`);
    return 2;
  }
  if (!existsSync(VALIDATOR)) {
    write(`error: the plan-review skill is not installed beside this skill (expected ${VALIDATOR})`);
    return 2;
  }
  const v: V = require(VALIDATOR);
  if (typeof v.readWaveState !== "function" || typeof v.conversionRefusal !== "function") {
    write(`error: the plan-review skill beside this skill is older than 5.0.0 and lacks the conversion check, conversionRefusal (${VALIDATOR}); update the planning skills together`);
    return 2;
  }
  try {
    return run(v, args, write);
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    write(`error: ${error.message}`);
    return 2;
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
