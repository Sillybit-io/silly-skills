# Cross-cutting rows

Read this file in every run. It covers the rows every project gets, whatever
its languages: the hook config, the guards, the commit message check, the rule
pack, the check and fix commands, CI, and the rules block. The ecosystem
references fill the tool slots of the same config.

## Rows

| Row | Writes | Needs |
| --- | --- | --- |
| Hook config | `lefthook.yml` from `templates/lefthook.yml`; under Bun, `bunfig.toml` when the owner turns install scripts off (see Install) | — |
| Branch guard | the `branch` job of `pre-commit` | Hook config |
| File guards | the `guard-paths` and `guard-size` jobs of `pre-commit` and `check` | Hook config |
| Commit message | the `commit-msg` hook | Hook config |
| Markdown lint, when the project has markdownlint | markdownlint jobs in `pre-commit`, `check`, and `fix` | Hook config |
| Rule pack | `sgconfig.yml`, `rules/quality-gates/<language>.yml`, one `ast-grep` job per hook | Hook config |
| Check and fix commands | `check` and `fix` entries in the manifest's scripts, when the manifest has scripts | Hook config |
| CI | `.github/workflows/quality.yml` from `templates/quality.yml` | Check and fix commands |
| Rules block | the marked block in the project's rules file | Check and fix commands |

The branch guard refuses commits on `main` and `master`. Offer it off when the
project commits on its default branch on purpose, such as a release cut by
hand, and say why in the table.

## Hook config

- Copy the frame to `lefthook.yml` at the repository root. Keep the install
  warning, the first comment block. Drop the second comment block, which is
  for the skill.
- Replace `<lefthook>` with the project's own way to call lefthook:
  `bun --bun lefthook`, `pnpm exec lefthook`, `npm exec -- lefthook`,
  `uv run lefthook`, or plain `lefthook` when it is on the PATH.
- Fill each `<job name>` slot with one job per tool, from the ecosystem
  references. Remove a slot no tool fills. A tool that reads the whole project,
  not a list of files, gets a job in `check` only, with no `glob` and no file
  list: `out=$(<command> 2>&1); code=$?; [ -z "$out" ] || printf '%s\n' "$out" | head -n 20; exit $code`.
- Keep the `exclude` of `docs/plans/**`, so a plan-only commit runs no job.
- A job in `pre-commit`, `commit-msg`, or `check` never fixes and never
  stages. Only `fix` writes files.

## Rule pack

- Copy `rules/<language>.yml` for each language the detect report lists, and
  `rules/markdown.yml` when it lists `markdown`, to `rules/quality-gates/` in
  the project. Never copy `rules/sgconfig.yml` or `rules/rule-tests/`.
- Write `sgconfig.yml` at the root with `ruleDirs: [rules/quality-gates]`.
  When the project already has an `sgconfig.yml`, add the directory to its
  `ruleDirs` instead, and say so in the table.
- Jobs: `ast-grep scan {staged_files}` in `pre-commit` and
  `ast-grep scan {all_files}` in `check`, in the capture form, with a glob of
  the rule pack's file types. Always spell `ast-grep`; never `sg`, which is
  another command on some machines.
- A scan by path sees a file that a `.ignore` file hides from a directory scan.
  Name the files the report lists under `ignoreHidden` in the table, so the
  owner knows they are checked.
- Existing problems: the owner adds each file to the rule's `ignores` list, with a
  comment on the line above that says why. Removing the entry later is how the
  file is cleaned up. ast-grep does not fail on an entry that no longer
  matches, so say this in the table.
- Install: npm `@ast-grep/cli`, PyPI `ast-grep-cli`, crates.io `ast-grep`, or
  Homebrew `ast-grep`. Guide: <https://ast-grep.github.io/guide/quick-start.html>.

## Markdown linter the project already has

When `checkConfigs` lists `markdownlint`, offer a row that adds it to the
hooks, keeping its config as it is. With `--no-globs`, it lints only the files
the job passes, not the globs in its config.

| Job | Command |
| --- | --- |
| `pre-commit` and `check` | `markdownlint-cli2 --no-globs <files>`, in the capture form |
| `fix` | `markdownlint-cli2 --no-globs --fix <files>` |

Glob: `**/*.{md,markdown}`. Call it the way the project already does, such as
`bun --bun markdownlint-cli2`. The project's own lint script stays as it is.
markdownlint has no way to record existing problems: when the first check
fails, the owner runs the fix command and fixes the rest, or turns the row
off.

## Check and fix commands

- With a `package.json`: add `"check": "<lefthook> run check"` and
  `"fix": "<lefthook> run fix"`. When either name is taken, never replace it:
  use `quality:check` and `quality:fix`, and name the choice in the table.
- Without one: the commands are `<lefthook> run check` and
  `<lefthook> run fix`.
- `fix` touches only the files changed in the working tree. `--all-files`
  widens it to every file.

## CI

- Copy `templates/quality.yml` to `.github/workflows/quality.yml`, beside the
  project's own workflows, which stay as they are. When the project has
  another CI provider, write no workflow and give the owner the install and
  check commands to add there.
- `ci-files` in the report's `crossCutting` gets no row in this version; list
  it under Not covered.
- Pin each action to a full commit SHA, with the tag in a comment. Take both
  from `git ls-remote --tags https://github.com/<owner>/<action>`: pick the
  newest stable release tag, and for an annotated tag use the commit on its
  `^{}` line. Never write a floating tag.
- One setup step per ecosystem, from its reference, then the install command,
  then the check command.

## Rules block

- The rules file is the first entry of the detect report's `rulesFiles`. With
  none, the block goes into a new `AGENTS.md`, and the table says so.
- Copy the block from `templates/rules-block.md`, markers included, and fill
  `<check command>`, `<fix command>`, and `<lefthook>`. A re-run replaces only
  the text between the markers.
- Filled in, the block stays at most 1024 bytes and holds no table.

## Install

- Write no dependency into a manifest. Give the owner the install command for
  each tool, with the exact version.
- lefthook: npm `lefthook`, PyPI `lefthook`, Go module
  `github.com/evilmartians/lefthook/v2`, Homebrew `lefthook`. Guide:
  <https://lefthook.dev/install/>.
- The npm package's install script runs `lefthook install` unless `CI` is set.
  Bun runs it by default, because `lefthook` is on Bun's built-in trust list.
  An empty `trustedDependencies` is not enough: Bun 1.4.3 still runs the
  script on an install from an existing lockfile. Put the choice in the Hook
  config row and let the owner pick: either every `bun install` installs the
  hooks, or `bunfig.toml` gets `[install]` with `ignoreScripts = true`, which
  stops the install scripts of every package and of the project. Write that
  file only on that choice, and only when the project has no `bunfig.toml`;
  otherwise give the owner the two lines to add.
- Under npm, the install command carries `--ignore-scripts`. The owner runs `<lefthook> install` by hand, after
  reading the warning at the top of `lefthook.yml`.
