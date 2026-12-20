# Validator contract

Read this file when you write or check the machine-readable parts of a plan: the evidence index, a review round's gate record, or the build record. The validator is `scripts/validate-plan.ts` in this skill's directory. It uses Bun or Node built-ins only.

```text
bun <plan-review-base>/scripts/validate-plan.ts <plan> [--review [--resume]] [--root <project>] [--json]
bun <plan-review-base>/scripts/validate-plan.ts <plan> --todo <T<n>|F<n>> [--slot <path>] [--root <project>]
bun <plan-review-base>/scripts/validate-plan.ts <plan> --gate-skeleton [--root <project>]
bun <plan-review-base>/scripts/validate-plan.ts <plan> (--keep-prior | --changes) [--root <project>]
bun <plan-review-base>/scripts/validate-plan.ts --init --title <title> --slug <slug> --request <text> --intent <intent> --tier <tier> --branch <branch> [--source <chat|ticket:<id>>] [--date <YYYY-MM-DD>] [--ui <yes|no>] [--root <project>]
bun <plan-review-base>/scripts/validate-plan.ts --grammar
bun <plan-review-base>/scripts/stamp-evidence.ts <plan> [--root <project>]
```

In this repository, `bun run validate-plan <plan> ...` runs the same code.

- `--todo` prints one todo or final gate, its slice, the gap rows it closes, the Behavior lines it serves, its dependencies' titles, its strict areas, the check ids its pass receipt must record, the Design subsections it names, the plan's assumptions, and the Must Have and Must NOT Have lines. The assumptions are the bullet lines of the Scope subsection `### Assumptions`, as written, under the heading `Assumptions (whole plan):`, before the Must Have lines; a plan without the subsection prints neither. For a todo in a slice that names a branch, the branch it prints is the slice's, and the last todo of a slice also gets the slice's independent test. A todo or gate names a `###` subsection of `## Design` when the subsection's title appears in the text of its block. Both are compared in lower case, without backticks, and with runs of whitespace as one space, and the title must sit between characters that are not letters or digits. A todo child reads this instead of the whole spec. It does not validate.
- `--slot <path>`, with `--todo T<n>`, adds the slot rules under the brief, for a child that builds the todo in the slot at `<path>`. They override the ordinary child rules: make every edit and run every check in the slot; commit only the todo's `Owns` paths there, never the plan directory; write each check to `<run directory>/wave/T<n>/checks/<check id>`, with `.` for `:`, as the JSON object a receipt takes, the commit id to `commit`, the todo digest it prints to `digest`, and the reason for a kept slop hit to `note`; record no receipt, not a block receipt either; reply `TODO-RESULT: READY T<n> (<sha>)`. A child that cannot finish writes its reason to `blocked` and replies `TODO-RESULT: BLOCKED T<n> (<reason>)`. The paths are absolute; the run directory is the build record's `runDir`. A todo without `Owns`, a final gate, a slot that is not a directory, a missing build record, and `--slot` without `--todo` exit 2.
- `--gate-skeleton` prints a gate record for the next round: every required target already in an obligation (one per requirement, one for all Behavior lines, one per todo with its dependencies, one for all slices, one per final gate, flow, contract, and check), every status `unverified`, and `verdict: INCOMPLETE`. On a plan with slices it adds `scope`, the plan's scope (see Gate record), and holds only that scope's required targets. The reviewer fills in evidence and statuses, and splits an obligation when its targets' evidence or status differs. It does not validate.
- `--keep-prior` keeps a prior copy for the next re-review. When the gate record's `planDigest` equals the current spec digest, it copies the spec and the evidence index byte for byte to `<stem>.prior.md` and `<stem>.prior.evidence-index.md`, replacing older copies, prints `prior: kept round <n>`, and exits 0. It writes under those two names only. It removes each old entry without following it, then creates the copy under the same name as a new file with mode 0600, failing if anything took the name meanwhile: a link there is replaced and the file it points to is never written, and no umask makes a copy readable by others. A copy whose name is a directory exits 2 and writes nothing. A write that fails exits 2 and removes the copies it created, so `--changes` then prints `prior: missing`. Otherwise it prints `prior: not kept — the spec no longer matches round <n>`, writes nothing, and exits 1. An unreadable spec, evidence index, or gate record, or a gate record without `planDigest` and `round`, exits 2. It runs no git.
- `--changes` shows what changed since the prior copy. When both prior files exist and their canonical spec digest equals the gate record's `planDigest`, it prints `prior: matches round <n>`, then the output of `git diff --no-index --no-color --no-ext-diff` from each prior file to its current file, and exits 0. A missing copy prints `prior: missing`, a copy that does not match prints `prior: mismatch — recheck the whole scope`; both run no git and exit 1. A git exit other than 0 or 1, or any git stderr, exits 2 with that stderr; so does an unreadable gate record. It classifies nothing.
- `--keep-prior` and `--changes` combined with each other, `--review`, `--resume`, `--json`, `--todo`, or `--gate-skeleton` exit 2.
- `--init` creates a new plan directory, `docs/plans/<stem>/` under the root with `<stem>` as `<date>-<slug>`, and prints the spec path. It writes two files. The spec is a draft with every section and Scope subsection in order, `## Behavior` after `## TL;DR`, T0, an empty todo template, the four final gates, and a placeholder line, `<!-- todo: <slot> -->`, in every empty slot. The evidence index's baseline holds the HEAD revision and the dirty paths, or `"nonGit": true` outside git. The slug is words of lower-case letters and digits joined by single hyphens, and the intent, tier, source, date, and ui values must pass the frontmatter rules; the defaults are `chat`, today's date, and `no`, and `review` is `required` for the `architecture` tier. It never overwrites a file or merges into a directory: when `docs/plans/<stem>` exists, it tries `-2`, `-3`, and so on. A bad argument, or a `docs/plans` that resolves outside the root, exits 2 with one `error:` line and writes nothing. A fresh skeleton reports two `QUESTIONS` errors and one `FLOW` error, and its todo template cannot reach `planned`.
- `--grammar` prints the Plan grammar and Field caps sections of this file, as they stand. It takes no other argument. The validator reads this file only for `--grammar`.
- `stamp-evidence.ts` fills the empty `sha256` of every source citation with the SHA-256 of the cited file as it is now. It never changes a filled hash or any other file. Exit 1 names a cited file it could not read.

## Format 1

This contract is format 2: the evidence index, the gate record, and the build record carry `schemaVersion: 2`. A format 1 record is a `FORMAT_1` error: "This plan uses format 1. Finish it with the plan skills from before 2.0.0, or write it again." The build snapshot manifest keeps its own `schemaVersion: 1`.

## Plan files

A plan is a directory, `docs/plans/<stem>/`, where `<stem>` is `<YYYY-MM-DD>-<slug>` (with `-2` appended to both directory and stem on a collision). `<plan>` names the spec, `<stem>.md`. Four siblings sit beside it, and a re-review adds the two files of the prior copy:

| File | Holds | Written by |
| --- | --- | --- |
| `<stem>.md` | The spec: frontmatter, sections, todos, gates. | plan-writer; review owns `status` and `review_round`; the builder ticks boxes. |
| `<stem>.evidence-index.md` | The evidence index: fenced `json` blocks only, plus a `# Evidence index: <title>` heading. | plan-writer |
| `<stem>.reviews.md` | `## Review` and `## Result review`: each a history table, then every round, newest first. | plan-review, plan-result-review |
| `<stem>.gate-record.json` | The latest review round's gate record, one JSON object. | plan-review |
| `<stem>.build.md` | The build record and its receipts. | plan-builder |
| `<stem>.prior.md` | The spec as the latest round reviewed it, byte for byte. | `--keep-prior`, which plan-writer runs before its first fix |
| `<stem>.prior.evidence-index.md` | The evidence index as the latest round reviewed it, byte for byte. | `--keep-prior` |

The line directly under the spec's H1 is exactly:

```text
Files: [Evidence index](<stem>.evidence-index.md) · [Reviews](<stem>.reviews.md) · [Gate record](<stem>.gate-record.json) · [Build](<stem>.build.md)
```

A directory name that differs from the stem, a missing or different links line, or a missing evidence index file is `PLAN_FILES`. The reviews, gate record, and build files may be absent until their writer first runs, and the prior copy until `--keep-prior` first runs. Only `--changes` reads the prior copy. Each finding's `file` names the file it is about.

## What the result means

| Exit | Meaning |
| --- | --- |
| 0 | The requested record is structurally consistent. This is not approval. |
| 1 | Invalid structure, inconsistent evidence, or unexpected drift. |
| 2 | Invalid arguments or unreadable input, including a missing snapshot. |

`--json` prints one object: `schemaVersion`, `validationMode` (`plan`, `review`, or `resume`), `plan`, `files` (`plan`, `evidenceIndex`, `reviews`, `gateRecord`, `build`), `errors`, `gaps`, `planDigest`, `sourceDigests`, `expectedVerdict`, `recordedVerdict`, `gateRecordDigest`, `gateEligible`, `resumeEligible`, `nextTodo`, `activeTodo`, `recoveryRequired`, `unresolvedAction`, `requiredRechecks`, `reconcileBoxes`, `drift`, and `exitCode`.

- `gateEligible` is true only in review mode, for a complete, consistent OKAY on the current plan and current source bytes.
- `resumeEligible` is true only in resume mode, after the baseline, the spec and the live review against the approval in force, the receipt chain, and the current state all check out. Resume mode always reports `gateEligible: false`.
- A plan with slices adds `slices` in every mode: one `{id, name, branch, todos}` per slice, in order, with `branch` null when the slice names none. Resume mode then adds `nextSlice`, the slice of `nextTodo`, or null for T0 and a final gate, and `sliceStart`, true when no todo is active and `nextTodo` is the first todo of `nextSlice`. A plan without slices gets none of the three keys.
- A plan whose spec git ignores adds `planIgnored: true` in every mode, before the slice keys. The spec is ignored when the project root is a git repository and `git check-ignore -q -- <spec>` exits 0 there. Git never reports a tracked file as ignored. Any other plan gets no such key. `--todo` then prints `Plan directory: ignored by git. Leave it out of every commit.` under the branch line.
- Resume mode adds `sliceReview`, after `sliceStart`, when the plan has slices, no todo is active, and the slice of `nextTodo` is not the live gate record's `scope`. Its value is that slice's id, with T0 counted in the first slice and a final gate in the last, as for the plan's scope. `resumeEligible` is then false, with no error code of its own: the next slice waits for a review round of its own. A gate record without `scope` covers every slice and never adds the key. The key stays when other errors, such as `SPEC_CHANGED` or `APPROVAL_CHANGED`, are also reported. See Resume rules.
- Resume mode adds `amendRefusal`, after the slice keys, when the receipt command would refuse to record a plan change now. Its value is the reason, as text; see Resume rules after a change. Any other build gets no such key.
- Resume mode adds `planOnlyClose`, after `amendRefusal`, when it accepts a finished build's HEAD move as a plan-only close. Its value is the number of plan-only commits; see Resume rules. Any other build gets no such key.
- Resume mode adds the wave keys after `planOnlyClose`, each only when it applies; see Parallel waves under Resume rules. `parallel` is an array of two or three todo ids of `nextTodo`'s wave that may build together, each in its own slot. `ready` is a commit id: a finished, unmerged slot commit for `nextTodo`. `kept` is that commit id when `nextTodo` has a required recheck. `receipt` is a todo id: a todo whose commit landed at HEAD without its receipt. `launched` is an array of todo ids: the unfinished todos of `nextTodo`'s wave, or `nextTodo` alone in a serial wave, whose work no merge took in yet. Plan and review mode never add them.
- A well-formed REJECT or INCOMPLETE round exits 0 and is not eligible. A blocked build receipt exits 0 and is not eligible.
- Text output in plan mode adds one line after the summary: `Wave hint: <n> todos in <n> waves, the widest wave <n> with <n> todos.` Each pair of todos in consecutive waves with no dependency between them whose `Owns` overlap is added after it, as `Shared Owns keep apart T<a> and T<b> at <entries>`, one pair after another, split by semicolons. A plan without `Owns` gets the counts only. The line is advice: it never changes the exit code or a verdict. Review mode, resume mode, and `--json` never print it.

The validator never edits files, except that `--init` creates a new plan directory and `--keep-prior` writes the prior copy, and it never calls a model, fetches a URL, or runs a command from a plan. It checks shape, identity, arithmetic, and agreement. It cannot prove that a reviewer read the code or that a flow works.

## Canonical spec digest

The spec digest identifies the plan's instructions: the spec file and the evidence index together. To compute it:

1. Main digest. Take the spec file. Normalize CRLF and CR to LF. Drop one final empty line. Remove the frontmatter lines that start with `status:` or `review_round:`. Outside code fences, replace each line `- [x] Done` or `- [ ] Open` with `- [ ] Open`. Join the kept lines with LF, add one final LF, and take the SHA-256 of the UTF-8 bytes, in hex.
2. Evidence digest. Take the evidence index file, normalize line endings, drop one final LF, add one LF, and take the SHA-256, in hex.
3. The spec digest is the SHA-256 of `<main digest>\n<evidence digest>\n`.

Any change to a task, decision, dependency, acceptance criterion, citation, or flow changes the digest. Progress and the reviews, gate record, and build files do not. A build snapshot normalizes the spec file to its main digest alone; the evidence index is an ordinary file in the snapshot.

## Canonical JSON

Every digest of a JSON value hashes its canonical JSON. Object keys are sorted, there is no whitespace, and non-ASCII characters are written as themselves, not as `\u` escapes. Numbers are integers. The SHA-256 is taken over the UTF-8 bytes. In JavaScript this is `JSON.stringify` of a key-sorted value. In Python it is `json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)`. Python's default, `ensure_ascii=True`, gives a different digest for any record that holds a non-ASCII character.

## Plan grammar

- **Frontmatter:** exactly `title`, `request`, `source`, `date`, `status`, `tier`, `intent`, `branch`, `ui`, `review`, `review_round`.
- **Top-level sections, in order:** TL;DR, the optional Behavior, Scope, Research, Questions, Design, Execution strategy, Todos, Final verification wave, Success criteria. `## Review`, `## Result review`, and `## Build` in the spec are `SECTION` errors; they live in the sibling files.
- **Scope subsections:** IS / GAP ledger, Risks, Must have, Must NOT have, Critical flows, Baseline. A `### Evidence index` in the spec is a `SECTION` error. An optional `### Assumptions` holds owner premises as bullets, such as `- A1: <premise>`; the validator does not check them, and `--todo` prints them.
- **Identifiers:** gap rows start with `G<n>`. Must have bullets start `- MH<n>:` and Must NOT have bullets start `- MN<n>:`.
- **Questions:** `### Product` before `### Technical`, neither empty.
- **Design:** a `mermaid` fence whose first line starts with `flowchart`, `sequenceDiagram`, or `stateDiagram`, or the line `Diagram: omitted — <reason>`.
- **OpenDesign:** only when the spec mentions OpenDesign outside a fence, and not in a draft. `## Design` then holds `### OpenDesign` with `- Project:` and the project id in backticks, `- Folder:` starting with `~/`, and `- Link:` with an `http` or `https` URL ending in `/projects/<id>` and no `/conversations/` part. Any miss is an `OPENDESIGN` error.
- **Behavior:** optional. A plan may have one `## Behavior` section, directly after `## TL;DR`. A plan without it skips every rule here. A misplaced or repeated section, and each miss below, is a `BEHAVIOR` error.
  - At every status, each line outside a fence or an HTML comment is a Behavior line, `- B<n> (<case>): Given ..., when ..., then ...`, or an exclusion line, `- No <case> case: <reason>`. Ids count up from B1. The case is `primary`, `alternate`, `error`, or `recovery`. `Given`, `when`, and `then` appear in that order, in any letter case. No word is a file path.
  - From `planned` on, a `primary` line exists, and each other case has a line or an exclusion. Every todo except T0 has a `Serves` field after `Closes gap`, holding `none` or Behavior ids such as `B1, B3`. Every Behavior line is served by at least one todo other than T0.
  - The path check strips wrapping backticks, quotes, and brackets, trailing punctuation, and a trailing line number from each word, and skips a URL. A word is then a file path when it starts with `./`, `../`, or `~/`; when it contains `/` and ends with a dot, one letter, and up to four more letters or digits; or when it has no `/` and ends with a dot and one of `md`, `json`, `ts`, `tsx`, `py`, `sh`, `yml`, `yaml`, `toml`, `lock`, `sql`, `css`, `html`, or `txt`. So `and/or`, `v2.1.0`, `Node.js`, and `/pricing` pass, and `src/app.ts`, `../shared`, `README.md`, and `src/app.ts:12` fail.
  - A vague word in a Behavior line is a gap, `vague word '<word>' in B<n>`, never an error. Like a soft-cap gap, it never changes the expected verdict. The words are fast, quick, quickly, robust, secure, scalable, reliable, efficient, intuitive, seamless, user-friendly, properly, and correctly.
  - There is no rule on the number of lines.
- **Todos:** `### T<n> — <title>`, T0 first. The first line is `- [ ] Open` or `- [x] Done`. The fields are `Do`, `Must not`, `Closes gap`, `Depends on`, `References`, `Acceptance`, `QA scenario`, `Strict`, and `Commit`; a plan with `## Behavior` adds `Serves` (see Behavior). `Strict` is `no`, or the strict areas the todo touches, comma-separated: `security` (security, sign-in, and permissions) and `production` (production and shared services). The labelled parts of `QA scenario`, such as `happy — ...; failure — ...`, name the checks a pass receipt must record; a part whose text is `n/a` is not run. Every gap is closed by a todo other than T0, and every todo other than T0 closes a gap.
  - `Owns` is optional and counts only after `References`: the paths the todo writes, backticked and comma-separated, each a file path, a directory ending in `/`, or a glob with `*`. Two entries overlap when they are equal, when one is a directory that holds the other, or when either is a glob whose fixed prefix, the part before its first `*`, starts the other's or starts with it. A doubt counts as an overlap. Each wave where two todos overlap gets one gap, `Owns overlap in wave <n>: T<a> and T<b> at <entries>`, one pair after another; like a soft cap, it never changes the verdict. A missing field is never an error, a todo without it is skipped, and a plan without it keeps its todo digests.
- **Waves:** `- Wave <n>: T<a>, T<b> — <note>`. Waves count up from 1. T0 runs alone first. A dependency must sit in an earlier wave. Cycles, same-wave dependencies, and missing producers are errors.
- **Slices:** optional. A slice line in the execution strategy, `- Slice S<n> — <name>. Independent test: <test>`, with an optional `. Branch: <branch>` at the end, the branch in backticks, holds the wave lines after it, up to the next slice line. Wave numbers stay global. From `planned` on, each miss below is a `SLICE` error. A plan without a slice line skips every rule here.
  - A line that starts with the word `Slice`, `- Slice ...` but not `- Slices ...`, parses as a slice line, with a name and a test that are not empty.
  - The first slice line comes before `Wave 1`, so every wave is in a slice.
  - Ids count up from S1, and every slice has at least one wave.
  - A slice holds at most 12 todos, so one review round can cover it. More is a `SLICE_SIZE` error.
  - Slices change neither the order of todos nor `nextTodo`. The last todo of a slice runs its independent test as the `slice:S<n>` check (see the `pass` event).
- **Final wave:** `### F1 —` through `### F4 —` in order, each with a box. With `ui: yes`, `### Automated UI QA` is the last gate.
- **Success criteria:** every gap has a row, and a named todo closes it.
- **Citations in prose:** every backticked `path:line` or `path:start-end`, and a shorthand `:line` after a path on the same line, must fall inside an evidence index citation for that path. Fenced code is not scanned.

A `draft` plan needs only the frontmatter, the links line, the section headings, Scope, Questions, a valid evidence index, and, when it has `## Behavior`, the Behavior rules that hold at every status. Its frontier and pending coverage may be open, and field caps are not measured.

## Field caps

Each capped field has a soft cap and a hard cap at twice the soft one. Past the soft cap the field is listed under `gaps` as `soft cap: <file>:<line> <field> is <n> <unit> (soft cap <s>)`; the plan still validates and the expected verdict does not change. Past the hard cap it is a `FIELD_CAP` error. Words are counted outside backticked spans, so a command or a path costs nothing.

| Field | Soft | Hard |
| --- | --- | --- |
| Todo `Do` | 150 words | 300 |
| Todo `Acceptance`, `QA scenario` | 120 words | 240 |
| Todo `Must not` | 60 words | 120 |
| `MH<n>` / `MN<n>` bullet, Behavior line | 40 words | 80 |
| TL;DR bullet | 60 words | 120 |
| IS / GAP ledger cell | 60 words | 120 |
| Success criteria proof cell | 30 words | 60 |
| Gate record `observed` and evidence `result`; receipt `note`, check and prerequisite `observed` | 200 characters | 400 |
| A numbered blocker paragraph in a review round | 120 words | 240 |

Output longer than a receipt field allows goes to a log file in the run directory, named by the receipt's `log`.

**Plan size.** The spec and the evidence index together hold at most 125 KB (128000 bytes), at every status. More is a `PLAN_SIZE` error in plan and review modes, so a plan over the cap is never planned or approved: cut scope, or split it into separate plans. Resume mode does not weigh it, so a running build keeps going; a plan change during that build must still fit. The reviews, gate record, build, and prior-copy files do not count.

## Evidence index

The evidence index file holds one fenced `json` object, or several fenced `json` blocks: the validator merges them (arrays concatenate, nested objects merge one level deep, other later keys replace earlier ones), and a duplicate citation or flow id across blocks is an error. A `planned` or `reviewed` plan may not contain a skeleton placeholder line, `<!-- todo: ... -->` (error `PLACEHOLDER`).

```json
{
  "schemaVersion": 2,
  "citations": [
    { "id": "C1", "kind": "source", "path": "src/app.ts", "startLine": 10, "endLine": 12, "sha256": "<64 hex>" },
    { "id": "C2", "kind": "planned", "path": "src/new.ts", "createdBy": "T2" },
    { "id": "C3", "kind": "self" },
    { "id": "C4", "kind": "external", "url": "https://example.com/docs/v2", "version": "2.1",
      "accessed": "2026-09-29", "excerpt": "<quoted contract>", "obligation": "MH1" }
  ],
  "coverage": [
    { "id": "V1", "paths": ["src/app.ts", "src/cli.ts"], "citationIds": ["C1"], "state": "inspected" }
  ],
  "frontier": [],
  "flows": [
    { "id": "FL1", "requirementIds": ["MH1"], "todoIds": ["T1"], "evidenceIds": ["C1"],
      "entry": "cli start", "startingState": "clean install", "effects": ["write config", "register hook"],
      "recovery": "restore config from backup", "counterexample": "failure after the config write" }
  ],
  "baseline": { "revision": "<commit>", "dirty": [], "checks": [{ "command": "bun test", "exit": 0, "result": "12 passed" }] }
}
```

- A `source` citation needs `path`, `startLine`, `endLine`, and `sha256`, the SHA-256 of the whole cited file. The writer leaves `sha256` empty and runs `stamp-evidence.ts` once; an empty hash is a `CITATION` error. The cited range must exist in the file. An `excerpt` is optional; when present it is either the whole cited range or an anchor of one to three consecutive whole lines inside it, with at least ten non-blank characters, compared after trimming the ends and normalizing line endings.
- A coverage row needs `paths` and `citationIds` arrays. `searches`, `producers`, and `consumers` are optional.
- Paths are project-relative. Absolute paths, `..`, and symlinks that resolve outside the project are errors.
- A `planned` path must not exist yet, unless the build file exists. Existing code cannot be relabelled as planned to avoid reading it.
- Coverage `state` is `inspected` (needs at least one citation), `excluded` (needs a boundary `reason`), or `pending`. Pending rows and a non-empty `frontier` are allowed only in a draft.
- An empty `flows` list needs `noRuntimeFlowReason`.

## Gate record

`<stem>.gate-record.json` holds the latest round's gate record, one JSON object:

```json
{
  "schemaVersion": 2,
  "round": 2,
  "planDigest": "<canonical spec digest>",
  "repository": { "revision": "<commit>", "dirty": ["docs/plans/x.md"] },
  "sources": [{ "path": "src/other.ts", "sha256": "<64 hex>" }],
  "evidence": [
    { "id": "P1", "kind": "probe", "command": "bun test x", "inputs": "fixture A", "exit": 1,
      "result": "hook printed {}", "omissions": "no network" },
    { "id": "Q1", "kind": "planned-qa", "command": "bun test y" }
  ],
  "obligations": [
    { "id": "O1", "targets": ["MH1", "T1.start", "T1.acceptance", "T1.qa"], "evidenceIds": ["C1", "P1"],
      "observed": "<actual result>", "plannedQa": "Q1", "status": "verified" }
  ],
  "flows": [{ "id": "FL1", "status": "verified", "counterexample": "failure after the config write", "evidenceIds": ["P1"] }],
  "checks": { "A": { "status": "verified", "evidenceIds": ["C1"], "observed": "<result>" } },
  "blockers": [],
  "verdict": "OKAY"
}
```

`checks` holds A through J. Evidence kinds are `source`, `probe`, `documentation`, `plan-inspection`, and `planned-qa`. Evidence ids may also name evidence index citations. `sources` lists only files the reviewer inspected outside the evidence index; a path the index already cites is a `GATE_RECORD` error, since its digest is recorded there. A `planned-qa` entry is optional: it never supports a status by itself, so a round may leave it out, and an obligation's `plannedQa` field is optional too.

**Rounds.** The reviews file's `## Review` holds a history table (`| Round | Date | Verdict | Blockers | Summary |`, one row per round, a non-empty Summary), then every `### Round <n>`, newest first. The validator reads the round with the highest number, wherever it sits, and the gate record file, whose `round` must equal it. Older rounds stay as they were written; nobody rewrites them. The latest round must still carry every unresolved item, so a fix or a build never needs an older one.

**Scope.** A gate record may hold `scope`, after `planDigest`: the id of the one slice its round covers, such as `"S2"`. The plan's scope is the slice of the first todo without a Done box, walking T0 and then the waves in order, with T0 counted in the first slice; once every todo is Done, it is the last slice. A plan without slices has no scope, and `--gate-skeleton` writes `scope` only for a plan with slices. In review mode, a present `scope` that differs from the plan's scope is a `SCOPE` error; a `scope` that names no slice of the plan is also `SCOPE`, and its record must cover the whole plan. Resume mode skips `SCOPE`, since boxes move on after the approval; `sliceReview` reports that boundary instead. A record without `scope` covers the whole plan, and stays valid on a plan with slices.

**Required targets.** Every one needs a required obligation (`required` omitted or `true`): each `MH<n>` and `MN<n>`; `behavior:B<n>` for every Behavior line; `T<n>.start`, `T<n>.acceptance`, and `T<n>.qa` for every todo; `dep:T<a>:T<b>` for every dependency; `slice:S<n>` for every slice; `F<n>.acceptance` for every final gate; `flow:<id>` for every Evidence index flow; `contract:<id>` for every external citation; and `check:A` through `check:J`. Setting `required: false` does not cover a target. A record with scope `S<k>` covers slice S<k> and the shared text: the todo and dependency targets of S<k>'s todos only, with T0's when S<k> is the first slice; `slice:S<k>` only; and `F<n>.acceptance` only when S<k> is the last slice. Every other target stays required.

**Evidence rules.** A verified or contradicted obligation cites evidence. Evidence of kind `planned-qa`, or a `planned` citation, alone cannot support it: a future test is not evidence. Every contradicted obligation is named by a blocker with `location`, `failure`, `evidenceIds`, and `fix`.

**Expected verdict**, in this order:

1. Any contradicted required obligation, flow, or check gives REJECT.
2. Otherwise, any uncovered target, unverified obligation, or missing or unverified flow or check gives INCOMPLETE.
3. Otherwise, OKAY.

The recorded verdict must equal the expected verdict. OKAY sets `status: reviewed`. REJECT and INCOMPLETE set `status: planned`. The rendered round must agree with the JSON: the `**Verdict:** PLAN-REVIEW: ...` line and its blocker count; a `**Scope:**` line containing `<v>/<r> required obligations verified` and `<v>/<r> critical flows verified`; the last row of the history table; the history row for the latest round; and, under `#### Open obligations`, one row for every obligation whose status is not `verified`, its id first and its status in the last cell. Verified obligations are not rendered; the gate record holds them, and a round with no open obligation needs no list. Every rendered row must name a gate record obligation with the same status; duplicate ids are errors. `planDigest` must equal the current spec digest, and every `sources` entry must match the current file bytes. `gateRecordDigest` is the SHA-256 of the gate record's canonical JSON.

## Build record and snapshots

`plan-builder` writes `<stem>.build.md`: a `# Build: <title>` heading, then one fenced `json` block holding the build record with `"receipts": []`, then one fenced `json` block `{"receipts": [<receipt>]}` appended per receipt. The validator merges the blocks in order. Nothing else in the file is read.

```json
{
  "schemaVersion": 2,
  "runId": "2026-09-29-feature-r1",
  "runDir": "silly-skills/plan-builds/2026-09-29-feature-r1",
  "repository": { "kind": "git", "rootCommits": ["<commit>"], "branch": "feat/x" },
  "baseRevision": "<commit>",
  "approval": { "specDigest": "<digest>", "round": 2, "verdict": "OKAY", "gateRecordDigest": "<digest>" },
  "baseline": { "snapshot": "silly-skills/plan-builds/2026-09-29-feature-r1/baseline", "manifestSha256": "<digest>", "stateDigest": "<digest>" },
  "skill": { "name": "plan-builder", "version": "0.1.0", "sha256": "<digest>" },
  "receipts": []
}
```

A snapshot is a directory with `manifest.json` and `objects/<sha256>` raw bytes. In a git project its location is relative to the Git directory: resolve it with `git rev-parse --git-path <snapshot>`. An absolute location is used as given. The manifest has `schemaVersion: 1`, `kind: "silly-skills.build-state"`, `runId`, `repository`, `baseRevision`, `headRevision`, `approvedSpecDigest`, `plan` (`path`, `sha256`, `specDigest`), `administrative` (`plan`, `reports`), `includes`, `stateDigest`, and `paths`.

Each `paths` entry has a `path` and three layers: `head`, `index`, and `worktree`. A layer is `{"state": "absent"}`, `{"state": "unavailable"}` (HEAD and index outside git), `{"state": "file" | "symlink", "mode", "length", "sha256"}`, or `{"state": "commit", "mode": "160000", "commit"}`. A symlink layer stores the link target, never the target's contents. The path set is the union of HEAD, the index (`git ls-files --stage -z`), non-ignored untracked files, every walked `includes` path, and every path of the snapshots the capture carried forward. A path with a `file` or `symlink` working-tree layer that has no row in the previous snapshot and lies at or under an `includes` entry that snapshot lacks is late-included: the snapshot takes it in, and it is no change. The validator exports this as `lateIncluded(before, after)`, the cited sources git ignores as `citedSources(root, plan)`, with each ignored link on their way and each file at its real path, and the link walk as `resolveLinks`. It keeps deleted, restored, and newly ignored paths as `absent` or retained entries.

A `commit` layer is a gitlink: a submodule, or another repository nested in the project. The snapshot records it by commit and copies none of its files, and a walk never enters it. In `head` and `index`, `commit` is the commit the gitlink records. In `worktree`, it is the commit the checkout has checked out, or `null` when the directory is empty because the submodule is not checked out. When `git status --porcelain=v2 -z --untracked-files=all --ignore-submodules=none --no-renames`, run in the checkout, prints any record other than a `#` header, the layer adds `changes`: the SHA-256 of the canonical JSON `[{"record", "worktree"}]`, in git's order, where `worktree` is the layer of the record's path in the checkout, a `file` or `symlink` layer by its bytes, or `{"state": "absent" | "directory" | "other"}`. So a different commit, and any new or further uncommitted change inside the checkout, is drift. A file the checkout ignores is not covered. A gitlink directory that holds files but no `.git` entry, and a checkout git cannot read, are unsupported states.

`stateDigest` is the SHA-256 of the canonical JSON `{"headRevision": ..., "paths": [...]}`. Declared report paths are left out. The plan's working-tree layer is replaced by `{"state": "plan", "specDigest": ...}`, so appending a receipt is not drift. Paths sort by UTF-8 bytes.

`<stem>.reviews.md` and `<stem>.build.md` change during a build by design, so every capture declares them in `administrative.reports`; `capture-build-state.ts` does this itself. A baseline that does not declare both is a `BUILD_RECORD` error. Report bytes remain in snapshot inventories. Any other file in the plan directory that changes is drift. When git ignores the plan directory, its files are in no snapshot, so the spec digest alone guards the spec and the evidence index.

A receipt:

```json
{
  "seq": 3, "todo": "T1", "event": "pass", "state": "passed", "prev": "<digest of receipt 2>",
  "before": { "snapshot": "...", "manifestSha256": "...", "stateDigest": "..." },
  "after": { "snapshot": "...", "manifestSha256": "...", "stateDigest": "..." },
  "checks": [{ "id": "acceptance", "command": "bun test", "exit": 0, "expectedExit": 0, "passed": true, "observed": "12 passed" }],
  "prerequisites": [{ "targets": ["T2.start"], "sources": [{ "path": "src/app.ts", "sha256": "..." }], "status": "holds", "observed": "..." }],
  "commit": { "sha": "<commit>" },
  "note": "",
  "todoDigest": "<digest of T1>",
  "log": "silly-skills/plan-builds/<run-id>/logs/t1.log"
}
```

A receipt holds only `seq`, `todo`, `event`, `state`, `prev`, `before`, `after`, `checks`, `prerequisites`, `commit`, `note`, and `log`, plus `todoDigest` on a pass receipt and `approval` on an amend receipt; any other key, and either of those two on another event, is `RECEIPT_FIELD`. What changed is the difference between the `before` and `after` snapshots, so a receipt never lists it. `log` is optional. `prev` is the SHA-256 of the previous receipt's canonical JSON, or `null` for the first receipt. A todo with no commit records `{"none": "<reason>"}`. Every receipt has an `after` snapshot.

`todoDigest` ties a pass receipt to the text of the todo it passed. It is the SHA-256 of the canonical JSON `{"id": "<id>", "title": "<title>", "fields": {...}}`, where `fields` holds every field the validator reads from the todo, the todo fields and `Serves`, except `References`, keyed by field name, each value as written after `- <Field>:` and trimmed. The box is not part of it, and neither is `References`, which a built todo's own edits make stale. The validator exports it as `todoDigest(todo)`, for the receipt command, which writes it after `note`. Pass receipts written before plan-builder 2.3.0 have none.

One record per todo. `event` is one of:

| Event | State | Meaning |
| --- | --- | --- |
| `pass` | `passed` | The todo's Acceptance and every QA part passed and its commit landed. It may be the todo's first receipt, once every dependency passed. `checks` holds a passing `acceptance` check and one passing `qa:<label>` check per QA part that is not `n/a` (`qa` when the scenario has no labels), and the last todo of a slice adds a passing `slice:S<n>` check, the slice's independent test; a missing one is `MISSING_CHECK`. |
| `block` | `blocked` | The todo cannot finish. `note` names what is missing. Resume is not eligible after it. |
| `recovery` | `active` | State the record did not explain, investigated and recorded. It makes its todo active until that todo passes or blocks. |
| `fix` | `passed` | A fix child repaired blocking result-review differences. Its `todo` is a final gate such as `F4`, every todo has passed before it, and its checks all pass. |
| `amend` | `amended` | An approved plan change. Its `todo` is `plan`. `approval` holds the new approval: `specDigest`, `round`, `verdict`, and `gateRecordDigest`. `checks` and `prerequisites` are empty, `note` names the change, and `commit` is the plan-only commit. See Resume rules after a change. |

`start` and `checkpoint` belong to format 1.

## Resume rules

`--review --resume` passes only when all of these hold:

- The current spec digest equals the `specDigest` of the approval in force: the record's `approval`, or after a plan change the last amend receipt's (see Resume rules after a change).
- The live plan is `status: reviewed`, its latest round and the gate record file's `round` are the `round` of the approval in force, the gate record digest equals its `gateRecordDigest`, and its verdict is OKAY. A later REJECT, INCOMPLETE, or superseding round blocks resume.
- The baseline and every receipt snapshot exist, match their recorded manifest digests, and verify: every object's length and digest, and the recomputed `stateDigest`. The baseline's repository matches the build record and the current project, and the baseline declares the reviews and build files as reports.
- The gate record's sources and the evidence index citations match the bytes of the reference snapshot, not the current files: the baseline, or after a plan change the last amend receipt's `after` snapshot. A path inside a submodule, which the snapshot records only by its `commit` layer, is read from the checkout while that layer still equals the recorded one, or else from the recorded commit when the recorded layer has no `changes`. When neither holds, the source does not match: no later snapshot or working-tree read stands in for a recorded checkout, nor for a link into one. A path with no `file` row of its own is read through the links the snapshot recorded, never the live ones: each `symlink` row's text stands for its link, and the source is the path the walk reaches, read from its `file` row or by the checkout rule. A `..` in that walk cancels a component only when the snapshot shows it is no link it missed. A snapshot whose `producer.sha256` is the digest of the `capture-build-state.ts` installed beside this skill shows it for any component with no row of its own, because that capture takes in each link on a cited path's live walk. Any other snapshot, an older capture or another writer, shows it only when an include lies at or above the component, or a row under it is tracked or staged. The working tree never shows it, since a link the snapshot missed may be a directory now, so in such a snapshot a tracked link through an empty directory keeps the mismatch until a new round's amend receipt. Either way, a component with a row of its own cancels only when it is a recorded checkout, and no component inside one cancels. Otherwise the snapshot does not supply the source, so an older snapshot that holds a chain in part, or cannot show its walk, keeps the mismatch until a new round's amend receipt. A source the reference snapshot cannot supply in one of these ways is read from the first later receipt snapshot that supplies it the same way. That snapshot supplies it only when the reference snapshot has no row for the path, for any link its walk meets, for the file it reaches, or above one of them, whether a new include or git took the file in. Otherwise the source does not match, so a recovery receipt for another file never clears a chain the reference holds in part. With none, it is read from the working tree only when `citedSources` lists every link on its live way and the file it reaches, and the reference snapshot has no row for the path, for any of those links, for that file, or above one of them, as a recorded checkout is. Bytes that match the approval add the drift entry `<path> [unrecorded: bytes match the approval]` beside any other drift, set `recoveryRequired`, report `STATE_DRIFT`, and name a recovery receipt in `unresolvedAction`; the recovery receipt's snapshot takes the source in. Other bytes keep `APPROVAL_BASELINE_MISMATCH` or `CITATION_DRIFT` and add no entry. Otherwise it counts as missing.
- The receipts chain: sequential `seq`, correct `prev`, and each `before` equals the previous end state. One todo is active at a time, in a parallel wave too: its slot children record no receipt, and plan-builder's merge script records their passes one after another, in todo order. A todo's first receipt comes only after its dependencies passed, and a todo has no receipt after its pass.
- A `pass` receipt records checks that all passed. For `Commit: yes`, it names the commit, and its after-state HEAD equals that commit. With `planIgnored`, T0's pass receipt may name no commit; a commit it names is still checked. Every other todo keeps the rule.
- Every `- [x] Done` box has a passed receipt. A passed receipt with an Open box is listed in `reconcileBoxes`; set the box without repeating the work.
- The current project state equals the last receipt's end state. Otherwise the result lists `drift`, sets `recoveryRequired: true`, and names the `unresolvedAction`.
- **Plan-only close.** One exception, for a finished build on a tracked plan: every todo has a pass receipt, no todo is active, and git does not ignore the plan directory. When the drift holds the HEAD move and nothing outside the plan directory, resume reads the commits from the last recorded revision to HEAD. When that revision is an ancestor of HEAD, and every commit between them has one parent and changes only paths under the plan directory, resume reports no drift and no `STATE_DRIFT`, and adds `planOnlyClose`, the number of those commits. So the closing commit after a match, or after a later result round, leaves resume eligible, and a build fix can start. A commit that touches a path outside the plan directory, a merge commit, a HEAD that does not descend from the recorded revision, any other drift, and any drift while a todo is open or active stay drift. The next receipt's after snapshot takes the commits in.
- No recorded prerequisite recheck for a pending todo says `fails`. Pending todos whose referenced paths changed get `requiredRechecks`; a changed submodule counts as a change to every referenced path inside it. A reference is matched as written, not through links, so a todo that depends on a linked file whose target can change names the file's real path too. Record those rechecks in that todo's pass receipt, or in a recovery receipt when one fails before any work.

`nextTodo` is the active todo, or else the first todo without a passed receipt in T0-then-wave order, or else the first open final gate. Resume mode reports `nextTodo` even with an empty receipt chain, so a new build asks it for the first todo. A `recovery` receipt records observed effects after drift, such as a todo interrupted before its pass. It makes its todo active.

On a plan with slices, a scoped approval covers one slice. When no todo is active and `nextTodo` lies in a slice the live gate record's `scope` does not cover, resume adds `sliceReview` with that slice's id and reports `resumeEligible: false`, with no error code; the next todo is not built until a review round of that slice passes and an `amend` receipt records it. The receipt command's printed line then adds `; slice review <S<n>>` before any errors, and its exit code still follows the error codes alone.

### Parallel waves

**Wave state.** `<run directory>/wave/state.json` is written by plan-builder's slot and merge scripts and read by resume mode. It holds `wave`, the wave number; `serial`, true once that wave builds one todo at a time; and `todos`, an object keyed by todo id. Each entry holds `slot`, the slot number or null; `status`, one of `running`, `ready`, `blocked`, `failed`, `committed`, or `merged`; `commit`, the commit the child made in its slot, or null; and `landed`, the commit the merge made in the main checkout, or null. Before any slot child starts, the slot script records each todo of the batch as `running` with its slot. A missing file means no wave has started. A file that is not valid JSON or does not have this shape adds a gap and no wave key. The run directory is the build record's `runDir`, resolved as a snapshot location is, or else the directory that holds the baseline snapshot.

**`parallel`.** Resume mode adds it only when all of this holds:

- `resumeEligible` is true, the project is a git repository, no todo is active, no recovery is required, and no `launched` list applies.
- The wave state does not mark `nextTodo`'s wave serial, and it marks `merged` every todo of that wave with a passed receipt, so a wave that began serially stays serial. A state of another wave counts as none.
- Every todo of that wave without a passed receipt has `Owns` and `Commit: yes`, no required recheck, and no `owner —` QA part. Their `Owns` are pairwise disjoint, by the overlap rules of the `Owns` field.
- The conversion check, the exported `conversionRefusal`, returns no reason for the main checkout. It reads the git configuration as a wave script's git calls read it, the system file included, and refuses when that configuration holds a filter driver command (a `clean`, `smudge`, or `process` key of any `filter` section), a conditional include (an `includeIf` key), or per-worktree configuration (`extensions.worktreeConfig`); when HEAD's tree or the index holds a submodule, or the untracked list holds a nested repository; and when a git call it needs fails. It reads no attribute, and its git calls pass `core.fsmonitor=false` and read no working file. A refusal gives no list and one advisory gap that names the reason, so the wave builds one todo at a time.
- None of them references a path another of them owns, or a path that differs from HEAD in the main checkout: staged, changed, deleted, or untracked. A reference meets a path when they overlap as `Owns` entries do, or when one is a directory that holds the other. The status call that lists those paths runs after the conversion check, with `core.fsmonitor=false`.

A todo that ends a slice is the one exception: it stays out of the list and out of these conditions, and builds after the batch. The list is the first three of the remaining todos, in wave order, and needs at least two. One failing todo anywhere in the wave, past the third too, means no list. A wave whose `Owns` overlap also has its advisory `Owns overlap` gap in every mode.

The conversion check covers this eligibility check and the two wave scripts, and nothing earlier. Resume mode's other reads run before it and stay as they are: the ignore check and the state inventory read the index, and the inventory runs `git status` inside a submodule or a nested checkout. A monitor hook, or a nested checkout's filter, can run there, as in every serial build.

**`ready`.** The `commit` of `nextTodo` when the wave state of its wave holds it as `ready` and `nextTodo` has no passed receipt and no required recheck.

**`kept`.** The same commit when `nextTodo` has a required recheck: the todo was built before a source it references changed. The coordinator stops with a CHECKPOINT that names it and launches no child, so finished work is never built again.

**`launched`.** A todo is unfinished when it has no passed receipt and the wave state of its wave holds it as `running`, `ready`, `blocked`, `committed`, or `merged`. When that state does not mark the wave serial, `launched` lists every unfinished todo of `nextTodo`'s wave except the one `receipt` names, in T0-then-wave order: a batch was launched and no merge took it in, as after a restart between the launch and the merge, or a commit landed without its receipt after HEAD moved on. When it marks the wave serial, `launched` holds `nextTodo` alone, when it is unfinished, not `ready`, and not the one `receipt` names; an unfinished sibling is named once it is `nextTodo`, so each todo is named before a child starts for it. It is reported with drift, an active todo, or an ineligible resume too, and then `parallel` is absent. The coordinator merges these todos before it starts any child, recovery included, so a finished child's work is never built again. A `failed` todo is not unfinished: the merge script handed its work, if any, to the main checkout, where it shows as drift for a recovery child, and with none an ordinary child builds the todo.

**`receipt`.** The first todo, in T0-then-wave order, that the wave state holds as `committed`, whose `landed` commit is HEAD, and that has no passed receipt: the commit landed and its receipt did not. That commit's paths show in `drift`, so recovery is also required.

The wave keys never change `nextTodo`, `activeTodo`, `resumeEligible`, or a receipt rule.

## Resume rules after a change

A reviewed plan change during a build is one `amend` receipt in the same build file and receipt chain. A build record with no `amend` receipt is checked as before.

- **Approval in force.** The `approval` of the last `amend` receipt, or the record's `approval` when there is none. The spec digest and the live review are compared with it (`SPEC_CHANGED`, `APPROVAL_CHANGED`).
- **Reference snapshot.** The `after` snapshot of the last `amend` receipt, or the baseline. The gate record's sources and the evidence index citations are compared with its bytes (`APPROVAL_BASELINE_MISMATCH`, `CITATION_DRIFT`). A source it cannot supply is read from the first later receipt snapshot that can, or else from the working tree as drift, by the Resume rules; a chain it holds in part keeps the mismatch until a new round's amend receipt takes the rest in. The baseline itself is still checked against the record's first approval.
- **An amend receipt.** No todo is active (`RECEIPT_ORDER`). Its `todo` is `plan` and its `state` is `amended`. `approval` holds `specDigest`, `round`, `verdict`, and `gateRecordDigest` and nothing else, its verdict is OKAY, and its round is above the round of the approval before it. `checks` and `prerequisites` are empty, and `note` names the change. From the last recorded state to its `after` snapshot, nothing outside the plan directory changed, apart from HEAD, the reports the baseline declares, and the paths it late-includes. A miss is `AMENDMENT`. `commit` names the after-state HEAD, or is `{"none": "<reason>"}` where git ignores the plan directory or the project has no git; a miss is `COMMIT`.
- **Passed todos.** A pass receipt's `todoDigest` equals the digest of its todo in the plan as it is; a todo that is missing or whose digest differs is `PASSED_TODO_CHANGED`. A pass receipt without `todoDigest` is accepted only when no `amend` receipt follows it; otherwise it is `AMENDMENT`.
- **Earlier receipts.** A block, recovery, or fix receipt before the last `amend` receipt may name a todo the plan no longer has, and is not checked for dependency order or for every todo having passed. A pass receipt keeps every rule.
- **Rechecks.** An `amend` receipt clears the recorded rechecks, the changed-path list, and a `blocked` last state, because the new review read the code as it is. A path any receipt late-includes never enters the changed-path list; a later change to it does.
- **Boxes.** A Done box needs a pass receipt (`DONE_WITHOUT_RECEIPT`); a pass receipt with an Open box is reconciled.
- **Keys.** `approval` only on an `amend` receipt, and `todoDigest` only on a `pass` receipt (`RECEIPT_FIELD`).
- **`amendRefusal`.** Resume mode adds this key when one of the receipt command's first three refusals of an `amend` receipt applies. They are, in order: the reviews file holds a result review round (a `## Result review` or `### Result round <n>` heading); a pass receipt has no `todoDigest`; a todo is active. The value is the first reason that applies, as text, so it names an active todo only when the other two do not hold. Any other build gets no such key. The validator exports the check as `amendRefusal(receipts, reviewsText)`.

In plan and review modes, when the build file holds receipts, the validator also applies the Passed todos and Boxes rules, and the required check ids of each pass receipt (`MISSING_CHECK`), from the build file alone. So the writer's run and the reviewer's run refuse a changed built todo before the build resumes. A build file that cannot be parsed is reported in resume mode only.

`nextTodo` keeps its rule.

## Error codes

| Code | Meaning |
| --- | --- |
| PLAN_FILES | The plan directory, the links line, or the evidence index file |
| PLAN_SIZE | A spec and evidence index over 125 KB together, outside resume mode |
| FRONTMATTER, SECTION, QUESTIONS, DESIGN, OPENDESIGN, PLACEHOLDER | Plan shape |
| BEHAVIOR | The `## Behavior` section, its lines, and the `Serves` field |
| FIELD_CAP | A field past its hard cap |
| REQUIREMENT_ID, GAP_MAP, SUCCESS_MAP | Identifiers and gap mapping |
| TODO, DEPENDENCY, WAVE, FINAL_WAVE | Todos, dependency graph, waves, and gates |
| SLICE | Slice lines in the execution strategy |
| SLICE_SIZE | A slice that holds more than 12 todos |
| SCOPE | A gate record `scope` that differs from the plan's scope, in review mode |
| EVIDENCE_INDEX | Malformed evidence index |
| CITATION, EXCERPT, CITATION_DRIFT, PATH, PLANNED_EXISTS, UNINDEXED_CITATION | Citations |
| COVERAGE, FRONTIER, FLOW, BASELINE | Investigation record |
| GATE_RECORD, GATE_EVIDENCE, GATE_BLOCKER, PLANNED_QA_AS_EVIDENCE, VERDICT, STATUS, RENDERED_MISMATCH | Review round |
| STALE_REVIEW, SOURCE_DRIFT | The review no longer matches the current plan or sources |
| BUILD_RECORD, SNAPSHOT_MISSING, SNAPSHOT_CORRUPT, REPOSITORY_MISMATCH, APPROVAL_BASELINE_MISMATCH | Build file and snapshots |
| SPEC_CHANGED, APPROVAL_CHANGED | The approval in force no longer holds: the one the build started from, or the last amend receipt's |
| RECEIPT_CHAIN, RECEIPT_ORDER, RECEIPT_FIELD, DEPENDENCY_ORDER, PASS_WITHOUT_CHECKS, MISSING_CHECK, COMMIT, DONE_WITHOUT_RECEIPT | Receipts |
| AMENDMENT | An amend receipt outside its rules, or a pass receipt without `todoDigest` before one |
| PASSED_TODO_CHANGED | A todo with a pass receipt that is no longer in the plan, or whose digest differs |
| FORMAT_1 | A format 1 record; finish it on the old install |
| STATE_DRIFT, PREREQUISITE_FAILED | The current state or a premise no longer matches the record |
| UNREADABLE | The plan cannot be read |
