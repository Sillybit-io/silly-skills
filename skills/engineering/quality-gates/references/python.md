# Python

Read this file when the detect report lists `python`. A tool the project
already configures, as `checkConfigs` shows, keeps its place and its config;
the defaults below fill only what is missing.

## Defaults

| Gap | Tool | `pre-commit` and `check` job | `fix` job |
| --- | --- | --- | --- |
| Lint | Ruff (PyPI `ruff`) | `ruff check --extend-select RUF100 <files>` | `ruff check --fix <files>` |
| Format | Ruff | `ruff format --check <files>` | `ruff format <files>` |

Glob: `**/*.{py,pyi}`. `RUF100` flags a `noqa` comment that no longer
suppresses anything, so a recorded problem that has been fixed fails the check until its comment goes too.

## Tools the project already has

mypy and pyright keep their place as a `check` job that runs the project's own
command for them, with no file list. Add neither when the project has none.

## Calling the tools

Through the project's runner, so the job uses the pinned copy: `uv run ruff`
for a uv project, or `ruff` when the project installs tools another way. Never
`uvx` or `pipx run`: they can download a version the project does not pin.

## Existing problems

The owner runs `ruff check --add-noqa="<reason>" <path>` once, with the reason
the existing problems stay, such as `baseline <date>, cleaned up separately`. It
adds a `noqa` comment with the rule codes and that reason to each failing
line. `RUF100` keeps the record honest.

Ruff's formatter has no way to record existing problems. When the first
`<check command>` fails on formatting, the owner runs `<fix command> --all-files`
and commits the result, or turns the format row off.

## Install and CI

- Install, for the owner to run: `uv add --dev ruff==<version>`, or the
  project's own way to pin a development tool.
- CI setup step: `astral-sh/setup-uv`, then `uv sync --locked`.
