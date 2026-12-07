# Slop pass for gate F2

Only the final-wave child opens this file, for F2. The scan checks new lines only; removed lines count in the size and never as a hit.

## Signals

| Signal | Limit on new lines |
| --- | --- |
| `comment-share` | per file, the baseline comment share times the new lines, rounded up, plus 2 |
| `narration` | 0 comments that tell the change, not the code ("Added …", "Now uses …") |
| `suppression` | 0 lint or type suppressions without a reason of three words or a comment line above |
| `commit-message` | `type(scope): summary` in at most 72 characters, at most 3 more lines of up to 100; never kept |
| `emoji` | 0 in comments, commit messages, and Markdown headings |
| `debug` | 0 debugger or breakpoint calls; 0 print-style logs in a file that had none |
| `dead-code` | 0 runs of two or more comment lines that read as code |
| size | changed lines and files, never a hit |

## The pass

1. Run `bun <this-skill-base>/scripts/slop-scan.ts <plan> --build`.
2. Fix what it lists, or keep it with a reason of at most 200 characters, in one fix round.
3. Run it with `--diff` and read the output once for four things:
   - a defensive check that is abnormal for its area;
   - deep nesting;
   - a new function that repeats an existing one;
   - style that differs from its file.
4. Fix what the read finds without changing behaviour, and run the affected checks again.

## The record

A clean pass writes nothing. After a fix or a kept hit, record the gate's `fix` receipt for F2, with the checks that ran again, and the reasons as its `--note`.

## The kept clause

When a `kept` line was printed or a reason was given, the reply is `FINAL-WAVE: PASS (<gates>; kept <todo or gate>: <reason>; …)`, cut at 300 characters with `and <n> more in the build file`. It holds the keeps through F2, and DONE repeats it as it is.

Never stop for slop, and never weaken a check to clear a hit.
