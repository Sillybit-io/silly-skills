# Fix a small bug

`fix-bug` fixes one small bug, and your main session coordinates the whole run. Install both skills, and both personas for your tool:

```bash
npx skills add Sillybit-io/silly-skills --skill fix-bug --skill bug-fix-review
curl -fsSL https://raw.githubusercontent.com/Sillybit-io/silly-skills/main/scripts/agent-install.sh | sh -s -- --tool opencode --agent bug-fixer,bug-fix-reviewer
```

Swap `opencode` for `claude-code` or `grok-build`. The deprecated `cursor` still works and installs into `.cursor/agents`, the folder Grok Build's Agents Window reads.

Then start a run and give it the report: a description, an issue, a log, a CI failure, a failing test, or a screenshot. There are three ways to start:

1. Type `@fix-bug` and the report in your main session, such as Build in OpenCode. OpenCode loads a skill you mention as `@fix-bug` itself, so this start does not depend on the model's choice.
2. In OpenCode, switch to the `bugfix-loop` agent with Shift+Tab or `/agents`, and give it the report. It loads `fix-bug` and runs the same steps as the main session. Install it with a second command:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/Sillybit-io/silly-skills/main/scripts/agent-install.sh | sh -s -- --tool opencode --agent bugfix-loop
   ```

3. Say "fix bug" in your main session. The model then decides from the skill's description whether to load it, and it may not.

The main session launches `bug-fixer` to find the cause, and after the fix it launches a fresh `bug-fix-reviewer`. You can also call either child directly, like any subagent, but that does not start a fix: a child started on its own has no parent to check its limits, ask for your approval, or launch the review. A `bug-fixer` you ask for by name changes nothing and replies with one `blocked` handback that names the two starts: `@fix-bug` in the main session, or the `bugfix-loop` agent in OpenCode.

When a log, a deployment record, or an issue could show the failure, the run reads it itself before it asks you to paste anything. In OpenCode, `bugfix-loop` and `bug-fixer` can use every tool of every MCP server your project connects, such as Coolify's `get_logs`, and each call asks you first. Reads and changes both ask, so check what a call does before you allow it. Two prompts can appear for one call: one for the Code Mode script, and one for the tool inside it. A script can also fetch a URL, so read it before you say yes. These agent rules come after your own permission rules, so they turn a `deny` you wrote for an MCP tool under `permissions` into `ask`; a `deny` under `policies` still blocks. `bug-fix-reviewer` gets no MCP tool: it judges only the commit and the evidence in front of it, and asks the parent for anything missing. The Claude Code files name the tools to add by hand.

To have a plain bug report start the skill too, a project can copy this line into its own agent rules, such as `AGENTS.md`:

```text
When the owner reports a bug, load the fix-bug skill before you read any code.
```

Before each launch, the main session needs proof from the host that the child cannot launch an agent, and that the reviewer cannot write. Without that proof, it replies `FIX-BUG: INCOMPLETE (<what is missing>)` and launches nothing.

You approve once, in the main session. Until then, the only file the child may add is a regression test that fails for the reported reason. The message `FIX-BUG: APPROVAL NEEDED (<bugRef>)` shows that test, its command, the observed failure, the cause, the scope, and the proposed edit. Reply yes to apply the edit, or no to stop; the test stays either way. Only that yes counts. A permission prompt, an issue comment, a hedged reply, or a yes to an earlier diagnosis does not.

The fixer stops `unsafe` when the host cannot give it stable test inputs or exclusive Git write access. The [`fix-bug` skill](../skills/engineering/fix-bug/SKILL.md) describes every check the run makes.

The run ends with one of these lines:

| Line | What it means |
| --- | --- |
| `FIX-BUG: FIXED (<branch> at <head>)` | A fresh reviewer passed the commit, and the main session checked that the expected branch is checked out and that HEAD and its ref name the reviewed commit. Read the local commit with `git show <head>`. |
| `FIX-BUG: CHANGES NEEDED (<location>)` | The first finding gives a file and line, or just the path for a whole-file change such as an empty addition or a mode change. The commit stays local, and the bug is not reported fixed. |
| `FIX-BUG: INCOMPLETE (<what is missing>)` | A restriction or a piece of evidence could not be shown; the line names it. The run launches nothing more, and the bug is not reported fixed. What the run made before the stop stays as it is: nothing yet, the red test, or the unreviewed local commit. |
| `FIX-BUG: STOPPED (<kind>; <bugRef>)` | The run stopped. The lines below it give the reason and the next action. |

The reviewer runs at `high` effort. When it needs more reasoning, it returns `INCOMPLETE` with `deeper pass`, and the main session runs one more fresh review at `max`, once:

- Claude Code launches it with `effort: max` right away.
- OpenCode launches it at the installed model with `#max`, such as `openai/gpt-6.3-astra#max`, when the model list shows that variant and the last line of your latest message that is not blank, without the whitespace around it, is `review at max` and nothing else, in any letter case, with or without one final period. Any other form, such as `Please review at max.`, asks again, and a request in an earlier message does not count. Otherwise the run ends with `FIX-BUG: INCOMPLETE (deeper pass)` and the line "Reply `review at max` to run one more review at `<model>#max`." That reply is your permission.
- Grok Build ends with `FIX-BUG: INCOMPLETE (deeper pass)` and the installer command that pins the reviewer at `max`.

A second deeper pass goes to you as `FIX-BUG: INCOMPLETE (deeper pass)`. The run never lowers an effort or edits an installed persona.

A verdict covers one commit only: a later commit needs a new review. Nothing is pushed. Saying "fix bug" and your yes never cover a push, a pull request, a tracker update, or a release; those stay your own steps.

A `scope` stop names `plan-writer` as the next role. It means the fix needs a strict area (security, sign-in, permissions, production, shared services, or stored data and migrations), a second implementation file or package, a dependency, a refactor, or a public-interface change. The stop names the paths it left untouched. Give that evidence to `plan-writer`, or to `plan-loop` to write and review the plan. An `unclear` stop asks instead for the one answer that tells the possible causes apart.
