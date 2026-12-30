# silly-skills

[![CI](https://github.com/Sillybit-io/silly-skills/actions/workflows/ci.yml/badge.svg)](https://github.com/Sillybit-io/silly-skills/actions/workflows/ci.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/Sillybit-io/silly-skills/badge)](https://scorecard.dev/viewer/?uri=github.com/Sillybit-io/silly-skills)
![License: CC BY-ND 4.0](https://img.shields.io/badge/license-CC%20BY--ND%204.0-lightgrey)
![Skills: 26](https://img.shields.io/badge/skills-26-blue)
![Agents: 14](https://img.shields.io/badge/agents-14-blue)

AI skills for work quality, review, speed, and standardization. Each skill is a `SKILL.md` file that runs unchanged in Claude Code, Grok Build (formerly Cursor), and OpenCode, so it works the same way every time, for everyone on the team. A skill that recommends a model also has a persona under `agents/` for each of the three tools.

## License

Free to use, including commercially, with attribution. Source-available under CC BY-ND 4.0 — installing via a skills CLI is expressly permitted (see [NOTICE](NOTICE)); republishing modified versions requires written approval. The full licence text is in [LICENSE](LICENSE).

## Install

Skills are installed with the [`skills`](https://www.npmjs.com/package/skills) CLI. No clone, no build step.

Install everything — all twenty-six skills. `--all` installs them into all agents, without prompts:

```bash
npx skills add Sillybit-io/silly-skills --all
```

That installs skills only. To run a skill on its suggested model, install the personas too, as the second step. This example is for OpenCode; [Personas and suggested models](docs/personas.md) covers the other tools:

```bash
curl -fsSL https://raw.githubusercontent.com/Sillybit-io/silly-skills/main/scripts/agent-install.sh | sh -s -- --tool opencode --all
```

Install one skill by name:

```bash
npx skills add Sillybit-io/silly-skills --skill ai-review
```

Install one category, using the tree-path source format. Swap `review` for `ai-health`, `docs`, `engineering`, `planning`, `research`, or `workflow`:

```bash
npx skills add https://github.com/Sillybit-io/silly-skills/tree/main/skills/review
```

To choose the agents, add `-a` once per agent. Without it, the CLI asks which agents to install into. To install every skill into chosen agents only, use `--skill '*'`:

```bash
npx skills add Sillybit-io/silly-skills --skill '*' -a claude-code -a cursor -a opencode
```

Every command works the same with `bunx` in place of `npx`. Update installed skills to their latest published version, or remove one:

```bash
npx skills update
npx skills remove ai-review
```

## Skills

| Category | Name | Description |
| --- | --- | --- |
| ai-health | [ai-audit](skills/ai-health/ai-audit/SKILL.md) | Read-only audit of every AI surface in a project — embedded prompts, skill files, agent configs, tool and MCP descriptions, model IDs — scored by severity into one report file. |
| docs | [doc-cleanup](skills/docs/doc-cleanup/SKILL.md) | Checks every command, path, script name, and environment variable in the docs against the real repository, fixes what is provably stale, then rewrites the prose in simple English. |
| docs | [extract-product-overview](skills/docs/extract-product-overview/SKILL.md) | Writes one product overview that teaches the product to new teammates and agents on the first read, with no code detail. It finds the product intent first, follows each main task through the product's own screens and copy across the roles that take part, draws the process flow and who hands what to whom, and asks you about every gap instead of guessing. It writes only `docs/product-overview.md`, announces an update before it replaces the file, checks the saved guide with its bundled checker, and removes the review material only after your separate yes. Coming from 0.1.0? Read [Updating a product overview](docs/personas.md#updating-a-product-overview). |
| docs | [tech-writing](skills/docs/tech-writing/SKILL.md) | Writes a new README, how-to, reference page, or decision record from repository facts, naming the reader and their next action before it writes a word of prose. |
| engineering | [bug-fix-review](skills/engineering/bug-fix-review/SKILL.md) | Checks one local bug-fix commit in a fresh read-only session: the committed test must be the one you approved, by SHA-256, and the diff, the test, and the note must fix the reported bug. Returns PASS, CHANGES NEEDED, or INCOMPLETE for that exact commit. |
| engineering | [fix-bug](skills/engineering/fix-bug/SKILL.md) | Diagnoses one small bug with a regression test that fails for the reported reason and a named cause, asks you once, then commits only the fix, the test, and a short bug note on a local fix branch for a fresh reviewer to check. Nothing is pushed. |
| engineering | [quality-gates](skills/engineering/quality-gates/SKILL.md) | Detects a project's languages and tools, shows one table of missing checks, and after your yes writes commit hooks, one check and one fix command, a pinned CI workflow, an ast-grep rule pack against narrating comments and debug leftovers, and a short rules block. It installs and runs nothing; it ends with the commands for you to run. |
| engineering | [ui-engineering](skills/engineering/ui-engineering/SKILL.md) | Builds UI code design-system first: reads existing components, extends tokens instead of hardcoding values, checks WCAG 2.2 accessibility, and renders or screenshots the result. |
| planning | [plan-builder](skills/planning/plan-builder/SKILL.md) | Builds a reviewed plan from your main session, which coordinates while a fresh child builds each todo: a byte-exact baseline snapshot, one receipt per todo with its real Acceptance and QA, commits scoped to that todo's own paths, and up to two independent result reviews before it reports complete. A fix you ask for is sized first: a small one gets a fix child and one more result review, a large one a question about a new plan. It pushes the build branch or opens a pull request only when you ask, as a draft when the build is not DONE. |
| planning | [plan-loop](skills/planning/plan-loop/SKILL.md) | Drives a plan to a reviewed state with one `plan-writer` child for every fix and a fresh `plan-reviewer` child every round — never itself — with a two-round consent boundary and a structured handback on anything it cannot do alone. Runs in your main session. |
| planning | [plan-result-review](skills/planning/plan-result-review/SKILL.md) | Compares everything a build changed with the plan it implemented, from the build's own baseline snapshot, and weighs every difference as blocking or recorded. Returns MATCH, ACCEPTED, MISMATCH, or INCOMPLETE. |
| planning | [plan-review](skills/planning/plan-review/SKILL.md) | Reviews an implementation plan against repository evidence, describes every blocker it finds with a fix, and can loop — fixing and re-reviewing up to two rounds per consent — until the plan is approved. |
| planning | [plan-scout](skills/planning/plan-scout/SKILL.md) | Finds every producer and consumer of a named entry point, file, symbol, or format for a planning agent, with quoted excerpts, the searches it ran, and what it could not read. Never edits, runs commands, or judges a plan. |
| planning | [plan-writer](skills/planning/plan-writer/SKILL.md) | Researches the feature, reads the code one step around the change (to the end in security and production areas), asks product questions before technical ones, and writes a plan with hashed line citations, a design diagram when the request is a flow, and a final verification wave of at least four gates. |
| planning | [todo-model-suggestions](skills/planning/todo-model-suggestions/SKILL.md) | Rates open implementation todos and compares owner-allowed models using dated public evidence. Reports advice in chat without selecting a model or starting work. |
| research | [idea-research](skills/research/idea-research/SKILL.md) | Checks whether an idea meets a real need and writes one note under `docs/plans/research/`: who has the problem, how they cope today, the public evidence for and against it, reported pain kept apart from willingness to pay, what is still unknown, and one low-cost test that would settle it, with a source ledger of each claim's link, read time, date, and whether it was verified. Writes only into a note workspace you isolated. |
| research | [technical-research](skills/research/technical-research/SKILL.md) | Answers technical research questions from the public web and writes one note under `docs/plans/research/`: what a library, API, or tool does at your project's version, and for a technical choice, the options and a recommendation kept apart from the facts, with a source ledger of each claim's link, read time, version, and whether it was verified. Writes only into a note workspace you isolated. Replaces `research-note`: remove that skill, then install this one and the `plan-researcher` persona again. |
| research | [ui-ux-research](skills/research/ui-ux-research/SKILL.md) | Researches an interface decision from public products and demos and documented UX and accessibility guidance, and writes one note under `docs/plans/research/`: what was observed, what the guidance says and under which condition, what follows for your project, and what to adopt, adapt, or avoid, with how to test it. Observations without a quote stay unverified, and no screenshot is saved. Writes only into a note workspace you isolated. |
| review | [ai-review](skills/review/ai-review/SKILL.md) | Reviews a pull request, merge request, or branch diff as a senior developer who knows the codebase; every finding is labelled fact or opinion and carries a severity from blocker to question. Stops before reading the diff when more than 300 non-gitignored files changed. |
| review | [pr-description](skills/review/pr-description/SKILL.md) | Writes a pull request description from the real diff: it fills the repository's pull request template, then adds a review-guidance block with complexity, risk, rollback, which files need human eyes, and an AI-authorship disclosure. |
| review | [review-response](skills/review/review-response/SKILL.md) | Triages every comment on your own pull request as must-fix, valid-suggestion, opinion, or question, and drafts a substantive reply for each one before anything is posted. |
| workflow | [conventions-codifier](skills/workflow/conventions-codifier/SKILL.md) | Writes down the conventions a repository actually follows into a generated block in AGENTS.md or CONVENTIONS.md, with at least two file-and-line citations behind every rule. |
| workflow | [issue-refiner](skills/workflow/issue-refiner/SKILL.md) | Turns a vague ticket into a decision-complete brief — problem, outcome, acceptance criteria, risks, open questions — and writes it back to Linear, Jira, GitHub, or GitLab. |
| workflow | [secret-and-privacy-sweep](skills/workflow/secret-and-privacy-sweep/SKILL.md) | Judges whether a diff or working tree is too sensitive to publish across six categories, masking every value it reports and ending with a single verdict line. |
| workflow | [create-agent](skills/workflow/create-agent/SKILL.md) | Writes a persona for Claude Code, OpenCode and Grok Build. Lists each skill the persona can select, one per line in `agents/<persona>/skill`. |
| workflow | [skill-writer](skills/workflow/skill-writer/SKILL.md) | Authors and reviews SKILL.md files for this repository: the frontmatter contract, the mandatory section order, the tone rules, a 700-character description budget, version bumps, and the attribution footer. |

## Guides

- [Personas and suggested models](docs/personas.md): run a skill on the model it suggests, and choose which agent to start in each tool.
- [Fix a small bug](docs/fix-bug.md): install and start `fix-bug`, approve the fix, and read the line the run ends with.
- [Planning flow](docs/planning.md): write, review, build, and check a plan, with the benchmark and the Spec Kit comparison.
- [Agents in each tool](docs/agents.md): how OpenCode, Claude Code, and Grok Build read and launch agents, and the models these skills were designed around.
- [Releasing](RELEASING.md): how skill versions and repository releases work, and the commands for both.
- [Security](SECURITY.md): how to report a problem, and the checks every pull request runs.

## Roadmap

- `test-gap-finder` — maps the behaviors a diff leaves untested, then splits them into a test plan an AI can write and one a human must design.
- `release-notes` — turns merged pull requests into a human-focused changelog and recommends the SemVer bump that goes with it.

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first, then write your skill with [skill-writer](skills/workflow/skill-writer/SKILL.md), which encodes the frontmatter contract, section order, and attribution footer this repository enforces in CI.
