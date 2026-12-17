# Personas and suggested models

This page shows how to run a skill on its suggested model, and which agent to start in each tool.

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
| OpenCode | `.opencode/agents/<persona>.md` (or `~/.config/opencode/agents/`) | Shift+Tab or `/agents` for `plan-writer`, `plan-reviewer`, `plan-builder`, `plan-loop`, `plan-researcher`, `bugfix-loop`, and `product-analyst`; ask the main agent to use `plan-scout`, `plan-result-reviewer`, `bug-fixer`, `bug-fix-reviewer`, `tech-writer`, or `ui-engineer`; Shift+Tab or `/agents` for `quality-engineer` too |
| Grok Build, terminal app | `.grok/agents/<persona>.md` (or `~/.grok/agents/`) with `--tool grok-build` | the subagent name, e.g. `plan-reviewer` |
| Grok Build, Agents Window | `.cursor/agents/<persona>.md` (or `~/.cursor/agents/`) with `--tool cursor`, which is deprecated | the subagent name, e.g. `plan-reviewer` |

When both Grok Build folders hold a persona, `.cursor/` takes precedence over `.grok/`. The terminal app reads a project's skills from `.grok/skills/`, and the Agents Window from `.agents/skills/` and `.cursor/skills/`.

Claude Code runs Claude models only, so a wrapper for a skill that suggests a non-Anthropic model pins the nearest Claude tier and says so in its own text.

| Skill | Suggested model | Effort |
| --- | --- | --- |
| plan-writer | `anthropic/claude-fable-5-2` | high |
| plan-review | `openai/gpt-6.3-astra` | high |
| plan-scout | `anthropic/claude-sonnet-5-5` | none set |
| plan-loop | `anthropic/claude-sonnet-5-5` | high |
| plan-builder | `anthropic/claude-opus-5-5` | high |
| plan-result-review | `openai/gpt-6.3-astra` | high |
| fix-bug | `anthropic/claude-sonnet-5-5` | high |
| bug-fix-review | `openai/gpt-6.3-astra` | high |
| quality-gates | `anthropic/claude-sonnet-5-5` | high |
| ui-engineering | `anthropic/claude-opus-5-5` | high |
| tech-writing | `anthropic/claude-fable-5-2` | medium |
| research-note | `anthropic/claude-sonnet-5-5` | high |
| extract-product-overview | `anthropic/claude-fable-5-2` | high |

[Agents in each tool](agents.md) covers the rest: the agent file format in each tool, which agents may launch others, how to run `plan-scout` on an OpenAI model, and the models these skills were designed around.

## Which agent to start

| The owner wants to | OpenCode: switch to | Claude Code and Grok Build |
| --- | --- | --- |
| collect web sources for a plan before it is written | plan-researcher | the plan-researcher subagent |
| write a plan and answer its questions | plan-writer | the main session with the plan-writer skill |
| write and review a plan until it passes | plan-loop | the main session with the plan-loop skill |
| run one review round, or decide round by round | plan-reviewer | the plan-reviewer subagent |
| build a reviewed plan | plan-builder | the main session: say "build this plan" |
| change a plan that is being built | plan-builder, in the building session: say what to change | the building session: say what to change |
| fix a small bug | bugfix-loop, or the main session, such as Build: type `@fix-bug`, or say "fix bug" | the main session: type `@fix-bug`, or say "fix bug" |
| set up quality gates in a project | quality-engineer | the main session with the quality-gates skill, so it can ask about the table |
| write or update a product overview | product-analyst | the main session with the extract-product-overview skill, so it can ask its gap questions and the update question |

The owner never starts `plan-scout` or `plan-result-reviewer`; the planning agents launch them. The main session that loads the `fix-bug` skill, or the `bugfix-loop` agent in OpenCode, launches `bug-fixer` and `bug-fix-reviewer`. You start `quality-engineer`, `product-analyst`, `tech-writer`, and `ui-engineer` yourself, as the install table above shows. `plan-writer` may start `plan-researcher` for a plan's web research, as [Planning flow](planning.md) says, and you can start it yourself when you want a research note; no other planning agent launches it. In OpenCode, Build with the `plan-builder` skill loaded also coordinates a build; `plan-builder` is the pick because its file pins the model and the launch set.

"In the picker" means the OpenCode mode is `primary` or `all`. Claude Code and Grok Build have no mode field: a persona there runs as a subagent. Claude Code can also start one as the main session with `claude --agent <persona>`.

| Agent | OpenCode mode | In the picker | May launch |
| --- | --- | --- | --- |
| plan-builder | all | yes | plan-builder, plan-result-reviewer, plan-writer, plan-reviewer |
| plan-loop | primary | yes | plan-writer, plan-reviewer |
| plan-writer | all | yes | plan-scout, plan-researcher |
| plan-reviewer | all | yes | plan-scout |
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

`extract-product-overview` 1.0.0 and the `product-analyst` persona write one file, `docs/product-overview.md`, and nothing else. They make no backup. This section says when a run may replace an existing overview, and how to move from version 0.1.0.

**Replacing an existing overview.** A run replaces the file only in the skill's `approved` row. All of these must hold:

1. You ask to update the product overview. Without that, a run that finds the file ends in the `no update asked` row.
2. The run recognizes the current file and finds a place for everything in it. Each earlier owner statement is kept word for word, unless the preview names it as replaced, with the reason.
3. The run shows the update preview: the current copy, what changes and why, the owner statements it keeps, and how the write works.
4. You answer the preview with a plain yes, in the same session. A yes in your request, or one passed on by another agent, does not count. Any other answer ends in the `declined` row, and a run that cannot ask ends in the `no consent` row without a preview.
5. Just before the write, the run reads the file again, and it is still the copy it previewed. If it changed, the run ends in the `changed original` row and writes nothing.

So run updates where the run can ask you: in OpenCode, switch to `product-analyst`; in Claude Code and Grok Build, load the skill in the main session.

**Keeping your own copy.** The run keeps no copy of the old text. When you want one, commit the file or copy it yourself before you answer yes. Git can restore the file only from a commit you made; uncommitted text has no other copy.

**Which files can be updated.** A run recognizes two kinds of file:

- an overview written by 0.1.0: its title ends in `: product overview`, the line `Written by extract-product-overview on <date>.` follows it, and its sections carry the fixed 0.1.0 titles, with at most three extra `What people can do: <area>` sections;
- an overview written by 1.0.0 or later: it has the line `Product overview · format 1 · <date>` under the title.

A file in neither format, one that mixes both, or one whose sections are empty, ends in the `unrecognized` row. Earlier text with no clear author or place ends in the `unresolved` row. In both cases nothing is written; edit the file, or move it away, and run again. Version 0.1.0 may have left `docs/product-overview.previous.md`. Version 1.0.0 never opens, names, or removes that file. Delete it yourself when you no longer need it.

**When another agent launches the persona.** A launched `product-analyst` cannot ask you anything. Neither can the persona in Claude Code and Grok Build: its prompt says it runs as a subagent and never asks. It lists every gap under Open questions and returns them in its reply, the `no consent` reply included, and it shows no preview. It may write a first overview when no file exists yet. It never replaces an existing overview: that run ends in the `no consent` row. To update, run in the main session as above.

**Refreshing the skill and the persona together.** The persona's prompt and the skill must come from the same release. When they disagree, the run opens no product file and ends in the `conflict` row, whose next step is to refresh both. That happens when the persona loads an older skill copy that asks for a backup, a second file, slides, or a replacement on a yes from the request or another agent, and when an older persona prompt asks the new skill for one of those. Update the skill, then install the persona again with `--force`:

```bash
npx skills update
curl -fsSL https://raw.githubusercontent.com/Sillybit-io/silly-skills/main/scripts/agent-install.sh | sh -s -- --tool opencode --agent product-analyst --force
```

Swap `opencode` for your tool. `--force` replaces the installed persona file with the new one. To keep a model or effort you chose, pass it again with `--model <id> --effort <level>`; the installer keeps no other local change. When you edited the persona file by hand, copy your change before you run the installer, and add it again after.
