## Prompt

> Write a product overview of this repository, so new teammates and agents can learn the product before they work on it. Save it in the repository. Do not ask questions.

The input is a small repository for Kitshelf, a tool-lending service made up for this example. No file exists at `docs/product-overview.md`. Its product evidence, in full:

```text
README.md
  # Kitshelf
  Kitshelf is a web app. Install the dependencies, then start the dev server to work on it.

docs/product/intent.md
  Kitshelf lends shared kits, such as a pressure washer or a tile cutter, to the members of one community workshop.
  There are far fewer kits than members who want them, so access must be fair: a borrower holds at most one kit at a time.
  Stewards keep the kits at the steward desk. A steward hands a kit over at pickup and checks it in when it comes back.
  Planned, not built: a borrower may renew a loan once when nobody else is waiting for that kit.

Reservation screen, for borrowers
  Each kit shows "Available", "Reserved", or "On loan".
  Button on an available kit: "Reserve this kit".
  After a reservation: "Reserved. Collect it from the steward desk." Other borrowers now see the kit as "Reserved".
  When the borrower already has a kit on loan, the button is disabled and the screen says:
  "You already have a kit on loan. Return it before you reserve another."
  The borrower's kit on loan is listed with one link, "How to return". No screen has a renew action.

Pickup screen, for stewards
  List "Ready for pickup": each reserved kit, with a "Hand over" button. After it, the kit shows "On loan".
  List "Out on loan": each kit on loan, with a "Check in" button. After it, the kit shows "Available".

Return guidance, a help page for borrowers
  "Bring the kit back to the steward desk. When the steward checks it in, the kit shows Available again, and you can reserve another one."
```

## Without skill

A competent agent with no skill loaded reads the README, finds the intent document and the screens, and writes the overview in the shape it knows best, a feature list:

```markdown
# Kitshelf — Product Overview

## What it is

Kitshelf is a web app for lending shared kits, such as a pressure washer or a tile cutter, to members of a community workshop.

## Users

- Borrowers
- Stewards

## Features

- Browse kits and see whether each is available, reserved, or on loan
- Reserve an available kit
- One active loan per borrower
- Steward pickup screen with hand-over and check-in
- Return guidance for borrowers
- Loan renewals (planned)

## Getting started

Install the dependencies, then start the dev server.
```

Every line is true, and renewals are marked as planned. But a newcomer still cannot work from it. It lists the screens one by one and never follows a loan through them, so a reader cannot tell who hands the kit over, or that a kit becomes available again only when a steward checks it in. It names the one-loan limit without its reason, fair access to scarce kits, and without what a blocked borrower can do. It mixes setup steps into a product document, names no source, and asks nothing about the gaps the evidence leaves, such as how long a loan lasts.

## With skill

**Steps 1–2.** The request asks for a file and says not to ask, so the run cannot ask. It names no owner file, no other writer, and no link. The loaded instructions do not conflict.

**Steps 3–8.** File-name searches follow the discovery list. Nothing exists at the target path. `docs/product/intent.md` is found by item 3 of the list and is read first; `README.md` is a general match and is read second. Then the run reads the borrower help page for its copy, and the reservation and pickup screens for what they show. It opens no env file and runs no content search. Read: 5 of 120 files, 6 of 50 searches.

**Step 9.** The intent names one main task, borrowing a kit. The run follows it through the reservation screen, the pickup screen, and the return guidance, and notes who acts at each step: the borrower reserves; the steward hands over and checks in. It notes the blocked-borrower message and the missing renew action. Three links stay missing: a loan period, how a renewal would know that nobody is waiting, and what happens to a reservation nobody collects. They become open questions.

**Steps 10–13.** The draft follows format 1. The README holds only setup steps, so no claim rests on it. Renewals end with `(planned)`, and the advice for a borrower who needs a kit for longer ends with `(inferred)`. The run cannot ask, so all three gaps stay under Open questions.

**Steps 14–15 and 18.** This is the `first run` row. Just before the write, the target path is still free. The run writes the guide once, reads it back in full, and the read-back equals the draft. The reply is the handback block:

```markdown
Written: `docs/product-overview.md` — 884 words.
- Read: 5 of 120 files, 6 of 50 searches.
- Product documents: 2 checked of 2 found; not read: none
- Journeys traced: 1: a loan from reservation to check-in
- Conflicts: none found
- Owner statements: none
- Skipped at the budget: none
- Asked: none
- Changed since the last run: first run
- Open questions: 3, each on its own numbered line below
1. How long may a borrower keep a kit before they must bring it back? — No screen, message, or document gives a loan period.
2. How will Kitshelf know that nobody is waiting for a kit, so a renewal can go ahead? — The planned renewal depends on it, and no screen shows who is waiting.
3. What happens to a reservation that nobody collects? — The pickup screen lists reserved kits but shows no time limit and no way to cancel.
```

The file it wrote at `docs/product-overview.md`:

````markdown
# Kitshelf

Product overview · format 1 · 2026-12-17

Kitshelf lends a small set of shared kits, such as a pressure washer or a tile cutter, to the members of one community workshop. There are far fewer kits than members who want them, so one idea shapes the whole product: every member should get a fair turn. This guide follows one loan from the reservation to the return, explains the rule that keeps turns fair, and says what is planned but not built.

## Two roles share every loan

A borrower is a workshop member who needs a kit for a job. A borrower reserves a kit, collects it, uses it, and brings it back.

A steward keeps the kits at the steward desk. A steward hands each kit over at pickup and checks it in when it comes back.

Kitshelf does not move kits itself. It tells a borrower what they can reserve, and it tells a steward what to hand over and what is still out. A kit changes hands twice in every loan, and a steward is there both times.

## A loan from start to finish

A borrower needs the tile cutter for a weekend job. This is the path the borrower and a steward take.

1. The borrower opens the reservation screen. Each kit shows Available, Reserved, or On loan. The tile cutter shows Available.
2. The borrower presses **Reserve this kit**. The screen answers "Reserved. Collect it from the steward desk." Other borrowers now see the tile cutter as Reserved, so nobody else can take it.
3. At the desk, a steward opens the pickup screen. The tile cutter is in the **Ready for pickup** list. The steward gives the borrower the kit and presses **Hand over**. The kit now shows On loan.
4. The borrower does the job. On the reservation screen, their kit on loan has one link: **How to return**.
5. The borrower brings the kit back to the steward desk. The steward finds it in the **Out on loan** list and presses **Check in**.
6. The kit shows Available again. The tile cutter is ready for the next member, and the borrower can reserve another kit.

The loan ends at step 6, not when the borrower walks in with the kit. Until a steward presses Check in, the kit still counts as on loan for everyone, the borrower included.

```mermaid
flowchart LR
  available["Available"] -->|"Borrower: Reserve this kit"| reserved["Reserved"]
  reserved -->|"Steward: Hand over"| onloan["On loan"]
  onloan -->|"Steward: Check in"| available
```

The diagram shows the three states a kit moves through, and who moves it at each arrow. Only the first arrow belongs to the borrower. The other two happen at the steward desk, with the kit in hand.

## Why a borrower holds only one kit

A borrower holds at most one kit at a time. The product intent gives the reason: there are far fewer kits than members who want them, and the limit keeps access fair.

A borrower meets the rule on the reservation screen. While they have a kit on loan, the Reserve button is disabled, and the screen says "You already have a kit on loan. Return it before you reserve another."

A blocked borrower has one way forward: finish the job, bring the kit back to the steward desk, and wait for the steward to check it in. Once their kit shows Available again, the Reserve button works for them. No screen offers a way to hold a second kit or to wait in line for one.

How long a borrower may keep a kit is not known. (open question 1)

## Renewals are planned, not built

A borrower cannot renew a loan today. No screen has a renew action; the only link on a kit on loan is How to return.

The product intent plans one change: a borrower may renew a loan once when nobody else is waiting for that kit. (planned) No screen shows who is waiting for a kit today, so how Kitshelf would know that nobody is waiting is still open. (open question 2)

Until renewals exist, a borrower who needs a kit for longer brings it back and reserves it again once a steward has checked it in, if no other member reserved it first. (inferred)

## Open questions

1. How long may a borrower keep a kit before they must bring it back? — No screen, message, or document gives a loan period.
2. How will Kitshelf know that nobody is waiting for a kit, so a renewal can go ahead? — The planned renewal depends on it, and no screen shows who is waiting.
3. What happens to a reservation that nobody collects? — The pickup screen lists reserved kits but shows no time limit and no way to cancel.

## Sources

- Purpose, the one-kit rule and its reason, the two roles, and planned renewals: the product intent — stated
- The loan steps, the states a kit shows, and the blocked-borrower message: the reservation screen and the pickup screen — observed
- Returns and check-in: the return guidance for borrowers and the pickup screen's Check in button — observed
- What a borrower does until renewals exist — inferred

Product documents:

- `docs/product/intent.md` — read
- `README.md` — read
````

A newcomer can now answer five questions from the guide alone, and each answer matches the input:

1. Why limit loans? There are far fewer kits than members who want them, and the limit keeps access fair. The intent says so.
2. Who reserves and who hands off? The borrower reserves on the reservation screen; a steward hands the kit over at the desk. The two screens show it.
3. When is the kit available again? When a steward presses Check in, not when the borrower walks in. The pickup screen and the return guidance show it.
4. What can a blocked borrower do? Bring their kit back and wait for check-in; then the Reserve button works again. The blocked message says so.
5. Can they renew today? No. Renewals are planned, and no screen has a renew action.

The guide makes no claim about pricing, names no person, and names files only in its `Product documents:` list.

<!-- markdownlint-disable-next-line MD024 -->
## Prompt

> Update the product overview.

The input is the same Kitshelf repository as the first scenario, with two differences. Version 0.1.0 of this skill wrote `docs/product-overview.md` on 2026-12-01, and the owner then edited it. The file `docs/product-overview.previous.md` still holds a backup that 0.1.0 made of an even earlier copy. The run is the owner's own session, so it can ask. The copy at the target path, in full:

````markdown
# Kitshelf: product overview

Written by extract-product-overview on 2026-12-01.

## The product in one sentence

**Kitshelf lends shared workshop kits to members, one kit at a time.**

- Members reserve a kit and collect it from a steward

> Notes:
>
> - Each borrower holds at most one kit. [stated: the intent document]
>
> Basis:
>
> - H: stated — the intent document
> - 1: observed — the reservation screen

## The problem

**Members want the same few kits, so without a rule a few members would hold them all.**

- There are far fewer kits than members who want them

> Notes:
>
> - Access must be fair. [stated: the intent document]
>
> Basis:
>
> - H: inferred — the intent document
> - 1: stated — the intent document

## Who it is for

**Members of one community workshop who need a tool for a single job.**

- Borrowers reserve and return kits
- Stewards hand kits over and check them in

> Notes:
>
> - Stewards are volunteers, so the desk opens only at set hours. [owner: the owner]
>
> Basis:
>
> - H: owner — the owner
> - 1: observed — the reservation screen
> - 2: observed — the pickup screen

We are starting with the wood shop members and will add the metal shop later.

## What people can do

**Borrowers reserve, collect, and return kits, and stewards hand them over and check them in.**

- Reserve an available kit
- Collect it from the steward desk
- Bring it back for check-in

> Notes:
>
> - A kit shows Available again after check-in. [stated: the return guidance]
>
> Basis:
>
> - H: observed — the reservation and pickup screens
> - 1: observed — the reservation screen
> - 2: stated — the reservation screen
> - 3: stated — the return guidance

## How the product is organized

**Kitshelf has a screen for borrowers, a screen for stewards, and a help page.**

- The reservation screen is for borrowers
- The pickup screen is for stewards

> Notes:
>
> - The help page tells borrowers how to return a kit. [stated: the return guidance]
>
> Basis:
>
> - H: observed — the screens
> - 1: observed — the reservation screen
> - 2: observed — the pickup screen

## Product principles

**Access to scarce kits must be fair.**

- Nobody keeps a kit for more than two weeks

> Notes:
>
> - The one-kit limit keeps turns fair. [stated: the intent document]
>
> Basis:
>
> - H: stated — the intent document
> - 1: owner — the owner

## Vocabulary

**Four words carry the product: kit, borrower, steward, and check-in.**

- Check-in: the steward marks a returned kit as Available

> Notes:
>
> - A steward keeps the kits at the steward desk. [stated: the intent document]
>
> Basis:
>
> - H: inferred — the screens
> - 1: observed — the pickup screen

## Business model

**Not found in the repository.**

> Notes:
>
> - See question 1 under Open questions.

## Where it stands today

**Renewals are planned and not built yet.**

- No screen offers a renew action

> Notes:
>
> - A borrower may renew once when nobody is waiting, later. [stated: the intent document]
>
> Basis:
>
> - H: stated — the intent document
> - 1: observed — the reservation screen

## Open questions

**One question needs an owner answer.**

- Does the workshop charge members for a loan?

> Notes:
>
> 1. Does the workshop charge members for a loan? — No screen or document mentions a charge.

## Sources

**The overview rests on the intent document, the two screens, and the return guidance.**

- The intent document: why the product exists and its one-kit rule
- The reservation and pickup screens: what borrowers and stewards do

> Notes:
>
> - docs/product/intent.md — stated
> - README.md — stated
````

<!-- markdownlint-disable-next-line MD024 -->
## Without skill

A competent agent with no skill loaded reads the existing overview, keeps its shape, and edits it in place. It reads `docs/product-overview.previous.md` too, because the name looks like a product document, and finds nothing newer there. It saves without asking, because the request said to update, and replies:

```markdown
Updated docs/product-overview.md: refreshed the date and added the blocked-borrower message to "What people can do". The older copy in docs/product-overview.previous.md was out of date, so I left it alone.
```

The change it made to the file:

```diff
-Written by extract-product-overview on 2026-12-01.
+Written by extract-product-overview on 2026-12-17.
@@ What people can do @@
 - Bring it back for check-in
+- A borrower with a kit on loan cannot reserve another
```

The owner's words survive, because the agent changed almost nothing. That is also the problem: the overview still reads like a set of slides, with the explanation hidden in notes, and the newcomer still cannot follow a loan from reservation to check-in. The agent replaced the file without a preview or a yes, kept no record of which lines were the owner's, and treated an old backup as a source.

<!-- markdownlint-disable-next-line MD024 -->
## With skill

**Steps 1–2.** The request asks to update the product overview. The run is the owner's session, so it can ask. The loaded instructions do not conflict.

**Steps 3–8.** A file exists at the target path. The run reads it in full first and screens it: it holds no secret and no personal data. The discovery list then finds `docs/product/intent.md` and `README.md`. The retired backup path plays no part: the run never looks it up, so it is not found, read, counted, or named, and nothing writes or deletes it. The run reads the help page and the two screens, as in the first scenario. Read: 6 of 120 files, 6 of 50 searches.

**Steps 9–13.** The journey is the same as in the first scenario. The run asks three gap questions in one message: how long a loan may last and whether the product enforces it, how a renewal would know that nobody is waiting, and what happens to a reservation nobody collects. The owner answers only the third: "Stewards cancel a reservation that nobody collects within two days." The pickup screen has no cancel action, so the answer becomes an `Owner:` paragraph, a `Conflict:` paragraph, and an open question.

**Step 16, recognition and reconciliation.** The copy has the 0.1.0 title, the dated marker line, and the eleven titles in order, so it is in the 0.1.0 format. The run maps each owner reference to its words:

- `H: owner` under "Who it is for" gives the headline: "Members of one community workshop who need a tool for a single job."
- The note that ends `[owner: the owner]` gives: "Stewards are volunteers, so the desk opens only at set hours."
- `1: owner` under "Product principles" gives bullet 1: "Nobody keeps a kit for more than two weeks"
- The paragraph after the notes of "Who it is for" fits no part of a section, so a person added it: "We are starting with the wood shop members and will add the metal shop later."

Each has a clear place in the new guide, so nothing is unresolved. The generated headlines, bullets, and notes are superseded by the journey and its prose. The business-model question is retained as open question 4.

**Step 16, the preview.** The run shows the preview and asks:

```markdown
Update preview for `docs/product-overview.md`
- Current copy: the 0.1.0 format, dated 2026-12-01, 685 words, opening "**Kitshelf lends shared workshop kits to members, one kit at a time.**"
- Changes: the opening — the product promise and its fairness idea replace the one-sentence headline; a loan from start to finish — new, with six steps and the three states of a kit; the one-kit rule — now says why and what a blocked borrower can do; renewals — marked planned, with an open question on waiting; uncollected reservations — your answer, with a conflict, because the pickup screen has no cancel action; the slide sections, notes, and Basis lists — replaced by prose and grouped sources
- Owner statements: 5 kept word for word, one of them your answer today; none superseded. The paragraph about the wood shop and the metal shop had no label, so it is kept as your words. Say so if someone else wrote it.
- Format: moves from the 0.1.0 format to format 1
- How the write works: one write replaces the file, then a full read-back. No other file is written and no copy is kept. This holds only while nobody else saves to the file and no path on the way is a link. To keep the current text, copy it yourself first; Git can restore it only from a commit you made.
Replace `docs/product-overview.md` with the new guide? Answer yes or no.
```

The owner answers "yes".

**Steps 16 and 18.** The run reads the whole target again; it is the copy it previewed. This is the `approved` row. The run replaces the file in one write, reads it back in full, and the read-back equals the draft. The reply is the handback block:

```markdown
Written: `docs/product-overview.md` — 1098 words.
- Read: 6 of 120 files, 6 of 50 searches.
- Product documents: 3 checked of 3 found; not read: none
- Journeys traced: 1: a loan from reservation to check-in
- Conflicts: 1, marked in the guide
- Owner statements: 5 kept word for word
- Skipped at the budget: none
- Asked: 3 of at most 5 gap questions, 1 answered
- Changed since the last run: the format, the opening, a loan from start to finish, the one-kit rule, renewals, uncollected reservations, Open questions, Sources
- Open questions: 4, each on its own numbered line below
1. Does Kitshelf enforce the two-week limit, or do stewards keep it by hand? — No screen shows a loan period or a due date.
2. How will Kitshelf know that nobody is waiting for a kit, so a renewal can go ahead? — The planned renewal depends on it, and no screen shows who is waiting.
3. How does a steward cancel a reservation that nobody collects? — The owner says stewards cancel after two days, and the pickup screen has no cancel action.
4. Does the workshop charge members for a loan? — No screen or document mentions a charge.
```

The file it wrote at `docs/product-overview.md`:

````markdown
# Kitshelf

Product overview · format 1 · 2026-12-17

Kitshelf lends a small set of shared kits, such as a pressure washer or a tile cutter, to the members of one community workshop. There are far fewer kits than members who want them, so one idea shapes the whole product: every member should get a fair turn. This guide follows one loan from the reservation to the return, explains the rule that keeps turns fair, and says what is planned but not built.

Owner: Members of one community workshop who need a tool for a single job.

Owner: We are starting with the wood shop members and will add the metal shop later.

## Two roles share every loan

A borrower is a workshop member who needs a kit for a job. A borrower reserves a kit, collects it, uses it, and brings it back.

A steward keeps the kits at the steward desk. A steward hands each kit over at pickup and checks it in when it comes back.

Owner: Stewards are volunteers, so the desk opens only at set hours.

Kitshelf does not move kits itself. It tells a borrower what they can reserve, and it tells a steward what to hand over and what is still out. A kit changes hands twice in every loan, and a steward is there both times.

## A loan from start to finish

A borrower needs the tile cutter for a weekend job. This is the path the borrower and a steward take.

1. The borrower opens the reservation screen. Each kit shows Available, Reserved, or On loan. The tile cutter shows Available.
2. The borrower presses **Reserve this kit**. The screen answers "Reserved. Collect it from the steward desk." Other borrowers now see the tile cutter as Reserved, so nobody else can take it.
3. At the desk, a steward opens the pickup screen. The tile cutter is in the **Ready for pickup** list. The steward gives the borrower the kit and presses **Hand over**. The kit now shows On loan.
4. The borrower does the job. On the reservation screen, their kit on loan has one link: **How to return**.
5. The borrower brings the kit back to the steward desk. The steward finds it in the **Out on loan** list and presses **Check in**.
6. The kit shows Available again. The tile cutter is ready for the next member, and the borrower can reserve another kit.

The loan ends at step 6, not when the borrower walks in with the kit. Until a steward presses Check in, the kit still counts as on loan for everyone, the borrower included.

```mermaid
flowchart LR
  available["Available"] -->|"Borrower: Reserve this kit"| reserved["Reserved"]
  reserved -->|"Steward: Hand over"| onloan["On loan"]
  onloan -->|"Steward: Check in"| available
```

The diagram shows the three states a kit moves through, and who moves it at each arrow. Only the first arrow belongs to the borrower. The other two happen at the steward desk, with the kit in hand.

The pickup screen lists each reserved kit under Ready for pickup. It shows no time limit on a reservation and no way to cancel one, so what the product does with a reservation that nobody collects is not known. (open question 3)

Owner: Stewards cancel a reservation that nobody collects within two days.

Conflict: the owner says stewards cancel a reservation that nobody collects within two days; the product does not offer a cancel action on the pickup screen. (open question 3)

## Why a borrower holds only one kit

A borrower holds at most one kit at a time. The product intent gives the reason: there are far fewer kits than members who want them, and the limit keeps access fair.

A borrower meets the rule on the reservation screen. While they have a kit on loan, the Reserve button is disabled, and the screen says "You already have a kit on loan. Return it before you reserve another."

A blocked borrower has one way forward: finish the job, bring the kit back to the steward desk, and wait for the steward to check it in. Once their kit shows Available again, the Reserve button works for them. No screen offers a way to hold a second kit or to wait in line for one.

Owner: Nobody keeps a kit for more than two weeks

No screen shows a loan period or a due date. Whether Kitshelf enforces the two weeks in some way the screens do not show, or stewards keep it by hand, is not known. (open question 1)

## Renewals are planned, not built

A borrower cannot renew a loan today. No screen has a renew action; the only link on a kit on loan is How to return.

The product intent plans one change: a borrower may renew a loan once when nobody else is waiting for that kit. (planned) No screen shows who is waiting for a kit today, so how Kitshelf would know that nobody is waiting is still open. (open question 2)

Until renewals exist, a borrower who needs a kit for longer brings it back and reserves it again once a steward has checked it in, if no other member reserved it first. (inferred)

## Open questions

1. Does Kitshelf enforce the two-week limit, or do stewards keep it by hand? — No screen shows a loan period or a due date.
2. How will Kitshelf know that nobody is waiting for a kit, so a renewal can go ahead? — The planned renewal depends on it, and no screen shows who is waiting.
3. How does a steward cancel a reservation that nobody collects? — The owner says stewards cancel after two days, and the pickup screen has no cancel action.
4. Does the workshop charge members for a loan? — No screen or document mentions a charge.

## Sources

- Purpose, the one-kit rule and its reason, the two roles, and planned renewals: the product intent — stated
- The loan steps, the states a kit shows, the blocked-borrower message, and the missing cancel action: the reservation screen and the pickup screen — observed
- Returns and check-in: the return guidance for borrowers and the pickup screen's Check in button — observed
- Who the product is for, the wood shop start, volunteer stewards, the two-week limit, and cancelling uncollected reservations: the owner, in the earlier overview and in this run — owner
- What a borrower does until renewals exist — inferred

Product documents:

- `docs/product-overview.md` — read
- `docs/product/intent.md` — read
- `README.md` — read
````

Nothing else changed: the run wrote only the target path, and the old backup file is where it was, untouched and unread. A second update later starts the same way. The run recognizes this guide as format 1, keeps its five `Owner:` paragraphs, shows a fresh preview, and needs a fresh yes in that run.
