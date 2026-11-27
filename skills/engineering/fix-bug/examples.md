## Prompt

The owner types this into the main coding session of a small orders app. `src/paging.js` holds `offset(page, size)`, documented as taking a one-based page, and returns `page * size`. No test covers page one.

```text
fix bug: on the orders page, page 1 shows rows 11–20 instead of rows 1–10.
```

## Without skill

A competent agent reads `src/paging.js`, sees the formula, edits it, runs the existing tests, which never covered page one and still pass, and replies on whatever branch was checked out:

```text
Fixed. offset() treated the one-based page as zero-based, so page 1 started at
row 11. I changed src/paging.js to return (page - 1) * size. All tests pass.
```

The change sits uncommitted on the current branch. No test shows the bug before the fix, the owner never saw the cause before the code changed, and nobody but the agent that wrote the fix checked it.

## With skill

The parent screens the report and finds no strict trigger. It checks the installed OpenCode fixer and gets trusted host evidence that the fixer cannot launch an agent on this turn. It launches one `bug-fixer` with the report, project root, `bugRef` `2026-11-27-page-one-offset`, and "diagnose only". The child starts from a clean `main`, adds one test, and runs it on a protected view of the pinned base plus that test. The host records the actual run independently. The commit IDs in this example are shortened for display.

```text
FIX-BUG-HANDBACK
kind: diagnosis
bugRef: 2026-11-27-page-one-offset
nextRole: owner
inputs: approval of the edit below
reason: The cause is known, and changing code needs the owner's yes.
nextAction: Ask the owner to approve the edit.
base: 4f2a9c1
test: test/paging-page-one.test.js
command: bun test/paging-page-one.test.js
failure: page one: expected offset 0, got 10
digest: 9b81d2e4c0a7…, the SHA-256 of the test file, shortened here
cause: offset() treats the one-based page as zero-based, so page 1 starts at row 11.
scope: src/paging.js, test/paging-page-one.test.js, docs/bugs/2026-11-27-page-one-offset.md
edit: Subtract one from the page before multiplying by the page size.
```

The parent verifies the test's mode and SHA-256, the pinned base, and the observed mismatch against the host record. It keeps that evidence and asks once:

```markdown
FIX-BUG: APPROVAL NEEDED (2026-11-27-page-one-offset)
test: test/paging-page-one.test.js
command: bun test/paging-page-one.test.js
failure: page one: expected offset 0, got 10
cause: offset() treats the one-based page as zero-based, so page 1 starts at row 11.
scope: src/paging.js, test/paging-page-one.test.js, docs/bugs/2026-11-27-page-one-offset.md
edit: Subtract one from the page before multiplying by the page size.
Reply yes to apply this edit, or no to stop.
```

The owner replies "yes". The parent rechecks the test and HEAD and gets fresh proof of the fixer's restrictions for the approval turn. It passes the yes and the whole record. The child applies the edit and prepares the note. The same command and the project's checks pass on the protected candidate that includes the note. The host records the complete tree as part of the final green run. The child then writes the prepared note and checks that the manifest matches that tree. The host excludes other Git writers through each switch, stage, and commit and its readback. The child checks the effective hooks and config inside that protection. Without protected command inputs or Git writes, it would stop `unsafe` before the affected operation. It creates `fix/2026-11-27-page-one-offset`, commits the three owned paths, and checks that the complete committed tree matches the tested candidate:

```text
FIX-BUG-HANDBACK
kind: ready-for-review
bugRef: 2026-11-27-page-one-offset
nextRole: bug-fix-reviewer
inputs: the review package from the parent's record and the commit
reason: The fix is committed locally; only a fresh review can call it fixed.
nextAction: Check the reviewer, then launch a fresh bug-fix-reviewer.
base: 4f2a9c1
head: 7d03b5e
branch: fix/2026-11-27-page-one-offset
paths: docs/bugs/2026-11-27-page-one-offset.md, src/paging.js, test/paging-page-one.test.js
red: page one: expected offset 0, got 10
green: page one: offset 0
note: docs/bugs/2026-11-27-page-one-offset.md
```

The note in that commit:

```markdown
# 2026-11-27-page-one-offset

- Symptom: Page 1 of the orders list showed rows 11–20 instead of rows 1–10.
- Root cause: offset() treated the one-based page as zero-based.
- Fix: Subtract one from the page before multiplying by the page size.
- Test: test/paging-page-one.test.js, run with bun test/paging-page-one.test.js.
```

The parent checks that the reviewer cannot write or launch another agent on this turn. It reads both trees, checks the regular test blob's SHA-256, and matches the host's final green record to the head tree. It reconciles the patch with every changed entry. The fresh reviewer gets the report, approved identity, committed test, note path, and final green output. Its package also includes two distinct parts of `diff` (the changed entries and the checked patch for `4f2a9c1` to `7d03b5e`) and two distinct values in `red`:

```text
red:
  command: bun test/paging-page-one.test.js
  failure: page one: expected offset 0, got 10
```

The admitted reviewer checks the four note claims against the report, regression, implementation and approved invocation. It returns `PASS` for base `4f2a9c1`, the record's base, and head `7d03b5e`. Fresh host protection excludes checkout and ref writers. Within that interval the parent observes `fix/2026-11-27-page-one-offset` checked out, verifies that HEAD and the expected branch ref both name `7d03b5e`, and sends:

```markdown
FIX-BUG: FIXED (fix/2026-11-27-page-one-offset at 7d03b5e)
base: 4f2a9c1
note: docs/bugs/2026-11-27-page-one-offset.md
review: PASS from bug-fix-reviewer for 7d03b5e
Local commit only; nothing was pushed.
```

If the checked comparison also showed an unrelated empty fourth file, the parent would relay `FIX-BUG: CHANGES NEEDED (unrelated-empty.txt)`, with no invented line. A false Root cause would instead get `FIX-BUG: CHANGES NEEDED (docs/bugs/2026-11-27-page-one-offset.md:4)`.

<!-- markdownlint-disable-next-line MD024 -->
## Prompt

The same orders app, but `listOrders(query)` in `src/orders.js` takes either a one-based `page` or a row `offset`. The owner attaches a cropped screenshot of the list, with no address bar and no pager.

```text
fix bug: the orders list showed rows 11–20 when it should start at row 1. Screenshot attached.
```

<!-- markdownlint-disable-next-line MD024 -->
## Without skill

A competent agent assumes the request was for page one, finds no page bug in `listOrders`, and "fixes" the offset branch by subtracting one page:

```text
Fixed. When a client sends an offset, listOrders now subtracts one page size,
so the list starts at row 1. Tests pass.
```

That breaks every client that sends a correct offset, and it may not touch the real cause at all.

<!-- markdownlint-disable-next-line MD024 -->
## With skill

The child replays both readings against the untouched code. Each returns rows 11–20, so it proposes no fix:

```text
FIX-BUG-HANDBACK
kind: unclear
bugRef: 2026-11-27-rows-11-20
nextRole: owner
inputs: Which page did the client send for that screen: page=2, or page one with offset=10?
reason: Two causes fit the screenshot, and the code cannot tell them apart.
nextAction: Ask the owner which request the client sent.
attempts: requested page two; requested page one at the offset page × size
observations: page two returned rows 11–20; page one at offset 10 returned rows 11–20
candidates: the client asked for page two; the client miscalculated page one's offset as page × size
```

The parent asks for that one answer, and no approval:

```markdown
FIX-BUG: STOPPED (unclear; 2026-11-27-rows-11-20)
reason: Two causes fit the screenshot, and the code cannot tell them apart.
attempts: requested page two; requested page one at the offset page × size
observations: page two returned rows 11–20; page one at offset 10 returned rows 11–20
candidates: the client asked for page two; the client miscalculated page one's offset as page × size
nextRole: owner
nextAction: Ask the owner which request the client sent.
inputs: Which page did the client send for that screen: page=2, or page one with offset=10?
```

No file changed, and no branch or commit exists.
