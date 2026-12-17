/**
 * The docs' guidance for the bug-fix pair, checked against the shipped files:
 * the two engineering skill links in README.md; the suggested-model rows, the
 * start row, and the two Launch rows in docs/personas.md; and the two install
 * examples and the result lines in docs/fix-bug.md. Each comparison returns
 * one line per difference, so a test can also run it on an in-memory copy of
 * a page with one thing broken.
 *
 * The installer runs only as a dry run from this clone: it reads the local
 * agents/ folder, installs nothing, and fetches nothing.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { AGENT_WRAPPERS, CATEGORIES, parseFrontmatter } from "./validate.ts";

const repo = join(import.meta.dir, "..", "..");
const README = readFileSync(join(repo, "README.md"), "utf8");
const PERSONAS = readFileSync(join(repo, "docs", "personas.md"), "utf8");
const FIX_BUG = readFileSync(join(repo, "docs", "fix-bug.md"), "utf8");
const USAGE = "# Fix a small bug";
const START = "## Which agent to start";

/** Each child persona and the skill its `skill` sidecar must name. */
const PAIRS = [
  { persona: "bug-fixer", skill: "fix-bug" },
  { persona: "bug-fix-reviewer", skill: "bug-fix-review" },
] as const;

const HOSTS = ["OpenCode", "Claude Code", "Grok Build"] as const;

/** The wrapper file the installer copies for each tool. */
const TOOL_FILES = { "claude-code": "claude-code.md", opencode: "opencode.md", "grok-build": "grok-build.md", cursor: "grok-build.md" } as const;

type Table = { header: string[]; rows: string[][] };
type Pair = { persona: string; skill: string };

/** Splits a markdown table line into its trimmed cells. */
function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

/** A cell without its backticks. */
function plain(cell: string | undefined): string {
  return (cell ?? "").replaceAll("`", "");
}

/** The lines under `heading`, up to the next heading of the same or a higher
 * level. A `#` line inside a fenced code block is not a heading. */
function section(text: string, heading: string): string[] {
  const lines = text.split(/\r?\n/);
  const start = lines.indexOf(heading);
  if (start === -1) return [];
  const ends = new RegExp(`^#{1,${heading.indexOf(" ")}} `);
  let fenced = false;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i] as string;
    if (line.startsWith("```")) fenced = !fenced;
    else if (!fenced && ends.test(line)) return lines.slice(start + 1, i);
  }
  return lines.slice(start + 1);
}

/** The first table in `lines` whose first header cell is `first`. */
function table(lines: string[], first: string): Table | null {
  const at = lines.findIndex((line) => line.startsWith("|") && plain(cells(line)[0]) === first);
  if (at === -1) return null;
  const rows: string[][] = [];
  for (const line of lines.slice(at + 2)) {
    if (!line.startsWith("|")) break;
    rows.push(cells(line));
  }
  return { header: cells(lines[at] as string).map(plain), rows };
}

/** `[text](target)` in a cell, or null. */
function link(cell: string | undefined): { text: string; target: string } | null {
  const match = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec((cell ?? "").trim());
  return match ? { text: match[1] as string, target: match[2] as string } : null;
}

function frontmatter(path: string) {
  return parseFrontmatter(readFileSync(path, "utf8").split(/\r?\n/), { permissionList: path.endsWith("opencode.md") });
}

/** The shipped SKILL.md that declares this name, as a repository path, or null. */
function skillPath(name: string): string | null {
  for (const category of CATEGORIES) {
    const path = `skills/${category}/${name}/SKILL.md`;
    if (existsSync(join(repo, path)) && frontmatter(join(repo, path)).top.name === name) return path;
  }
  return null;
}

/** The `name` of the SKILL.md at a repository path, or null when no file is there. */
function skillNameAt(path: string): string | null {
  const abs = join(repo, path);
  if (!existsSync(abs) || !statSync(abs).isFile()) return null;
  return frontmatter(abs).top.name ?? null;
}

/** Keep the full text for the fixed, single-skill bug-fix pairs. */
function sidecar(persona: string): string | null {
  const path = join(repo, "agents", persona, "skill");
  return existsSync(path) ? readFileSync(path, "utf8").trim() : null;
}

/** The shipped personas whose sidecar names this skill. */
function personasOf(skill: string): string[] {
  return readdirSync(join(repo, "agents"))
    .filter((persona) =>
      sidecar(persona)
        ?.split(/\r?\n/)
        .some((line) => line.trim() === skill),
    )
    .sort();
}

/** The model and the mode a persona's OpenCode file sets. */
function openCode(persona: string): { model?: string; mode?: string } {
  const { top } = frontmatter(join(repo, "agents", persona, "opencode.md"));
  return { model: top.model, mode: top.mode };
}

/**
 * Compares the Skills table with each pair: the persona's sidecar names its
 * skill, and the README's link for that skill, in an engineering row, opens
 * the SKILL.md of that same skill. A link that opens another skill is
 * reported with the persona that loads that skill: the role it points at.
 */
function skillLinkDifferences(text: string): string[] {
  const skills = table(section(text, "## Skills"), "Category");
  if (skills === null) return ["README: no Skills table"];
  const differences: string[] = [];
  for (const { persona, skill } of PAIRS) {
    const named = sidecar(persona);
    if (named !== skill) differences.push(`${persona}: its sidecar names ${named ?? "no skill"}, not ${skill}`);
    const row = skills.rows.find((r) => link(r[1])?.text === skill);
    const target = link(row?.[1])?.target;
    if (row === undefined || target === undefined) {
      differences.push(`${persona}: no Skills row links ${skill}`);
      continue;
    }
    if (row[0] !== "engineering") differences.push(`${persona}: the ${skill} row is under ${row[0]}, not engineering`);
    const opened = skillNameAt(target);
    if (opened === skill) continue;
    if (opened === null) {
      differences.push(`${persona}: the ${skill} link opens ${target}, which is no SKILL.md`);
      continue;
    }
    const role = personasOf(opened);
    differences.push(`${persona}: the ${skill} link opens ${target}, the ${opened} skill of ${role.length > 0 ? role.join(", ") : "no persona"}`);
  }
  return differences;
}

/**
 * Compares each pair's suggested-model row with its skill package's
 * `metadata.suggested-model` and `metadata.suggested-effort`, and with the
 * model its persona's OpenCode file pins.
 */
function modelRowDifferences(text: string): string[] {
  const models = table(section(text, "## Running a skill on its suggested model"), "Skill");
  if (models === null) return ["docs/personas.md: no suggested-model table"];
  const modelAt = models.header.indexOf("Suggested model");
  const effortAt = models.header.indexOf("Effort");
  if (modelAt === -1 || effortAt === -1) return [`docs/personas.md: the suggested-model table's columns are ${models.header.join(", ")}`];
  const differences: string[] = [];
  for (const { persona, skill } of PAIRS) {
    const path = skillPath(skill);
    if (path === null) {
      differences.push(`${skill}: no shipped SKILL.md`);
      continue;
    }
    const metadata = frontmatter(join(repo, path)).nested.metadata ?? {};
    const model = metadata["suggested-model"] ?? "none";
    const effort = metadata["suggested-effort"];
    const row = models.rows.find((r) => plain(r[0]) === skill);
    if (row === undefined) {
      differences.push(`${skill}: no suggested-model row`);
      continue;
    }
    if (plain(row[modelAt]) !== model) differences.push(`${skill}: the docs/personas.md model is ${plain(row[modelAt])}, not ${model}`);
    if (plain(row[effortAt]) !== (effort ?? "none set")) differences.push(`${skill}: the docs/personas.md effort is ${plain(row[effortAt])}, not ${effort ?? "none set"}`);
    const pinned = openCode(persona).model;
    const expected = effort === undefined ? model : `${model}#${effort}`;
    if (pinned !== expected) differences.push(`${persona}: opencode.md pins ${pinned ?? "no model"}, not ${expected}`);
  }
  return differences;
}

/** Compares the Launch rows of both children with `subagent`, `no`, `none`,
 * and their mode with each shipped OpenCode file. */
function launchRowDifferences(text: string): string[] {
  const agents = table(section(text, START), "Agent");
  if (agents === null) return ["docs/personas.md: no Agent table under ## Which agent to start"];
  const at = ["OpenCode mode", "In the picker", "May launch"].map((column) => agents.header.indexOf(column));
  if (at.includes(-1)) return [`docs/personas.md: the Agent table's columns are ${agents.header.join(", ")}`];
  const differences: string[] = [];
  for (const { persona } of PAIRS) {
    const row = agents.rows.find((r) => plain(r[0]) === persona);
    if (row === undefined) {
      differences.push(`${persona}: no Launch row`);
      continue;
    }
    const values = at.map((i) => plain(row[i]));
    if (values.join(", ") !== "subagent, no, none") differences.push(`${persona}: the Launch row says ${values.join(", ")}, not subagent, no, none`);
    const { mode } = openCode(persona);
    if (mode !== values[0]) differences.push(`${persona}: opencode.md mode is ${mode ?? "unset"}, but the Launch row says ${values[0]}`);
  }
  return differences;
}

type Example = { skills: string[]; personas: string[]; tools: string[] };

/** The skill ids, personas, and tools that a bash block of the usage section
 * installs: the first block by default, or the block at `index`. */
function installExample(text: string, index = 0): Example {
  const lines = section(text, USAGE);
  const opens = lines.flatMap((line, i) => (line.trim() === "```bash" ? [i] : []));
  const open = opens[index] ?? -1;
  const close = lines.findIndex((line, i) => open !== -1 && i > open && line.trim() === "```");
  const example: Example = { skills: [], personas: [], tools: [] };
  if (open === -1 || close === -1) return example;
  for (const line of lines.slice(open + 1, close)) {
    const words = line.trim().split(/\s+/);
    const after = (flag: string): string[] => words.flatMap((word, i) => (word === flag ? [words[i + 1] ?? ""] : []));
    if (line.includes("skills add")) example.skills.push(...after("--skill"));
    if (line.includes("agent-install.sh")) {
      example.personas.push(...after("--agent").flatMap((list) => list.split(",")));
      example.tools.push(...after("--tool"));
    }
  }
  return example;
}

/**
 * Resolves the install example against the shipped files: each skill id to
 * its SKILL.md, and each persona to its folder, its three wrappers, and the
 * skill its sidecar names. Returns one pair per persona, and each way the
 * pairs fail to be distinct: a skill no persona loads, or one that two load.
 */
function examplePairs(example: Example): { pairs: Pair[]; differences: string[] } {
  const differences: string[] = [];
  for (const skill of example.skills) {
    if (skillPath(skill) === null) differences.push(`install example: --skill ${skill} is no shipped skill`);
  }
  const pairs = example.personas.map((persona) => ({ persona, skill: sidecar(persona) ?? "" }));
  for (const { persona, skill } of pairs) {
    const missing = [...AGENT_WRAPPERS, "skill"].filter((file) => !existsSync(join(repo, "agents", persona, file)));
    if (missing.length > 0) differences.push(`install example: --agent ${persona} lacks ${missing.join(", ")}`);
    if (!example.skills.includes(skill)) differences.push(`install example: ${persona} loads ${skill || "no skill"}, which the example does not install`);
  }
  for (const skill of example.skills) {
    const loaders = pairs.filter((pair) => pair.skill === skill).map((pair) => pair.persona);
    if (loaders.length !== 1) differences.push(`install example: ${loaders.length} installed personas load ${skill}, not 1`);
  }
  if (new Set(example.personas).size !== example.personas.length) differences.push("install example: a persona is listed twice");
  return { pairs, differences };
}

/**
 * Reads the start table's one row about a bug. Each column that names a host
 * must send the owner to the main session with the words "fix bug", and must
 * never name either child. Returns the hosts the columns cover and each
 * difference; a host with no column is a difference too.
 */
function startRow(text: string): { hosts: string[]; differences: string[] } {
  const start = table(section(text, START), "The owner wants to");
  if (start === null) return { hosts: [], differences: ["docs/personas.md: no start table under ## Which agent to start"] };
  const rows = start.rows.filter((r) => /\bbug\b/.test(r[0] ?? ""));
  if (rows.length !== 1) return { hosts: [], differences: [`docs/personas.md: ${rows.length} start rows are about a bug, not 1`] };
  const row = rows[0] as string[];
  const hosts: string[] = [];
  const differences: string[] = [];
  start.header.forEach((column, i) => {
    const covered = HOSTS.filter((host) => column.includes(host));
    if (covered.length === 0) return;
    hosts.push(...covered);
    const who = covered.join(" and ");
    const cell = row[i] ?? "";
    if (!cell.includes("main session")) differences.push(`${who}: the start row says ${cell}, not the main session`);
    if (!cell.includes('"fix bug"')) differences.push(`${who}: the start row does not say "fix bug"`);
    for (const { persona } of PAIRS) {
      if (new RegExp(`\\b${persona}(?![\\w-])`).test(cell)) differences.push(`${who}: the start row names ${persona}`);
    }
  });
  for (const host of HOSTS) {
    if (!hosts.includes(host)) differences.push(`${host}: no start column`);
  }
  return { hosts, differences };
}

/** The `FIX-BUG: <LINE> (` heads in some text, sorted and without repeats. */
function resultHeads(lines: string[]): string[] {
  const heads = [...lines.join("\n").matchAll(/FIX-BUG: ([A-Z][A-Z ]*[A-Z]) \(/g)].map((match) => match[1] as string);
  return [...new Set(heads)].sort();
}

/** A skill description against the skill-writer rules a trigger depends on:
 * under 700 characters, and a phrase from its closing "Use when asked to"
 * list within its first 200 characters. One line per difference; a late
 * phrase is reported with the character where the first one starts. */
function descriptionDifferences(description: string): string[] {
  const differences: string[] = [];
  if (description.length >= 700) differences.push(`description: ${description.length} characters, not under 700`);
  const lead = "Use when asked to ";
  const at = description.lastIndexOf(lead);
  if (at === -1) return [...differences, `description: no closing "${lead.trim()}" list`];
  const phrases = description
    .slice(at + lead.length)
    .replace(/\.$/, "")
    .split(/,\s*(?:or\s+)?|\s+or\s+/)
    .map((phrase) => phrase.trim())
    .filter((phrase) => phrase !== "");
  const starts = phrases.map((phrase) => ({ phrase, start: description.indexOf(phrase) })).sort((a, b) => a.start - b.start);
  const first = starts[0];
  if (first === undefined) return [...differences, `description: the "${lead.trim()}" list is empty`];
  if (first.start + first.phrase.length > 200) differences.push(`description: the first trigger phrase, "${first.phrase}", starts at character ${first.start}, not within the first 200`);
  return differences;
}

const byPersona = (a: Pair, b: Pair): number => a.persona.localeCompare(b.persona);
const expectedPairs = (): Pair[] => PAIRS.map(({ persona, skill }) => ({ persona, skill })).sort(byPersona);

describe("bug-fix docs: the README and guide pages against the shipped files", () => {
  test("the two engineering links open the skills their personas load", () => {
    expect(skillLinkDifferences(README)).toEqual([]);
    for (const { skill } of PAIRS) {
      expect({ skill, path: skillPath(skill) }).toEqual({ skill, path: `skills/engineering/${skill}/SKILL.md` });
    }
  });

  test("a misdirected fix-bug link identifies the persona for a later specialty", () => {
    const target = "skills/research/ui-ux-research/SKILL.md";
    const changed = README.replace("skills/engineering/fix-bug/SKILL.md", target);
    expect(skillLinkDifferences(changed)).toEqual([`bug-fixer: the fix-bug link opens ${target}, the ui-ux-research skill of plan-researcher`]);
  });

  test("the suggested-model rows match the skill packages and the OpenCode pins", () => {
    expect(modelRowDifferences(PERSONAS)).toEqual([]);
    // The comparison sees a wrong row: a copy that gives fix-bug the
    // reviewer's model is reported against the package.
    const row = "| fix-bug | `anthropic/claude-sonnet-5-5` | high |";
    expect(PERSONAS).toContain(row);
    const changed = PERSONAS.replace(row, "| fix-bug | `openai/gpt-6.3-astra` | high |");
    expect(modelRowDifferences(changed)).toEqual(["fix-bug: the docs/personas.md model is openai/gpt-6.3-astra, not anthropic/claude-sonnet-5-5"]);
  });

  test("both Launch rows say subagent, no, none, as the shipped OpenCode files do", () => {
    expect(launchRowDifferences(PERSONAS)).toEqual([]);
  });

  test("the installer resolves both documented personas to their shipped wrappers for every tool", () => {
    const { personas, tools } = installExample(FIX_BUG);
    expect([...personas].sort()).toEqual(PAIRS.map((pair) => pair.persona).sort());
    // The example names one tool, and the prose swaps it for the others.
    expect({ tools, known: tools.length > 0 && tools.every((tool) => tool in TOOL_FILES) }).toEqual({ tools, known: true });
    for (const [tool, file] of Object.entries(TOOL_FILES)) {
      const run = Bun.spawnSync(["sh", join(repo, "scripts", "agent-install.sh"), "--tool", tool, "--agent", personas.join(","), "--dry-run"], {
        cwd: repo,
        stdout: "pipe",
        stderr: "pipe",
      });
      // stderr holds exactly one deprecation note for the old cursor name, and nothing for another tool.
      const note = "note: --tool cursor is deprecated; use --tool grok-build (Grok Build's terminal app reads .grok/agents)\n";
      if (tool === "cursor") expect({ tool, exit: run.exitCode, stderr: run.stderr.toString() }).toEqual({ tool, exit: 0, stderr: note });
      else expect({ tool, exit: run.exitCode, stderr: run.stderr.toString() }).toEqual({ tool, exit: 0, stderr: "" });
      const printed = run.stdout.toString().trim().split("\n");
      // A local path for each persona, not a download URL: realpathSync
      // throws on anything that is not a file on disk.
      expect({ tool, paths: printed.map((path) => realpathSync(path)) }).toEqual({
        tool,
        paths: personas.map((persona) => realpathSync(join(repo, "agents", persona, file))),
      });
    }
  });

  test("the second install block resolves bugfix-loop to its shipped OpenCode file on a dry run", () => {
    const second = installExample(FIX_BUG, 1);
    expect(second).toEqual({ skills: [], personas: ["bugfix-loop"], tools: ["opencode"] });
    expect(sidecar("bugfix-loop")).toBe("fix-bug");
    const run = Bun.spawnSync(["sh", join(repo, "scripts", "agent-install.sh"), "--tool", "opencode", "--agent", "bugfix-loop", "--dry-run"], {
      cwd: repo,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect({ exit: run.exitCode, stderr: run.stderr.toString() }).toEqual({ exit: 0, stderr: "" });
    const printed = run.stdout.toString().trim().split("\n");
    expect(printed.map((path) => realpathSync(path))).toEqual([realpathSync(join(repo, "agents", "bugfix-loop", "opencode.md"))]);
  });

  test("each child is started in OpenCode by asking the main agent, as its subagent mode says, and is no picker pick", () => {
    const install = table(section(PERSONAS, "## Running a skill on its suggested model"), "Tool");
    const invokeAt = install?.header.indexOf("Invoke it") ?? -1;
    const row = install?.rows.find((r) => r[0] === "OpenCode");
    expect({ table: install !== null, invokeAt: invokeAt >= 0, row: row !== undefined }).toEqual({ table: true, invokeAt: true, row: true });
    const [picker = "", ask = ""] = plain(row?.[invokeAt]).split(";");
    expect(ask).toContain("ask the main agent");
    for (const { persona } of PAIRS) {
      const asked = new RegExp(`\\b${persona}(?![\\w-])`).test(ask);
      const picked = new RegExp(`\\b${persona}(?![\\w-])`).test(picker);
      expect({ persona, mode: openCode(persona).mode, asked, picked }).toEqual({ persona, mode: "subagent", asked: true, picked: false });
    }
  });

  test("the result lines in the usage section are the fix-bug skill's own, all five", () => {
    const skill = readFileSync(join(repo, "skills", "engineering", "fix-bug", "SKILL.md"), "utf8");
    const shipped = resultHeads(section(skill, "## Output format"));
    expect(shipped).toEqual(["APPROVAL NEEDED", "CHANGES NEEDED", "FIXED", "INCOMPLETE", "STOPPED"]);
    expect(resultHeads(section(FIX_BUG, USAGE))).toEqual(shipped);
  });

  test("the fix-bug description is under 700 characters and names a trigger phrase in its first 200; the old one is reported", () => {
    const description = frontmatter(join(repo, "skills", "engineering", "fix-bug", "SKILL.md")).top.description ?? "";
    expect(description).toContain("Use when asked to fix a bug");
    expect(descriptionDifferences(description)).toEqual([]);
    // The 2.0.0 description, which named its trigger phrases only at the end.
    const old =
      "Diagnoses and fixes one small, reproducible bug. The main session launches a bug-fixer child, which proves the reported failure with a regression test on the pinned base, names the cause, and proposes one edit. After the owner's explicit yes to that edit, the child commits only the fix, any new test, and a short bug note on a local fix branch. A fresh bug-fix-reviewer checks the commit. Takes a description, an issue, a log, a CI failure, a failing test, or a screenshot. Hands strict, multi-file, and public-interface work to planning. Use when asked to fix a bug, fix bug, debug a failing test, or reproduce and fix an issue.";
    expect(descriptionDifferences(old)).toEqual(['description: the first trigger phrase, "fix a bug", starts at character 558, not within the first 200']);
  });
});

describe("bug-fix docs: QA", () => {
  test("happy: the install example and the start table resolve as two distinct pairs, started from the main session on all three hosts", () => {
    const example = installExample(FIX_BUG);
    expect([...example.skills].sort()).toEqual(PAIRS.map((pair) => pair.skill).sort());
    const { pairs, differences } = examplePairs(example);
    expect(differences).toEqual([]);
    expect([...pairs].sort(byPersona)).toEqual(expectedPairs());
    expect(new Set(pairs.map((pair) => pair.persona)).size).toBe(2);
    expect(new Set(pairs.map((pair) => pair.skill)).size).toBe(2);
    const start = startRow(PERSONAS);
    expect(start.differences).toEqual([]);
    expect([...start.hosts].sort()).toEqual([...HOSTS].sort());
  });

  test("failure: a reviewer link pointed at the fixer is reported as the wrong role", () => {
    const right = "[bug-fix-review](skills/engineering/bug-fix-review/SKILL.md)";
    expect(README).toContain(right);
    const copy = README.replace(right, "[bug-fix-review](skills/engineering/fix-bug/SKILL.md)");
    expect(copy).not.toBe(README);
    expect(skillLinkDifferences(copy)).toEqual(["bug-fix-reviewer: the bug-fix-review link opens skills/engineering/fix-bug/SKILL.md, the fix-bug skill of bug-fixer, bugfix-loop"]);
  });

  test("failure: a start row that sends OpenCode to bug-fixer is reported", () => {
    const lines = PERSONAS.split("\n");
    const at = lines.findIndex((line) => line.startsWith("| fix a small bug |"));
    expect(at).toBeGreaterThan(-1);
    const changed = cells(lines[at] as string);
    changed[1] = "bug-fixer";
    lines[at] = `| ${changed.join(" | ")} |`;
    expect(startRow(lines.join("\n")).differences).toEqual(["OpenCode: the start row says bug-fixer, not the main session", 'OpenCode: the start row does not say "fix bug"', "OpenCode: the start row names bug-fixer"]);
  });

  test("failure: an install example whose personas load one skill twice is not two pairs", () => {
    const { pairs, differences } = examplePairs({ skills: ["fix-bug", "bug-fix-review"], personas: ["bug-fixer", "bug-fixer"], tools: ["opencode"] });
    expect(pairs.map((pair) => pair.skill)).toEqual(["fix-bug", "fix-bug"]);
    expect(differences).toEqual(["install example: 2 installed personas load fix-bug, not 1", "install example: 0 installed personas load bug-fix-review, not 1", "install example: a persona is listed twice"]);
  });
});
