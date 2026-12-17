# Writing the guide and recognizing an earlier one

Read this file at step 10 of the Workflow, when you draft the guide, and again at step 16, when an update has to recognize and reconcile the copy at the target path.

## Who the guide is for

A new teammate or an agent opens the guide before they touch the product. After one read, they should be able to say what problem the product solves, follow a real task across the roles that take part in it, and say what changes, why it changes, and where the task can stop. Write for that reader.

Length follows the product. A product with one action and no handoff gets a short guide. A product with several roles, handoffs, and branches gets more. Never pad a guide to look complete, and never add an empty chapter.

## How the guide reads

1. Open with the product promise in plain prose: what the product does, for whom, and the one idea that shapes it. Do not open with a glossary or a feature list.
2. Introduce each role where it first matters: what that role does in the product, and why.
3. Follow each main journey from a starting situation to a concrete outcome. Write the steps a person takes as a numbered list. Name each screen, button, or message in the product's own words. Say who acts at each step, what changes hands, what changes state, and how the person can tell that it worked.
4. Explain each rule or limit where the journey meets it: what the person sees, why the rule exists when a source says so, and what the person can do next.
5. Show what happens when the usual path breaks, and how a person recovers, when the evidence shows it.
6. Contrast the variants that change what a person does. Leave out variants that change nothing for the reader.
7. Use a diagram when it makes a sequence or a branch clearer than the steps alone, and follow it with a paragraph that says what it shows. A product with one step needs no diagram.
8. Group, expand, or leave out topics such as pricing by their relevance and their evidence. A topic with no evidence becomes an open question, not a chapter.
9. End with `## Open questions` and `## Sources`, in that order.

The explanation lives in the body. Never move it into a quote block, a notes block, or an appendix.

## Today, intent, inference, and unknowns

Mark the status of a claim next to the claim, not in a separate list.

| Status | How to write it |
| --- | --- |
| Works today | Plain prose. The product's screens, its user-facing copy, or the paths a user can reach show it, and Sources names them. |
| Intent | End the sentence with `(planned)`. Only an intent document, a roadmap, or an owner says it. A data name or an aspirational document alone never shows that a feature exists. |
| Inference | End the sentence with `(inferred)`. No source says it; it follows from what the sources say or show. |
| Unknown | End the sentence with `(open question <n>)`, and ask question `<n>` under Open questions. |
| Owner words | A standalone paragraph that starts `Owner:`, then the owner's words exactly as given, next to the explanation they belong to. |
| Conflict | A standalone paragraph: `Conflict: <source> says <X>; the product does <Y>.` Keep the behavior as today's claim, and ask under Open questions which one holds. |

When an owner statement disagrees with what the product does, keep the `Owner:` paragraph as the owner's intent, write the behavior as today's claim, add the `Conflict:` paragraph, and ask which one holds.

## Format 1

The guide this version writes:

````markdown
# <Product name>

Product overview · format 1 · <YYYY-MM-DD>

<The product promise, in prose.>

## <A descriptive heading, such as "A loan from start to finish">

<Prose, numbered steps, and a diagram where it helps.>

Owner: <the owner's words, exactly as given>

## Open questions

1. <question> — <why the repository cannot answer it>

## Sources

- <Topic>: <the sources, in plain words> — <stated | observed | owner | inferred>

Product documents:

- `<path of a product document>` — read | not read
````

- The marker line is the first non-empty line after the title: `Product overview · format 1 · <YYYY-MM-DD>`, with the run's date. The guide holds exactly one marker line outside code blocks.
- The body has at least one H2 section before Open questions. Its headings describe what the section teaches; no heading is required.
- `## Open questions` and `## Sources` are the last two H2 sections, in that order. With no open question, Open questions says `None.`
- Sources groups the evidence by topic, so a reader finds what each part rests on without a source after every sentence. Each group ends with the kinds of evidence behind it: `stated` (a document or user-facing copy says it), `observed` (the product's screens or reachable paths show it), `owner` (an owner answer), or `inferred`.
- The `Product documents:` list names every product document found, once each, as `read` or `not read`. It names a document by its path only when the path is safe to name: no part of it holds a person's name, a personal folder such as one under `home/` or `Users/`, an email address, or text that looks like a secret. Any other document is listed as `- withheld: a path that is not safe to name — read | not read`. When discovery found no product document, the list holds one entry, `- none found`, and nothing else; the handback then says `0 checked of 0 found; not read: none`. The list is the only place in the guide that names a file.
- No code-level detail anywhere: no code file path, framework, endpoint, or schema name.
- Use roles, never a person's name, personal folder, or contact detail.
- No notes block, no speaker notes, no source list per sentence, and no quota of bullets, words, sections, examples, or diagrams.

## Recognizing an earlier guide

An update recognizes the copy at the target path as one of two formats before anything else. Ignore anything that looks like a title or a marker inside a code block.

### Format 1

The copy is format 1 when all of these hold:

- the first line is an H1 title;
- the first non-empty line after it is `Product overview · format 1 · <YYYY-MM-DD>`, with a real date;
- that is the only marker line outside code blocks;
- at least one H2 section comes before Open questions;
- `## Open questions` and `## Sources` are its last two H2 sections, in that order;
- the opening and each H2 section before Open questions hold prose of their own, outside headings, lists, quote blocks, and code blocks;
- Open questions holds at least one numbered question, or says `None.`;
- Sources holds at least one source group and the `Product documents:` list with at least one entry: one or more documents, or the single entry `- none found` of a guide whose discovery found no product document. An empty list, a Sources section with no source group, or `- none found` beside a document is not recognized.

The headings of the body may say anything; recognition never asks for a particular chapter. Its owner statements are its `Owner:` paragraphs. Everything else is prior material to reconcile.

### The 0.1.0 format

Version 0.1.0 of this skill wrote another shape. Recognize it only as input. Never write it.

The copy is in the 0.1.0 format when all of these hold:

- the first line is `# <Product name>: product overview`;
- the first non-empty line after it is `Written by extract-product-overview on <YYYY-MM-DD>.`, with a real date;
- its H2 titles are, in this order: `The product in one sentence`, `The problem`, `Who it is for`, `What people can do`, `How the product is organized`, `Product principles`, `Vocabulary`, `Business model`, `Where it stands today`, `Open questions`, `Sources`;
- the only other H2 titles are `What people can do: <area>`, at most three of them, right after `What people can do`;
- each section opens with a bold headline that holds text;
- Sources holds at least one bullet or note that names a source.

In that format, each section held a bold headline, bullets, and a `> Notes:` block that could end with a `> Basis:` list. A Basis entry pointed at the headline as `H` and at bullet `<n>` by its number. Map each owner reference to its words before you drop the old formatting:

| Owner reference in the 0.1.0 copy | The owner statement it gives |
| --- | --- |
| `> - H: owner — <source>` under Basis | The section's bold headline, without the asterisks |
| `> - <n>: owner — <source>` under Basis | Bullet `<n>` of the section, without the hyphen and without an `(inferred)` mark |
| A note claim that ends `[owner: <source>]` | The claim, without the hyphen and the bracket |
| Text in a section outside its headline, bullets, and notes block | A person added it. Treat the paragraph, as written, as an owner statement, and name it in the preview so the owner can correct that. |

The attribution must be plain. When a Basis entry points at no headline or bullet, two entries point at the same line, or you cannot tell where an added text belongs, that statement is unresolved.

### Neither format

A copy that matches neither format is not recognized: a mix of both, a missing closing section, two marker lines, a date that is not a real date, or any other shape. A shell is not recognized either: a copy whose headings are in place but whose sections are empty or hold only headings, such as a body section with no prose, an Open questions section with neither a question nor `None.`, a Sources section with no source, or a 0.1.0 section with no headline. A marker and the right headings alone never make a copy recognized. Do not preview or replace a copy that is not recognized; the run ends in the `unrecognized` row.

## Reconciling the earlier guide

Before the preview, account for every piece of prior material, in either format, as one of three things:

- **Retained.** Its words are in the new guide. Keep every owner statement word for word in an `Owner:` paragraph, next to the explanation it belongs to.
- **Superseded.** The new guide replaces it, and the preview names it with the reason, such as newer evidence from a screen. Generated prose may be superseded by newer evidence. Never supersede owner words silently: name each one in the preview with its reason, and drop it only after the yes.
- **Unresolved.** You cannot tell who wrote it, where it belongs, or whether to keep it. One unresolved item blocks the replacement.

## The preview

Show the preview only after the copy passed the privacy screen, was recognized, and was reconciled with nothing unresolved. It says:

- the copy's format, the date of its marker line, its word count, and the first non-empty line of its first H2 section, so the person knows which copy you mean;
- each area of the guide that changes, and why;
- how many owner statements are kept word for word, and each one superseded, with its reason;
- for a 0.1.0 copy, that the guide moves to format 1;
- how the write works: one write that replaces the file, then a full read-back. No other file is written, and no copy is kept. It holds only while nobody else saves to the file and no path on the way is a link. To keep the current text, the person copies it first. Git can restore it only from a commit the person made earlier.
