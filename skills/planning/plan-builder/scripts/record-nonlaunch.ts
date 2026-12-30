#!/usr/bin/env bun
/**
 * Publish a blocked marker for a slot the coordinator confirmed never launched.
 * The caller must be the sole coordinator. Local checks cannot prove a host
 * event. This command never prepares, merges, edits a receipt, or runs setup.
 */
import { spawnSync } from "node:child_process";
import { closeSync, constants, fsyncSync, linkSync, lstatSync, openSync, readdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import type * as Validator from "../../plan-review/scripts/validate-plan.ts";
import { checkedSlot, makeDirs, resolveRunDir, withoutRepositoryEnv } from "./wave-slots.ts";

const VALIDATOR = resolve(dirname(import.meta.path), "../../plan-review/scripts/validate-plan.ts");
const USAGE = "Usage: record-nonlaunch <plan> --root <project> --run-id <run> --wave <n> --todo <id> --slot <k> --base <prepared-head>";
const REASON = "coordinator confirmed nonlaunch";

type Args = { plan: string; root: string; run: string; wave: number; todo: string; slot: number; base: string };
type PlanValidator = typeof Validator;

class Refusal extends Error {}

function requireState(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Refusal(reason);
}

function parseArgs([plan, ...rest]: string[]): Args {
  requireState(plan && !plan.startsWith("-") && rest.length === 12, USAGE);
  const flags = new Map<string, string>();
  for (let index = 0; index < rest.length; index += 2) {
    const [key, value] = [rest[index], rest[index + 1]];
    requireState(value && !flags.has(key), USAGE);
    flags.set(key, value);
  }
  const root = flags.get("--root");
  const run = flags.get("--run-id");
  const wave = flags.get("--wave");
  const todo = flags.get("--todo");
  const slot = flags.get("--slot");
  const base = flags.get("--base");
  requireState(root && run && wave && /^[1-9]\d*$/.test(wave) && Number.isSafeInteger(Number(wave)) && todo && /^T[1-9]\d*$/.test(todo) && slot && /^[123]$/.test(slot) && base && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(base), USAGE);
  return { plan, root, run, wave: Number(wave), todo, slot: Number(slot), base };
}

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync("git", ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" }, encoding: "utf8" });
  requireState(result.status === 0, `cannot read Git ${args[0]}`);
  return result.stdout;
}

function realFile(path: string): string {
  requireState(lstatSync(path, { throwIfNoEntry: false })?.isFile() && realpathSync(path) === path, "expected a real plan, build or wave state file");
  return readFileSync(path, "utf8");
}

function requireEmpty(dir: string): void {
  const entry = lstatSync(dir, { throwIfNoEntry: false });
  if (!entry) return;
  requireState(entry.isDirectory() && realpathSync(dir) === dir && readdirSync(dir).length === 0, "the slot already has a result or its result path is not a real directory");
}

function record(validator: PlanValidator, args: Args): void {
  const root = realpathSync(args.root);
  const planPath = resolve(root, args.plan);
  const planRel = relative(root, planPath);
  requireState(validator.isGitRoot(root) && planRel.endsWith(".md") && !planRel.startsWith(`..${sep}`), "use a Markdown plan inside the project Git root");
  const buildPath = join(root, validator.planFiles(planRel).build);
  const planText = realFile(planPath);
  const buildText = realFile(buildPath);
  const parsed = validator.buildRecord(buildText);
  requireState(parsed && "value" in parsed, "no build record");
  const build = parsed.value as { runId?: unknown; runDir?: unknown } | null;
  requireState(build?.runId === args.run && typeof build.runDir === "string", "not the prepared build run");
  const run = resolveRunDir(validator, root, build.runDir);
  requireState("dir" in run && validator.resolveSnapshot(root, build.runDir, true) === run.dir, "not a real run directory in the project Git directory");
  const wave = join(run.dir, "wave");
  requireState(lstatSync(wave, { throwIfNoEntry: false })?.isDirectory() && realpathSync(wave) === wave, "not a real wave directory");
  const statePath = validator.waveStatePath(run.dir);
  const prepared = realFile(statePath);
  const state = validator.readWaveState(run.dir);
  requireState(state && state !== "invalid" && state.wave === args.wave && !state.serial, "not the prepared parallel wave");
  const entry = state.todos[args.todo];
  requireState(entry?.status === "running" && entry.slot === args.slot && entry.commit === null && entry.landed === null, "not the pending running todo in that slot");
  const plan = validator.parsePlan(planText);
  const waveTodos = plan.waves.find((batch) => batch.wave === args.wave && batch.todos.includes(args.todo))?.todos;
  requireState(waveTodos, "not a todo of the prepared wave");
  requireState(validator.conversionRefusal(root) === null, "the main checkout fails the Git conversion guard");
  const resume = validator.validatePlan(planRel, { root, review: true, resume: true });
  const launched = resume.launched;
  requireState(resume.resumeEligible && !resume.recoveryRequired && !resume.activeTodo && !resume.receipt && launched?.includes(args.todo), "the validator does not report this todo as eligible and launched");
  // A later batch reuses slots. A merged todo still counts if the validator sees it without a pass.
  const conflict = Object.entries(state.todos).some(([id, todo]) => id !== args.todo && todo.slot === args.slot && (todo.status !== "merged" || !waveTodos.includes(id) || launched.includes(id)));
  requireState(!conflict, "the slot is not unique");

  const slot = checkedSlot(root, run.dir, args.slot);
  requireState("path" in slot, "not a real prepared worktree of this repository");
  requireState(validator.conversionRefusal(slot.path) === null, "the slot fails the Git conversion guard");
  const slotHead = (): string => git(slot.path, "rev-parse", "--verify", "HEAD^{commit}").trim();
  const mainHead = (): string => git(root, "rev-parse", "--verify", "HEAD^{commit}").trim();
  const clean = (): boolean => git(slot.path, "status", "--porcelain=v1", "-z", "--untracked-files=all").length === 0;
  requireState(mainHead() === args.base && slotHead() === args.base && git(slot.path, "rev-parse", "--abbrev-ref", "HEAD").trim() === "HEAD" && clean(), "main or slot moved from the prepared base, or the slot is dirty");
  const dir = join(wave, args.todo);
  requireEmpty(dir);

  // This exclusive private file also excludes another invocation of this helper.
  // Link, don't rename: even a last-moment destination must not be replaced.
  const temp = join(wave, ".record-nonlaunch");
  const fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
  try {
    try {
      writeFileSync(fd, `${REASON}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    requireState(realFile(statePath) === prepared && realFile(planPath) === planText && realFile(buildPath) === buildText && mainHead() === args.base && slotHead() === args.base && clean(), "the prepared build or slot changed during the check");
    requireState(makeDirs(wave, dir, 0o700) === null, "cannot make the slot's result directory");
    requireEmpty(dir);
    linkSync(temp, join(dir, "blocked"));
  } finally {
    unlinkSync(temp);
  }
}

export function main(argv: string[]): number {
  if (argv.length === 1 && argv[0] === "--help") {
    console.log(USAGE);
    return 0;
  }
  try {
    const args = parseArgs(argv);
    // Load only the validator bundled alongside the builder, never a project path.
    const validator: PlanValidator = require(VALIDATOR);
    withoutRepositoryEnv(() => record(validator, args));
    console.log(`NONLAUNCH: ${args.todo} recorded`);
    return 0;
  } catch (error) {
    console.log(`CHECKPOINT: ${error instanceof Refusal ? error.message : "cannot verify or publish nonlaunch; keep the run evidence"}`);
    return 2;
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
