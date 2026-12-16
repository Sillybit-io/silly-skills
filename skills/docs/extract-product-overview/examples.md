## Prompt

> Write a product overview of this repository, so new teammates and agents learn the product fast and I can build slides from it. Give it to me as text, not a file. Do not ask questions.

The input is the silly-skills repository at the commit that adds this skill. It holds a README, a personas guide, three more user guides, the notice, the security policy, the changelog, and twenty-three skills.

## Without skill

A competent agent with no skill loaded reads the README and the folder tree, then writes a solid overview in the shape it knows best, a project README:

````markdown
# silly-skills — Product Overview

## What it is

silly-skills is a collection of reusable AI agent skills. Each skill is a `SKILL.md`
file that runs unchanged in Claude Code, Grok Build, and OpenCode.

## Key features

- 23 skills across six categories: ai-health, docs, engineering, planning, review, workflow
- Personas under `agents/` that pin a suggested model for each tool
- A planning pipeline: plan-writer → plan-review → plan-builder → plan-result-review
- A validator (`scripts/validate.ts`) that checks every skill's frontmatter and sections

## Architecture

- `skills/<category>/<name>/SKILL.md` — the skill, with `examples.md` and optional `references/`
- `agents/<persona>/` — one file each for Claude Code, OpenCode, and Grok Build
- `scripts/` — TypeScript checks run with Bun; Biome, markdownlint, and lefthook gate commits

## Getting started

Install every skill with the `skills` CLI, as the README's Install section shows.

## Target users

Developers and engineering teams who use AI coding agents and want consistent,
high-quality results.

## Roadmap

- test-gap-finder
- release-notes
````

It is accurate as far as it goes. It is also a technical document: file paths, a script name, a runtime, and lint tools sit beside the product facts. Nothing tells a reader which lines the repository states and which the agent guessed: "consistent, high-quality results" for "developers and engineering teams" is a guess. The business model is not mentioned at all, so a reader cannot tell "free" from "not known". It names no source, asks no question, and has no shape a slide can take.

## With skill

**Steps 1–3.** The request asks for text and says not to ask, so the run cannot ask, and it writes no file. Three file-name searches run the discovery list: the root names find `README.md`, the hidden and agent names find nothing, and the names under `docs/` find `docs/personas.md`. No file exists at the target path.

**Steps 4–7.** The run reads 2 product documents, then 30 files of user-facing copy: the planning, bug-fix, and agents guides, the contributing guide, the notice, the security policy, the changelog, and the description of each of the twenty-three skills. Three more file-name searches list the skill files, the persona folders, and the root. It opens no env file and runs no content search. Read: 32 of 120 files, 6 of 50 searches.

**Steps 8–11.** The draft follows Output format. No document states a business model, so that section gets the no-evidence headline and question 1. The run cannot ask, so all four gaps stay under Open questions.

**Steps 12 and 17.** The reply is the handback block:

```markdown
Not written: text was asked for; the document follows as text.
- Backup: none
- Read: 32 of 120 files, 6 of 50 searches.
- Product documents: 2 checked of 2 found; not read: none
- Conflicts: none found
- Not found: Business model
- Skipped at the budget: none
- Asked: none
- Changed since the last run: first run
- Open questions: 4, each on its own numbered line below
1. How does Sillybit fund or earn from the catalogue? — No file states a business model; the license only says how others may use it.
2. Which teams or roles is the catalogue built for first? — The README speaks to the team but names no role, team size, or industry.
3. Which result shows that the catalogue works? — No file names a goal or a measure for the product.
4. When do the two roadmap skills arrive, and in which order? — The roadmap lists them with no date or order.
```

The document follows below it:

````markdown
# silly-skills: product overview

Written by extract-product-overview on 2026-12-16.

## The product in one sentence

**silly-skills is a catalogue of AI skills that make agent work run the same way in three coding tools.**

- Each skill is one instruction file that an AI agent loads and follows
- The same skill runs unchanged in Claude Code, Grok Build, and OpenCode
- Skills cover work quality, review, speed, and standardization
- A persona runs a skill on the model that skill suggests

> Notes:
>
> - Each skill works the same way every time, for everyone on the team. [stated: the README]
> - A skill that recommends a model also has a persona for each of the three tools. [stated: the README]
>
> Basis:
>
> - H: stated — the README
> - 1: stated — the README
> - 2: stated — the README
> - 3: stated — the README
> - 4: stated — the personas guide

## The problem

**AI agent work changes from run to run, and open-ended runs waste effort.**

- Without a shared method, each session picks its own approach (inferred)
- Open-ended agent loops have burned tokens with no stop condition
- Documents drift into talk about the software instead of help for the reader
- A long agent build loses its place when a session ends (inferred)

> Notes:
>
> - The promise that a skill works the same way every time implies that runs differ without one. [inferred: the README]
> - Every open-ended step in a skill has a numbered budget, because the framework this catalogue replaces burned tokens on runaway loops. [stated: the skill-writer skill]
> - The plan-builder skill keeps a durable record so an interrupted build resumes from its last receipt. [stated: the planning guide]
>
> Basis:
>
> - H: inferred — the README and the skill-writer skill
> - 1: inferred — the README
> - 2: stated — the skill-writer skill
> - 3: stated — the tech-writing skill
> - 4: inferred — the plan-builder skill description

## Who it is for

**Teams that build and review software with AI agents in Claude Code, Grok Build, or OpenCode.**

- Teams that want the same result from every teammate's agent
- Owners who plan, review, and build changes through agent sessions
- Contributors who write new skills in the catalogue's house style
- Companies too, since commercial use is allowed with attribution

> Notes:
>
> - The planning guide speaks to an owner whose main session coordinates while fresh sessions do the parts that must be independent. [stated: the planning guide]
> - Installing and using a skill, commercially too, is allowed and is not redistribution. [stated: the notice]
>
> Basis:
>
> - H: inferred — the README
> - 1: stated — the README
> - 2: stated — the planning guide
> - 3: stated — the contributing guide
> - 4: stated — the notice

## What people can do

**People install the skills they need and run planning, review, bug-fix, docs, and audit work through them.**

- Write, review, build, and check a change plan with independent sessions
- Review a pull request, answer its comments, and write its description
- Fix one small bug with a failing test first and an independent check
- Write new technical documents, clean up stale ones, or write a product overview
- Audit how a project uses AI, set up quality gates, and sweep for secrets

> Notes:
>
> - A person installs every skill with one command of the skills tool, or one skill, or one category. [stated: the README]
> - A persona is installed in a second step, for one tool at a time. [stated: the personas guide]
> - An interrupted build resumes from its last receipt, and a plan can change while it is being built. [stated: the planning guide]
>
> Basis:
>
> - H: stated — the README
> - 1: stated — the planning guide
> - 2: stated — the README
> - 3: stated — the bug-fix guide
> - 4: stated — the README
> - 5: stated — the README

## How the product is organized

**The catalogue is a set of skills in six categories, plus personas that pin a model.**

- The categories are AI health, docs, engineering, planning, review, and workflow
- Each skill has the same six parts, from purpose to a QA checklist
- Each skill ships a worked example, with and without the skill
- Planning skills pass work between a writer, a reviewer, a builder, and a checker
- Each skill carries its own version number

> Notes:
>
> - The six parts are purpose, when to use, workflow, output format, guardrails, and a QA checklist. [stated: the skill-writer skill]
> - The planning flow runs plan-writer, plan-review, plan-builder, and plan-result-review, and plan-loop can run the write and review cycle for the owner. [stated: the planning guide]
> - A persona's name is its role: plan-reviewer loads plan-review. [stated: the personas guide]
>
> Basis:
>
> - H: stated — the README
> - 1: stated — the README
> - 2: stated — the skill-writer skill
> - 3: stated — the skill-writer skill
> - 4: stated — the planning guide
> - 5: stated — the contributing guide

## Product principles

**A skill works the same way in every tool, and it claims nothing it did not check.**

- No skill depends on one agent tool
- Every command and link in a skill was run or opened first
- Every open-ended step has a numbered budget and a fallback
- A hedged remark never changes a result without a yes
- Free to use with attribution; modified copies need written approval

> Notes:
>
> - Skills are written in simple English: short sentences, active voice, one instruction per sentence. [stated: the skill-writer skill]
> - No secret, personal data, or internal reference goes into the repository, and every pull request is checked for them. [stated: the security policy]
>
> Basis:
>
> - H: stated — the skill-writer skill
> - 1: stated — the skill-writer skill
> - 2: stated — the skill-writer skill
> - 3: stated — the skill-writer skill
> - 4: stated — the skill-writer skill
> - 5: stated — the README

## Vocabulary

**Five words carry the product: skill, persona, suggested model, receipt, and verdict.**

- Skill: one instruction file an agent loads to do one job
- Persona: an agent file for one tool that loads one skill
- Suggested model: an advisory model hint that a skill carries
- Receipt: the record of one built todo, with its real checks
- Verdict: the one-word result of a review, such as OKAY or MATCH

> Notes:
>
> - Behavior lines say, in a user's words, what a planned change does for them. [stated: the planning guide]
> - A slice is a group of waves in a large plan that ships alone. [stated: the planning guide]
> - Grok Build was formerly named Cursor. [stated: the README]
>
> Basis:
>
> - H: inferred — the README, the guides, and the skill descriptions
> - 1: stated — the README
> - 2: stated — the personas guide
> - 3: stated — the personas guide
> - 4: stated — the plan-builder skill description
> - 5: stated — the plan-review and plan-result-review skill descriptions

## Business model

**Not found in the repository.**

> Notes:
>
> - See question 1 under Open questions.

## Where it stands today

**The catalogue is in active release, with two more skills on its roadmap.**

- Twenty-three skills sit in six categories
- The latest release added a persona that starts a bug fix
- The roadmap names a test-gap finder and a release-notes writer
- Contributions are welcome under the house style for skills

> Notes:
>
> - The changelog lists two releases on 2026-12-16. [stated: the changelog]
> - Every pull request runs a scan for committed credentials and the catalogue's own checks. [stated: the security policy]
>
> Basis:
>
> - H: stated — the changelog and the README
> - 1: observed — the skill folders
> - 2: stated — the changelog
> - 3: stated — the README
> - 4: stated — the README

## Open questions

**Four questions need an owner answer.**

- How does Sillybit fund or earn from the catalogue?
- Which teams or roles is the catalogue built for first?
- Which result shows that the catalogue works?
- When do the two roadmap skills arrive, and in which order?

> Notes:
>
> 1. How does Sillybit fund or earn from the catalogue? — No file states a business model; the license only says how others may use it.
> 2. Which teams or roles is the catalogue built for first? — The README speaks to the team but names no role, team size, or industry.
> 3. Which result shows that the catalogue works? — No file names a goal or a measure for the product.
> 4. When do the two roadmap skills arrive, and in which order? — The roadmap lists them with no date or order.

## Sources

**The document rests on the README, the personas guide, four more guides, and the skill descriptions.**

- The README: what the catalogue is, its skills, and its roadmap
- The personas guide: suggested models and which agent to start
- The planning, bug-fix, agents, and contributing guides
- The notice, the security policy, and the changelog
- No conflict found between the documents and the catalogue

> Notes:
>
> - README.md — stated
> - docs/personas.md — stated
````
