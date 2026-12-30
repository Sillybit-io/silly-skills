# todo-model-suggestions examples

## Prompt

> Suggest models for this plan. T0 is setup. T1 is Done. T2 is an open one-line change to a permission rule with a direct test. T3 is an open routine test update. T4 is Open but has a pass receipt. F1 is the final compliance check. My only allowed routes are the two synthetic catalogue entries below. Use the public evidence supplied in this fixture. On my last T3 attempt, the provider timed out before it reached the test.

Fixture facts, not live model claims: both entries are available on the target host with no fallback and the needed tools and context. Fixture evidence E1 (dated and read 2026-12-30) documents both routes. E2 (same date) compares them on a matched coding task: `example/large` is a premium candidate with a quality advantage for permission work. The results tie for routine tests. E3 (same date) shows `example/small` costs less on comparable routine tests. Neither uses a variant.

## Without skill

Use `example/large` for T2 because a permission mistake matters more than the size of the diff. Use `example/small` for T3 because both entries did equally well at routine tests and the small one costs less. The timeout alone is not a reason to upgrade.

## With skill

| Todo | Difficulty | Deciding reason | Risk and floor | Exact eligible route or abstention | Evidence keys and uncertainty |
| --- | --- | --- | --- | --- | --- |
| T2 | simple | One mechanical edit with a direct check | Permission change; premium floor | `example/large`, example only, no variant | E1, E2; quality is measured on the fixture task, not this repo |
| T3 | normal | Known test pattern with bounded checks | Routine; no floor | `example/small`, example only, no variant | E1–E3; cost comparison is for routine tests only |

Evidence: the supplied E1–E3 fixture records, dated and read 2026-12-30. No live sources were used.

Rates and timing: E3 compares cost per passing routine test but supplies no unit rates or timing. No savings estimate.

Skipped: T0 is setup, T1 is Done, T4 has a pass, and F1 is not an implementation todo. No allowed routes were skipped.

Reassessment: the T3 timeout is an infrastructure failure. It does not show that the model needs stronger reasoning.

Advice only. No model selection, retry, or build was authorized by this report.
