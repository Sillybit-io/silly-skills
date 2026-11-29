# silly-skills

[![CI](https://github.com/Sillybit-io/silly-skills/actions/workflows/ci.yml/badge.svg)](https://github.com/Sillybit-io/silly-skills/actions/workflows/ci.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/Sillybit-io/silly-skills/badge)](https://scorecard.dev/viewer/?uri=github.com/Sillybit-io/silly-skills)
![License: CC BY-ND 4.0](https://img.shields.io/badge/license-CC%20BY--ND%204.0-lightgrey)
![Skills: 20](https://img.shields.io/badge/skills-20-blue)
![Agents: 10](https://img.shields.io/badge/agents-10-blue)

AI skills for work quality, review, speed, and standardization. Each skill is a `SKILL.md` file that runs unchanged in Claude Code, Cursor, and OpenCode, so it works the same way every time, for everyone on the team. A skill that recommends a model also has a persona under `agents/` for each of the three tools.

## License

Free to use, including commercially, with attribution. Source-available under CC BY-ND 4.0 — installing via a skills CLI is expressly permitted (see [NOTICE](NOTICE)); republishing modified versions requires written approval. The full licence text is in [LICENSE](LICENSE).

## Install

Skills are installed with the [`skills`](https://www.npmjs.com/package/skills) CLI. No clone, no build step.

Install everything — all twenty skills. `--all` installs them into all agents, without prompts:

```bash
npx skills add Sillybit-io/silly-skills --all
```

Install one skill by name:

```bash
npx skills add Sillybit-io/silly-skills --skill ai-review
```

Install one category, using the tree-path source format. Swap `review` for `ai-health`, `docs`, `engineering`, `planning`, or `workflow`:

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
| docs | [tech-writing](skills/docs/tech-writing/SKILL.md) | Writes a new README, how-to, reference page, or decision record from repository facts, naming the reader and their next action before it writes a word of prose. |
| engineering | [bug-fix-review](skills/engineering/bug-fix-review/SKILL.md) | Checks one local bug-fix commit in a fresh read-only session: the committed test must be the one you approved, by SHA-256, and the diff, the test, and the note must fix the reported bug. Returns PASS, CHANGES NEEDED, or INCOMPLETE for that exact commit. |
| engineering | [fix-bug](skills/engineering/fix-bug/SKILL.md) | Diagnoses one small bug with a regression test that fails for the reported reason and a named cause, asks you once, then commits only the fix, the test, and a short bug note on a local fix branch for a fresh reviewer to check. Nothing is pushed. |
| engineering | [ui-engineering](skills/engineering/ui-engineering/SKILL.md) | Builds UI code design-system first: reads existing components, extends tokens instead of hardcoding values, checks WCAG 2.2 accessibility, and renders or screenshots the result. |
| planning | [plan-builder](skills/planning/plan-builder/SKILL.md) | Builds a reviewed plan from your main session, which coordinates while a fresh child builds each todo: a byte-exact baseline snapshot, one receipt per todo with its real Acceptance and QA, commits scoped to that todo's own paths, and at most two independent result reviews before it reports complete. |
| planning | [plan-loop](skills/planning/plan-loop/SKILL.md) | Drives a plan to a reviewed state by launching fresh `plan-writer` and `plan-reviewer` children every round — never itself — with a two-round consent boundary and a structured handback on anything it cannot do alone. Runs in your main session. |
| planning | [plan-result-review](skills/planning/plan-result-review/SKILL.md) | Compares everything a build changed with the plan it implemented, from the build's own baseline snapshot, and weighs every difference as blocking or recorded. Returns MATCH, ACCEPTED, MISMATCH, or INCOMPLETE. |
| planning | [plan-review](skills/planning/plan-review/SKILL.md) | Reviews an implementation plan against repository evidence, describes every blocker it finds with a fix, and can loop — fixing and re-reviewing up to two rounds per consent — until the plan is approved. |
| planning | [plan-scout](skills/planning/plan-scout/SKILL.md) | Finds every producer and consumer of a named entry point, file, symbol, or format for a planning agent, with quoted excerpts, the searches it ran, and what it could not read. Never edits, runs commands, or judges a plan. |
| planning | [plan-writer](skills/planning/plan-writer/SKILL.md) | Researches the feature, reads the code one step around the change (to the end in security and production areas), asks product questions before technical ones, and writes a plan with hashed line citations, a design diagram when the request is a flow, and a final verification wave of at least four gates. |
| review | [ai-review](skills/review/ai-review/SKILL.md) | Reviews a pull request, merge request, or branch diff as a senior developer who knows the codebase; every finding is labelled fact or opinion and carries a severity from blocker to question. Stops before reading the diff when more than 300 non-gitignored files changed. |
| review | [pr-description](skills/review/pr-description/SKILL.md) | Writes the review-guidance block of a pull request description from the real diff: complexity, risk, rollback, which files need human eyes, and an AI-authorship disclosure. |
| review | [review-response](skills/review/review-response/SKILL.md) | Triages every comment on your own pull request as must-fix, valid-suggestion, opinion, or question, and drafts a substantive reply for each one before anything is posted. |
| workflow | [conventions-codifier](skills/workflow/conventions-codifier/SKILL.md) | Writes down the conventions a repository actually follows into a generated block in AGENTS.md or CONVENTIONS.md, with at least two file-and-line citations behind every rule. |
| workflow | [issue-refiner](skills/workflow/issue-refiner/SKILL.md) | Turns a vague ticket into a decision-complete brief — problem, outcome, acceptance criteria, risks, open questions — and writes it back to Linear, Jira, GitHub, or GitLab. |
| workflow | [secret-and-privacy-sweep](skills/workflow/secret-and-privacy-sweep/SKILL.md) | Judges whether a diff or working tree is too sensitive to publish across six categories, masking every value it reports and ending with a single verdict line. |
| workflow | [create-agent](skills/workflow/create-agent/SKILL.md) | Writes a persona folder under `agents/` for one existing skill, with a Claude Code file, an OpenCode file, and a Cursor file that load that skill. |
| workflow | [skill-writer](skills/workflow/skill-writer/SKILL.md) | Authors and reviews SKILL.md files for this repository: the frontmatter contract, the mandatory section order, the tone rules, a 700-character description budget, version bumps, and the attribution footer. |

## Running a skill on its suggested model

Some skills carry a model hint in their frontmatter: `metadata.suggested-model` (a `provider/model` id) and `metadata.suggested-effort` (`low`, `medium`, `high`, `xhigh`, or `max`). The hint is advisory: `SKILL.md` never pins a model, so every skill still runs on the model your tool uses. For a one-off, switch the model in your tool before you invoke the skill.

To pin the suggested model, install the skill's persona from `agents/`. The folder name is the role: `plan-reviewer` loads `plan-review`. The installer copies the file for your tool and rewrites its model line. No clone is needed:

```bash
curl -fsSL https://raw.githubusercontent.com/Sillybit-io/silly-skills/main/scripts/agent-install.sh | sh -s -- --tool opencode --agent plan-reviewer
curl -fsSL https://raw.githubusercontent.com/Sillybit-io/silly-skills/main/scripts/agent-install.sh | sh -s -- --tool opencode --all
sh scripts/agent-install.sh --tool cursor --agent ui-engineer --model claude-opus-5-5 --effort xhigh
```

`--agent` takes one persona, or several separated by commas. `--all` installs every persona. In a clone, the installer reads the local `agents/` folder; through `curl`, it downloads the files from GitHub. It never overwrites an existing file, so re-run with `--force` after a persona changes. Run `sh scripts/agent-install.sh --help` for every flag.

| Tool | Persona installs to | Invoke it |
| --- | --- | --- |
| Claude Code | `.claude/agents/<persona>.md` (or `~/.claude/agents/` with `--global`) | the subagent name, e.g. `plan-reviewer` |
| OpenCode | `.opencode/agents/<persona>.md` (or `~/.config/opencode/agents/`) | Shift+Tab or `/agents` for `plan-writer`, `plan-reviewer`, `plan-builder`, and `plan-loop`; ask the main agent to use `plan-scout`, `plan-result-reviewer`, `bug-fixer`, `bug-fix-reviewer`, `tech-writer`, or `ui-engineer` |
| Cursor | `.cursor/agents/<persona>.md` (or `~/.cursor/agents/`) | the subagent name, e.g. `plan-reviewer` |

Claude Code runs Claude models only, so a wrapper for a skill that suggests a non-Anthropic model pins the nearest Claude tier and says so in its own text.

| Skill | Suggested model | Effort |
| --- | --- | --- |
| plan-writer | `anthropic/claude-fable-5-2` | xhigh |
| plan-review | `openai/gpt-6.2-astra` | max |
| plan-scout | `anthropic/claude-sonnet-5-5` | none set |
| plan-loop | `anthropic/claude-sonnet-5-5` | high |
| plan-builder | `anthropic/claude-opus-5-5` | max |
| plan-result-review | `openai/gpt-6.2-astra` | max |
| fix-bug | `anthropic/claude-sonnet-5-5` | high |
| bug-fix-review | `openai/gpt-6.2-astra` | max |
| ui-engineering | `anthropic/claude-opus-5-5` | max |
| tech-writing | `anthropic/claude-fable-5-2` | medium |

[docs/agents.md](docs/agents.md) covers the rest: the agent file format in each tool, which agents may launch others, how to run `plan-scout` on an OpenAI model, and the models these skills were designed around.

### Which agent to start

| The owner wants to | OpenCode: switch to | Claude Code and Cursor |
| --- | --- | --- |
| write a plan and answer its questions | plan-writer | the main session with the plan-writer skill |
| write and review a plan until it passes | plan-loop | the main session with the plan-loop skill |
| run one review round, or decide round by round | plan-reviewer | the plan-reviewer subagent |
| build a reviewed plan | plan-builder | the main session: say "build this plan" |
| change a plan that is being built | plan-builder, in the building session: say what to change | the building session: say what to change |
| fix a small bug | none: say "fix bug" in the main session, such as Build | the main session: say "fix bug" |

The owner never starts `plan-scout` or `plan-result-reviewer`; the planning agents launch them. The main session that loads the `fix-bug` skill launches `bug-fixer` and `bug-fix-reviewer`. You start `tech-writer` and `ui-engineer` yourself, as the install table above shows. In OpenCode, Build with the `plan-builder` skill loaded also coordinates a build; `plan-builder` is the pick because its file pins the model and the launch set.

"In the picker" means the OpenCode mode is `primary` or `all`. Claude Code and Cursor have no mode field: a persona there runs as a subagent. Claude Code can also start one as the main session with `claude --agent <persona>`.

| Agent | OpenCode mode | In the picker | May launch |
| --- | --- | --- | --- |
| plan-builder | all | yes | plan-builder, plan-result-reviewer, plan-writer, plan-reviewer |
| plan-loop | primary | yes | plan-writer, plan-reviewer |
| plan-writer | all | yes | plan-scout |
| plan-reviewer | all | yes | plan-scout |
| plan-result-reviewer | subagent | no | plan-scout |
| plan-scout | subagent | no | none |
| bug-fixer | subagent | no | none |
| bug-fix-reviewer | subagent | no | none |
| tech-writer | subagent | no | none |
| ui-engineer | subagent | no | none |

Each tool has its own rules for whether a launched agent may launch more agents. [docs/agents.md](docs/agents.md#launch-rules-in-each-tool) lists them.

### Fix a small bug

`fix-bug` fixes one small bug, and your main session coordinates the whole run. Install both skills, and both personas for your tool:

```bash
npx skills add Sillybit-io/silly-skills --skill fix-bug --skill bug-fix-review
curl -fsSL https://raw.githubusercontent.com/Sillybit-io/silly-skills/main/scripts/agent-install.sh | sh -s -- --tool opencode --agent bug-fixer,bug-fix-reviewer
```

Swap `opencode` for `claude-code` or `cursor`. Then say "fix bug" in your main session and give it the report: a description, an issue, a log, a CI failure, a failing test, or a screenshot. In OpenCode, stay in your main session, such as Build: there is no agent to switch to. The main session launches `bug-fixer` to find the cause, and after the fix it launches a fresh `bug-fix-reviewer`. You can also call either child directly, like any subagent, but that does not start a fix: a child started on its own has no parent to check its limits, ask for your approval, or launch the review.

Before each launch, the main session needs proof from the host that the child cannot launch an agent, and that the reviewer cannot write. Without that proof, it replies `FIX-BUG: INCOMPLETE (<what is missing>)` and launches nothing.

You approve once, in the main session. Until then, the only file the child may add is a regression test that fails for the reported reason. The message `FIX-BUG: APPROVAL NEEDED (<bugRef>)` shows that test, its command, the observed failure, the cause, the scope, and the proposed edit. Reply yes to apply the edit, or no to stop; the test stays either way. Only that yes counts. A permission prompt, an issue comment, a hedged reply, or a yes to an earlier diagnosis does not.

The fixer stops `unsafe` when the host cannot give it stable test inputs or exclusive Git write access. The [`fix-bug` skill](skills/engineering/fix-bug/SKILL.md) describes every check the run makes.

The run ends with one of these lines:

| Line | What it means |
| --- | --- |
| `FIX-BUG: FIXED (<branch> at <head>)` | A fresh reviewer passed the commit, and the main session checked that the expected branch is checked out and that HEAD and its ref name the reviewed commit. Read the local commit with `git show <head>`. |
| `FIX-BUG: CHANGES NEEDED (<location>)` | The first finding gives a file and line, or just the path for a whole-file change such as an empty addition or a mode change. The commit stays local, and the bug is not reported fixed. |
| `FIX-BUG: INCOMPLETE (<what is missing>)` | A restriction or a piece of evidence could not be shown; the line names it. The run launches nothing more, and the bug is not reported fixed. What the run made before the stop stays as it is: nothing yet, the red test, or the unreviewed local commit. |
| `FIX-BUG: STOPPED (<kind>; <bugRef>)` | The run stopped. The lines below it give the reason and the next action. |

A verdict covers one commit only: a later commit needs a new review. Nothing is pushed. Saying "fix bug" and your yes never cover a push, a pull request, a tracker update, or a release; those stay your own steps.

A `scope` stop names `plan-writer` as the next role. It means the fix needs a strict area (security, sign-in, permissions, production, shared services, or stored data and migrations), a second implementation file or package, a dependency, a refactor, or a public-interface change. The stop names the paths it left untouched. Give that evidence to `plan-writer`, or to `plan-loop` to write and review the plan. An `unclear` stop asks instead for the one answer that tells the possible causes apart.

## Planning flow

Six skills take a change from a request to a checked build. Your main session coordinates, and fresh sessions do the parts that must be independent:

```mermaid
flowchart TD
  subgraph cycle ["plan-loop can run this cycle for you"]
    writer["plan-writer"] -->|"plan"| review["plan-review"]
    review -->|"REJECT: fix"| writer
  end
  scout["plan-scout"] -.->|"one bounded question"| writer
  scout -.->|"one bounded question"| review
  review -->|"OKAY"| builder["plan-builder"]
  builder -->|"after the last todo"| result["plan-result-review"]
  result -->|"first MISMATCH: fix"| builder
  result -->|"MATCH or ACCEPTED"| done(["DONE"])
  result -->|"second MISMATCH"| stopped(["STOPPED"])
  style writer fill:#dbeafe,stroke:#2563eb
  style review fill:#dbeafe,stroke:#2563eb
  style builder fill:#dcfce7,stroke:#16a34a
```

**Write and review.** `plan-writer` asks product questions before technical ones, then writes the plan to its own directory under `docs/plans/`. Each citation to code is a path and a line range with the file's hash, so the validator fails a citation to code that later changed. Run `plan-review` next, ideally on a different model family than the one that wrote the plan. On a rejection, it can fix the blockers and review again, up to two rounds before it asks whether to continue. Say "review and fix until it passes" and `plan-loop` runs the whole cycle in fresh sessions. It stops at the first `OKAY`, after two rounds without your fresh consent, or at anything it cannot do alone, and says what unblocks it. `plan-scout` is an optional read-only helper that returns quoted evidence and never edits.

**Behavior lines and slices.** A plan starts with Behavior lines: a few lines, in the words of a user or an operator, that say what the change does for them. You approve them before the todos are written, and `plan-loop` shows you lines that were approved only by default before its first review round. The result review checks each line against the build. A large plan groups its waves into slices that each ship alone, so it can be built slice by slice. Say "build this plan through slice S1" to stop after the first slice.

**Build.** Once a plan is reviewed, say "build this plan" in your main session. In OpenCode, switch to the `plan-builder` agent first; in Claude Code and Cursor, the session loads the `plan-builder` skill. Start from a fresh session when you can. The session coordinates and launches a fresh child for each todo, so no session carries the whole build. A new build runs on the plan's branch: the coordinator creates it when it can, and otherwise stops and names the command to run. Say "build this plan on the current branch" to build where you are. An interrupted build resumes from its last receipt. At the end, a fresh `plan-result-review` compares every change with the plan, including your own uncommitted work from before the build.

**Change a plan during a build.** Say what to change in the building session. The coordinator hands the change to a fresh `plan-writer`, then to a `plan-reviewer` for one round. After an `OKAY`, the build goes on from the next open todo and keeps the todos already done.

**Install them together.** `plan-builder`, `plan-loop`, and `plan-result-review` all use the validator bundled inside `plan-review`, so each one needs `plan-review` installed beside it; `plan-loop` also needs `plan-writer`, and `plan-builder` needs `plan-result-review`. The `skills` CLI installs only the skills you name, so install the whole category to get all six: `npx skills add https://github.com/Sillybit-io/silly-skills/tree/main/skills/planning`. `plan-scout` is optional everywhere it is offered — every skill that can delegate to it also works without it, searching the codebase itself instead. A coordinating skill always runs in your main session, because a child session may not be allowed to launch children.

Version 2.0.0 of the planning skills writes plan format 2; a plan written before it finishes on the version that wrote it. The planning skills also work inside Claude Code's Plan Mode and Cursor's Plan mode, as [docs/agents.md](docs/agents.md#plan-modes-in-each-tool) explains.

### Benchmark: with and without the skills

Three planning tasks were run in Claude Code twice: once with `plan-writer` and `plan-review` 0.5.0, and once with no planning skill. A blind scorer checked each plan against an answer key written before any plan existed. Without the skills, Claude Code planned in about half the time, 38.3 minutes against 78.4, for $21.19 against $37.16, and covered nearly the same answer-key items: 34 of 36, against 36. What the skills add is mostly outside the keys: the validator checks every cited line against a quoted excerpt and the file's hash, and a skill plan records the project's checks as a baseline and ends with a final verification wave. Each number is one run, so small differences mean little. Cost is the API-equivalent price Claude Code reports. Later versions were not benchmarked. [docs/benchmarks/planning.md](docs/benchmarks/planning.md) has the prompts, the answer keys, every measurement, and two reverted attempts at a faster `plan-writer`.

### How the plan skills compare with Spec Kit

Pick [Spec Kit](https://github.com/github/spec-kit) when the hard part is deciding what to build. Pick the plan skills when the hard part is changing code that already exists without breaking it. [docs/comparisons/spec-kit.md](docs/comparisons/spec-kit.md) compares the two topic by topic.

## Versioning

The repository follows SemVer as a whole: each release is a git tag plus a GitHub Release, and [CHANGELOG.md](CHANGELOG.md) records every notable change. Each skill also carries its own `metadata.version` and moves on its own: patch for a wording-only fix, minor for a new capability, and major when the workflow or the output contract changes. [RELEASING.md](RELEASING.md) gives the commands for both levels.

## Security and privacy

Every pull request runs gitleaks, which scans the full history for committed credentials, and this repository's validator. The validator fails the build on `FORBIDDEN_CONTENT`: secret-shaped strings, email addresses other than `example.com` and noreply ones, and absolute macOS home paths and Windows drive paths anywhere in the tree. OpenSSF Scorecard reports the repository's supply-chain posture on each push to `main` and once a week. No secrets, personal data, or internal references belong in this repository. To report something that slipped through, follow [SECURITY.md](SECURITY.md).

## Roadmap

- `test-gap-finder` — maps the behaviors a diff leaves untested, then splits them into a test plan an AI can write and one a human must design.
- `release-notes` — turns merged pull requests into a human-focused changelog and recommends the SemVer bump that goes with it.

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first, then write your skill with [skill-writer](skills/workflow/skill-writer/SKILL.md), which encodes the frontmatter contract, section order, and attribution footer this repository enforces in CI.
