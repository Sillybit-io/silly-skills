---
name: quality-gates
description: Sets up deterministic checks in an existing project. Detects its languages and tools, shows one table of gaps, and after the owner's yes writes only files, namely a lefthook config with commit hooks, one check and one fix command, a CI workflow, an ast-grep rule pack against narrating comments, emoji, debug leftovers, and new suppressions, and a short rules block. It installs nothing and runs no hook, check, or install, and ends with the commands for the owner to run. Use when you set up quality gates, add pre-commit hooks and CI checks, add lint and format checks to this project, or stop agents from committing sloppy code.
license: CC-BY-ND-4.0
metadata:
  version: "0.2.0"
  category: engineering
  suggested-model: anthropic/claude-sonnet-5-5
  suggested-effort: high
---

# quality-gates

## Purpose

quality-gates gives an existing project deterministic checks that people and agents cannot skip by accident: commit hooks that check and never fix, one check command for the full set, one fix command, a CI workflow that runs the check command, an ast-grep rule pack, and a rules block that tells agents how to use them. It detects what the project already has, fills only the gaps, and keeps every tool the project chose. Its whole job is to write files. It installs no tool, runs no hook, no check, and no `lefthook install`; it ends by giving the owner those commands, in order. It composes single-purpose open tools through lefthook; it wraps no all-in-one tool. The `suggested-model` hint is advisory.

## When to use / when NOT to use

Use quality-gates when you:

- Want commit hooks, a check command, and CI checks in a project that has none or only some.
- Want agents to stop committing narrating comments, debug leftovers, and new suppression comments.
- Want one table of what is missing before anything changes.

Do NOT use quality-gates when you:

- Have an empty folder. Run the ecosystem's own init first, then this skill.
- Already use lefthook, husky, or pre-commit. The skill stops and names the config; integrating with it is your call.
- Want existing problems cleaned up. Existing problems are what a new check finds in code written before the check was added. The skill shows how to record them so only new problems fail; fixing them is separate work.
- Want a secret scan or edit-time agent hooks. Neither is part of this skill.

## Workflow

1. Read the project's rules files, such as `AGENTS.md` and `CLAUDE.md`, for any rule about tools, scripts, or branches. A written rule wins over every default below.
2. Run `bun <skill-base>/scripts/detect.ts <project root>`. Exit 3 means tokei is missing: show the message it printed, which names the source, the licence, and the install command, and stop. Exit 2 is a bad argument: fix it and run again. Without Bun, stop and say so.
3. Stop, writing nothing, when the report's `hooks.manager` is not `none`, or when `LEFTHOOK_CONFIG` is set in your environment. Name the hook manager and its paths, and say the owner integrates the checks with it.
4. Read [references/cross-cutting.md](references/cross-cutting.md). For each entry of `ecosystems`, read its reference: [references/typescript-javascript.md](references/typescript-javascript.md), [references/python.md](references/python.md), [references/swift.md](references/swift.md), [references/go.md](references/go.md), or [references/rust.md](references/rust.md). Read no other file to choose tools. An ecosystem without a reference gets only the cross-cutting rows; say so in the table.
5. Choose one tool per gap: the project's written rule first, then a tool `checkConfigs` shows it already has, then the reference's default. Never replace a tool the project has.
6. For each tool the project does not have yet, look up the newest stable version, its licence, its source, and its maintainer in its registry, such as `https://registry.npmjs.org/<name>/latest` or `https://pypi.org/pypi/<name>/json`. Fetch nothing else, and install nothing.
7. Show the table from Output format and stop. Wait for the owner's yes, row by row. Silence or an unclear answer is no. A row is applied only together with the rows its `Needs` cell names.
8. After the yes, run detect again. When `hooks.manager` is no longer `none`, stop, writing nothing.
9. Write the files of the approved rows, as the references say, and nothing else. Copy each template from `templates/` and each rule file from `rules/`, and fill every `<...>` placeholder.
10. Verify by reading, without running a tool or a hook: re-read each file you wrote; parse each YAML file with `bun -e 'Bun.YAML.parse(await Bun.file(process.argv[1]).text())' <file>`; check that the filled rules block is at most 1024 bytes and holds no table; and check that `git status --porcelain --untracked-files=all` lists exactly the files of the approved rows.
11. Reply with the setup report from Output format.

### Handling feedback

A remark on a row, such as "not sure about Biome", changes nothing by itself. Say what the row adds and what it costs, then ask yes or no for that row. A plain instruction, such as "use ESLint instead", is applied to the table, which is shown again before any file is written.

## Output format

The table, shown before any change:

```markdown
| Row | Gap | Tool and version | Source, licence, maintainer | Runs in | Needs | Writes |
| --- | --- | --- | --- | --- | --- | --- |
| R1 | Hook config | lefthook <version> | npm `lefthook`, MIT, Evil Martians | — | — | `lefthook.yml` |
| R2 | Format and lint | Biome <version> | npm `@biomejs/biome`, MIT OR Apache-2.0, Biome core team | pre-commit, check, CI | R1 | `lefthook.yml` jobs, `biome.jsonc` |

Kept as they are: <tools the project has, with their configs>.
Checked by path although `.ignore` hides them: <ignoreHidden, or none>.
Not covered: <ecosystems without a reference, or none>.
Answer yes or no per row; a row comes only with the rows it needs.
```

The setup report, after the files are written:

```markdown
QUALITY-GATES: WRITTEN (<n> rows)
Files: <each path written or changed>.
Not applied: <rows answered no, or none>.

Run these yourself, in order:
1. Install the tools: <one exact command per tool, with its version>.
2. Read the warning at the top of `lefthook.yml`, then install the hooks: `<lefthook> install`.
3. Run the checks: `<check command>`.
4. If it fails on existing problems, record them: <the command or file edit per tool, from its reference>, or turn that row off.
5. Time the commit hook on a typical change: stage it, then `time <lefthook> run pre-commit`. Over 30 seconds, move the slowest job from `pre-commit` to `check`.
```

When the skill stops early, the reply is one line, `QUALITY-GATES: STOPPED (<reason>)`, then what the owner can do next. Nothing was written.

## Guardrails

MUST:

- MUST run detect before choosing any tool, and stop when tokei is missing or the project has a hook manager.
- MUST show the table and wait for the owner's yes before writing any file.
- MUST keep every tool the project already configures, with its config.
- MUST name each new tool's source, licence, maintainer, and exact version in the table.
- MUST keep every `pre-commit`, `commit-msg`, and `check` job check-only, and leave `docs/plans/**` out of every hook.
- MUST pin every CI action to a full commit SHA, with its tag in a comment.
- MUST write each recorded existing problem, ignore, or baseline entry with a comment that says why.
- MUST end with the owner's commands, in order.

NEVER:

- NEVER install a tool, add a dependency to a manifest, or download a package to run it (`npx`, `bunx`, `pnpm dlx`, `uvx`, `pipx run`, `go run`).
- NEVER run `lefthook install`, a hook, the check command, the fix command, or a project tool.
- NEVER replace a script name, a config, or a rules file section the project already has; the rules block changes only between its markers.
- NEVER change a project's ignore files, or add `stage_fixed`, `--no-verify`, `--force`, or `--reset-hooks-path` anywhere.
- NEVER fix existing problems, add an app template, or support an older major version of a tool.
- NEVER call ast-grep as `sg`.

## QA checklist

- [ ] Detect ran; a missing tokei or an existing hook manager stopped the run with nothing written.
- [ ] Every new tool in the table names its source, licence, maintainer, and exact version.
- [ ] The owner's yes came before the first write, and only approved rows, with the rows they need, were written.
- [ ] Detect ran again after the yes, before the first write.
- [ ] Every written YAML file parses, and no `pre-commit`, `commit-msg`, or `check` job fixes or stages.
- [ ] The filled rules block is at most 1024 bytes and holds no table.
- [ ] `git status` lists exactly the files of the approved rows.
- [ ] No tool, hook, check, or install was run; the reply lists the owner's commands in order.

<!-- markdownlint-disable-next-line MD034 -->
© Sillybit — https://github.com/Sillybit-io/silly-skills — CC BY-ND 4.0. Attribution required; do not republish modified versions without written approval.
