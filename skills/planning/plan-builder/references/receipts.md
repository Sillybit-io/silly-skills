# Receipts, commits, and resume

Read this file before writing any receipt or making any commit. The schema for
`manifest.json`, the build record, and each receipt is defined once, in the
plan-review skill's [validator-contract.md](../../plan-review/references/validator-contract.md)
under "Build record and snapshots". This file explains how `plan-builder`
uses that schema; it does not redefine it. A receipt or manifest that
disagrees with that contract is wrong, whichever file you copied it from.

## Skill identity

The build record's `skill` field is `{"name": "plan-builder", "version":
"<this skill's metadata.version>", "sha256": "<SHA-256 of this skill's
SKILL.md bytes>"}`. Nothing else checks it, so record it exactly.

## Snapshots

Capture the baseline with `bun <this-skill-base>/scripts/capture-build-state.ts
<plan> --root <project> --output <destination> [--include <path>]...
[--report <path>]... --run-id <id> --base-revision <revision> --approved-spec
<digest>`. Every capture takes in each cited source git ignores; `--include`
is for other ignored paths. Exit 0 prints the snapshot's location and digests;
exit 1 means the project changed while capturing or holds an unsupported
state, such as an unmerged index entry, and needs a checkpoint, not a retry
with different flags; exit 2 means a bad argument or
an unreadable input, including a destination that already exists. The receipt
command captures every later snapshot.

The run directory is `git rev-parse --git-path silly-skills/plan-builds/<run-id>`
in a git project, or a durable path you choose outside the project when there
is none. Pass `--output` as a name relative to the Git directory, for example
`silly-skills/plan-builds/<run-id>/baseline` — never one that already starts
with `.git/`, which the script resolves a second time and rejects. Choose `<run-id>` once per build attempt, typically the plan's date
and slug; a resumed build reuses the same run directory and never recaptures
its existing baseline. Never point `--output` at a temporary directory: a
snapshot must outlive this session.

## Reports

`capture-build-state.ts` always declares the plan's `<stem>.reviews.md` and
`<stem>.build.md` as reports, so appending a receipt or a result review round
is not drift. Pass the spec path T0 builds in, so the declared paths are the
right ones. `--report <path>` adds further report outputs. Never declare a
wildcard or a source file as a report to hide drift.

## Keep receipts short

A receipt is a record, not a notebook. It holds only the contract's keys; any
other key, such as a list of changed paths, is an error, because the
before and after snapshots already record what changed. `note`, and each
check's or prerequisite's `observed`, stay under 200 characters: past that the
validator lists a gap, past 400 an error. When a command prints more than that
and the output matters, save it to
`<run directory>/logs/<seq>-<todo>.log` and name that path in the receipt's
`log`.

## Recording a receipt

```text
bun <this-skill-base>/scripts/record-receipt.ts <plan> --todo <T<n>|F<n>> --event <pass|block|fix|recovery>
  [--check <json>]... [--recheck <json>]... [--commit <revision> | --no-commit <reason>]
  [--note <text>] [--log <path>] [--root <project>]
```

A check is `{"id", "command", "exit", "observed"}`, plus `"expectedExit"` when not 0; a recheck is `{"targets", "paths", "status", "observed"}`. A pass takes a check per id `--todo` printed, each required recheck, and `--commit HEAD` after its commit. A block or a recovery takes `--note`, and a fix its gate as `--todo`.

The command appends the receipt, sets a passed todo's box, and prints `RECEIPT: <todo> <event> seq <n>; resumeEligible <true|false>; next <id|none>`, plus `; errors: <CODE>, ...` when the resume check reports errors. Exit 0: recorded. Exit 1: recorded with errors, or refused with `RECEIPT: REFUSED <todo> <event>; <reason>` and nothing written. Exit 2: a bad argument or an unreadable input.

## One receipt per todo

A todo child records one receipt after its work:

- **pass.** Only after the todo's real Acceptance command and every QA part ran and passed, and its commit (if `Commit: yes`) landed. Each check is a command that was really run, with its real exit code and what it printed, under the ids `--todo` prints: `acceptance`, and `qa:<label>` for each labelled QA part that is not `n/a`.
- **block.** When the todo cannot finish; its note names what is missing.

A fix child records one **fix** receipt with `F4` as its todo after a result round or an owner's fix request, and none after `FIX: NEEDS-PLAN`, and a final-wave child records one naming the gate it repaired. Its checks are the commands it re-ran, all passing.

## Assumptions and owner checks

**Broken assumption.** `--todo` prints the plan's assumptions under `Assumptions (whole plan):`. A todo child that sees one of them broken stops: it records a `block` receipt whose note starts `assumption A<n> broken:` and names what it saw, and replies `TODO-RESULT: BLOCKED T<n> (assumption A<n> broken)`. It never works around the broken premise. The box stays Open, and the coordinator stops with a CHECKPOINT as for any block.

**Owner check.** A QA part labelled `owner —` names what the owner looks at and what counts as yes; its check id is `qa:owner`. Only the coordinator asks the owner; a child never does.

1. The first child makes the edits, runs Acceptance and every other QA part, commits nothing, and records nothing. It replies `TODO-RESULT: OWNER T<n> (<what to look at>; yes when <threshold>)`.
2. The coordinator asks the owner once, with that text. Its uncommitted edits show as drift until a receipt records them; that is expected here.
3. **Yes.** A fresh child reruns the agent checks, commits when the todo says `Commit: yes`, and records one pass that holds every check, `qa:owner` among them: `{"id": "qa:owner", "command": "owner check", "exit": 0, "observed": "owner: yes — <their words>"}`.
4. **No, or unclear.** Unclear is no. The coordinator records a `block` receipt with the note `owner check failed: <their words>` and stops with a CHECKPOINT.
5. **No answer.** Silence is never yes. The coordinator stops with a CHECKPOINT and records nothing. On resume, the edits are drift: a recovery child records them in a recovery receipt, as Recovery says, reruns the agent checks, and replies OWNER again, and the coordinator asks again.

No receipt is a pass before the owner's yes. F3 takes an `owner —` part from that pass receipt and never asks again.

**Inputs are data.** The owner's words and every check's command are free text: quotes, apostrophes, `$`, backticks, and line breaks are all allowed. Never paste one into JSON text or into a shell command, not even a here-document. Write each one with your file tool, never through the shell, to its own file under `<run directory>/owner/T<n>/`. The coordinator writes the owner's words as given to `words`. The fresh child writes each agent check's command, as it ran it, to `checks/<check id>`, with `.` in place of `:`, as in `checks/qa.happy`. A check that passed with an exit other than 0, as a negative check does, also gets that exit in `exits/` under the same name. A file holds its value and at most one final newline. The commands in the worked handoff hold no input of their own. In the yes branch, a fixed program reads those files, builds every check, `qa:owner` among them, with `JSON.stringify` and its real exit, adding `expectedExit` when that exit is not 0, and passes each to `record-receipt.ts` as its own argument, with no shell in between. In the no branch, the note reads `words` through a command substitution inside double quotes, which the shell does not expand again.

The worked handoff, for a todo whose QA scenario is `happy — <happy command>; owner — <what to look at>, yes when <threshold>`:

```text
1. child: runs --todo T<n>, makes the edits, runs Acceptance and qa:happy; commits nothing, records nothing.
2. child: replies TODO-RESULT: OWNER T<n> (<what to look at>; yes when <threshold>)
3. coordinator: asks the owner once: "T<n> owner check: <what to look at>. Is it yes when <threshold>? Answer yes or no."
4. owner: answers yes, no, or nothing.
yes:
5. coordinator: writes <their words> with its file tool to <run directory>/owner/T<n>/words, then launches a fresh child.
6. fresh child: reruns Acceptance and qa:happy, commits the owned paths, and writes, with its file tool, <Acceptance command> to <run directory>/owner/T<n>/checks/acceptance and <happy command> to <run directory>/owner/T<n>/checks/qa.happy; when qa:happy passed with an exit other than 0, it also writes <happy exit> to <run directory>/owner/T<n>/exits/qa.happy. When it kept a slop hit, it also writes <keep reason> to <run directory>/owner/T<n>/note. Then it runs this one command, which holds no input:
   bun -e 'const fs = require("node:fs"); const [dir, ...args] = process.argv.slice(1); const read = (name) => fs.readFileSync(`${dir}/${name}`, "utf8").replace(/\n$/, ""); const exitOf = (name) => (fs.existsSync(`${dir}/exits/${name}`) ? Number(read(`exits/${name}`)) : 0); const checks = fs.readdirSync(`${dir}/checks`).sort().map((name) => ({ id: name.replace(".", ":"), command: read(`checks/${name}`), exit: exitOf(name), ...(exitOf(name) === 0 ? {} : { expectedExit: exitOf(name) }) })); checks.push({ id: "qa:owner", command: "owner check", exit: 0, observed: `owner: yes — ${read("words")}` }); const run = require("node:child_process").spawnSync(process.execPath, [...args, ...(fs.existsSync(`${dir}/note`) ? ["--note", read("note")] : []), ...checks.flatMap((check) => ["--check", JSON.stringify(check)])], { stdio: "inherit" }); process.exit(run.status ?? 2)' <run directory>/owner/T<n> <this-skill-base>/scripts/record-receipt.ts <plan> --todo T<n> --event pass --commit HEAD
   F3: takes qa:owner from this pass receipt and asks nothing.
no or unclear:
5. coordinator: writes <their words> with its file tool to <run directory>/owner/T<n>/words, then runs this one command, which holds no input:
   bun <this-skill-base>/scripts/record-receipt.ts <plan> --todo T<n> --event block --note "owner check failed: $(cat <run directory>/owner/T<n>/words)"
6. coordinator: stops with CHECKPOINT (T<n>; owner check failed: <their words>).
   F3: not reached; T<n> stays Open.
no answer:
5. coordinator: runs no command and stops with CHECKPOINT (T<n>; owner check not answered).
6. fresh child: on resume, records the uncommitted edits in a recovery receipt, reruns the agent checks, and replies OWNER again; the coordinator asks again at step 3.
   F3: not reached; T<n> stays Open.
```

## Commits

Commit the paths the todo's `Do`/`Commit` line names plus the plan
directory, with `git --literal-pathspecs commit --only -- <owned-paths>
docs/plans/<stem>` (or its NUL pathspec-file form for paths with unusual
characters), so anything else already staged stays staged and nothing else is
swept in. The plan directory carries the receipts and boxes up to this point.
After committing, check the resulting commit's file list against the owned
paths and the plan directory, and check that unrelated index/worktree state
is unchanged. Use the todo's commit subject; you may shorten it, keeping its
type, scope, and meaning. Change or commit a submodule only when a todo owns it.

T0's commit is the plan directory alone, `docs(plans): add <slug> plan`; the
coordinator makes it. After F4 returns MATCH or ACCEPTED, one more plan-only commit, `docs(plans): complete <slug>
build`, records the final boxes, receipts, and result review; it is not a
todo and gets no receipt. A CHECKPOINT or BLOCKED stop makes no commit of its
own; the next todo commit or the resumed build's final commit carries the
plan directory forward.

When git ignores the plan directory, leave it out of every commit. The
validator reports it: its JSON has `planIgnored: true`, and `--todo` prints
`Plan directory: ignored by git. Leave it out of every commit.` under the
branch line. Take the state from there, never from a git command of your
own. Each commit then names only its owned paths, without
`docs/plans/<stem>`, and its file list is checked against those paths alone.
T0 makes no commit, and its pass receipt records
`{"none": "git ignores the plan directory"}` as its `commit`. The step after
the result review makes no commit either, and a slice stop skips its commit,
as Slices says. A plan directory that git does not ignore keeps every rule
above.

If an owned path also holds the project owner's pre-existing changes, or an
edit this build did not intend, do not whole-file stage it and do not attempt
to split its hunks automatically. Record a `block` receipt describing the
collision — which path, whose changes are mixed, and why — and leave the
todo open until the collision is resolved, by the owner's explicit direction
or by separating the edits by hand. Everything else still works on such a path; only the automatic
commit-only staging does not, by design.

A commit that fails partway, or a hook that rewrites files during commit, is
reconciled from the actual HEAD, index, and worktree before any retry. Never
assume the pre-attempt state and never roll back over the owner's own work to
get there. Push only in SKILL.md step 12, on the owner's words.

## Prerequisite rechecks

A pending todo whose References include a path a completed todo changed needs
a recorded recheck, in its pass receipt's `prerequisites`, or in a recovery
receipt when the recheck fails before any work. `holds` means you traced
the actual current behavior of that source and confirmed this todo's plan
still executes as written against it. `fails` means it does not, and building
this todo further requires a new plan/review, not a receipt that silently
waives the contradiction.

## Resume

The preflight validator run (`--review --resume --json`) already does the
heavy verification: the retained approval, the baseline's cited bytes, the
whole receipt chain, and the current project state against the last recorded
one. Trust its `resumeEligible`, `nextTodo`, `activeTodo`,
`requiredRechecks`, and `reconcileBoxes` fields; do not re-derive them by
hand. `reconcileBoxes` lists a todo with a passed receipt but an `- [ ] Open`
box: fix the box only, without repeating that todo's effects or checks.
`requiredRechecks` lists a pending todo whose referenced sources changed
since the baseline or its receipts: the coordinator passes it to that todo's
child, which records the recheck, per the section above. A new build reaches
the resume command with only T0's receipt; `nextTodo` names the first todo.

`SPEC_CHANGED` and `APPROVAL_CHANGED` mean that the plan, or its live review, no longer matches the approval in force. They lead to Amend below: once an OKAY round on the plan as it is exists, the amend receipt records that round as the new approval, and the build goes on from its next todo. A changed plan never starts a second build file, run directory, or baseline.

## Recovery

`recoveryRequired: true` and a non-empty `drift` mean the current project
state does not match the last recorded receipt's end state. This is not
itself proof of a problem — it means the record does not yet explain the
current state. Investigate what actually changed and why (an interrupted
prior session, a manual edit, a tool crash mid-write) before touching
anything further. Rerun every check that the drifted paths could affect, and
record what you observed, whether or not it matches what the plan expects.
Then append a `recovery` receipt: its `before` is the last recorded end
state, its `after` is a fresh snapshot of the actual current state, and its
`note` explains what you found and what you did about it, briefly; a longer
account goes in the `log` file. A `recovery` receipt makes its todo (or the todo
that was interrupted before its pass receipt) active; it does not itself
advance that todo to passed. A commit made after the last receipt, whose
subject matches the interrupted todo, is that todo's commit: record it, and
never make it again. Never replay a commit, a delete, or any other irreversible action
merely because the record does not show it happened — check the real state
first, since replaying an action that already occurred can double its effect
or destroy evidence of what actually happened.

A required premise that no longer holds — a dependency removed, an external
contract that changed, a Must Have the current code contradicts — is not
something a recovery receipt can wave through. It needs a new plan and a new
review. Checkpoint and say so.

## Amend

An approved plan change is one `amend` receipt in the same build file and receipt chain. The plan-review contract's "Resume rules after a change" says what the resume check accepts.

```text
bun <this-skill-base>/scripts/record-receipt.ts <plan> --event amend --note <the change in one line>
  [--commit HEAD | --no-commit <reason>] [--log <path>] [--root <project>]
```

The command takes no `--todo`, `--check`, or `--recheck`. The receipt names `plan` as its todo, holds no checks and no prerequisites, and holds `approval`: the spec digest, the round, the verdict, and the gate record digest that the validator's review mode reports for the plan as it is. Before the command writes anything, it refuses, in this order, when:

1. the reviews file holds a result review round: a build takes no plan change after its first result review, so later work is a build fix, or a new plan the owner agrees to;
2. a pass receipt has no `todoDigest`: a build begun before plan-builder 2.3.0 finishes on its approved plan;
3. a todo is active;
4. review mode does not report `gateEligible: true` for the plan as it is, as when the change altered a todo that already passed;
5. the reviewed round is not above the round of the approval in force;
6. anything outside the plan directory, apart from HEAD, differs from the last recorded state;
7. git tracks the plan directory, and `--commit` is missing or does not name HEAD.

A refusal prints `RECEIPT: REFUSED plan amend; <reason>` and writes nothing. Otherwise the command captures the after-snapshot with the new spec digest as the approved spec, appends the receipt, sets every Done final gate box, `Automated UI QA` among them, back to Open, and runs the resume check. It prints `RECEIPT: plan amend seq <n>; resumeEligible <true|false>; next <id|none>`, plus `; errors: <CODE>, ...` when the resume check reports errors. Every later capture names the spec digest of the approval in force.

The plan-only commit comes before the receipt. Commit the plan directory alone as `docs(plans): amend <slug> plan`, with `git --literal-pathspecs commit --only -- docs/plans/<stem>`, and pass `--commit HEAD`. When the plan directory has nothing to commit, pass `--commit HEAD` all the same. When git ignores the plan directory, make no commit and pass `--no-commit "git ignores the plan directory"`.

A plan change starts with no todo active. A failed recheck is recorded in a recovery receipt, which leaves its todo active. Once that todo's child has replied, and with no drift, the coordinator closes the todo with a block receipt before the writer starts: `record-receipt.ts <plan> --todo <id> --event block --note <the reason in one line>`. The printed line may end with `errors: PREREQUISITE_FAILED`; the block receipt is recorded all the same, and the amend receipt clears the failed recheck. The todo stays open and is built after the change. Close a todo only before the plan changes: a block receipt recorded after the change would take in the changed plan. So a plan that changed while a todo was still active stays refused.

## Branch

**When.** At a new build in a git project, after review mode reports `gateEligible: true` and before the baseline, so the baseline and the build record name the branch the build runs on. Slices also sends a first slice here, when its branch is not checked out and no slice is built yet. A project without git has no branch rule. "On the current branch" in the request turns the rule off.

**Wanted branch.** The first slice's branch, when the first entry of `slices` in the JSON names one. Otherwise the plan's `branch:`, from the `Branch:` line that `--todo T0` prints. From Slices, it is that slice's branch.

**Commands.** Four reads, then the one write, in this order. `<plan directory>` is the directory that holds the spec, relative to the project root.

```text
git branch --show-current
git rev-parse --verify --quiet refs/heads/<branch>
git status --porcelain --untracked-files=all -- ':(exclude)<plan directory>'
git rev-parse HEAD
git switch -c <branch>
```

**Cases.** The coordinator runs the reads in order and stops at the first of the first four cases that holds. When none holds, it runs the fourth command, keeps the commit it prints, and runs the fifth command once. What follows picks one of the last three cases.

| Case | Holds when | Git write | Reply | Reason | Command |
| --- | --- | --- | --- | --- | --- |
| `off` | the request says "on the current branch"; no command runs | none | none | — | — |
| `current` | the first command prints the wanted branch | none | none | — | — |
| `exists` | the second command exits 0 | none | `BLOCKED` | It already exists. | `git switch <branch>` |
| `not clean` | the third command prints a line: a path outside the plan directory is modified, staged, or untracked | none | `BLOCKED` | `<n>` paths outside the plan directory are not clean: `<paths>`. | `git switch -c <branch>` |
| `created` | the fifth command exits 0 | `git switch -c <branch>` | none | — | — |
| `refused` | the fifth command does not exit 0, and the four reads, run again, give what they gave before | `git switch -c <branch>` | `BLOCKED` | Git did not create it: `<message>`. | `git switch -c <branch>` |
| `changed` | the fifth command does not exit 0, and a read, run again, gives something else | `git switch -c <branch>` | `CHECKPOINT` | — | — |

A reply of none means the build goes on. `<n>` is the number of lines the third command printed, and `<paths>` holds the first five of their paths. `<message>` is the last line git printed. A command the host did not run counts as one that does not exit 0, with the host's refusal as the message. For `not clean`, the owner's `git switch -c <branch>` takes the changes along.

**After a create that fails.** Git can exit non-zero after it created the branch and checked it out, as when a `post-checkout` hook fails. So only the second run of the reads tells `refused` from `changed`: the branch the first command prints, the exit of the second, the lines of the third, and the commit of the fourth. The coordinator never runs the fifth command a second time, and never undoes what git did.

**Trace.** At a new build, after the case `created`, T0's pass receipt gets a `--note` that names the created branch and what it was cut from: the branch the first command printed, or a detached HEAD.

**Never.** A start point, `-C`, `--force`, `--discard-changes`, `git checkout`, `git stash`, a switch to an existing branch, a second run of the fifth command, an undo of a branch git created, or a push. An ignored file never makes the tree not clean.

**What a stop writes.** Nothing. A `BLOCKED` reply follows no change at all: no branch, no baseline, no build file, and no commit. A `CHECKPOINT` reply follows git's own change, and the coordinator adds none. After either, the next "build this plan" runs this section again; at a new build it is a new build.

## Slices

These rules apply only to a plan with slice lines; for any other plan the resume JSON has no `sliceStart`.

**Slice review.** The resume JSON has `sliceReview: "S<m>"` when the next todo lies in slice S<m> and the approval in force does not cover it. The coordinator handles it before the stop rules below, and builds no todo of S<m> until it is done. S<k> is the slice just built. When a `drift` entry lies outside the plan directory, such as HEAD after a merge, stop with a CHECKPOINT that names those entries: the amend would be refused. Drift inside the plan directory is the writer's own refresh, which the amend accepts. Otherwise:

1. Launch one fresh `plan-writer` child. Its payload is the plan path, the project root, "A build is running on this plan.", and "Refresh the citations whose sources slice S<k> changed, moved, or removed."
2. When the writer returns its planned block, launch one fresh `plan-reviewer` child with the plan path, the project root, and "one review round", and nothing else. The reviewer never edits the evidence index. Read the verdict line of the newest `### Round` under `## Review` in `<stem>.reviews.md`.
3. After OKAY, go to the record part of SKILL.md step 10, which records the amend receipt, and return to step 3. After any other verdict, stop as SKILL.md step 10's Reviewer says: a later fix of the round goes to the same writer session, and each review round to a fresh reviewer.

A resume after the writer's refresh reports `sliceReview` beside `SPEC_CHANGED`. SKILL.md step 3 sends it here first, so the slice review runs again. When the host refuses either launch, stop as step 10's Refused launch says.

When `sliceStart` is true, the coordinator checks two stop rules:

- **Stop slice.** The slice before `nextSlice` is the request's stop slice. "Build slice S1" and "build through slice S2" name it. "The next slice" means the slice of `nextTodo` when the request arrives. A request that names no slice has none. After a compaction that lost the request, the slice just built is the stop slice.
- **Branch.** The slice about to start, `nextSlice` on a resume, names a branch, and `git branch --show-current` prints another. "On the current branch" in the request turns this rule off.

When a rule applies and an earlier slice is built, the coordinator stops. It makes one plan-only commit for the slice just built, `docs(plans): complete <slug> slice S<n>`, and skips it when the plan directory has nothing to commit or git ignores it. It appends no receipt and replies with the `SLICE` verdict. When the branch rule applies and no slice is built yet, the coordinator follows the Branch section, with that slice's branch as the wanted branch.

A resume after a slice stop sees the slice commit, and any merge, as drift. The Recovery section handles it: the first todo child of the next slice appends one recovery receipt and then builds.

The todo child of a slice's last todo runs the slice's independent test, which `--todo` prints, and records it as the `slice:S<n>` check.

When the stop slice is the last slice, there is no stop. The final wave and the result review run once, after the last slice.

## Final wave

The final-wave child runs every gate before F4:

- **F1 Plan compliance.** Every Must Have is present and every Must NOT Have is absent, with the evidence named.
- **F2 Code quality.** The test, lint, and build commands the project defines, compared with the baseline checks in the evidence index, so a failure that predates the build is named instead of blamed on it. Name any of the three the project lacks. Run the check command too, when the project's rules name one. Then the slop pass.
- **F3 Scenario QA.** Every todo's QA scenario, including edge cases. An `owner —` part takes its `qa:owner` check from the todo's pass receipt; F3 never asks the owner again.
- **F5 onward**, and any `Acceptance:` line a gate carries, exactly as the plan says.
- **Automated UI QA**, when `ui: yes`: the tool, routes, viewports, steps, and screenshot path the plan names, in a real browser.

A failing gate is fixed in the same child: change the implementation, re-run the affected checks, and append a `fix` receipt naming the gate. Never weaken the gate's check.

## Result review rounds

F4 is a fresh `plan-result-reviewer` child, given the plan path and the project root. Its verdict is `MATCH`, `ACCEPTED (<n> recorded)`, `MISMATCH (<n> blocking, <m> recorded)`, or `INCOMPLETE`. A build runs two result rounds on its own; a further round runs only when an owner's fix request buys it, by SKILL.md step 11. Only blocking differences go to a fix child; recorded ones stay in the round. After a second `MISMATCH`, or a later one with no attempt left, the build stops and the owner decides.
