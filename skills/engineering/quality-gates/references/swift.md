# Swift

Read this file when the detect report lists `swift`. A tool the project
already configures, as `checkConfigs` shows, keeps its place and its config;
the defaults below fill only what is missing.

## Defaults

| Gap | Tool | Job | `fix` job |
| --- | --- | --- | --- |
| Format | swift-format, shipped with the Swift toolchain as `swift format` | `pre-commit` and `check`: `swift format lint --strict <files>` | `swift format --in-place <files>` |
| Lint | SwiftLint | `check` only: `swiftlint lint --strict` | `swiftlint --fix` |

Glob for swift-format: `**/*.swift`. SwiftLint reads the project from its
`.swiftlint.yml`, so its job takes no file list.

## Existing problems

- SwiftLint: the owner runs `swiftlint lint --write-baseline Baseline.json`
  once, commits the file, and the skill adds `baseline: Baseline.json` to
  `.swiftlint.yml` with a comment that says why. SwiftLint does not fail on a
  baseline entry that no longer matches, so say in the table that the owner
  writes the baseline again after a cleanup.
- swift-format has no way to record existing problems. When the first
  `<check command>` fails on formatting, the owner runs
  `<fix command> --all-files` and commits the result, or turns the row off.

## Install and CI

- swift-format comes with the Swift toolchain. SwiftLint: Homebrew
  `swiftlint`, or the SwiftLintPlugins package
  (<https://github.com/SimplyDanny/SwiftLintPlugins>) pinned with `exact:`.
- CI: a macOS runner, whose Xcode brings Swift and `swift format`, and the
  owner's pinned way to get SwiftLint there.
