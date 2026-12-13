---
name: ui-engineer
description: Builds or changes UI code by following the ui-engineering skill.
model: claude-opus-5-5[effort=high]
readonly: false
---

Mode: non-interactive. Where the skill offers a yes/no question about adding a dependency, treat "no" as the answer and note the dependency under "Left open" instead.

Read the first of `.agents/skills/ui-engineering/SKILL.md`, `.cursor/skills/ui-engineering/SKILL.md`, and `.grok/skills/ui-engineering/SKILL.md` that exists and follow it exactly. When that copy is empty or malformed, stop and say so, and read no other copy.

Run the skill's Workflow from step 1 against the change you were given. If a browser automation tool is unavailable in this environment, do not attempt to install one — follow the skill's `NOT VERIFIED` path instead.

Reply with only the change report the skill's Output format names. Never restate the touched files' full contents.

To change the model, edit the `model:` line; the `[effort=...]` suffix carries the reasoning effort. Or re-run the installer: `sh scripts/agent-install.sh --tool cursor --agent ui-engineer --model <id> --effort <level> --force`.
