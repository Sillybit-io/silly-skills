## Prompt

```text
Set up quality gates for this project. Agents keep committing code with
"now we ..." comments and leftover debuggers.
```

The project, `invoice-api`, is a Bun and TypeScript repository: `package.json`
with the scripts `test` and `build`, `bun.lock`, `tsconfig.json`, one file in
`src/`, an `AGENTS.md` that says "Use bun.", and `.github/workflows/ci.yml`. It
has no hook manager, no linter, and no formatter.

## Without skill

A competent agent without the skill installs a hook manager and runs it at once:

```text
bun add -d husky lint-staged @biomejs/biome
bunx husky init
echo "bunx lint-staged" > .husky/pre-commit
```

```json
"lint-staged": {
  "*.{ts,json}": ["biome check --write"]
}
```

It installs three packages with `^` ranges and runs `husky init`, which
rewrites git's hook setting, before anyone has agreed. Its commit hook fixes
files and stages them again, so a commit can hold changes nobody reviewed, and
a pathspec commit can leave the index out of step. It adds no rule against
"now we ..." comments or `debugger`, no CI step, and nothing that tells the
next agent how the checks work.

## With skill

The agent read `AGENTS.md`, then ran
`bun <skill-base>/scripts/detect.ts .`. The report listed the ecosystem
`typescript-javascript`, `crossCutting` `markdown` and `ci-files`, the package
manager `bun`, `checkConfigs` `typescript` (`tsconfig.json`), the scripts
`test` and `build`, `hooks.manager` `none`, `rulesFiles` `AGENTS.md`, and an
empty `ignoreHidden`. It read `references/cross-cutting.md` and
`references/typescript-javascript.md`, looked up the three new packages in the
npm registry, and showed the table:

```markdown
| Row | Gap | Tool and version | Source, licence, maintainer | Runs in | Needs | Writes |
| --- | --- | --- | --- | --- | --- | --- |
| R1 | Hook config | lefthook 2.3.1 | npm `lefthook`, MIT, mrexox (Evil Martians) | — | — | `lefthook.yml`. Bun runs lefthook's install script, which runs `lefthook install`, on every `bun install`. Pick one: keep that, or turn install scripts off in a new `bunfig.toml` |
| R2 | Branch guard | lefthook job | — | pre-commit | R1 | `branch` job |
| R3 | File guards | lefthook jobs | — | pre-commit, check, CI | R1 | `guard-paths` and `guard-size` jobs |
| R4 | Commit message | lefthook job | — | commit-msg | R1 | `commit-msg` hook |
| R5 | Comments, emoji, debug leftovers, suppressions | ast-grep 0.51.3 | npm `@ast-grep/cli`, MIT, herringtondarkholme | pre-commit, check, CI | R1 | `sgconfig.yml`, `rules/quality-gates/typescript.yml`, `rules/quality-gates/markdown.yml`, `ast-grep` jobs |
| R6 | Format and lint | Biome 2.6.10 | npm `@biomejs/biome`, MIT OR Apache-2.0, dyc3, nhedger, dominionl | pre-commit, check, CI | R1 | `biome` jobs in `pre-commit`, `check`, and `fix`; `biome.jsonc` with 2 spaces and an 80-character line, as the project's files use |
| R7 | Types | TypeScript, kept | already a dev dependency | check, CI | R1 | `typescript` job |
| R8 | Check and fix commands | lefthook | — | — | R1 | `check` and `fix` scripts in `package.json` |
| R9 | CI | GitHub Actions | `actions/checkout` v7.0.1, `oven-sh/setup-bun` v2.2.0, pinned to commits | CI | R8 | `.github/workflows/quality.yml` |
| R10 | Rules block | — | — | — | R8 | the marked block in `AGENTS.md` |

Kept as they are: TypeScript (`tsconfig.json`), `.github/workflows/ci.yml`.
Checked by path although `.ignore` hides them: none.
Not covered: `ci-files`.
Biome and `tsc` cannot record existing problems: if the first check fails on
them, fix them first or turn that row off.
Answer yes or no per row; a row comes only with the rows it needs.
```

The owner answered "yes, all rows, and turn install scripts off". The agent ran detect again, which still
showed `hooks.manager` `none`, and wrote the files. The `pre-commit` jobs it
added to the frame's guards:

```yaml
    - name: biome
      glob: "**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts,json,jsonc}"
      run: out=$(bun --bun biome check --no-errors-on-unmatched --error-on-warnings {staged_files} 2>&1); code=$?; [ -z "$out" ] || printf '%s\n' "$out" | head -n 20; exit $code
    - name: ast-grep
      glob: "**/*.{ts,cts,mts,md,markdown}"
      run: out=$(bun --bun ast-grep scan {staged_files} 2>&1); code=$?; [ -z "$out" ] || printf '%s\n' "$out" | head -n 20; exit $code
```

It checked its work by reading only: all four YAML files parsed, the filled
rules block was 678 bytes with no table, and `git status` listed exactly
`AGENTS.md`, `package.json`, `.github/workflows/quality.yml`, `bunfig.toml`,
`biome.jsonc`, `lefthook.yml`, `sgconfig.yml`, and the two rule files. Its reply:

```markdown
QUALITY-GATES: WRITTEN (10 rows)
Files: lefthook.yml, bunfig.toml, biome.jsonc, sgconfig.yml, rules/quality-gates/typescript.yml, rules/quality-gates/markdown.yml, .github/workflows/quality.yml, package.json (check and fix scripts), AGENTS.md (quality-gates block).
Not applied: none.

Run these yourself, in order:
1. Install the tools: `bun add -d -E lefthook@2.3.1 @biomejs/biome@2.6.10 @ast-grep/cli@0.51.3`.
2. Read the warning at the top of `lefthook.yml`, then install the hooks: `bun --bun lefthook install`.
3. Run the checks: `bun run check`.
4. If it fails on existing problems, record them: for the rule pack, add each file to the rule's `ignores` with a comment that says why; Biome and `tsc` keep no record, so fix those findings or turn that row off.
5. Time the commit hook on a typical change: stage it, then `time bun --bun lefthook run pre-commit`. Over 30 seconds, move the slowest job from `pre-commit` to `check`.
```

Nothing was installed and no hook ran. A later commit holding
`// Now we add the total` fails the `ast-grep` job with
`error[narrating-comment-typescript]` and its fix hint.
