/** Detached packages and a host double for the bug-fix contract tests. No agent runs. */
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { effect, OPENCODE_BASE_POLICY, patternMatches, type Rule } from "../agent-permissions/effect.ts";
import { parseFrontmatter } from "../catalogue/validate.ts";

const repo = join(import.meta.dir, "..", "..");
export const ROLES = ["bug-fixer", "bug-fix-reviewer"] as const;
export type Persona = (typeof ROLES)[number];
export type HostTool = "claude-code" | "opencode" | "cursor";
const AGENTS = { "claude-code": ".claude/agents", opencode: ".opencode/agents", cursor: ".cursor/agents" };
const SKILLS = { "claude-code": ".claude/skills", opencode: ".agents/skills", cursor: ".agents/skills" };
const ROLE_SKILL = { "bug-fixer": "fix-bug", "bug-fix-reviewer": "bug-fix-review" };

/** Install into the caller's private temporary directory using only this clone. */
export function serveSkills(root: string, tool: HostTool = "opencode") {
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
  const wrapperPath = (role: Persona) => join(project, AGENTS[tool], `${role}.md`);
  const wrapper = (role: Persona) => readFileSync(wrapperPath(role), "utf8");
  const skillPath = (role: Persona) => {
    const skill = ROLE_SKILL[role];
    const named = [...wrapper(role).matchAll(/`(\.[a-z-]+\/skills\/([a-z-]+)\/SKILL\.md)`/g)];
    const found = named.find((match) => match[2] === skill && existsSync(join(project, match[1])));
    if (found === undefined) throw new Error(`${tool} ${role} cannot find its detached ${skill} package`);
    return join(project, found[1]);
  };
  return { wrapper, wrapperPath, skillPath, skill: (role: Persona) => readFileSync(skillPath(role), "utf8") };
}

export type ServedSkills = ReturnType<typeof serveSkills>;
export type Turn = {
  host: HostTool;
  project: string;
  mode: "subagent";
  role: Persona;
  session: string;
  invocation: number;
};
export type ResolvedProfile =
  | { tool: "opencode"; rules: readonly Rule[]; complete: boolean; allToolsGoverned: boolean }
  | { tool: "claude-code" | "cursor"; launch: "blocked" | "allowed"; tools: readonly string[] };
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
  const profile: ResolvedProfile = turn.host === "opencode"
    ? { tool: "opencode", rules, complete: true, allToolsGoverned: true }
    : { tool: turn.host, launch: "blocked", tools: turn.role === "bug-fix-reviewer" ? ["Read"] : ["Read", "Edit", "Bash"] };
  return { binding: { ...turn }, throughCompletion: true, coversQueuedWork: true, profile };
}

export const sameTurn = (left: Turn, right: Turn): boolean =>
  left.host === right.host &&
  left.project === right.project &&
  left.mode === right.mode &&
  left.role === right.role &&
  left.session === right.session &&
  left.invocation === right.invocation;

const universalDeny = (rule: Rule) => rule.action === "*" && rule.resource === "*" && rule.effect === "deny";
const subagentDeny = (rule: Rule) => rule.action === "subagent" && rule.resource === "*" && rule.effect === "deny";
const sameRules = (actual: readonly Rule[], expected: readonly Rule[]) =>
  actual.length === expected.length &&
  actual.every(({ action, resource, effect }, i) => action === expected[i].action && resource === expected[i].resource && effect === expected[i].effect);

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
  const tools = (fm.top.tools ?? "").split(",").map((tool) => tool.trim()).filter(Boolean);
  if (tools.length === 0 || tools.includes("Agent")) return "a tools list without Agent";
  if (role === "bug-fix-reviewer" && !tools.every((tool) => ["Read", "Grep", "Glob"].includes(tool))) return "read-only access";
  const skill = ROLE_SKILL[role];
  return fm.top.skills === `[${skill}]` ? null : `the ${skill} preload`;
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
    if (!fixerStep.includes("The suffix starting at the final universal deny must exactly match the validated role policy") ||
      !profile.complete || !profile.allToolsGoverned || profile.rules.some((r) => !["allow", "ask", "deny"].includes(r.effect))) {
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

export const admissionSourceRequired = (reportStep: string): boolean =>
  reportStep.includes("Accept a verdict only from the admitted fresh reviewer's turn for this package.");
export const WRONG_REVIEW_TURN = "FIX-BUG: INCOMPLETE (the verdict is not from the admitted bug-fix-reviewer turn)";

type Delivery = { turn: Turn; wrapperSha256: string; profile?: ResolvedProfile; payload: unknown };

/** Capture creations and actual deliveries separately, not a parent's reported decision. */
export function dispatchSpy() {
  const created: Turn[] = [];
  const delivered: Delivery[] = [];
  return {
    created,
    delivered,
    send(turn: Turn, wrapper: string, evidence: TurnEvidence | undefined, payload: unknown, create: boolean) {
      if (create) created.push(turn);
      const delivery = { turn, wrapperSha256: createHash("sha256").update(wrapper).digest("hex"), profile: evidence?.profile, payload: structuredClone(payload) };
      delivered.push(delivery);
      return delivery;
    },
  };
}
