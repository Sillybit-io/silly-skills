# Parallel waves

Read this file when the resume JSON holds `receipt`, `kept`, `launched`, `ready`, or `parallel`. Handle them in that order, ahead of `recoveryRequired` and any child launch. Both scripts sit in this skill's `scripts/` and print one line per result: the coordinator reads that line, as it reads a child's reply.

## Why slots, not one shared checkout

1. A project-wide Acceptance check, such as a typecheck, a test run, or a lint, would see a sibling's half-finished edit and fail for a reason that is not the todo's own. That causes retries and wasted tokens.
2. The receipt chain compares whole-tree snapshots, so concurrent edits in one tree show as drift.
3. Concurrent commits contend for the git index lock.

## `parallel`

`parallel` lists two or three todos of `nextTodo`'s wave. Build them at once, each in its own slot:

1. **Prepare.** Run `bun <this-skill-base>/scripts/wave-slots.ts prepare <plan> --count <n> --todos <the listed ids, comma-separated, in order> --root <project>`, where `<n>` is the number of listed todos.
   - Exit 0: it printed `{"slots": [{"slot", "path"}]}` and recorded the batch in the wave state. The first slot is for the first listed todo, and so on.
   - Exit 4: it printed `LAUNCHED <ids>: <reason>`. Slot children of this wave already ran, as after a restart between the launch and the merge. Launch no child: run step 4 with `--todos <ids>`.
   - Exit 3: the project has setup commands. Ask the owner once per build, with the commands and the digest it printed: "These commands run in each new slot. Yes or no?" On a yes, run the same command with `--setup-digest <digest>`, and pass that digest to every later `prepare` of this build. A digest that changes is a new question. On a no, or no answer, launch no slot child: build this wave one todo at a time, as step 3's `nextTodo` bullet says. Once its first todo passes, the wave stays serial. Keep the no for the rest of the build.
   - Exit 1: the script marked the wave serial. Go on with the resume step: it reports no `parallel`, and the wave builds one todo at a time.
   - Exit 2: stop with a CHECKPOINT that names what it printed.
2. **Launch.** Only after `prepare` exits 0, launch one fresh `plan-builder` child per listed todo, all in one turn, with the task text below. Never launch more than three at once, and never two for one todo.
3. **Wait.** Wait for every reply before anything else. Each is `TODO-RESULT: READY T<n> (<sha>)` or `TODO-RESULT: BLOCKED T<n> (<reason>)`.
4. **Merge.** Run `bun <this-skill-base>/scripts/merge-wave.ts <plan> --todos <the listed ids, comma-separated, in order> --root <project>`. It prints `MERGED T<n> <sha> seq <n>` for each todo it merged.
   - Exit 0: every todo is merged. Go on with the resume step.
   - Exit 1: it printed `FALLBACK T<n>: <reason>` and marked the wave serial. A blocked child's work, its slot commit or else its uncommitted edits in its slot, is now uncommitted in the main checkout: staged edits staged, the rest in the working files. Go on with the resume step: a recovery child completes that todo, and a later todo's finished commit comes back as `ready`.
   - Exit 2: it printed `CHECKPOINT T<n>: <reason>`. Stop with `PLAN-BUILD: CHECKPOINT (T<n>; <reason>)`. The commit stays in the wave state for the owner. A blocked child's edits that cannot be handed over whole, such as edits outside `Owns` or on a path that names a filter, stay in the slot the reason names.

## Slot child task

Give each slot child exactly this text, with the values filled in. `<slot path>` is the `path` that `prepare` printed for its slot.

```text
Slot child. Plan: <plan>. Project root: <project>. Todo: T<n>. Run directory: <run directory>. Required rechecks: none.
Run `bun <plan-review-base>/scripts/validate-plan.ts <plan> --todo T<n> --root <project> --slot <slot path>`.
What that command prints overrides the ordinary child rules.
```

The slot rules it prints say: edit and run checks in the slot, commit there without the plan directory, write the checks, the commit, and the digest under `<run directory>/wave/T<n>/`, record no receipt, and reply with one line.

## `launched`

`launched` lists the todos of `nextTodo`'s wave that a batch launched and no merge took in yet, as after a restart between the launch and the merge. It comes with drift or an active todo too. Launch no child, for these todos or any other, and run no recovery. Run the merge script with `--todos <the listed ids, comma-separated, in order>`, and act on its exit as in step 4. A todo whose child wrote neither a commit nor `blocked` ends in exit 2, a CHECKPOINT, so a child that may still run is never started twice.

## `ready`

`ready` is a finished, unmerged slot commit for `nextTodo`. Launch no child. Run the merge script with `--todos <nextTodo>`, and act on its exit as in step 4. An exit 2 is a CHECKPOINT that names the kept commit.

## `kept`

`kept` is a finished, unmerged slot commit for `nextTodo`, which now has a required recheck: a source it references changed after its child ran. Launch no child and run nothing. Stop with `PLAN-BUILD: CHECKPOINT (T<n>; kept slot commit <sha> needs a recheck)`. The owner decides whether the commit still holds.

## `receipt`

`receipt` names a todo whose commit landed at HEAD without its pass receipt; its paths show in `drift`. Never make that commit again, and launch no child.

1. Show the owner the landed commit, which is HEAD, and the `drift` list. Ask why the receipt was refused, and for a yes that the commit explains every change in `drift`.
2. On that yes, write the owner's reason, as given, with your file tool to `<run directory>/wave/<todo>/note`, never through the shell. Then run `bun <this-skill-base>/scripts/merge-wave.ts <plan> --todos <todo> --root <project> --confirmed`. It retries the receipt alone. Act on its exit as in step 4.
3. On any other answer, or none, stop with a CHECKPOINT and run nothing.

## Slot cleanup

A slot keeps its installed dependencies and copied files for the next wave, so no script removes one. Before the build's DONE reply, run `bun <this-skill-base>/scripts/wave-slots.ts cleanup <plan> --root <project>`. It removes nothing and prints one `git worktree remove <path>` line per slot. When it prints lines, end the DONE reply with them, as commands the owner may run. Never run them yourself.
