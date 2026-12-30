# todo-model-suggestions examples

## Prompt

> Suggest models for this plan. T0 is setup. T1 is Done. T2 is an open one-line permission change with a direct test. T3 is an open routine test update. T4 is Open but has a pass receipt. T5 is an open mechanical copy edit. F1 is the final compliance check. My only allowed routes are the three synthetic catalogue entries below, with no fallbacks. Use the public evidence supplied in this fixture. On my last T3 attempt, the provider timed out before it reached the test.

Fixture facts, not live model claims: the host lists `example/small`, `example/large#high`, and `example/alternate#high` with tools. E1 (dated and read 2026-12-30) confirms the chain, no fallback, data handling, and effective context for `example/small`. E1 confirms that `example/alternate#high` reaches a provider the owner did not allow. It does not confirm the chain, fallback, data handling or effective child context for `example/large#high`. E2 (same date) positions `example/small` as general and `example/large#high` as premium; it gives no matched quality or task-fit results. E3 (same date) lists lower per-token input and output prices for `example/small` in the same context band and no comparable timing.

## Without skill

I'd suggest `example/large#high` for T2 based on its premium positioning, not proven quality. I'd use `example/small` for the routine test and the copy edit because its list rates are lower. Exclude `example/alternate#high` for the known unapproved provider. The timeout alone is not a reason to upgrade, and the large route's unknowns still matter before a launch.

## With skill

| Todo | Difficulty | Deciding reason | Risk and floor | Suggested exact route (advice) | Choice reason | Evidence and notes |
| --- | --- | --- | --- | --- | --- | --- |
| T2 | simple | One mechanical edit with a direct check | Permission change; premium by positioning | `example/large#high` | Only surviving premium route by dated provider positioning | E1–E3; provider chain, fallback, data handling, effective context, fit, quality, and timing not verified |
| T3 | normal | Known test pattern with bounded checks | Routine; no floor | `example/small` | General tier by dated provider positioning | E1–E3; fit, quality, and timing not verified |
| T5 | simple | Mechanical copy edit with a direct check | Low impact; no floor | `example/small` | Lower comparable list price; adequacy is provisional | E1–E3; fit, quality, and timing not verified |

Evidence: the supplied E1–E3 fixture records, dated and read 2026-12-30. No live sources were used.

Rates and timing: E3 compares the listed per-token rates in the same context band. It does not establish cost per passing todo, expected savings, or timing.

Excluded: `example/alternate#high` is known to reach an unallowed provider.

Skipped: T0 is setup, T1 is Done, T4 has a pass, and F1 is not an implementation todo. No allowed routes were skipped.

Reassessment: the T3 timeout is an infrastructure failure. It does not show that the model needs stronger reasoning.

Advice only. No model selection, retry, or build was authorized by this report.
