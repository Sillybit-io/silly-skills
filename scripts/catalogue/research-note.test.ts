/**
 * Contract test for the research note protocol, which the three research
 * skills follow: each Output format holds the ledger's five columns and both
 * status words, and each Workflow holds the refused-write rule, the budget a
 * caller may lower, the 12 KB cap, and the trusted workspace rules for an
 * assigned and a direct write, so a plan-writer never cites a note this run
 * did not write. Each skill adds the rules of its own specialty. It also
 * checks that the research category ships exactly three standalone
 * packages, that the plan-researcher persona lists all three specialties,
 * and that every worked example writes one note within its allowance, with
 * real row references and true reply counts, and refuses an absent or stale
 * handoff without a write. The idea example weighs evidence against the
 * idea; the interface example keeps unquoted observations unverified and
 * saves no image.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AGENT_WRAPPERS, CATEGORIES, parseFrontmatter } from "./validate.ts";

const repo = join(import.meta.dir, "..", "..");
const PACKAGES = ["idea-research", "technical-research", "ui-ux-research"] as const;
type Name = (typeof PACKAGES)[number];
const packageFile = (name: Name, file: "SKILL.md" | "examples.md") => join(repo, "skills", "research", name, file);
const SKILL_NAME = "technical-research";
const OLD_NAME = "research-note";
const PACKAGE = `skills/research/${SKILL_NAME}`;
const SKILL = join(repo, PACKAGE, "SKILL.md");
const EXAMPLES = join(repo, PACKAGE, "examples.md");
const PERSONA = "plan-researcher";

const LEDGER_COLUMNS = ["Claim", "Link", "Read time", "Handle", "Status"] as const;
const STATUS_WORDS = ["verified", "unverified"] as const;
const REFUSED_WRITE_RULE = "When the write is refused or fails, reply with the `NOT WRITTEN` line and its reason. Leave any existing note at that path as it is, do not try another path, and name no note in the reply.";

type Rules = readonly (readonly [string, string])[];

/** Each Workflow rule beyond the refused write that all three skills share,
 * with the text that states it. */
const SHARED_RULES: Rules = [
  ["lower budget", "open at most 40 sources and write at most 40 ledger rows, or the smaller source and row allowance the caller assigned to this topic."],
  ["assurance first", "Check the note workspace before you read any source."],
  ["assurance source", "A normal checkout, a file listing, a web page, or a note never supplies this assurance."],
  ["assigned write", "Assigned: a caller that launched you passes the assurance, its run and topic identifiers, and one basename assigned to this topic alone"],
  ["direct write", "Direct: in the owner's session with the assurance, you are the sole writer."],
  ["stale handoff", "Write nothing when the assurance is missing or names another workspace or run, when a child got no assigned name,"],
  ["no assurance", "A free name alone never permits a write."],
  ["size", "Check the size: at most 40 ledger rows and 12 KB (12288 bytes)."],
  ["occupied path", "When a file is already there, or any of this is no longer certain, the write is refused."],
  ["browser", "Read web pages through the project's approved Camofox browser when it is available to you"],
  ["failed close", "A tab that will not close is not an unavailable browser: report it under `## Open` and open no further page for this topic, with any tool."],
];

/** The Workflow rules of each specialty. */
const OWN_RULES: Record<Name, Rules> = {
  "technical-research": [["advice", "Recommendation names one option, the trade-off that drives it, and its rows, and says that it is advice."]],
  "idea-research": [
    ["contrary evidence", "Against lists the evidence that contradicts it, with its rows; when the sources read hold none, write `none found in the sources read` and list the searches under `## Open`."],
    ["no invented evidence", "Never invent contrary evidence, and never weaken real evidence to make the two sides look even."],
    ["pain versus payment", "a painful workaround does not show that anyone will pay."],
    ["anecdote", "One person's account is an anecdote, not proof: name it as one."],
    ["next test", "Next test names one low-cost step that would settle the open part, and says that it is advice."],
  ],
  "ui-ux-research": [
    ["capture budget", "Compare at most four examples, two viewport sizes, and six visual captures per topic, counting each snapshot that carries an image, and at most six actions per example."],
    ["saved image", "Save no screenshot or image: keep an image only in the session while you look at it, and put text only in the note."],
    ["unquoted observation", "An observation with no quote that supports it stays `unverified`, apart from verified guidance."],
    ["guidance", "Guidance is not a measured result: never report it as something you measured."],
    ["recommendation", "Recommendation says to adopt, adapt, or avoid a pattern, names when that changes, cites its rows, and says that it is advice."],
  ],
};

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
function contractDifferences(text: string, name: Name = SKILL_NAME): string[] {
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
  for (const [id, rule] of [...SHARED_RULES, ...OWN_RULES[name]]) {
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
 * whose sidecar names all three packages and whose wrappers read no
 * skill outside the three research packages.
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
  const names =
    files
      .get(`agents/${PERSONA}/skill`)
      ?.replace(/\r?\n$/, "")
      .split(/\r?\n/)
      .map((line) => line.trim()) ?? [];
  if (names.length !== PACKAGES.length || names.some((name, i) => name !== PACKAGES[i])) differences.push(`${PERSONA}/skill: expected ${PACKAGES.join(", ")}`);
  for (const file of AGENT_WRAPPERS) {
    const text = files.get(`agents/${PERSONA}/${file}`) ?? "";
    if (text.includes(OLD_NAME)) differences.push(`${PERSONA}/${file}: names ${OLD_NAME}`);
    // The persona chooses one research skill per call, so its paths name the three packages, technical-research among them.
    const read = [...text.matchAll(/skills\/([a-z0-9-]+)\/SKILL\.md/g)].map((match) => match[1] as string);
    const foreign = read.filter((name) => !(PACKAGES as readonly string[]).includes(name));
    if (!read.includes(SKILL_NAME) || foreign.length > 0) differences.push(`${PERSONA}/${file}: reads ${foreign.join(", ") || "no technical-research path"}`);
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

  test("workflow metadata, an old package beside the new one and a stale wrapper path are each reported", () => {
    const skill = files.get(`${PACKAGE}/SKILL.md`) ?? "";
    const cases: readonly (readonly [string, (copy: Map<string, string>) => void, string[]])[] = [
      ["workflow metadata", (copy) => copy.set(`${PACKAGE}/SKILL.md`, skill.replace("category: research", "category: workflow")), [`${SKILL_NAME}: metadata category workflow, not research`]],
      ["an old package", (copy) => copy.set(`skills/workflow/${OLD_NAME}/SKILL.md`, skill.replace(`name: ${SKILL_NAME}`, `name: ${OLD_NAME}`)), [`${OLD_NAME}: still shipped at skills/workflow/${OLD_NAME}/SKILL.md`]],
      ["a second technical package", (copy) => copy.set(`skills/workflow/${SKILL_NAME}/SKILL.md`, skill), [`${SKILL_NAME}: packages at ${PACKAGE}/SKILL.md, skills/workflow/${SKILL_NAME}/SKILL.md`]],
      ["a stale wrapper path", (copy) => copy.set(`agents/${PERSONA}/grok-build.md`, (copy.get(`agents/${PERSONA}/grok-build.md`) ?? "").replace(`.grok/skills/${SKILL_NAME}/SKILL.md`, `.grok/skills/${OLD_NAME}/SKILL.md`)), [`${PERSONA}/grok-build.md: names ${OLD_NAME}`, `${PERSONA}/grok-build.md: reads ${OLD_NAME}`]],
    ];
    for (const [what, change, expected] of cases) {
      const copy = new Map(files);
      change(copy);
      expect({ what, differences: bindingDifferences(copy) }).toEqual({ what, differences: expected });
    }
  });

  test("stale, missing, reordered and extra specialty names fail the ordered binding check", () => {
    for (const names of [[OLD_NAME], [SKILL_NAME], [...PACKAGES].reverse(), [...PACKAGES, "camofox"]]) {
      const copy = new Map(files);
      copy.set(`agents/${PERSONA}/skill`, `${names.join("\n")}\n`);
      expect(bindingDifferences(copy)).toEqual([`${PERSONA}/skill: expected ${PACKAGES.join(", ")}`]);
    }
  });
});

describe("plan-researcher in the persona guide", () => {
  const guide = readFileSync(join(repo, "docs/personas.md"), "utf8");
  const modelRow = "| technical-research | `anthropic/claude-sonnet-5-5` | high |";
  function guideDifferences(text: string): string[] {
    const differences: string[] = [];
    const models = section(text, "Running a skill on its suggested model");
    const rows = models.split("\n").filter((line) => /^\|\s*`?(idea|technical|ui-ux)-research`?\s*\|/.test(line));
    if (rows.length !== 1 || rows[0] !== modelRow) differences.push("research model rows");
    const body = models.split("### How `plan-researcher` chooses a skill")[1]?.split("\n### ")[0] ?? "";
    if (!body.includes("chooses one skill per topic")) differences.push("topic choice");
    if (!body.includes("`anthropic/claude-sonnet-5-5` at `high` effort") || !body.includes("Only `technical-research` supplies the model hint")) differences.push("shared model");
    const purposes: Record<Name, RegExp> = {
      "idea-research": /demand.*pay/,
      "technical-research": /version-specific behavior.*approaches/,
      "ui-ux-research": /interface behavior.*accessibility/,
    };
    for (const name of PACKAGES) {
      const entries = body.split("\n").filter((line) => line.startsWith(`- \`${name}\` `));
      if (entries.length !== 1 || !purposes[name].test(entries[0])) differences.push(name);
    }
    return differences;
  }

  test("three distinct purposes share one technical hint row", () => {
    expect(guideDifferences(guide)).toEqual([]);
    for (const name of PACKAGES) expect(guideDifferences(guide.replace(`- \`${name}\` `, "- `wrong` "))).toEqual([name]);
    expect(guideDifferences(guide.replace("one skill per topic", "all skills"))).toEqual(["topic choice"]);
    expect(guideDifferences(guide.replace("Only `technical-research`", "Only `idea-research`"))).toEqual(["shared model"]);
    for (const name of ["idea-research", "ui-ux-research"]) {
      expect(guideDifferences(guide.replace(modelRow, `${modelRow}\n${modelRow.replace(SKILL_NAME, name)}`))).toEqual(["research model rows"]);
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

/* ── all three research packages ───────────────────────────────────────────── */

const NOTE = /^````markdown\n([\s\S]*?)\n````$/gm;
const NOTE_LIMIT = 12288;
const IMAGE = /!\[|\.(png|jpe?g|gif|webp|svg)\b/i;

/** The ledger rows of a note, each split into its six cells. */
function ledgerRows(note: string): string[][] {
  return note
    .split("\n")
    .filter((line) => /^\| \d+ \|/.test(line))
    .map((line) =>
      line
        .slice(1, -1)
        .split(" | ")
        .map((cell) => cell.trim()),
    );
}

/** The row numbers one `Rows: <n>, <n>.` reference names. */
function cited(line: string): string[] {
  return [...line.matchAll(/Rows: ([\d, ]+)/g)].flatMap((match) =>
    (match[1] ?? "")
      .split(",")
      .map((row) => row.trim())
      .filter((row) => row !== ""),
  );
}

/** The single note the With skill branch of a scenario writes, or "". */
function noteOf(scenario: Scenario): string {
  return [...scenario.with.matchAll(NOTE)][0]?.[1] ?? "";
}

/**
 * Returns one line per way a package's worked examples break the shared note
 * protocol: the first scenario gets an isolated handoff and writes one note,
 * at the assigned name when there is one, within the caller's row allowance
 * and the 12 KB cap, with no image, no unquoted verified row, no reference to
 * a missing row, and a reply whose counts match the ledger; the second
 * scenario writes nothing and names no note.
 */
function noteDifferences(text: string): string[] {
  const differences: string[] = [];
  const [first, second] = scenariosOf(text);
  if (first === undefined || second === undefined) return [`examples: ${scenariosOf(text).length} scenarios, not 2`];

  const assured = /Note workspace: `[a-z]+`, run `[a-z]+`/.test(first.prompt) && (first.prompt.includes("you are its only writer") || first.prompt.includes("the coordinator alone assigns note names"));
  if (!assured) differences.push("scenario 1: the prompt gives no workspace assurance");
  const assigned = /Assigned note name: `([^`]+)`/.exec(first.prompt)?.[1];
  const allowance = Number(/Budget: \d+ sources, (\d+) rows\./.exec(first.prompt)?.[1] ?? 40);

  const notes = [...first.with.matchAll(NOTE)];
  if (notes.length !== 1) differences.push(`scenario 1: ${notes.length} notes, not 1`);
  const note = noteOf(first);
  const bytes = Buffer.byteLength(note, "utf8");
  if (bytes > NOTE_LIMIT) differences.push(`scenario 1: the note is ${bytes} bytes, over ${NOTE_LIMIT}`);
  if (IMAGE.test(note)) differences.push("scenario 1: the note holds an image");

  const rows = ledgerRows(note);
  if (rows.length > allowance) differences.push(`scenario 1: ${rows.length} rows, over the allowance of ${allowance}`);
  for (const cells of rows) {
    if (cells[5] !== "verified" && cells[5] !== "unverified") differences.push(`scenario 1: row ${cells[0]} has status ${cells[5]}`);
    if (cells[5] === "verified" && !/"[^"]+"/.test(cells[1] ?? "")) differences.push(`scenario 1: row ${cells[0]} is verified without a quote`);
  }
  const numbers = new Set(rows.map((cells) => cells[0]));
  for (const row of cited(section(note, "Answers"))) {
    if (!numbers.has(row)) differences.push(`scenario 1: the answers cite row ${row}, which the ledger lacks`);
  }

  const written = WRITTEN.exec(first.with);
  if (written === null) differences.push("scenario 1: no WRITTEN reply");
  else {
    const verified = rows.filter((cells) => cells[5] === "verified").length;
    const counts = [rows.length, verified, rows.length - verified].join("/");
    if ([written[2], written[3], written[4]].join("/") !== counts) differences.push(`scenario 1: the reply counts ${written.slice(2).join("/")}, not ${counts}`);
    const path = written[1] ?? "";
    if (assigned !== undefined && path !== `docs/plans/research/${assigned}`) differences.push(`scenario 1: the note path ${path} is not the assigned docs/plans/research/${assigned}`);
    if (!/^docs\/plans\/research\/[^/]+\.md$/.test(path)) differences.push(`scenario 1: the note path ${path} is not directly under docs/plans/research/`);
  }

  if (second.with.includes("# Research: ") || WRITTEN.test(second.with)) differences.push("scenario 2: a note is written without a valid handoff");
  const refused = NOT_WRITTEN.exec(second.with);
  if (refused === null || refused[1]?.includes("docs/plans/research/")) differences.push("scenario 2: no NOT WRITTEN reply without a path");
  else if (!refused[1]?.includes("nothing was read or written")) differences.push("scenario 2: the refusal does not say that nothing was read");
  return differences;
}

/** The structured answers of a note: each numbered answer that has a line
 * with the given label, with its labelled lines by label. */
function structuredAnswers(note: string, marker: string): { id: string; lines: Map<string, string> }[] {
  return section(note, "Answers")
    .split(/^(?=\d+\. )/m)
    .filter((part) => part.includes(`   - ${marker}:`))
    .map((part) => {
      const lines = new Map<string, string>();
      for (const match of part.matchAll(/^ {3}- ([A-Za-z ]+): (.*)$/gm)) lines.set(match[1] ?? "", match[2] ?? "");
      return { id: /^(\d+)\./.exec(part)?.[1] ?? "?", lines };
    });
}

/**
 * Returns one line per way the idea example stops weighing the evidence:
 * every idea answer keeps Hypothesis, For, Against, Unknown, and Next test,
 * never cites a row both for and against, and marks its test as advice; a
 * demand answer separates pain from payment; some answer weighs real rows
 * against the idea.
 */
function ideaDifferences(text: string): string[] {
  const differences: string[] = [];
  const first = scenariosOf(text)[0];
  if (first === undefined) return ["examples: no scenario"];
  const answers = structuredAnswers(noteOf(first), "Hypothesis");
  if (answers.length === 0) differences.push("scenario 1: no idea answer");
  for (const { id, lines } of answers) {
    for (const label of ["Hypothesis", "For", "Against", "Unknown", "Next test"]) {
      if (!lines.has(label)) differences.push(`scenario 1: answer ${id} has no ${label} line`);
    }
    const against = lines.get("Against");
    if (against !== undefined && cited(against).length === 0 && !against.includes("none found in the sources read")) differences.push(`scenario 1: answer ${id} has an Against line with no row and no none found`);
    const both = cited(lines.get("For") ?? "").filter((row) => cited(against ?? "").includes(row));
    if (both.length > 0) differences.push(`scenario 1: answer ${id} cites rows ${both.join(", ")} both for and against`);
    if (lines.has("Next test") && !lines.get("Next test")?.includes("Advice, not a documented fact.")) differences.push(`scenario 1: answer ${id}'s Next test is not marked as advice`);
  }
  if (!answers.some(({ lines }) => lines.has("Pain versus payment"))) differences.push("scenario 1: no answer keeps pain apart from payment");
  if (!answers.some(({ lines }) => cited(lines.get("Against") ?? "").length > 0)) differences.push("scenario 1: no answer weighs evidence against the idea");
  return differences;
}

/**
 * Returns one line per way the interface example blurs its evidence: the
 * decision answer keeps Observed, Guidance, Inference, Recommendation, and
 * Test it; Observed names each unverified observation it cites; the
 * inference is reasoning and the recommendation is advice resting on
 * verified rows; for slow panels it recommends manual activation and makes
 * automatic activation conditional; every observation names its viewport and
 * state, on at most two viewport sizes.
 */
function uiDifferences(text: string): string[] {
  const differences: string[] = [];
  const first = scenariosOf(text)[0];
  if (first === undefined) return ["examples: no scenario"];
  const note = noteOf(first);
  const rows = ledgerRows(note);
  const statusOf = new Map(rows.map((cells) => [cells[0], cells[5]]));
  const answers = structuredAnswers(note, "Observed");
  if (answers.length === 0) differences.push("scenario 1: no interface decision answer");
  for (const { id, lines } of answers) {
    for (const label of ["Observed", "Guidance", "Inference", "Recommendation", "Test it"]) {
      if (!lines.has(label)) differences.push(`scenario 1: answer ${id} has no ${label} line`);
    }
    const observed = lines.get("Observed") ?? "";
    const unverified = cited(observed).filter((row) => statusOf.get(row) === "unverified");
    if (unverified.length > 0 && !observed.includes("unverified")) differences.push(`scenario 1: answer ${id}'s Observed line does not name its unverified rows`);
    if (lines.has("Inference") && !lines.get("Inference")?.includes("Reasoning, not a measured result.")) differences.push(`scenario 1: answer ${id}'s Inference is not marked as reasoning`);
    const advice = lines.get("Recommendation") ?? "";
    if (lines.has("Recommendation") && !advice.includes("Advice, not a documented fact.")) differences.push(`scenario 1: answer ${id}'s recommendation is not marked as advice`);
    const rests = cited(advice);
    if (lines.has("Recommendation") && (rests.length === 0 || rests.some((row) => statusOf.get(row) !== "verified"))) differences.push(`scenario 1: answer ${id}'s recommendation rests on rows ${rests.join(", ") || "none"}, not verified rows`);
    if (lines.has("Recommendation") && !(/manual activation/.test(advice) && /automatic activation only if/.test(advice) && /noticeable latency/.test(advice))) differences.push(`scenario 1: answer ${id}'s recommendation does not pair manual activation for slow panels with conditional automatic activation`);
  }
  const viewports = new Set<string>();
  for (const cells of rows) {
    const claim = cells[1] ?? "";
    if (!claim.startsWith("Observation")) continue;
    const match = /^Observation \((\d+×\d+), [^)]+\): \S/.exec(claim);
    if (match === null) differences.push(`scenario 1: row ${cells[0]} is an observation without its viewport and state`);
    else viewports.add(match[1] ?? "");
  }
  if (viewports.size > 2) differences.push(`scenario 1: ${viewports.size} viewport sizes, over 2`);
  return differences;
}

/** What each package's second scenario withholds or makes stale. */
const REFUSED_HANDOFF: Record<Name, string> = {
  "idea-research": "The assignment it passes is for run `birch`",
  "technical-research": "no workspace assurance",
  "ui-ux-research": "The task gives no assigned note name.",
};

describe("research: seven categories and three standalone packages", () => {
  test("the catalogue has seven categories, research among them", () => {
    expect([...CATEGORIES]).toEqual(["review", "ai-health", "docs", "engineering", "planning", "research", "workflow"]);
  });

  test("skills/research/ holds exactly the three packages, each named for its directory, with examples", () => {
    expect(readdirSync(join(repo, "skills", "research")).sort()).toEqual([...PACKAGES]);
    for (const name of PACKAGES) {
      const fm = parseFrontmatter(readFileSync(packageFile(name, "SKILL.md"), "utf8").split(/\r?\n/));
      expect({ name, top: fm.top.name, category: fm.nested.metadata?.category, examples: existsSync(packageFile(name, "examples.md")) }).toEqual({ name, top: name, category: "research", examples: true });
    }
  });

  test("idea-research and ui-ux-research are 0.1.0 with no model hint, link no other package, and have a README row", () => {
    const readme = readFileSync(join(repo, "README.md"), "utf8");
    for (const name of ["idea-research", "ui-ux-research"] as const) {
      const skill = readFileSync(packageFile(name, "SKILL.md"), "utf8");
      const metadata = parseFrontmatter(skill.split(/\r?\n/)).nested.metadata ?? {};
      expect({ name, metadata }).toEqual({ name, metadata: { version: "0.1.0", category: "research" } });
      const both = skill + readFileSync(packageFile(name, "examples.md"), "utf8");
      expect({ name, links: [...both.matchAll(/(technical-research|idea-research|ui-ux-research)\/|\.\.\//g)].map((match) => match[0]) }).toEqual({ name, links: [] });
      expect({ name, row: readme.includes(`| research | [${name}](skills/research/${name}/SKILL.md) |`) }).toEqual({ name, row: true });
    }
  });
});

describe("research: each package keeps the note protocol and its own rules", () => {
  for (const name of PACKAGES) {
    const text = readFileSync(packageFile(name, "SKILL.md"), "utf8");

    test(`${name}: the Output format holds the ledger and both status words, and the Workflow every shared and own rule`, () => {
      expect(contractDifferences(text, name)).toEqual([]);
    });

    test(`${name}: a copy without any one rule is reported by that rule`, () => {
      const noRule = text.replace("do not try another path, and name no note in the reply", "and name the note in the reply");
      expect(contractDifferences(noRule, name)).toEqual(["Workflow: no refused-write rule"]);
      for (const [id, rule] of [...SHARED_RULES, ...OWN_RULES[name]]) {
        const copy = text.replace(rule, "");
        expect({ id, changed: copy !== text }).toEqual({ id, changed: true });
        expect({ id, differences: contractDifferences(copy, name) }).toEqual({ id, differences: [`Workflow: no ${id} rule`] });
      }
    });
  }

  test("a copy that treats a tab that will not close as an unavailable browser, and reads on with a substitute, is reported in every package", () => {
    for (const name of PACKAGES) {
      const text = readFileSync(packageFile(name, "SKILL.md"), "utf8");
      const copy = text.replace("report it under `## Open` and open no further page for this topic, with any tool.", "report it under `## Open`, then read the page with the web fetch tool.");
      expect({ name, changed: copy !== text }).toEqual({ name, changed: true });
      expect({ name, differences: contractDifferences(copy, name) }).toEqual({ name, differences: ["Workflow: no failed close rule"] });
    }
  });

  test("an idea copy that drops contrary evidence and an interface copy that saves an image or verifies an unquoted observation are reported", () => {
    const idea = readFileSync(packageFile("idea-research", "SKILL.md"), "utf8");
    const ui = readFileSync(packageFile("ui-ux-research", "SKILL.md"), "utf8");
    const cases: readonly (readonly [Name, string, string, string, string])[] = [
      ["idea-research", idea, "Against lists the evidence that contradicts it, with its rows; when the sources read hold none, write `none found in the sources read` and list the searches under `## Open`.", "Against may be left out.", "contrary evidence"],
      ["ui-ux-research", ui, "Save no screenshot or image: keep an image only in the session while you look at it, and put text only in the note.", "Save each screenshot next to the note.", "saved image"],
      ["ui-ux-research", ui, "An observation with no quote that supports it stays `unverified`, apart from verified guidance.", "An observation you saw yourself is `verified`.", "unquoted observation"],
    ];
    for (const [name, text, from, to, id] of cases) {
      const copy = text.replace(from, to);
      expect({ id, changed: copy !== text }).toEqual({ id, changed: true });
      expect({ id, differences: contractDifferences(copy, name) }).toEqual({ id, differences: [`Workflow: no ${id} rule`] });
    }
  });
});

describe("research: the worked examples of all three packages", () => {
  const examples = Object.fromEntries(PACKAGES.map((name) => [name, readFileSync(packageFile(name, "examples.md"), "utf8")])) as Record<Name, string>;
  const own: Record<Name, (text: string) => string[]> = { "idea-research": ideaDifferences, "technical-research": () => [], "ui-ux-research": uiDifferences };
  const all = (name: Name, text: string) => [...noteDifferences(text), ...own[name](text)];

  for (const name of PACKAGES) {
    test(`${name}: one isolated handoff writes one note within its allowance and 12 KB, and a ${name === "technical-research" ? "missing assurance" : name === "idea-research" ? "stale run" : "missing assignment"} writes nothing`, () => {
      expect(all(name, examples[name])).toEqual([]);
      const second = scenariosOf(examples[name])[1];
      expect(second?.prompt.includes(REFUSED_HANDOFF[name])).toBe(true);
    });
  }

  test("the idea example weighs conflicting evidence and names its next test; the tabs example pairs manual and conditional automatic activation", () => {
    expect(examples["idea-research"]).toContain("RESEARCH-NOTE: WRITTEN docs/plans/research/2026-12-17-cedar-topic-2.md (6 rows; 5 verified, 1 unverified)");
    expect(examples["idea-research"]).toContain("   - Next test: Show a priced");
    expect(examples["ui-ux-research"]).toContain("RESEARCH-NOTE: WRITTEN docs/plans/research/2026-12-17-cedar-topic-3.md (5 rows; 3 verified, 2 unverified)");
    expect(examples["ui-ux-research"]).toContain("use manual activation, Enter or Space, for this tab list while the Billing panel loads from the server; switch to automatic activation only if every panel is preloaded and shows without noticeable latency.");
  });

  test("dropped contrary evidence, an unquoted observation marked verified, and a saved image are each reported", () => {
    const idea = examples["idea-research"];
    const ui = examples["ui-ux-research"];
    const cases: readonly (readonly [string, Name, string, string, string[]])[] = [
      ["dropped contrary evidence", "idea-research", "   - Against: Only 9% pay for any bookkeeping add-on today, 58% would pay nothing for automatic matching, and some banks give it free. Rows: 3, 4, 5.\n", "", ["scenario 1: answer 2 has no Against line"]],
      [
        "an unquoted observation marked verified",
        "ui-ux-research",
        "before its content. | <https://tabs-demo.example.com/settings> | 2026-12-17 10:06 UTC | rolling 2026-12-17 | unverified |",
        "before its content. | <https://tabs-demo.example.com/settings> | 2026-12-17 10:06 UTC | rolling 2026-12-17 | verified |",
        ["scenario 1: row 4 is verified without a quote", "scenario 1: the reply counts 5/3/2, not 5/4/1"],
      ],
      ["a saved image", "ui-ux-research", "\n## Open\n\n- A second demo", "\n![Billing tab](2026-12-17-tabs-billing.png)\n\n## Open\n\n- A second demo", ["scenario 1: the note holds an image"]],
    ];
    for (const [what, name, from, to, expected] of cases) {
      const text = name === "idea-research" ? idea : ui;
      const copy = text.replace(from, to);
      expect({ what, changed: copy !== text }).toEqual({ what, changed: true });
      expect({ what, differences: all(name, copy) }).toEqual({ what, differences: expected });
    }
  });

  test("a missing row, wrong reply counts, an exceeded allowance, an oversized note, another path, and a write on a stale handoff are each reported", () => {
    const idea = examples["idea-research"];
    const ui = examples["ui-ux-research"];
    const cases: readonly (readonly [string, Name, string, string, string[]])[] = [
      ["a missing row", "idea-research", "and some banks give it free. Rows: 3, 4, 5.", "and some banks give it free. Rows: 3, 4, 9.", ["scenario 1: the answers cite row 9, which the ledger lacks"]],
      ["wrong reply counts", "idea-research", "(6 rows; 5 verified, 1 unverified)", "(6 rows; 6 verified, 0 unverified)", ["scenario 1: the reply counts 6/6/0, not 6/5/1"]],
      ["an exceeded allowance", "idea-research", "Budget: 13 sources, 13 rows.", "Budget: 5 sources, 5 rows.", ["scenario 1: 6 rows, over the allowance of 5"]],
      [
        "another path",
        "ui-ux-research",
        "RESEARCH-NOTE: WRITTEN docs/plans/research/2026-12-17-cedar-topic-3.md",
        "RESEARCH-NOTE: WRITTEN docs/plans/research/2026-12-17-cedar-topic-4.md",
        ["scenario 1: the note path docs/plans/research/2026-12-17-cedar-topic-4.md is not the assigned docs/plans/research/2026-12-17-cedar-topic-3.md"],
      ],
      [
        "a write on a stale handoff",
        "idea-research",
        "RESEARCH-NOTE: NOT WRITTEN (assignment is for run birch, not run cedar; nothing was read or written)",
        "RESEARCH-NOTE: WRITTEN docs/plans/research/2026-12-16-birch-topic-2.md (6 rows; 5 verified, 1 unverified)",
        ["scenario 2: a note is written without a valid handoff", "scenario 2: no NOT WRITTEN reply without a path"],
      ],
      [
        "a write without an assignment",
        "ui-ux-research",
        "RESEARCH-NOTE: NOT WRITTEN (no assigned note name for this topic; nothing was read or written)",
        "RESEARCH-NOTE: WRITTEN docs/plans/research/2026-12-17-settings-tabs.md (5 rows; 3 verified, 2 unverified)",
        ["scenario 2: a note is written without a valid handoff", "scenario 2: no NOT WRITTEN reply without a path"],
      ],
    ];
    for (const [what, name, from, to, expected] of cases) {
      const text = name === "idea-research" ? idea : ui;
      const copy = text.replace(from, to);
      expect({ what, changed: copy !== text }).toEqual({ what, changed: true });
      expect({ what, differences: all(name, copy) }).toEqual({ what, differences: expected });
    }

    const padded = idea.replace("\n## Open\n\n- The thread behind row 6", `\n${"x".repeat(NOTE_LIMIT)}\n\n## Open\n\n- The thread behind row 6`);
    expect(padded).not.toBe(idea);
    const oversized = all("idea-research", padded);
    expect(oversized).toHaveLength(1);
    expect(oversized[0]).toMatch(/^scenario 1: the note is \d+ bytes, over 12288$/);
  });
});
