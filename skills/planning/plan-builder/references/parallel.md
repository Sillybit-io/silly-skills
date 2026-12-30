# Parallel waves

Read this file when the resume JSON holds `receipt`, `kept`, `launched`, `ready`, or `parallel`. Handle them in that order, ahead of `recoveryRequired` and any child launch. Both scripts sit in this skill's `scripts/` and print one line per result: the coordinator reads that line, as it reads a child's reply.

## Why slots, not one shared checkout

1. A project-wide Acceptance check, such as a typecheck, a test run, or a lint, would see a sibling's half-finished edit and fail for a reason that is not the todo's own. That causes retries and wasted tokens.
2. The receipt chain compares whole-tree snapshots, so concurrent edits in one tree show as drift.
3. Concurrent commits contend for the git index lock.

## `parallel`

`parallel` lists two or three todos of `nextTodo`'s wave. Build them at once, each in its own slot:

1. **Prepare.** Apply the [model choice guard](model-choice.md) to the entire batch before preparing anything. Retain the run ID, wave and base HEAD. Run `bun <this-skill-base>/scripts/wave-slots.ts prepare <plan> --count <n> --todos <the listed ids, comma-separated, in order> --root <project>`, where `<n>` is the number of listed todos.
   - Exit 0: it printed `{"slots": [{"slot", "path"}]}` and recorded the batch as running. Keep the mapping: the first slot is for the first listed todo, and so on. Running alone proves neither launch nor refusal.
   - Exit 4: it printed `LAUNCHED <ids>: <reason>` and touched no slot. The wave state holds these todos of this wave as `running`, `ready`, `blocked`, `committed`, or `merged` without a pass receipt: slot children of this wave already ran, as after a restart between the launch and the merge, or a commit landed without its receipt. Launch no child: run step 4 with `--todos <ids>`.
   - Exit 3: the project has setup commands. Ask the owner once per build, with the commands and the digest it printed: "These commands run in each new slot. Yes or no?" On a yes, run the same command with `--setup-digest <digest>`, and pass that digest to every later `prepare` of this build. A digest that changes is a new question. On a no, or no answer, launch no slot child: build this wave one todo at a time, as step 3's `nextTodo` bullet says. Once its first todo passes, the wave stays serial. Keep the no for the rest of the build.
   - Exit 1: it printed `SLOTS: SERIAL; <reason>` and marked the wave serial. A wave already marked serial is refused the same way, before any slot is touched, with its wave state left as it was. Go on with the resume step: it reports no `parallel`, and the wave builds one todo at a time. Some setups build every wave this way, because git could run a project command on a working file there: a configured filter driver, as after installing Git LFS, a conditional include, per-worktree configuration, a submodule, or a nested repository. Resume then reports no `parallel` in the first place.
   - Exit 2: stop with a CHECKPOINT that names what it printed. A `prepare` without `--todos` ends here and makes nothing.
2. **Launch.** Only after `prepare` exits 0, launch one fresh `plan-builder` child per listed todo, all in one turn, with the task text below and only the approved launch metadata. Never launch more than three at once, and never two for one todo.
3. **Wait.** Wait only for started siblings. Each reply is `TODO-RESULT: READY T<n> (<sha>)` or `TODO-RESULT: BLOCKED T<n> (<reason>)`. Follow [Prepared launch outcomes](model-choice.md#prepared-launch-outcomes) for the other slots. Checkpoint on uncertainty or on a failed nonlaunch record; leave the evidence in place.
4. **Merge.** Once every slot is accounted for, run `bun <this-skill-base>/scripts/merge-wave.ts <plan> --todos <the listed ids, comma-separated, in order> --root <project>`. It prints `MERGED T<n> <sha> seq <n>` for each todo it merged.
   - Exit 0: every todo is merged. Go on with the resume step.
   - Exit 1: it printed `FALLBACK T<n>: <reason>`, held the todo as `failed`, and marked the wave serial. Any handed-over work is now uncommitted in the main checkout: staged edits staged, the rest in the working files. A later run applies nothing for it. A coordinator nonlaunch leaves no work to recover. Checkpoint before its replacement and require fresh scoped direction. For a blocked child follow the resume step and its guard: recovery when work was handed over, serial execution when there was none. A later todo's finished commit comes back as `ready` after the failed todo passes. `FALLBACK` is a state transition, not execution authority.
   - Exit 2: it printed `CHECKPOINT T<n>: <reason>`. Stop with `PLAN-BUILD: CHECKPOINT (T<n>; <reason>)`. Before it applies anything, the script stops here on a todo the wave state holds as `committed` or `merged` without a pass receipt, unless that todo is the first listed one without a receipt, so no sibling merges past it; it exits 2 too, and changes nothing, when the wave state is another wave's and holds an unfinished todo. The wave's serial flag and a blocked todo's status stay as they were, and the commit stays in the wave state for the owner. A refusal applies nothing. A blocked child's work that is not whole stays in the slot the reason names: edits outside `Owns`, a commit beside further slot edits, a commit the child did not report, or a commit whose parent is not in the main checkout's history. A file system failure before the first write, such as a temporary directory that cannot be made, is such a refusal too: the reason names the slot and says nothing was applied. Any other stop after the script read a blocked child's result and before its handoff, a first wave state save that fails included, adds a `CHECKPOINT` line for that todo that names its slot and its commit and says nothing of it was applied. The script also stops here, before git touches a working file, when the git setup could run a project command on one, and when a commit path changed in the main checkout since the commit's parent, so no file-level merge runs. When a cherry-pick or a handoff apply fails after a write, the reason says the main checkout may hold part of the work and names every path. Nothing is undone, and a second run is refused while those paths hold changes, so the owner reconciles them first. When the wave state cannot be saved after a handoff, the reason says the main checkout already holds the work and names its slot, its commit when there is one, and every path; the todo stays `blocked`, so do not run the merge for it again.

## Slot child task

Give each slot child exactly this text, with the values filled in. `<slot path>` is the `path` that `prepare` printed for its slot.

```text
Slot child. Plan: <plan>. Project root: <project>. Todo: T<n>. Run directory: <run directory>. Required rechecks: none.
Run `bun <plan-review-base>/scripts/validate-plan.ts <plan> --todo T<n> --root <project> --slot <slot path>`.
What that command prints overrides the ordinary child rules.
```

The slot rules it prints say: edit and run checks in the slot, commit there without the plan directory, write the checks, the commit, and the digest under `<run directory>/wave/T<n>/`, record no receipt, and reply with one line.

## `launched`

`launched` lists the unfinished todos of `nextTodo`'s wave: those the wave state holds as `running`, `ready`, `blocked`, `committed`, or `merged` without a pass receipt, apart from the one `receipt` names. That covers a batch no merge took in yet, as after a restart between the launch and the merge, a commit that landed without its receipt after HEAD moved on, and a todo held as `merged` without its receipt. In a wave marked serial, `launched` holds `nextTodo` alone, when it is unfinished and not `ready`; an unfinished sibling is named once it is `nextTodo`. It comes with drift or an active todo too. Launch no child, for these todos or any other, and run no recovery. Run the merge script with `--todos <the listed ids, comma-separated, in order>`, and act on its exit as in step 4. A todo whose child wrote neither a commit nor `blocked`, a landed commit that is no longer HEAD, and a `merged` todo without its receipt each end in exit 2, a CHECKPOINT, so a child that may still run is never started twice, and a todo that is already built is never built again.

A published nonlaunch marker is input to this merge after a restart, not a
reason to prepare again. If a launch might still be running, do not invent a
result: wait for authoritative resolution of that launch or checkpoint.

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
