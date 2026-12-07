<!--
quality-gates rules block. The skill copies the text from the start marker to
the end marker into the project's rules file and replaces <check command>,
<fix command>, and <lefthook>, the project's own way to call lefthook.
<name> and <path> stay as written. A re-run replaces only the text between
the markers. Filled in, markers included, the block stays at most 1024 bytes.
-->

<!-- quality-gates:start -->

## Quality gates

- Run every check with `<check command>`, and apply every safe fix with `<fix command>`.
- Never skip a hook: no `--no-verify`, no `LEFTHOOK=0`.
- When a hook fails, fix the cause, then run only the failing job again: `<lefthook> run pre-commit --job <name> --file <path>`.
- The commit hook already runs the checks, so do not run them by hand before a commit. A command that a plan or a task lists as its own acceptance still runs as written.
- Install the git hooks once per clone with `<lefthook> install`, after reading the warning at the top of `lefthook.yml`. An agent never runs it.

<!-- quality-gates:end -->
