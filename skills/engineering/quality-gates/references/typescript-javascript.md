# TypeScript and JavaScript

Read this file when the detect report lists `typescript-javascript`. A tool
the project already configures, as `checkConfigs` shows, keeps its place and
its config; the defaults below fill only what is missing.

## Defaults

| Gap | Tool | `pre-commit` and `check` job | `fix` job |
| --- | --- | --- | --- |
| Format and lint | Biome (npm `@biomejs/biome`) | `biome check --no-errors-on-unmatched --error-on-warnings <files>` | `biome check --write --no-errors-on-unmatched <files>` |
| Types | TypeScript (npm `typescript`), when `tsconfig.json` exists | `check` only: `tsc --noEmit` | — |

Glob for Biome: `**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts,json,jsonc}`.

## Biome config

Without a config, Biome formats with tabs and an 80-character line, and its
first fix rewrites every file of a project that uses another style. So the
Format and lint row also writes `biome.jsonc` when the project has no Biome
config, with a `formatter` that matches the project as it is:

- `indentStyle` and `indentWidth`: what most tracked source files use, such as
  `"space"` and `2`.
- `lineWidth`: `80` when almost no line is longer, else `320`, Biome's
  maximum, so the first fix does not rewrap long lines.
- `javascript.formatter.quoteStyle`: `"single"` when most strings use single
  quotes; leave it out for double. `javascript.formatter.semicolons`:
  `"asNeeded"` when most statements end without one; leave it out otherwise.

Write the style the files show, not a style you prefer. A rule the owner
turns off for files whose code is right on purpose goes under `overrides`,
with `includes` naming those files and a `//` comment that says why.

## Tools the project already has

| Tool | `pre-commit` and `check` job | `fix` job |
| --- | --- | --- |
| ESLint | `eslint <files>` | `eslint --fix <files>` |
| Prettier | `prettier --check <files>` | `prettier --write <files>` |
| knip, jscpd | `check` only: the project's own script for it | — |

Never add Biome beside ESLint and Prettier: it would replace them. Offer it
only when the owner asks.

## Calling the tools

Call each tool through the package manager the report names, so the job uses
the pinned copy: `bun --bun <tool>`, `pnpm exec <tool>`, or
`npm exec -- <tool>`. Never `bunx`, `npx`, or `pnpm dlx`: they can download a
package the project does not pin.

## Existing problems

- ESLint: the owner runs `eslint --fix --suppress-all` once. It writes
  `eslint-suppressions.json`, which is committed. A suppression that no longer
  matches makes `eslint` fail until the owner runs `eslint --prune-suppressions`.
  Only rules set to `"error"` are suppressed.
- Biome and `tsc` have no way to record existing problems. When the owner's first
  `<check command>` fails on existing problems for one of them, the owner chooses:
  fix them first with `<fix command> --all-files` and by hand, or turn the row
  off. Say this in the table.

## Install and CI

- Install, for the owner to run, with the exact version: `bun add -d -E
  <package>@<version>`, `pnpm add -D -E <package>@<version>`, or `npm install
  -D -E <package>@<version>`.
- CI setup step: `oven-sh/setup-bun` for Bun, `pnpm/action-setup` and
  `actions/setup-node` for pnpm, `actions/setup-node` for npm. Then the
  frozen install: `bun install --frozen-lockfile`,
  `pnpm install --frozen-lockfile`, or `npm ci`.
