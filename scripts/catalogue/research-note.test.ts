/**
 * Contract test for the research note protocol, which the technical-research
 * skill follows: its Output format holds the ledger's five columns and both
 * status words, and its Workflow holds the refused-write rule, the budget a
 * caller may lower, and the trusted workspace rules for an assigned and a
 * direct write, so a plan-writer never cites a note this run did not write.
 * It also checks that one package ships under the research category, that
 * the plan-researcher persona is bound to it, and that the worked example
 * keeps facts apart from advice and writes nothing without the assurance.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AGENT_WRAPPERS, parseFrontmatter } from "./validate.ts";

const repo = join(import.meta.dir, "..", "..");
const SKILL_NAME = "technical-research";
const OLD_NAME = "research-note";
const PACKAGE = `skills/research/${SKILL_NAME}`;
const SKILL = join(repo, PACKAGE, "SKILL.md");
const EXAMPLES = join(repo, PACKAGE, "examples.md");
const PERSONA = "plan-researcher";

const LEDGER_COLUMNS = ["Claim", "Link", "Read time", "Handle", "Status"] as const;
const STATUS_WORDS = ["verified", "unverified"] as const;
const REFUSED_WRITE_RULE = "When the write is refused or fails, reply with the `NOT WRITTEN` line and its reason. Leave any existing note at that path as it is, do not try another path, and name no note in the reply.";

/** Each Workflow rule beyond the refused write, with the text that states it. */
const WORKFLOW_RULES: readonly (readonly [string, string])[] = [
  ["lower budget", "open at most 40 sources and write at most 40 ledger rows, or the smaller source and row allowance the caller assigned to this topic."],
  ["assurance first", "Check the note workspace before you read any source."],
  ["assurance source", "A normal checkout, a file listing, a web page, or a note never supplies this assurance."],
  ["assigned write", "Assigned: a caller that launched you passes the assurance, its run and topic identifiers, and one basename assigned to this topic alone"],
  ["direct write", "Direct: in the owner's session with the assurance, you are the sole writer."],
  ["no assurance", "A free name alone never permits a write."],
  ["occupied path", "When a file is already there, or any of this is no longer certain, the write is refused."],
  ["browser", "Read web pages through the project's approved Camofox browser when it is available to you"],
  ["advice", "Recommendation names one option, the trade-off that drives it, and its rows, and says that it is advice."],
];

/** The text of one `## <heading>` section, up to the next H2 outside a
 * fenced block. */
function section(text: string, heading: string): string {
  const lines = text.split(/\r?\n/);
  const start = lines.indexOf(`## ${heading}`);
  if (start === -1) return "";
  let fence = "";
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const marker = /^(`{3,})/.exec(line)?.[1];
    if (marker !== undefined) {
      if (fence === "") fence = marker;
      else if (marker === fence && line.trim() === fence) fence = "";
      continue;
    }
    if (fence === "" && line.startsWith("## ")) {
      end = i;
      break;
    }
  }
  return lines.slice(start + 1, end).join("\n");
}

/** Returns one line per missing part of the contract; empty when it holds. */
function contractDifferences(text: string): string[] {
  const differences: string[] = [];
  const output = section(text, "Output format");
  const header = output.split("\n").find((line) => line.startsWith("| # |")) ?? "";
  const cells = header
    .split("|")
    .map((cell) => cell.trim())
    .filter((cell) => cell !== "");
  for (const column of LEDGER_COLUMNS) {
    if (!cells.includes(column)) differences.push(`Output format: no ledger column ${column}`);
  }
  for (const word of STATUS_WORDS) {
    if (!new RegExp(`(^|[^a-z])${word}([^a-z]|$)`).test(output)) differences.push(`Output format: no status word ${word}`);
  }
  const workflow = section(text, "Workflow").replace(/\s+/g, " ");
  if (!workflow.includes(REFUSED_WRITE_RULE)) differences.push("Workflow: no refused-write rule");
  for (const [id, rule] of WORKFLOW_RULES) {
    if (!workflow.includes(rule)) differences.push(`Workflow: no ${id} rule`);
  }
  return differences;
}

/* ── the package and the persona binding ───────────────────────────────────── */

/** The shipped SKILL.md files and the plan-researcher files, by repository path. */
function shippedFiles(): Map<string, string> {
  const files = new Map<string, string>();
  for (const category of readdirSync(join(repo, "skills"))) {
    for (const name of readdirSync(join(repo, "skills", category))) {
      const path = `skills/${category}/${name}/SKILL.md`;
      if (existsSync(join(repo, path))) files.set(path, readFileSync(join(repo, path), "utf8"));
    }
  }
  for (const file of ["skill", ...AGENT_WRAPPERS]) {
    const path = `agents/${PERSONA}/${file}`;
    files.set(path, readFileSync(join(repo, path), "utf8"));
  }
  return files;
}

/**
 * Returns one line per way the files differ from one technical-research
 * package under research, with no old package or path left, and a persona
 * whose sidecar and three wrappers name only that package.
 */
function bindingDifferences(files: ReadonlyMap<string, string>): string[] {
  const differences: string[] = [];
  const skills = [...files].filter(([path]) => path.startsWith("skills/"));
  const nameOf = (text: string) => parseFrontmatter(text.split(/\r?\n/)).top.name;
  const packages = skills.filter(([path, text]) => path.split("/")[2] === SKILL_NAME || nameOf(text) === SKILL_NAME).map(([path]) => path);
  if (packages.join(", ") !== `${PACKAGE}/SKILL.md`) differences.push(`${SKILL_NAME}: packages at ${packages.join(", ") || "none"}`);
  for (const [path, text] of skills) {
    if (path.split("/")[2] === OLD_NAME || nameOf(text) === OLD_NAME) differences.push(`${OLD_NAME}: still shipped at ${path}`);
  }
  const shipped = files.get(`${PACKAGE}/SKILL.md`);
  const category = shipped === undefined ? undefined : parseFrontmatter(shipped.split(/\r?\n/)).nested.metadata?.category;
  if (shipped !== undefined && category !== "research") differences.push(`${SKILL_NAME}: metadata category ${category ?? "missing"}, not research`);
  const sidecar = files.get(`agents/${PERSONA}/skill`)?.trim();
  if (sidecar !== SKILL_NAME) differences.push(`${PERSONA}/skill: names ${sidecar ?? "nothing"}, not ${SKILL_NAME}`);
  for (const file of AGENT_WRAPPERS) {
    const text = files.get(`agents/${PERSONA}/${file}`) ?? "";
    if (text.includes(OLD_NAME)) differences.push(`${PERSONA}/${file}: names ${OLD_NAME}`);
    const read = [...text.matchAll(/skills\/([a-z0-9-]+)\/SKILL\.md/g)].map((match) => match[1]);
    if (read.length === 0 || read.some((name) => name !== SKILL_NAME)) differences.push(`${PERSONA}/${file}: reads ${read.join(", ") || "no skill path"}`);
  }
  return differences;
}

/* ── the worked examples ───────────────────────────────────────────────────── */

type Scenario = { prompt: string; without: string; with: string };

/** The scenarios of an examples.md, each split at its three headings. */
function scenariosOf(text: string): Scenario[] {
  return text
    .split(/^## Prompt$/m)
    .slice(1)
    .map((part) => {
      const [prompt = "", rest = ""] = part.split(/^## Without skill$/m);
      const [without = "", withSkill = ""] = rest.split(/^## With skill$/m);
      return { prompt, without, with: withSkill };
    });
}

const WRITTEN = /^RESEARCH-NOTE: WRITTEN (\S+) \((\d+) rows; (\d+) verified, (\d+) unverified\)$/m;
const NOT_WRITTEN = /^RESEARCH-NOTE: NOT WRITTEN \(([^)]*)\)$/m;

/**
 * Returns one line per way the examples break the protocol: the isolated
 * sole writer writes one note at the project's version, whose decision
 * answer keeps facts, options, sourced advice, and risks apart; a free name
 * without the assurance gets no write.
 */
function exampleDifferences(text: string): string[] {
  const differences: string[] = [];
  const [isolated, unassured] = scenariosOf(text);
  if (isolated === undefined || unassured === undefined) return [`examples: ${scenariosOf(text).length} scenarios, not 2`];

  if (!/Note workspace: `[a-z]+`, run `[a-z]+`/.test(isolated.prompt) || !isolated.prompt.includes("you are its only writer")) differences.push("scenario 1: the prompt gives no workspace assurance");
  const notes = isolated.with.split("\n").filter((line) => line.startsWith("# Research: "));
  if (notes.length !== 1) differences.push(`scenario 1: ${notes.length} notes, not 1`);
  const version = /Project versions: \S+ (\d+\.\d+\.\d+)/.exec(isolated.with)?.[1];
  if (version === undefined) differences.push("scenario 1: the note names no project version");
  const rows = isolated.with
    .split("\n")
    .filter((line) => /^\| \d+ \|/.test(line))
    .map((line) =>
      line
        .slice(1, -1)
        .split(" | ")
        .map((cell) => cell.trim()),
    );
  const statusOf = new Map(rows.map((cells) => [cells[0], cells[5]]));
  for (const cells of rows) {
    if (cells[5] === "verified" && cells[4] !== version) differences.push(`scenario 1: row ${cells[0]} is verified for ${cells[4]}, not the project's ${version}`);
  }
  const written = WRITTEN.exec(isolated.with);
  if (written === null) differences.push("scenario 1: no WRITTEN reply");
  else {
    const verified = rows.filter((cells) => cells[5] === "verified").length;
    const counts = [rows.length, verified, rows.length - verified].join("/");
    if ([written[2], written[3], written[4]].join("/") !== counts) differences.push(`scenario 1: the reply counts ${written.slice(2).join("/")}, not ${counts}`);
    if (!written[1]?.startsWith("docs/plans/research/")) differences.push(`scenario 1: the note path ${written[1]} is outside docs/plans/research/`);
  }
  const answer = (label: string) => new RegExp(`^ {3}- ${label}(.*)$`, "m").exec(isolated.with)?.[1];
  if (answer(`Facts at ${version}:`) === undefined) differences.push(`scenario 1: no Facts line at ${version}`);
  if (!/keep the current/.test(answer("Options:") ?? "")) differences.push("scenario 1: the Options line leaves out the current setup");
  const advice = answer("Recommendation:") ?? "";
  const cited = /Rows: ([\d, ]+)\./.exec(advice)?.[1]?.split(", ") ?? [];
  if (cited.length === 0 || cited.some((row) => statusOf.get(row) !== "verified")) differences.push(`scenario 1: the recommendation rests on rows ${cited.join(", ") || "none"}, not verified rows`);
  if (!advice.includes("Advice, not a documented fact.")) differences.push("scenario 1: the recommendation is not marked as advice");
  if (answer("Risks:") === undefined) differences.push("scenario 1: no Risks line");

  if (!unassured.prompt.includes("no workspace assurance")) differences.push("scenario 2: the prompt does not withhold the assurance");
  if (unassured.with.includes("# Research: ") || WRITTEN.test(unassured.with)) differences.push("scenario 2: a note is written without the assurance");
  const refused = NOT_WRITTEN.exec(unassured.with);
  if (refused === null || refused[1]?.includes("docs/plans/research/")) differences.push("scenario 2: no NOT WRITTEN reply without a path");
  return differences;
}

describe("research note protocol: the ledger, the budget, and the refused-write and workspace rules", () => {
  const text = readFileSync(SKILL, "utf8");

  test("the Output format holds the five ledger columns and both status words, and the Workflow every rule", () => {
    expect(contractDifferences(text)).toEqual([]);
  });

  test("a copy without the Read time column, the unverified word, or the refused-write rule is reported", () => {
    const noColumn = text.replace("| Read time |", "| Read |");
    expect(noColumn).not.toBe(text);
    expect(contractDifferences(noColumn)).toEqual(["Output format: no ledger column Read time"]);

    const output = section(text, "Output format");
    const noWord = text.replace(output, output.replaceAll("unverified", "unchecked"));
    expect(noWord).not.toBe(text);
    expect(contractDifferences(noWord)).toEqual(["Output format: no status word unverified"]);

    const noRule = text.replace("do not try another path, and name no note in the reply", "and name the note in the reply");
    expect(noRule).not.toBe(text);
    expect(contractDifferences(noRule)).toEqual(["Workflow: no refused-write rule"]);
  });

  test("a copy with the full budget for every caller, an occupied path allowed, or a write on a free name alone is reported", () => {
    const copies: readonly (readonly [string, string, string, string])[] = [
      ["or the smaller source and row allowance the caller assigned to this topic.", "for every topic.", "lower budget", "the caller's lower budget"],
      ["When a file is already there, or any of this is no longer certain, the write is refused.", "When a file is already there, pick the next free name.", "occupied path", "an occupied path"],
      ["A free name alone never permits a write.", "A free name in the listing is enough to write.", "no assurance", "a free name"],
      ["Direct: in the owner's session with the assurance, you are the sole writer.", "Direct: in the owner's session, you are the writer.", "direct write", "a direct write"],
      ["one basename assigned to this topic alone", "a basename", "assigned write", "an assigned write"],
    ];
    for (const [from, to, id, what] of copies) {
      const copy = text.replace(from, to);
      expect({ what, changed: copy !== text }).toEqual({ what, changed: true });
      expect({ what, differences: contractDifferences(copy) }).toEqual({ what, differences: [`Workflow: no ${id} rule`] });
    }
  });
});

describe("technical-research: one package under research, bound to plan-researcher", () => {
  const files = shippedFiles();

  test("one package under skills/research/, no research-note left, and the persona's sidecar and three wrappers name it", () => {
    expect(bindingDifferences(files)).toEqual([]);
    expect(parseFrontmatter(readFileSync(SKILL, "utf8").split(/\r?\n/)).nested.metadata).toMatchObject({ version: "1.0.0", category: "research", "suggested-model": "anthropic/claude-sonnet-5-5", "suggested-effort": "high" });
  });

  test("workflow metadata, an old package beside the new one, a stale sidecar, and a stale wrapper path are each reported", () => {
    const skill = files.get(`${PACKAGE}/SKILL.md`) ?? "";
    const cases: readonly (readonly [string, (copy: Map<string, string>) => void, string[]])[] = [
      ["workflow metadata", (copy) => copy.set(`${PACKAGE}/SKILL.md`, skill.replace("category: research", "category: workflow")), [`${SKILL_NAME}: metadata category workflow, not research`]],
      ["an old package", (copy) => copy.set(`skills/workflow/${OLD_NAME}/SKILL.md`, skill.replace(`name: ${SKILL_NAME}`, `name: ${OLD_NAME}`)), [`${OLD_NAME}: still shipped at skills/workflow/${OLD_NAME}/SKILL.md`]],
      ["a second technical package", (copy) => copy.set(`skills/workflow/${SKILL_NAME}/SKILL.md`, skill), [`${SKILL_NAME}: packages at ${PACKAGE}/SKILL.md, skills/workflow/${SKILL_NAME}/SKILL.md`]],
      ["a stale sidecar", (copy) => copy.set(`agents/${PERSONA}/skill`, `${OLD_NAME}\n`), [`${PERSONA}/skill: names ${OLD_NAME}, not ${SKILL_NAME}`]],
      [
        "a stale wrapper path",
        (copy) => copy.set(`agents/${PERSONA}/grok-build.md`, (copy.get(`agents/${PERSONA}/grok-build.md`) ?? "").replace(`.grok/skills/${SKILL_NAME}/SKILL.md`, `.grok/skills/${OLD_NAME}/SKILL.md`)),
        [`${PERSONA}/grok-build.md: names ${OLD_NAME}`, `${PERSONA}/grok-build.md: reads ${SKILL_NAME}, ${SKILL_NAME}, ${OLD_NAME}`],
      ],
    ];
    for (const [what, change, expected] of cases) {
      const copy = new Map(files);
      change(copy);
      expect({ what, differences: bindingDifferences(copy) }).toEqual({ what, differences: expected });
    }
  });
});

describe("technical-research: the worked examples", () => {
  const text = readFileSync(EXAMPLES, "utf8");

  test("the isolated sole writer writes one 4.2.0 retry note with sourced advice, and a free name without the assurance gets no write", () => {
    expect(exampleDifferences(text)).toEqual([]);
    expect(text).toContain("RESEARCH-NOTE: WRITTEN docs/plans/research/2026-12-14-acme-queue-retries.md (5 rows; 4 verified, 1 unverified)");
    expect(text).toContain("Project versions: acme-queue 4.2.0, from bun.lock:12.");
  });

  test("a verified 5.0.0-only claim for 4.2.0, unsourced advice, a missing current option, and a write without the assurance are each reported", () => {
    const row3 = "| 5.0.0 | unverified |";
    const cases: readonly (readonly [string, string, string, string[]])[] = [
      ["a verified 5.0.0 row", row3, "| 5.0.0 | verified |", ["scenario 1: row 3 is verified for 5.0.0, not the project's 4.2.0", "scenario 1: the reply counts 5/4/1, not 5/5/0"]],
      ["advice on the 5.0 row", "which an own loop gives up. Rows: 2, 4.", "which an own loop gives up. Rows: 3.", ["scenario 1: the recommendation rests on rows 3, not verified rows"]],
      ["advice stated as fact", "Rows: 2, 4. Advice, not a documented fact.", "Rows: 2, 4.", ["scenario 1: the recommendation is not marked as advice"]],
      ["no current option", "keep the current setup", "drop the queue", ["scenario 1: the Options line leaves out the current setup"]],
      ["no assurance in the prompt", "you are its only writer", "write it", ["scenario 1: the prompt gives no workspace assurance"]],
      [
        "a write without the assurance",
        "RESEARCH-NOTE: NOT WRITTEN (no trusted note workspace assurance; nothing was read or written)",
        "RESEARCH-NOTE: WRITTEN docs/plans/research/2026-12-17-cedar-topic-1.md (5 rows; 4 verified, 1 unverified)",
        ["scenario 2: a note is written without the assurance", "scenario 2: no NOT WRITTEN reply without a path"],
      ],
    ];
    for (const [what, from, to, expected] of cases) {
      const copy = text.replace(from, to);
      expect({ what, changed: copy !== text }).toEqual({ what, changed: true });
      expect({ what, differences: exampleDifferences(copy) }).toEqual({ what, differences: expected });
    }
  });
});
