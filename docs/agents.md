# Agents in each tool

This page holds the details behind [Personas and suggested models](personas.md): how each tool reads a persona file, which agents may launch others, who launches research children, how the planning skills work inside a tool's own plan mode, how to run `plan-scout` on an OpenAI model, and the models the skills were designed around.

## Agent files in each tool

An agent file is markdown. The YAML header is configuration. The body is the system prompt, and it loads the skill instead of copying it. OpenCode reads `.opencode/agents/<persona>.md` (or `~/.config/opencode/agents/` with `--global`); `mode: primary` runs as the main agent of a session, which you switch to with Shift+Tab or `/agents`. `mode: subagent` runs only in a child session, which starts when you ask the main agent to use it. `mode: all` can run either way. Claude Code reads `.claude/agents/<persona>.md`. Grok Build (formerly Cursor) has two surfaces with their own folders: its Agents Window reads `.cursor/agents/<persona>.md` (or `~/.cursor/agents/`), and its terminal app reads `.grok/agents/<persona>.md` (or `~/.grok/agents/`). When both hold a persona, `.cursor/` takes precedence over `.grok/`. `--tool grok-build` installs into `.grok/agents`; `--tool cursor`, now deprecated, still installs into `.cursor/agents`. The terminal app reads a project's skills from `.grok/skills/`, and the Agents Window from `.agents/skills/` and `.cursor/skills/`; `~/.agents/skills/` is the only skill folder both read. Claude Code and Grok Build run the file as a subagent, so it returns its result to the parent. Claude Code can also run it as the main session with `claude --agent <persona>`. Grok Build cannot list tools; `readonly: false` is the write switch.

## Launch rules in each tool

In OpenCode, the launching agent's `subagent` rules decide, read in order with the last matching rule winning, and the child runs under its own rules; the launch depth is 1 by default, so a child launches nothing, and a higher `experimental.subagent_depth` setting allows more levels. So a `plan-writer` or `plan-reviewer` that `plan-loop` or `plan-builder` launched needs `experimental.subagent_depth` of at least 2 to launch `plan-researcher`; otherwise it reads the sources itself. In Claude Code, `Agent` in `tools` turns launching on, and the prompt says which agents may be launched, because a type list binds only an agent run as the main thread; launches reach three levels below the main conversation by default, and `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` changes that limit. In Grok Build, only the prompt holds the rule, since a subagent file has no launch field: its `readonly` field limits writes, and hooks or tool policies outside the file can block a launch; the main agent and its direct subagents may launch, and a subagent launched by a subagent may not. A plan-builder child launches no agent: it is the same agent, launched for one job, and OpenCode's rules cannot tell it from its coordinator, so the prompt holds this rule.

## Research children

Two callers may launch `plan-researcher`: `plan-writer` for a plan's web research, and `plan-reviewer` for the sources its Checks A and F need. `plan-result-reviewer` never does. Each piece installs on its own. `plan-review` holds its own research rules, so a review needs neither the `plan-writer` skill nor the `plan-researcher` persona. The researcher needs its persona and the research skill a question calls for: `idea-research`, `technical-research`, or `ui-ux-research`. With a partial install, such as the persona without a skill, a missing skill, or no persona at all, the child replies `NOT WRITTEN` or the launch fails, and the caller keeps any accepted notes and looks up only the missing evidence itself. The researcher reads web pages through the project's Camofox browser only where the host exposes it: OpenCode grants seven exact `camofox_camofox_` tools, Claude Code lists none until you add the exact `mcp__camofox__` tools its file names, and Grok Build holds the limits in the prompt. Without the browser it reads text sources with its web fetch and lists what it could not see as not observed. A caller that cannot launch a child at all, because of the depth limits above, does every lookup itself.

## Plan modes in each tool

`plan-writer` and `plan-review` compose with a tool's own read-only planning mode instead of needing it turned off: the exploration and the questions run the same way inside Claude Code's Plan Mode or Grok Build's Plan mode, and the plan file's write waits for that mode's own approval step, same as any other edit would. Neither skill's persona sets a plan-only permission mode of its own, since that would deny the write with no way to approve past it.

## plan-scout on an OpenAI model

In OpenCode and Grok Build, `plan-scout` can also run on an OpenAI model. The installer changes only the model line, so the scout keeps its read-only rules.

- OpenCode: `sh scripts/agent-install.sh --tool opencode --agent plan-scout --model openai/gpt-6-luna --force` writes `model: openai/gpt-6-luna`. The OpenAI provider must be connected in OpenCode. Any `openai/<model>` it lists works, and `--effort <level>` adds a variant.
- Grok Build: `sh scripts/agent-install.sh --tool cursor --agent plan-scout --model gpt-5.6-luna --force` writes `model: gpt-5.6-luna` for the Agents Window; `--tool grok-build` writes the same line for the terminal app. Grok Build takes an id from its own model list, with no provider part. That list has GPT-5.6 Luna, whose page names it for subagents and high-volume loops. When the account's plan or a team admin does not allow a model, Grok Build falls back to another one.
- Claude Code: no OpenAI model. Claude Code runs Claude models only, so the plan-scout file stays on `sonnet`. `--model haiku` is the cheaper Claude choice.

Add `--global` to either command for a user-wide install.

## Models these skills were designed around

| Model | Tier | Effort levels | Best for |
| --- | --- | --- | --- |
| `anthropic/claude-opus-5-5` | Flagship, long-running agentic work | low – max | Coding and agentic work |
| `anthropic/claude-fable-5-2` | Deepest reasoning | low – max | Demanding reasoning and long-horizon agentic work |
| `anthropic/claude-sonnet-5-5` | Speed and intelligence balance | low – max | Everyday coding and writing |
| `openai/gpt-6.3-astra` | Flagship | low – max | Complex reasoning and coding |
| `openai/gpt-6.2-sol` | Everyday coding and agentic work | low – max | Everyday work, from coding to agents at scale |
| `openai/gpt-6.1-terra` | Fast and efficient | none – max | Visual reasoning, computer use, and writing |
| `openai/gpt-6-luna` | Cheapest, most efficient | none – max | Fast, high-volume tasks |

The same names with `-fast`, such as `openai/gpt-6.2-sol-fast` and `openai/gpt-6-luna-fast`, are OpenCode's own catalog aliases for those models run in OpenAI's Fast mode — they trade a roughly 2x price increase for lower latency, not a different model. Full model and pricing details live on each vendor's own model pages: `platform.claude.com` and `developers.openai.com`.
