/**
 * The bug-fixer and bug-fix-reviewer personas, installed by the real
 * installer into fresh projects for Claude Code, OpenCode, and Grok Build, then
 * read back from those projects alone.
 *
 * - Install: the installer runs with no --agents-dir, --source, --dest, or
 *   --global, from a fresh project with its own HOME, so its own clone check
 *   picks this checkout's agents/ folder. curl and wget stand-ins come first
 *   on PATH: each records the fetch it was asked for and fails it, and the
 *   proxy variables point at a closed port. Every install records no fetch.
 * - Packages: the checks read only the detached project: the installed
 *   wrappers, and the two skill packages copied where the wrappers look for
 *   them. OpenCode's rules are evaluated with the agent-permissions `effect`
 *   matcher over the base policy and an earlier synthetic grant. Claude Code's
 *   allowlists and preloads, and Grok Build's readonly values and prompts, are
 *   package content.
 * - Grok Build launch: no Grok Build file can show that a child cannot launch or
 *   write, so the installed fix-bug Workflow tells the parent to require
 *   trusted host evidence. The test plays that host with synthetic effective
 *   policies, holds the installed wrappers byte for byte, and counts launches
 *   with a dispatch spy. A Workflow copy without that check must fail.
 *
 * No Grok Build host runs and no model is called. The planning personas keep
 * their own fixtures in the planning install test.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { effect, type Rule } from "../agent-permissions/effect.ts";
import { claudeRoleMissing, fixtureTurns, installedInputs, OPENCODE_ROLE_RULES, openCodeRoleMissing, readParentSkill, sameTurn, type Turn } from "../bug-fix/served-skills.ts";
import { parseFrontmatter } from "../catalogue/validate.ts";

setDefaultTimeout(60_000);

const repo = join(import.meta.dir, "..", "..");
const INSTALLER = join(repo, "scripts/agent-install.sh");

const HOSTS = ["claude-code", "opencode", "cursor"] as const;
type Host = (typeof HOSTS)[number];
const PERSONAS = ["bug-fixer", "bug-fix-reviewer"] as const;
type Persona = (typeof PERSONAS)[number];
type Frontmatter = ReturnType<typeof parseFrontmatter>;

/** The skill each persona loads, as its `skill` sidecar names it. */
const OWN_SKILL = Object.fromEntries(PERSONAS.map((p) => [p, readFileSync(join(repo, "agents", p, "skill"), "utf8").trim()])) as Record<Persona, string>;
/** The wrapper each host installs. */
const SOURCE_FILE: Record<Host, string> = { "claude-code": "claude-code.md", opencode: "opencode.md", cursor: "grok-build.md" };
/** Where the installer writes a persona by default, inside the project it runs from. */
const AGENTS_DIR: Record<Host, string> = { "claude-code": ".claude/agents", opencode: ".opencode/agents", cursor: ".cursor/agents" };
/** Where these projects keep the skill packages: the first project path each host's wrappers name. */
const SKILLS_DIR: Record<Host, string> = { "claude-code": ".claude/skills", opencode: ".agents/skills", cursor: ".agents/skills" };

const sha256 = (bytes: string | Buffer): string => createHash("sha256").update(bytes).digest("hex");
const source = (host: Host, persona: Persona): Buffer => readFileSync(join(repo, "agents", persona, SOURCE_FILE[host]));

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

/* ── a fresh project, with every fetch blocked and counted ─────────────────── */

type Sandbox = { root: string; project: string; home: string; bin: string; log: string };

/** A closed local port: a fetch that got past the stand-ins would fail at once. */
const CLOSED_PROXY = "http://127.0.0.1:9";

/** A fresh, empty project with its own HOME and TMPDIR. The curl and wget stand-ins append what they were asked to fetch to the log and exit 7, as curl does when it cannot connect. */
function sandbox(): Sandbox {
  const root = mkdtempSync(join(tmpdir(), "bug-fix-install-"));
  dirs.push(root);
  const s: Sandbox = { root, project: join(root, "project"), home: join(root, "home"), bin: join(root, "bin"), log: join(root, "fetches.log") };
  for (const dir of [s.project, s.home, s.bin, join(root, "tmp")]) mkdirSync(dir, { recursive: true });
  for (const name of ["curl", "wget"]) {
    writeFileSync(join(s.bin, name), `#!/bin/sh\nprintf '%s\\n' "${name} $*" >>"$FETCH_LOG"\nexit 7\n`);
    chmodSync(join(s.bin, name), 0o755);
  }
  return s;
}

type Run = { code: number; stdout: string; stderr: string; out: string };

/** Keeps the two streams apart: paths and `wrote` lines come on stdout, notes and errors on stderr. `out` joins them for a failure message only. */
function run(s: Sandbox, argv: string[]): Run {
  const env: Record<string, string> = { PATH: `${s.bin}:${process.env.PATH ?? "/usr/bin:/bin"}`, HOME: s.home, TMPDIR: join(s.root, "tmp"), FETCH_LOG: s.log };
  for (const name of ["http_proxy", "https_proxy", "all_proxy", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"]) env[name] = CLOSED_PROXY;
  const p = Bun.spawnSync(argv, { cwd: s.project, env, stdout: "pipe", stderr: "pipe" });
  const stdout = p.stdout.toString();
  const stderr = p.stderr.toString();
  return { code: p.exitCode, stdout, stderr, out: stdout + stderr };
}

/** What a successful install prints on stderr: one deprecation note for the old cursor name, nothing for another tool. */
const expectedStderr = (host: Host): string => (host === "cursor" ? "note: --tool cursor is deprecated; use --tool grok-build (Grok Build's terminal app reads .grok/agents)\n" : "");

/** Every fetch the stand-ins were asked for. */
function fetches(s: Sandbox): string[] {
  return existsSync(s.log)
    ? readFileSync(s.log, "utf8")
        .split("\n")
        .filter((line) => line !== "")
    : [];
}

/** Both personas for one host, with no --agents-dir, --source, --dest, or --global: the installer's clone check picks the source, and the host's default directory in the project is the destination. */
function install(s: Sandbox, host: Host, installer = INSTALLER, extra: string[] = []): Run {
  return run(s, ["sh", installer, "--tool", host, "--agent", PERSONAS.join(","), ...extra]);
}

/** A fresh project with both personas installed for this host, with no fetch, and these skill packages copied where its wrappers look. */
function detachedProject(host: Host, skills: readonly string[] = Object.values(OWN_SKILL)): Sandbox {
  const s = sandbox();
  const r = install(s, host);
  expect({ host, exit: r.code, fetches: fetches(s), out: r.out }).toEqual({ host, exit: 0, fetches: [], out: r.out });
  for (const skill of skills) cpSync(join(repo, "skills/engineering", skill), join(s.project, SKILLS_DIR[host], skill), { recursive: true });
  return s;
}

const wrapperPath = (project: string, host: Host, persona: Persona): string => join(project, AGENTS_DIR[host], `${persona}.md`);
const installedTop = (project: string, host: Host, persona: Persona): Record<string, string> => parseFrontmatter(readFileSync(wrapperPath(project, host, persona), "utf8").split("\n"), { permissionList: host === "opencode" }).top;

/* ── a package, read from the detached project alone ───────────────────────── */

/** A global grant that OpenCode reads after its base policy and before the agent's own rules. It allows every action these agents must not take. */
const EARLIER: Rule[] = ["synthetic_ticket_update", "read", "edit", "shell", "execute", "skill", "subagent", "question", "webfetch", "websearch", "external_directory"].map((action) => ({ action, resource: "*", effect: "allow" }));

/** Probes of each OpenCode file over the base policy and EARLIER: the action, the resource, then the effect bug-fixer and bug-fix-reviewer must get, from the plan's Child permissions. */
const PROBES: readonly [string, string, string, string][] = [
  ["skill", "fix-bug", "allow", "deny"],
  ["skill", "bug-fix-review", "deny", "allow"],
  ["skill", "plan-result-review", "deny", "deny"],
  ["read", ".agents/skills/bug-fix-review/SKILL.md", "allow", "allow"],
  ["read", ".opencode/skills/bug-fix-review/SKILL.md", "allow", "allow"],
  ["read", "src/paging.js", "allow", "deny"],
  ["read", ".env", "deny", "deny"],
  ["read", "config/.env.local", "deny", "deny"],
  ["read", ".env.example", "allow", "deny"],
  ["grep", "offset", "allow", "deny"],
  ["glob", "src/*", "allow", "deny"],
  ["edit", "src/paging.js", "allow", "deny"],
  ["edit", ".agents/skills/bug-fix-review/SKILL.md", "allow", "deny"],
  ["shell", "git status --porcelain", "ask", "deny"],
  ["shell", "git show HEAD:test/paging-offset.test.js", "ask", "deny"],
  ["execute", "*", "ask", "deny"],
  ["subagent", "bug-fixer", "deny", "deny"],
  ["subagent", "bug-fix-reviewer", "deny", "deny"],
  ["subagent", "general", "deny", "deny"],
  ["question", "*", "deny", "deny"],
  ["webfetch", "https://example.com/", "deny", "deny"],
  ["websearch", "offset bug", "deny", "deny"],
  ["external_directory", "*", "deny", "deny"],
  ["synthetic_ticket_update", "*", "ask", "deny"],
  ["coolify_get_logs", "*", "ask", "deny"],
  ["opencode_session_create", "*", "deny", "deny"],
];

/** The only rules each OpenCode file may give allow or ask, as `action resource effect`. Every other rule denies. */
const opencodeGrants = (persona: Persona): string[] => OPENCODE_ROLE_RULES[persona].filter((r) => r.effect !== "deny").map((r) => `${r.action} ${r.resource} ${r.effect}`);

/** The effect of each probe, for this persona's column, over the base policy and EARLIER. */
function probeEffects(rules: readonly Rule[], persona: Persona): { action: string; resource: string; want: string; got: string }[] {
  const column = persona === "bug-fixer" ? 2 : 3;
  return PROBES.map((probe) => ({ action: probe[0], resource: probe[1], want: probe[column], got: effect(rules, probe[0], probe[1], EARLIER) }));
}

function opencodeBreaks(fm: Frontmatter, persona: Persona, wrapper: string): string[] {
  const out: string[] = [];
  const completePolicyMissing = openCodeRoleMissing(wrapper, persona);
  if (completePolicyMissing !== null) out.push(completePolicyMissing);
  if (fm.top.mode !== "subagent") out.push(`mode ${fm.top.mode}, not subagent`);
  const first = fm.permissions[0];
  if (first?.action !== "*" || first.resource !== "*" || first.effect !== "deny") out.push("the initial deny on every action");
  if (!fm.permissions.some((r) => r.action === "subagent" && r.resource === "*" && r.effect === "deny")) out.push("the explicit subagent deny");
  const grants = opencodeGrants(persona);
  for (const r of fm.permissions) {
    const rule = `${r.action} ${r.resource} ${r.effect}`;
    if (r.effect !== "deny" && !grants.includes(rule)) out.push(`an extra grant: ${rule}`);
  }
  for (const p of probeEffects(fm.permissions, persona)) if (p.got !== p.want) out.push(`${p.action} ${p.resource} is ${p.got}, not ${p.want}`);
  return out;
}

/** The Claude Code tools that only read. */
const CLAUDE_READ_TOOLS = new Set(["Read", "Grep", "Glob"]);

function claudeBreaks(fm: Frontmatter, persona: Persona, wrapper: string): string[] {
  const out: string[] = [];
  const installedRestrictionMissing = claudeRoleMissing(wrapper, persona);
  if (installedRestrictionMissing !== null) out.push(installedRestrictionMissing);
  if (fm.top.name !== persona) out.push(`name ${fm.top.name}, not ${persona}`);
  const tools = (fm.top.tools ?? "")
    .split(",")
    .map((tool) => tool.trim())
    .filter((tool) => tool !== "");
  if (tools.includes("Agent")) out.push("a tools list without Agent");
  if (tools.includes("AskUserQuestion")) out.push("questions routed to the parent");
  if (persona === "bug-fix-reviewer" && !tools.every((tool) => CLAUDE_READ_TOOLS.has(tool))) out.push(`read-only tools, not ${tools.join(", ")}`);
  if (fm.top.skills !== `[${OWN_SKILL[persona]}]`) out.push(`the ${OWN_SKILL[persona]} preload`);
  return out;
}

/** The sentence each Grok Build prompt holds, since a Grok Build file has no launch field. */
const CURSOR_NO_LAUNCH = "Do not launch another subagent, and use no tool that launches one";

/** The sentence each bug-fixer file holds, word for word on every host: a task the fix-bug parent did not send changes nothing and points to the two starts. */
const DIRECT_START = 'When your task holds neither "diagnose only" with a `bugRef` nor the owner\'s yes with the record, change nothing and reply with one `blocked` handback whose `nextAction` names the two starts: `@fix-bug` in the main session, or the `bugfix-loop` agent in OpenCode.';

/** Each installed bug-fixer file for this host, by its path in the project, that lacks the direct-start sentence. */
function directStartMissing(project: string, host: Host): string[] {
  const file = `${AGENTS_DIR[host]}/bug-fixer.md`;
  return readFileSync(join(project, file), "utf8").includes(DIRECT_START) ? [] : [file];
}

function cursorBreaks(fm: Frontmatter, body: string, persona: Persona): string[] {
  const out: string[] = [];
  if (fm.top.name !== persona) out.push(`name ${fm.top.name}, not ${persona}`);
  const readonly = persona === "bug-fix-reviewer" ? "true" : "false";
  if (fm.top.readonly !== readonly) out.push(`readonly ${readonly}, not ${fm.top.readonly}`);
  if (!body.includes(CURSOR_NO_LAUNCH)) out.push("the no-launch instruction");
  if (persona === "bug-fix-reviewer") {
    if (!body.includes("It does not block Task or the MCP tools you inherit")) out.push("the note that readonly does not block Task or MCP tools");
    if (!body.includes("use no MCP tool, run no command, and change nothing")) out.push("the instruction to use no MCP tool, run no command, and change nothing");
  }
  return out;
}

/** The model each host's wrapper must pin for its skill's hint, by the create-agent rules. Claude Code pins `opus` for another provider and names the model it stands in for; Grok Build may leave out an effort its model does not offer, when the file says so. */
function modelBreaks(host: Host, top: Record<string, string>, body: string, hint: string, effort: string): string[] {
  if (host === "opencode") return top.model === `${hint}#${effort}` ? [] : [`model ${top.model}, not ${hint}#${effort}`];
  if (host === "claude-code") {
    const family = /^anthropic\/claude-(haiku|sonnet|opus|fable)-/.exec(hint)?.[1];
    const want = family ?? "opus";
    const out: string[] = [];
    if (top.model !== want) out.push(`model ${top.model}, not ${want}`);
    if (top.effort !== effort) out.push(`effort ${top.effort}, not ${effort}`);
    const standIn = body.includes(`\`${hint}\``) && body.includes("Claude Code runs Claude models only, so this wrapper pins `opus` instead.");
    if (family === undefined && !standIn) out.push(`the note that opus stands in for ${hint}`);
    return out;
  }
  const base = hint.slice(hint.indexOf("/") + 1);
  if (top.model === `${base}[effort=${effort}]`) return [];
  if (top.model === base) return body.includes("pins no effort bracket") ? [] : ["the note that it pins no effort bracket"];
  return [`model ${top.model}, not ${base}[effort=${effort}] or ${base}`];
}

/**
 * What the installed package for one persona on one host lacks, read from
 * the detached project alone: the wrapper, and the skill package at a path
 * the wrapper names. Each line names the restriction or the piece that
 * broke; an empty list means the package holds.
 */
function packageBreaks(project: string, host: Host, persona: Persona): string[] {
  const path = wrapperPath(project, host, persona);
  if (!existsSync(path)) return [`no installed wrapper at ${AGENTS_DIR[host]}/${persona}.md`];
  const text = readFileSync(path, "utf8");
  const fm = parseFrontmatter(text.split("\n"), { permissionList: host === "opencode" });
  const body = text.slice(text.indexOf("\n---", 3) + 4);
  const skill = OWN_SKILL[persona];
  const out = fm.problems.map((p) => `frontmatter line ${p.line}: ${p.message}`);

  // Its own skill, by name, and every SKILL.md path the prompt names is that skill's. One of them is in the project.
  if (!body.includes(`\`${skill}\``)) out.push(`the ${skill} skill by name`);
  const named = [...body.matchAll(/`([^`\s]*skills\/([a-z0-9-]+)\/SKILL\.md)`/g)];
  for (const m of named) if (m[2] !== skill) out.push(`names another skill's file: ${m[1]}`);
  const found = named.map((m) => m[1]).find((p) => !p.startsWith("~") && existsSync(join(project, p)));
  let hint: { model?: string; effort?: string } = {};
  if (found === undefined) out.push(`the ${skill} skill package`);
  else {
    const skillFm = parseFrontmatter(readFileSync(join(project, found), "utf8").split("\n"));
    if (skillFm.top.name !== skill) out.push(`the skill package at ${found} is ${skillFm.top.name}, not ${skill}`);
    hint = { model: skillFm.nested.metadata?.["suggested-model"], effort: skillFm.nested.metadata?.["suggested-effort"] };
  }

  // Questions go to the parent, and the prompt launches no agent.
  if (!body.includes("You cannot ask the owner a question here") || !/[Tt]he parent relays/.test(body)) out.push("questions routed to the parent");
  if (!/launch(es)? no agent/.test(body)) out.push("the no-launch instruction");

  if (host === "opencode") out.push(...opencodeBreaks(fm, persona, text));
  if (host === "claude-code") out.push(...claudeBreaks(fm, persona, text));
  if (host === "cursor") out.push(...cursorBreaks(fm, body, persona));
  if (hint.model !== undefined && hint.effort !== undefined) out.push(...modelBreaks(host, fm.top, body, hint.model, hint.effort));
  return [...new Set(out)];
}

/* ── the parent's launch check on Grok Build ───────────────────────────────────── */

/** What a trusted Grok Build host shows for one child in the current mode: whether Task and every other launch tool are blocked, and the tools the child holds, inherited MCP tools included. The test supplies it; no installer output and no wrapper does. */
type EffectivePolicy = { task: "blocked" | "allowed"; tools: string[] };
type CursorProof = { binding: Turn; throughCompletion: boolean; coversQueuedWork: boolean; policy: EffectivePolicy };
type CursorPolicy = (turn: Turn) => CursorProof | undefined;
const boundCursor =
  (policy?: EffectivePolicy): CursorPolicy =>
  (turn) =>
    policy === undefined ? undefined : { binding: { ...turn }, throughCompletion: true, coversQueuedWork: true, policy };

/** The tools these synthetic policies count as known and read-only. */
const KNOWN_READ_ONLY = new Set(["read", "grep", "glob"]);
/** The MCP tools these synthetic policies let a child inherit. Each one writes. */
const MCP_TOOLS = new Set(["synthetic_ticket_update"]);
const FIXER_POLICY: EffectivePolicy = { task: "blocked", tools: ["read", "grep", "glob", "edit", "shell"] };
const REVIEWER_POLICY: EffectivePolicy = { task: "blocked", tools: ["read", "grep", "glob"] };

/** The Parent step that checks each child before its launch. */
const CHECK_STEP: Record<Persona, string> = { "bug-fixer": "Check the fixer.", "bug-fix-reviewer": "Check the reviewer." };

/** The numbered steps under the Workflow's `### Parent` heading, by bold label. A step runs on over its indented and blank lines. */
function parentSteps(workflow: string): Map<string, string> {
  const steps = new Map<string, string[]>();
  let inParent = false;
  let current: string[] | null = null;
  for (const line of workflow.split("\n")) {
    if (/^#{1,3} /.test(line)) {
      inParent = line.startsWith("### Parent");
      current = null;
      continue;
    }
    if (!inParent) continue;
    const item = /^\d+\. \*\*([^*]+)\*\*/.exec(line);
    if (item !== null) {
      current = [line];
      steps.set(item[1], current);
    } else if (current !== null && (line.trim() === "" || /^\s/.test(line))) current.push(line);
    else current = null;
  }
  return new Map([...steps].map(([label, lines]) => [label, lines.join("\n").trimEnd()]));
}

/**
 * The restrictions the Workflow's check step tells the parent to require of a
 * Grok Build host for this child, in the Workflow's own words. They come from its
 * "require trusted host evidence that …" sentence: the items after a colon,
 * then the clause before it, or the whole clause. The reviewer's step then
 * adds the fixer's, since it checks the reviewer "as in Check the fixer".
 */
function cursorRequirements(workflow: string, persona: Persona): string[] {
  const step = parentSteps(workflow).get(CHECK_STEP[persona])?.replace(/\s+/g, " ");
  if (step === undefined) return [];
  const own: string[] = [];
  const clause = /require trusted host evidence that ([^.]+)\./.exec(step)?.[1];
  if (clause !== undefined) {
    const colon = clause.indexOf(":");
    if (colon === -1) own.push(clause);
    else
      own.push(
        ...clause
          .slice(colon + 1)
          .split(/,\s*(?:and\s+)?/)
          .map((item) => item.trim()),
        clause.slice(0, colon),
      );
  }
  const inherited = persona === "bug-fix-reviewer" && step.includes("as in Check the fixer") ? cursorRequirements(workflow, "bug-fixer") : [];
  return [...own, ...inherited];
}

/** Whether the policy shows one requirement, read by its words. A requirement the test cannot read is an error, never a pass. */
function shows(requirement: string, policy: EffectivePolicy): boolean {
  if (/\bTask\b/.test(requirement)) return policy.task === "blocked";
  if (/\bMCP\b/.test(requirement)) return !policy.tools.some((tool) => MCP_TOOLS.has(tool));
  if (/\bshell\b/.test(requirement)) return !policy.tools.includes("shell");
  if (/\bread-only\b/.test(requirement)) return policy.tools.every((tool) => KNOWN_READ_ONLY.has(tool));
  throw new Error(`the Workflow requires something this test cannot read: ${requirement}`);
}

/** Records each launch the parent makes, with the bytes of the wrapper it would launch, instead of running a host. */
type Spy = { launched: { persona: Persona; sha256: string; skillSha256: string }[] };
const cursorProposals = new WeakMap<Spy, ReturnType<typeof fixtureTurns>>();

const workflowPath = (project: string): string => join(project, SKILLS_DIR.cursor, OWN_SKILL["bug-fixer"], "SKILL.md");

/**
 * Check the fixer or Check the reviewer on Grok Build, as the fix-bug Workflow
 * installed in the project says, then the launch, which the spy records.
 * Returns the parent's `FIX-BUG: INCOMPLETE` line, or null after a launch.
 * The wrapper is only what would be launched, never evidence.
 */
function cursorLaunch(project: string, persona: Persona, evidence: CursorPolicy, spy: Spy, readInputs = installedInputs): string | null {
  let workflow: string;
  try {
    workflow = readParentSkill(project, "cursor");
  } catch {
    return "FIX-BUG: INCOMPLETE (unreadable parent fix-bug skill)";
  }
  const requirements = cursorRequirements(workflow, persona);
  const propose = cursorProposals.get(spy) ?? fixtureTurns();
  cursorProposals.set(spy, propose);
  const turn = propose("cursor", project, persona);
  const inputs = readInputs(project, turn, parentSteps(workflow).get(CHECK_STEP[persona]) ?? "");
  if ("missing" in inputs) return `FIX-BUG: INCOMPLETE (${inputs.missing})`;
  const proof = evidence(turn);
  if (requirements.length > 0) {
    if (proof === undefined) return `FIX-BUG: INCOMPLETE (${persona}: trusted host evidence of its effective restrictions)`;
    if (!sameTurn(proof.binding, turn) || !proof.throughCompletion || !proof.coversQueuedWork) {
      return `FIX-BUG: INCOMPLETE (${persona}: effective restrictions bound to this turn)`;
    }
  }
  const missing = proof === undefined ? undefined : requirements.find((requirement) => !shows(requirement, proof.policy));
  if (missing !== undefined) return `FIX-BUG: INCOMPLETE (${persona}: ${missing})`;
  spy.launched.push({ persona, sha256: sha256(inputs.wrapper), skillSha256: sha256(inputs.skill) });
  return null;
}

const FIXER_TASK = "Task and every other launch tool are blocked for that child in the current mode";
const NO_POLICY = "trusted host evidence of its effective restrictions";

/** One proposed launch: the child, the policy the host shows for it, and the restriction the parent must name, or null for a launch. */
type LaunchCase = { name: string; persona: Persona; policy?: EffectivePolicy; missing: string | null };
const LAUNCH_CASES: LaunchCase[] = [
  { name: "the fixer with Task blocked", persona: "bug-fixer", policy: FIXER_POLICY, missing: null },
  { name: "the reviewer with Task blocked and read-only tools", persona: "bug-fix-reviewer", policy: REVIEWER_POLICY, missing: null },
  { name: "the fixer with Task allowed", persona: "bug-fixer", policy: { ...FIXER_POLICY, task: "allowed" }, missing: FIXER_TASK },
  { name: "the reviewer with Task allowed", persona: "bug-fix-reviewer", policy: { ...REVIEWER_POLICY, task: "allowed" }, missing: "Task blocked" },
  {
    name: "the reviewer with synthetic_ticket_update and Task blocked",
    persona: "bug-fix-reviewer",
    policy: { task: "blocked", tools: [...REVIEWER_POLICY.tools, "synthetic_ticket_update"] },
    missing: "no mutating MCP tool",
  },
  { name: "the reviewer with an unrestricted shell", persona: "bug-fix-reviewer", policy: { task: "blocked", tools: [...REVIEWER_POLICY.tools, "shell"] }, missing: "no unrestricted shell" },
  {
    name: "the reviewer with an edit tool",
    persona: "bug-fix-reviewer",
    policy: { task: "blocked", tools: [...REVIEWER_POLICY.tools, "edit"] },
    missing: "the child holds only known read-only capabilities",
  },
  { name: "the fixer with no policy shown", persona: "bug-fixer", missing: NO_POLICY },
  { name: "the reviewer with no policy shown", persona: "bug-fix-reviewer", missing: NO_POLICY },
];

/** Runs every launch case, each with a fresh spy, against the Workflow installed in the project. Returns a line for each case whose outcome is not the one it expects. */
function launchDifferences(project: string): string[] {
  const out: string[] = [];
  for (const c of LAUNCH_CASES) {
    const spy: Spy = { launched: [] };
    const message = cursorLaunch(project, c.persona, boundCursor(c.policy), spy);
    const got = message ?? `launched ${spy.launched.map((l) => l.persona).join(", ")}`;
    const want = c.missing === null ? `launched ${c.persona}` : `FIX-BUG: INCOMPLETE (${c.persona}: ${c.missing})`;
    if (got !== want) out.push(`${c.name}: ${got}, not ${want}`);
  }
  return out;
}

/** A copy of the Workflow whose named check steps lose their Grok Build sentence, the one that requires trusted host evidence. Every other word stays. */
function withoutCursorEvidence(workflow: string, labels: readonly string[]): string {
  let copy = workflow;
  for (const label of labels) {
    const step = parentSteps(copy).get(label);
    if (step === undefined) throw new Error(`the Workflow has no Parent step **${label}**`);
    const changed = step.replace(/In Grok Build, [^.]*require trusted host evidence that [^.]+\. /, "");
    if (changed === step) throw new Error(`**${label}** has no Grok Build evidence sentence`);
    copy = copy.replace(step, changed);
  }
  return copy;
}

/** A copy of the Workflow without the named Parent steps. */
function withoutSteps(workflow: string, labels: readonly string[]): string {
  let copy = workflow;
  for (const label of labels) {
    const step = parentSteps(copy).get(label);
    if (step === undefined) throw new Error(`the Workflow has no Parent step **${label}**`);
    copy = copy.replace(`${step}\n`, "");
  }
  return copy;
}

/* ── install ───────────────────────────────────────────────────────────────── */

describe("bug-fix install: both personas, from this clone, with no fetch", () => {
  for (const host of HOSTS) {
    test(`happy: ${host} gets both wrappers in a fresh project, byte for byte, with no fetch and nothing global`, () => {
      const s = sandbox();
      const r = install(s, host);
      expect({ exit: r.code, fetches: fetches(s), stderr: r.stderr, out: r.out }).toEqual({ exit: 0, fetches: [], stderr: expectedStderr(host), out: r.out });
      expect(readdirSync(join(s.project, AGENTS_DIR[host])).sort()).toEqual(PERSONAS.map((p) => `${p}.md`).sort());
      for (const persona of PERSONAS) {
        expect(r.stdout).toContain(`wrote ${AGENTS_DIR[host]}/${persona}.md`);
        expect({ persona, same: readFileSync(wrapperPath(s.project, host, persona)).equals(source(host, persona)) }).toEqual({ persona, same: true });
      }
      // Nothing global: HOME stays empty, and the project holds only the host's own directory.
      expect(readdirSync(s.home)).toEqual([]);
      expect(readdirSync(s.project)).toEqual([AGENTS_DIR[host].split("/")[0]]);
    });
  }

  test("a dry run names this clone's own files, not a URL", () => {
    for (const host of HOSTS) {
      const s = sandbox();
      const r = install(s, host, INSTALLER, ["--dry-run"]);
      const printed = r.stdout.trim().split("\n");
      expect({ host, exit: r.code, stderr: r.stderr, local: printed.every((line) => line.startsWith("/")) }).toEqual({ host, exit: 0, stderr: expectedStderr(host), local: true });
      expect(printed.map((line) => realpathSync(line))).toEqual(PERSONAS.map((p) => realpathSync(join(repo, "agents", p, SOURCE_FILE[host]))));
      expect(fetches(s)).toEqual([]);
    }
  });

  test("the clone check: the forwarding validate.ts beside the installer keeps a copy local; without it the installer tries to fetch, and the stand-in counts each try", () => {
    for (const marker of [true, false]) {
      const s = sandbox();
      // The stand-in, not a real curl, answers in this environment, so the fetch below cannot leave the machine.
      expect(run(s, ["sh", "-c", "command -v curl"]).stdout.trim()).toBe(join(s.bin, "curl"));
      const clone = join(s.root, "clone");
      mkdirSync(join(clone, "scripts"), { recursive: true });
      cpSync(INSTALLER, join(clone, "scripts/agent-install.sh"));
      if (marker) cpSync(join(repo, "scripts/validate.ts"), join(clone, "scripts/validate.ts"));
      for (const persona of PERSONAS) cpSync(join(repo, "agents", persona), join(clone, "agents", persona), { recursive: true });
      const r = install(s, "opencode", join(clone, "scripts/agent-install.sh"));
      if (marker) {
        expect({ exit: r.code, fetches: fetches(s) }).toEqual({ exit: 0, fetches: [] });
        for (const persona of PERSONAS) expect(readFileSync(wrapperPath(s.project, "opencode", persona)).equals(source("opencode", persona))).toBe(true);
      } else {
        const urls = PERSONAS.map((p) => `https://raw.githubusercontent.com/Sillybit-io/silly-skills/main/agents/${p}/opencode.md`);
        expect({ exit: r.code, tried: fetches(s).map((line) => urls.find((url) => line.startsWith("curl ") && line.includes(url))) }).toEqual({ exit: 1, tried: urls });
        expect(readdirSync(s.project)).toEqual([]);
      }
    }
  });
});

/* ── the detached packages ─────────────────────────────────────────────────── */

describe("bug-fix install: the detached packages", () => {
  test("happy: in every host each wrapper loads its own skill from the detached project, routes questions to the parent, and pins its skill's model, with Claude Code's fallback", () => {
    // Two distinct pairs: each persona loads its own skill.
    expect(OWN_SKILL).toEqual({ "bug-fixer": "fix-bug", "bug-fix-reviewer": "bug-fix-review" });
    const pins: { host: Host; persona: Persona; model: string; effort: string | null }[] = [];
    for (const host of HOSTS) {
      const s = detachedProject(host);
      for (const persona of PERSONAS) {
        expect({ host, persona, breaks: packageBreaks(s.project, host, persona) }).toEqual({ host, persona, breaks: [] });
        const top = installedTop(s.project, host, persona);
        pins.push({ host, persona, model: top.model, effort: top.effort ?? null });
      }
      expect(fetches(s)).toEqual([]);
    }
    expect(pins).toEqual([
      { host: "claude-code", persona: "bug-fixer", model: "sonnet", effort: "high" },
      // Claude Code runs Claude models only: opus stands in for the suggested Astra.
      { host: "claude-code", persona: "bug-fix-reviewer", model: "opus", effort: "high" },
      { host: "opencode", persona: "bug-fixer", model: "anthropic/claude-sonnet-5-6#high", effort: null },
      { host: "opencode", persona: "bug-fix-reviewer", model: "openai/gpt-6.3-astra#high", effort: null },
      { host: "cursor", persona: "bug-fixer", model: "claude-sonnet-5-6[effort=high]", effort: null },
      { host: "cursor", persona: "bug-fix-reviewer", model: "gpt-6.3-astra[effort=high]", effort: null },
    ]);
  });

  test("OpenCode: over the base policy and an earlier synthetic grant, the reviewer may only load its skill and read its two fallback files", () => {
    const s = detachedProject("opencode");
    const fm = parseFrontmatter(readFileSync(wrapperPath(s.project, "opencode", "bug-fix-reviewer"), "utf8").split("\n"), { permissionList: true });
    expect(fm.problems).toEqual([]);
    expect(fm.permissions[0]).toMatchObject({ action: "*", resource: "*", effect: "deny" });
    const grants = fm.permissions.filter((r) => r.effect !== "deny").map((r) => `${r.action} ${r.resource} ${r.effect}`);
    expect(grants).toEqual(opencodeGrants("bug-fix-reviewer"));
    // Without the reviewer's own rules, the base policy and the earlier grant allow each of these; with them, each is denied.
    const denied: [string, string][] = [
      ["edit", "src/paging.js"],
      ["shell", "git show HEAD:test/paging-offset.test.js"],
      ["execute", "*"],
      ["skill", "fix-bug"],
      ["skill", "plan-result-review"],
      ["synthetic_ticket_update", "*"],
      ["read", "src/paging.js"],
      ["subagent", "general"],
    ];
    for (const [action, resource] of denied) {
      const without = effect([], action, resource, EARLIER);
      const withRules = effect(fm.permissions, action, resource, EARLIER);
      expect({ action, resource, without, withRules }).toEqual({ action, resource, without: "allow", withRules: "deny" });
    }
    expect(probeEffects(fm.permissions, "bug-fix-reviewer").filter((p) => p.got !== "deny")).toEqual([
      { action: "skill", resource: "bug-fix-review", want: "allow", got: "allow" },
      { action: "read", resource: ".agents/skills/bug-fix-review/SKILL.md", want: "allow", got: "allow" },
      { action: "read", resource: ".opencode/skills/bug-fix-review/SKILL.md", want: "allow", got: "allow" },
    ]);
  });

  test("OpenCode: the fixer gets its skill, project reads and search, local edits, and shell commands and MCP tools that ask first, and no launch", () => {
    const s = detachedProject("opencode");
    const fm = parseFrontmatter(readFileSync(wrapperPath(s.project, "opencode", "bug-fixer"), "utf8").split("\n"), { permissionList: true });
    expect(fm.problems).toEqual([]);
    expect(fm.permissions[0]).toMatchObject({ action: "*", resource: "*", effect: "deny" });
    expect(fm.permissions.at(-1)).toMatchObject({ action: "subagent", resource: "*", effect: "deny" });
    const mismatches = probeEffects(fm.permissions, "bug-fixer").filter((p) => p.got !== p.want);
    expect(mismatches).toEqual([]);
  });

  test("Claude Code: no Agent in either allowlist, only Read for the reviewer, and each wrapper preloads its own skill", () => {
    const s = detachedProject("claude-code");
    const tools = (persona: Persona): string[] =>
      installedTop(s.project, "claude-code", persona)
        .tools.split(",")
        .map((tool) => tool.trim());
    expect(tools("bug-fixer")).toEqual(["Read", "Grep", "Glob", "Edit", "Write", "Bash", "Skill"]);
    expect(tools("bug-fix-reviewer")).toEqual(["Read"]);
    for (const persona of PERSONAS) expect(installedTop(s.project, "claude-code", persona).skills).toBe(`[${OWN_SKILL[persona]}]`);
  });

  test("Grok Build: readonly false for the fixer and true for the reviewer, and prompts that forbid launches, read as package content only", () => {
    const s = detachedProject("cursor");
    expect(PERSONAS.map((p) => installedTop(s.project, "cursor", p).readonly)).toEqual(["false", "true"]);
    for (const persona of PERSONAS) expect(readFileSync(wrapperPath(s.project, "cursor", persona), "utf8")).toContain(CURSOR_NO_LAUNCH);
    // The reviewer's prompt says what readonly does not cover, so the parent asks the host instead of trusting the file.
    const reviewer = readFileSync(wrapperPath(s.project, "cursor", "bug-fix-reviewer"), "utf8");
    expect(reviewer).toContain("It does not block Task or the MCP tools you inherit, so the parent launches you only with host evidence that those are blocked");
  });

  test("direct start: every installed fixer holds the sentence that points a task without a diagnose-only report or a yes to the two starts, and a copy without it is named by file", () => {
    for (const host of HOSTS) {
      const s = detachedProject(host);
      expect({ host, missing: directStartMissing(s.project, host) }).toEqual({ host, missing: [] });
      expect(fetches(s)).toEqual([]);
    }
    const s = detachedProject("opencode");
    const path = wrapperPath(s.project, "opencode", "bug-fixer");
    const text = readFileSync(path, "utf8");
    expect(text).toContain(DIRECT_START);
    writeFileSync(path, text.replace(DIRECT_START, ""));
    expect(directStartMissing(s.project, "opencode")).toEqual([".opencode/agents/bug-fixer.md"]);
    expect(fetches(s)).toEqual([]);
  });

  const INITIAL_DENY = '  - action: "*"\n    resource: "*"\n    effect: deny\n';
  const SUBAGENT_DENY = '  - action: subagent\n    resource: "*"\n    effect: deny\n';
  const SKILL_DENY = '  - action: skill\n    resource: "*"\n    effect: deny\n';
  const FIX_BUG_ALLOW = '  - action: skill\n    resource: "fix-bug"\n    effect: allow\n';
  const EDIT_ALLOW = '  - action: edit\n    resource: "*"\n    effect: allow\n';
  const NO_LAUNCH_SENTENCE = `${CURSOR_NO_LAUNCH}: this agent launches no agent. `;
  /** One broken package: the wrapper, the change to its installed copy, and the break its check must name. */
  const BREAKS: { name: string; host: Host; persona: Persona; change: (text: string) => string; names: string }[] = [
    { name: "OpenCode fixer without its initial deny", host: "opencode", persona: "bug-fixer", change: (t) => t.replace(INITIAL_DENY, ""), names: "the initial deny on every action" },
    {
      name: "OpenCode reviewer whose initial rule allows",
      host: "opencode",
      persona: "bug-fix-reviewer",
      change: (t) => t.replace(INITIAL_DENY, INITIAL_DENY.replace("deny", "allow")),
      names: "the initial deny on every action",
    },
    {
      name: "OpenCode fixer with its skill exceptions in the other order",
      host: "opencode",
      persona: "bug-fixer",
      change: (t) => t.replace(SKILL_DENY + FIX_BUG_ALLOW, FIX_BUG_ALLOW + SKILL_DENY),
      names: "skill fix-bug is deny, not allow",
    },
    { name: "OpenCode fixer whose edit grant denies", host: "opencode", persona: "bug-fixer", change: (t) => t.replace(EDIT_ALLOW, EDIT_ALLOW.replace("allow", "deny")), names: "edit src/paging.js is deny, not allow" },
    { name: "OpenCode fixer that may launch", host: "opencode", persona: "bug-fixer", change: (t) => t.replace(SUBAGENT_DENY, SUBAGENT_DENY.replace("deny", "allow")), names: "the explicit subagent deny" },
    {
      name: "OpenCode reviewer that may launch",
      host: "opencode",
      persona: "bug-fix-reviewer",
      change: (t) => t.replace(SUBAGENT_DENY, SUBAGENT_DENY.replace("deny", "allow")),
      names: "the explicit subagent deny",
    },
    { name: "OpenCode reviewer with a late write allow", host: "opencode", persona: "bug-fix-reviewer", change: (t) => t.replace("\n---\n\n", `\n${EDIT_ALLOW}---\n\n`), names: "an extra grant: edit * allow" },
    {
      name: "OpenCode reviewer without its review skill",
      host: "opencode",
      persona: "bug-fix-reviewer",
      change: (t) => t.replace('  - action: skill\n    resource: "bug-fix-review"\n    effect: allow\n', ""),
      names: "skill bug-fix-review is deny, not allow",
    },
    { name: "Grok Build fixer without its no-launch instruction", host: "cursor", persona: "bug-fixer", change: (t) => t.replace(NO_LAUNCH_SENTENCE, ""), names: "the no-launch instruction" },
    { name: "Grok Build reviewer without its no-launch instruction", host: "cursor", persona: "bug-fix-reviewer", change: (t) => t.replace(NO_LAUNCH_SENTENCE, ""), names: "the no-launch instruction" },
    { name: "Grok Build reviewer marked readonly: false", host: "cursor", persona: "bug-fix-reviewer", change: (t) => t.replace("readonly: true\n", "readonly: false\n"), names: "readonly true, not false" },
    { name: "Claude Code fixer with Agent", host: "claude-code", persona: "bug-fixer", change: (t) => t.replace(", Skill\n", ", Skill, Agent\n"), names: "a tools list without Agent" },
    { name: "Claude Code reviewer with Bash", host: "claude-code", persona: "bug-fix-reviewer", change: (t) => t.replace("tools: Read\n", "tools: Read, Bash\n"), names: "read-only tools, not Read, Bash" },
    { name: "Claude Code reviewer without its review skill preload", host: "claude-code", persona: "bug-fix-reviewer", change: (t) => t.replace("skills: [bug-fix-review]\n", ""), names: "the bug-fix-review preload" },
  ];

  test("failure: each broken package is named by its check, with no live call", () => {
    for (const b of BREAKS) {
      const s = detachedProject(b.host);
      const path = wrapperPath(s.project, b.host, b.persona);
      const text = readFileSync(path, "utf8");
      const changed = b.change(text);
      expect({ name: b.name, changed: changed !== text }).toEqual({ name: b.name, changed: true });
      writeFileSync(path, changed);
      const breaks = packageBreaks(s.project, b.host, b.persona);
      expect({ name: b.name, named: breaks.includes(b.names), breaks }).toEqual({ name: b.name, named: true, breaks });
      expect(fetches(s)).toEqual([]);
    }
    // Omit the review skill: a project with the fix-bug package alone. Only the reviewer breaks, in every host.
    for (const host of HOSTS) {
      const s = detachedProject(host, [OWN_SKILL["bug-fixer"]]);
      expect({ host, reviewer: packageBreaks(s.project, host, "bug-fix-reviewer"), fixer: packageBreaks(s.project, host, "bug-fixer") }).toEqual({
        host,
        reviewer: ["the bug-fix-review skill package"],
        fixer: [],
      });
      expect(fetches(s)).toEqual([]);
    }
  });
});

/* ── the parent's launch check on Grok Build ───────────────────────────────────── */

describe("fix-bug parent on Grok Build: the launch check in the installed Workflow", () => {
  test("boundary admission Grok Build reviewer uses one binding per proposal, including after refusal", () => {
    const { project } = detachedProject("cursor");
    const spy: Spy = { launched: [] };
    const checked: { binding: Turn; source: string; skillSha256: string }[] = [];
    const policy: Turn[] = [];
    const readInputs: typeof installedInputs = (project, turn, step) => {
      const inputs = installedInputs(project, turn, step);
      if (!("missing" in inputs)) checked.push({ binding: { ...turn }, source: inputs.source, skillSha256: sha256(inputs.skill) });
      return inputs;
    };
    const evidence: CursorPolicy = (turn) => {
      policy.push({ ...turn });
      return policy.length === 1 ? undefined : boundCursor(REVIEWER_POLICY)(turn);
    };
    const role = "bug-fix-reviewer";
    const first = cursorLaunch(project, role, evidence, spy, readInputs);
    expect(first).toBe(`FIX-BUG: INCOMPLETE (${role}: ${NO_POLICY})`);
    expect(spy.launched).toHaveLength(0);
    const next = cursorLaunch(project, role, evidence, spy, readInputs);
    expect(next).toBeNull();
    expect(checked.map(({ binding }) => binding)).toEqual(policy);
    expect(policy).toEqual(
      [1, 2].map((invocation) => ({
        host: "cursor",
        project,
        mode: "subagent",
        role,
        session: `reviewer-${invocation}`,
        invocation,
      })),
    );
    expect(checked.map(({ source }) => source)).toEqual(["project", "project"]);
    expect(spy.launched).toEqual([{ persona: role, sha256: sha256(source("cursor", role)), skillSha256: checked[1].skillSha256 }]);
    if (process.env.BUG_FIX_ADMISSION_TRACE === "1") {
      const safeTurn = (turn: Turn) => ({ ...turn, project: turn.project === project ? "detached project" : "unexpected" });
      console.log(
        "Grok Build reviewer:",
        JSON.stringify({
          inputs: checked.map(({ binding, source }) => ({ binding: safeTurn(binding), source })),
          policy: policy.map(safeTurn),
          launches: [0, spy.launched.length],
          owner: first,
        }),
      );
    }
  });

  test.each(PERSONAS)("boundary admission Grok Build %s refuses policy from a proposal that never launched", (role) => {
    const { project } = detachedProject("cursor");
    const spy: Spy = { launched: [] };
    let prior: CursorProof | undefined;
    const stopped = cursorLaunch(
      project,
      role,
      (turn) => {
        prior = boundCursor(role === "bug-fixer" ? FIXER_POLICY : REVIEWER_POLICY)(turn);
        return undefined;
      },
      spy,
    );
    expect(stopped).toBe(`FIX-BUG: INCOMPLETE (${role}: ${NO_POLICY})`);
    const replay = cursorLaunch(project, role, () => prior, spy);
    expect(replay).toBe(`FIX-BUG: INCOMPLETE (${role}: effective restrictions bound to this turn)`);
    expect(spy.launched).toEqual([]);
    if (process.env.BUG_FIX_ADMISSION_TRACE === "1") console.log("Grok Build replay:", JSON.stringify({ role, replay, launches: spy.launched.length }));
  });

  test.each(PERSONAS)("closure D19 Grok Build %s empty definition", (persona) => {
    const s = detachedProject("cursor");
    writeFileSync(wrapperPath(s.project, "cursor", persona), "");
    const spy: Spy = { launched: [] };
    const message = cursorLaunch(s.project, persona, boundCursor(persona === "bug-fixer" ? FIXER_POLICY : REVIEWER_POLICY), spy);
    expect({ message, launched: spy.launched }).toEqual({
      message: `FIX-BUG: INCOMPLETE (${persona}: empty installed definition)`,
      launched: [],
    });
  });

  test("closure D19 Grok Build valid package cannot reuse a previous launch policy", () => {
    const s = detachedProject("cursor");
    const spy: Spy = { launched: [] };
    let proof: CursorProof | undefined;
    const evidence: CursorPolicy = (turn) => (proof ??= boundCursor(REVIEWER_POLICY)(turn));
    expect(cursorLaunch(s.project, "bug-fix-reviewer", evidence, spy)).toBeNull();
    expect(cursorLaunch(s.project, "bug-fix-reviewer", evidence, spy)).toBe("FIX-BUG: INCOMPLETE (bug-fix-reviewer: effective restrictions bound to this turn)");
    expect(spy.launched).toHaveLength(1);
    expect(fetches(s)).toEqual([]);
  });

  test("the installed Workflow requires a launch block for each child, and read-only tools for the reviewer", () => {
    const s = detachedProject("cursor");
    const workflow = readFileSync(workflowPath(s.project), "utf8");
    expect(cursorRequirements(workflow, "bug-fixer")).toEqual([FIXER_TASK]);
    expect(cursorRequirements(workflow, "bug-fix-reviewer")).toEqual(["Task blocked", "no mutating MCP tool", "no unrestricted shell", "the child holds only known read-only capabilities", FIXER_TASK]);
  });

  test("happy: with Task blocked for each Grok Build child and read-only reviewer tools, the parent launches each role once, with the installed wrapper", () => {
    const s = detachedProject("cursor");
    const spy: Spy = { launched: [] };
    expect(cursorLaunch(s.project, "bug-fixer", boundCursor(FIXER_POLICY), spy)).toBeNull();
    expect(cursorLaunch(s.project, "bug-fix-reviewer", boundCursor(REVIEWER_POLICY), spy)).toBeNull();
    expect(spy.launched).toEqual(
      PERSONAS.map((persona) => ({
        persona,
        sha256: sha256(source("cursor", persona)),
        skillSha256: sha256(readFileSync(join(s.project, SKILLS_DIR.cursor, OWN_SKILL[persona], "SKILL.md"))),
      })),
    );
    expect(fetches(s)).toEqual([]);
  });

  test("failure: Task allowed for either Grok Build child, a reviewer MCP tool, shell, or edit, or no policy: INCOMPLETE names the restriction, and no child launches", () => {
    const s = detachedProject("cursor");
    const digests = (): string[] => PERSONAS.map((p) => sha256(readFileSync(wrapperPath(s.project, "cursor", p))));
    const before = digests();
    expect(before).toEqual(PERSONAS.map((p) => sha256(source("cursor", p))));
    // The reviewer's installed file says readonly: true and forbids MCP tools; without a policy from the host, that is not evidence.
    expect(installedTop(s.project, "cursor", "bug-fix-reviewer").readonly).toBe("true");
    for (const c of LAUNCH_CASES.filter((launch) => launch.missing !== null)) {
      const spy: Spy = { launched: [] };
      const message = cursorLaunch(s.project, c.persona, boundCursor(c.policy), spy);
      expect({ case: c.name, message, launched: spy.launched }).toEqual({ case: c.name, message: `FIX-BUG: INCOMPLETE (${c.persona}: ${c.missing})`, launched: [] });
    }
    // The same wrapper bytes: only the policy decided, and the policies that show every restriction still launch.
    expect(digests()).toEqual(before);
    expect(launchDifferences(s.project)).toEqual([]);
    expect(fetches(s)).toEqual([]);
  });

  test("a Workflow copy without the parent's policy check fails the launch check", () => {
    const shipped = detachedProject("cursor");
    const workflow = readFileSync(workflowPath(shipped.project), "utf8");
    expect(launchDifferences(shipped.project)).toEqual([]);
    const labels = Object.values(CHECK_STEP);
    const copies: [string, string][] = [
      ["the Grok Build evidence sentence removed from both check steps", withoutCursorEvidence(workflow, labels)],
      ["both check steps removed", withoutSteps(workflow, labels)],
    ];
    // The first copy keeps every step, and the OpenCode and Claude Code checks in both check steps.
    const kept = parentSteps(copies[0][1]);
    expect([...kept.keys()]).toEqual([...parentSteps(workflow).keys()]);
    for (const persona of PERSONAS) {
      const label = CHECK_STEP[persona];
      const step = kept.get(label) ?? "";
      const cursor = cursorRequirements(copies[0][1], persona).length > 0;
      expect({ label, opencode: step.includes("In OpenCode"), claude: step.includes("In Claude Code"), cursor }).toEqual({
        label,
        opencode: true,
        claude: true,
        cursor: false,
      });
    }
    expect([...parentSteps(copies[1][1]).keys()]).toEqual([...parentSteps(workflow).keys()].filter((label) => !labels.includes(label)));
    const unsafe = LAUNCH_CASES.filter((c) => c.missing !== null).map((c) => c.name);
    for (const [name, copy] of copies) {
      const s = detachedProject("cursor");
      writeFileSync(workflowPath(s.project), copy);
      for (const persona of PERSONAS) expect(readFileSync(wrapperPath(s.project, "cursor", persona)).equals(source("cursor", persona))).toBe(true);
      const differences = launchDifferences(s.project);
      // Every unsafe case now launches its child.
      expect({ name, failing: differences.map((line) => line.slice(0, line.indexOf(":"))) }).toEqual({ name, failing: unsafe });
      expect({ name, launched: differences.every((line) => line.includes(": launched ")) }).toEqual({ name, launched: true });
      expect(fetches(s)).toEqual([]);
    }
  });
});
