# Slide rules

Read this file at step 8 of the Workflow, when you draft the sections. Each H2 section of the document is one slide: the headline and the bullets go on the slide, and the notes are the speaker notes. A new teammate or an agent reads the notes for depth.

## Every section

- One bold headline line of exactly one sentence. It states the point, not the topic: write `**Small bakeries take pre-orders without a phone line.**`, not `**Overview of ordering.**`. Keep periods out of the middle of a headline, version numbers included.
- At most five bullets, each of at most 15 words. A bullet is a plain list line that starts with a hyphen. Keep periods out of the middle of a bullet.
- A bullet that rests on inference alone ends with `(inferred)`, after a space.
- One notes block, a blockquote that opens with `> Notes:`. What does not fit the bullets goes there.
- No code file path, framework, endpoint, or schema name, in the headline, the bullets, or the notes. Only the Sources notes name files, and those are product documents.

## Sections with evidence

This applies to each of the nine sections before Open questions that has evidence.

- Each note claim ends with its label and its source in brackets: `[stated: the README]`.
- After the claims, the notes block holds `> Basis:` and a list with exactly one entry for the headline and one per bullet, by position: `> - H: <label> — <source>`, then `> - 1: <label> — <source>`, `> - 2: ...`.
- Name a source in plain words, such as "the README", "the pickup page", or "the order form", never by its file path.
- The labels are `stated`, `observed`, `inferred`, and `owner`. No other label is valid.

## Sections with no evidence

- The headline is exactly `**Not found in the repository.**`.
- No bullets and no `Basis:` list.
- The notes block points to Open questions, for example `> - See question 2 under Open questions.`
- Open questions holds a matching question.

## What people can do

When the product has more than five capabilities, repeat the section as `## What people can do: <area>`, at most three more times, right after `## What people can do`. Each repeat follows the rules for a section with evidence.

## Open questions

- The headline says how many questions need an owner answer.
- The bullets are the five most important questions, at most.
- The notes are the full numbered list: `> 1. <question> — <why the repository cannot answer it>`. They carry no labels and no `Basis:` list.

## Sources

- The headline says what the document was built from.
- The bullets are the five most important sources or conflicts, at most.
- Each note names one product document and ends with its label or `not read`: `> - README.md — stated`. Each conflict is its own note: `> - Conflict: <document> says <X>; the product does <Y>.`
- The notes name every product document found, read or not.
