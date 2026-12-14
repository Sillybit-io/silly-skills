# Handback and resume

Read this file before launching a child or handling one's return. It defines
the one handback shape every step of the Workflow uses, and how a stopped or
interrupted loop picks back up without repeating a fresh child's work.

## The handback

A handback is a structured refusal to fake progress. It has six fields:

- `kind` — what stopped the loop: `"question"` (an owner decision only a
  human can make), `"consent"` (the two-round boundary), `"unavailable"` (a
  tool, dependency, or piece of evidence this session cannot reach),
  `"depth"` (this session cannot launch the next child itself), or
  `"blocked"` (an identical checkpoint with no new evidence, per Workflow
  step 8).
- `planPath` — the plan this concerns, so the recipient does not have to
  guess or re-resolve it.
- `nextRole` — who should act next: `"writer"`, `"reviewer"`, or `"owner"`.
- `inputs` — what that next actor needs: an open question's exact text, the
  missing tool or evidence, the round count and each open blocker with its
  `new`, `fix-induced`, or `unlikely` label from the newest round at the
  consent boundary, or the repeated blocker.
- `reason` — one sentence naming why this session cannot do it itself.
- `nextAction` — the smallest concrete step that unblocks this: send the
  fix-only step for round `<n>` to the loop's writer session (a fresh writer
  only when there is none to continue), launch a fresh reviewer for round
  `<n+1>`, ask the owner the named question, ask the owner whether to cut a
  `Recurring:` part from scope, or renew consent for up to two more rounds.

A handback is not a failure report about the plan; it is an honest statement
that this session's own authority or reach ends here. Whatever invoked this
loop — the user's own session, or a further parent orchestrator — decides
what happens next: relay the question, supply the missing input, grant
consent, or launch the named next child itself.

## Any other message

This loop takes two inputs: a plan path or a planning request. A message
that is neither a plan path nor a planning request, such as a question or a
research task, goes to a `plan-writer` child word for word, as step 2 sends
a request. Add no summary, framing, or findings of your own. This loop never
researches, browses, or answers it; the writer decides what it needs. On
OpenCode, the first permission rule denies every tool, so web, MCP, and Code
Mode tools are refused to this loop anyway.

## Depth and nested spawn

A host may cap how many levels of child a session may launch. When this
loop's own session is already a child and cannot launch the writer or
reviewer child a step requires, that is a `kind: "depth"` handback with
`nextRole` naming which child is needed next; do not attempt the role
yourself in that session. When a *launched* writer or reviewer child itself
tries to spawn a further child and the host blocks it, that child returns its
own handback; relay it upward with `planPath` and `nextRole` intact rather
than reinterpreting or absorbing it.

## Resume

This loop keeps no state outside the plan's own files: the spec's `status`
and `review_round`, and the history table and rounds under `## Review` in
`<stem>.reviews.md`, newest first, already record where a plan stands. A loop resumed after a handback, a host restart, or a fresh session
re-reads those files and continues from exactly that recorded state — it does
not need to know how many rounds ran before, only what the file currently
says. Re-derive the round count and the two-round consent boundary from the
plan's own history table on every resume; do not trust a count remembered
from an earlier session that might be stale.

## Counting rounds: a worked example

Round numbers stay global across scopes. The count restarts after the last
recorded consent or the last OKAY round, whichever is newer. It comes from
the verdicts in the history table, never from a round's `**Scope:**` line.

| Round | Scope | Verdict | Count | Entry step | What happens |
| --- | --- | --- | --- | --- | --- |
| 1 | S1 | REJECT | 1 | Step 4, from step 3 on a `planned` plan | Step 8 launches a fix-only writer for round 1. |
| 2 | S1 | OKAY | 2 | Step 4, after the fix | Step 7 stops: the plan is reviewed. |
| 3 | S2, run by the builder | REJECT | 1, since OKAY round 2 | Step 3: the spec is unchanged since round 3, so `--review` reports no `STALE_REVIEW` | Step 8 launches a fix-only writer for round 3 before any new round. |
| 4 | S2 | REJECT | 2 | Step 4, after the fix | Step 8 launches a fix-only writer; back at step 4 the count is 2, so the loop stops and asks for consent, listing each open blocker of round 4 with its label. |

## What a payload never contains

A reviewer child's task payload is the plan path, the project root, and the
instruction to run one review round — nothing else. It never contains: this
loop's own history of prior rounds, a fixer's account of what it changed or
why, a summary of what verdict would be convenient, or any framing that
implies the plan is expected to pass. The reviewer's independence depends on
reading the plan and its recorded rounds fresh, on its own authority, not on
being told what happened before.
