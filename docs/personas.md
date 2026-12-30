# Personas and suggested models

This page shows how to run a skill on its suggested model, and which agent to start in each tool.

## Running a skill on its suggested model

Some skills carry a model hint in their frontmatter: `metadata.suggested-model` (a `provider/model` id) and `metadata.suggested-effort` (`low`, `medium`, `high`, `xhigh`, or `max`). The hint is advisory: `SKILL.md` never pins a model, so every skill still runs on the model your tool uses. For a one-off, switch the model in your tool before you invoke the skill.

To pin the suggested model, install the skill's persona from `agents/`. The folder name is the role: `plan-reviewer` loads `plan-review`. The installer copies the file for your tool and rewrites its model line. No clone is needed:

```bash
curl -fsSL https://raw.githubusercontent.com/Sillybit-io/silly-skills/main/scripts/agent-install.sh | sh -s -- --tool opencode --agent plan-reviewer
curl -fsSL https://raw.githubusercontent.com/Sillybit-io/silly-skills/main/scripts/agent-install.sh | sh -s -- --tool opencode --all
sh scripts/agent-install.sh --tool cursor --agent ui-engineer --model claude-opus-5-6 --effort xhigh
```

`--agent` takes one persona, or several separated by commas. `--all` installs every persona. In a clone, the installer reads the local `agents/` folder; through `curl`, it downloads the files from GitHub. It never overwrites an existing file, so re-run with `--force` after a persona changes. Run `sh scripts/agent-install.sh --help` for every flag.

| Tool | Persona installs to | Invoke it |
| --- | --- | --- |
| Claude Code | `.claude/agents/<persona>.md` (or `~/.claude/agents/` with `--global`) | the subagent name, e.g. `plan-reviewer` |
| OpenCode | `.opencode/agents/<persona>.md` (or `~/.config/opencode/agents/`) | Shift+Tab or `/agents` for `plan-writer`, `plan-reviewer`, `plan-builder`, `plan-loop`, `plan-researcher`, `bugfix-loop`, and `product-analyst`; ask the main agent to use `plan-scout`, `plan-result-reviewer`, `bug-fixer`, `bug-fix-reviewer`, `tech-writer`, or `ui-engineer`; Shift+Tab or `/agents` for `quality-engineer` too |
| Grok Build, terminal app | `.grok/agents/<persona>.md` (or `~/.grok/agents/`) with `--tool grok-build` | the subagent name, e.g. `plan-reviewer` |
| Grok Build, Agents Window | `.cursor/agents/<persona>.md` (or `~/.cursor/agents/`) with `--tool cursor`, which is deprecated | the subagent name, e.g. `plan-reviewer` |

When both Grok Build folders hold a persona, `.cursor/` takes precedence over `.grok/`. The terminal app reads a project's skills from `.grok/skills/`, and the Agents Window from `.agents/skills/` and `.cursor/skills/`.

Claude Code runs Claude models only, so a wrapper for a skill that suggests a non-Anthropic model pins the nearest Claude tier and says so in its own text.

| Skill | Suggested model | Effort |
| --- | --- | --- |
| plan-writer | `anthropic/claude-fable-5-2` | high |
| plan-review | `openai/gpt-6.3-astra` | high |
| plan-scout | `anthropic/claude-sonnet-5-6` | none set |
| plan-loop | `anthropic/claude-sonnet-5-6` | high |
| plan-builder | `anthropic/claude-opus-5-6` | high |
| plan-result-review | `openai/gpt-6.3-astra` | high |
| todo-model-suggestions | none | none set |
| fix-bug | `anthropic/claude-sonnet-5-6` | high |
| bug-fix-review | `openai/gpt-6.3-astra` | high |
| quality-gates | `anthropic/claude-sonnet-5-6` | high |
| ui-engineering | `anthropic/claude-opus-5-6` | high |
| tech-writing | `anthropic/claude-fable-5-2` | medium |
| technical-research | `anthropic/claude-sonnet-5-6` | high |
| extract-product-overview | `anthropic/claude-fable-5-2` | high |

[Agents in each tool](agents.md) covers the rest: the agent file format in each tool, which agents may launch others, how to run `plan-scout` on an OpenAI model, and the models these skills were designed around.

### How `plan-researcher` chooses a skill

`plan-researcher` chooses one skill per topic, based on the evidence you need. For example, three questions about the same feature can need different skills:

- `idea-research` checks demand. Who needs separate workspaces, what do they do today, and would they pay for them?
- `technical-research` checks version-specific behavior and compares approaches. Does our SDK version support switching workspaces without a new login?
- `ui-ux-research` examines interface behavior and accessibility. Where should keyboard focus go after a workspace switch?

All three share the same model: `anthropic/claude-sonnet-5-6` at `high` effort. Only `technical-research` supplies the model hint, so only it appears in the table above. The order in `agents/plan-researcher/skill` sets no default and preloads nothing.

## Which agent to start

| The owner wants to | OpenCode: switch to | Claude Code and Grok Build |
| --- | --- | --- |
| collect web sources for a plan before it is written | plan-researcher | the plan-researcher subagent |
| write a plan and answer its questions | plan-writer | the main session with the plan-writer skill |
| write and review a plan until it passes | plan-loop | the main session with the plan-loop skill |
| run one review round, or decide round by round | plan-reviewer | the plan-reviewer subagent |
| build a reviewed plan | plan-builder | the main session: say "build this plan" |
| change a plan that is being built | plan-builder, in the building session: say what to change | the building session: say what to change |
| ask for a fix after a build stopped or finished | plan-builder, in the building session: say what to fix; "fix them and review again" buys one fix and one more result round, "fix them until it passes" buys two | the building session: say what to fix; "fix them and review again" buys one fix and one more result round, "fix them until it passes" buys two |
| push the build branch or open a pull request | plan-builder, in the building session: say "push the branch" or "open a pull request in HOST/OWNER/REPO"; it pushes only when you ask, and opens a draft when the build is not DONE | the building session: say "push the branch" or "open a pull request in HOST/OWNER/REPO"; it pushes only when you ask, and opens a draft when the build is not DONE |
| fix a small bug | bugfix-loop, or the main session, such as Build: type `@fix-bug`, or say "fix bug" | the main session: type `@fix-bug`, or say "fix bug" |
| set up quality gates in a project | quality-engineer | the main session with the quality-gates skill, so it can ask about the table |
| write or update a product overview | product-analyst | the main session with the extract-product-overview skill, or the product-analyst subagent, which asks its questions through the main session |

The owner never starts `plan-scout` or `plan-result-reviewer`; the planning agents launch them. The main session that loads the `fix-bug` skill, or the `bugfix-loop` agent in OpenCode, launches `bug-fixer` and `bug-fix-reviewer`. You start `quality-engineer`, `product-analyst`, `tech-writer`, and `ui-engineer` yourself, as the install table above shows. `plan-writer` may start `plan-researcher` for a plan's web research, and `plan-reviewer` may start it to gather sources for a review's checks, as [Planning flow](planning.md) says. You can start it yourself when you want a research note. No other agent launches it: `plan-result-reviewer` never does. In OpenCode, Build with the `plan-builder` skill loaded also coordinates a build; `plan-builder` is the pick because its file pins the model and the launch set.

"In the picker" means the OpenCode mode is `primary` or `all`. Claude Code and Grok Build have no mode field: a persona there runs as a subagent. Claude Code can also start one as the main session with `claude --agent <persona>`.

| Agent | OpenCode mode | In the picker | May launch |
| --- | --- | --- | --- |
| plan-builder | all | yes | plan-builder, plan-result-reviewer, plan-writer, plan-reviewer |
| plan-loop | primary | yes | plan-writer, plan-reviewer |
| plan-writer | all | yes | plan-scout, plan-researcher |
| plan-reviewer | all | yes | plan-scout, plan-researcher |
| plan-result-reviewer | subagent | no | plan-scout |
| plan-scout | subagent | no | none |
| bug-fixer | subagent | no | none |
| bug-fix-reviewer | subagent | no | none |
| bugfix-loop | primary | yes | bug-fixer, bug-fix-reviewer |
| quality-engineer | all | yes | none |
| plan-researcher | all | yes | none |
| product-analyst | all | yes | none |
| tech-writer | subagent | no | none |
| ui-engineer | subagent | no | none |

Each tool has its own rules for whether a launched agent may launch more agents. [Agents in each tool](agents.md#launch-rules-in-each-tool) lists them.

## Updating a product overview

`extract-product-overview` 0.2.0 and the `product-analyst` persona write one file, `docs/product-overview.md`, and nothing else. They make no backup. This section says when a run replaces an existing overview, how a run that another agent launched asks you, how the saved guide is checked and cleaned up, and how to move from an earlier version.

**Replacing an existing overview.** A run replaces the file only after it recognized the current copy and reconciled it: each earlier owner statement is kept word for word, and the run asks you about earlier text with no clear author or place before it replaces anything. Then one of two paths applies:

1. You ask to update or replace the product overview. Your request is the authority. The run shows you the notice first: the file it replaces, that no backup is made, what changes and why, and the owner statements it keeps. It does not ask you to vote again. That is the `update` row.
2. You only ask for an overview, and one exists. The run shows the notice and asks: Replace `docs/product-overview.md` with the new guide? Answer yes or no. That is the `replace question` row. Only your plain yes to that question replaces the file, in the `approved` row. Any other answer ends in the `declined` row, and a run that may not ask ends in the `no consent` row.

Just before the write, the run reads the file again. If it is not the copy the notice named, the run ends in the `changed original` row and writes nothing.

**Keeping your own copy.** The run keeps no copy of the old text. When you want one, commit the file or copy it yourself before the run writes. Git can restore the file only from a commit you made; uncommitted text has no other copy.

**When another agent launches the persona.** A launched `product-analyst` asks you through the agent that launched it, the parent. In Claude Code and Grok Build the persona always runs that way. Its reply is the skill's pending block, or a handback block that waits. The parent shows you its question, notice, or cleanup prompt unchanged, then resumes the same run with your own answer.

- For an update, the parent passes on your own words. A child that only gets "run the skill" treats the task as a request for an overview, so it asks the replacement question before it replaces a file.
- In a child run, an update waits in the `notice pending` row until the parent says that you saw the notice. Seeing the notice is not a vote.
- A yes the parent writes, general assent such as "go ahead with everything", and your answer to another question never count as your yes to the replacement question or to the cleanup prompt.
- When the parent cannot resume the same run, start again in the main session: in OpenCode, switch to `product-analyst`; in Claude Code and Grok Build, load the skill in the main session.

**Checking the saved guide.** The skill bundles a read-only checker, `scripts/validate-overview.ts`, in its own folder. The `skills` CLI installs it with the skill. The persona installer, `agent-install.sh`, installs only the persona file and never the checker. Run the checker with Bun from a skill folder outside the product checkout, such as a user-wide install under `~/.agents/skills/extract-product-overview/` or `~/.claude/skills/extract-product-overview/`, or `skills/docs/extract-product-overview/` in a clone of this repository. A skill copy inside the product checkout is product text, so do not run it from there. Give the product root as a literal path, and use `clean` in place of `draft` after a cleanup:

```bash
bun --no-env-file --no-install ./scripts/validate-overview.ts draft --root "<product-root>"
```

The persona has no shell on any of the three hosts, so it never runs the checker itself and asks for no new permission. After each save, its reply waits for a check run and ends with the command. The check counts as not run until you, or the parent, return the phase, the exit code, and the lines. The checker proves the structure only: not the model ID, not that a diagram renders, and not that a claim is true. The tests in this repository check the persona prompts as text; they do not prove that a host enforces them.

**Cleaning up.** After the draft check passes and every question has an answer or one you chose to leave open, the run lists what it would remove and asks: is everything good? should I clean up? Only your fresh plain yes to that prompt, for the draft it names, removes the review material: the open questions, their pointers, and the list of product documents. That is the `cleanup` row. Any other answer leaves the draft as it is, in the `cleanup declined` row. The run then checks the clean guide and never asks to clean up again.

**Which files can be updated.** A run recognizes four kinds of file:

- a 0.2.0 draft: it opens with frontmatter that holds `version: "0.2.0"`, still has its open questions and its list of product documents, and passes the `draft` check;
- a 0.2.0 clean guide: the same without that review material, and it passes the `clean` check;
- an overview written by 0.1.0: its title ends in `: product overview`, the line `Written by extract-product-overview on <date>.` follows it, and its sections carry the fixed 0.1.0 titles, with at most three extra `What people can do: <area>` sections;
- an overview written by a pre-release build of 0.2.0: it has the line `Product overview · format 1 · <date>` under the title.

The 0.1.0 and pre-release kinds are read as input only; the next save is a 0.2.0 draft. Neither has a creation date, so the run asks you when the guide was first written. A file in none of these kinds, one that mixes them, a draft with only part of its review material, or one whose sections are empty ends in the `unrecognized` row. Nothing is written; edit the file, or move it away, and run again. Version 0.1.0 may have left `docs/product-overview.previous.md`. Version 0.2.0 never opens, names, or removes that file. Delete it yourself when you no longer need it.

**Refreshing the skill and the persona together.** The persona's prompt belongs with version 0.2.0 of the skill. When the two disagree, the run opens no product file and ends in the `conflict` row, whose next step is to refresh both. That happens when the persona loads a skill copy with another version, or one that asks for a backup, a second file, slides, a Git command, or a replacement or cleanup on a yes from the request or another agent, refuses every replacement in a child run, or asks for a vote before an explicit update. It also happens when an older persona prompt asks the new skill for one of those. Update the skill, then install the persona again with `--force`:

```bash
npx skills update
curl -fsSL https://raw.githubusercontent.com/Sillybit-io/silly-skills/main/scripts/agent-install.sh | sh -s -- --tool opencode --agent product-analyst --force
```

Swap `opencode` for your tool. `--force` replaces the installed persona file with the new one. To keep a model or effort you chose, pass it again with `--model <id> --effort <level>`; the installer keeps no other local change. When you edited the persona file by hand, copy your change before you run the installer, and add it again after.
