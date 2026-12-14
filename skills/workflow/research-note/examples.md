## Prompt

> Write a research note before I plan the retry change: does `acme-queue` retry a failed job by itself, and how do I set the delay between tries, at the version this project uses?

This scenario is illustrative, not a recorded run. `acme-queue` is a made-up library, and its pages are written under `docs.example.com` so no real link is implied. Both branches get the same project, whose `bun.lock` pins `acme-queue` 4.2.0, and the same pages.

## Without skill

A competent agent searches, reads the first good page, and answers in the chat. The answer is right for 4.2.0, but it does not say which version the page described, when it was read, or which parts it checked. A planner who reads it later has to open every page again.

```markdown
Yes. acme-queue retries failed jobs. Set `retries` on the job (default 0) and `backoff: { delay: 1000 }` for the wait in milliseconds. Exponential backoff is available with `type: "exponential"`.

Sources: the acme-queue docs (job options page) and a blog post on retries.
```

## With skill

The note goes to `docs/plans/research/2026-12-14-acme-queue-retries.md`, and the reply is one line.

````markdown
# Research: acme-queue retries

Date: 2026-12-14. Asked by: the owner. Project versions: acme-queue 4.2.0, from bun.lock:12.

## Questions

1. Does acme-queue retry a failed job by itself?
2. How is the delay between tries set?

## Answers

1. Only when the job sets `retries` above 0; the default is 0, so a failed job is not retried. Rows: 1.
2. `backoff.delay` sets the wait in milliseconds, and `backoff.type: "exponential"` doubles it on each try. Rows: 2, 3. Rests on unverified row 3.

## Ledger

| # | Claim | Link | Read time | Handle | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Retries default to none — "`retries` (number, default `0`): how many times a failed job runs again." | <https://docs.example.com/acme-queue/4.2/job-options> | 2026-12-14 09:12 UTC | 4.2.0 | verified |
| 2 | The delay is in milliseconds — "`backoff.delay`: milliseconds to wait before the next try." | <https://docs.example.com/acme-queue/4.2/job-options> | 2026-12-14 09:12 UTC | 4.2.0 | verified |
| 3 | Exponential backoff doubles the delay — "With `type: 'exponential'` the delay doubles after each try." | <https://docs.example.com/acme-queue/5.0/backoff> | 2026-12-14 09:14 UTC | 5.0.0 | unverified |

## Open

- The 4.2 backoff page returned 404, so row 3 quotes the 5.0 page — unreachable.
````

```text
RESEARCH-NOTE: WRITTEN docs/plans/research/2026-12-14-acme-queue-retries.md (3 rows; 2 verified, 1 unverified)
```
