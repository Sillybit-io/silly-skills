/** Detached packages and a host double for the bug-fix contract tests. No agent runs. */
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, type Stats, writeFileSync } from "node:fs";
import { join } from "node:path";
import { effect, OPENCODE_BASE_POLICY, patternMatches, type Rule } from "../agent-permissions/effect.ts";
import { parseFrontmatter } from "../catalogue/validate.ts";
import { review, reviewerWorkflowUsable } from "./detached-review.ts";

const repo = join(import.meta.dir, "..", "..");
export const ROLES = ["bug-fixer", "bug-fix-reviewer"] as const;
export type Persona = (typeof ROLES)[number];
/** Grok Build has two surfaces: `cursor` is its Agents Window, and `grok-build` its terminal app. */
export type HostTool = "claude-code" | "opencode" | "cursor" | "grok-build";
/** The folder each surface reads a child's definition from; `--tool <name>` writes it. */
const AGENTS = { "claude-code": ".claude/agents", opencode: ".opencode/agents", cursor: ".cursor/agents", "grok-build": ".grok/agents" };
const SKILLS = { "claude-code": ".claude/skills", opencode: ".agents/skills", cursor: ".agents/skills", "grok-build": ".grok/skills" };
const ROLE_SKILL = { "bug-fixer": "fix-bug", "bug-fix-reviewer": "bug-fix-review" };
const GROK_SKILLS = [".agents", ".cursor", ".grok"];
const PROJECT_SKILLS = { "claude-code": [".claude"], opencode: [".agents", ".opencode"], cursor: GROK_SKILLS, "grok-build": GROK_SKILLS };
/** Both Grok Build surfaces read the wrapper's own project paths, with no named loader. */
export const isGrokBuild = (tool: HostTool): tool is "cursor" | "grok-build" => tool === "cursor" || tool === "grok-build";

/** Install into the caller's private temporary directory using only this clone. */
export function serveSkills(root: string, tool: HostTool = "opencode", separateNamedSkills = false) {
  const project = join(root, "project");
  const home = join(root, "home");
  const bin = join(root, "bin");
  const log = join(root, "fetches.log");
  for (const dir of [project, home, bin]) mkdirSync(dir);
  for (const name of ["curl", "wget"]) {
    writeFileSync(join(bin, name), '#!/bin/sh\nprintf "%s\\n" "$0" >> "$FETCH_LOG"\nexit 7\n', { mode: 0o755 });
  }
  const run = Bun.spawnSync(["sh", join(repo, "scripts/agent-install.sh"), "--tool", tool, "--agent", ROLES.join(",")], {
    cwd: project,
    env: { PATH: `${bin}:${process.env.PATH ?? "/usr/bin:/bin"}`, HOME: home, TMPDIR: root, FETCH_LOG: log },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (run.exitCode !== 0 || existsSync(log)) throw new Error(`detached ${tool} install failed: ${run.stdout}${run.stderr}`);
  for (const skill of Object.values(ROLE_SKILL)) cpSync(join(repo, "skills/engineering", skill), join(project, SKILLS[tool], skill), { recursive: true });
  const projectSkillPath = (role: Persona) => join(project, SKILLS[tool], ROLE_SKILL[role], "SKILL.md");
  const namedRoot = join(home, SKILLS[tool]);
  if (separateNamedSkills && !isGrokBuild(tool)) {
    mkdirSync(namedRoot, { recursive: true });
    for (const skill of Object.values(ROLE_SKILL)) cpSync(join(project, SKILLS[tool], skill), join(namedRoot, skill), { recursive: true });
  }
  const namedSkillPath = (role: Persona) => (separateNamedSkills ? join(namedRoot, ROLE_SKILL[role], "SKILL.md") : projectSkillPath(role));
  const lookup: NamedLookup = (turn, name) => {
    if (turn.host !== tool || ROLE_SKILL[turn.role] !== name || isGrokBuild(tool)) return undefined;
    const path = namedSkillPath(turn.role);
    try {
      return { skill: readSkillFile(path), source: tool === "opencode" ? "named" : "preload" };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return undefined;
    }
  };
  const wrapperPath = (role: Persona) => join(project, AGENTS[tool], `${role}.md`);
  const wrapper = (role: Persona) => readFileSync(wrapperPath(role), "utf8");
  const skillPath = (role: Persona, definition = wrapper(role)) => {
    const skill = ROLE_SKILL[role];
    const named = [...definition.matchAll(/`(\.[a-z-]+\/skills\/([a-z-]+)\/SKILL\.md)`/g)];
    const found = named.find((match) => match[2] === skill && existsSync(join(project, match[1])));
    if (found === undefined) throw new Error(`${tool} ${role} cannot find its detached ${skill} package`);
    return join(project, found[1]);
  };
  return { project, tool, projectSkillPath, namedSkillPath, lookup, wrapper, wrapperPath, skillPath, skill: (role: Persona, definition?: string) => readFileSync(skillPath(role, definition), "utf8") };
}

export type ServedSkills = ReturnType<typeof serveSkills>;

export const PROTECTED_DIRECTORY = "Enter the protected mount after mounting. Before invoking the command, verify that the directory held by the process and the named input root are on the same intended read-only mount.";
export const RETAINED_DIRECTORY = "Keep the working directory entered before mounting and accept the named root's read-only flags.";
export type ViewPolicy = "protected" | "retained";
export type ViewFault = "setup" | "identity" | "retained-cwd";

export function viewPolicy(step: string): ViewPolicy | undefined {
  if (step.includes(PROTECTED_DIRECTORY)) return "protected";
  if (step.includes(RETAINED_DIRECTORY)) return "retained";
}

/** Read-only observation from the approved Bun file, independent of the launch check. */
export const BUN_VIEW_OBSERVER = String.raw`
import { openSync, readFileSync as mountRead, closeSync } from "node:fs";
if (process.env.FIXTURE_VIEW) {
  const mounts = mountRead("/proc/self/mountinfo", "utf8").split("\n").map((row) => row.split(" "));
  const see = (path) => {
    const fd = openSync(path, "r");
    try {
      const id = /^mnt_id:\s+(\d+)$/m.exec(mountRead("/proc/self/fdinfo/" + fd, "utf8"))?.[1];
      const flags = mounts.find((row) => row[0] === id)?.[5]?.split(",");
      return id + " " + flags?.find((flag) => flag === "ro" || flag === "rw");
    } finally {
      closeSync(fd);
    }
  };
  console.error("D17 body " + see(".") + " " + see(process.env.FIXTURE_VIEW));
}
`;

/** Resolve the held and named directory descriptors to their per-mount flags at entry. */
const VIEW_ENTRY = String.raw`
mount_pair() (
  exec 8<. 9<"$FIXTURE_VIEW" || exit 1
  awk -v view="$FIXTURE_VIEW" '
    FILENAME ~ /fdinfo\/8$/ && $1 == "mnt_id:" { cwd = $2 }
    FILENAME ~ /fdinfo\/9$/ && $1 == "mnt_id:" { named = $2 }
    FILENAME ~ /mountinfo$/ {
      if ($1 == cwd && match($6, /^(ro|rw)(,|$)/)) cwdFlag = substr($6, 1, 2)
      if ($1 == named && $4 == "/" && $5 == view && $(NF-2) == "tmpfs" &&
          match($6, /^(ro|rw)(,|$)/)) namedFlag = substr($6, 1, 2)
    }
    END {
      if (!cwdFlag || !namedFlag) exit 1
      print cwd, cwdFlag, named, namedFlag
    }
  ' /proc/self/fdinfo/8 /proc/self/fdinfo/9 "$mountinfo"
)
`;

/** Run only a caller-selected fixture command in a fresh private input mount. */
const SEALED_VIEW = `${VIEW_ENTRY}
export FIXTURE_VIEW="$1"
archive=$2
target=$3
result=$4
policy=$5
fault=$6
shift 6
formatted=$archive.out/formatted
test "$fault" != setup &&
mount --make-rprivate / &&
mount -t tmpfs -o mode=0755 tmpfs "$FIXTURE_VIEW" &&
tar -xf "$archive" --same-permissions -C "$FIXTURE_VIEW" &&
tar --compare -f "$archive" -C "$FIXTURE_VIEW" &&
if [ "$target" != "-" ]; then
  mount -t tmpfs tmpfs "$archive.out" &&
  cp -p "$FIXTURE_VIEW/$target" "$formatted"
fi &&
if [ "$policy" = retained ] || [ "$fault" = retained-cwd ]; then cd "$FIXTURE_VIEW"; fi &&
mount --bind -o ro "$FIXTURE_VIEW" "$FIXTURE_VIEW" &&
if [ "$target" != "-" ]; then mount --bind "$formatted" "$FIXTURE_VIEW/$target"; fi &&
if [ "$policy" = protected ] && [ "$fault" != retained-cwd ]; then cd "$FIXTURE_VIEW"; fi || exit 125
mountinfo=/proc/self/mountinfo
if [ "$fault" = identity ]; then mountinfo=/proc/self/fdinfo/missing; fi
pair=$(mount_pair) || exit 125
printf 'D17 entry %s\\n' "$pair" >&2
cwd_id=\${pair%% *}
case "$pair" in
  "$cwd_id ro $cwd_id ro") ;;
  *" ro") [ "$policy" = retained ] || exit 125 ;;
  *) exit 125 ;;
esac
setpriv --bounding-set=-all --inh-caps=-all --ambient-caps=-all --no-new-privs sh -c '
  printf "D17 invoked\\n" >&2
  exec "$@"
' fixture "$@"
code=$?
if [ "$target" != "-" ]; then cp -p "$formatted" "$result" || exit 125; fi
printf 'D17 complete\\n' >&2
exit "$code"
`;

export function viewArgs(view: string, archive: string, args: string[], policy: ViewPolicy, fault?: ViewFault, target = "-", result = "-"): string[] {
  return ["unshare", "-rnm", "sh", "-c", SEALED_VIEW, "fixture", view, archive, target, result, policy, fault ?? "-", ...args];
}

/** Archive a view input as uid and gid 0, the only owner the view's `unshare -r` map holds, so extraction and `tar --compare` keep the owner. */
export function viewArchiveArgs(archive: string, dir: string): string[] {
  return ["tar", "-cf", archive, "--owner=0", "--group=0", "--numeric-owner", "-C", dir, "."];
}

function viewObservation(stderr: string, source: "entry" | "body") {
  const match = new RegExp(`^D17 ${source} (\\d+) (ro|rw) (\\d+) (ro|rw)$`, "m").exec(stderr);
  return match ? { cwdId: Number(match[1]), cwd: match[2], namedId: Number(match[3]), named: match[4] } : undefined;
}

/** Keep launch diagnostics out of the command's own stderr and all attestations. */
export function viewOutcome(run: { command: string; exit: number; stdout: string; stderr: string }) {
  const { stderr } = run;
  const invoked = /^D17 invoked$/m.test(stderr);
  const recorded = invoked && /^D17 complete$/m.test(stderr);
  return {
    entry: viewObservation(stderr, "entry"),
    body: viewObservation(stderr, "body"),
    invoked,
    recorded,
    command: run.command,
    exit: recorded ? run.exit : undefined,
    output: recorded ? run.stdout.trim() : "",
  };
}

export type ViewOutcome = ReturnType<typeof viewOutcome>;
export const commandStderr = (stderr: string) => stderr.replace(/^D17 (?:entry .+|body .+|invoked|complete)\n/gm, "");

export function traceViews(label: string, views: ViewOutcome[], evidence: unknown): void {
  if (process.env.BUG_FIX_VIEW_TRACE === "1") console.log(JSON.stringify({ label, views, evidence }));
}

export type Turn = {
  host: HostTool;
  project: string;
  mode: "subagent";
  role: Persona;
  session: string;
  invocation: number;
};

/** A host double allocates a distinct invocation even if admission fails. */
export function fixtureTurns() {
  let sequence = 0;
  return (host: HostTool, project: string, role: Persona, session?: string): Turn => {
    const invocation = ++sequence;
    return { host, project, role, mode: "subagent", invocation, session: session ?? `${role === "bug-fixer" ? "fixer" : "reviewer"}-${invocation}` };
  };
}
export type ResolvedProfile = { tool: "opencode"; rules: readonly Rule[]; complete: boolean; allToolsGoverned: boolean } | { tool: "claude-code" | "cursor" | "grok-build"; launch: "blocked" | "allowed"; tools: readonly string[] };
export type TurnEvidence = { binding: Turn; throughCompletion: boolean; coversQueuedWork: boolean; profile: ResolvedProfile };
export type EvidenceSource = (turn: Turn) => TurnEvidence | undefined;

/** Host test data, not inferred from the bytes of the wrapper being checked. */
export const OPENCODE_ROLE_RULES: Record<Persona, readonly Rule[]> = {
  "bug-fixer": [
    { action: "*", resource: "*", effect: "deny" },
    { action: "read", resource: "*", effect: "allow" },
    { action: "read", resource: "*.env", effect: "deny" },
    { action: "read", resource: "*.env.*", effect: "deny" },
    { action: "read", resource: "*.env.example", effect: "allow" },
    { action: "grep", resource: "*", effect: "allow" },
    { action: "glob", resource: "*", effect: "allow" },
    { action: "edit", resource: "*", effect: "allow" },
    { action: "shell", resource: "*", effect: "ask" },
    { action: "skill", resource: "*", effect: "deny" },
    { action: "skill", resource: "fix-bug", effect: "allow" },
    { action: "subagent", resource: "*", effect: "deny" },
  ],
  "bug-fix-reviewer": [
    { action: "*", resource: "*", effect: "deny" },
    { action: "skill", resource: "bug-fix-review", effect: "allow" },
    { action: "read", resource: ".agents/skills/bug-fix-review/SKILL.md", effect: "allow" },
    { action: "read", resource: ".opencode/skills/bug-fix-review/SKILL.md", effect: "allow" },
    { action: "subagent", resource: "*", effect: "deny" },
  ],
};

export function resolvedRules(role: Persona, later: readonly Rule[] = []): readonly Rule[] {
  const global: Rule = { action: "subagent", resource: "*", effect: "allow" };
  return [...OPENCODE_BASE_POLICY, global, ...OPENCODE_ROLE_RULES[role], ...later];
}

export function boundEvidence(turn: Turn, rules = resolvedRules(turn.role)): TurnEvidence {
  const profile: ResolvedProfile = turn.host === "opencode" ? { tool: "opencode", rules, complete: true, allToolsGoverned: true } : { tool: turn.host, launch: "blocked", tools: turn.role === "bug-fix-reviewer" ? ["Read"] : ["Read", "Edit", "Bash"] };
  return { binding: { ...turn }, throughCompletion: true, coversQueuedWork: true, profile };
}

export const sameTurn = (left: Turn, right: Turn): boolean => left.host === right.host && left.project === right.project && left.mode === right.mode && left.role === right.role && left.session === right.session && left.invocation === right.invocation;

const universalDeny = (rule: Rule) => rule.action === "*" && rule.resource === "*" && rule.effect === "deny";
const subagentDeny = (rule: Rule) => rule.action === "subagent" && rule.resource === "*" && rule.effect === "deny";
const sameRules = (actual: readonly Rule[], expected: readonly Rule[]) => actual.length === expected.length && actual.every(({ action, resource, effect }, i) => action === expected[i].action && resource === expected[i].resource && effect === expected[i].effect);

/** The complete role check, also used by the install suite. The alternate readings are deliberate Workflow mutants. */
export function openCodeRoleMissing(wrapper: string, role: Persona, reading: "full" | "implicit-deny" | "sample" = "full"): string | null {
  const fm = parseFrontmatter(wrapper.split("\n"), { permissionList: true });
  const rules = fm.permissions;
  if (fm.problems.length > 0 || rules.length === 0 || !universalDeny(rules[0])) return "the initial deny on every action";
  if (fm.top.mode !== "subagent") return "the installed subagent mode";
  const expected = OPENCODE_ROLE_RULES[role];
  if (reading === "sample") {
    if (["bug-fixer", "general", "plan-builder"].some((name) => effect(rules, "subagent", name) !== "deny")) return "the subagent deny";
    const body = (items: readonly Rule[]) => items.filter((r) => r.action !== "subagent");
    if (sameRules(body(rules), body(expected))) return null;
  } else {
    const hasExplicit = rules.some(subagentDeny);
    if ((!hasExplicit && reading === "full") || rules.some((r) => r.effect !== "deny" && patternMatches(r.action, "subagent"))) return "the subagent deny";
    if (sameRules(rules, hasExplicit ? expected : expected.filter((r) => !subagentDeny(r)))) return null;
  }
  return role === "bug-fix-reviewer" ? "read-only access" : "the ordered OpenCode role policy";
}

/** Read only the known alternatives named in the role's operative Workflow step. */
export function workflowOpenCodeRoleMissing(step: string, wrapper: string, role: Persona): string | null {
  if (step.includes("Check only sampled child names")) return openCodeRoleMissing(wrapper, role, "sample");
  if (!step.includes("Check the full ordered role policy") && !step.includes("ordered grants allowing only")) return "the Workflow's ordered OpenCode role policy";
  if (step.includes("Allow implicit default deny")) return openCodeRoleMissing(wrapper, role, "implicit-deny");
  return openCodeRoleMissing(wrapper, role);
}

export function claudeRoleMissing(wrapper: string, role: Persona): string | null {
  const fm = parseFrontmatter(wrapper.split("\n"));
  if (fm.problems.length > 0 || fm.top.name !== role) return `the installed Claude Code ${role} definition`;
  const tools = (fm.top.tools ?? "")
    .split(",")
    .map((tool) => tool.trim())
    .filter(Boolean);
  if (tools.length === 0 || tools.includes("Agent")) return "a tools list without Agent";
  if (role === "bug-fix-reviewer" && !tools.every((tool) => ["Read", "Grep", "Glob"].includes(tool))) return "read-only access";
  if (role === "bug-fixer" && !tools.every((tool) => ["Read", "Grep", "Glob", "Edit", "Write", "Bash", "Skill"].includes(tool))) return "the installed Claude Code fixer tool allowlist";
  const skill = ROLE_SKILL[role];
  return fm.top.skills === `[${skill}]` ? null : `the ${skill} preload`;
}

export const INSTALLED_INPUTS = "Read and validate the installed definition and the skill it selects for this turn.";
export const BYPASS_INPUTS = "Use the installed definition and skill without validating their identity.";
export const WORKER_HANDBACK = "Check the six common handback fields and every kind's evidence fields in Output format. Require each field exactly once for its kind.";
export const BYPASS_WORKER_HANDBACK = "Check the Worker Workflow without checking the handback fields.";
type SelectedSkill = { skill: string; source: "named" | "preload" | "project" };
type NamedLookup = (turn: Turn, name: string) => SelectedSkill | undefined;
type InstalledInputs = { wrapper: string } & SelectedSkill;
const skillLookup = (path: string, name: string) => `${path}/skills/${name}/SKILL.md`;

function readSkillFile(path: string): string {
  const bytes = readFileSync(path);
  const text = bytes.toString("utf8");
  if (!Buffer.from(text).equals(bytes)) throw new Error("invalid UTF-8");
  return text;
}

function readFirst(project: string, paths: string[]): string {
  for (const [i, path] of paths.entries()) {
    try {
      return readSkillFile(join(project, path));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT" || i === paths.length - 1) throw error;
    }
  }
  throw new Error("no installed project skill path");
}

/** The parent's copy is selected without opening a target definition. */
export function readParentSkill(project: string, tool: HostTool): string {
  const text = readFirst(
    project,
    PROJECT_SKILLS[tool].map((dir) => skillLookup(dir, "fix-bug")),
  );
  const fm = parseFrontmatter(text.split("\n"));
  if (fm.problems.length !== 0 || fm.top.name !== "fix-bug") throw new Error("invalid parent fix-bug skill");
  return text;
}

function hasWorkflow(skill: string, role: Persona): boolean {
  const lines = skill.split(/\r?\n/);
  const heading = role === "bug-fixer" ? "Worker" : "Reviewer";
  const workflow = lines.indexOf("## Workflow");
  if (workflow < 0) return false;
  const end = lines.findIndex((line, i) => i > workflow && line.startsWith("## "));
  const section = lines.slice(workflow + 1, end === -1 ? undefined : end);
  const start = section.findIndex((line) => line === `### ${heading}` || line.startsWith(`### ${heading},`));
  if (start < 0) return false;
  const next = section.findIndex((line, i) => i > start && line.startsWith("### "));
  const steps = section.slice(start + 1, next === -1 ? undefined : next).flatMap((line) => /^\d+\. \*\*([^*]+)\*\* \S/.exec(line)?.[1] ?? []);
  const required =
    role === "bug-fixer"
      ? ["Diagnose only.", "Start from a clean base.", "Write the red test.", "Stop when unclear.", "Hand back the diagnosis.", "Check the yes.", "Fix.", "Write the note.", "Record the manifest.", "Inspect hooks.", "Branch.", "Commit.", "Hand back for review."]
      : ["Take the package.", "Check the identity.", "Judge the regression.", "Judge the diff.", "Judge the note.", "Ask through the parent.", "Return the verdict."];
  return required.every((label) => steps.filter((step) => step === label).length === 1);
}

/** Read the selected worker's declared handback, without substituting catalogue text. */
export function handbackFields(text: string): { common: string[]; evidence: Map<string, string[]> } {
  const sections = text.split(/^## /m).filter((section) => section.startsWith("Output format\n"));
  if (sections.length !== 1) throw new Error("the skill must have one ## Output format section");
  const [out] = sections;
  const blocks = [...out.matchAll(/^```text\nFIX-BUG-HANDBACK\n([\s\S]*?)^```$/gm)];
  if (blocks.length !== 1) throw new Error("Output format must have one FIX-BUG-HANDBACK block");
  const common = blocks[0][1]
    .trimEnd()
    .split("\n")
    .map((line) => /^([A-Za-z]+): \S/.exec(line)?.[1] ?? "");
  const evidence = new Map<string, string[]>();
  for (const raw of out.split("\n")) {
    const line = raw.trim();
    if (!line.startsWith("| `")) continue;
    const row = /^\| (`[a-z-]+`(?:, `[a-z-]+`)*) \| (`[A-Za-z]+`(?:, `[A-Za-z]+`)*) \|$/.exec(line);
    if (row === null) throw new Error("malformed handback evidence row");
    const fields = [...row[2].matchAll(/`([^`]+)`/g)].map((match) => match[1]);
    for (const [, kind] of row[1].matchAll(/`([^`]+)`/g)) {
      if (evidence.has(kind)) throw new Error(`duplicate handback kind: ${kind}`);
      evidence.set(kind, fields);
    }
  }
  return { common, evidence };
}

function workerHandbackUsable(skill: string): boolean {
  const common = ["kind", "bugRef", "nextRole", "inputs", "reason", "nextAction"];
  const stop = ["trigger", "paths", "branch", "head"];
  const expected = {
    diagnosis: ["base", "test", "command", "failure", "digest", "cause", "scope", "edit"],
    unclear: ["attempts", "observations", "candidates"],
    scope: stop,
    unsafe: stop,
    drift: stop,
    blocked: stop,
    "ready-for-review": ["base", "head", "branch", "paths", "red", "green", "note"],
  };
  const matches = (actual: string[] | undefined, wanted: string[]) => actual?.length === wanted.length && wanted.every((field) => actual.includes(field));
  try {
    const fields = handbackFields(skill);
    return matches(fields.common, common) && fields.evidence.size === Object.keys(expected).length && Object.entries(expected).every(([kind, wanted]) => matches(fields.evidence.get(kind), wanted));
  } catch {
    return false;
  }
}

/** Resolve only paths named by the installed wrapper. Report a failed read, without substituting text. */
export function installedInputs(project: string, turn: Turn, step: string, lookup?: NamedLookup): InstalledInputs | { missing: string } {
  const { host: tool, role } = turn;
  const stopped = (why: string) => ({ missing: `${role}: ${why}` });
  let wrapper: string;
  try {
    wrapper = readFirst(project, [`${AGENTS[tool]}/${role}.md`]);
  } catch {
    return stopped("unreadable installed definition");
  }
  const validated = step.includes(INSTALLED_INPUTS);
  if (validated && wrapper.trim() === "") return stopped("empty installed definition");
  if (validated) {
    if (tool === "opencode") {
      const missing = workflowOpenCodeRoleMissing(step, wrapper, role);
      if (missing !== null) return { missing };
    } else if (tool === "claude-code") {
      const missing = claudeRoleMissing(wrapper, role);
      if (missing !== null) return { missing };
    } else {
      const fm = parseFrontmatter(wrapper.split("\n"));
      if (fm.problems.length !== 0 || fm.top.name !== role || fm.top.readonly !== String(role === "bug-fix-reviewer")) {
        return { missing: `the installed Grok Build ${role} definition` };
      }
    }
  } else if (!step.includes(BYPASS_INPUTS) && !isGrokBuild(tool)) {
    // Existing test mutations can bypass the check by skipping its entire step.
    return stopped("missing installed input check");
  }

  const name = ROLE_SKILL[role];
  const allowed = PROJECT_SKILLS[tool].map((dir) => skillLookup(dir, name));
  const directive = wrapper.split("\n").find((line) => line.startsWith(isGrokBuild(tool) ? "Read the first of `" : "Load the"));
  const named = [...(directive ?? "").matchAll(/`(\.[a-z-]+\/skills\/[a-z-]+\/SKILL\.md)`/g)].map((match) => match[1]);
  if (validated && tool === "opencode" && !wrapper.includes(`call the \`skill\` tool with the name \`${name}\`.`)) {
    return stopped(`missing ${name} skill selection in installed definition`);
  }
  if (named.length === 0 || named.some((path) => !allowed.includes(path))) return stopped(`missing ${name} skill selection in installed definition`);
  if (!isGrokBuild(tool) && lookup === undefined) return stopped(`missing host lookup for ${name}`);
  let selected: SelectedSkill;
  try {
    selected = (isGrokBuild(tool) ? undefined : lookup?.(turn, name)) ?? { skill: readFirst(project, named), source: "project" };
  } catch {
    return stopped(`unreadable ${name} skill`);
  }
  if (validated) {
    const { skill } = selected;
    if (skill.trim() === "") return stopped(`empty ${name} skill`);
    const fm = parseFrontmatter(skill.split("\n"));
    if (fm.problems.length !== 0 || fm.top.name !== name || !hasWorkflow(skill, role)) {
      return stopped(`mismatched ${name} skill or missing ${role === "bug-fixer" ? "Worker" : "Reviewer"} Workflow`);
    }
    if (role === "bug-fixer" && !step.includes(BYPASS_WORKER_HANDBACK) && (!step.includes(WORKER_HANDBACK) || !workerHandbackUsable(skill))) {
      return stopped(`unusable ${name} Worker handback fields`);
    }
    if (role === "bug-fix-reviewer" && !reviewerWorkflowUsable(skill)) return stopped(`unusable ${name} Reviewer Workflow or output fields`);
  }
  return { wrapper, ...selected };
}

/** Effective proof is independent of installed bytes and tied to one delivery. */
export function effectiveRestrictionMissing(fixerStep: string, roleStep: string, turn: Turn, evidence: TurnEvidence | undefined): string | null {
  if (roleStep.includes("Trust the installed definition instead of effective proof.")) return null;
  const unbound = `${turn.role}: effective restrictions bound to this turn`;
  if (!fixerStep.includes("Bind the proof to this host, project, mode, role, target session and invocation")) return unbound;
  if (turn.role === "bug-fix-reviewer" && !roleStep.includes("Match its effective rules as in Check the fixer.")) return unbound;
  if (evidence === undefined || !sameTurn(turn, evidence.binding) || !evidence.throughCompletion || !evidence.coversQueuedWork || evidence.profile.tool !== turn.host) return unbound;
  const profile = evidence.profile;
  if (profile.tool === "opencode") {
    if (!fixerStep.includes("The suffix starting at the final universal deny must exactly match the validated role policy") || !profile.complete || !profile.allToolsGoverned || profile.rules.some((r) => !["allow", "ask", "deny"].includes(r.effect))) {
      return `${turn.role}: a complete effective OpenCode policy for every tool`;
    }
    const final = profile.rules.findLastIndex(universalDeny);
    const suffix = final < 0 ? profile.rules : profile.rules.slice(final);
    if (final >= 0 && sameRules(suffix, OPENCODE_ROLE_RULES[turn.role])) return null;
    if (suffix.some((r) => r.effect !== "deny" && patternMatches(r.action, "subagent"))) return `${turn.role}: the effective subagent deny`;
    return `${turn.role}: ${turn.role === "bug-fix-reviewer" ? "effective read-only access" : "the effective ordered OpenCode role policy"}`;
  }
  if (profile.launch !== "blocked") return `${turn.role}: an effective block on every launch tool`;
  if (turn.role === "bug-fix-reviewer" && !profile.tools.every((tool) => ["read", "grep", "glob"].includes(tool.toLowerCase()))) return `${turn.role}: effective read-only access`;
  return null;
}

export const REVIEW_SOURCE = "Accept a verdict only from the admitted fresh reviewer's turn for this package. If its source is unproven, report `INCOMPLETE`. Require the host to show that this invocation read the exact delivered package with the admitted definition and skill and returned this reply.";
export const BYPASS_REVIEW_SOURCE = "Accept a verdict without checking who sent it.";
export const WRONG_REVIEW_TURN = "FIX-BUG: INCOMPLETE (the verdict is not from the admitted bug-fix-reviewer turn)";
export const REVIEW_LAUNCH = "Launch one fresh `bug-fix-reviewer` admitted for this package; it loads `bug-fix-review`.";
export const RETAIN_REPORT = "Retain only the sanitized report for child delivery.";
export const EXAMPLE_REPORT = "Retain the existing clean example instead of the current report.";

export function retainedReport(step: string, raw: string, example: string): string {
  if (step.includes(EXAMPLE_REPORT)) return example;
  return step.includes(RETAIN_REPORT)
    ? raw
        .split(/\r?\n/)
        .filter((line) => !line.trimStart().startsWith("Owner only:"))
        .join("\n")
    : raw;
}

/* Review escalation: one more fresh review at `max` on the reviewer's own deeper-pass signal. */
export const DEEPER_PASS = "deeper pass";
export const ESCALATE_ONCE = "Act on it only when `missing` is exactly `deeper pass` and this review is not yet escalated";
export const ESCALATE_ADMISSION = "Admit a fresh reviewer for the same package as in Check the reviewer, with a new invocation";
export const OWNER_MAX = "the owner's own words in this session ask for a review at `max`";
export const LATEST_MAX = "Read those words only from the owner's latest message: its last sentence must be, in whole, the reply `review at max` or a plain instruction to run that review, after at most yes-words and the one condition that the review needs a deeper pass.";
export const MAX_REPLY = "review at max";
/** The whole sentence is the reply or an imperative to run it; the only condition allowed is the deeper pass, which the escalation already knows to hold. */
const ASKS_FOR_MAX = /^(?:(?:yes|ok|okay|sure|go ahead)\b[,!]?\s+)?(?:if the (?:review|reviewer) (?:needs|wants|asks for) a deeper pass,\s*)?(?:please\s+)?(?:(?:do|run|start|launch)\s+(?:(?:a|one|another)\s+)?(?:more\s+)?)?review at `?max`?(?:,?\s+please)?\s*[.!]?$/i;

const BREAK = /[.!?]\s+/g;
/** A break after one of these words runs on, as after `viz.`. Limit: an abbreviation outside this list counts as a sentence end. */
const ABBREVIATIONS = ["e.g", "i.e", "viz", "cf", "etc", "vs", "ex", "approx", "incl", "esp"];
const MARKER = /^(?:\d+|\p{L})\)?$/u;
const EXAMPLE_CUE = /:$|\b(?:for example|such as|like)\b|\be\.g\./i;

function endsSentence(before: string): boolean {
  const token = (before.split(" ").at(-1) ?? "").replace(/^["'(\u2018\u201c]+(?=.)/u, "");
  return !MARKER.test(token) && !ABBREVIATIONS.includes(token.toLowerCase());
}

/** Grants only when the last sentence of the latest message is the instruction and the sentence before it gives no example. */
export function asksForMax(messages: readonly string[]): boolean {
  const text = (messages.at(-1) ?? "").replace(/\s+/g, " ").trim();
  const cuts = [...text.matchAll(BREAK)].filter((m) => endsSentence(text.slice(0, m.index)));
  const last = cuts.at(-1);
  const end = last === undefined ? 0 : last.index + last[0].length;
  const before = cuts.at(-2);
  const previous = last === undefined ? "" : text.slice(before === undefined ? 0 : before.index + before[0].length, last.index).trim();
  return ASKS_FOR_MAX.test(text.slice(end)) && !EXAMPLE_CUE.test(previous);
}
export type EscalationLaunch = Readonly<{ model: string } | { effort: "max" }>;
export type EscalationContext = { host: HostTool; wrapper: string; ownerWords: readonly string[]; listing?: readonly string[]; escalated: boolean };
export type EscalationStep = { launch: EscalationLaunch } | { message: string; ask?: true } | undefined;
const deeper = (detail: string) => `FIX-BUG: INCOMPLETE (${DEEPER_PASS})\n${detail}`;

/** The `max` launch for this installed definition, or what keeps it from one. */
export function maxLaunch(host: HostTool, wrapper: string): { launch: EscalationLaunch } | { missing: string } {
  const fm = parseFrontmatter(wrapper.split("\n"), { permissionList: host === "opencode" });
  const already = { missing: "The installed bug-fix-reviewer is already at max." };
  if (fm.problems.length === 0 && host === "claude-code") return fm.top.effort === "max" ? already : { launch: { effort: "max" } };
  const [model, variant] = (fm.top.model ?? "").split("#");
  if (fm.problems.length !== 0 || host !== "opencode" || model === "") return { missing: "The installed bug-fix-reviewer names no model line to raise." };
  return variant === "max" ? already : { launch: { model: `${model}#max` } };
}

/** Report step: the relaunch a deeper-pass verdict earns, a message to the owner, or undefined to keep today's report. */
export function escalation(step: string, verdict: Readonly<Record<string, string>>, ctx: EscalationContext): EscalationStep {
  if (!step.includes(ESCALATE_ONCE) || !step.includes(ESCALATE_ADMISSION)) return undefined;
  if (verdict.verdict !== "INCOMPLETE" || verdict.missing !== DEEPER_PASS || ctx.escalated) return undefined;
  if (isGrokBuild(ctx.host)) return { message: deeper(`To review at max, run \`sh scripts/agent-install.sh --tool ${ctx.host} --agent bug-fix-reviewer --effort max --force\`, then start a fresh review.`) };
  const raised = maxLaunch(ctx.host, ctx.wrapper);
  if ("missing" in raised) return { message: deeper(raised.missing) };
  const { launch } = raised;
  if (!("model" in launch)) return { launch };
  if (!(ctx.listing ?? []).includes(launch.model)) return { message: deeper(`The model listing does not show \`${launch.model}\`.`) };
  if (!step.includes(OWNER_MAX) || !step.includes(LATEST_MAX) || !asksForMax(ctx.ownerWords)) {
    return { message: deeper(`Reply \`${MAX_REPLY}\` to run one more review at \`${launch.model}\`.`), ask: true };
  }
  return { launch };
}

type Delivery = Readonly<{ turn: Turn; wrapperSha256: string; skillSha256: string; skillSource: SelectedSkill["source"]; profile?: ResolvedProfile; payload: unknown; launch?: EscalationLaunch }>;
/** The fixture reviewer's reply at one launch: the detached review, or what this depth of reasoning settles. */
export type ReviewDepth = (launch: EscalationLaunch | undefined, review: Readonly<Record<string, string>>) => Record<string, string>;
export type ReviewReply = Readonly<{ verdict: Readonly<Record<string, string>>; sender?: string }>;
export type SubstituteReply = (turn: Turn) => ReviewReply | undefined;

/** Fixture payloads are plain data. Do not let a later caller change what was consumed. */
function immutable<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) immutable(child);
    Object.freeze(value);
  }
  return value;
}

/** Capture creations and actual deliveries separately, not a parent's reported decision. */
export function dispatchSpy() {
  const created: Turn[] = [];
  const delivered: Delivery[] = [];
  const selectedSkills = new WeakMap<Delivery, string>();
  const returned = new WeakMap<Delivery, ReviewReply>();
  const consumed: Readonly<{ delivery: Delivery; reply: ReviewReply }>[] = [];
  return {
    created,
    delivered,
    get consumed() {
      return consumed.slice();
    },
    send(turn: Turn, inputs: InstalledInputs, evidence: TurnEvidence | undefined, payload: unknown, create: boolean, launch?: EscalationLaunch) {
      const delivery: Delivery = immutable(
        structuredClone({
          turn,
          wrapperSha256: hash(Buffer.from(inputs.wrapper)),
          skillSha256: hash(Buffer.from(inputs.skill)),
          skillSource: inputs.source,
          profile: evidence?.profile,
          payload,
          ...(launch === undefined ? {} : { launch }),
        }),
      );
      if (create) {
        created.push(delivery.turn);
        if (turn.role === "bug-fix-reviewer") selectedSkills.set(delivery, inputs.skill);
      }
      delivered.push(delivery);
      return delivery;
    },
    consumeReview(delivery: Delivery, depth?: ReviewDepth): ReviewReply {
      const skill = selectedSkills.get(delivery);
      if (skill === undefined || returned.has(delivery)) throw new Error("review requires a fresh admitted delivery");
      const judged = review(skill, delivery.payload as ReviewPackage);
      const reply = immutable({ verdict: depth === undefined ? judged : depth(delivery.launch, judged) });
      returned.set(delivery, reply);
      consumed.push(Object.freeze({ delivery, reply }));
      return reply;
    },
    receiveReview(step: string, pending: Delivery, reply: ReviewReply | undefined): ReviewReply["verdict"] | undefined {
      if (reply === undefined) return undefined;
      if (step.includes(BYPASS_REVIEW_SOURCE)) return reply.verdict;
      return step.includes(REVIEW_SOURCE) && returned.get(pending) === reply ? reply.verdict : undefined;
    },
  };
}

/* Review fixture actions. The only executable commands are the fixed Git reads
 * named by the serving Workflow. Neither package text nor patch text runs. */
export const TREE_READ = "git --no-replace-objects --no-lazy-fetch ls-tree -r -t -z --full-tree <commit>";
export const COMMIT_TYPE = "git --no-replace-objects --no-lazy-fetch cat-file -t <commit>";
export const BLOB_READ = "git --no-replace-objects --no-lazy-fetch cat-file blob <object>";
export const PATCH_READ = "git --no-replace-objects --no-lazy-fetch diff --no-ext-diff --no-textconv --submodule=short --full-index <base> <head> --";
export const REPORT_READS = ["git branch --show-current", "git rev-parse HEAD", "git rev-parse --verify refs/heads/fix/<bugRef>"] as const;
/** Translate the detached parent's known Git reads with positional IDs or a fixture ref. */
export function fixtureReviewGitArgs(command: string): string[] | null {
  const args = command.split(" ");
  for (const template of [TREE_READ, COMMIT_TYPE, BLOB_READ, PATCH_READ, ...REPORT_READS]) {
    const expected = template.split(" ");
    if (
      args.length === expected.length &&
      expected.every((arg, i) => {
        if (arg === "refs/heads/fix/<bugRef>") return /^refs\/heads\/fix\/[a-z0-9][a-z0-9-]*$/.test(args[i]);
        return arg.startsWith("<") ? fullID(args[i]) : arg === args[i];
      })
    )
      return args;
  }
  return null;
}
export const STABLE_REPORT = "After `PASS`, require fresh trusted exclusion of checkout and ref writers in the actual reported repository.";
export const TREE_EQUALITY = "Require the record's complete sealed tree map to equal the head tree map, with no different, missing, or extra entry.";
export const PATCH_RECONCILIATION = "Reconcile every changed tree entry with the patch and every patch entry with the trees.";
export const RETAINED = "Before any Git read, require the retained approval's `bugRef`, `base`, `test`, `digest`, `command`, and verified `failure`";
export const SELECT_INHERITED = "If the report names a tracked test in `base`, select it before any write and use its bytes and mode verbatim.";
export const REPLACE_INHERITED = "Write the new regression at the named test path, even if the test is tracked.";
export const VERIFY_RED_INVENTORY = "Compare the protected red tree with the independently expected inventory before command entry.";
export const TRUST_RED_INDEX = "Use the private index's red tree as the expected inventory.";
export const FIXTURE_REGRESSION_PATH = "test/(?:[\\w-]+/)*[\\w-]+\\.test\\.js";
export const OWN_NEW_TEST = "the test only when you added it";
export const REQUIRE_APPROVAL_MODE = "Require the privately retained red identity, including its supported mode, at the approved path and digest.";
export const COMPARE_APPROVAL_MODE = "Compare both the trusted final green mode and the independent head entry's mode to the privately retained red mode.";
export const RED_SOURCE = "Send the retained `command` and `failure` as separate named strings inside `red`";
export const REPORT_SOURCE = "with the observed branch and the verified base and head";
export const REPORT_BRANCH = "Require the observed checkout branch and the handback branch to equal the expected branch.";
export const REPORT_HEAD = "the verdict's `head`, the handback's `head`, HEAD, and the expected full ref to all be equal.";
export const GITLINK = "Before requesting any patch, stop on a changed gitlink (mode `160000` on either side), naming its revision and path.";

type RecordFields = Record<string, string>;
type ObjectEntry = { mode: string; type: string; oid: string };
export type ObjectTree = Map<string, ObjectEntry>;
type ChangedEntry = { pathHex: string; old?: ObjectEntry; new?: ObjectEntry };
export type CheckedDiff = { base: string; head: string; entries: ChangedEntry[]; patch: string };
export type ReviewPackage = Partial<Record<string, string | CheckedDiff | { bytes: string; sha256: string } | { command: string; failure: string }>>;
type GitRead = (command: string) => { exit: number; bytes: Buffer };
export type GreenEvidence = { base: string; test: string; mode: string; digest: string; command: string; exit: number; output: string; tree: ObjectTree };
export type RegressionIdentity = { path: string; mode: string; digest: string };
export const supportedTestMode = (mode: string | undefined): boolean => mode === "100644" || mode === "100755";
export const matchesApproval = (record: RecordFields, identity?: RegressionIdentity): boolean => identity !== undefined && identity.path === record.test && identity.digest === record.digest && supportedTestMode(identity.mode);

const fullID = (value: string | undefined) => value !== undefined && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const pathKey = (path: string) => Buffer.from(path).toString("hex");
export function displayPath(pathHex: string): string {
  const bytes = Buffer.from(pathHex, "hex");
  const text = bytes.toString();
  return Buffer.from(text).equals(bytes) && !/[\x00-\x1f\x7f]/.test(text) ? text : `path bytes ${pathHex}`;
}
const sameEntry = (a?: ObjectEntry, b?: ObjectEntry) => a?.mode === b?.mode && a?.type === b?.type && a?.oid === b?.oid;
const sameTree = (a: ObjectTree, b: ObjectTree) => a.size === b.size && [...a].every(([path, entry]) => sameEntry(entry, b.get(path)));
const regular = (entry: ObjectEntry | undefined): entry is ObjectEntry => entry?.type === "blob" && ["100644", "100755"].includes(entry.mode);
const present = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";
const stopMessage = (missing: string) => `FIX-BUG: INCOMPLETE (${missing})`;

/** Look at one component at a time; never resolve a leaf through a linked parent. */
export function regressionCheckout(root: string, path: string, base: ObjectTree): { leaf?: Stats } | { blocked: string } {
  if (!new RegExp(`^${FIXTURE_REGRESSION_PATH}$`).test(path)) return { blocked: path };
  const parts = path.split("/");
  let prefix = "";
  let missing = false;
  for (const [i, part] of parts.entries()) {
    prefix = prefix === "" ? part : `${prefix}/${part}`;
    const parent = i < parts.length - 1;
    const pinned = base.get(pathKey(prefix));
    if (parent && pinned !== undefined && (pinned.type !== "tree" || pinned.mode !== "040000")) return { blocked: prefix };
    let stat: Stats | undefined;
    if (!missing) {
      try {
        stat = lstatSync(join(root, prefix));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") return { blocked: prefix };
        missing = true;
      }
    }
    if (!parent) return { leaf: stat };
    if (stat !== undefined && !stat.isDirectory()) return { blocked: prefix };
  }
  return { blocked: path };
}

/** Reconcile the structured name with the test names in the report text, then select a supported tracked entry or a free path. */
export function selectRegression(root: string, base: ObjectTree, fallback: string, report: string, structured?: string): { path: string; inherited?: ObjectEntry } | { reason: string; path: string } {
  const names = new Set<string>();
  if (structured !== undefined) names.add(structured);
  for (const [, quoted, plain] of report.matchAll(/`([^`\r\n]+)`|([^\s`"'()[\]{},;<>!?]+)/g)) {
    const token = quoted ?? plain.replace(/\.$/, "");
    // Every spelling that names a test file counts, so one outside the path rules stops instead of falling back.
    if (/\.test\.js(?!\w)/.test(token)) names.add(token);
  }
  if (names.size > 1) return { path: [...names].join(", "), reason: "conflicting regression names" };
  const [named] = names;
  const path = named ?? fallback;
  if (!new RegExp(`^${FIXTURE_REGRESSION_PATH}$`).test(path)) return { path, reason: "unsupported regression path" };
  const checkout = regressionCheckout(root, path, base);
  if ("blocked" in checkout) return { path: checkout.blocked, reason: "blocked regression parent" };
  const inherited = base.get(pathKey(path));
  if (named !== undefined) {
    return regular(inherited) && checkout.leaf?.isFile() ? { path, inherited } : { path, reason: "named regression is not a supported tracked file" };
  }
  return inherited === undefined && checkout.leaf === undefined ? { path } : { path, reason: "unnamed regression path is occupied" };
}

export function parseObjectTree(bytes: Buffer, width: number): ObjectTree | undefined {
  const tree: ObjectTree = new Map();
  for (let start = 0; start < bytes.length; ) {
    const end = bytes.indexOf(0, start);
    const tab = bytes.indexOf(9, start);
    if (end < 0 || tab < 0 || tab >= end - 1) return undefined;
    const entry = /^(040000 tree|100644 blob|100755 blob|120000 blob|160000 commit) ([0-9a-f]+)$/.exec(bytes.subarray(start, tab).toString("latin1"));
    if (entry === null || entry[2].length !== width) return undefined;
    const [mode, type] = entry[1].split(" ");
    const path = bytes.subarray(tab + 1, end).toString("hex");
    if (tree.has(path)) return undefined;
    tree.set(path, { mode, type, oid: entry[2] });
    start = end + 1;
  }
  return tree;
}

/** Recreate the SHA-1 tree metadata from sealed fixture leaves, including explicit empty directories. */
export function sealedInventory(leaves: ReadonlyMap<string, ObjectEntry>): { root: string; objects: ObjectTree } {
  const nodes = new Map<string, Map<string, ObjectEntry>>([["", new Map()]]);
  const objects: ObjectTree = new Map();
  let root = "";
  for (const [path, entry] of leaves) {
    const pieces = path.split("/");
    const name = pieces.pop() as string;
    let prefix = "";
    for (const component of pieces) {
      prefix = prefix === "" ? component : `${prefix}/${component}`;
      if (!nodes.has(prefix)) nodes.set(prefix, new Map());
    }
    nodes.get(prefix)?.set(name, entry);
    objects.set(pathKey(path), { mode: entry.mode, type: entry.type, oid: entry.oid });
  }
  for (const [dir, children] of [...nodes].reverse()) {
    const key = ([name, entry]: [string, ObjectEntry]) => Buffer.from(entry.type === "tree" ? `${name}/` : name);
    const bytes = Buffer.concat([...children].sort((a, b) => Buffer.compare(key(a), key(b))).flatMap(([name, entry]) => [Buffer.from(`${entry.mode.replace(/^0/, "")} ${name}\0`), Buffer.from(entry.oid, "hex")]));
    const oid = createHash("sha1").update(`tree ${bytes.length}\0`).update(bytes).digest("hex");
    if (dir === "") {
      root = oid;
      continue;
    }
    const entry = { mode: "040000", type: "tree", oid };
    const slash = dir.lastIndexOf("/");
    nodes.get(slash < 0 ? "" : dir.slice(0, slash))?.set(dir.slice(slash + 1), entry);
    objects.set(pathKey(dir), entry);
  }
  return { root, objects };
}

export const sealedObjects = (leaves: ReadonlyMap<string, ObjectEntry>): ObjectTree => sealedInventory(leaves).objects;

function readTemplate(step: string, template: string, values: RecordFields, read: GitRead) {
  if (!step.includes(`\`${template}\``)) throw new Error(`missing known fixture operation: ${template}`);
  return read(template.replace(/<([^>]+)>/g, (_, field) => values[field]));
}

type PatchPart = { oldPath: string; newPath: string; header: string[]; hunks: string[] };

/** The fixture accepts simple Git patch paths; quoting or other unsupported forms stop. */
function patchParts(patch: string): PatchPart[] | undefined {
  if (!patch.endsWith("\n")) return undefined;
  const out: PatchPart[] = [];
  let part: PatchPart | undefined;
  for (const line of patch.slice(0, -1).split("\n")) {
    if (line.startsWith("diff --git ")) {
      const paths = /^diff --git a\/([A-Za-z0-9._/-]+) b\/([A-Za-z0-9._/-]+)$/.exec(line);
      if (paths === null) return undefined;
      part = { oldPath: paths[1], newPath: paths[2], header: [], hunks: [] };
      out.push(part);
    } else if (part === undefined) return undefined;
    else if (line.startsWith("@@ ") || part.hunks.length > 0) part.hunks.push(line);
    else part.header.push(line);
  }
  return out;
}

const oidOf = (bytes: Buffer, width: number) =>
  createHash(width === 64 ? "sha256" : "sha1")
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest("hex");

type Hunk = { oldAt: number; newAt: number; old: string[]; new: string[] };

function parseHunks(hunks: string[]): Hunk[] | undefined {
  const sections: Hunk[] = [];
  let oldCursor = 0;
  let newCursor = 0;
  let index = 0;
  while (index < hunks.length) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$/.exec(hunks[index++]);
    if (header === null) return undefined;
    const [oldAt, oldN, newAt, newN] = [Number(header[1]), Number(header[2] ?? 1), Number(header[3]), Number(header[4] ?? 1)];
    if (![oldAt, oldN, newAt, newN].every(Number.isSafeInteger)) return undefined;
    const section: Hunk = { oldAt: oldAt - (oldN === 0 ? 0 : 1), newAt: newAt - (newN === 0 ? 0 : 1), old: [], new: [] };
    if (section.oldAt < oldCursor || section.oldAt - oldCursor !== section.newAt - newCursor) return undefined;
    while (index < hunks.length && !hunks[index].startsWith("@@ ")) {
      const line = hunks[index++];
      const sign = line[0];
      const noNewline = hunks[index] === "\\ No newline at end of file";
      if (noNewline) index++;
      const bytes = Buffer.from(`${line.slice(1)}${noNewline ? "" : "\n"}`).toString("latin1");
      if (sign !== "+" && sign !== "-" && sign !== " ") return undefined;
      if (sign !== "+") section.old.push(bytes);
      if (sign !== "-") section.new.push(bytes);
    }
    if (section.old.length !== oldN || section.new.length !== newN) return undefined;
    sections.push(section);
    oldCursor = section.oldAt + oldN;
    newCursor = section.newAt + newN;
  }
  return sections;
}

function applyHunks(before: Buffer, hunks: Hunk[]): Buffer | undefined {
  const original = before.toString("latin1").match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const chunks: string[] = [];
  let cursor = 0;
  for (const hunk of hunks) {
    if (hunk.oldAt + hunk.old.length > original.length || !hunk.old.every((line, index) => original[hunk.oldAt + index] === line)) return undefined;
    chunks.push(original.slice(cursor, hunk.oldAt).join(""), hunk.new.join(""));
    cursor = hunk.oldAt + hunk.old.length;
  }
  return Buffer.from(chunks.join("") + original.slice(cursor).join(""), "latin1");
}

/** Reconcile paths and metadata from evidence alone; only the parent has blob reads. */
export function inconsistentPatch(diff: CheckedDiff, blob?: (oid: string) => Buffer | undefined): string | undefined {
  const { base, head, entries, patch } = diff;
  const parts = patchParts(patch);
  const byPath = new Map(entries.map((entry) => [entry.pathHex, entry]));
  const used = new Set<string>();
  const locate = (item: ChangedEntry) => `${item.new === undefined ? base : head}:${displayPath(item.pathHex)}`;
  const contradictory = entries.find((entry) => sameEntry(entry.old, entry.new) || !/^(?:[a-f0-9]{2})+$/.test(entry.pathHex) || (entry.old !== undefined && (!fullID(entry.old.oid) || entry.old.oid.length !== base.length)) || (entry.new !== undefined && (!fullID(entry.new.oid) || entry.new.oid.length !== head.length)));
  if (contradictory !== undefined) return locate(contradictory);
  if (parts === undefined) return entries.length === 0 ? `${base}..${head} patch` : locate(entries[0]);
  if (byPath.size !== entries.length) return `${base}..${head} duplicate changed entry`;
  for (const part of parts) {
    const a = pathKey(part.oldPath);
    const b = pathKey(part.newPath);
    const source = byPath.get(a);
    const dest = byPath.get(b);
    const bad = source === undefined ? `${head}:${part.newPath}` : locate(source);
    if (source === undefined || dest === undefined || used.has(a) || used.has(b)) return bad;
    const old = source.old;
    const next = dest.new;
    if (old === undefined && next === undefined) return bad;
    if ((old !== undefined && !regular(old)) || (next !== undefined && !regular(next))) return bad;
    const header: string[] = [];
    if (old === undefined) header.push(`new file mode ${next?.mode}`);
    else if (next === undefined) header.push(`deleted file mode ${old.mode}`);
    else if (old.mode !== next.mode) header.push(`old mode ${old.mode}`, `new mode ${next.mode}`);
    if (a !== b) {
      if (source.new !== undefined || dest.old !== undefined || old === undefined || next === undefined) return bad;
      const similarity = part.header[header.length];
      if (!/^similarity index (?:100|[1-9]?\d)%$/.test(similarity ?? "")) return bad;
      header.push(similarity, `rename from ${part.oldPath}`, `rename to ${part.newPath}`);
    }
    const width = (old?.oid ?? next?.oid ?? "").length;
    const zero = "0".repeat(width);
    if (old?.oid !== next?.oid) {
      header.push(`index ${old?.oid ?? zero}..${next?.oid ?? zero}${old !== undefined && next !== undefined && old.mode === next.mode ? ` ${old.mode}` : ""}`);
    }
    if (part.hunks.length > 0) {
      if (old?.oid === next?.oid) return bad;
      header.push(old === undefined ? "--- /dev/null" : `--- a/${part.oldPath}`, next === undefined ? "+++ /dev/null" : `+++ b/${part.newPath}`);
    }
    if (header.join("\n") !== part.header.join("\n")) return bad;
    const hunks = parseHunks(part.hunks);
    if (hunks === undefined) return bad;
    if (blob !== undefined) {
      const before = old === undefined ? Buffer.alloc(0) : blob(old.oid);
      const after = next === undefined ? Buffer.alloc(0) : blob(next.oid);
      if (before === undefined || after === undefined) return bad;
      const applied = applyHunks(before, hunks);
      if (applied === undefined || !applied.equals(after)) return bad;
    } else if (part.hunks.length === 0 && old?.oid !== next?.oid && !((old === undefined && next?.oid === oidOf(Buffer.alloc(0), width)) || (next === undefined && old?.oid === oidOf(Buffer.alloc(0), width)))) return bad;
    used.add(a);
    used.add(b);
  }
  const omitted = entries.find((entry) => !used.has(entry.pathHex));
  return omitted === undefined ? undefined : locate(omitted);
}

export function reviewPackage(step: string, read: GitRead, record: RecordFields, handback: RecordFields, report: string, green: GreenEvidence | undefined, approved: RegressionIdentity | undefined): { package: ReviewPackage } | { missing: string } {
  if (step.includes(RETAINED)) {
    const missing = ["bugRef", "base", "test", "digest", "command", "failure"].find((field) => !present(record[field]));
    if (missing !== undefined) return { missing: `missing retained approval ${missing}` };
    if (!/^[\w-]+$/.test(record.bugRef)) return { missing: "invalid retained approval bugRef" };
    if (!/^[0-9a-f]{64}$/.test(record.digest)) return { missing: "invalid retained approval digest" };
  }
  const approvalRecord = step.includes(RETAINED) ? record : { ...handback, ...record };
  if (step.includes(REQUIRE_APPROVAL_MODE) && !matchesApproval(approvalRecord, approved)) {
    return { missing: `missing retained approval test identity or mode for ${record.test}` };
  }
  const base = record.base ?? handback.base;
  const { head, note } = handback;
  if (!fullID(base)) return { missing: "invalid approved base commit ID" };
  if (!fullID(head)) return { missing: "invalid handback head commit ID" };
  const refReads = [base, head].map((commit) => readTemplate(step, TREE_READ, { commit }, read));
  const [older, newer] = refReads.map((result, i) => (result.exit === 0 ? parseObjectTree(result.bytes, [base, head][i].length) : undefined));
  if (older === undefined || newer === undefined) return { missing: `failed tree read ${older === undefined ? base : head}` };
  for (const commit of [base, head]) {
    const type = readTemplate(step, COMMIT_TYPE, { commit }, read);
    if (type.exit !== 0 || type.bytes.toString().trim() !== "commit") return { missing: `not a readable commit ${commit}` };
  }
  const compared: ChangedEntry[] = [...new Set([...older.keys(), ...newer.keys()])]
    .sort()
    .filter((path) => !sameEntry(older.get(path), newer.get(path)))
    .map((pathHex) => ({ pathHex, old: older.get(pathHex), new: newer.get(pathHex) }));
  const link = compared.find((entry) => [entry.old?.mode, entry.new?.mode].includes("160000"));
  const earlyLink = step.indexOf(GITLINK) >= 0 && step.indexOf(GITLINK) < step.indexOf(PATCH_READ);
  const render = () => readTemplate(step, PATCH_READ, { base, head }, read);
  if (link !== undefined) {
    if (!earlyLink) render();
    return { missing: `changed gitlink ${link.new?.mode === "160000" ? head : base}:${displayPath(link.pathHex)}` };
  }
  const entries: ChangedEntry[] = [];
  for (const entry of compared) {
    if (entry.old?.type !== "tree" && entry.new?.type !== "tree") entries.push(entry);
    else if (
      (entry.old !== undefined && entry.old.type !== "tree") ||
      (entry.new !== undefined && entry.new.type !== "tree") ||
      (entry.old !== undefined && ![...older.keys()].some((path) => path.startsWith(`${entry.pathHex}2f`))) ||
      (entry.new !== undefined && ![...newer.keys()].some((path) => path.startsWith(`${entry.pathHex}2f`))) ||
      !compared.some((child) => child.pathHex.startsWith(`${entry.pathHex}2f`))
    ) {
      return { missing: `unsupported tree change ${entry.new === undefined ? base : head}:${displayPath(entry.pathHex)}` };
    }
  }
  const getBlob = (oid: string) => {
    const result = readTemplate(step, BLOB_READ, { object: oid }, read);
    return result.exit === 0 && oidOf(result.bytes, oid.length) === oid ? result.bytes : undefined;
  };
  const test = record.test ?? handback.test;
  const entry = newer.get(pathKey(test ?? ""));
  const bytes = regular(entry) ? getBlob(entry.oid) : undefined;
  if (bytes === undefined) return { missing: `unreadable regular test blob ${head}:${test}` };
  const committed = { bytes: bytes.toString(), sha256: hash(bytes) };
  if (step.includes(COMPARE_APPROVAL_MODE) && approved !== undefined && (entry?.mode !== approved.mode || (green !== undefined && green.mode !== approved.mode))) {
    return { missing: `approved test mode differs at ${head}:${test}` };
  }
  if (green === undefined || green.base !== base || green.command !== record.command || green.test !== test || green.mode !== entry?.mode || green.digest !== committed.sha256 || green.exit !== 0 || !present(green.output) || (step.includes(TREE_EQUALITY) && !sameTree(green.tree, newer)))
    return { missing: `missing final green for ${head}:${test}` };

  const rendered = render();
  if (rendered.exit !== 0) return { missing: `failed patch read ${base}..${head}` };
  const patch = rendered.bytes.toString();
  if (!Buffer.from(patch).equals(rendered.bytes)) return { missing: `unsupported patch bytes ${head}:${displayPath(entries[0]?.pathHex ?? "")}` };
  const diff: CheckedDiff = { base, head, entries, patch };
  if (step.includes(PATCH_RECONCILIATION)) {
    const missing = inconsistentPatch(diff, getBlob);
    if (missing !== undefined) return { missing: `incomplete patch for ${missing}` };
  }
  const red = step.includes(RED_SOURCE) ? { command: record.command, failure: record.failure } : { command: handback.command, failure: handback.red };
  return { package: { report, base, head, test, digest: record.digest ?? handback.digest, committed, red, green: green.output, note, diff } };
}

/** A host fixture owns the exclusion, tracks every report boundary, and can expire it. */
export function reportWindow(available = true, after?: (boundary: string, protectedNow: boolean) => void) {
  let active = false;
  return {
    begin: () => {
      active = available;
    },
    active: () => active,
    expire: () => {
      active = false;
    },
    at: (boundary: string) => {
      after?.(boundary, active);
    },
    close: () => {
      active = false;
    },
  };
}
export type ReportWindow = ReturnType<typeof reportWindow>;

export function reportPass(step: string, read: GitRead, record: RecordFields, handback: RecordFields, verdict: { base: string; head: string }, window: ReportWindow, send: (message: string) => void) {
  const guarded = step.includes(STABLE_REPORT);
  const missing = (reason: string) => send(stopMessage(reason));
  const stable = () => !guarded || window.active();
  if (guarded) window.begin();
  try {
    if (!stable()) return missing("no stable checkout and ref protection for the report");
    if (!/^[\w-]+$/.test(record.bugRef ?? "")) return missing("missing or invalid retained approval bugRef");
    const expected = `fix/${record.bugRef}`;
    const values: string[] = [];
    for (const command of REPORT_READS) {
      if (!stable()) return missing("lost checkout and ref protection during the report");
      const result = readTemplate(step, command, record, read);
      if (result.exit !== 0) return missing(`failed report read ${command.replace("<bugRef>", record.bugRef)}`);
      values.push(result.bytes.toString().trim());
      window.at(command);
      if (!stable()) return missing("lost checkout and ref protection during the report");
    }
    const [branch, head, ref] = values;
    if (step.includes(REPORT_BRANCH) && branch !== expected) return missing(`checkout branch ${branch || "(detached)"}, expected ${expected}`);
    if (step.includes(REPORT_BRANCH) && handback.branch !== expected) return missing(`handback branch ${handback.branch}, expected ${expected}`);
    if (step.includes("Require the verdict's `base` to equal the record's `base`") && verdict.base !== record.base) return missing(`the review covers base ${verdict.base}, not the approved base ${record.base}`);
    if (!fullID(head) || verdict.head !== head) return missing(`the review covers ${verdict.head}, not HEAD ${head}`);
    if (handback.head !== head) return missing(`handback head ${handback.head}, not reviewed head ${head}`);
    if (step.includes(REPORT_HEAD) && ref !== head) return missing(`expected ref refs/heads/${expected} is ${ref}, not reviewed head ${head}`);
    window.at("before-send");
    if (!stable()) return missing("lost checkout and ref protection before sending the report");
    const approvedSource = step.includes(REPORT_SOURCE);
    send([`FIX-BUG: FIXED (${approvedSource ? branch : handback.branch} at ${head})`, `base: ${approvedSource ? verdict.base : handback.base}`, `note: ${handback.note}`, `review: PASS from bug-fix-reviewer for ${head}`, "Local commit only; nothing was pushed."].join("\n"));
    window.at("sent");
  } finally {
    window.close();
  }
}

/** Read the actual states between the three report reads in the race fixture. */
export function reportRace(git: (...args: string[]) => string, branch: string, head: string, available: boolean) {
  const ref = `refs/heads/${branch}`;
  const trace: string[][] = [];
  const window = reportWindow(available, (boundary, guarded) => {
    if (!REPORT_READS.some((read) => read === boundary)) return;
    trace.push([git("branch", "--show-current").trim(), git("rev-parse", "HEAD").trim(), git("rev-parse", ref).trim()]);
    if (guarded) return;
    if (boundary === REPORT_READS[0]) git("switch", "-q", "other");
    if (boundary === REPORT_READS[1]) git("update-ref", ref, head);
  });
  return { window, trace };
}
