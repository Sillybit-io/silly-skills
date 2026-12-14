# Effort audit

Read this file only when the request asks for an effort or model-choice audit. Step 2 (d) fetches what it names, and step 7 (e) judges with it. Without that request, an audit fetches nothing more and judges as it always did.

## Pinned model lines

A pinned model line is a model id with an effort level set beside it: an OpenCode `provider/model#<variant>` line or a `reasoningEffort` key, an `effort:` key in a Claude Code agent file, a Grok Build `model[effort=<level>]` value, or an effort, reasoning, or thinking parameter on an API call. List each one in the inventory with its path, line, model id, and level. A model id with no level set runs at the vendor's default; judge it only when the fetched vendor page names that default.

## Sources, in step 2 (d)

For each pinned model line, fetch into `$audit_tmp` with the same `-D`/`-o` form as the rest of step 2, and record each fetch in the Sources block with its exact URL and HTTP code:

1. The vendor's effort guidance: the vendor's own page that lists the effort or reasoning levels for that model and says what each is for. Find it from the vendor's docs index; do not guess a URL.
2. One independent benchmark page: a page published by someone other than the vendor that reports that model at more than one effort level. Record its URL, HTTP code, and the UTC time you read it. When none turns up, record `no independent benchmark found` and the searches you ran.
3. Optional: the cost report. When the project keeps plans under a directory such as `docs/plans/` and runs on OpenCode, run `bun <this-skill-base>/scripts/cost-report.ts --project <project directory name> --plans <audited project>/docs/plans`, save its output under `$audit_tmp`, and record the command and its exit code in the Sources block. An exit of 2 means no readable session database: say so and go on without it.

The cost report is the only way this audit sees past plans and session data. Never open a plan file, the session database, or a session export directly. Keep only role names, model lines, and figures from its output; it prints no title, directory, or message text.

## Judging, in step 7 (e)

For each pinned model line, ask one question: is the pinned effort above what the fetched sources support?

- The level is supported when the vendor page recommends it for the kind of task the line serves, or the benchmark page shows a gain at that level over the next lower level on a task like it.
- The cost report's rows, when you ran it, show what the level costs this project: tokens, active minutes, and cost per role, and review and result rounds per plan. A row that says `not measured yet` is no evidence either way.
- When the level is above what the sources support, write a finding in Area `models`. Its severity is `minor`, unless a fetched vendor page calls the level unsupported for that model; then the severity scale in SKILL.md decides, where a rejected parameter is `critical`. Quote the page line or the benchmark row it rests on, and propose the lower level in words.
- When a fetch failed, mark the judgement unsupported rather than filling it in from memory, as step 7 says for models.
- Give each pinned line its own "What I checked" row, with the area `effort` and a `clean` result or its finding.

Write no model id, price, or benchmark figure into this skill. Each comes from the pages and the report you fetched in this run.
