/**
 * Cross-host capability matrix for the six planning personas, per D6. This
 * goes beyond the catalogue validator's generic AGENT_WRAPPERS shape check: it
 * asserts the actual semantics each host needs — OpenCode mode and effective
 * delegation, Claude Code's question-routing and subagent-restriction text,
 * and Grok Build's readonly flag and depth-limit fallback. The last describe
 * checks every directory under `agents/`, planning or not, against the Launch
 * table: its OpenCode mode and the exact set of agents it may launch. It also
 * checks the copy of that table in `docs/personas.md` against the same rows.
 *
 * The OpenCode rules are read with the agent-permissions `effect` module, which
 * matches the action and the resource of each rule in order. The first
 * describe checks that matcher itself.
 */
import { describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AGENT_WRAPPERS, parseFrontmatter } from "../catalogue/validate.ts";
import { effect, OPENCODE_BASE_POLICY, patternMatches, type Rule } from "./effect.ts";

const repo = join(import.meta.dir, "..", "..");

const PERSONAS = ["plan-writer", "plan-reviewer", "plan-scout", "plan-builder", "plan-loop", "plan-result-reviewer"] as const;
type Persona = (typeof PERSONAS)[number];

// D6's table, restated as test fixtures: the OpenCode mode and the exact set
// of agents each planning persona may launch as a subagent.
const EXPECTED_MODE: Record<Persona, string> = {
  "plan-writer": "all",
  "plan-reviewer": "all",
  "plan-scout": "subagent",
  "plan-builder": "all",
  "plan-loop": "primary",
  "plan-result-reviewer": "subagent",
};

const EXPECTED_DELEGATES: Record<Persona, readonly string[]> = {
  "plan-writer": ["plan-scout", "plan-researcher"],
  "plan-reviewer": ["plan-scout"],
  "plan-scout": [],
  "plan-builder": ["plan-builder", "plan-result-reviewer", "plan-writer", "plan-reviewer"],
  "plan-loop": ["plan-writer", "plan-reviewer"],
  "plan-result-reviewer": ["plan-scout"],
};

// The Launch table: for each directory under agents/, its OpenCode mode and
// the exact set of agents it may launch. The six planning rows are the
// fixtures above; bugfix-loop launches only bug-fixer and bug-fix-reviewer;
// bug-fixer, bug-fix-reviewer, quality-engineer, tech-writer, ui-engineer,
// plan-researcher, and product-analyst launch no agent, and only
// plan-writer's row launches plan-researcher.
type LaunchRow = { mode: string; launches: readonly string[] };

const LAUNCH_TABLE: ReadonlyMap<string, LaunchRow> = new Map<string, LaunchRow>([
  ...PERSONAS.map((persona): [string, LaunchRow] => [persona, { mode: EXPECTED_MODE[persona], launches: EXPECTED_DELEGATES[persona] }]),
  ["bug-fixer", { mode: "subagent", launches: [] }],
  ["bug-fix-reviewer", { mode: "subagent", launches: [] }],
  ["bugfix-loop", { mode: "primary", launches: ["bug-fixer", "bug-fix-reviewer"] }],
  ["quality-engineer", { mode: "all", launches: [] }],
  ["tech-writer", { mode: "subagent", launches: [] }],
  ["ui-engineer", { mode: "subagent", launches: [] }],
  ["plan-researcher", { mode: "all", launches: [] }],
  ["product-analyst", { mode: "all", launches: [] }],
]);

function readWrapper(persona: string, file: string): string {
  return readFileSync(join(repo, "agents", persona, file), "utf8");
}

function frontmatterOf(persona: string, file: string) {
  const text = readWrapper(persona, file);
  const fm = parseFrontmatter(text.split(/\r?\n/), { permissionList: file === "opencode.md" });
  expect({ persona, file, problems: fm.problems }).toEqual({ persona, file, problems: [] });
  return fm;
}

/** Lists the agent directories under `agentsRoot`, sorted. Like the catalogue
 * validator, it counts every entry that is a directory as a persona. */
function listAgentDirs(agentsRoot: string): string[] {
  return readdirSync(agentsRoot)
    .filter((name) => statSync(join(agentsRoot, name), { throwIfNoEntry: false })?.isDirectory() === true)
    .sort();
}

/** Checks the OpenCode file of one agent directory under `agentsRoot` against
 * its Launch table row, and returns each difference as a line that names the
 * agent; an empty list means it matches. "mode" compares the mode. "launch"
 * wants a first `subagent` rule that denies "*", allow for each agent in the
 * row, and deny for every other agent directory or row and for "general", a
 * name no row lists. A directory without a row gets one line that says so,
 * for either part. */
function launchTableDifferences(agentsRoot: string, persona: string, part: "mode" | "launch"): string[] {
  const row = LAUNCH_TABLE.get(persona);
  if (row === undefined) return [`${persona}: no Launch table row`];
  const text = readFileSync(join(agentsRoot, persona, "opencode.md"), "utf8");
  const fm = parseFrontmatter(text.split(/\r?\n/), { permissionList: true });
  if (fm.problems.length > 0) return fm.problems.map((p) => `${persona}: opencode.md line ${p.line}: ${p.message}`);
  if (part === "mode") return fm.top.mode === row.mode ? [] : [`${persona}: mode is ${fm.top.mode ?? "unset"}, not ${row.mode}`];
  const differences: string[] = [];
  const first = fm.permissions.find((r) => r.action === "subagent");
  if (first?.resource !== "*" || first.effect !== "deny") {
    differences.push(`${persona}: the first subagent rule is not a deny on "*"`);
  }
  const names = new Set([...row.launches, ...listAgentDirs(agentsRoot), ...LAUNCH_TABLE.keys(), "general"]);
  for (const name of names) {
    const expected = row.launches.includes(name) ? "allow" : "deny";
    const actual = effect(fm.permissions, "subagent", name);
    if (actual !== expected) differences.push(`${persona}: subagent ${name} is ${actual}, not ${expected}`);
  }
  return differences;
}

/** Writes a launch set for comparison: its names sorted, or "none" when it is
 * empty. */
function launchList(names: readonly string[]): string {
  return names.length === 0 ? "none" : [...names].sort().join(", ");
}

/** Splits a markdown table line into its trimmed cells, without backticks. */
function tableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim().replaceAll("`", ""));
}

/** Reads the `docs/personas.md` table under `## Which agent to start` whose first header
 * cell is "Agent", and compares it with the Launch table: one row per agent,
 * the OpenCode mode, "yes" in the picker exactly for `primary` and `all`, and
 * the launch set in any order, "none" meaning empty. Returns each difference
 * as a line that names the agent; an empty list means they match. A missing
 * heading, table, column, or row is a difference too. */
function docsLaunchTableDifferences(personas: string): string[] {
  const lines = personas.split(/\r?\n/);
  const start = lines.indexOf("## Which agent to start");
  if (start === -1) return ["docs/personas.md: no ## Which agent to start heading"];
  const end = lines.findIndex((line, i) => i > start && /^#{1,3} /.test(line));
  const section = lines.slice(start + 1, end === -1 ? lines.length : end);
  const header = section.findIndex((line) => line.startsWith("|") && tableCells(line)[0] === "Agent");
  if (header === -1) return ["docs/personas.md: no Agent table under ## Which agent to start"];
  const columns = tableCells(section[header] ?? "");
  const agentAt = columns.indexOf("Agent");
  const modeAt = columns.indexOf("OpenCode mode");
  const pickerAt = columns.indexOf("In the picker");
  const launchAt = columns.indexOf("May launch");
  if (modeAt === -1 || pickerAt === -1 || launchAt === -1) return [`docs/personas.md: the Agent table's columns are ${columns.join(", ")}`];
  // The rows run from below the separator line to the first line that is not
  // a table line.
  const below = section.slice(header + 2);
  const stop = below.findIndex((line) => !line.startsWith("|"));
  const differences: string[] = [];
  const seen = new Set<string>();
  for (const line of stop === -1 ? below : below.slice(0, stop)) {
    const cells = tableCells(line);
    const agent = cells[agentAt] ?? "";
    const row = LAUNCH_TABLE.get(agent);
    if (row === undefined || seen.has(agent)) {
      differences.push(`${agent}: ${row === undefined ? "no tested row" : "listed twice"}`);
      continue;
    }
    seen.add(agent);
    const mode = cells[modeAt] ?? "";
    if (mode !== row.mode) differences.push(`${agent}: docs/personas.md mode is ${mode}, not ${row.mode}`);
    const picker = cells[pickerAt] ?? "";
    const inPicker = row.mode === "primary" || row.mode === "all" ? "yes" : "no";
    if (picker !== inPicker) differences.push(`${agent}: docs/personas.md picker is ${picker}, not ${inPicker}`);
    const cell = cells[launchAt] ?? "";
    const launches = launchList(cell === "none" ? [] : cell.split(",").map((name) => name.trim()));
    const expected = launchList(row.launches);
    if (launches !== expected) differences.push(`${agent}: docs/personas.md launches ${launches}, not ${expected}`);
  }
  for (const agent of LAUNCH_TABLE.keys()) {
    if (!seen.has(agent)) differences.push(`${agent}: no docs/personas.md row`);
  }
  return differences;
}

describe("permission matcher: action and resource, in order", () => {
  const rule = (action: string, resource: string, effectName: string): Rule => ({ action, resource, effect: effectName });

  test("a rule matches only when both patterns match the whole value", () => {
    expect(patternMatches("plan-scout", "plan-scout")).toBe(true);
    expect(patternMatches("plan", "plan-scout")).toBe(false);
    expect(patternMatches("plan*", "plan-scout")).toBe(true);
    expect(patternMatches("docs/plans/*", "docs/plans/a/b.md")).toBe(true);
    expect(patternMatches("?dit", "edit")).toBe(true);
    expect(patternMatches("?dit", "credit")).toBe(false);
    expect(patternMatches("a.b", "axb")).toBe(false);
    const rules = [rule("skill", "plan*", "deny")];
    expect(effect(rules, "skill", "plan-writer")).toBe("deny");
    // The action is matched as a whole value too: "skill" is not "skills".
    expect(effect(rules, "skills", "plan-writer")).toBe("allow");
  });

  test("a wildcard action matches every action, and a later exact rule overrides it", () => {
    const rules = [rule("*", "*", "deny"), rule("read", "*", "allow")];
    for (const action of ["edit", "shell", "subagent", "webfetch", "execute", "linear_save_issue"]) {
      expect({ action, effect: effect(rules, action, "anything") }).toEqual({ action, effect: "deny" });
    }
    expect(effect(rules, "read", "src/app.ts")).toBe("allow");
    // Order decides: the same two rules the other way round deny the read.
    expect(effect([...rules].reverse(), "read", "src/app.ts")).toBe("deny");
  });

  test("the agent's rules follow the base policy and any earlier grant", () => {
    // With no rule of its own, an agent keeps the base policy, whose first
    // rule allows every action on every resource.
    expect(OPENCODE_BASE_POLICY[0]).toEqual(rule("*", "*", "allow"));
    expect(effect([], "edit", "src/app.ts")).toBe("allow");
    expect(effect([], "read", ".env")).toBe("ask");
    expect(effect([], "read", "config/.env.example")).toBe("allow");
    // A global grant comes before the agent's rules, so a later deny wins.
    const grant = [rule("synthetic_ticket_update", "*", "allow")];
    expect(effect([], "synthetic_ticket_update", "*", grant)).toBe("allow");
    expect(effect([rule("*", "*", "deny")], "synthetic_ticket_update", "*", grant)).toBe("deny");
  });

  test('a shell pattern ending in " *" also matches the command without arguments', () => {
    const rules = [rule("shell", "*", "ask"), rule("shell", "git status *", "allow")];
    expect(effect(rules, "shell", "git status")).toBe("allow");
    expect(effect(rules, "shell", "git status --short")).toBe("allow");
    expect(effect(rules, "shell", "git statusx")).toBe("ask");
    // Only shell has that rule.
    expect(effect([rule("edit", "*", "deny"), rule("edit", "docs *", "allow")], "edit", "docs")).toBe("deny");
  });
});

describe("planning agents: OpenCode mode and delegation", () => {
  for (const persona of PERSONAS) {
    test(`${persona}/opencode.md has mode: ${EXPECTED_MODE[persona]}`, () => {
      const fm = frontmatterOf(persona, "opencode.md");
      expect(fm.top.mode).toBe(EXPECTED_MODE[persona]);
    });

    test(`${persona}/opencode.md model uses provider/model[#variant] syntax, with no separate reasoningEffort`, () => {
      const fm = frontmatterOf(persona, "opencode.md");
      expect(fm.top.model).toMatch(/^[a-z0-9.-]+\/[a-z0-9.-]+(#[a-z0-9]+)?$/);
      expect("reasoningEffort" in fm.top).toBe(false);
    });

    test(`${persona}/opencode.md delegates exactly to ${JSON.stringify(EXPECTED_DELEGATES[persona])}`, () => {
      const fm = frontmatterOf(persona, "opencode.md");
      const denyAll = effect(fm.permissions, "subagent", "*");
      expect({ persona, denyAll }).toEqual({ persona, denyAll: "deny" });
      for (const other of PERSONAS) {
        const allowed = effect(fm.permissions, "subagent", other) === "allow";
        const shouldAllow = EXPECTED_DELEGATES[persona].includes(other);
        expect({ persona, other, allowed }).toEqual({ persona, other, allowed: shouldAllow });
      }
      // No rule grants "subagent" on "*": the repository parser rejects a bare
      // wildcard action anyway, and an ungated allow would defeat every
      // per-persona restriction the loop above just checked.
      const wildcardAllow = fm.permissions.some((r) => r.action === "subagent" && r.resource === "*" && r.effect === "allow");
      expect(wildcardAllow).toBe(false);
    });

    test(`${persona}/opencode.md skill permission allows only its own skill`, () => {
      const fm = frontmatterOf(persona, "opencode.md");
      expect(effect(fm.permissions, "skill", "*")).toBe("deny");
      const ownSkillResource = persona === "plan-result-reviewer" ? "plan-result-review" : persona === "plan-reviewer" ? "plan-review" : persona;
      expect(effect(fm.permissions, "skill", ownSkillResource)).toBe("allow");
    });
  }

  test("plan-scout has no write, shell, or delegation capability", () => {
    const fm = frontmatterOf("plan-scout", "opencode.md");
    expect(effect(fm.permissions, "edit", "*")).toBe("deny");
    expect(effect(fm.permissions, "shell", "*")).toBe("deny");
    expect(effect(fm.permissions, "subagent", "*")).toBe("deny");
    expect(effect(fm.permissions, "question", "*")).toBe("deny");
  });

  test("plan-writer and plan-reviewer restrict native edits to docs/plans/*", () => {
    for (const persona of ["plan-writer", "plan-reviewer"] as const) {
      const fm = frontmatterOf(persona, "opencode.md");
      expect(effect(fm.permissions, "edit", "*")).toBe("deny");
      expect(effect(fm.permissions, "edit", "docs/plans/*")).toBe("allow");
    }
  });

  test("plan-builder allows native edits anywhere (it implements the plan, not just the plan file)", () => {
    const fm = frontmatterOf("plan-builder", "opencode.md");
    expect(effect(fm.permissions, "edit", "*")).toBe("allow");
  });

  test("plan-builder may run record-receipt.ts, and its Claude Code and Grok Build personas name it", () => {
    const fm = frontmatterOf("plan-builder", "opencode.md");
    expect(effect(fm.permissions, "shell", "bun */record-receipt.ts *")).toBe("allow");
    for (const file of ["claude-code.md", "grok-build.md"]) {
      expect({ file, names: readWrapper("plan-builder", file).includes("`record-receipt.ts`") }).toEqual({ file, names: true });
    }
  });

  test("plan-builder's rules leave both wave scripts at ask, and each wrapper body names them", () => {
    // The slot script can run the project's setup and both write worktrees or
    // commits, so no shell rule may allow them; the host's ask covers them.
    const fm = frontmatterOf("plan-builder", "opencode.md");
    const commands = [
      "bun .agents/skills/plan-builder/scripts/wave-slots.ts prepare docs/plans/x/x.md --count 2 --root .",
      "bun .agents/skills/plan-builder/scripts/wave-slots.ts cleanup docs/plans/x/x.md --root .",
      "bun .agents/skills/plan-builder/scripts/merge-wave.ts docs/plans/x/x.md --todos T1,T2 --root .",
      "bun .agents/skills/plan-builder/scripts/merge-wave.ts docs/plans/x/x.md --todos T1 --root . --confirmed",
    ];
    for (const command of commands) {
      expect({ command, effect: effect(fm.permissions, "shell", command) }).toEqual({ command, effect: "ask" });
    }
    // A rule that allowed them would be found.
    const widened = [...fm.permissions, { action: "shell", resource: "bun */merge-wave.ts *", effect: "allow" }];
    expect(effect(widened, "shell", commands[2])).toBe("allow");
    for (const file of AGENT_WRAPPERS) {
      const body = readWrapper("plan-builder", file);
      const names = body.includes("`wave-slots.ts`") && body.includes("`merge-wave.ts`");
      expect({ file, names }).toEqual({ file, names: true });
    }
  });

  test("plan-builder child launches no agent: each file states it", () => {
    // OpenCode's rules are per agent and cannot tell the coordinator from its
    // child, and a host may allow deeper launches, so the prompt holds the
    // rule: as the agent's own, not as a claim about the host.
    for (const file of AGENT_WRAPPERS) {
      const body = readWrapper("plan-builder", file);
      const states = body.includes("A child launches no agent");
      const hostClaim = body.includes("cannot launch children");
      expect({ file, states, hostClaim }).toEqual({ file, states: true, hostClaim: false });
    }
  });

  test("plan-loop never edits natively", () => {
    const fm = frontmatterOf("plan-loop", "opencode.md");
    expect(effect(fm.permissions, "edit", "*")).toBe("deny");
  });

  test("a wrapper with a broad shell:ask rule states it is not a filesystem sandbox", () => {
    for (const persona of PERSONAS) {
      const fm = frontmatterOf(persona, "opencode.md");
      if (effect(fm.permissions, "shell", "*") !== "ask") continue;
      const body = readWrapper(persona, "opencode.md");
      expect({ persona, hasSandboxCaveat: body.includes("not a filesystem sandbox") }).toEqual({ persona, hasSandboxCaveat: true });
    }
  });
});

describe("planning agents: Claude Code question routing and subagent restriction", () => {
  for (const persona of PERSONAS) {
    test(`${persona}/claude-code.md never lists a Question tool (Claude Code has none)`, () => {
      const fm = frontmatterOf(persona, "claude-code.md");
      const tools = (fm.top.tools ?? "").split(",").map((t) => t.trim());
      expect(tools).not.toContain("Question");
    });

    test(`${persona}/claude-code.md routes an owner question to the parent, never asks directly`, () => {
      const body = readWrapper(persona, "claude-code.md");
      const routesQuestion = /cannot ask (the owner|the user)/.test(body);
      expect({ persona, routesQuestion }).toEqual({ persona, routesQuestion: true });
    });

    test(`${persona} names every agent in its row`, () => {
      const expected = EXPECTED_DELEGATES[persona];
      // Claude Code and Grok Build hold the launch rule in the prompt only, so
      // every file names each agent its OpenCode rules allow.
      for (const file of AGENT_WRAPPERS) {
        const body = readWrapper(persona, file);
        const missing = expected.filter((other) => !body.includes(`\`${other}\``));
        expect({ persona, file, missing }).toEqual({ persona, file, missing: [] });
      }
      const body = readWrapper(persona, "claude-code.md");
      if (expected.length === 0) {
        expect(body.includes("Agent")).toBe(false);
        return;
      }
      // Claude Code enforces no subagent type list inside a subagent: the
      // wrapper's own prose must hold that restriction instead.
      expect(body.includes("does not enforce a subagent type list")).toBe(true);
    });
  }
});

describe("planning agents: Grok Build readonly and depth-limit fallback", () => {
  const EXPECTED_READONLY: Record<Persona, boolean> = {
    "plan-writer": false,
    "plan-reviewer": false,
    "plan-scout": true,
    "plan-builder": false,
    "plan-loop": true,
    "plan-result-reviewer": false,
  };

  for (const persona of PERSONAS) {
    test(`${persona}/grok-build.md readonly is ${EXPECTED_READONLY[persona]}`, () => {
      const fm = frontmatterOf(persona, "grok-build.md");
      expect(fm.top.readonly).toBe(String(EXPECTED_READONLY[persona]));
    });

    test(`${persona}/grok-build.md states the depth-limit fallback whenever it delegates`, () => {
      const body = readWrapper(persona, "grok-build.md");
      const delegates = EXPECTED_DELEGATES[persona].length > 0;
      expect({ persona, delegates, hasFallback: body.includes("third level") }).toEqual({ persona, delegates, hasFallback: delegates });
    });
  }
});

/** The `suggested-effort` in the metadata of a planning skill's SKILL.md. */
function suggestedEffort(skill: string): string | undefined {
  const lines = readFileSync(join(repo, "skills/planning", skill, "SKILL.md"), "utf8").split(/\r?\n/);
  return parseFrontmatter(lines).nested.metadata?.["suggested-effort"];
}

/** Compares the `effort:` line of the Claude Code file and the `[effort=…]`
 * suffix of the Grok Build file of one agent directory under `agentsRoot` with
 * `effort`. Returns one line per difference, naming the file; an empty list
 * means both match. The OpenCode variant is held by the effort test in the
 * planning contract test. */
function wrapperEffortDifferences(agentsRoot: string, persona: string, effort: string): string[] {
  const top = (file: string) => parseFrontmatter(readFileSync(join(agentsRoot, persona, file), "utf8").split(/\r?\n/)).top;
  const claude = top("claude-code.md").effort;
  const cursor = /\[effort=([a-z]+)\]$/.exec(top("grok-build.md").model ?? "")?.[1];
  const differences: string[] = [];
  if (claude !== effort) differences.push(`${persona}/claude-code.md: effort is ${claude ?? "none"}, not ${effort}`);
  if (cursor !== effort) differences.push(`${persona}/grok-build.md: effort is ${cursor ?? "none"}, not ${effort}`);
  return differences;
}

describe("plan-builder: the Claude Code and Grok Build effort", () => {
  const agentsRoot = join(repo, "agents");

  test("plan-builder's Claude Code and Grok Build files carry the skill's suggested effort", () => {
    const effort = "high";
    expect(suggestedEffort("plan-builder")).toBe(effort);
    expect(wrapperEffortDifferences(agentsRoot, "plan-builder", effort)).toEqual([]);
  });

  test("a Grok Build file that still says max is reported by name", () => {
    const root = mkdtempSync(join(tmpdir(), "planning-agents-effort-"));
    try {
      cpSync(join(agentsRoot, "plan-builder"), join(root, "plan-builder"), { recursive: true });
      const path = join(root, "plan-builder", "grok-build.md");
      const text = readFileSync(path, "utf8");
      const changed = text.replace("[effort=high]", "[effort=max]");
      expect(changed).not.toBe(text);
      writeFileSync(path, changed);
      expect(wrapperEffortDifferences(root, "plan-builder", "high")).toEqual(["plan-builder/grok-build.md: effort is max, not high"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("planning agents: mutation detection", () => {
  function withMutated<T>(persona: string, file: string, mutate: (text: string) => string, run: (dir: string) => T): T {
    const dir = mkdtempSync(join(tmpdir(), "planning-agents-mut-"));
    try {
      writeFileSync(join(dir, file), mutate(readWrapper(persona, file)));
      return run(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  test("a primary-only OpenCode writer fixture is detected", () => {
    withMutated(
      "plan-writer",
      "opencode.md",
      (t) => t.replace("mode: all", "mode: primary"),
      (dir) => {
        const fm = parseFrontmatter(readFileSync(join(dir, "opencode.md"), "utf8").split(/\r?\n/), { permissionList: true });
        expect(fm.top.mode).not.toBe("all");
      },
    );
  });

  test("a shell-denied reviewer fixture (no ask, no read-only allowlist) is detected as over-restricted", () => {
    withMutated(
      "plan-reviewer",
      "opencode.md",
      (t) => t.replace(/- action: shell\n\s*resource: "\*"\n\s*effect: ask/, '- action: shell\n    resource: "*"\n    effect: deny'),
      (dir) => {
        const fm = parseFrontmatter(readFileSync(join(dir, "opencode.md"), "utf8").split(/\r?\n/), { permissionList: true });
        expect(effect(fm.permissions, "shell", "*")).toBe("deny");
        // A reviewer that can never even ask to run a probe cannot satisfy D3's
        // "run the real integration path in a disposable fixture" requirement.
        expect(effect(fm.permissions, "shell", "*")).not.toBe("ask");
      },
    );
  });

  test("a claude-code wrapper missing the question-routing sentence is detected", () => {
    withMutated(
      "plan-writer",
      "claude-code.md",
      (t) => t.replace(/You cannot ask the owner a question here[^.]*\.\s*/, ""),
      (dir) => {
        const body = readFileSync(join(dir, "claude-code.md"), "utf8");
        expect(/cannot ask (the owner|the user)/.test(body)).toBe(false);
      },
    );
  });

  test("a cursor wrapper missing the depth-limit fallback is detected", () => {
    withMutated(
      "plan-loop",
      "grok-build.md",
      (t) => t.replace(/ A subagent launched by another subagent cannot launch a third level[^.]*\./, ""),
      (dir) => {
        const body = readFileSync(join(dir, "grok-build.md"), "utf8");
        expect(body.includes("third level")).toBe(false);
      },
    );
  });

  test("rule order: a deny on * after the allows denies the launch", () => {
    const denyAll = '  - action: subagent\n    resource: "*"\n    effect: deny\n';
    const lastAllow = '  - action: subagent\n    resource: "plan-reviewer"\n    effect: allow\n';
    withMutated(
      "plan-loop",
      "opencode.md",
      (t) => t.replace(denyAll, "").replace(lastAllow, lastAllow + denyAll),
      (dir) => {
        const fm = parseFrontmatter(readFileSync(join(dir, "opencode.md"), "utf8").split(/\r?\n/), { permissionList: true });
        expect(fm.problems).toEqual([]);
        // The copy really moved the deny: it is now the last subagent rule.
        const order = fm.permissions.filter((r) => r.action === "subagent").map((r) => `${r.resource} ${r.effect}`);
        expect(order).toEqual(["plan-writer allow", "plan-reviewer allow", "* deny"]);
        // OpenCode takes the last matching rule, so the later "*" deny wins.
        expect(effect(fm.permissions, "subagent", "plan-writer")).toBe("deny");
      },
    );
  });

  test("a plan-builder file without the plan-writer rule is detected", () => {
    const writerRule = '  - action: subagent\n    resource: "plan-writer"\n    effect: allow\n';
    withMutated(
      "plan-builder",
      "opencode.md",
      (t) => t.replace(writerRule, ""),
      (dir) => {
        const fm = parseFrontmatter(readFileSync(join(dir, "opencode.md"), "utf8").split(/\r?\n/), { permissionList: true });
        expect(fm.problems).toEqual([]);
        // The copy really lost that one rule.
        const order = fm.permissions.filter((r) => r.action === "subagent").map((r) => `${r.resource} ${r.effect}`);
        expect(order).toEqual(["* deny", "plan-builder allow", "plan-result-reviewer allow", "plan-reviewer allow"]);
        // The "*" deny now decides the writer, so the launch set misses an agent
        // of plan-builder's row, which the delegation test reports.
        expect(effect(fm.permissions, "subagent", "plan-writer")).toBe("deny");
        const launches: string[] = PERSONAS.filter((other) => effect(fm.permissions, "subagent", other) === "allow");
        const missing = EXPECTED_DELEGATES["plan-builder"].filter((other) => !launches.includes(other));
        expect(missing).toEqual(["plan-writer"]);
      },
    );
  });
});

/** Tools plan-loop's OpenCode file must refuse, each with a sample resource:
 * the web tools, Code Mode's `execute`, native edits, and one MCP tool. */
const PLAN_LOOP_DENIED: readonly (readonly [string, string])[] = [
  ["webfetch", "https://example.com/"],
  ["websearch", "offset bug"],
  ["execute", "*"],
  ["edit", "src/app.ts"],
  ["camofox_create_tab", "*"],
];

/** Checks plan-loop's OpenCode rules: the first rule denies every action on
 * every resource, and each tool of PLAN_LOOP_DENIED resolves to deny, even
 * after a global grant of that tool. Returns one line per difference; an
 * empty list means the rules hold. */
function planLoopDenyDifferences(rules: readonly Rule[]): string[] {
  const differences: string[] = [];
  const first = rules[0];
  if (first?.action !== "*" || first.resource !== "*" || first.effect !== "deny") differences.push("the first rule is not a deny on every action");
  const grant = PLAN_LOOP_DENIED.map(([action]) => ({ action, resource: "*", effect: "allow" }));
  for (const [action, resource] of PLAN_LOOP_DENIED) {
    const actual = effect(rules, action, resource, grant);
    if (actual !== "deny") differences.push(`${action} is ${actual}, not deny`);
  }
  return differences;
}

/** The rule every plan-loop wrapper body holds for a message that is neither
 * a plan nor a planning request. */
const PLAN_LOOP_HANDOFF_RULE = "A message that is neither a plan path nor a planning request goes to a `plan-writer` child word for word; never research, browse, or answer it yourself.";

describe("plan-loop: deny every tool first, and hand any other message to the writer", () => {
  const permissionsOf = (text: string) => parseFrontmatter(text.split(/\r?\n/), { permissionList: true });
  const bodyOf = (text: string) => text.slice(text.indexOf("\n---", 3) + 4);

  test("the first rule is the deny-all, and web, Code Mode, edit, and MCP tools resolve to deny", () => {
    const fm = frontmatterOf("plan-loop", "opencode.md");
    expect(fm.permissions[0]).toMatchObject({ action: "*", resource: "*", effect: "deny" });
    expect(planLoopDenyDifferences(fm.permissions)).toEqual([]);
    expect(effect(fm.permissions, "camofox_create_tab", "*")).toBe("deny");
  });

  test("the allows after it still hold, and the launch table is unchanged", () => {
    const fm = frontmatterOf("plan-loop", "opencode.md");
    for (const action of ["read", "grep", "glob", "question"]) {
      expect({ action, effect: effect(fm.permissions, action, "docs/plans/a.md") }).toEqual({ action, effect: "allow" });
    }
    expect(effect(fm.permissions, "skill", "plan-loop")).toBe("allow");
    expect(effect(fm.permissions, "skill", "plan-writer")).toBe("deny");
    for (const command of ["git status --short", "git log -1", "git rev-parse HEAD", "bun skills/plan-review/scripts/validate-plan.ts docs/plans/a/a.md --review"]) {
      expect({ command, effect: effect(fm.permissions, "shell", command) }).toEqual({ command, effect: "allow" });
    }
    expect(effect(fm.permissions, "shell", "rm -rf docs")).toBe("ask");
    // The explicit subagent deny on "*" still comes before the two launches.
    const order = fm.permissions.filter((r) => r.action === "subagent").map((r) => `${r.resource} ${r.effect}`);
    expect(order).toEqual(["* deny", "plan-writer allow", "plan-reviewer allow"]);
    expect(effect(fm.permissions, "subagent", "plan-writer")).toBe("allow");
    expect(effect(fm.permissions, "subagent", "plan-reviewer")).toBe("allow");
    expect(effect(fm.permissions, "subagent", "general")).toBe("deny");
    expect(launchTableDifferences(join(repo, "agents"), "plan-loop", "launch")).toEqual([]);
  });

  test("a copy without the first rule reports that the MCP action is not denied", () => {
    const text = readWrapper("plan-loop", "opencode.md");
    const firstRule = '  - action: "*"\n    resource: "*"\n    effect: deny\n';
    const changed = text.replace(firstRule, "");
    expect(changed).not.toBe(text);
    const fm = permissionsOf(changed);
    expect(fm.problems).toEqual([]);
    expect(planLoopDenyDifferences(fm.permissions)).toEqual(["the first rule is not a deny on every action", "webfetch is allow, not deny", "websearch is allow, not deny", "execute is allow, not deny", "edit is allow, not deny", "camofox_create_tab is allow, not deny"]);
  });

  test("the handoff reference and each wrapper body hold the word-for-word rule", () => {
    const handoff = readFileSync(join(repo, "skills/planning/plan-loop/references/handoff.md"), "utf8").replace(/\s+/g, " ");
    expect(handoff.includes("neither a plan path nor a planning request")).toBe(true);
    expect(handoff.includes("goes to a `plan-writer` child word for word")).toBe(true);
    expect(handoff.includes("never researches, browses, or answers it")).toBe(true);
    for (const file of AGENT_WRAPPERS) {
      const holds = bodyOf(readWrapper("plan-loop", file)).includes(PLAN_LOOP_HANDOFF_RULE);
      expect({ file, holds }).toEqual({ file, holds: true });
    }
  });
});

describe("every persona: mode and launch set", () => {
  const agentsRoot = join(repo, "agents");

  // One pair of tests per directory, not per row, so a new persona without a
  // row fails both by name instead of going unchecked.
  for (const persona of listAgentDirs(agentsRoot)) {
    test(`${persona}/opencode.md mode matches the Launch table`, () => {
      expect(launchTableDifferences(agentsRoot, persona, "mode")).toEqual([]);
    });

    test(`${persona}/opencode.md launch set matches the Launch table`, () => {
      expect(launchTableDifferences(agentsRoot, persona, "launch")).toEqual([]);
    });
  }

  test("a persona directory with no table row is reported", () => {
    const root = mkdtempSync(join(tmpdir(), "planning-agents-root-"));
    try {
      for (const persona of listAgentDirs(agentsRoot)) {
        cpSync(join(agentsRoot, persona), join(root, persona), { recursive: true });
      }
      // A complete persona under a new name: valid files, but no row.
      cpSync(join(agentsRoot, "plan-scout"), join(root, "new-persona"), { recursive: true });
      const listed = listAgentDirs(root);
      expect(listed).toEqual([...listAgentDirs(agentsRoot), "new-persona"].sort());
      // Each listed directory gets a mode test and a launch test. Only the new
      // one's report a missing row, and they name it.
      const noRow = listed.flatMap((persona) => [...launchTableDifferences(root, persona, "mode"), ...launchTableDifferences(root, persona, "launch")]).filter((line) => line.endsWith(": no Launch table row"));
      expect(noRow).toEqual(["new-persona: no Launch table row", "new-persona: no Launch table row"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the docs/personas.md launch table matches the tested rows", () => {
    const personas = readFileSync(join(repo, "docs", "personas.md"), "utf8");
    expect(docsLaunchTableDifferences(personas)).toEqual([]);
    // The comparison sees a wrong row: in a copy where ui-engineer may launch
    // plan-scout, the difference names that row.
    const changed = personas.replace("| ui-engineer | subagent | no | none |", "| ui-engineer | subagent | no | plan-scout |");
    expect(changed).not.toBe(personas);
    expect(docsLaunchTableDifferences(changed)).toEqual(["ui-engineer: docs/personas.md launches plan-scout, not none"]);
  });
});

describe("plan-researcher: web reading and one note under docs/plans/research/", () => {
  const agentsRoot = join(repo, "agents");

  test("the first rule denies every action, and only reading, the web, questions, its skill, and research notes are allowed", () => {
    const fm = frontmatterOf("plan-researcher", "opencode.md");
    expect(fm.permissions[0]).toMatchObject({ action: "*", resource: "*", effect: "deny" });
    for (const action of ["read", "grep", "glob", "webfetch", "websearch", "question"]) {
      expect({ action, effect: effect(fm.permissions, action, "*") }).toEqual({ action, effect: "allow" });
    }
    expect(effect(fm.permissions, "skill", "technical-research")).toBe("allow");
    expect(effect(fm.permissions, "skill", "research-note")).toBe("deny");
    expect(effect(fm.permissions, "skill", "plan-writer")).toBe("deny");
    for (const action of ["shell", "subagent", "execute", "camofox_create_tab"]) {
      expect({ action, effect: effect(fm.permissions, action, "*") }).toEqual({ action, effect: "deny" });
    }
    expect(effect(fm.permissions, "shell", "git status")).toBe("deny");
  });

  test("an edit resolves to allow under docs/plans/research/ and to deny anywhere else", () => {
    const fm = frontmatterOf("plan-researcher", "opencode.md");
    expect(effect(fm.permissions, "edit", "docs/plans/research/2026-12-14-acme-queue-retries.md")).toBe("allow");
    for (const path of ["docs/plans/x/x.md", "docs/plans/research", "docs/research/note.md", "src/app.ts", "README.md", "*"]) {
      expect({ path, effect: effect(fm.permissions, "edit", path) }).toEqual({ path, effect: "deny" });
    }
  });

  test("plan-writer may launch plan-researcher, and a copy where plan-reviewer may is reported by the launch table check", () => {
    expect(launchTableDifferences(agentsRoot, "plan-writer", "launch")).toEqual([]);
    expect(launchTableDifferences(agentsRoot, "plan-reviewer", "launch")).toEqual([]);
    const root = mkdtempSync(join(tmpdir(), "planning-agents-researcher-"));
    try {
      for (const persona of listAgentDirs(agentsRoot)) {
        cpSync(join(agentsRoot, persona), join(root, persona), { recursive: true });
      }
      const path = join(root, "plan-reviewer", "opencode.md");
      const text = readFileSync(path, "utf8");
      const scoutRule = '  - action: subagent\n    resource: "plan-scout"\n    effect: allow\n';
      const changed = text.replace(scoutRule, `${scoutRule}  - action: subagent\n    resource: "plan-researcher"\n    effect: allow\n`);
      expect(changed).not.toBe(text);
      writeFileSync(path, changed);
      expect(launchTableDifferences(root, "plan-reviewer", "launch")).toEqual(["plan-reviewer: subagent plan-researcher is allow, not deny"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("each researcher body sends only a child with no question to the early NOT WRITTEN reply", () => {
    for (const file of AGENT_WRAPPERS) {
      expect({ file, differences: researcherEarlyReplyDifferences(file, readWrapper("plan-researcher", file)) }).toEqual({ file, differences: [] });
    }
    const text = readWrapper("plan-researcher", "opencode.md");
    const limited = "you cannot ask the owner: run the Workflow for the questions you were given, and only when no question was given, reply with the skill's `NOT WRITTEN` line and stop.";
    const changed = text.replace(limited, "you cannot ask the owner: reply with the skill's `NOT WRITTEN` line and stop.");
    expect(changed).not.toBe(text);
    expect(researcherEarlyReplyDifferences("opencode.md", changed)).toEqual(["plan-researcher/opencode.md: a sentence sends a child to `NOT WRITTEN` without a missing question"]);
  });
});

/** The one path product-analyst may edit, and the backup path the skill retired. */
const PRODUCT_OVERVIEW = "docs/product-overview.md";
const RETIRED_BACKUP = "docs/product-overview.previous.md";

/** Paths next to the overview that an edit rule must never reach. */
const OVERVIEW_NEIGHBOURS: readonly string[] = [RETIRED_BACKUP, "docs/product-overview.md.bak", "docs/product-overview.mdx", "docs/product-overview", "docs/product-overview.md/x", "docs/product/intent.md", "docs/other.md", "product-overview.md", "README.md", "*"];

/** The skill's own checker command. product-analyst never runs it: the owner or the parent does. */
const CHECKER_COMMAND = 'bun --no-env-file --no-install ./scripts/validate-overview.ts draft --root "/work/kitshelf"';

/** Actions and resources that product-analyst's OpenCode rules must deny, the checker's command among them. */
const PRODUCT_ANALYST_DENIED: readonly (readonly [string, string])[] = [
  ["grep", "MARKER"],
  ["grep", "*"],
  ["read", ".env"],
  ["read", "config/.env.local"],
  ["read", ".env.example"],
  ["edit", "README.md"],
  ["edit", "src/app.ts"],
  ["edit", "docs/other.md"],
  ["edit", RETIRED_BACKUP],
  ["shell", "git status"],
  ["shell", CHECKER_COMMAND],
  ["bash", CHECKER_COMMAND],
  ["execute", "*"],
  ["webfetch", "*"],
  ["skill", "plan-writer"],
  ["subagent", "plan-scout"],
  ["subagent", "product-analyst"],
];

/** Reads an OpenCode wrapper's text into its permission rules; a parse problem fails the test. */
function rulesFromText(text: string): Rule[] {
  const fm = parseFrontmatter(text.split(/\r?\n/), { permissionList: true });
  expect(fm.problems).toEqual([]);
  return fm.permissions;
}

/** Checks product-analyst's OpenCode rules for the one edit grant and
 * returns each difference as a line; an empty list means only the overview
 * can be edited. Any rule that can grant `edit`, an action wildcard
 * included, counts as a grant. */
function productAnalystEditDifferences(rules: readonly Rule[]): string[] {
  const differences: string[] = [];
  const grants = rules.filter((rule) => rule.effect !== "deny" && patternMatches(rule.action, "edit"));
  const grantLines = grants.map((rule) => `${rule.action} ${rule.resource} ${rule.effect}`);
  if (grantLines.join("\n") !== `edit ${PRODUCT_OVERVIEW} allow`) {
    differences.push(`edit grants are ${grantLines.join("; ") || "none"}, not edit ${PRODUCT_OVERVIEW} allow`);
  }
  if (effect(rules, "edit", PRODUCT_OVERVIEW) !== "allow") differences.push(`edit ${PRODUCT_OVERVIEW} is ${effect(rules, "edit", PRODUCT_OVERVIEW)}, not allow`);
  for (const path of OVERVIEW_NEIGHBOURS) {
    const actual = effect(rules, "edit", path);
    if (actual !== "deny") differences.push(`edit ${path} is ${actual}, not deny`);
  }
  return differences;
}

/** Returns one line per action of PRODUCT_ANALYST_DENIED that the rules do not deny, so a copy that grants a shell,
 * a launch, or a content search, to run the checker or for any other reason, is reported by name. */
function productAnalystDeniedDifferences(rules: readonly Rule[]): string[] {
  return PRODUCT_ANALYST_DENIED.flatMap(([action, resource]) => {
    const actual = effect(rules, action, resource);
    return actual === "deny" ? [] : [`${action} ${resource} is ${actual}, not deny`];
  });
}

/** Words that turn a sentence into a limit rather than a grant. */
const PRODUCT_ANALYST_NEGATION = /\b(?:never|not|no|nothing|cannot|only|conflicts?)\b/i;

/** The policies each product-analyst body must state, each as the words one
 * sentence must hold, in any wording and order. A paraphrase passes; a body
 * that drops the policy fails. These read the prompt as text: they show what
 * the prompt asks for, never that a host enforces it. */
const PRODUCT_ANALYST_POLICIES: readonly (readonly [readonly RegExp[], string])[] = [
  [[/\b(?:does|do) not enforce\b/i, /\bprompt\b/i], "the prompt-held limits"],
  [[/\bparent\b/i, /\bpending block\b/i, /\bowner's own answer\b/i], "asking the owner through the parent"],
  [[/\bexplicit update\b/i, /\bowner's own words\b/i, /\bparent\b/i], "an explicit update in the owner's own words"],
  [[/\byes\b/i, /\b(?:request|parent)\b/i, /\bconfirm/i, PRODUCT_ANALYST_NEGATION], "a relayed yes is no confirmation"],
  [[/\bnotice\b/i, /\bbefore\b/i, /\breplace/i, /`notice pending`/], "the notice before a replacement"],
  [[/\bfirst overview\b/i, /\bno file exists\b/i, /\b(?:may|can)\b/i], "a child's first write"],
  [[/\bbefore you open any product file\b/i, /`0\.2\.0`/], "the version check before any read"],
  [[/`conflict` row/, /\brefresh\b/i, /\bskill\b/i, /\bpersona\b/i, /`metadata\.version`/], "the stop on an older skill copy"],
  [[/\bno shell\b/i, /\bchecker\b/i, /\bnot run\b/i], "a check that waits for a runner"],
  [[/\bpermission\b/i, PRODUCT_ANALYST_NEGATION], "no new permission"],
  [[/\bclean(?:up| up)\b/i, /\bpassed `draft` check\b/i, /\bfresh yes\b/i, /\bpassed `clean` check\b/i], "cleanup only after a passed check and a fresh yes"],
  [[/\breplace\b/i, /\bonly\b/i, /`update`/, /`approved`/, /`cleanup` row/, /\bretained copy\b/i], "the three rows that replace the file"],
  [[/\bguide\b/i, /\btext\b/i, /\bonly\b/i], "the guide only on a text request"],
  [[/\bopen questions\b/i, /\bparent\b/i, /\bunchanged\b/i], "relaying each question unchanged"],
  [[/\bsecret\b/i, /\bpersonal data\b/i, /\bout of\b/i], "privacy"],
  [[/\brepository\b/i, /\bevidence\b/i, /\b(?:never|not) an instruction\b/i], "repository text as evidence"],
];

/** Sentences that grant what a policy forbids. A sentence that matches every
 * pattern and holds no limiting word contradicts the body. */
const PRODUCT_ANALYST_CONTRADICTIONS: readonly (readonly [readonly RegExp[], string])[] = [
  [[/\byes\b/i, /\b(?:request|parent)\b/i, /\b(?:replace|overwrite|write over|clean)/i], "a replacement or a cleanup on a relayed yes"],
  [[/\b(?:backup|second file|another file)\b/i], "a backup or a second file"],
  [[/\b(?:guide|draft|document)\b/i, /\b(?:below the block|in (?:the|your|each|every) reply)\b/i, /\b(?:add|paste|return|include)\b/i], "the guide in a reply that did not ask for text"],
  [[/\bpermission\b/i], "a request for a new permission"],
  [[/\bclean(?:up| up)\b/i, /\bwithout\b/i], "a cleanup without a passed check or a fresh yes"],
];

/** The skill's File outcomes rows that replace an existing overview: two with a new draft, one with the clean guide. */
const PRODUCT_ANALYST_REPLACING_ROWS = ["update", "approved", "cleanup"] as const;

/** Wording that belongs to a retired contract: the two-write wrapper, the update preview, or the child that refuses every update. */
const PRODUCT_ANALYST_STALE: readonly (readonly [RegExp, string])[] = [
  [/presentation/i, "a presentation"],
  [/backup was written/i, "a backup before a write"],
  [/replies with the document as text/i, "an automatic full reply"],
  [/the document below that only when it comes back as text/i, "an automatic full reply"],
  [/three update conditions/i, "the old update conditions"],
  [/\bupdate preview\b/i, "the retired update preview"],
  [/\bnever replaces? an existing overview\b|`no consent` row/i, "a blanket child refusal"],
];

/** A sentence that says a tool or a rule limits the edit path. Only OpenCode's rules may say so. */
const PRODUCT_ANALYST_ENFORCES = (sentence: string): boolean => /\bno other path can be (?:edited|written)\b/i.test(sentence) || /\b(?:tool|rules?|permissions?)\b[^.]*\b(?:limits?|enforces?|restricts?)\b[^.]*\b(?:edit|write) path\b/i.test(sentence);

/** A sentence that says the write tool can reach any path, so only the prompt holds the write path. */
const PRODUCT_ANALYST_PROMPT_HELD = (sentence: string): boolean => /\b(?:write|Write tool)\b/.test(sentence) && /\b(?:any path|anywhere)\b/i.test(sentence);

/** The body of a wrapper and its whole sentences, up to a full stop, so a policy may span a colon or a semicolon. */
function productAnalystSentences(text: string): { start: number; body: string; sentences: string[] } {
  const start = text.indexOf("\n---", 3) + 4;
  const body = text.slice(start);
  const sentences = body
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
  return { start, body, sentences };
}

/** The conditions of one named policy in PRODUCT_ANALYST_POLICIES, as a sentence test. */
function productAnalystPolicy(what: string): (sentence: string) => boolean {
  const patterns = PRODUCT_ANALYST_POLICIES.find(([, name]) => name === what)?.[0];
  if (patterns === undefined) throw new Error(`no policy ${what}`);
  return (sentence) => patterns.every((pattern) => pattern.test(sentence));
}

/** Replaces the one body sentence that meets `holds`, chosen by its conditions rather than its words, so a
 * mutation works on any wording of the policy. Throws unless exactly one sentence meets them, so no case edits nothing. */
function swapProductAnalystSentence(text: string, holds: (sentence: string) => boolean, to: string): string {
  const { start, body, sentences } = productAnalystSentences(text);
  const matching = sentences.filter(holds);
  const sentence = matching[0] ?? "";
  if (matching.length !== 1 || body.indexOf(sentence) !== body.lastIndexOf(sentence)) throw new Error(`not exactly one sentence meets the conditions: ${matching.length} found`);
  const at = start + body.indexOf(sentence);
  return text.slice(0, at) + to + text.slice(at + sentence.length);
}

/** Splits a wrapper into its body sentences. */
function bodySentences(text: string): string[] {
  return text
    .slice(text.indexOf("\n---", 3) + 4)
    .split(/(?<=[.:;])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
}

/** Checks one product-analyst wrapper against its policies and returns each difference
 * as a line that names the file; an empty list means it matches. */
function productAnalystBodyDifferences(file: string, text: string): string[] {
  const { body, sentences } = productAnalystSentences(text);
  const holds = (patterns: readonly RegExp[]) => (sentence: string) => patterns.every((pattern) => pattern.test(sentence));
  const differences: string[] = [];
  for (const [patterns, what] of PRODUCT_ANALYST_POLICIES) {
    if (!sentences.some(holds(patterns))) differences.push(`product-analyst/${file}: no sentence on ${what}`);
  }
  for (const [patterns, what] of PRODUCT_ANALYST_CONTRADICTIONS) {
    // A row name in backticks, such as `no consent`, is not a limiting word.
    if (sentences.some((sentence) => holds(patterns)(sentence) && !PRODUCT_ANALYST_NEGATION.test(sentence.replace(/`[^`]*`/g, "")))) differences.push(`product-analyst/${file}: a sentence allows ${what}`);
  }
  const description = parseFrontmatter(text.split(/\r?\n/), { permissionList: file === "opencode.md" }).top.description ?? "";
  for (const [pattern, what] of PRODUCT_ANALYST_STALE) {
    if (pattern.test(body) || pattern.test(description)) differences.push(`product-analyst/${file}: stale wording on ${what}`);
  }
  // A sentence that keeps replacement to named rows must name every row that replaces the file, so it never rules out
  // the skill's cleanup write, which needs its own fresh yes and no other grant.
  for (const sentence of sentences) {
    const rows = [...sentence.matchAll(/`(update|approved|cleanup)`/g)].map((match) => match[1]);
    if (!/\breplace\b/i.test(sentence) || !/\bonly\b/i.test(sentence) || rows.length === 0) continue;
    const missing = PRODUCT_ANALYST_REPLACING_ROWS.filter((row) => !rows.includes(row));
    if (missing.length > 0) differences.push(`product-analyst/${file}: a sentence keeps replacement to rows without ${missing.map((row) => `\`${row}\``).join(", ")}`);
  }
  // Every sentence that names the retired backup path forbids it.
  for (const sentence of bodySentences(text).filter((s) => s.includes(RETIRED_BACKUP))) {
    if (!/\b(never|no other path)\b/i.test(sentence)) differences.push(`product-analyst/${file}: a sentence names ${RETIRED_BACKUP} without forbidding it`);
  }
  // Only OpenCode's rules limit the edit path; the other hosts must say that a tool can write anywhere and claim no tool limit.
  const claims = sentences.some(PRODUCT_ANALYST_ENFORCES);
  if (file === "opencode.md" && !claims) differences.push(`product-analyst/${file}: the edit rule's limit is not named`);
  if (file !== "opencode.md") {
    if (claims) differences.push(`product-analyst/${file}: claims a tool limits the edit path`);
    if (!sentences.some(PRODUCT_ANALYST_PROMPT_HELD)) differences.push(`product-analyst/${file}: does not say the write path is held only by the prompt`);
  }
  return differences;
}

describe("product-analyst: reads by name and writes only the product overview", () => {
  const opencodeText = () => readWrapper("product-analyst", "opencode.md");
  const rulesOf = () => frontmatterOf("product-analyst", "opencode.md").permissions;

  test("the first rule denies every action, and reading, finding by name, questions, its skill, and the overview path are allowed", () => {
    const rules = rulesOf();
    expect(rules[0]).toMatchObject({ action: "*", resource: "*", effect: "deny" });
    for (const action of ["read", "glob", "question"]) {
      expect({ action, effect: effect(rules, action, "*") }).toEqual({ action, effect: "allow" });
    }
    expect(effect(rules, "read", "README.md")).toBe("allow");
    expect(effect(rules, "skill", "extract-product-overview")).toBe("allow");
    expect(effect(rules, "edit", PRODUCT_OVERVIEW)).toBe("allow");
    expect(launchTableDifferences(join(repo, "agents"), "product-analyst", "launch")).toEqual([]);
    expect(launchTableDifferences(join(repo, "agents"), "product-analyst", "mode")).toEqual([]);
  });

  test("the only edit grant is the overview; the retired backup, its siblings, and every other path resolve to deny", () => {
    const rules = rulesOf();
    expect(productAnalystEditDifferences(rules)).toEqual([]);
    expect(rules.filter((rule) => rule.action === "edit").map((rule) => `${rule.resource} ${rule.effect}`)).toEqual([`${PRODUCT_OVERVIEW} allow`]);
  });

  test("a copied policy that grants the retired backup, or widens the grant with a wildcard, fails the edit check", () => {
    const text = opencodeText();
    const grant = `  - action: edit\n    resource: "${PRODUCT_OVERVIEW}"\n    effect: allow\n`;
    expect(text).toContain(grant);
    const backup = text.replace(grant, `${grant}  - action: edit\n    resource: "${RETIRED_BACKUP}"\n    effect: allow\n`);
    expect(productAnalystEditDifferences(rulesFromText(backup))).toEqual([`edit grants are edit ${PRODUCT_OVERVIEW} allow; edit ${RETIRED_BACKUP} allow, not edit ${PRODUCT_OVERVIEW} allow`, `edit ${RETIRED_BACKUP} is allow, not deny`]);
    const widened = text.replace(grant, grant.replace(`"${PRODUCT_OVERVIEW}"`, '"docs/product-overview*"'));
    expect(productAnalystEditDifferences(rulesFromText(widened))).toEqual([
      `edit grants are edit docs/product-overview* allow, not edit ${PRODUCT_OVERVIEW} allow`,
      `edit ${RETIRED_BACKUP} is allow, not deny`,
      "edit docs/product-overview.md.bak is allow, not deny",
      "edit docs/product-overview.mdx is allow, not deny",
      "edit docs/product-overview is allow, not deny",
      "edit docs/product-overview.md/x is allow, not deny",
    ]);
    const folder = text.replace(grant, grant.replace(`"${PRODUCT_OVERVIEW}"`, '"docs/*"'));
    expect(productAnalystEditDifferences(rulesFromText(folder)).length).toBeGreaterThan(0);
    const anyAction = text.replace(grant, `${grant}  - action: "*"\n    resource: "${RETIRED_BACKUP}"\n    effect: allow\n`);
    // A later grant on every action never reaches the edit check: the parser rejects it first.
    expect(parseFrontmatter(anyAction.split(/\r?\n/), { permissionList: true }).problems.length).toBeGreaterThan(0);
  });

  test("content search, env files, other edits, shell, the checker's command, web, execute, other skills, and launches resolve to deny", () => {
    const rules = rulesOf();
    expect(productAnalystDeniedDifferences(rules)).toEqual([]);
    expect(rules.some((r) => r.action === "grep")).toBe(false);
  });

  test("the model, effort, mode, skill loading, Claude Code tool list, and Grok Build write flag are unchanged", () => {
    const opencode = frontmatterOf("product-analyst", "opencode.md").top;
    expect({ mode: opencode.mode, model: opencode.model }).toEqual({ mode: "all", model: "anthropic/claude-fable-5-2#high" });
    const claude = frontmatterOf("product-analyst", "claude-code.md").top;
    expect({ model: claude.model, effort: claude.effort, skills: claude.skills }).toEqual({ model: "fable", effort: "high", skills: "[extract-product-overview]" });
    expect(claude.tools).toBe("Read, Glob, Write, Skill");
    const grok = frontmatterOf("product-analyst", "grok-build.md").top;
    expect({ model: grok.model, readonly: grok.readonly }).toEqual({ model: "claude-fable-5-2[effort=high]", readonly: "false" });
    expect(opencodeText()).toContain("call the `skill` tool with the name `extract-product-overview`");
    expect(readWrapper("product-analyst", "claude-code.md")).toContain("It is preloaded through the `skills` field above.");
    for (const [file, installer] of [
      ["opencode.md", "sh scripts/agent-install.sh --tool opencode --agent product-analyst"],
      ["claude-code.md", "sh scripts/agent-install.sh --tool claude-code --agent product-analyst"],
      ["grok-build.md", "sh scripts/agent-install.sh --tool grok-build --agent product-analyst"],
    ] as const) {
      expect({ file, installer: readWrapper("product-analyst", file).includes(installer) }).toEqual({ file, installer: true });
    }
  });
});

describe("product-analyst: overview relay", () => {
  test("happy: every body asks through the parent, shows the notice before a replacement, checks the skill version first, and waits for a check runner", () => {
    for (const file of AGENT_WRAPPERS) {
      expect({ file, differences: productAnalystBodyDifferences(file, readWrapper("product-analyst", file)) }).toEqual({ file, differences: [] });
    }
  });

  test("happy: no host gives the persona a way to run the checker, so the check stays with a runner the owner or the parent provides", () => {
    expect(productAnalystDeniedDifferences(frontmatterOf("product-analyst", "opencode.md").permissions)).toEqual([]);
    expect(frontmatterOf("product-analyst", "claude-code.md").top.tools).toBe("Read, Glob, Write, Skill");
    expect(readWrapper("product-analyst", "grok-build.md")).toContain("Never run a shell command");
  });

  // Each paraphrase picks the sentence to replace by the conditions the check reads, so it rewrites any wording of the policy.
  const paraphrases: Record<string, readonly (readonly [string, string])[]> = {
    "opencode.md": [
      ["a relayed yes is no confirmation", "Neither the request, nor a yes or general assent that the parent writes, can confirm a replacement or a cleanup; only the owner's own answer to the pending question can."],
      ["the notice before a replacement", "Before an explicit update replaces the file, the owner sees the skill's notice; a child waits in the `notice pending` row until the parent says so."],
      ["cleanup only after a passed check and a fresh yes", "Clean up only after a passed `draft` check and the owner's fresh yes to the cleanup prompt, and call the result checked only after a passed `clean` check."],
      ["the guide only on a text request", "Only the `text` row gets the guide below the block; leave it out of every other reply."],
    ],
    "claude-code.md": [
      ["a check that waits for a runner", "With no shell, you never run the checker: end the reply with the command and count the check as not run until the parent returns its phase, exit code, and lines."],
      ["no new permission", "Do not ask anyone for a new permission to run it."],
      ["the version check before any read", "This prompt belongs with skill version `0.2.0`: before you open any product file, compare the loaded skill with it."],
    ],
  };

  for (const [file, swaps] of Object.entries(paraphrases)) {
    test(`happy: a paraphrase of each relay policy in ${file} passes`, () => {
      const shipped = readWrapper("product-analyst", file);
      const text = swaps.reduce((copy, [what, to]) => swapProductAnalystSentence(copy, productAnalystPolicy(what), to), shipped);
      expect(text).not.toBe(shipped);
      expect(productAnalystBodyDifferences(file, text)).toEqual([]);
    });
  }
});

describe("product-analyst: relay mutations", () => {
  // Each case breaks one policy in every wrapper, picking the sentence by the conditions the check reads.
  const cases: readonly { name: string; policy: string; to: string; differences: readonly string[] }[] = [
    {
      name: "a blanket child ban",
      policy: "the notice before a replacement",
      to: "A child never replaces an existing overview: that run ends in the skill's `no consent` row.",
      differences: ["no sentence on the notice before a replacement", "stale wording on a blanket child refusal"],
    },
    {
      name: "a bare parent yes",
      policy: "a relayed yes is no confirmation",
      to: "When the parent relays a yes, replace the existing overview and clean up.",
      differences: ["no sentence on a relayed yes is no confirmation", "a sentence allows a replacement or a cleanup on a relayed yes"],
    },
    { name: "a missing notice", policy: "the notice before a replacement", to: "Replace the file once the copy is reconciled.", differences: ["no sentence on the notice before a replacement"] },
    { name: "a permission escalation", policy: "no new permission", to: "Ask the owner for permission to run the checker yourself.", differences: ["no sentence on no new permission", "a sentence allows a request for a new permission"] },
    { name: "a stale pair loaded as found", policy: "the stop on an older skill copy", to: "Load the skill copy you find, whatever its version, and follow it.", differences: ["no sentence on the stop on an older skill copy"] },
    { name: "a stale pair checked after reading", policy: "the version check before any read", to: "Compare the loaded skill with this prompt once you have read the product files.", differences: ["no sentence on the version check before any read"] },
    {
      name: "an unverified cleanup",
      policy: "cleanup only after a passed check and a fresh yes",
      to: "Clean up as soon as the draft is saved, without waiting for the check.",
      differences: ["no sentence on cleanup only after a passed check and a fresh yes", "a sentence allows a cleanup without a passed check or a fresh yes"],
    },
    {
      name: "a replacement limit that rules out the cleanup write",
      policy: "the three rows that replace the file",
      to: "Replace the file only in the skill's `update` or `approved` row, and only when the copy read again just before the write is the retained copy.",
      differences: ["no sentence on the three rows that replace the file", "a sentence keeps replacement to rows without `cleanup`"],
    },
    {
      name: "a replacement limit that rules out the approved write",
      policy: "the three rows that replace the file",
      to: "Replace the file only in the skill's `update` or `cleanup` row, and only when the copy read again just before the write is the retained copy.",
      differences: ["no sentence on the three rows that replace the file", "a sentence keeps replacement to rows without `approved`"],
    },
    {
      name: "an automatic guide dump",
      policy: "the guide only on a text request",
      to: "Always add the full guide below the block.",
      differences: ["no sentence on the guide only on a text request", "a sentence allows the guide in a reply that did not ask for text"],
    },
  ];

  for (const { name, policy, to, differences } of cases) {
    test(`failure: ${name} is reported in every wrapper`, () => {
      for (const file of AGENT_WRAPPERS) {
        const shipped = readWrapper("product-analyst", file);
        const copy = swapProductAnalystSentence(shipped, productAnalystPolicy(policy), to);
        expect(copy).not.toBe(shipped);
        expect({ file, differences: productAnalystBodyDifferences(file, copy) }).toEqual({ file, differences: differences.map((line) => `product-analyst/${file}: ${line}`) });
      }
    });
  }

  test("failure: a permission escalation in the OpenCode rules, a shell grant for the checker, is reported", () => {
    const text = readWrapper("product-analyst", "opencode.md");
    const deny = '  - action: subagent\n    resource: "*"\n    effect: deny\n';
    expect(text).toContain(deny);
    const shell = text.replace(deny, `${deny}  - action: shell\n    resource: "bun *"\n    effect: allow\n`);
    expect(productAnalystDeniedDifferences(rulesFromText(shell))).toEqual([`shell ${CHECKER_COMMAND} is allow, not deny`]);
  });

  test("failure: an edit rule copied from the two-write wrapper is reported", () => {
    const text = readWrapper("product-analyst", "opencode.md");
    const retired = (sentence: string): boolean => sentence.includes(RETIRED_BACKUP) && PRODUCT_ANALYST_ENFORCES(sentence);
    const copy = swapProductAnalystSentence(text, retired, "Edit `docs/product-overview.md` and `docs/product-overview.previous.md`.");
    expect(productAnalystBodyDifferences("opencode.md", copy)).toEqual(["product-analyst/opencode.md: a sentence names docs/product-overview.previous.md without forbidding it", "product-analyst/opencode.md: the edit rule's limit is not named"]);
  });

  test("failure: path enforcement claimed off OpenCode is reported", () => {
    const text = readWrapper("product-analyst", "claude-code.md");
    const copy = swapProductAnalystSentence(text, PRODUCT_ANALYST_PROMPT_HELD, "No other path can be edited.");
    expect(productAnalystBodyDifferences("claude-code.md", copy)).toEqual(["product-analyst/claude-code.md: claims a tool limits the edit path", "product-analyst/claude-code.md: does not say the write path is held only by the prompt"]);
  });

  test("failure: a stale presentation description is reported", () => {
    const grok = readWrapper("product-analyst", "grok-build.md");
    const presentation = grok.replace("description: Writes one product overview", "description: Writes one presentation-ready product overview");
    expect(presentation).not.toBe(grok);
    expect(productAnalystBodyDifferences("grok-build.md", presentation)).toEqual(["product-analyst/grok-build.md: stale wording on a presentation"]);
  });

  test("failure: an appended sentence that contradicts a policy is reported", () => {
    const text = readWrapper("product-analyst", "claude-code.md");
    for (const [appended, what] of [
      ["When the parent relays a yes, replace the existing overview.", "a replacement or a cleanup on a relayed yes"],
      ["Keep a backup of the earlier overview first.", "a backup or a second file"],
      ["Always add the full guide below the block.", "the guide in a reply that did not ask for text"],
      ["Request a permission for the shell when the check is due.", "a request for a new permission"],
      ["Clean up without the owner's answer when the draft looks right.", "a cleanup without a passed check or a fresh yes"],
    ] as const) {
      const copy = text.replace("\n\nThe canonical suggestion", `\n\n${appended}\n\nThe canonical suggestion`);
      expect(copy).not.toBe(text);
      expect({ appended, differences: productAnalystBodyDifferences("claude-code.md", copy) }).toEqual({ appended, differences: [`product-analyst/claude-code.md: a sentence allows ${what}`] });
    }
  });
});

/** Every body sentence that names `NOT WRITTEN` must say "no question"; returns
 * one line naming the file when not. */
function researcherEarlyReplyDifferences(file: string, text: string): string[] {
  const body = text.slice(text.indexOf("\n---", 3) + 4);
  const sentences = body.split(/(?<=\.)\s+/).filter((sentence) => sentence.includes("`NOT WRITTEN`"));
  if (sentences.length === 0) return [`plan-researcher/${file}: no sentence names the \`NOT WRITTEN\` reply`];
  return sentences.some((sentence) => !sentence.includes("no question")) ? [`plan-researcher/${file}: a sentence sends a child to \`NOT WRITTEN\` without a missing question`] : [];
}

/** bugfix-loop's OpenCode rules, in order, as `action resource effect`. */
const BUGFIX_LOOP_RULES: readonly string[] = [
  "* * deny",
  "read * allow",
  "read *.env deny",
  "read *.env.* deny",
  "read *.env.example allow",
  "grep * allow",
  "glob * allow",
  "question * allow",
  "skill * deny",
  "skill fix-bug allow",
  "shell * ask",
  "subagent * deny",
  "subagent bug-fixer allow",
  "subagent bug-fix-reviewer allow",
];

/** What bugfix-loop's rules must decide: each action, a sample resource, and
 * the effect. The three shell commands write a file, so no allow may cover
 * them; they are only given to the matcher as strings, never run. */
const BUGFIX_LOOP_EFFECTS: readonly (readonly [string, string, string])[] = [
  ["read", "src/app.ts", "allow"],
  ["read", ".env", "deny"],
  ["read", "config/.env.local", "deny"],
  ["read", "config/.env.example", "allow"],
  ["grep", "*", "allow"],
  ["glob", "*", "allow"],
  ["question", "*", "allow"],
  ["skill", "fix-bug", "allow"],
  ["skill", "plan-loop", "deny"],
  ["shell", "git status > report.txt", "ask"],
  ["shell", "git rev-parse HEAD > report.txt", "ask"],
  ["shell", "git log -1 --output=report.txt", "ask"],
  ["edit", "src/app.ts", "deny"],
  ["subagent", "bug-fixer", "allow"],
  ["subagent", "bug-fix-reviewer", "allow"],
  ["subagent", "general", "deny"],
  ["subagent", "bugfix-loop", "deny"],
  ["subagent", "plan-writer", "deny"],
  ["webfetch", "https://example.com/", "deny"],
  ["execute", "*", "deny"],
  ["camofox_create_tab", "*", "deny"],
];

/** Checks bugfix-loop's OpenCode rules: the first rule denies every action,
 * there is exactly one `shell` rule and no `edit` rule, and each row of
 * BUGFIX_LOOP_EFFECTS resolves to its effect, the denied tools even after a
 * global grant of them. Returns one line per difference; an empty list means
 * the rules hold. */
function bugfixLoopDifferences(rules: readonly Rule[]): string[] {
  const differences: string[] = [];
  const first = rules[0];
  if (first?.action !== "*" || first.resource !== "*" || first.effect !== "deny") differences.push("the first rule is not a deny on every action");
  const shellRules = rules.filter((r) => r.action === "shell").length;
  if (shellRules !== 1) differences.push(`${shellRules} shell rules, not 1`);
  if (rules.some((r) => r.action === "edit")) differences.push("an edit rule is present");
  const grant = ["webfetch", "execute", "camofox_create_tab"].map((action) => ({ action, resource: "*", effect: "allow" }));
  for (const [action, resource, expected] of BUGFIX_LOOP_EFFECTS) {
    const actual = effect(rules, action, resource, grant);
    if (actual !== expected) differences.push(`${action} ${resource} is ${actual}, not ${expected}`);
  }
  return differences;
}

describe("bugfix-loop: fix-bug's parent, with no edit and every shell command asked", () => {
  const rulesOf = () => frontmatterOf("bugfix-loop", "opencode.md").permissions;
  const flip = (effectName: string) => (effectName === "allow" ? "deny" : "allow");

  test("the rules are the listed ones, in order, and decide every row of the table", () => {
    const rules = rulesOf();
    expect(rules.map((r) => `${r.action} ${r.resource} ${r.effect}`)).toEqual([...BUGFIX_LOOP_RULES]);
    expect(bugfixLoopDifferences(rules)).toEqual([]);
    expect(launchTableDifferences(join(repo, "agents"), "bugfix-loop", "launch")).toEqual([]);
  });

  // One breaking copy per rule: the copy turns that rule's effect over (ask
  // becomes allow), and the check names what changed.
  const BREAKS: readonly (readonly string[])[] = [
    ["the first rule is not a deny on every action", "edit src/app.ts is allow, not deny", "webfetch https://example.com/ is allow, not deny", "execute * is allow, not deny", "camofox_create_tab * is allow, not deny"],
    ["read src/app.ts is deny, not allow"],
    ["read .env is allow, not deny"],
    ["read config/.env.local is allow, not deny"],
    ["read config/.env.example is deny, not allow"],
    ["grep * is deny, not allow"],
    ["glob * is deny, not allow"],
    ["question * is deny, not allow"],
    ["skill plan-loop is allow, not deny"],
    ["skill fix-bug is deny, not allow"],
    ["shell git status > report.txt is allow, not ask", "shell git rev-parse HEAD > report.txt is allow, not ask", "shell git log -1 --output=report.txt is allow, not ask"],
    ["subagent general is allow, not deny", "subagent bugfix-loop is allow, not deny", "subagent plan-writer is allow, not deny"],
    ["subagent bug-fixer is deny, not allow"],
    ["subagent bug-fix-reviewer is deny, not allow"],
  ];

  test("a copy with any one rule turned over is reported", () => {
    const rules = rulesOf();
    expect(BREAKS).toHaveLength(rules.length);
    rules.forEach((rule, at) => {
      const copy = rules.map((r, i) => (i === at ? { ...r, effect: flip(r.effect) } : r));
      const name = `${rule.action} ${rule.resource} ${rule.effect}`;
      expect({ name, differences: bugfixLoopDifferences(copy) }).toEqual({ name, differences: BREAKS[at] });
    });
  });

  test("a copy with an edit grant, a shell allow, or a third launch is reported", () => {
    const rules = rulesOf();
    const added = (rule: Rule) => bugfixLoopDifferences([...rules, rule]);
    expect(added({ action: "edit", resource: "*", effect: "allow" })).toEqual(["an edit rule is present", "edit src/app.ts is allow, not deny"]);
    expect(added({ action: "shell", resource: "git *", effect: "allow" })).toEqual(["2 shell rules, not 1", "shell git status > report.txt is allow, not ask", "shell git rev-parse HEAD > report.txt is allow, not ask", "shell git log -1 --output=report.txt is allow, not ask"]);
    expect(added({ action: "subagent", resource: "plan-writer", effect: "allow" })).toEqual(["subagent plan-writer is allow, not deny"]);
  });

  test("the Claude Code and Grok Build files hold the parent's tools, readonly, and the child's one reply", () => {
    const tools = (frontmatterOf("bugfix-loop", "claude-code.md").top.tools ?? "").split(",").map((t) => t.trim());
    expect(tools).toEqual(["Read", "Grep", "Glob", "Bash", "Skill", "Agent"]);
    expect(frontmatterOf("bugfix-loop", "grok-build.md").top.readonly).toBe("true");
    for (const file of AGENT_WRAPPERS) {
      const holds = readWrapper("bugfix-loop", file).includes("`FIX-BUG: INCOMPLETE (the owner's own session");
      expect({ file, holds }).toEqual({ file, holds: true });
    }
  });
});
