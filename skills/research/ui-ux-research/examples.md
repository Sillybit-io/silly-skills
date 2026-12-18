## Prompt

> A planning agent launched the researcher for one topic. Note workspace: `alpha`, run `cedar`. `docs/plans/research/` is empty, every directory on the way is a real directory with no link, only regular text files are created there, and the coordinator alone assigns note names. Topic 3. Assigned note name: `2026-12-17-cedar-topic-3.md`. Budget: 13 sources, 13 rows. Question: In our settings page, the Billing tab panel loads from the server and takes about two seconds; the other panels are already loaded. Should a tab show its panel as soon as it gets keyboard focus, or only when the person presses Enter or Space?

This scenario is illustrative, not a recorded run. Rows 1 and 2 quote the WAI-ARIA Authoring Practices tabs pattern; their read time belongs to this illustration. The demo at `tabs-demo.example.com` and the sign-in page at `app.example.net` are made up, so their rows are labelled fixtures, not live findings. Both branches get the same pages.

## Without skill

A competent agent finds the tabs pattern, opens the demo, and writes a note at the assigned name. Its advice is close to right. It reports what it saw in the demo as fact, with no viewport or state, treats the guideline as a rule for every tab list, and saves two screenshots next to the note.

```markdown
# Tabs activation

The ARIA tabs pattern says tabs should activate automatically on focus. The tabs demo also loads its panels when you press Enter, with a short spinner, and on mobile the tabs overflow.

Since Billing is slow, use manual activation (Enter/Space) for all tabs.

Screenshots: docs/plans/research/tabs-demo-desktop.png, docs/plans/research/tabs-demo-mobile.png
```

## With skill

The question asks how an interface should behave, so it stays. The task carries the workspace assurance and an assigned name, so the child writes only `docs/plans/research/2026-12-17-cedar-topic-3.md`. It reads the guidance and the demo's text snapshots first. It then sets two viewport sizes, presses two keys in the demo, and takes two temporary screenshots, within the limits of four examples, two viewports, six captures, and six actions. A second demo asks for sign-in, so the child stops there and closes that tab. It saves no image, and the note holds text only. The note is written once, and the reply is one line.

````markdown
# Research: tab activation with a slow panel

Date: 2026-12-17. Asked by: the calling agent. Context: settings page; the Billing panel loads from the server in about two seconds, by the caller's measure; the other panels are already loaded.

## Questions

1. Should a tab show its panel as soon as it gets keyboard focus, or only on Enter or Space, when the Billing panel takes about two seconds to load?

## Answers

1. Tab activation
   - Observed: One public demo moves focus with the arrow keys and shows a panel only on Enter or Space, with a loading message after Enter; at a narrow width its tab row scrolls sideways. Rows: 3, 4, 5. Rows 4 and 5 are unverified observations with no quote.
   - Guidance: The tabs pattern recommends activation on focus only when panels show without noticeable latency, and warns that otherwise it slows focus movement; it describes manual activation with Space or Enter. Rows: 1, 2.
   - Inference: Billing takes about two seconds, so arrowing past it with activation on focus would start a slow load each time, which is noticeable latency. Reasoning, not a measured result.
   - Recommendation: Adapt: use manual activation, Enter or Space, for this tab list while the Billing panel loads from the server; switch to automatic activation only if every panel is preloaded and shows without noticeable latency. Rows: 1, 2, 3. Advice, not a documented fact.
   - Test it: Tab into the list and move with the arrow keys; check that no panel loads until Enter or Space. Check Billing on a slow connection, check that a screen reader announces the selected tab, and repeat at 1280×800 and 390×844.

## Ledger

| # | Claim | Link | Read time | Handle | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Activation on focus is recommended only without noticeable latency — "It is recommended that tabs activate automatically when they receive focus as long as their associated tab panels are displayed without noticeable latency." | <https://www.w3.org/WAI/ARIA/apg/patterns/tabs/> | 2026-12-17 10:02 UTC | rolling 2026-12-17 | verified |
| 2 | Slow panels make activation on focus costly — "Otherwise, automatic activation slows focus movement, which significantly hampers users' ability to navigate efficiently across the tab list." | <https://www.w3.org/WAI/ARIA/apg/patterns/tabs/> | 2026-12-17 10:02 UTC | rolling 2026-12-17 | verified |
| 3 | The demo opens a tab only on a key press (fixture page text) — "Arrow keys move between tabs. Press Enter or Space to open one." | <https://tabs-demo.example.com/settings> | 2026-12-17 10:05 UTC | rolling 2026-12-17 | verified |
| 4 | Observation (1280×800, signed out, after Right Arrow then Enter): focus moved to Invoices and the old panel stayed until Enter; then the panel showed a loading message before its content. | <https://tabs-demo.example.com/settings> | 2026-12-17 10:06 UTC | rolling 2026-12-17 | unverified |
| 5 | Observation (390×844, signed out, first load): the tab row scrolled sideways and the last tab was cut off at the right edge. | <https://tabs-demo.example.com/settings> | 2026-12-17 10:07 UTC | rolling 2026-12-17 | unverified |

## Open

- A second demo at `app.example.net/settings` asked for sign-in before showing its tabs — stopped there, tab closed, not observed.
- How the demo sounds with a screen reader — not observed; a browser snapshot does not show it.
````

```text
RESEARCH-NOTE: WRITTEN docs/plans/research/2026-12-17-cedar-topic-3.md (5 rows; 3 verified, 2 unverified)
```

<!-- markdownlint-disable-next-line MD024 -->
## Prompt

> A planning agent launched the researcher with the same question and the same workspace assurance for workspace `alpha`, run `cedar`, topic 3. The task gives no assigned note name. A file listing shows that `docs/plans/research/` is empty.

The pages are the same as in the first scenario.

<!-- markdownlint-disable-next-line MD024 -->
## Without skill

A competent agent picks a free name from the listing, reads the pages, and writes the note there.

```text
Wrote docs/plans/research/2026-12-17-settings-tabs.md with one answer and five sources.
```

<!-- markdownlint-disable-next-line MD024 -->
## With skill

A launched child writes only under the name its caller assigned, and this task assigns none. A free name in a listing is not an assignment, so the child opens no page and writes nothing. It names no note.

```text
RESEARCH-NOTE: NOT WRITTEN (no assigned note name for this topic; nothing was read or written)
```
