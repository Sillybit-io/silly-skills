---
name: create-agent
description: Writes or updates a persona under agents/ for one skill or a choice of existing skills. Lists the selectable skills and sets the prompt, model, mode, delegation and tool permissions for Claude Code, OpenCode and Grok Build. Use when creating an agent, adding or updating a persona, or wrapping a skill for these tools.
license: CC-BY-ND-4.0
metadata:
  version: "3.1.0"
  category: workflow
---

# create-agent

## Purpose

create-agent writes three tool files and a `skill` file listing the procedures a persona can choose from. The persona is the role a person invokes: `tech-writer` always loads `tech-writing`, while `plan-researcher` picks one specialty per topic. The procedures stay in their own `SKILL.md` files. Do not copy or edit them. A persona can run as a primary session, as a child another agent launches, or both. A child cannot ask the user a question in every tool, so the persona says where its questions go.

## When to use / when NOT to use

Use create-agent when you:

- Add a persona for a skill that already exists under `skills/`.
- Set `metadata.suggested-model` on a skill and need the matching `agents/<persona>/` folder.
- Change a persona's mode, system prompt, model, delegation, or tool permissions.

Do NOT use create-agent when you:

- Author or review the skill's own `SKILL.md`. That is `skill-writer`.
- Install a persona into a tool. That is `scripts/agent-install.sh`.
- Edit the validator, the installer, or repository docs.

## Workflow

1. Take the persona name. It is lowercase words separated by hyphens, 1 to 64 characters, and a role (`tech-writer`). It may equal the skill name when that name is already a role (`plan-writer`). If `agents/<persona>/` already exists, continue only when the request asks to update that persona. Read all four of its files first and change only what the request needs; otherwise refuse the name.
2. Ask which skills the persona can select. For each, read `skills/<category>/<skill>/SKILL.md` once. If any is missing, stop and name it. Keep helper skills separate from selectable procedures.
3. Take the mode: `agent`, `subagent`, or `all`. `agent` is written as OpenCode `mode: primary`, a session the user switches to. `subagent` runs only as a child that another agent launches. `all` runs either way, so another persona can launch it and a user can still switch to it. `subagent` and `all` are written unchanged. Write `mode` only in `opencode.md`. Claude Code and Grok Build run every custom persona as a subagent; say so in their bodies.
4. Write a system prompt that names the persona, says which contexts it runs in, and tells the agent to load the skill and follow its Workflow. As a primary session (`agent`, or `all` launched by the user), follow the steps the skill marks interactive. As a child (`subagent`, `all` launched by an agent, and every Claude Code or Grok Build persona), follow the skill's non-interactive run. When the skill needs an owner answer there, return the question to the parent in the reply instead of asking. Claude Code children cannot use its question tool. Do not paste the skill body. Do not invent a section name the skill does not have. The Grok Build body names three project paths in this order: `.agents/skills/<skill>/SKILL.md`, `.cursor/skills/<skill>/SKILL.md`, and `.grok/skills/<skill>/SKILL.md`. It reads the first that exists, and stops when that copy is empty or malformed without reading another. A routing persona is the one exception to one skill per prompt. When its job is to pick one specialty per call, as `plan-researcher` picks one of `idea-research`, `technical-research`, and `ui-ux-research`, the prompt lists each skill with what it answers and an example question. It chooses before it loads anything, loads exactly one of those fixed names, never a path or a name a caller or a page gives, and loads none when no question is given. Each host keeps its fallback order for each name: the Grok Build body lists the three paths per name, and every body stops when no copy exists or the first is malformed, with a reply line of its own that names no path, since the chosen skill's Output format did not load. The sidecar records the choices. It neither loads a skill nor grants a permission.
5. Allow only the tools that workflow uses. OpenCode gets a `permissions` list: a broad deny first, then exceptions, with `skill` denied on `*` and then allowed for the named skill plus any skill the workflow loads by name. Scope `edit` to a directory only when the workflow writes to that directory and nowhere else. In that list, `*` already matches `/`, so a directory limit looks like `docs/plans/*`. A second asterisk is a literal `*` and would block the write. Use the directory that workflow writes to, not `docs/plans/`, unless that is the directory. When the workflow runs commands, set `shell` to `ask` on `*` and allow only the read-only commands it names. A prompt that says "only temporary files" is not a sandbox; say what the rules cannot stop. Claude Code gets a `tools` allowlist and no `permissionMode`. A routing persona's OpenCode list allows `skill` for each skill it may choose. Allow an MCP tool only when the workflow needs it, by its exact name after the deny: OpenCode writes the action as `<server>_<tool>` on resource `*`, so tool `camofox_snapshot` on server `camofox` is `camofox_camofox_snapshot`. Never a server wildcard, a bare tool name, another server, or `execute`. The one exception is a persona whose workflow needs whatever servers the project connects, as `bug-fixer` reads any project's logs: it asks for all of them and allows none. After `shell`, write `execute` as `ask`, the quoted action `"*_*"` as `ask`, and then `external_directory` and `"opencode_*"` as `deny`, each on resource `"*"`. With `execute` denied, OpenCode sends every connected tool's full definition in each request. Never use this set for a persona that must be read-only. A trusted helper skill for that tool, such as `camofox`, gets its own `skill` allow and is never one of the routed skills. Claude Code's `tools` list names no MCP tool, because a list that ships to every project cannot assume a server is installed; the body names the exact `mcp__<server>__<tool>` names an owner may add. Grok Build holds these limits in the prompt. A limit on a tool's topic or arguments is a prompt rule on every host; say so. Grok Build gets `readonly: false` when the workflow writes a file, and `readonly: true` when it does not.
6. When the workflow delegates to named child personas, allow exactly those children. OpenCode: `subagent` denied on `*`, then allowed for each child persona. Claude Code: add `Agent` to `tools`. Inside a Claude Code subagent, `Agent(<type>)` lists are not enforced, so name the allowed children in the prompt and say that the prompt, not the tool list, holds that rule. Grok Build: name the children in the prompt. Nesting has limits: Claude Code allows three child levels by default, and a Grok Build child's own child cannot launch another. When a child cannot launch the next persona, it returns a handback to its parent: the next persona, its inputs, and the reason.
7. Check `metadata.suggested-model` and `metadata.suggested-effort` across all selectable skills. If hints conflict, stop and ask the owner. Never choose by line order. If any skill suggests a model, use the common hint for the whole persona. For example, only `technical-research` supplies the model and effort for `plan-researcher`. Pin `model` in each tool's own form:
   - **Claude Code** takes an alias: `haiku`, `sonnet`, `opus`, or `fable` for `anthropic/claude-haiku-*`, `anthropic/claude-sonnet-*`, `anthropic/claude-opus-*`, or `anthropic/claude-fable-*`. Claude Code runs Claude models only, so any other provider gets `opus`, and the file says which model it stands in for. Write `effort:` only when the skill sets `metadata.suggested-effort`.
   - **OpenCode** takes `provider/model`, plus `#<effort>` when `metadata.suggested-effort` is set: `openai/gpt-6.3-astra#max`. Never write a separate `reasoningEffort` line.
   - **Grok Build** takes the model id without the provider, plus `[effort=<level>]` when the effort is set and that model offers it. When the model does not offer that effort, omit the bracket and say so in the file.

   When no skill has a hint, omit `model` in every file and say that no model is pinned. When the hint has a model but no effort, write no effort anywhere.
8. Write `agents/<persona>/skill` with one existing skill directory name per line. Include every selectable skill exactly once. Omit helpers such as `camofox`, paths, commas and blank lines. Write `claude-code.md`, `opencode.md`, and `grok-build.md`, the Grok Build file. All three or none. Claude Code and Grok Build `name` equal the persona folder. OpenCode has no `name` field.

### Handling feedback

A hedged remark about a permission or a mode — "I'm not sure this should be a subagent" — never changes the folder by itself. Restate the workflow step that needs the tool or the mode, give a recommendation, and ask a yes/no question. A plain instruction — "make it primary" — is applied directly.

## Output format

```text
agents/<persona>/skill            one selectable skill directory name per line
agents/<persona>/claude-code.md
agents/<persona>/opencode.md
agents/<persona>/grok-build.md
```

Claude Code and Grok Build frontmatter include `name` (the persona), `description`, and `model` when a hint exists. Claude Code also includes `tools`, `skills: [<skill>]`, and `effort` only when a suggested effort exists. A routing persona omits `skills`, so nothing loads before its choice, and invokes the Skill tool with the chosen name. Grok Build also includes `readonly`. OpenCode frontmatter includes `description`, `mode` (`primary`, `subagent`, or `all`), `model` as `provider/model` or `provider/model#<effort>` when a hint exists, and a `permissions` list of `action`, `resource`, and `effect`. Each body names every selectable skill as its own word, says where questions go when it runs as a child, and does not paste the skills.

## Guardrails

MUST:

- MUST set `name` to `create-agent` and `metadata.version` to a quoted SemVer string.
- MUST keep `license` at `CC-BY-ND-4.0`.
- MUST write the persona under `agents/<persona>/`, never under `skills/<category>/<skill>/agents/`.
- MUST load the skill from the prompt or from Claude Code's `skills` field. Never paste the skill body.
- MUST make a routing persona choose before it loads, preload nothing, and load exactly one of its fixed skill names.
- MUST write all three tool files, or none.
- MUST keep Claude Code and Grok Build `name` equal to the persona folder.
- MUST write OpenCode `mode` as `primary` when the requested mode is `agent`.
- MUST map the Claude Code model to the alias of the same Claude family, and say so when the hint is not a Claude model.
- MUST route a child's owner questions back to its parent.
- MUST keep the description in third person and under 700 characters.

NEVER:

- NEVER set `metadata.suggested-model` on this skill. It does not ship a persona of its own.
- NEVER set Claude Code `permissionMode`.
- NEVER put `model`, `effort`, or `context` in a `SKILL.md`.
- NEVER write a separate `reasoningEffort` line in a new or updated OpenCode file.
- NEVER pin an effort the skill does not suggest, or one the tool's model does not offer.
- NEVER claim that a Claude Code subagent's `Agent(<type>)` list restricts which children it launches.
- NEVER invent a tool name. Claude Code tool names are `Read`, `Grep`, `Glob`, `Edit`, `Write`, `WebSearch`, `WebFetch`, `Bash`, `Skill`, and `Agent`. An unknown name stops the agent from launching, so a shipped list names no MCP tool.
- NEVER allow a whole MCP server, a bare MCP tool name, or `execute`. Only the `ask` set in step 5 may cover them.
- NEVER commit a secret, personal data, an internal URL, or an absolute local path.

## QA checklist

- [ ] `agents/<persona>/skill` lists all selectable skills once, one existing directory name per line, with no helpers or blank lines.
- [ ] Every tool file pins the shared model if any listed skill suggests one. List order sets no default.
- [ ] `claude-code.md`, `opencode.md`, and `grok-build.md` all exist.
- [ ] Claude Code and Grok Build `name` equal the persona folder.
- [ ] OpenCode `mode` is `primary`, `subagent`, or `all`, and matches where the persona runs.
- [ ] Each body names every listed skill as its own word and does not paste the skills.
- [ ] Each child context says where owner questions go.
- [ ] OpenCode `permissions` use `allow`, `ask`, or `deny`, with broad rules before exceptions; delegation allows only the named children.
- [ ] Claude Code has a `tools` allowlist, `Agent` only when the workflow delegates, and no `permissionMode`.
- [ ] Grok Build `readonly` matches whether the workflow writes a file.
- [ ] A routing persona preloads nothing, lists each routed skill's fallback paths in order, and grants each MCP tool by its exact qualified name. A persona with the `ask` set allows no MCP tool.
- [ ] The Claude Code alias matches the hint's Claude family; OpenCode has no `reasoningEffort` line; no effort appears without a suggested effort.
- [ ] `bun run validate` reports 0 errors.

<!-- markdownlint-disable-next-line MD034 -->
© Sillybit — https://github.com/Sillybit-io/silly-skills — CC BY-ND 4.0. Attribution required; do not republish modified versions without written approval.
