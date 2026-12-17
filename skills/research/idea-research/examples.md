## Prompt

> A planning agent launched the researcher for one topic. Note workspace: `alpha`, run `cedar`. `docs/plans/research/` is empty, every directory on the way is a real directory with no link, only regular text files are created there, and the coordinator alone assigns note names. Topic 2. Assigned note name: `2026-12-17-cedar-topic-2.md`. Budget: 13 sources, 13 rows. Questions: Is matching bank exports to invoices a real, recurring problem for freelancers who use Tallybook, and how do they handle it today? Would they pay for a Tallybook add-on that matches payments automatically?

This scenario is illustrative, not a recorded run. Tallybook is a made-up invoicing app. Every page is a labelled fixture under `example.com`, `example.org`, or `example.net`, so no real link or live finding is implied. Both branches get the same pages: a forum thread, a survey report, a bank's feature page, and a second thread that does not load.

## Without skill

A competent agent searches, reads the survey and the first thread, and writes a short note at the assigned name. It reports the pain well. It reads that pain, and a search snippet it never opened, as demand, and it explains away the survey's low share of paying users. It gives no read times, no status for each source, and no test that would settle the question.

```markdown
# Bank matching add-on

Freelancers clearly struggle with matching payments to invoices: 61% of 412 freelancers in a 2026 survey call it their most disliked admin task, and forum users describe losing a Sunday each month to it. Users say they would happily pay a few euros a month for automation. Only 9% pay for bookkeeping add-ons today, which suggests the market is underserved.

Recommendation: build the add-on as a paid tier.

Sources: survey.example.org, forum.example.com, bank.example.net.
```

## With skill

The task carries the workspace assurance and an assigned name, so the child writes only `docs/plans/research/2026-12-17-cedar-topic-2.md`. Both questions ask about need and demand, so they stay. It writes each hypothesis first, then searches for evidence for and against it in one turn. It reads the pages through the project's approved browser and closes each tab after its snapshot. It stops at 6 rows, under the 13-row allowance. The note is written once, and the reply is one line.

````markdown
# Research: bank matching add-on demand

Date: 2026-12-17. Asked by: the calling agent.

## Questions

1. Is matching bank exports to invoices a real, recurring problem for Tallybook's freelancers, and how do they handle it today?
2. Would they pay for a Tallybook add-on that matches payments automatically?

## Answers

1. Problem and workaround
   - Hypothesis: Freelancers who invoice in Tallybook lose hours each month matching bank exports to invoices, and they do it by hand in a spreadsheet.
   - For: A vendor-run survey of 412 freelancers in three countries names payment matching their most disliked admin task, and one forum post describes a monthly spreadsheet session; the post is one anecdote. Rows: 1, 2.
   - Against: Some banks already match incoming payments to open invoices at no extra cost, so their customers may not have the problem. Rows: 5.
   - Unknown: How many Tallybook users match by hand, and how long it takes them; the hours come from one post, and the survey's sponsor sells accounting software. A count of Tallybook users who export bank files would change this.
   - Next test: Ask the next ten users who export a bank file how they match payments and how long it takes. Advice, not a documented fact.
2. Demand for a paid add-on
   - Hypothesis: Freelancers who find matching painful would pay a monthly fee for an add-on that does it.
   - For: One forum snippet says a user would pay a few euros a month; it is one anecdote, and its page did not load. Rows: 6. Rests on unverified row 6.
   - Against: Only 9% pay for any bookkeeping add-on today, 58% would pay nothing for automatic matching, and some banks give it free. Rows: 3, 4, 5.
   - Pain versus payment: The pain is reported, but the same survey shows weak willingness to pay; a painful workaround does not show demand for a paid add-on. Rows: 1, 2, 3, 4.
   - Unknown: Whether Tallybook's users differ from the survey's panel, and whether a free basic match with a paid bulk mode would change the answer. Uptake of a priced option above the survey's 9% would change the conclusion.
   - Next test: Show a priced "Match payments" option to current users who export a bank file, and count how many choose it before anything is built. Advice, not a documented fact.

## Ledger

| # | Claim | Link | Read time | Handle | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | One freelancer matches by hand each month (forum post by one user) — "I lose most of a Sunday every month matching my bank CSV to invoices in a spreadsheet." | <https://forum.example.com/freelance/t/bank-csv-matching> | 2026-12-17 09:20 UTC | published 2026-10-04 | verified |
| 2 | Payment matching is the most disliked admin task (412 freelancers, Germany, the Netherlands and Spain, online panel, run by an accounting-software vendor) — "61% name matching payments to invoices as their most disliked admin task." | <https://survey.example.org/2026-freelance-admin> | 2026-12-17 09:21 UTC | published 2026-09-15 | verified |
| 3 | Few pay for bookkeeping add-ons (same survey) — "9% pay for any bookkeeping add-on today." | <https://survey.example.org/2026-freelance-admin> | 2026-12-17 09:21 UTC | published 2026-09-15 | verified |
| 4 | Most would pay nothing for automatic matching (same survey) — "Asked what they would pay for automatic payment matching, 58% chose 'nothing'." | <https://survey.example.org/2026-freelance-admin> | 2026-12-17 09:21 UTC | published 2026-09-15 | verified |
| 5 | A bank matches payments for free (bank feature page) — "Business accounts match incoming payments to open invoices at no extra cost." | <https://bank.example.net/business/invoices> | 2026-12-17 09:23 UTC | rolling 2026-12-17 | verified |
| 6 | One user would pay a small fee (search snippet; page did not load) — "would happily pay a few euros a month for this" | <https://forum.example.com/freelance/t/would-pay-for-matching> | 2026-12-17 09:24 UTC | rolling 2026-12-17 | unverified |

## Open

- The thread behind row 6 did not load, so its quote comes from a search snippet — unreachable.
- Tallybook's own count of users who export bank files — no public source found.
````

```text
RESEARCH-NOTE: WRITTEN docs/plans/research/2026-12-17-cedar-topic-2.md (6 rows; 5 verified, 1 unverified)
```

<!-- markdownlint-disable-next-line MD024 -->
## Prompt

> A planning agent launched the researcher with the same two questions and the same workspace assurance for workspace `alpha`, run `cedar`. The assignment it passes is for run `birch`, topic 2, note name `2026-12-16-birch-topic-2.md`, left from an earlier run. A file listing shows that `docs/plans/research/` holds no file of that name.

The pages are the same as in the first scenario.

<!-- markdownlint-disable-next-line MD024 -->
## Without skill

A competent agent sees that the name is free in the listing, reads the pages, and writes the note there.

```text
Wrote docs/plans/research/2026-12-16-birch-topic-2.md with two answers and six sources.
```

<!-- markdownlint-disable-next-line MD024 -->
## With skill

The assignment names run `birch`, and the assurance covers run `cedar` only. A stale assignment is not this topic's name, so the child opens no page and writes nothing. It names no note.

```text
RESEARCH-NOTE: NOT WRITTEN (assignment is for run birch, not run cedar; nothing was read or written)
```
