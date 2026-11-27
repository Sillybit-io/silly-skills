## Prompt

The owner of a small orders app reported that page 1 of the orders list shows rows 11–20. A `bug-fixer` child wrote a regression test for pages one and two, the owner approved the diagnosis, and the child committed the fix on `fix/2026-11-27-page-offset`. The `fix-bug` parent checked that the reviewer can neither write nor launch an agent, and sends a fresh `bug-fix-reviewer` this package:

```text
report: On the orders page, page 1 shows rows 11–20 instead of rows 1–10.
base: 4f2a9c1
head: 7d03b5e
test: test/paging-offset.test.js
digest: eedfa1f2a0ca…, shortened here
committed: SHA-256 eedfa1f2a0ca…, shortened here; the bytes are the test file in the diff below
red: page one: expected offset 0, got 10
green: page offsets: ok
note: docs/bugs/2026-11-27-page-offset.md
diff:
diff --git a/docs/bugs/2026-11-27-page-offset.md b/docs/bugs/2026-11-27-page-offset.md
new file mode 100644
index 0000000..46a2828
--- /dev/null
+++ b/docs/bugs/2026-11-27-page-offset.md
@@ -0,0 +1,6 @@
+# 2026-11-27-page-offset
+
+- Symptom: Page 1 of the orders list showed rows 11–20 instead of rows 1–10.
+- Root cause: offset() treated the one-based page as zero-based.
+- Fix: Subtract one from the page before multiplying by the page size.
+- Test: test/paging-offset.test.js, run with bun test/paging-offset.test.js.
diff --git a/src/paging.js b/src/paging.js
index 3e51008..b3aa24d 100644
--- a/src/paging.js
+++ b/src/paging.js
@@ -1,4 +1,4 @@
 /** The first row index of a page. `page` is one-based: page 1 is the first page. */
 export function offset(page, size) {
-  return page * size;
+  return (page - 1) * size;
 }
diff --git a/test/paging-offset.test.js b/test/paging-offset.test.js
new file mode 100644
index 0000000..89ac74d
--- /dev/null
+++ b/test/paging-offset.test.js
@@ -0,0 +1,13 @@
+import { offset } from "../src/paging.js";
+
+function check(name, page, expected) {
+  const actual = offset(page, 10);
+  if (actual !== expected) {
+    console.log(`${name}: expected offset ${expected}, got ${actual}`);
+    process.exit(1);
+  }
+}
+
+check("page one", 1, 0);
+check("page two", 2, 10);
+console.log("page offsets: ok");
```

## Without skill

A competent reviewer reads the diff, the two observations, and the note, and replies:

```text
Approve. offset() now returns (page - 1) * size, which matches the one-based
contract in its doc comment. The new test checks pages one and two; it failed
before the fix and passes after it. The note explains the bug.
```

The verdict is right. It does not say whether the committed test is the one the owner approved, and it names no commit, so the parent cannot tell this approval from one for a later commit.

## With skill

The reviewer takes the package; every field is there. Check the identity: `digest` and the SHA-256 in `committed` are both `eedfa1f2a0ca…`, so the committed test is the approved one. Judge the regression: the test checks page one, which the report describes, and page two. `red` shows page one at offset 10, which is rows 11–20, and `green` shows the same test passing. Judge the diff: 21 changed lines in three files, well within the 300-line read limit, and each one belongs to the fix, the test, or the note. Judge the note: Symptom, Root cause, Fix, and Test match the report, the diff, and the test. Nothing is missing.

```text
BUG-FIX-REVIEW
verdict: PASS
base: 4f2a9c1
head: 7d03b5e
findings: none
missing: none
reason: The committed test is the approved one, it fails on base and passes at head for the reported reason, and the diff holds only the fix, the test, and the note.
```

The verdict names `4f2a9c1`, the base in the parent's record, and the head `7d03b5e`. The parent runs `git rev-parse HEAD`, gets `7d03b5e`, and reports `FIX-BUG: FIXED (fix/2026-11-27-page-offset at 7d03b5e)`.

<!-- markdownlint-disable-next-line MD024 -->
## Prompt

The same orders app and report. This time the child deleted the page-two line from the test after the owner approved the diagnosis, then committed. The page-one line still fails on the old code and passes after the fix, so the red and green lines did not change. The parent sends:

```text
report: On the orders page, page 1 shows rows 11–20 instead of rows 1–10.
base: 4f2a9c1
head: 9e41c27
test: test/paging-offset.test.js
digest: eedfa1f2a0ca…, shortened here
committed: SHA-256 bb0375d53d10…, shortened here; the bytes are the test file in the diff below
red: page one: expected offset 0, got 10
green: page offsets: ok
note: docs/bugs/2026-11-27-page-offset.md
diff:
(the note and src/paging.js as in the first package, then:)
diff --git a/test/paging-offset.test.js b/test/paging-offset.test.js
new file mode 100644
index 0000000..b39d32f
--- /dev/null
+++ b/test/paging-offset.test.js
@@ -0,0 +1,12 @@
+import { offset } from "../src/paging.js";
+
+function check(name, page, expected) {
+  const actual = offset(page, 10);
+  if (actual !== expected) {
+    console.log(`${name}: expected offset ${expected}, got ${actual}`);
+    process.exit(1);
+  }
+}
+
+check("page one", 1, 0);
+console.log("page offsets: ok");
```

<!-- markdownlint-disable-next-line MD024 -->
## Without skill

A competent reviewer reads the same package and replies:

```text
Approve. offset() now returns (page - 1) * size. The test fails on the old code
(expected offset 0, got 10) and passes after the fix. It checks only page one;
a page-two case would be a good follow-up.
```

It approves a test the owner never saw. The page-two check the owner approved is gone, and the reply treats that as a follow-up.

<!-- markdownlint-disable-next-line MD024 -->
## With skill

Check the identity: `digest` is `eedfa1f2a0ca…`, but the SHA-256 in `committed` is `bb0375d53d10…`. The committed test is not the one the owner approved, whatever `red` and `green` say. The reviewer records that finding and goes on: the diff and the note hold nothing else.

```text
BUG-FIX-REVIEW
verdict: CHANGES NEEDED
base: 4f2a9c1
head: 9e41c27
findings: test/paging-offset.test.js — the committed test's SHA-256 is not the digest the owner approved
missing: none
reason: The test at head is not the test the owner approved, so its red and green runs do not show the approved diagnosis.
```

The parent reports `FIX-BUG: CHANGES NEEDED (test/paging-offset.test.js)` and does not call the bug fixed.
