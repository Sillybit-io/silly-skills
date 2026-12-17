## Prompt

> Research before I plan the retry change: does `acme-queue` retry a failed job by itself, how do I set the delay between tries, and should the change use the library's retries or our own retry loop in the job handler, at the version this project uses? Note workspace: `alpha`, run `cedar`. `docs/plans/research/` is empty, every directory on the way is a real directory with no link, only regular text files are created there, and you are its only writer until I have read the note.

This scenario is illustrative, not a recorded run. `acme-queue` is a made-up library, and its pages are written under `docs.example.com` so no real link is implied. Both branches get the same project, whose `bun.lock` pins `acme-queue` 4.2.0, and the same pages. The 4.2 backoff page returns 404; the 5.0 backoff page loads.

## Without skill

A competent agent searches, reads the first good pages, and answers in the chat. The facts are right for 4.2.0, but the answer does not say which version each page described, when it was read, or which parts it checked. It also states exponential backoff as a 4.2.0 feature, although only the 5.0 page says so, and its advice reads like documented fact.

```markdown
Yes. acme-queue retries failed jobs. Set `retries` on the job (default 0) and `backoff: { delay: 1000 }` for the wait in milliseconds. Exponential backoff is available with `type: "exponential"`.

Use the built-in retries rather than a loop of your own; that is the recommended approach.

Sources: the acme-queue docs (job options page) and a blog post on retries.
```

## With skill

The owner's message carries the workspace assurance, so this session is the sole writer. The inventory is empty, so the first free name is `docs/plans/research/2026-12-14-acme-queue-retries.md`. The pages are read through the project's approved browser, one tab per page, and each tab is closed after its snapshot. The third question is a decision, so its answer keeps the facts apart from the advice. The note is written once, and the reply is one line.

````markdown
# Research: acme-queue retries

Date: 2026-12-14. Asked by: the owner. Project versions: acme-queue 4.2.0, from bun.lock:12.

## Questions

1. Does acme-queue retry a failed job by itself?
2. How is the delay between tries set?
3. Should the retry change use the library's retries or an own retry loop in the job handler?

## Answers

1. Only when the job sets `retries` above 0; the default is 0, so a failed job is not retried. Rows: 1.
2. `backoff.delay` sets the wait in milliseconds, and `backoff.type: "exponential"` doubles it on each try. Rows: 2, 3. Rests on unverified row 3.
3. Retry decision
   - Facts at 4.2.0: retries are off by default, the delay between tries is a fixed `backoff.delay`, each try is a new attempt so other jobs run in between, and after the last try the job moves to the `failed` set. Rows: 1, 2, 4, 5.
   - Options: keep the current setup, where a failed job stays failed — no change, but no recovery. Rows: 1. The library's `retries` with a fixed delay — other jobs keep running between tries, and the `failed` set still shows the final error. Rows: 2, 4, 5. An own loop in the handler — any delay curve, but the worker waits inside the job, and the queue sees one attempt. Rows: 4, 5.
   - Recommendation: use the library's `retries` with a fixed `backoff.delay`; the deciding trade-off is that other jobs keep running between tries, which an own loop gives up. Rows: 2, 4. Advice, not a documented fact.
   - Risks: exponential backoff is documented only for 5.0 (row 3, unverified for 4.2.0); confirm it for 4.2 or plan the upgrade before the change relies on it.

## Ledger

| # | Claim | Link | Read time | Handle | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Retries default to none — "`retries` (number, default `0`): how many times a failed job runs again." | <https://docs.example.com/acme-queue/4.2/job-options> | 2026-12-14 09:12 UTC | 4.2.0 | verified |
| 2 | The delay is in milliseconds — "`backoff.delay`: milliseconds to wait before the next try." | <https://docs.example.com/acme-queue/4.2/job-options> | 2026-12-14 09:12 UTC | 4.2.0 | verified |
| 3 | Exponential backoff doubles the delay — "With `type: 'exponential'` the delay doubles after each try." | <https://docs.example.com/acme-queue/5.0/backoff> | 2026-12-14 09:14 UTC | 5.0.0 | unverified |
| 4 | Each try is a new attempt — "A retried job is queued again as a new attempt, so other jobs run before it." | <https://docs.example.com/acme-queue/4.2/retries> | 2026-12-14 09:15 UTC | 4.2.0 | verified |
| 5 | The last failure is kept — "After its last try, a job moves to the `failed` set with its error." | <https://docs.example.com/acme-queue/4.2/retries> | 2026-12-14 09:15 UTC | 4.2.0 | verified |

## Open

- The 4.2 backoff page returned 404, so row 3 quotes the 5.0 page — unreachable.
````

```text
RESEARCH-NOTE: WRITTEN docs/plans/research/2026-12-14-acme-queue-retries.md (5 rows; 4 verified, 1 unverified)
```

<!-- markdownlint-disable-next-line MD024 -->
## Prompt

> A planning agent launched the researcher with the same three questions and the note name `2026-12-17-cedar-topic-1.md`. The task gives no workspace or run identifiers and no workspace assurance. A file listing shows that `docs/plans/research/` holds no file of that name.

The project and the pages are the same as in the first scenario.

<!-- markdownlint-disable-next-line MD024 -->
## Without skill

A competent agent sees that the name is free in the listing, reads the pages, and writes the note there.

```text
Wrote docs/plans/research/2026-12-17-cedar-topic-1.md with three answers and five sources.
```

<!-- markdownlint-disable-next-line MD024 -->
## With skill

A free name in a listing is not the workspace assurance, so the child opens no page and writes nothing. It names no note.

```text
RESEARCH-NOTE: NOT WRITTEN (no trusted note workspace assurance; nothing was read or written)
```
