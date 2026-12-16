# External research

Read this file after the codebase investigation and, when the request came from a ticket, after the vagueness test. Skip it only when the run already stopped as `trivial` or as a blocked ticket.

## What to research

Search the public web for this feature, not for generic best practice: the official docs for what the change relies on, and how others solved the same problem when the approach is not obvious.

Research ends when every external contract a todo relies on is verified, not when a count runs out. A contract is an API signature, a configuration field, a CLI flag, a file format, a lifecycle or ordering guarantee, or a version constraint. For each one:

1. Find the version the project uses, from its lockfile, manifest, installed binary, or pinned image.
2. Open documentation for that version, or a rolling page whose date you record.
3. Record the source as an `external` citation in the Evidence index, with the quoted text the plan relies on.

General guidance, analogies, and examples for a different version do not verify a contract. When the documentation cannot be reached, record the access failure and any substitute evidence, such as the installed package's source. Keep the contract on the frontier until something establishes it.

## Sending research to plan-researcher

Use this section when the `plan-researcher` agent is available and your rules allow you to launch it. Otherwise read the web yourself, as the rest of this file says.

1. Send the research questions, one line each, to one `plan-researcher` launch when the request asks for research on the web, or when the research step would open three or more sources.
2. One more launch follows the owner's answers only when they add a new point, as "After the owner's answers" says.
3. A smaller lookup stays with the writer: open those sources yourself.
4. Use only the note whose path the child's reply names, by the rules of "A research note" below.
5. When the launch is refused or the child replies `NOT WRITTEN`, read the web as the rest of this file says.
6. Never cite a note this run did not write, such as an older note in `docs/plans/research/`, unless the request or the owner names it.

## A research note

Use this section when the request or the owner names a research note, a file under `docs/plans/research/`. Without a note, the rest of this file applies as written.

1. Read the note's ledger before you search. Find the version the project uses for each library or tool its rows cover, as step 1 above says.
2. A row matches when its status is `verified` and its handle names the version the project uses. Cite a matching row as an `external` citation with the ledger's link, read time, and quote. A matching row that no todo's Acceptance depends on needs no second fetch.
3. Treat a row whose handle names no version, such as `rolling <date>`, or a version other than the one the project uses, as `unverified`.
4. Open a source again only for a claim that a todo's Acceptance depends on, and for every `unverified` row. Cite what you read then, not the ledger.
5. Never rerun a search the note lists: its questions and links are searches already run. Search only for a contract the note does not cover.
6. Name the note under `## Research`, by its path, beside the sources.

A ledger row never stands in for a code citation: every IS cell still cites `path:line`.

## Write `## Research`

- Sources. Each is an `http` or `https` URL you opened, with its version.
- What this plan will follow, in one line.

A comparison of approaches, when there was one, goes in `## Questions` as the reason for a decision. When the public web has nothing useful, write the line `No useful public source found.` That line satisfies the format. It does not waive a contract a todo needs.

A research finding does not replace a code citation. Every IS cell still cites `path:line`. Put a research finding in the GAP cell or in this section.

## After the owner's answers

Research again when an answer introduces a product choice, a technology, a constraint, or a non-goal that `## Research` does not already cover. Confirming a recorded default is not a new point. Append the result under `### After answers` and update the IS/GAP ledger, the risks, and the Evidence index.

Research repeats whenever new evidence demands it. The one stop: the new point creates an irreversible, destructive, costly, or cross-cutting fork that nobody has answered. Write that one question, with its reason and its default, into `## Questions`, and stop at the draft gate.

## Fix-only

When `plan-review` names a missing section or an unverified contract, research that contract as above. Research the codebase only along the blocker's affected paths.
