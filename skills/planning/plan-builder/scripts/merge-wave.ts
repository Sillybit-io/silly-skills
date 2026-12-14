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
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import type * as Validator from "../../plan-review/scripts/validate-plan.ts";
import { main as recordMain } from "./record-receipt.ts";
import { checkedSlot, resolveRunDir } from "./wave-slots.ts";

const VALIDATOR = resolve(dirname(import.meta.path), "../../plan-review/scripts/validate-plan.ts");

export const USAGE = `Usage: merge-wave <plan> --todos <T<n>,...> [--confirmed] [--root <project>]

Takes the todos of one wave in todo order. For each, it reads what its slot
child wrote under <run directory>/wave/T<n>/ and goes on from the wave state.

A ready todo is checked first: its digest file must hold the todo's digest
now, its checks must hold every required check id as passing, and its commit
must stay inside the todo's Owns, touch no path with uncommitted changes in
the main checkout, and apply cleanly. Then the commit is applied with
git cherry-pick --no-commit and committed with its own message, with only its
paths and the plan directory when git tracks it. The pass is recorded with the
child's checks and note and --commit HEAD. It prints "MERGED T<n> <sha> seq <n>".

A todo whose commit landed without its receipt is retried with --confirmed
only: the owner confirms the landed commit first.

Exit 0: every todo is merged. Exit 1: "FALLBACK T<n>: <reason>"; the child was
blocked or a hook refused the commit, its changes stay in the main checkout
uncommitted, and the wave is marked serial. A blocked child without a commit
hands over the uncommitted edits in its slot instead, when the wave state
names the slot, the edits stay inside Owns, and they apply cleanly. Exit 2: "CHECKPOINT T<n>: <reason>"
with nothing applied, or a landed commit whose receipt was refused, or a bad
argument or an unreadable input.`;

type V = typeof Validator;
type Args = { plan: string; root: string; todos: string[]; confirmed: boolean };
type Context = { v: V; root: string; planRel: string; plan: Validator.ParsedPlan; runDir: string; passed: Set<string>; planDir: string };
type Outcome = { kind: "merged" | "fallback" | "checkpoint"; lines: string[] };

/** Git's variables that name one repository; dropped so git reads the checkout at the root. */
const REPOSITORY_ENV = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_COMMON_DIR", "GIT_NAMESPACE", "GIT_PREFIX"];

class Stop extends Error {}

/** Git in `cwd`, the root unless a slot is read. Hooks are off, except for the commit, where `hooks` keeps them. `extra` adds variables, such as a temporary index. */
function git(cwd: string, args: string[], hooks = false, extra: Record<string, string> = {}): { code: number; out: string; err: string } {
  const env: Record<string, string | undefined> = { ...process.env };
  for (const name of REPOSITORY_ENV) delete env[name];
  Object.assign(env, extra);
  const p = spawnSync("git", [...(hooks ? [] : ["-c", "core.hooksPath=/dev/null"]), ...args], { cwd, env, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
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
  const path = ctx.v.waveStatePath(ctx.runDir);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
}

/** The wave state of this wave: the file's when it describes it, or a new one. A committed todo of another wave without its receipt stops the run. */
function startState(ctx: Context, wave: number): Validator.WaveState {
  const read = ctx.v.readWaveState(ctx.runDir);
  if (read === "invalid") throw new Stop(`${ctx.v.waveStatePath(ctx.runDir)} is not a valid wave state`);
  if (read !== null && read.wave === wave) return read;
  const open = read === null ? [] : Object.entries(read.todos).filter(([id, t]) => t.status === "committed" && !ctx.passed.has(id));
  if (open.length > 0) throw new Stop(`wave ${read?.wave} still holds ${open[0][0]} as committed without its receipt`);
  return { wave, serial: false, todos: {} };
}

/** A file a slot child wrote, without its final newline, or null. */
function childFile(ctx: Context, id: string, name: string): string | null {
  const path = join(ctx.runDir, "wave", id, name);
  try {
    return readFileSync(path, "utf8").replace(/\n$/, "");
  } catch {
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
  if (parents.out.trim().split(/\s+/).length !== 2) throw new Stop(`the commit ${sha} does not have exactly one parent`);
  const diff = git(ctx.root, ["diff-tree", "-r", "-z", "--name-only", "--no-renames", `${sha}^`, sha]);
  if (diff.code !== 0) throw new Stop(`git cannot list the commit ${sha}: ${lastLine(diff.err)}`);
  const paths = nul(diff.out);
  if (paths.length === 0) throw new Stop(`the commit ${sha} changes nothing`);
  const outside = paths.filter((p) => !ownsPath(todo.owns, p));
  if (outside.length > 0) throw new Stop(`the commit changes ${outside.slice(0, 5).join(", ")}, outside Owns`);
  return paths;
}

function gitBytes(cwd: string, args: string[], extra: Record<string, string> = {}): { code: number; out: Buffer } {
  const env: Record<string, string | undefined> = { ...process.env };
  for (const name of REPOSITORY_ENV) delete env[name];
  Object.assign(env, extra);
  const p = spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd, env, maxBuffer: 256 * 1024 * 1024 });
  return { code: p.status ?? 1, out: p.stdout ?? Buffer.alloc(0) };
}

/** Stops when a path holds uncommitted changes in the main checkout, or when the patch does not apply cleanly there. */
function checkPatch(ctx: Context, patch: Buffer | null, paths: string[], refused: string): void {
  const status = git(ctx.root, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames", "--", ...paths.map((p) => `:(literal)${p}`)]);
  if (status.code !== 0) throw new Stop(`git status failed: ${lastLine(status.err)}`);
  const dirty = nul(status.out).map((e) => e.slice(3));
  if (dirty.length > 0) throw new Stop(`${dirty.slice(0, 5).join(", ")} holds uncommitted changes in the main checkout`);
  const check = patch === null ? null : spawnSync("git", ["-c", "core.hooksPath=/dev/null", "apply", "--check", "--index", "-"], { cwd: ctx.root, input: patch, encoding: "utf8" });
  if (check === null || check.status !== 0) throw new Stop(`${refused}: ${lastLine(check?.stderr ?? "git cannot read it")}`);
}

/** Stops when a commit path holds uncommitted changes in the main checkout, or when the commit does not apply cleanly there. */
function checkApplies(ctx: Context, sha: string, paths: string[]): void {
  const patch = gitBytes(ctx.root, ["diff-tree", "-p", "--binary", "--full-index", "--no-renames", `${sha}^`, sha]);
  checkPatch(ctx, patch.code === 0 ? patch.out : null, paths, "the commit does not apply cleanly");
}

/** A blocked child without a commit: its slot edits, read through a temporary index so the slot stays as it is, go to the main checkout staged, when inside `Owns` and clean to apply. */
function handOff(ctx: Context, todo: Validator.Todo, k: number | null): string {
  const not = (why: string) => `it made no commit, and its edits were not taken: ${why}`;
  if (k === null) return not("the wave state names no slot");
  const slot = checkedSlot(ctx.root, ctx.runDir, k);
  if ("error" in slot) return not(slot.error);
  const temp = mkdtempSync(join(tmpdir(), "merge-wave-"));
  try {
    const index = { GIT_INDEX_FILE: join(temp, "index") };
    const read = git(slot.path, ["read-tree", "HEAD"], false, index);
    const add = read.code === 0 ? git(slot.path, ["add", "-A", "--", "."], false, index) : read;
    if (add.code !== 0) return not(lastLine(add.err));
    const names = git(slot.path, ["diff", "--cached", "-z", "--name-only", "--no-renames", "HEAD"], false, index);
    const paths = nul(names.out);
    if (names.code !== 0 || paths.length === 0) return "it made no commit and left no edits in its slot";
    const outside = paths.filter((p) => !ownsPath(todo.owns, p));
    if (outside.length > 0) return not(`${outside.slice(0, 5).join(", ")} outside Owns`);
    const patch = gitBytes(slot.path, ["diff", "--cached", "--binary", "--full-index", "--no-renames", "HEAD"], index);
    try {
      checkPatch(ctx, patch.code === 0 ? patch.out : null, paths, "they do not apply cleanly");
    } catch (error) {
      if (!(error instanceof Stop)) throw error;
      return not(error.message);
    }
    const apply = spawnSync("git", ["-c", "core.hooksPath=/dev/null", "apply", "--index", "-"], { cwd: ctx.root, input: patch.out, encoding: "utf8" });
    return apply.status === 0 ? `its edits in slot ${k} stay in the main checkout, uncommitted` : `git apply failed: ${lastLine(apply.stderr ?? "")}; the main checkout may hold part of its edits`;
  } finally {
    rmSync(temp, { recursive: true, force: true });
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
  const note = childFile(ctx, todo.id, "note");
  let checks: string[];
  try {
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

/** A blocked child: its commit, when it made one that checks out, or else its uncommitted edits in its slot, are applied and left uncommitted; the wave turns serial. */
function fallBack(ctx: Context, state: Validator.WaveState, todo: Validator.Todo): Outcome {
  const reason = (childFile(ctx, todo.id, "blocked") ?? "").replace(/\s+/g, " ").trim() || "the child is blocked";
  const sha = state.todos[todo.id].commit;
  let applied = "";
  if (sha === null) applied = handOff(ctx, todo, state.todos[todo.id].slot);
  else {
    try {
      checkApplies(ctx, sha, commitPaths(ctx, todo, sha));
      const pick = git(ctx.root, ["cherry-pick", "--no-commit", sha]);
      applied = pick.code === 0 ? "its changes stay in the main checkout, uncommitted" : `git cherry-pick --no-commit failed: ${lastLine(pick.err)}`;
    } catch (error) {
      if (!(error instanceof Stop)) throw error;
      applied = `its commit was not applied: ${error.message}`;
    }
  }
  state.serial = true;
  writeState(ctx, state);
  return { kind: "fallback", lines: [`FALLBACK ${todo.id}: ${reason}; ${applied}`] };
}

function mergeOne(ctx: Context, state: Validator.WaveState, todo: Validator.Todo, args: Args, rest: string[]): Outcome {
  const entry = state.todos[todo.id];
  // A second run finds the changes already applied, so checkApplies leaves them alone.
  if (entry.status === "blocked") return fallBack(ctx, state, todo);
  if (entry.status === "failed") return { kind: "fallback", lines: [`FALLBACK ${todo.id}: its commit was refused earlier; its changes stay in the main checkout`] };
  if (entry.status === "running") return { kind: "checkpoint", lines: [`CHECKPOINT ${todo.id}: its child wrote neither a commit nor blocked`] };
  if (entry.status === "merged") return { kind: "checkpoint", lines: [`CHECKPOINT ${todo.id}: the wave state holds it as merged, but it has no pass receipt`] };
  if (entry.status === "committed") {
    // The commit landed and its receipt did not: only the owner's yes retries the receipt, and the commit is never made again.
    if (entry.landed !== head(ctx)) return { kind: "checkpoint", lines: [`CHECKPOINT ${todo.id}: its landed commit ${entry.landed} is no longer HEAD`] };
    if (!args.confirmed) return landedCheckpoint(ctx, todo, rest, entry.landed, "the commit landed without its receipt; the owner confirms it before the receipt is retried");
    return record(ctx, state, todo, rest);
  }
  const sha = entry.commit as string;
  try {
    checkDigest(ctx, todo);
    childChecks(ctx, todo);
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
  writeState(ctx, state);
  for (let i = 0; i < todos.length; i++) {
    const todo = todos[i];
    // A todo that passed, in this wave or serially after a fallback, is done.
    if (ctx.passed.has(todo.id)) continue;
    const outcome = mergeOne(
      ctx,
      state,
      todo,
      args,
      todos.slice(i + 1).map((t) => t.id),
    );
    for (const line of outcome.lines) write(line);
    if (outcome.kind === "fallback") return 1;
    if (outcome.kind === "checkpoint") return 2;
  }
  return 0;
}

export function main(argv: string[], write: (text: string) => void = (t) => console.log(t)): number {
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
  if (typeof v.readWaveState !== "function") {
    write(`error: the plan-review skill beside this skill is older than 4.4.0 (${VALIDATOR}); update the planning skills together`);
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
