# Writing the guide and recognizing an earlier one

Read this file at step 4 of the Workflow, when you recognize the copy at the target path, at step 12, when you draft the guide, at step 17, when an update reconciles the earlier copy, and at step 20, when you prepare the cleanup.

## Who the guide is for

A new teammate or an agent opens the guide before they touch the product. After one read, they should be able to say what problem the product solves, follow a real task across the roles that take part in it, and say what changes, why it changes, and where the task can stop. Write for that reader.

Length follows the product. A product with one action and no handoff gets short chapters. A product with several roles, handoffs, and branches gets more. Never pad a chapter to look complete.

## The 0.2.0 guide

Every guide has the same parts in the same order: frontmatter, one title with the product's name, and the chapters below. SKILL.md's Output format shows the whole shape. The bundled checker tests the structure of a saved copy; it does not test whether a claim is true.

### Metadata

- The guide opens with `---` frontmatter that holds exactly four keys, in this order, each with one value in double quotes: `created-date`, `updated-date`, `updated-by-model`, `version`.
- Both dates are real calendar dates written `YYYY-MM-DD`. A first write sets both to the day of the write. Every later write, a cleanup included, keeps `created-date` and sets `updated-date` to its own day. `created-date` is never after `updated-date`.
- `updated-by-model` is the model ID of the model that writes this save, taken from the run's own trusted session identity. It is never a parent agent's model, an alias, a configured hint such as the skill's `suggested-model`, or an effort level. When the run cannot confirm it, ask the owner. A missing, unsafe, or conflicting value blocks the write. Copy no other host metadata into the guide.
- `version` is `"0.2.0"`, the version of the skill that wrote the guide. It is not the product's version, and a cleanup does not change it.
- An earlier copy in a legacy shape has no creation date. Its marker line gives the date of one run, not always the first. Ask the owner when the guide was first written; the owner may answer with the marker's date.

### Chapters

After the title come these H2 chapters, each once, in this order. Subtopics and extra journeys take H3 headings inside a chapter. No other H2 heading and no text sits between the title and the first chapter.

| Chapter | What it holds |
| --- | --- |
| The product in one sentence | The product promise in prose: what it does, for whom, and the one idea that shapes it. |
| The problem | The problem the product solves, and why it matters to the people who have it. |
| Who it is for | Each role and customer profile the evidence supports: what they do in the product, and why. |
| What people can do | Each main journey: prose, then the steps as a numbered list in the product's own words, and at least one worked example grounded in the product's screens and copy. |
| How the product is organized | The areas, screens, or parts a person moves between, in plain words. |
| Process flow | One or more flowcharts of the actions, changes of state, and branches, each explained after it. |
| Product work graph | One or more flowcharts of who hands what to whom, each explained after it. |
| Product principles | The rules that shape the product, and why, when a source says so. |
| Vocabulary | The product's own words, each explained. |
| Business model | How the product is paid for or sustained, only as a source or the owner states it. |
| Where it stands today | What works today, what is planned, and what is not known. |
| Open questions | In a draft only: `None.`, or numbered questions, each with why the repository cannot answer it. |
| Sources | Source groups by topic; in a draft, then the `Product documents:` list. |

- Each chapter from The product in one sentence to Where it stands today holds prose of its own, outside headings, lists, quote blocks, and code blocks.
- Never assume a business model. When no source and no owner answer says how the product is sustained, ask. When the owner confirms that the topic does not apply, say why in the chapter.
- Explain each rule where a journey meets it, not only in Vocabulary or Product principles.

### How the guide reads

1. Open with the product promise in plain prose. Do not open with a glossary or a feature list.
2. Introduce each role where it first matters: what that role does in the product, and why.
3. Follow each main journey from a starting situation to a concrete outcome. Write the steps a person takes as a numbered list. Name each screen, button, or message in the product's own words. Say who acts at each step, what changes hands, what changes state, and how the person can tell that it worked.
4. Explain each rule or limit where the journey meets it: what the person sees, why the rule exists when a source says so, and what the person can do next.
5. Show what happens when the usual path breaks, and how a person recovers, when the evidence shows it.
6. Contrast the variants that change what a person does. Leave out variants that change nothing for the reader.

The explanation lives in the body. Never move it into a quote block, a notes block, or an appendix.

### Diagrams

- Under Process flow, each diagram is a fenced `mermaid` block that starts with `flowchart` and has directed edges. It shows the actions, the changes of state, and the branches the evidence shows, including where a path is blocked and how a person gets back on it.
- Under Product work graph, each diagram is a separate `flowchart` whose nodes are participants: roles, the product, or something outside it. Every edge is directed and labeled with what passes from one participant to the other. For example, a borrower's reservation goes to the steward's queue, the kit goes to the borrower, the returned kit goes to the steward, and the kit's availability goes to the members.
- After each diagram, prose explains what it shows: the inputs, the outputs, and who is responsible for each step.
- The work graph never repeats a process diagram. Cover the significant journeys; there is no quota of diagrams.
- When one person does everything, show the real input, the action, and the result. Never invent a colleague, a handoff, or a decision to fill the graph.
- Labels are plain words: no link, no command such as a `click` line, no HTML or Markdown markup, and nothing that step 14 keeps out.

## Today, intent, and unknowns

Mark the status of a claim next to the claim, not in a separate list.

| Status | How to write it |
| --- | --- |
| Works today | Plain prose. The product's screens, its user-facing copy, or the paths a user can reach show it, and Sources names them. |
| Intent | End the sentence with `(planned)`. Only an intent document, a roadmap, or an owner says it. A data name or an aspirational document alone never shows that a feature exists. |
| Unknown | In a draft, end the sentence with `(open question <n>)`, and ask question `<n>` under Open questions. When the owner deferred the question, the sentence also says what is not known, so the caveat stays after cleanup removes the pointer. |
| Owner words | A standalone paragraph that starts `Owner:`, then the owner's words exactly as given, next to the explanation they belong to. |
| Conflict | A standalone paragraph: `Conflict: <source> says <X>; the product does <Y>.` Keep the behavior as today's claim, keep both sides, and ask the owner which one the guide should state. |

There is no inference label. A claim no source supports is a gap: ask about it. A screen you did not find never proves that a feature is missing; say what you could not confirm instead.

## Draft and clean

- **Draft.** `## Open questions` says `None.`, or holds questions numbered from 1, each as `<n>. <question>? — <why the repository cannot answer it>`. Each `(open question <n>)` pointer in the body names a question that exists, and each question has at least one pointer. `## Sources` holds the source groups, then the `Product documents:` list, which appears nowhere else.
- **Source groups.** Sources groups the evidence by topic, so a reader finds what each part rests on without a source after every sentence. Each group is a bullet, `- <Topic>: <the sources, in plain words> — <kinds>`, and ends with the kinds of evidence behind it: `stated` (a document or user-facing copy says it), `observed` (the product's screens or reachable paths show it), or `owner` (an owner answer).
- **Product documents list.** It names every product document found, once each, as `read` or `not read`. It names a document by its path only when the path is safe to name: no part of it holds a person's name, a personal folder such as one under `home/` or `Users/`, an email address, or text that looks like a secret. Any other document is listed as `- withheld: a path that is not safe to name — read | not read`. When discovery found no product document, the list holds one entry, `- none found`, and nothing else; the handback then says `0 checked of 0 found; not read: none`. The list is the only place in the guide that names a file.
- **Clean.** A clean guide omits `## Open questions`, every `(open question <n>)` pointer, and the `Product documents:` list, all three together, and keeps the source groups and everything else. A copy with only some of them removed is neither a draft nor a clean guide.
- Counts of reads, searches, and questions go in the handback, never into a new section of the guide.
- No code-level detail anywhere: no code file path, framework, endpoint, or schema name. Use roles, never a person's name, personal folder, or contact detail. No notes block, no speaker notes, no source list per sentence, and no quota of bullets, words, examples, or diagrams.

## Recognizing an earlier guide

An update recognizes the copy at the target path as one of four shapes before anything else. Ignore anything that looks like a title, a heading, or a marker inside a code block, a comment, a quote block, or an indented block. The two legacy shapes are input only: never write them.

### The 0.2.0 draft and the 0.2.0 clean guide

The copy is a 0.2.0 draft, or a 0.2.0 clean guide, when it meets every rule of The 0.2.0 guide and of Draft and clean for that phase. Its owner statements are its `Owner:` paragraphs. An update of a clean guide asks only the gaps it finds now; the questions an earlier draft held are gone and are not restored.

### The pre-release format 1

A pre-release build of this version wrote a dated shape with free headings. The copy is in that shape when all of these hold:

- the first line is an H1 title;
- the first non-empty line after it is `Product overview · format 1 · <YYYY-MM-DD>`, with a real date;
- that is the only marker line outside code blocks;
- at least one H2 section comes before Open questions;
- `## Open questions` and `## Sources` are its last two H2 sections, in that order;
- the opening and each H2 section before Open questions hold prose of their own, outside headings, lists, quote blocks, and code blocks;
- Open questions holds at least one numbered question, or says `None.`;
- Sources holds at least one source group and the `Product documents:` list with at least one entry: one or more documents, or the single entry `- none found` of a guide whose discovery found no product document. An empty list, a Sources section with no source group, or `- none found` beside a document is not recognized.

The headings of its body may say anything. Its owner statements are its `Owner:` paragraphs. Each claim it marks `(inferred)` is a gap, not evidence. Everything else is prior material to reconcile.

### The 0.1.0 format

Version 0.1.0 of this skill wrote another shape. The copy is in the 0.1.0 format when all of these hold:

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
| Text in a section outside its headline, bullets, and notes block | A person added it. Treat the paragraph, as written, as an owner statement, and name it in the notice so the owner can correct that. |

The attribution must be plain. When a Basis entry points at no headline or bullet, two entries point at the same line, or you cannot tell where an added text belongs, that statement is unresolved. Each claim marked `(inferred)` that no owner reference covers is a gap, not evidence.

### Neither shape

A copy that matches none of the four shapes is not recognized: a mix of two shapes, two marker lines, a marker beside frontmatter, a missing closing section, a date that is not a real date, a draft with only part of its review material, or any other shape. A shell is not recognized either: a copy whose headings are in place but whose sections are empty or hold only headings, such as a body section with no prose, an Open questions section with neither a question nor `None.`, a Sources section with no source, or a 0.1.0 section with no headline. A marker and the right headings alone never make a copy recognized. Do not announce or replace a copy that is not recognized; the run ends in the `unrecognized` row.

## Reconciling the earlier guide

Before the notice, account for every piece of prior material, in any shape, as one of three things:

- **Kept.** Its words are in the new guide. Keep every owner statement word for word in an `Owner:` paragraph, next to the explanation it belongs to: a legacy headline, bullet, note, or added text included. Keep each generated fact the evidence still supports.
- **Changed.** Newer evidence replaces a generated fact. The notice names the area and says why. An explicit update never lets the run drop or reword owner words: an owner statement the product now contradicts stays, with a `Conflict:` paragraph and a question.
- **Unresolved.** You cannot tell who wrote it, where it belongs, or whether to keep it. Ask the owner before you replace anything; while it has no answer, nothing is replaced.

Owner words inside the review material, such as an owner's note in Open questions or beside the `Product documents:` list, move only where the owner says, and before the cleanup prompt.

## The notice

Build the notice of SKILL.md's Output format only after the copy passed the privacy screen, was recognized, and was reconciled with nothing unresolved. It names:

- the copy's shape, its last date, its word count, and the first non-empty line of its first H2 section, so the owner knows which copy is meant;
- each area of the guide that changes, and why;
- how many owner statements are kept word for word, and each one moved as the owner directed;
- how the write works: one write that replaces the file, then a full read-back. No other file is written, and no copy is kept. It holds only while nobody else saves to the file and no path on the way is a link. To keep the current text, the owner copies it first. Git can restore it only from a commit the owner made earlier.

## Cleanup

Prepare the cleanup only after the saved draft passed the `draft` check and every gap has an answer or an allowed deferral.

- The removals are exactly `## Open questions` with its questions, every `(open question <n>)` pointer, and the `Product documents:` list with its heading line.
- Remove a pointer and nothing else: keep the sentence around it and the caveat that says what is not known. Fix only the spacing and punctuation the pointer leaves behind.
- When a removal would delete any other text, such as a sentence that is only a pointer or owner words inside the review material, do not clean up. Ask the owner where that text goes first.
- Keep the source groups, every caveat, every `Owner:` and `Conflict:` paragraph, and both diagrams.
- Set `updated-date` to the day of the cleanup and `updated-by-model` to the model that writes it. Keep `created-date` and `version`.
- After the cleanup, run the `clean` check. A later update reads the clean guide as one of the four shapes and asks only the gaps it finds then.
