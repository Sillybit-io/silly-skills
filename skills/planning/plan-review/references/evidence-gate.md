# Evidence gate

Read this file when building the coverage ledger and before deciding a verdict. The gate checks whether the plan is executable on current evidence. It does not require implementing the plan first. [references/validator-contract.md](validator-contract.md)'s Plan grammar and Gate record sections define the plan's grammar, the required-target list, and the evidence-kind/id scheme; this file explains how to use them, not a substitute for them.

## Build the ledger

Start from `validate-plan.ts <plan> --gate-skeleton`, which already gives each target an obligation with a stable `O<n>` id. It covers every required target validator-contract.md names: each `MH<n>` and `MN<n>`; every todo's `.start`, `.acceptance`, and `.qa`; every `dep:T<a>:T<b>`; every `F<n>.acceptance`; every evidence index flow's `flow:<id>`; every external citation's `contract:<id>`; and `check:A` through `check:J`. Targets stay in one obligation only when the same evidence supports all of them; split the skeleton's obligation otherwise. Map each row to its owning todos and planned QA. Also account for Checks A–J.

Record three things separately:

- **Source trace:** file and lines, the behavior inspected, and the conclusion that behavior supports. For proposed behavior, connect the existing entry points to the plan's ordered changes and expected outcome. A citation alone is not a trace.
- **Executed probe:** command or tool, fixture inputs, actual result, and what was stubbed or omitted. Keep the output in the review or name an accessible artifact. A copied reimplementation demonstrates only the model it encodes; prefer invoking the real function in an isolated fixture.
- **Planned QA:** the test the builder will run later. Check that it is feasible and can detect the claimed failure. Do not mark it executed or require future implementation tests to pass during plan review.

Versioned documentation can verify an external contract. Plan inspection can verify a decision, dependency, or writer-contract requirement. Neither proves runtime behavior by itself. General guidance, analogies, and unversioned examples cannot establish an exact callback signature or lifecycle guarantee.

For each behavioral guarantee, identify the existing behavior and the specific planned change that makes the guarantee true. A future assertion such as "existing backups stay unchanged" is not that change. If the source violates the guarantee and the plan leaves the controlling behavior unchanged, mark the obligation contradicted. A generic "fix checks until they pass" instruction cannot supply a missing implementation decision.

For an addition, removal, or rename, independently search consumers of the changed inventory: enumeration, registrations, counts, generated lists, and assertions or snapshots. This search is part of every review, whatever the depth elsewhere. Challenge the writer's exclusions by reading the consuming code. A filename or an unchanged neighboring feature does not justify exclusion. Confirm that each affected consumer has an explicit planned change. Record the evidence under Check A; use the existing verdict rules and report fields.

A format 2 citation is a path, a line range, and a hash, with no excerpt. The validator proves the lines exist and the file has not changed since it was stamped. It does not prove the writer read the right lines, so open every citation a todo relies on before you mark that todo's start obligation verified.

Assign each required row one status:

| Status | Meaning |
| --- | --- |
| verified | The cited evidence supports this review obligation. For proposed work, the existing contracts and explicit planned changes support executability; the implementation is still future work. |
| contradicted | Evidence demonstrates an execution failure or a conflict with a required outcome. Record a blocker and a fix. |
| unverified | Required evidence has not been obtained. Record why and the smallest next check. |

Mark optional observations `Required? no` and keep them out of approval totals. A required obligation cannot become optional merely because checking it is difficult. Report verified/required counts derived from ledger IDs, with separate critical-flow counts derived from unique flow IDs and their statuses. Do not substitute todo counts for coverage counts or count a subcase twice.

## Source layout

Read the applicable project and scoped instructions yourself. Check relevant owner decisions recorded in the plan or otherwise available to you. Inspect a nearby comparable module. Where the project has no rule, use one folder per concern, with tests and fixtures beside the code they cover. Keep files at paths the language, framework, or tool requires. A required path is an exception for that file, not for unrelated modules. A flat neighbor alone does not override the default.

For open work, check new paths, move destinations, and behavior changes to flat modules. Where the layout disallows a flat path, a behavior change must move that module and its tests. Do not require an import-only caller or unrelated module to move. Verify Done todos from their receipts; do not require a rewrite of built work.

Compare the Must Have rule and any exceptions with the applicable instructions. Check that the proposed paths agree across the plan and that commands point to the right files for their wave. A command that still targets an old path after a planned move is a defect even if Design is right. An old path used as source evidence or in a pre-move check is not a defect.

Record the comparison under Check A, citing the inspected source or contract and the exact plan location. Use `plan-inspection` evidence for what the plan says or for a default from this skill; a future test is not proof. Reject a demonstrated violation or a missing decision the builder needs, and give a concrete correction. If evidence needed to resolve an exception is unavailable, use the normal INCOMPLETE rule. Do not turn personal layout preferences into blockers.

For example, in an app with no layout rule of its own:

| Proposed change | Layout check |
| --- | --- |
| Add a module and put its test at `src/invoice-totals.integration.test.ts` | Block. Put the test under `src/invoice-totals/` with the module. |
| Move the test under `src/invoice-totals/`, but leave Acceptance pointing at its old path | Block. Change the post-move command. A baseline command may keep the old path. |
| Put the module and test in `src/invoice-totals/` and use the new path in Acceptance | Pass the layout check. |
| Change the behavior of flat `src/invoice-totals.ts` without moving it | Block. Move the module and its tests, and account for callers. |
| Update only the import in flat `src/runner.ts` | Allow it to stay. |
| Edit a TanStack route that must keep its filename-driven path | Allow it to stay when the route contract supports the exception. |

## Select critical flows

The plan traces the flows in a strict area and the flows that write or migrate stored data. Trace each of them across todo boundaries. When the plan touches a strict area or stored data and traces no flow there, that is a blocker. Small file-only changes can have zero flows; the evidence index says why. Do not manufacture migration, network, or UI checks for a plan that has none.

For each applicable flow, record the entry point, starting state, preconditions, ordered reads and writes, external effects, result, and recovery. Try a concrete counterexample before calling the flow verified. Pick it inside the domain the Blocker bar below sets: a normal run or a severe case. Record the counterexample and the evidence that confirms or refutes it. A source trace is sufficient when it resolves the question. If ordering or state remains uncertain, use a disposable probe; if that cannot resolve it, keep the flow unverified.

| Flow | Questions the trace must answer |
| --- | --- |
| Startup/install/upgrade | Which installation is detected before paths change? Do version detection, locking, backup, and migration use the same selected source? Does creating a lock directory invalidate a later destination-absence guard? |
| Migration | Cover legacy-only, new-only, both-present, and interrupted states when supported. Which state is authoritative? At what point does the active path change? Is existing destination data preserved or handled explicitly? |
| Rollback/recovery | What is the transaction boundary? Which data, executables, generated files, hooks, environment settings, shell helpers, and external configuration fragments changed? After restoring or removing owned changes, can the original entry points actually run, and are unrelated settings preserved? |
| Events/background work | How are session and workspace attributed? Who owns queued work, persistence, refresh, and termination? Do concurrent sessions, duplicate delivery, compaction, or interrupted workers change the promised outcome? |
| Retrieval/aggregation | Does the advertised scope reach every intended store through the real API? Do limits bound results or silently skip input stores? Does an oldest or least-prioritized unique match survive? |
| Tool/protocol integration | Are registration, handshake, payload, version, working directory, event scope, lifecycle, and teardown consistent with the exact target contract? A plausible event name is not evidence. |
| Dependency/verification order | Can each todo's own Acceptance and QA pass immediately after that todo, before downstream todos exist? Do final gates invoke the real user-facing path? |

The table is a starting point, not a requirement to invent absent features. Trace any other critical flow the actual plan needs. Choose counterexamples based on its guarantees rather than copying this table into every review.

## Check failure paths operationally

Migration and rollback checks must go beyond directory existence or bank-data preservation when the plan promises a working installation. Follow each changed pointer to its consumer. A hook that returns a harmless-looking empty response after its engine disappeared is still broken.

For stateful changes, trace failure before and after each distinct irreversible or externally visible boundary. Trace the failure points inside the Blocker bar's domain; a failure point outside it is an unlikely case. Where configuration is rewritten, include a failure after that rewrite. Record the planned restore/remove behavior for installer-owned entries and how unrelated user settings survive. If a relevant recovery decision is absent, report the missing decision as a blocker; if a decision exists but its premise cannot be checked, record the evidence gap.

## Re-review without anchoring

Round 1 of a scope covers all of it. A later round checks what the fix changed, and nothing else, in this order:

1. Run `bun <plan-review-base>/scripts/validate-plan.ts <plan> --changes --root <project>`. It compares the plan with the prior copy the writer kept with `--keep-prior` before its first edit. Exit 0 prints `prior: matches round <n>` and the diff of the spec and of the evidence index; read every hunk. Exit 1 prints `prior: missing` or `prior: mismatch`: check the whole scope again, as in round 1.
2. Recheck each fixed blocker, every changed or deleted text, every todo whose `--todo` output includes that text, and every caller and test of it. For deleted text, the todos are the ones that named it in the prior copy, `<stem>.prior.md`. Read these from the hunks and from `--todo`, not from the whole spec.
3. Unchanged text keeps its earlier result without being read again: do not reopen its citations, its external sources, or its flows. Copy its evidence into the new gate record, as the reuse rule below says; comparing digests is not a re-read.

Fix verification and approval verification answer different questions. First establish that each fixed blocker is resolved. Then decide the verdict on the rechecked text and the results unchanged text keeps.

Reuse an observation only if its source content and the supporting plan text, dependencies, and contracts still match. A repository revision plus the word `dirty` is insufficient: dirty file contents can change without either value changing. An unchanged spec digest proves plan-text equality; if it changed, compare against the prior copy `--changes` reads, or a Git version, whose digest matches the previous round. Without that comparison, recheck the obligation. Preserve the original evidence entries and source hashes in the new gate record; a reuse note supplements them, never replaces them. Re-read or probe when dependencies changed or the earlier review has no supporting evidence.

A new finding in rechecked text follows the Blocker bar. A new finding in unchanged text blocks only when it is severe, as the Blocker bar defines it; otherwise record it as a Note. A newly demonstrated failure remains reportable even when an earlier round passed that area. Preserve the old verdict and explicitly state why the new one supersedes it. Do not invent findings to justify a confidence challenge, and do not treat a user's confidence as evidence.

### Recurring parts

A part is the todo, the Design subsection, or the external contract a blocker sits on. On a REJECT, compare each blocker's part with the blockers of the round directly below. A part with a blocker in both rounds is recurring: two fixes did not settle it, so a third is likely to find its next case. Under the verdict line, render one line per recurring part, `**Recurring:** <part> (B<a> in round <n-1>, B<b>)`, and put the same line in the reply. The reply offers first to cut that part from scope, as a later plan of its own, and only then another fix round. The cut is the owner's choice; the writer records their words in Questions, Product, and the next round reviews the smaller plan as a re-review.

### Blocker labels and exact text

Label each blocker after its id:

- `fix-induced`: its location is text a `--changes` hunk adds.
- `unlikely`: a severe case outside a normal run.
- `new`: any other blocker, and every blocker of round 1.

A fix-induced blocker's fix names one of three ways: remove the proof, turn it into an owner check, or rule the case out with an `A<n>` assumption. Never ask for another patch on the patch. This rule wins over `Exact text:`.

A mechanical blocker, such as a wrong exit code, quoting, or a count, carries `Exact text:` after `Fix:`. It holds the whole corrected field line, from `- <field>:` on, in a code span; use a double-backtick span when the line holds a backtick. The writer copies it as given in place of the field it names. On a fix-induced blocker, that text enacts one of the three ways.

A `new` blocker on a lint command that also lints every file the config's globs match:

```markdown
1. **B1 — new — T4 — the lint command lints the whole repository.** Evidence: C7, `.markdownlint-cli2.jsonc` sets `globs`; P3 ran T4's Acceptance and it failed on a file T4 does not own. Fix: add `--no-globs`, so only the named file is linted. Exact text: `` - Acceptance: `bun --bun markdownlint-cli2 --no-globs docs/guide.md` exits 0 ``
```

A `fix-induced` blocker on a QA part the last fix added:

```markdown
2. **B2 — fix-induced — T1 — the `interrupted` QA part cannot run.** Evidence: a `--changes` hunk adds `interrupted — kill the run between the two writes` to T1's QA scenario; P5 shows nothing in the plan can stop the run there. Fix: remove the proof; a killed run is outside a normal run, an unlikely case. Exact text: `` - QA scenario: happy — `bun test src/greet.test.ts` prints `0 fail`; failure — an empty name prints `name required` ``
```

## Evidence limits and verdicts

- A timeout, unavailable repository, or unreadable contract does not prove a defect. Finish every available independent check first; only a genuine access failure, not a self-imposed limit, produces INCOMPLETE if required evidence remains unavailable and no demonstrated blocker exists.
- An inaccessible optional reference is a note. An inaccessible necessary contract is unverified unless another inspected source establishes it.
- A missing required decision, broken dependency, or demonstrated contradiction produces REJECT. If gaps also remain, include them with the rejection.
- Zero blockers with required unverified rows is INCOMPLETE. Only zero blockers plus complete required coverage can produce OKAY.
- Owner waivers and acceptance of risk remain separate from technical verification. If the owner actually changes the requirement, review the revised scope and record that change; do not relabel the original failure as a pass.
- Structural validation can check report shape and arithmetic. It cannot prove that the reviewer read the cited code or that a flow works. Never use a passing validator as the sole approval evidence.

## Blocker bar

Before you give an obligation a status, set its domain: the normal runs of the plan, plus the severe cases. A severe case loses data, leaks a secret, locks someone out, breaks production, or takes a step that cannot be undone.

Inside the domain, the statuses above hold. A demonstrated failure is contradicted. A missing proof is unverified, and the INCOMPLETE rule holds as written.

A demonstrated case outside the domain is an unlikely case: it does not happen in a normal run, it fails safely, and it can be redone. It leaves the obligation's status alone. Give it its own evidence entry, and one line under `#### Unlikely cases` in the round that names the obligation, the case, and that evidence. List every unlikely case; the list has no cap. An unlikely case never stands in for an in-domain proof: an obligation whose in-domain proof is missing stays unverified.

A case that an `A<n>` assumption in the plan's `### Assumptions` list rules out is outside the domain too. Do not block on it. You may ask once whether the assumption is realistic, as an unverified item.

| Case | Status | Verdict |
| --- | --- | --- |
| Safe outlier: a run killed halfway leaves a lock, the next run stops with a clear message, and a rerun works | verified, plus one line under `#### Unlikely cases` | OKAY |
| Severe case: the rerun after a killed run deletes the user's config, which cannot be undone | contradicted, with a blocker | REJECT |
| In-domain proof missing: no source trace or probe shows that a normal run works | unverified | INCOMPLETE |

## Not a blocker

These are recorded as Notes, if at all. None of them stops a capable developer:

- Two todos in different waves edit the same file without declaring it. Waves run in order, so the later todo sees the earlier one's result. Two todos in the same wave editing one file is a blocker, because they run independently.
- A commit subject whose wording differs from what the reviewer would write. Check the type, the scope, and that it says what the todo changes; the builder may shorten a subject.
- A todo that does not predict the exact compiler or linter diagnostic code a failure will print. A plan names the failing command and the expected outcome; the code is the builder's observation.
- A field past its soft cap. The validator lists it as a gap; it is a writing note, not an execution defect.
- A plan with no `## Behavior` section, or with no slices. Both parts are optional.
- A vague-word gap on a Behavior line. The validator lists it; the word alone is a writing note, not an execution defect.
- A consumer more than one step from the changed code, outside a strict area and the changed inventory, that the writer did not trace, unless the review shows the change breaks it.
- The exact wording of T0, the standard gates, or the two standard builder sentences, as long as each says what writer-contract.md requires.
- Anything the validator already accepts as structurally correct, raised again as a matter of form.

Before saving OKAY, reconcile the ledger, critical-flow records, Checks A–J, blocker count, and frontmatter. After saving, re-read the review and confirm that its verdict and identity still match the evidence. If writing is unavailable, return the review with the limitation and do not claim that the plan file was updated.

## Checkpoint format for a retryable INCOMPLETE

An INCOMPLETE round that leaves the door open to another round records, per unresolved obligation: which checks this round actually completed (with their evidence ids), which searches or sources remain unopened and why, and what new evidence or newly runnable check would resolve it. A round that repeats this list unchanged from the previous round, with no new evidence and no newly runnable check, is not progress and does not justify spending another round; say so and stop instead of retrying identically.
