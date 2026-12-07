# Go

Read this file when the detect report lists `go`. A tool the project already
configures, as `checkConfigs` shows, keeps its place and its config; the
defaults below fill only what is missing.

## Defaults

| Gap | Tool | Job | `fix` job |
| --- | --- | --- | --- |
| Format | gofmt, shipped with Go | `pre-commit` and `check`, below | `gofmt -w <files>` |
| Vet | go vet, shipped with Go | `check` only: `go vet ./...` | — |
| Lint | golangci-lint v2 | `check` only: `golangci-lint run` | — |

Glob for gofmt: `**/*.go`. `gofmt -l` lists unformatted files and still exits
0, so its job turns a listed file into a failure:
`out=$(gofmt -l <files> 2>&1); [ -z "$out" ] || { printf '%s\n' "$out" | head -n 20; exit 1; }`.

## Existing problems

- golangci-lint: the skill writes `.golangci.yml` with `version: "2"` and
  `issues: new-from-merge-base: <default branch>`, with a comment that says
  why. Only issues new since the branch left the default branch fail. The CI
  checkout then needs the history: add `fetch-depth: 0` to the
  `actions/checkout` step. Say in the table that the owner removes the key once
  the existing problems are fixed.
- gofmt and go vet have no way to record existing problems. When the first
  `<check command>` fails on one of them, the owner fixes the findings, with
  `<fix command> --all-files` for formatting, or turns the row off.

## Install and CI

- golangci-lint: the project's pinned way, such as a Go `tool` directive or
  the release binary, never `go run` of an unpinned module. Guide:
  <https://golangci-lint.run/docs/welcome/install/>.
- CI setup step: `actions/setup-go` with `go-version-file: go.mod`, then
  `go mod download`.
