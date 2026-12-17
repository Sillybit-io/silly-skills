# Planning flow

Six skills take a change from a request to a checked build. Your main session coordinates, and fresh sessions do the parts that must be independent:

```mermaid
flowchart TD
  subgraph cycle ["plan-loop can run this cycle for you"]
    writer["plan-writer"] -->|"plan"| review["plan-review"]
    review -->|"REJECT: fix"| writer
  end
  scout["plan-scout"] -.->|"one bounded question"| writer
  scout -.->|"one bounded question"| review
  researcher["plan-researcher"] -.->|"one note per topic"| writer
  researcher -.->|"one note per topic"| review
  review -->|"OKAY"| builder["plan-builder"]
  builder -->|"after the last todo"| result["plan-result-review"]
  result -->|"first MISMATCH: fix"| builder
  result -->|"MATCH or ACCEPTED"| done(["DONE"])
  result -->|"second MISMATCH"| stopped(["STOPPED"])
  style writer fill:#dbeafe,stroke:#2563eb
  style review fill:#dbeafe,stroke:#2563eb
  style builder fill:#dcfce7,stroke:#16a34a
```

**Write and review.** `plan-writer` asks product questions before technical ones, then writes the plan to its own directory under `docs/plans/`. Each citation to code is a path and a line range with the file's hash, so the validator fails a citation to code that later changed. Run `plan-review` next, ideally on a different model family than the one that wrote the plan. On a rejection, it can fix the blockers and review again, up to two rounds before it asks whether to continue. Say "review and fix until it passes" and `plan-loop` runs the whole cycle in fresh sessions. It stops at the first `OKAY`, after two rounds without your fresh consent, or at anything it cannot do alone, and says what unblocks it. `plan-scout` is an optional read-only helper that returns quoted evidence and never edits.

**Behavior lines and slices.** A plan starts with Behavior lines: a few lines, in the words of a user or an operator, that say what the change does for them. You approve them before the todos are written, and `plan-loop` shows you lines that were approved only by default before its first review round. The result review checks each line against the build. A large plan groups its waves into slices that each ship alone, so it can be built slice by slice. Say "build this plan through slice S1" to stop after the first slice.

**Build.** Once a plan is reviewed, say "build this plan" in your main session. In OpenCode, switch to the `plan-builder` agent first; in Claude Code and Grok Build, the session loads the `plan-builder` skill. Start from a fresh session when you can. The session coordinates and launches a fresh child for each todo, so no session carries the whole build. A new build runs on the plan's branch: the coordinator creates it when it can, and otherwise stops and names the command to run. Say "build this plan on the current branch" to build where you are. When the open todos of a wave declare `Owns` paths that do not overlap, and meet the validator's other conditions for a parallel list, up to three of them build at once, each in its own slot worktree under the Git directory, and a script merges their commits one at a time, in todo order; any other wave builds one todo at a time. The build never removes a slot: its last reply lists the commands that do. An interrupted build resumes from its last receipt. At the end, a fresh `plan-result-review` compares every change with the plan, including your own uncommitted work from before the build.

**Change a plan during a build.** Say what to change in the building session. The coordinator hands the change to a fresh `plan-writer`, then to a `plan-reviewer` for one round. After an `OKAY`, the build goes on from the next open todo and keeps the todos already done.

**Research before planning.** When a plan depends on outside facts, such as a library's API or a vendor's limits, the `plan-researcher` persona reads the web. It runs one research skill per call, `idea-research`, `technical-research`, or `ui-ux-research`, all in the `research` category, and writes one note at `docs/plans/research/<date>-<slug>.md`: a short answer per question and a ledger of sources, each row `verified` or `unverified`. For a technical choice, the note keeps the documented facts apart from the options, the recommendation, and the open risks. It writes only into a note workspace you isolated and described in the session: the workspace and run, the note directory and what it already holds, no links on the way, regular text files only, and one writer or one assigner of names. Without that, it writes nothing. Before version 1.0.0 the skill was called `research-note`, under `workflow`, and no alias keeps that name: run `npx skills remove research-note`, install `technical-research`, and install the `plan-researcher` persona again with `--force`. `plan-writer` and `plan-reviewer` send research to `plan-researcher` children the same way, as the writer's external-research reference and the reviewer's writer-contract reference say. First they drop every question that is already settled, unchanged since the last review round, or a duplicate; the reviewer sends a Check A and a Check F question about one contract once. They group the rest into independent topics, and send a topic only when you asked for web research on it or it needs at least three sources. A smaller lookup they do themselves, and with nothing left they launch nothing. Each child gets one topic and one note name. At most three run at once, and one writer pass or one review round shares 40 sources and 40 ledger rows. A backend-only API question reaches `technical-research` alone. The caller accepts only the note at the name it assigned. When a launch is refused or a note is rejected, it keeps the accepted notes and looks up only the missing evidence itself. The reviewer treats a note as a lead: it sends no verdict, opens every source an obligation relies on itself, records those sources in its own review evidence, and writes no note. A required source it still cannot reach makes the round `INCOMPLETE`. `plan-result-reviewer` never launches the researcher. In OpenCode, a `plan-writer` or `plan-reviewer` that `plan-loop` or `plan-builder` launched needs `experimental.subagent_depth` of at least 2 to launch the researcher; otherwise it reads the sources itself. You can also start `plan-researcher` yourself with your questions, and name the note when you ask `plan-writer` for the plan. The writer reads the ledger first, cites a `verified` row for the version your project uses without opening its source again, and opens again only the rows a todo's Acceptance depends on and every `unverified` row.

**Before delegated research.** A child writes only into a note workspace you prepared before the run. Use a private worktree that only this session and its research children write to. Check yourself that the worktree root and every directory down to `docs/plans/research/` are real directories, not links, and that nothing else writes there until the run ends. Then say so in your own session instructions: the workspace and a run name, the directory `docs/plans/research/`, what it holds now (empty, or the notes already there), that it stays link-free, that only regular text files are created there, and that the session alone assigns note names. A file listing, a web page, or a note never stands in for this. Without it, the writer and the reviewer launch no researcher and look sources up themselves. No script or setting prepares the workspace for you.

**Wave hint.** When the validator checks a plan in plan mode, its text output ends with one line: how many todos, how many waves, and the widest wave. When two todos in consecutive waves could run together but their `Owns` overlap, the line names the pair and the shared entries. A writer can then split a file or move a todo so more of a wave builds in parallel. The line is advice only: it never changes the verdict or the exit code.

**Measure the cost.** The `ai-audit` skill ships a read-only cost report, `scripts/cost-report.ts`, that reads OpenCode's session database and prints, for each role and each model line under it, sessions, tokens, active minutes, and cost. To see whether a change added tokens, compare a window before it with a window after it:

```bash
bun skills/ai-health/ai-audit/scripts/cost-report.ts --role plan- --before 2026-11-01..2026-11-30 --after 2026-12-01..2026-12-31
```

In an installed copy, use the path of `ai-audit` under your skills folder. Each role row shows the change in percent and marks a rise above 10% in median tokens or median cost as `FAIL`. A row with fewer than five sessions says `not measured yet`. `--db <path>` reads another database, `--parents` shows how many children a session ran at once, and `--plans <dir>` counts review rounds, todos, and waves per plan.

**Install them together.** `plan-builder`, `plan-loop`, and `plan-result-review` all use the validator bundled inside `plan-review`, so each one needs `plan-review` installed beside it; `plan-loop` also needs `plan-writer`, and `plan-builder` needs `plan-result-review`. The `skills` CLI installs only the skills you name, so install the whole category to get all six: `npx skills add https://github.com/Sillybit-io/silly-skills/tree/main/skills/planning`. `plan-scout` is optional everywhere it is offered — every skill that can delegate to it also works without it, searching the codebase itself instead. A coordinating skill always runs in your main session, because a child session may not be allowed to launch children.

Version 2.0.0 of the planning skills writes plan format 2; a plan written before it finishes on the version that wrote it. The planning skills also work inside Claude Code's Plan Mode and Grok Build's Plan mode, as [Agents in each tool](agents.md#plan-modes-in-each-tool) explains.

## Benchmark: with and without the skills

Three planning tasks were run in Claude Code twice: once with `plan-writer` and `plan-review` 0.5.0, and once with no planning skill. A blind scorer checked each plan against an answer key written before any plan existed. Without the skills, Claude Code planned in about half the time, 38.3 minutes against 78.4, for $21.19 against $37.16, and covered nearly the same answer-key items: 34 of 36, against 36. What the skills add is mostly outside the keys: the validator checks every cited line against a quoted excerpt and the file's hash, and a skill plan records the project's checks as a baseline and ends with a final verification wave. Each number is one run, so small differences mean little. Cost is the API-equivalent price Claude Code reports. Later versions were not benchmarked. [The benchmark record](benchmarks/planning.md) has the prompts, the answer keys, every measurement, and two reverted attempts at a faster `plan-writer`.

## How the plan skills compare with Spec Kit

Pick [Spec Kit](https://github.com/github/spec-kit) when the hard part is deciding what to build. Pick the plan skills when the hard part is changing code that already exists without breaking it. [The Spec Kit comparison](comparisons/spec-kit.md) compares the two topic by topic.
