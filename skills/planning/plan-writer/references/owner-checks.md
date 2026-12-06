# Owner checks

Read this file at step 15, when a todo's QA needs a step that only the owner can run.

## What an owner check is

An owner check is a QA part labelled `owner —`. It names what the owner looks at and what counts as yes. Anything unclear is no.

```text
owner — <what to look at>, yes when <threshold>
```

Write the part so the owner can answer it with yes or no, without reading code: a page, a field, a value, and the value that passes. Keep `;` out of it, because `;` separates QA parts.

## When to use one

Use an owner check only for a step that only the owner can run:

- a console or a dashboard the agent cannot sign in to;
- a provider's web UI, such as a domain or billing setting;
- a runbook on a live machine the agent may not touch.

Everything an agent can run keeps a command with its expected output. An owner check never replaces a command, a test, or a selector that an agent can run, and it is never the `Acceptance`. A todo with an owner check still has an agent-run Acceptance and its other QA parts.

The build asks the owner once and records the answer as that part's check.

## Worked example

```markdown
### T4 — Send the weekly report from the verified domain

- [ ] Open
- Do: send the weekly report through the mail provider's API, from the sender address in the project's settings
- Must not: send from an address on an unverified domain
- Closes gap: G2
- Serves: B2
- Depends on: T3
- References: `src/report/send.ts:12-40`
- Acceptance: `bun test src/report/send.test.ts` prints `4 pass`
- QA scenario: happy — `bun run report:send --dry-run` exits 0 and prints `1 message queued`; owner — in the mail provider's console, the sending domain's status, yes when it reads Verified
- Strict: production
- Commit: yes — `feat(report): send the weekly report from the verified domain`
```

For this todo, `--todo T4` prints these check ids:

```text
Checks its pass receipt must record: `acceptance`, `qa:happy`, `qa:owner`
```

The agent runs `acceptance` and `qa:happy`. Only `qa:owner` waits for the owner.
