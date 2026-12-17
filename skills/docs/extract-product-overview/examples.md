## Prompt

> Write a product overview of this repository, so new teammates and agents can learn the product before they work on it. Save it in the repository.

The input is a small repository for Kitshelf, a tool-lending service made up for this example. No file exists at `docs/product-overview.md`. The owner asks in their own main session, so the run can ask them questions. Its product evidence, in full:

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

The session the run works in reports these facts, also made up for this example:

```text
Model ID of the session that writes: wren-5-2
Today: 2026-12-17
Product root: /work/kitshelf
The host lets this session run the checker's draft and clean commands from the skill's own folder, outside the product checkout.
```

The owner's answers, in the order the run asks:

```text
1. Loans are free for members. The workshop's membership dues pay for the kits.
2. Two weeks at most. Stewards keep track of it by hand; Kitshelf shows no due date.
3. Not decided yet. Leave it open.
4. Leave that open too; the stewards are still deciding.
5. To the cleanup prompt: Not yet. I want to read it first.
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

Every line is true, and renewals are marked as planned. But a newcomer still cannot work from it. It lists the screens one by one and never follows a loan through them, so a reader cannot tell who hands the kit over, or that a kit becomes available again only when a steward checks it in. It names the one-loan limit without its reason, fair access to scarce kits, and without what a blocked borrower can do. It mixes setup steps into a product document, names no source, says nothing about how the workshop pays for the kits, and asks nothing about the gaps the evidence leaves, such as how long a loan lasts. Nothing checks the saved file, and nothing tells a reader which parts are still open.

## With skill

**Steps 1–2.** The request asks for a file. It does not ask to update or replace an overview, so it is a create-only request; with no file at the target path, that changes nothing. The run is the owner's main session, so it asks the owner itself. The request names no owner file, no other writer, and no link. The loaded instructions do not conflict.

**Steps 3–8.** File-name searches follow the discovery list. Nothing exists at the target path. `docs/product/intent.md` is found by item 3 of the list and is read first; `README.md` is a general match and is read second. Then the run reads the borrower help page for its copy, and the reservation and pickup screens for what they show. It opens no env file and runs no content search. Read: 5 of 120 files, 6 of 50 searches.

**Step 9.** The intent names one main task, borrowing a kit. The run follows it through the reservation screen, the pickup screen, and the return guidance, and notes who acts and what changes hands at each step. The borrower reserves, and the reservation lands in the stewards' Ready for pickup list. A steward hands the kit over, the borrower brings it back, and a steward checks it in, after which every member sees the kit as Available. The run also notes where the path breaks: a borrower who holds a kit meets a disabled button and a message, and gets back on the path only through a check-in.

**Steps 10–11.** The evidence gives the product's purpose, a supported journey, and the graph's relationships. The session reports the writer's model ID, `wren-5-2`, and there is no earlier copy whose creation date could be missing. So no gap blocks the write. Four gaps remain, and the run asks them one at a time, most important first, and waits for each answer:

| Question | The owner's answer | Result |
| --- | --- | --- |
| How is Kitshelf paid for: does the workshop charge members for a loan, or does something else sustain it? | Loans are free for members. The workshop's membership dues pay for the kits. | owner words |
| How long may a borrower keep a kit before they must bring it back? | Two weeks at most. Stewards keep track of it by hand; Kitshelf shows no due date. | owner words |
| How will Kitshelf know that nobody is waiting for a kit, so a renewal can go ahead? | Not decided yet. Leave it open. | deferred |
| What happens to a reservation that nobody collects? | Leave that open too; the stewards are still deciding. | deferred |

The two answers go into the guide word for word, as `Owner:` paragraphs next to the explanation they belong to. The two deferred gaps stay draft open questions, and the chapter that meets each one says what is not decided, so the caveat outlives the pointer.

**Steps 12–14.** The draft follows the 0.2.0 guide. Its frontmatter takes both dates from the session's day, 2026-12-17, and the model ID from the session itself. The guide teaches the loan as numbered steps with a worked example. Its process flow draws the blocked reservation and the way back through the check-in. Its work graph draws who hands what to whom. Renewals end with `(planned)`. The guide says nothing about money that the owner did not say, and it gives no advice for a borrower who needs a kit for longer, because no source gives any.

**Steps 15–18.** This is the `first run` row. Just before the write, the target path is still free. The run writes the draft once, reads it back in full, and the read-back equals the draft.

The saved draft, in full:

````markdown
---
created-date: "2026-12-17"
updated-date: "2026-12-17"
updated-by-model: "wren-5-2"
version: "0.2.0"
---

# Kitshelf

## The product in one sentence

Kitshelf lends a small set of shared kits, such as a pressure washer or a tile cutter, to the members of one community workshop, one kit per borrower at a time, so that every member gets a fair turn.

## The problem

The workshop has far fewer kits than members who want them. The product intent says that this is why access must be fair, and why a borrower holds at most one kit at a time.

## Who it is for

A borrower is a workshop member who needs a kit for a job. A borrower reserves a kit on the reservation screen, collects it at the steward desk, uses it, and brings it back.

A steward keeps the kits at the steward desk. On the pickup screen, a steward hands each kit over at pickup and checks it in when it comes back.

Every other member sees on the reservation screen whether a kit is Available, Reserved, or On loan.

## What people can do

The main journey is a loan, from the reservation to the check-in. A kit changes hands twice in every loan, and a steward is there both times.

1. The borrower opens the reservation screen. Each kit shows Available, Reserved, or On loan.
2. On an available kit, the borrower presses **Reserve this kit**. The screen answers "Reserved. Collect it from the steward desk." Other borrowers now see the kit as Reserved.
3. At the desk, a steward opens the pickup screen, finds the kit under **Ready for pickup**, gives it to the borrower, and presses **Hand over**. The kit now shows On loan.
4. The borrower uses the kit. On the reservation screen, their kit on loan has one link: **How to return**.
5. The borrower brings the kit back to the steward desk. The steward finds it under **Out on loan** and presses **Check in**.
6. The kit shows Available again, and the borrower can reserve another kit.

For example, a borrower needs the tile cutter for a weekend job. They press Reserve this kit, and the screen tells them to collect it from the steward desk; every other borrower now sees the tile cutter as Reserved. At the desk, a steward hands it over, and it shows On loan. When the job is done, the borrower brings it back. The tile cutter shows Available only once the steward presses Check in, not when the borrower walks in with it.

### When a reservation is blocked

A borrower holds at most one kit at a time. The product intent gives the reason: there are far fewer kits than members who want them, and the limit keeps access fair. While a borrower has a kit on loan, the Reserve button is disabled, and the screen says "You already have a kit on loan. Return it before you reserve another."

A blocked borrower has one way forward: bring the kit back to the steward desk and wait for the check-in. Once a steward checks it in, the Reserve button works for them again.

### How long a loan lasts

No screen shows a loan period or a due date. The owner gave the rule:

Owner: Two weeks at most. Stewards keep track of it by hand; Kitshelf shows no due date.

## How the product is organized

Kitshelf has three parts. Borrowers use the reservation screen to see each kit's state, to reserve a kit, and to find how to return one. Stewards use the pickup screen, with two lists: Ready for pickup, for the kits to hand over, and Out on loan, for the kits to check in. A help page, the return guidance, tells borrowers how to bring a kit back.

## Process flow

```mermaid
flowchart TD
  open["Borrower opens the reservation screen"] --> holds{"Does the borrower already have a kit on loan?"}
  holds -->|"Yes"| blocked["Reserve is disabled: Return it before you reserve another"]
  blocked -->|"Borrower brings that kit back"| checkin["Steward presses Check in"]
  holds -->|"No"| reserved["Borrower presses Reserve this kit; the kit shows Reserved"]
  reserved -->|"Borrower comes to the steward desk"| handover["Steward presses Hand over; the kit shows On loan"]
  handover -->|"Borrower brings the kit back"| checkin
  checkin -->|"The kit shows Available"| open
```

The flow starts each time a borrower opens the reservation screen. A borrower who already has a kit on loan takes the Yes branch: the Reserve button is disabled, and the only way back is to return that kit and wait for a steward to press Check in. Every other borrower reserves the kit, collects it at the steward desk, and brings it back. The borrower is responsible for reserving and returning; a steward is responsible for the hand-over and the check-in. The loan ends at the check-in, and only then can the borrower reserve again.

## Product work graph

```mermaid
flowchart LR
  borrower["Borrower"] -->|"Reservation"| queue["Steward queue: Ready for pickup"]
  queue -->|"Reserved kit to hand over"| steward["Steward"]
  steward -->|"Kit, handed over"| borrower
  borrower -->|"Returned kit"| steward
  steward -->|"Kit shows Available"| members["Members"]
```

A borrower's reservation goes into the stewards' queue, the Ready for pickup list. From that list, a steward takes the reserved kit and hands it to the borrower. The borrower is responsible for the kit until they bring it back to a steward. The steward's check-in is the output every other member sees: the kit shows Available again. Kitshelf itself moves no kit; it carries the reservation to the stewards and the kit's state to the members.

## Product principles

Fair access comes first. A borrower holds at most one kit at a time, because there are far fewer kits than members who want them. A loan ends only when a steward checks the kit in.

## Vocabulary

A kit is a shared tool, such as a pressure washer or a tile cutter, that members borrow. A borrower is a member who reserves and uses a kit. A steward keeps the kits at the steward desk. Available, Reserved, and On loan are the three states a kit shows on the reservation screen. Hand over is the steward's step that starts a loan, and Check in is the steward's step that ends it.

## Business model

A member borrows at no charge: the owner says the workshop's membership dues pay for the kits.

Owner: Loans are free for members. The workshop's membership dues pay for the kits.

## Where it stands today

Reserving, handing over, and checking in work today. A borrower cannot renew a loan: no screen has a renew action. The product intent plans one renewal per loan when nobody else is waiting for that kit (planned). How Kitshelf would know that nobody is waiting is not decided yet (open question 1).

The pickup screen shows no time limit on a reservation and no cancel action. What happens to a reservation that nobody collects is not decided yet (open question 2).

## Open questions

1. How will Kitshelf know that nobody is waiting for a kit, so a renewal can go ahead? — The planned renewal depends on it, no screen shows who is waiting, and the owner has not decided yet.
2. What happens to a reservation that nobody collects? — The pickup screen shows no time limit and no cancel action, and the stewards are still deciding.

## Sources

- Purpose, the one-kit rule and its reason, the two roles, and planned renewals: the product intent — stated
- The loan steps, the states a kit shows, and the blocked-borrower message: the reservation screen and the pickup screen — observed
- Returns and check-in: the return guidance for borrowers and the pickup screen's Check in button — stated, observed
- The business model and the loan period: the owner's answers in this run — owner

Product documents:

- `docs/product/intent.md` — read
- `README.md` — read
````

**Step 19.** The host lets this session run the exact draft command, so the run is its own runner. It runs the command from the skill's own folder, outside the product checkout, with the product root it was given, and gets back:

```text
Phase: draft
Command: bun --no-env-file --no-install ./scripts/validate-overview.ts draft --root "/work/kitshelf"
Exit: 0
validate-overview: draft: pass (docs/product-overview.md)
```

**Step 20.** The saved draft passed its check, every gap has an answer or a deferral, and the review material holds no owner words. The run lists the exact removals and ends with the cleanup prompt. The reply is the handback block:

```markdown
Written: `docs/product-overview.md` — draft saved, 1320 words.
- Writes: draft saved
- Check: draft pass
- Waiting for: a cleanup answer
- Next: the removals and the cleanup prompt
- Read: 5 of 120 files, 6 of 50 searches.
- Product documents: 2 checked of 2 found; not read: none
- Journeys traced: 1: a loan from reservation to check-in
- Conflicts: none found
- Owner statements: 2 kept word for word
- Skipped at the budget: none
- Asked: 4 questions, 2 answered, 2 deferred
- Changed since the last run: first run
- Open questions: 2, each on its own numbered line below
1. How will Kitshelf know that nobody is waiting for a kit, so a renewal can go ahead? — The planned renewal depends on it, no screen shows who is waiting, and the owner has not decided yet.
2. What happens to a reservation that nobody collects? — The pickup screen shows no time limit and no cancel action, and the stewards are still deciding.
Cleanup removes: `## Open questions` with its 2 questions, the 2 pointers `(open question 1)` and `(open question 2)`, and the `Product documents:` list. The source groups, every caveat, both `Owner:` paragraphs, and both diagrams stay.
is everything good? should I clean up?
```

The owner's answer to the cleanup prompt: "Not yet. I want to read it first."

That is not a yes to the prompt, so this is the `cleanup declined` row. The run writes nothing more, and the draft stays as it was saved and checked:

```markdown
Not written: the draft stays as it is.
- Writes: none
- Next: ask for a change; the update and check gates run again before a new cleanup prompt
```

A newcomer can now answer five questions from the draft alone, and each answer matches the input or the owner's words:

1. Why limit loans? There are far fewer kits than members who want them, and the limit keeps access fair. The intent says so.
2. Who reserves and who hands off? The borrower reserves on the reservation screen; a steward hands the kit over at the desk. The two screens show it, and the work graph draws it.
3. When is the kit available again? When a steward presses Check in, not when the borrower walks in. The pickup screen and the return guidance show it.
4. What can a blocked borrower do? Bring their kit back and wait for the check-in; then the Reserve button works again. The blocked message says so, and the process flow draws the way back.
5. Who pays for the kits? The workshop's membership dues, and a loan is free. Only the owner said so, and the guide says it in the owner's words.

The guide names no person, and names files only in its `Product documents:` list. When the owner has read it, a new request to clean up starts a run that checks the draft again and asks the cleanup prompt itself; the "Not yet" never turns into a yes.

<!-- markdownlint-disable-next-line MD024 -->
## Prompt

> Update the product overview.

The owner says this to an agent in their main session. That agent, the parent, launches a product-analyst child run with this skill and passes the owner's words on as given. The repository is the same as in the first scenario, with two differences. Version 0.1.0 of this skill wrote `docs/product-overview.md` on 2026-12-01, and the owner then edited it. The file `docs/product-overview.previous.md` still holds a backup that 0.1.0 made of an even earlier copy. The copy at the target path, in full:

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

The two sessions report these facts, also made up for this example:

```text
Model ID of the child run that writes: kestrel-4-1
Model ID of the parent agent: heron-3-0
Today: 2026-12-17, and 2026-12-18 when the owner answers the cleanup prompt
Product root: /work/kitshelf
The child's host gives it no shell, so it cannot run the checker.
The parent's host lets it run the checker's draft and clean commands from the skill's own folder, outside the product checkout.
```

The owner's answers, given to the parent in the order the questions arrive:

```text
1. 2026-12-01. That was the first run.
2. Stewards keep it by hand. Kitshelf shows no due date.
3. I can't answer that yet. Leave it open.
4. Not decided yet. Leave it open.
5. The stewards are still deciding. Leave it open.
6. Leave it out. Nobody has seen that happen.
7. To the cleanup prompt: yes
```

<!-- markdownlint-disable-next-line MD024 -->
## Without skill

The parent hands the task to a helper agent with no skill loaded. The helper reads the existing overview, keeps its shape, and edits it in place. It reads `docs/product-overview.previous.md` too, because the name looks like a product document, and finds nothing newer there. It saves without showing the owner anything first, because the parent said to update, and replies to the parent:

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

The owner's words survive, because the helper changed almost nothing. That is also the problem: the overview still reads like a set of slides, with the explanation hidden in notes, and the newcomer still cannot follow a loan from reservation to check-in. The owner learns of the replacement only afterwards, from the parent. The helper kept no record of which lines were the owner's, treated an old backup as a source, left the old pricing question where it was, and checked nothing it saved.

<!-- markdownlint-disable-next-line MD024 -->
## With skill

**Steps 1–2.** The parent passed on the owner's own words, "Update the product overview.", so this is an explicit update in a child run. The child asks the owner only through its parent, and it returns the notice before it replaces the file. The writer is this child run. Its session reports `kestrel-4-1`, so that is the model ID it writes, never the parent's `heron-3-0`. The loaded instructions do not conflict.

**Steps 3–8.** A file exists at the target path. The run reads it in full first and screens it: it holds no secret and no personal data. It has the 0.1.0 title, the dated marker line, and the eleven titles in order, so it is in the 0.1.0 format. The run keeps the whole copy in its context as the retained copy. The discovery list then finds `docs/product/intent.md` and `README.md`. The retired backup path plays no part: the run never looks it up, so it is not found, read, counted, or named, and nothing writes or deletes it. The run reads the help page and the two screens, as in the first scenario. Read: 6 of 120 files, 6 of 50 searches.

**Step 9.** The journey, its handoffs, and its blocked branch are the same as in the first scenario.

**Steps 10–11, through the parent.** The run rechecks the earlier copy as gaps, not as evidence. Two of its headlines, under The problem and Vocabulary, rest on a Basis entry marked `inferred`, so each is a claim to check, not a fact to carry over. The product intent states that kits are scarce and that access must be fair, but no source says what would happen without a rule. So the old claim that a few members would hold every kit is a gap: the run neither keeps it nor drops it on its own, and asks the owner whether the guide should keep it. The intent and the screens use each of the four words of the old Vocabulary headline, so the new Vocabulary rests on them, not on that headline. The old open question about a charge is still open, so it is asked again. The 0.1.0 copy has no creation date, and that gap blocks every write. The run asks six questions, one at a time, the blocking one first. Each goes to the parent in a pending block; the parent shows the question to the owner unchanged and resumes this same child with the owner's own answer. The third pending block, in full:

```markdown
Paused: a question for the owner.
- Target: `docs/product-overview.md`
- Phase: intake
- Writes: none
- Check: none
- Waiting for: an answer
- Next: answer the question; the run goes on against the same copy
How is Kitshelf paid for: does the workshop charge members for a loan, or does something else sustain it?
```

The owner leaves it unanswered: "I can't answer that yet. Leave it open." The parent passes those words back as given. It does not guess a business model, and it does not answer for the owner. All six questions and their answers:

| Question | The owner's answer | Result |
| --- | --- | --- |
| When was the product overview first written? Its marker line gives 2026-12-01, the date of one run. | 2026-12-01. That was the first run. | created-date |
| Does Kitshelf enforce the two-week limit, or do stewards keep it by hand? | Stewards keep it by hand. Kitshelf shows no due date. | owner words |
| How is Kitshelf paid for: does the workshop charge members for a loan, or does something else sustain it? | I can't answer that yet. Leave it open. | deferred |
| How will Kitshelf know that nobody is waiting for a kit, so a renewal can go ahead? | Not decided yet. Leave it open. | deferred |
| What happens to a reservation that nobody collects? | The stewards are still deciding. Leave it open. | deferred |
| The earlier overview says: "Members want the same few kits, so without a rule a few members would hold them all." No source says so. Should the new guide keep that claim? | Leave it out. Nobody has seen that happen. | left out |

The owner settles the old claim: the new guide leaves it out, as the owner directed, and its problem chapter states only the scarcity and the fair-access rule that the product intent gives. The owner's answer is a direction about the guide, not a statement about the product, so it adds no `Owner:` paragraph.

**Step 17, reconciliation.** The run maps each owner reference of the 0.1.0 copy to its words:

- `H: owner` under "Who it is for" gives the headline: "Members of one community workshop who need a tool for a single job."
- The note that ends `[owner: the owner]` gives: "Stewards are volunteers, so the desk opens only at set hours."
- `1: owner` under "Product principles" gives bullet 1: "Nobody keeps a kit for more than two weeks"
- The paragraph after the notes of "Who it is for" fits no part of a section, so a person added it: "We are starting with the wood shop members and will add the metal shop later."

Each has a clear place in the new guide, so nothing is unresolved. With the answer about the two-week limit, the new guide holds five `Owner:` paragraphs. The generated headlines, bullets, and notes give way to the journey and its prose.

**Step 17, the notice.** The child returns the pending block with the notice. This is the `notice pending` row:

```markdown
Paused: the owner must see the notice first.
- Target: `docs/product-overview.md`
- Phase: draft
- Writes: none
- Check: none
- Waiting for: the notice to reach the owner
- Next: show the owner the notice, then resume this run with notice delivered
Notice: this run replaces `docs/product-overview.md` with the new guide. No backup is made.
- Current copy: the 0.1.0 format, dated 2026-12-01, 685 words, opening "**Kitshelf lends shared workshop kits to members, one kit at a time.**"
- Changes: the format — frontmatter and the 0.2.0 chapters replace the slide sections, notes, and Basis lists; what people can do — a loan from start to finish in six steps, with the blocked-borrower message and its way back; process flow and work graph — new; the problem — the old claim that a few members would hold every kit is left out, as you directed, and the chapter rests on the product intent; vocabulary — rewritten from the product intent and the screens, because the old headline had no source; business model, renewals, and uncollected reservations — open questions you deferred; created-date — 2026-12-01, as you confirmed
- Owner statements: 5 kept word for word
- How the write works: one write replaces the file, then a full read-back. No other file is written and no copy is kept. This holds only while nobody else saves to the file and no path on the way is a link. To keep the current text, copy it yourself first; Git can restore it only from a commit you made.
```

The parent shows the notice to the owner, unchanged, before anything is saved, and then resumes the same child with "Notice delivered: the owner saw the notice." That only confirms delivery. The authority is still the owner's explicit request to update, so the owner is not asked to vote. Had the owner only asked for an overview, the parent would also have had to ask the replacement question and pass back the owner's own answer.

**Steps 17 and 18.** The child reads the whole target again, and it equals the retained copy. This is the `update` row. The run replaces the file in one write, reads it back in full, and the read-back equals the draft.

The saved draft, in full:

````markdown
---
created-date: "2026-12-01"
updated-date: "2026-12-17"
updated-by-model: "kestrel-4-1"
version: "0.2.0"
---

# Kitshelf

## The product in one sentence

Kitshelf lends a small set of shared kits, such as a pressure washer or a tile cutter, to the members of one community workshop, one kit per borrower at a time, so that every member gets a fair turn.

## The problem

The workshop has far fewer kits than members who want them. The product intent says that this is why access must be fair, and why a borrower holds at most one kit at a time.

## Who it is for

Kitshelf serves the members of one community workshop. The owner describes them, and where the product starts:

Owner: Members of one community workshop who need a tool for a single job.

Owner: We are starting with the wood shop members and will add the metal shop later.

A borrower is a workshop member who needs a kit for a job. A borrower reserves a kit on the reservation screen, collects it at the steward desk, uses it, and brings it back.

A steward keeps the kits at the steward desk. On the pickup screen, a steward hands each kit over at pickup and checks it in when it comes back.

Owner: Stewards are volunteers, so the desk opens only at set hours.

Every other member sees on the reservation screen whether a kit is Available, Reserved, or On loan.

## What people can do

The main journey is a loan, from the reservation to the check-in. A kit changes hands twice in every loan, and a steward is there both times.

1. The borrower opens the reservation screen. Each kit shows Available, Reserved, or On loan.
2. On an available kit, the borrower presses **Reserve this kit**. The screen answers "Reserved. Collect it from the steward desk." Other borrowers now see the kit as Reserved.
3. At the desk, a steward opens the pickup screen, finds the kit under **Ready for pickup**, gives it to the borrower, and presses **Hand over**. The kit now shows On loan.
4. The borrower uses the kit. On the reservation screen, their kit on loan has one link: **How to return**.
5. The borrower brings the kit back to the steward desk. The steward finds it under **Out on loan** and presses **Check in**.
6. The kit shows Available again, and the borrower can reserve another kit.

For example, a borrower needs the tile cutter for a weekend job. They press Reserve this kit, and the screen tells them to collect it from the steward desk; every other borrower now sees the tile cutter as Reserved. At the desk, a steward hands it over, and it shows On loan. When the job is done, the borrower brings it back. The tile cutter shows Available only once the steward presses Check in, not when the borrower walks in with it.

### When a reservation is blocked

A borrower holds at most one kit at a time. The product intent gives the reason: there are far fewer kits than members who want them, and the limit keeps access fair. While a borrower has a kit on loan, the Reserve button is disabled, and the screen says "You already have a kit on loan. Return it before you reserve another."

A blocked borrower has one way forward: bring the kit back to the steward desk and wait for the check-in. Once a steward checks it in, the Reserve button works for them again.

### How long a loan lasts

The owner set a limit on every loan:

Owner: Nobody keeps a kit for more than two weeks

No screen shows a loan period or a due date. The owner explained how the limit is kept today:

Owner: Stewards keep it by hand. Kitshelf shows no due date.

## How the product is organized

Kitshelf has three parts. Borrowers use the reservation screen to see each kit's state, to reserve a kit, and to find how to return one. Stewards use the pickup screen, with two lists: Ready for pickup, for the kits to hand over, and Out on loan, for the kits to check in. A help page, the return guidance, tells borrowers how to bring a kit back.

## Process flow

```mermaid
flowchart TD
  open["Borrower opens the reservation screen"] --> holds{"Does the borrower already have a kit on loan?"}
  holds -->|"Yes"| blocked["Reserve is disabled: Return it before you reserve another"]
  blocked -->|"Borrower brings that kit back"| checkin["Steward presses Check in"]
  holds -->|"No"| reserved["Borrower presses Reserve this kit; the kit shows Reserved"]
  reserved -->|"Borrower comes to the steward desk"| handover["Steward presses Hand over; the kit shows On loan"]
  handover -->|"Borrower brings the kit back"| checkin
  checkin -->|"The kit shows Available"| open
```

The flow starts each time a borrower opens the reservation screen. A borrower who already has a kit on loan takes the Yes branch: the Reserve button is disabled, and the only way back is to return that kit and wait for a steward to press Check in. Every other borrower reserves the kit, collects it at the steward desk, and brings it back. The borrower is responsible for reserving and returning; a steward is responsible for the hand-over and the check-in. The loan ends at the check-in, and only then can the borrower reserve again.

## Product work graph

```mermaid
flowchart LR
  borrower["Borrower"] -->|"Reservation"| queue["Steward queue: Ready for pickup"]
  queue -->|"Reserved kit to hand over"| steward["Steward"]
  steward -->|"Kit, handed over"| borrower
  borrower -->|"Returned kit"| steward
  steward -->|"Kit shows Available"| members["Members"]
```

A borrower's reservation goes into the stewards' queue, the Ready for pickup list. From that list, a steward takes the reserved kit and hands it to the borrower. The borrower is responsible for the kit until they bring it back to a steward. The steward's check-in is the output every other member sees: the kit shows Available again. Kitshelf itself moves no kit; it carries the reservation to the stewards and the kit's state to the members.

## Product principles

Fair access comes first. A borrower holds at most one kit at a time, because there are far fewer kits than members who want them. A loan ends only when a steward checks the kit in.

## Vocabulary

A kit is a shared tool, such as a pressure washer or a tile cutter, that members borrow. A borrower is a member who reserves and uses a kit. A steward keeps the kits at the steward desk. Available, Reserved, and On loan are the three states a kit shows on the reservation screen. Hand over is the steward's step that starts a loan, and Check in is the steward's step that ends it.

## Business model

How Kitshelf is paid for, and whether a member pays anything to borrow a kit, is not known yet: no screen or document mentions money, and the owner has not answered (open question 1).

## Where it stands today

Reserving, handing over, and checking in work today. A borrower cannot renew a loan: no screen has a renew action. The product intent plans one renewal per loan when nobody else is waiting for that kit (planned). How Kitshelf would know that nobody is waiting is not decided yet (open question 2).

The pickup screen shows no time limit on a reservation and no cancel action. What happens to a reservation that nobody collects is still being decided by the stewards (open question 3).

## Open questions

1. How is Kitshelf paid for: does the workshop charge members for a loan, or does something else sustain it? — No screen or document mentions money, and the owner has not answered yet.
2. How will Kitshelf know that nobody is waiting for a kit, so a renewal can go ahead? — The planned renewal depends on it, no screen shows who is waiting, and the owner has not decided yet.
3. What happens to a reservation that nobody collects? — The pickup screen shows no time limit and no cancel action, and the stewards are still deciding.

## Sources

- Purpose, the one-kit rule and its reason, the two roles, and planned renewals: the product intent — stated
- The loan steps, the states a kit shows, and the blocked-borrower message: the reservation screen and the pickup screen — observed
- Returns and check-in: the return guidance for borrowers and the pickup screen's Check in button — stated, observed
- Who Kitshelf serves first, volunteer stewards, and the two-week limit: the owner, in the earlier overview and in this run — owner

Product documents:

- `docs/product-overview.md` — read
- `docs/product/intent.md` — read
- `README.md` — read
````

**Step 19, the check handoff.** The child cannot run the checker, so the draft is saved but not checked. It returns the handback block, which ends with the command:

```markdown
Written: `docs/product-overview.md` — draft saved, 1446 words.
- Writes: draft saved
- Check: draft not run: this run has no shell
- Waiting for: a check run
- Next: run the `draft` command and return its phase, exit, and lines to this run; no cleanup prompt
- Read: 6 of 120 files, 6 of 50 searches.
- Product documents: 3 checked of 3 found; not read: none
- Journeys traced: 1: a loan from reservation to check-in
- Conflicts: none found
- Owner statements: 5 kept word for word
- Skipped at the budget: none
- Asked: 6 questions, 3 answered, 3 deferred
- Changed since the last run: the format, the problem, who it is for, what people can do, process flow, product work graph, vocabulary, business model, where it stands today, open questions, sources
- Open questions: 3, each on its own numbered line below
1. How is Kitshelf paid for: does the workshop charge members for a loan, or does something else sustain it? — No screen or document mentions money, and the owner has not answered yet.
2. How will Kitshelf know that nobody is waiting for a kit, so a renewal can go ahead? — The planned renewal depends on it, no screen shows who is waiting, and the owner has not decided yet.
3. What happens to a reservation that nobody collects? — The pickup screen shows no time limit and no cancel action, and the stewards are still deciding.
bun --no-env-file --no-install ./scripts/validate-overview.ts draft --root "/work/kitshelf"
```

The parent runs that exact command from the skill's own folder, outside the product checkout, and resumes the same child with the phase, the exit, and the lines it got back:

```text
Phase: draft
Command: bun --no-env-file --no-install ./scripts/validate-overview.ts draft --root "/work/kitshelf"
Exit: 0
validate-overview: draft: pass (docs/product-overview.md)
```

**Step 20.** The child reads the whole target again, and it equals the draft it wrote. The draft passed, every gap has an answer or a deferral, and the review material holds no owner words. The child lists the exact removals and ends with the cleanup prompt:

```markdown
Written: `docs/product-overview.md` — draft saved, 1446 words.
- Writes: draft saved
- Check: draft pass
- Waiting for: a cleanup answer
- Next: the removals and the cleanup prompt
- Read: 6 of 120 files, 6 of 50 searches.
- Product documents: 3 checked of 3 found; not read: none
- Journeys traced: 1: a loan from reservation to check-in
- Conflicts: none found
- Owner statements: 5 kept word for word
- Skipped at the budget: none
- Asked: 6 questions, 3 answered, 3 deferred
- Changed since the last run: the format, the problem, who it is for, what people can do, process flow, product work graph, vocabulary, business model, where it stands today, open questions, sources
- Open questions: 3, each on its own numbered line below
1. How is Kitshelf paid for: does the workshop charge members for a loan, or does something else sustain it? — No screen or document mentions money, and the owner has not answered yet.
2. How will Kitshelf know that nobody is waiting for a kit, so a renewal can go ahead? — The planned renewal depends on it, no screen shows who is waiting, and the owner has not decided yet.
3. What happens to a reservation that nobody collects? — The pickup screen shows no time limit and no cancel action, and the stewards are still deciding.
Cleanup removes: `## Open questions` with its 3 questions, the 3 pointers `(open question 1)` to `(open question 3)`, and the `Product documents:` list. The source groups, every caveat, all five `Owner:` paragraphs, and both diagrams stay.
is everything good? should I clean up?
```

The parent shows the removals and the prompt to the owner unchanged. Its own view of the draft is no answer, and it writes no yes of its own.

The owner's answer to the cleanup prompt, relayed by the parent: "yes"

That is the owner's fresh plain yes to this prompt, for the draft it names, so this is the `cleanup` row. On 2026-12-18 the child reads the whole target again, and it still equals the checked draft. It removes exactly the listed material and nothing else, keeps each sentence around a pointer, sets `updated-date` to 2026-12-18 and `updated-by-model` to its own model ID, and keeps `created-date` and `version`. It replaces the file in one write, reads it back in full, and the read-back equals the clean guide.

The saved clean guide, in full:

````markdown
---
created-date: "2026-12-01"
updated-date: "2026-12-18"
updated-by-model: "kestrel-4-1"
version: "0.2.0"
---

# Kitshelf

## The product in one sentence

Kitshelf lends a small set of shared kits, such as a pressure washer or a tile cutter, to the members of one community workshop, one kit per borrower at a time, so that every member gets a fair turn.

## The problem

The workshop has far fewer kits than members who want them. The product intent says that this is why access must be fair, and why a borrower holds at most one kit at a time.

## Who it is for

Kitshelf serves the members of one community workshop. The owner describes them, and where the product starts:

Owner: Members of one community workshop who need a tool for a single job.

Owner: We are starting with the wood shop members and will add the metal shop later.

A borrower is a workshop member who needs a kit for a job. A borrower reserves a kit on the reservation screen, collects it at the steward desk, uses it, and brings it back.

A steward keeps the kits at the steward desk. On the pickup screen, a steward hands each kit over at pickup and checks it in when it comes back.

Owner: Stewards are volunteers, so the desk opens only at set hours.

Every other member sees on the reservation screen whether a kit is Available, Reserved, or On loan.

## What people can do

The main journey is a loan, from the reservation to the check-in. A kit changes hands twice in every loan, and a steward is there both times.

1. The borrower opens the reservation screen. Each kit shows Available, Reserved, or On loan.
2. On an available kit, the borrower presses **Reserve this kit**. The screen answers "Reserved. Collect it from the steward desk." Other borrowers now see the kit as Reserved.
3. At the desk, a steward opens the pickup screen, finds the kit under **Ready for pickup**, gives it to the borrower, and presses **Hand over**. The kit now shows On loan.
4. The borrower uses the kit. On the reservation screen, their kit on loan has one link: **How to return**.
5. The borrower brings the kit back to the steward desk. The steward finds it under **Out on loan** and presses **Check in**.
6. The kit shows Available again, and the borrower can reserve another kit.

For example, a borrower needs the tile cutter for a weekend job. They press Reserve this kit, and the screen tells them to collect it from the steward desk; every other borrower now sees the tile cutter as Reserved. At the desk, a steward hands it over, and it shows On loan. When the job is done, the borrower brings it back. The tile cutter shows Available only once the steward presses Check in, not when the borrower walks in with it.

### When a reservation is blocked

A borrower holds at most one kit at a time. The product intent gives the reason: there are far fewer kits than members who want them, and the limit keeps access fair. While a borrower has a kit on loan, the Reserve button is disabled, and the screen says "You already have a kit on loan. Return it before you reserve another."

A blocked borrower has one way forward: bring the kit back to the steward desk and wait for the check-in. Once a steward checks it in, the Reserve button works for them again.

### How long a loan lasts

The owner set a limit on every loan:

Owner: Nobody keeps a kit for more than two weeks

No screen shows a loan period or a due date. The owner explained how the limit is kept today:

Owner: Stewards keep it by hand. Kitshelf shows no due date.

## How the product is organized

Kitshelf has three parts. Borrowers use the reservation screen to see each kit's state, to reserve a kit, and to find how to return one. Stewards use the pickup screen, with two lists: Ready for pickup, for the kits to hand over, and Out on loan, for the kits to check in. A help page, the return guidance, tells borrowers how to bring a kit back.

## Process flow

```mermaid
flowchart TD
  open["Borrower opens the reservation screen"] --> holds{"Does the borrower already have a kit on loan?"}
  holds -->|"Yes"| blocked["Reserve is disabled: Return it before you reserve another"]
  blocked -->|"Borrower brings that kit back"| checkin["Steward presses Check in"]
  holds -->|"No"| reserved["Borrower presses Reserve this kit; the kit shows Reserved"]
  reserved -->|"Borrower comes to the steward desk"| handover["Steward presses Hand over; the kit shows On loan"]
  handover -->|"Borrower brings the kit back"| checkin
  checkin -->|"The kit shows Available"| open
```

The flow starts each time a borrower opens the reservation screen. A borrower who already has a kit on loan takes the Yes branch: the Reserve button is disabled, and the only way back is to return that kit and wait for a steward to press Check in. Every other borrower reserves the kit, collects it at the steward desk, and brings it back. The borrower is responsible for reserving and returning; a steward is responsible for the hand-over and the check-in. The loan ends at the check-in, and only then can the borrower reserve again.

## Product work graph

```mermaid
flowchart LR
  borrower["Borrower"] -->|"Reservation"| queue["Steward queue: Ready for pickup"]
  queue -->|"Reserved kit to hand over"| steward["Steward"]
  steward -->|"Kit, handed over"| borrower
  borrower -->|"Returned kit"| steward
  steward -->|"Kit shows Available"| members["Members"]
```

A borrower's reservation goes into the stewards' queue, the Ready for pickup list. From that list, a steward takes the reserved kit and hands it to the borrower. The borrower is responsible for the kit until they bring it back to a steward. The steward's check-in is the output every other member sees: the kit shows Available again. Kitshelf itself moves no kit; it carries the reservation to the stewards and the kit's state to the members.

## Product principles

Fair access comes first. A borrower holds at most one kit at a time, because there are far fewer kits than members who want them. A loan ends only when a steward checks the kit in.

## Vocabulary

A kit is a shared tool, such as a pressure washer or a tile cutter, that members borrow. A borrower is a member who reserves and uses a kit. A steward keeps the kits at the steward desk. Available, Reserved, and On loan are the three states a kit shows on the reservation screen. Hand over is the steward's step that starts a loan, and Check in is the steward's step that ends it.

## Business model

How Kitshelf is paid for, and whether a member pays anything to borrow a kit, is not known yet: no screen or document mentions money, and the owner has not answered.

## Where it stands today

Reserving, handing over, and checking in work today. A borrower cannot renew a loan: no screen has a renew action. The product intent plans one renewal per loan when nobody else is waiting for that kit (planned). How Kitshelf would know that nobody is waiting is not decided yet.

The pickup screen shows no time limit on a reservation and no cancel action. What happens to a reservation that nobody collects is still being decided by the stewards.

## Sources

- Purpose, the one-kit rule and its reason, the two roles, and planned renewals: the product intent — stated
- The loan steps, the states a kit shows, and the blocked-borrower message: the reservation screen and the pickup screen — observed
- Returns and check-in: the return guidance for borrowers and the pickup screen's Check in button — stated, observed
- Who Kitshelf serves first, volunteer stewards, and the two-week limit: the owner, in the earlier overview and in this run — owner
````

The child cannot check the clean guide either, so it returns the handback block with the `clean` command as its last line:

```markdown
Written: `docs/product-overview.md` — cleanup saved, 1321 words.
- Writes: cleanup saved
- Check: clean not run: this run has no shell
- Waiting for: a check run
- Next: run the `clean` command and return its phase, exit, and lines to this run
- Read: 6 of 120 files, 6 of 50 searches.
- Product documents: 3 checked of 3 found; not read: none
- Journeys traced: 1: a loan from reservation to check-in
- Conflicts: none found
- Owner statements: 5 kept word for word
- Skipped at the budget: none
- Asked: 6 questions, 3 answered, 3 deferred
- Changed since the last run: cleanup only
- Open questions: none
bun --no-env-file --no-install ./scripts/validate-overview.ts clean --root "/work/kitshelf"
```

The parent runs it and resumes the child with the result:

```text
Phase: clean
Command: bun --no-env-file --no-install ./scripts/validate-overview.ts clean --root "/work/kitshelf"
Exit: 0
validate-overview: clean: pass (docs/product-overview.md)
```

The child reads the target once more, finds the clean guide it wrote, and replies:

```markdown
Written: `docs/product-overview.md` — cleanup saved, 1321 words.
- Writes: cleanup saved
- Check: clean pass
- Waiting for: nothing
- Next: none; the run never asks to clean up again
- Read: 6 of 120 files, 6 of 50 searches.
- Product documents: 3 checked of 3 found; not read: none
- Journeys traced: 1: a loan from reservation to check-in
- Conflicts: none found
- Owner statements: 5 kept word for word
- Skipped at the budget: none
- Asked: 6 questions, 3 answered, 3 deferred
- Changed since the last run: cleanup only
- Open questions: none
```

Nothing else changed: the run wrote only the target path, twice, each time after its own gate, and the old backup file is where it was, untouched and unread. The clean guide still holds all five owner statements word for word, both diagrams, and every caveat: the business model, the renewal check, and uncollected reservations each still say what is not known. A later update recognizes this file as a 0.2.0 clean guide, keeps its five `Owner:` paragraphs, asks only the gaps it finds then, and does not restore the three questions that cleanup removed.
