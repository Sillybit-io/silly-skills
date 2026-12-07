# Rust

Read this file when the detect report lists `rust`. A tool the project
already configures, as `checkConfigs` shows, keeps its place and its config;
the defaults below fill only what is missing.

## Defaults

| Gap | Tool | Job | `fix` job |
| --- | --- | --- | --- |
| Format | rustfmt, through `cargo fmt` | `pre-commit` and `check`: `cargo fmt -- --check` | `cargo fmt` |
| Lint | Clippy | `check` only: `CARGO_BUILD_WARNINGS=deny cargo clippy --all-targets` | — |

Both read the whole crate, so neither job takes a file list. The `pre-commit`
job keeps the glob `**/*.rs`, so it runs only when a Rust file is staged.
Before Cargo 1.97, the Clippy job is `cargo clippy --all-targets -- -D warnings`.

## Existing problems

Neither tool has a way to record existing problems. When the first `<check command>`
fails, the owner runs `<fix command> --all-files` for formatting and fixes the
Clippy findings, or turns the row off. An `#[allow(...)]` the owner adds for
one finding carries a comment that says why.

## Install and CI

- Both ship as rustup components: `rustup component add rustfmt clippy`.
- CI setup step: `dtolnay/rust-toolchain`, pinned to a commit, with
  `toolchain: stable` and `components: rustfmt, clippy`, then
  `cargo fetch --locked`.
