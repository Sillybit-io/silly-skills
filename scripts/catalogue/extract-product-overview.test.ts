/**
 * Contract test for the extract-product-overview skill. It checks the shipped
 * files, not a copy of the workflow: the discovery order and the reading
 * budget as references/sources.md states them, the reference links and the
 * File outcomes rows of SKILL.md, and the two worked scenarios in examples.md.
 * Each worked guide must teach in prose outside quotes, answer the five
 * walkthrough questions with facts the input supplies, and agree with its
 * reply; the update scenario must keep every owner statement word for word.
 * The README, CHANGELOG.md, and docs/personas.md must list the skill at its
 * frontmatter version, and the update guidance must agree with File outcomes
 * and the persona wrappers. These are static checks, not a live host run.
 * Each check returns one line per difference, so a test can run it on a copy
 * with one thing broken.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatter } from "./validate.ts";

const repo = join(import.meta.dir, "..", "..");
const SKILL_NAME = "extract-product-overview";
const SKILL_DIR = join(repo, "skills", "docs", SKILL_NAME);
const SKILL = readFileSync(join(SKILL_DIR, "SKILL.md"), "utf8");
const SOURCES_REFERENCE = readFileSync(join(SKILL_DIR, "references", "sources.md"), "utf8");
const ONBOARDING = readFileSync(join(SKILL_DIR, "references", "onboarding.md"), "utf8");
const EXAMPLES = readFileSync(join(SKILL_DIR, "examples.md"), "utf8");
const README = readFileSync(join(repo, "README.md"), "utf8");
const PERSONAS = readFileSync(join(repo, "docs", "personas.md"), "utf8");
const CHANGELOG = readFileSync(join(repo, "CHANGELOG.md"), "utf8");
const INSTALLER = "scripts/agent-install.sh";
const PERSONA = "product-analyst";
const WRAPPERS: Record<string, string> = Object.fromEntries(["opencode.md", "claude-code.md", "grok-build.md"].map((file) => [file, readFileSync(join(repo, "agents", PERSONA, file), "utf8")]));
const GUIDANCE = "Updating a product overview";
const GUIDANCE_ANCHOR = "docs/personas.md#updating-a-product-overview";
const REFERENCES = readdirSync(join(SKILL_DIR, "references"))
  .filter((name) => name.endsWith(".md"))
  .sort();

const TARGET = "docs/product-overview.md";
const RETIRED = "docs/product-overview.previous.md";
const MARKER = /^Product overview · format 1 · \d{4}-\d{2}-\d{2}$/;
const MARKER_LIKE = /^Product overview · format/;
const OPEN_QUESTIONS = "Open questions";
const SOURCES = "Sources";
const BUDGET = ["120 files", "50 searches"] as const;
const RANK_READS = [30, 40, 30, 20] as const;
const LABELS = ["stated", "observed", "owner", "inferred"] as const;
const WRITING_CASES = ["first run", "approved"] as const;
const REQUIRED_CASES = ["unsafe output", "text", "conflict", "competing writer", "link", "first run", "appeared", "no update asked", "sensitive input", "unrecognized", "unresolved", "no consent", "declined", "changed original", "approved", "failed write", "read-back mismatch"] as const;
/** Words that mark the retired slide and backup contract when they appear as an instruction. */
const STALE = [/presentation/i, /\bone slide\b/i, /slides\.md/, /^> Notes:/m, /\bBasis:/, /^- Backup:/m, /speaker notes/i, /\bbackup and read it back\b/i];
const FILE_NAME = /^[\w.-]*\w\.(?:md|mdx|txt|ts|tsx|js|jsx|mjs|cjs|json|jsonc|ya?ml|toml|py|rb|go|rs|sh|html|css|sql|lock)$/i;
/** Framework, runtime, language, and data-store names that mark code-level
 * detail. Matched as whole words, case-sensitive, so plain English words stay out. */
const STACK_NAMES = new Set(
  "React Vue Angular Svelte Next.js Nuxt Remix Django Flask FastAPI Rails Laravel Symfony Node.js Deno Bun TypeScript JavaScript Python Ruby PHP Java Kotlin Golang Elixir Phoenix PostgreSQL Postgres MySQL SQLite MongoDB Redis GraphQL Prisma Drizzle Docker Kubernetes Tailwind Vite Webpack Elysia TanStack Expo SwiftUI".split(
    " ",
  ),
);
const PRICING = /\b(?:price|prices|pricing|fee|fees|cost|costs|charge|charges|paid)\b/i;

/** The five walkthrough questions and the facts from the input that answer them. */
const WALKTHROUGH: { question: string; facts: string[] }[] = [
  { question: "Why limit loans?", facts: ["far fewer kits than members who want them", "fair"] },
  { question: "Who reserves and who hands off?", facts: ["Reserve this kit", "Hand over", "borrower", "steward"] },
  { question: "When is the kit available again?", facts: ["Check in", "Available again"] },
  { question: "What can a blocked borrower do?", facts: ["You already have a kit on loan. Return it before you reserve another."] },
  { question: "Can they renew today?", facts: ["No screen has a renew action", "renew a loan once when nobody else is waiting"] },
];

/** The owner statements of the 0.1.0 copy in the update scenario, one per kind of owner reference. */
const OWNER_STATEMENTS = ["Members of one community workshop who need a tool for a single job.", "Stewards are volunteers, so the desk opens only at set hours.", "Nobody keeps a kit for more than two weeks", "We are starting with the wood shop members and will add the metal shop later."] as const;

/** The text of one `<prefix> <heading>` section, up to the next heading of that level or higher outside a fenced block. */
function section(text: string, heading: string, prefix = "##"): string {
  const lines = text.split(/\r?\n/);
  const start = lines.indexOf(`${prefix} ${heading}`);
  if (start === -1) return "";
  const stop = new RegExp(`^#{1,${prefix.length}} `);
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
    if (fence === "" && stop.test(line)) {
      end = i;
      break;
    }
  }
  return lines.slice(start + 1, end).join("\n");
}

/** Replaces the one line `from`; throws unless it occurs exactly once, so no case edits nothing. */
function swapLine(text: string, from: string, to: string): string {
  const lines = text.split("\n");
  const at = lines.indexOf(from);
  if (at === -1 || lines.lastIndexOf(from) !== at) throw new Error(`not exactly one line: ${from}`);
  return [...lines.slice(0, at), ...(to === "" ? [] : to.split("\n")), ...lines.slice(at + 1)].join("\n");
}

/** Replaces the one occurrence of `from`; throws unless it occurs exactly once. */
function swapText(text: string, from: string, to: string): string {
  const at = text.indexOf(from);
  if (at === -1 || text.lastIndexOf(from) !== at) throw new Error(`not exactly once: ${from.slice(0, 60)}`);
  return text.slice(0, at) + to + text.slice(at + from.length);
}

/** The trimmed cells of each table row in `text` whose first cell matches `first`. */
function rows(text: string, first: (cell: string) => boolean): string[][] {
  return text
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .map((line) =>
      line
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((cell) => cell.trim().replaceAll("`", "")),
    )
    .filter((cells) => first(cells[0] ?? ""));
}

type Fence = { info: string; body: string };

/** The fenced blocks of `text`, outermost only, in order. */
function fences(text: string): Fence[] {
  const lines = text.split("\n");
  const result: Fence[] = [];
  for (let i = 0; i < lines.length; i++) {
    const open = /^(`{3,})(\S*)$/.exec(lines[i] ?? "");
    if (open === null) continue;
    const fence = open[1] ?? "";
    const end = lines.indexOf(fence, i + 1);
    const stop = end === -1 ? lines.length : end;
    result.push({ info: open[2] ?? "", body: lines.slice(i + 1, stop).join("\n") });
    i = stop;
  }
  return result;
}

/** The lines of `text` outside fenced blocks. */
function unfenced(text: string): string[] {
  const result: string[] = [];
  let fence = "";
  for (const line of text.split("\n")) {
    const marker = /^(`{3,})/.exec(line)?.[1];
    if (marker !== undefined && (fence === "" || (marker === fence && line.trim() === fence))) {
      fence = fence === "" ? marker : "";
      continue;
    }
    if (fence === "") result.push(line);
  }
  return result;
}

function bare(word: string): string {
  return word.replace(/^[`"'([*_]+/, "").replace(/[`"')\].,;:!?*_]+$/, "");
}

/** True for a word shaped like a file path or a file name. */
function pathShaped(word: string): boolean {
  const text = bare(word);
  return /[\w-]\/[\w.-]/.test(text) || FILE_NAME.test(text);
}

/** One line per path, endpoint, snake_case name, or stack name in `text`. */
function codeDifferences(where: string, text: string): string[] {
  const differences: string[] = [];
  for (const word of text.split(/\s+/)) {
    const value = bare(word);
    if (value === "") continue;
    if (pathShaped(value)) differences.push(`${where}: path-shaped word ${value}`);
    else if (/^\/[\w:{-]/.test(value)) differences.push(`${where}: endpoint-shaped word ${value}`);
    else if (/[a-z\d]_[a-z\d]/i.test(value)) differences.push(`${where}: code-shaped word ${value}`);
    if (STACK_NAMES.has(value)) differences.push(`${where}: stack name ${value}`);
  }
  return differences;
}

/* ── the catalogue ─────────────────────────────────────────────────────────── */

/** Returns one line per difference between the README, the changelog, the personas guide, and the skill. */
function catalogueDifferences(readme: string, personas: string, changelog: string): string[] {
  const differences: string[] = [];
  const target = `skills/docs/${SKILL_NAME}/SKILL.md`;
  const skillRow = rows(section(readme, "Skills"), (cell) => cell === "docs").find((cells) => cells[1] === `[${SKILL_NAME}](${target})`);
  if (skillRow === undefined) differences.push(`README: no docs row in the Skills table links ${SKILL_NAME} to ${target}`);
  else {
    const stale = STALE.find((pattern) => pattern.test(skillRow[2] ?? ""));
    if (stale !== undefined) differences.push(`README: the ${SKILL_NAME} row holds the retired wording ${stale.source}`);
    if (!(skillRow[2] ?? "").includes(`(${GUIDANCE_ANCHOR})`)) differences.push(`README: the ${SKILL_NAME} row does not link ${GUIDANCE_ANCHOR}`);
  }
  if (!section(readme, "Install").includes(INSTALLER)) differences.push(`README: the Install section does not name ${INSTALLER}`);
  const metadata = parseFrontmatter(SKILL.split(/\r?\n/)).nested.metadata ?? {};
  const named = new RegExp(`\`${SKILL_NAME}\` (\\d+\\.\\d+\\.\\d+)`).exec(changelog)?.[1] ?? "no version";
  if (named !== metadata.version) differences.push(`CHANGELOG: the newest entry names ${SKILL_NAME} ${named}, not ${metadata.version}`);
  const expected = [metadata["suggested-model"] ?? "none", metadata["suggested-effort"] ?? "none set"];
  const modelRow = rows(section(personas, "Running a skill on its suggested model"), (cell) => cell === SKILL_NAME)[0];
  if (modelRow === undefined) differences.push(`${SKILL_NAME}: no suggested-model row in docs/personas.md`);
  else if (modelRow.slice(1, 3).join(" ") !== expected.join(" ")) differences.push(`${SKILL_NAME}: docs/personas.md says ${modelRow.slice(1, 3).join(" ")}, not ${expected.join(" ")}`);
  const startRow = rows(section(personas, "Which agent to start"), (cell) => cell !== "").find((cells) => cells[1] === PERSONA);
  if (startRow === undefined || !(startRow[2] ?? "").includes(SKILL_NAME)) differences.push(`docs/personas.md: no start row names ${PERSONA} and the ${SKILL_NAME} skill`);
  return differences;
}

/** The File outcomes rows: each case, its reply, and whether the reply adds the Warning line, the guide, or the open questions. */
type Outcome = { name: string; reply: string; warning: boolean; guide: boolean; questions: boolean };

function outcomesOf(skill: string): Outcome[] {
  return section(skill, "File outcomes", "###")
    .split("\n")
    .filter((line) => line.startsWith("| ") && !line.startsWith("| Case |") && !line.startsWith("| ---"))
    .map((line) => {
      const cells = line.replace(/^\|/, "").replace(/\|$/, "").split("|");
      const last = cells.at(-1) ?? "";
      return { name: (cells[0] ?? "").trim(), reply: /`([^`]+)`/.exec(last)?.[1] ?? "", warning: last.includes("Warning line"), guide: last.includes("guide below"), questions: last.includes("open questions below") };
    });
}

const GUIDANCE_ROWS = ["approved", "no consent", "conflict", "unrecognized"] as const;
const WRAPPER_ROWS = ["no consent", "conflict"] as const;

/** Returns one line per way the update guidance in docs/personas.md disagrees with File outcomes, the installer, or the persona wrappers. */
function upgradeDifferences(personas: string, skill: string, wrappers: Record<string, string>): string[] {
  const guidance = section(personas, GUIDANCE);
  if (guidance === "") return [`docs/personas.md: no ${GUIDANCE} section`];
  const differences: string[] = [];
  if (!guidance.includes(`\`${TARGET}\``)) differences.push(`docs/personas.md: the guidance does not name ${TARGET}`);
  const commands = fences(guidance).flatMap((fence) => fence.body.split("\n"));
  if (!commands.includes("npx skills update")) differences.push("docs/personas.md: the guidance does not update the skill");
  if (!commands.some((line) => line.includes("agent-install.sh") && line.includes(`--agent ${PERSONA}`) && line.includes("--force"))) differences.push(`docs/personas.md: the guidance does not install ${PERSONA} again with --force`);
  if (!guidance.includes("--model <id> --effort <level>")) differences.push("docs/personas.md: the guidance does not say how to keep a model or effort override");
  const names = outcomesOf(skill).map((outcome) => outcome.name);
  const cited = [...guidance.matchAll(/`([^`]+)` row/g)].map((match) => match[1] ?? "");
  for (const name of new Set(cited)) {
    if (!names.includes(name)) differences.push(`docs/personas.md: the guidance names a ${name} row that File outcomes lacks`);
  }
  for (const name of GUIDANCE_ROWS) {
    if (!cited.includes(name)) differences.push(`docs/personas.md: the guidance does not name the ${name} row`);
  }
  for (const [file, text] of Object.entries(wrappers)) {
    for (const name of WRAPPER_ROWS) {
      if (!text.includes(`\`${name}\` row`)) differences.push(`${PERSONA}/${file}: does not end in the ${name} row the guidance names`);
    }
  }
  const grants = [...(wrappers["opencode.md"] ?? "").matchAll(/- action: edit\n\s+resource: "([^"]+)"\n\s+effect: allow/g)].map((match) => match[1] ?? "");
  if (grants.join(", ") !== TARGET) differences.push(`${PERSONA}/opencode.md: edits ${grants.join(", ") || "nothing"}, not only ${TARGET}`);
  return differences;
}

/* ── the skill ─────────────────────────────────────────────────────────────── */

/** The skill's frontmatter description and every line of its body, templates included. */
function instructionLines(skill: string): string[] {
  const description = /^description: (.*)$/m.exec(skill)?.[1] ?? "";
  return [description, ...skill.slice(skill.indexOf("\n# ")).split("\n")];
}

/** Returns one line per broken link, budget, stale instruction, or retired-path use in the skill. */
function skillDifferences(skill: string, references: readonly string[]): string[] {
  const differences: string[] = [];
  const workflow = section(skill, "Workflow");
  for (const name of references) {
    if (!workflow.includes(`](references/${name})`)) differences.push(`Workflow: no link to references/${name}`);
  }
  const steps = workflow.split("\n").filter((line) => /^\d+\. /.test(line));
  const link = "](references/onboarding.md)";
  if (!steps.some((step) => /^\d+\. Draft\b/.test(step) && step.includes(link))) differences.push("Workflow: the drafting step does not link references/onboarding.md");
  if (!steps.some((step) => /^\d+\. Update\b/.test(step) && step.includes(link))) differences.push("Workflow: the update step does not link references/onboarding.md");
  const flat = workflow.replace(/\s+/g, " ");
  for (const limit of BUDGET) {
    if (!flat.includes(limit)) differences.push(`Workflow: no budget of ${limit}`);
  }
  for (const line of instructionLines(skill)) {
    const prohibits = /\bnever\b/i.test(line);
    for (const pattern of STALE) {
      if (pattern.test(line) && !prohibits) differences.push(`Skill: stale instruction ${pattern.source}: ${line.slice(0, 60)}`);
    }
    // Judge the retired path sentence by sentence, so a never elsewhere in a long step cannot cover it.
    if (line.split(/(?<=[.!?])\s+/).some((sentence) => sentence.includes(RETIRED) && !/\bnever\b/i.test(sentence))) differences.push(`Skill: ${RETIRED} named outside a never rule`);
  }
  // The target is a product document the run found, so a rule that forbids
  // editing found documents must except it, or no write is ever allowed.
  for (const line of skill.split("\n").filter((each) => each.startsWith("- NEVER") && /\bproduct documents?\b/.test(each) && /\b(?:edit|write)\b/.test(each))) {
    if (!line.includes(TARGET)) differences.push(`Skill: a NEVER rule forbids editing the target: ${line.slice(0, 60)}`);
  }
  return differences;
}

/** Returns one line per missing File outcomes row, or a row whose write, confirmation, or reply breaks the update rules. */
function outcomeDifferences(skill: string): string[] {
  const differences: string[] = [];
  const table = rows(section(skill, "File outcomes", "###"), (cell) => cell !== "" && cell !== "Case" && !/^-+$/.test(cell));
  const byCase = new Map(table.map((cells) => [cells[0] ?? "", cells]));
  for (const name of REQUIRED_CASES) {
    if (!byCase.has(name)) differences.push(`File outcomes: no row ${name}`);
  }
  for (const [name, cells] of byCase) {
    const [, , , write = "", check = "", reply = ""] = cells;
    const writes = (WRITING_CASES as readonly string[]).includes(name);
    if (writes) {
      if (!write.includes(TARGET) || !write.endsWith("once")) differences.push(`File outcomes: ${name} does not write the target once`);
      if (!check.includes("read-back")) differences.push(`File outcomes: ${name} has no read-back`);
      if (!reply.startsWith("Written:")) differences.push(`File outcomes: ${name} does not reply Written`);
    } else {
      if (write.includes(TARGET) || /\b(?:create|replace|write|copy)\b/i.test(write)) differences.push(`File outcomes: ${name} writes`);
      if (!reply.startsWith("Not written:")) differences.push(`File outcomes: ${name} does not reply Not written`);
    }
  }
  const approved = byCase.get("approved")?.[2] ?? "";
  if (!approved.includes("in this run")) differences.push("File outcomes: approved needs no yes in this run");
  if (!(byCase.get("sensitive input")?.[2] ?? "").includes("no preview")) differences.push("File outcomes: sensitive input shows a preview");
  const mismatch = byCase.get("read-back mismatch")?.[5] ?? "";
  if (!mismatch.includes("may be damaged") || !mismatch.includes("Warning")) differences.push("File outcomes: read-back mismatch does not warn of damage");
  if (!(byCase.get("text")?.[5] ?? "").includes("guide below")) differences.push("File outcomes: text does not return the guide");
  // Only a write that certainly never began may say that nothing changed; every other unconfirmed write warns.
  if (!(byCase.get("failed write")?.[1] ?? "").includes("never began")) differences.push("File outcomes: failed write does not require that the write never began");
  const damage = byCase.get("read-back mismatch")?.[1] ?? "";
  const uncertain: readonly (readonly [string, string])[] = [
    ["after it began", "a write that failed after it began"],
    ["unknown whether it began", "a write whose start is unknown"],
    ["read-back failed", "a read-back that failed"],
    ["incomplete", "an incomplete read-back"],
    ["differs", "a read-back that differs"],
  ];
  for (const [phrase, what] of uncertain) {
    if (!damage.includes(phrase)) differences.push(`File outcomes: read-back mismatch does not cover ${what}`);
  }
  // A run that cannot ask previews nothing and hands its open questions back; one that asked and heard no yes is another row.
  const noConsent = byCase.get("no consent") ?? [];
  if (!(noConsent[2] ?? "").includes("not asked") || !(noConsent[2] ?? "").includes("no preview")) differences.push("File outcomes: no consent asks or shows a preview");
  if (!(noConsent[5] ?? "").includes("open questions below")) differences.push("File outcomes: no consent returns no open questions");
  if (byCase.has("declined") && !(byCase.get("declined")?.[2] ?? "").includes("asked, not given")) differences.push("File outcomes: declined was not asked");
  return differences;
}

/** Words that tie a reply to what the request asked for rather than to the row the run ended in. */
const BY_REQUEST = /\b(?:request for|asks? for|asked for) text\b/i;

/** Returns one line per rule that gives the full report or the guide to a request for text instead of the `text` row,
 * or leaves an unsafe text request free to get them. The row decides the reply; an unsafe guide is never shown. */
function textReplyRuleDifferences(skill: string): string[] {
  const sentencesOf = (text: string): string[] =>
    unfenced(text)
      .join("\n")
      .split(/(?<=[.!?])\s+/);
  const differences: string[] = [];
  const handback = sentencesOf(section(skill, "The handback block", "###"));
  const grants = handback.filter((sentence) => /\bevery line below\b/i.test(sentence));
  if (grants.length === 0 || grants.some((sentence) => !sentence.includes("`text` row") || BY_REQUEST.test(sentence))) differences.push("Handback: the full report goes to a request for text, not to the `text` row");
  if (!handback.some((sentence) => sentence.includes("`unsafe output`") && /\bno\b[^.]*\bguide\b/i.test(sentence))) differences.push("Handback: no rule keeps the report and the guide out of an unsafe output reply");
  const returns = sentencesOf(section(skill, "Workflow")).filter((sentence) => /\bguide below\b/i.test(sentence));
  if (returns.length === 0 || returns.some((sentence) => !sentence.includes("`text` row") || BY_REQUEST.test(sentence))) differences.push("Workflow: the guide goes to a request for text, not to the `text` row");
  return differences;
}

/* ── discovery and the reading budget ──────────────────────────────────────── */

type Item = { patterns: RegExp[]; words: string[]; scope: string };
type Discovery = { items: Item[]; excludedFolders: string[]; excludedFiles: string[] };

function glob(pattern: string): RegExp {
  return new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^/]+")}$`);
}

/** The discovery list and its exclusions, as references/sources.md states them. */
function parseDiscovery(sources: string): Discovery {
  const text = section(sources, "Discovery list");
  const ticks = (line: string): string[] => [...line.matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? "");
  const items = text
    .split("\n")
    .filter((line) => /^\d+\. /.test(line))
    .map((line) => {
      const tokens = ticks(line);
      return {
        patterns: tokens.filter((token) => token.endsWith(".md")).map(glob),
        words: tokens.filter((token) => /^[a-z]+$/.test(token)),
        scope: tokens.find((token) => token.endsWith("/")) ?? "",
      };
    });
  const exclusions = text.split("\n\n").find((paragraph) => paragraph.startsWith("Nothing under")) ?? "";
  const tokens = ticks(exclusions);
  return { items, excludedFolders: tokens.filter((token) => token.endsWith("/")), excludedFiles: tokens.filter((token) => token.endsWith(".md")) };
}

/** The product documents among `paths`, in the order the discovery list reads them. */
function discover(paths: string[], discovery: Discovery): string[] {
  const itemOf = (path: string): number => {
    const name = path.split("/").at(-1)?.toLowerCase() ?? "";
    return discovery.items.findIndex((item) => item.patterns.some((pattern) => pattern.test(path)) || (item.scope !== "" && path.startsWith(item.scope) && name.endsWith(".md") && item.words.some((word) => name.includes(word))));
  };
  return [...new Set(paths)]
    .filter((path) => !discovery.excludedFiles.includes(path) && !discovery.excludedFolders.some((folder) => path.split("/").includes(folder.replace(/\/$/, ""))))
    .map((path) => ({ path, item: itemOf(path) }))
    .filter(({ item }) => item !== -1)
    .sort((a, b) => a.item - b.item || a.path.length - b.path.length || a.path.localeCompare(b.path))
    .map(({ path }) => path);
}

const INTENT = "docs/product/intent.md";
/** An intent document among thirty generic product documents, plus files discovery must skip. */
const DISCOVERY_FIXTURE = ["README.md", "ROADMAP.md", "AGENTS.md", "CLAUDE.md", "docs/overview.md", ...Array.from({ length: 25 }, (_, i) => `docs/brief-${String(i + 1).padStart(2, "0")}.md`), INTENT, RETIRED, "node_modules/kit/docs/product/intent.md", "src/app.ts"];

/** Returns one line per broken rule of discovery order, exclusion, or budget in references/sources.md. */
function discoveryDifferences(sources: string): string[] {
  const differences: string[] = [];
  const budget = rows(section(sources, "Reading budget"), (cell) => /^\d\. /.test(cell)).map((cells) => Number(cells[1]));
  if (budget.join(",") !== RANK_READS.join(",")) differences.push(`Budget: reads by rank ${budget.join(", ")}; expected ${RANK_READS.join(", ")}`);
  const flat = section(sources, "Reading budget").replace(/\s+/g, " ");
  for (const limit of BUDGET) {
    if (!flat.includes(limit)) differences.push(`Budget: no ceiling of ${limit}`);
  }
  const reads = budget[0] ?? 0;
  const found = discover(DISCOVERY_FIXTURE, parseDiscovery(sources));
  if (found.length !== 31) differences.push(`Discovery: ${found.length} documents found; expected 31`);
  if (found.includes(RETIRED)) differences.push("Discovery: the retired backup path is found");
  const rank = found.indexOf(INTENT);
  if (rank === -1 || rank >= reads) differences.push(`Discovery: ${INTENT} is not among the first ${reads} documents (rank ${rank + 1})`);
  if (found.length - reads !== 1) differences.push(`Discovery: ${Math.max(found.length - reads, 0)} documents not read; expected 1`);
  return differences;
}

/* ── the worked scenarios ──────────────────────────────────────────────────── */

type Scenario = { prompt: string; without: string; with: string };

function scenarios(examples: string): Scenario[] {
  return examples
    .split(/^## Prompt$/m)
    .slice(1)
    .map((part) => {
      const text = `## Prompt${part}`;
      return { prompt: section(text, "Prompt"), without: section(text, "Without skill"), with: section(text, "With skill") };
    });
}

function block(text: string, first: (line: string) => boolean): string {
  return fences(text).find((fence) => first(fence.body.split("\n")[0] ?? ""))?.body ?? "";
}

const guideOf = (scenario: Scenario): string => block(scenario.with, (line) => /^# \S/.test(line));
const replyOf = (scenario: Scenario): string => block(scenario.with, (line) => /^(?:Not )?[Ww]ritten/.test(line));
const previewOf = (scenario: Scenario): string => block(scenario.with, (line) => line.startsWith("Update preview for"));

type Part = { title: string; lines: string[] };

/** The guide's H2 sections, outside fenced blocks. */
function parts(guide: string): Part[] {
  const result: Part[] = [];
  for (const line of unfenced(guide)) {
    if (line.startsWith("## ")) result.push({ title: line.slice(3), lines: [] });
    else result.at(-1)?.lines.push(line);
  }
  return result;
}

const bodyParts = (guide: string): Part[] => parts(guide).filter((part) => part.title !== OPEN_QUESTIONS && part.title !== SOURCES);

/** The guide's prose before Open questions, outside fenced blocks and quote blocks. */
function bodyText(guide: string): string {
  const lines = unfenced(guide);
  const end = lines.indexOf(`## ${OPEN_QUESTIONS}`);
  return lines
    .slice(0, end === -1 ? lines.length : end)
    .filter((line) => !line.startsWith(">"))
    .join("\n");
}

function questionsOf(guide: string): string[] {
  return (parts(guide).find((part) => part.title === OPEN_QUESTIONS)?.lines ?? []).filter((line) => /^\d+\. /.test(line));
}

function documentsOf(guide: string): { path: string; state: string }[] {
  const lines = parts(guide).find((part) => part.title === SOURCES)?.lines ?? [];
  const at = lines.indexOf("Product documents:");
  return lines.slice(at + 1).flatMap((line) => {
    const match = /^- (?:`([^`]+)`|(withheld): a path that is not safe to name) — (read|not read)$/.exec(line);
    return match === null ? [] : [{ path: match[1] ?? match[2] ?? "", state: match[3] ?? "" }];
  });
}

const WITHHELD = "withheld";
/** The one entry of a Product documents list when discovery found no product document. */
const NONE_FOUND = "- none found";

/** The Sources lines that are source groups: bullets that name no document, no withheld document, and not none found. */
function sourceGroups(guide: string): string[] {
  return (parts(guide).find((part) => part.title === SOURCES)?.lines ?? []).filter((line) => line.startsWith("- ") && !line.startsWith("- `") && !line.startsWith(`- ${WITHHELD}:`) && line !== NONE_FOUND);
}

/** The state of the Product documents list: it lists documents, says none found alone, mixes the two, or is missing or empty. */
function inventoryOf(guide: string): "documents" | "none found" | "mixed" | "empty" {
  const lines = parts(guide).find((part) => part.title === SOURCES)?.lines ?? [];
  const at = lines.indexOf("Product documents:");
  if (at === -1) return "empty";
  const none = lines.slice(at + 1).includes(NONE_FOUND);
  const documents = documentsOf(guide).length > 0;
  if (none) return documents ? "mixed" : "none found";
  return documents ? "documents" : "empty";
}

/** True for a path that names a person or a personal folder: an email address, a home folder, or a top-level personal folder. */
function unsafePath(path: string): boolean {
  return path.includes("@") || path.startsWith("~") || /^(?:home|Users)\//.test(path);
}

/** Returns one line per broken rule of format 1 in a worked guide. */
function guideDifferences(guide: string, sources: string): string[] {
  const differences: string[] = [];
  const lines = unfenced(guide);
  const head = lines.filter((line) => line.trim() !== "");
  if (!/^# \S/.test(head[0] ?? "")) differences.push("Guide: no title line");
  if (!MARKER.test(head[1] ?? "")) differences.push("Guide: no marker line after the title");
  if (lines.filter((line) => MARKER_LIKE.test(line)).length > 1) differences.push("Guide: more than one marker line");
  const titles = parts(guide).map((part) => part.title);
  if (titles.slice(-2).join(",") !== `${OPEN_QUESTIONS},${SOURCES}`) differences.push("Guide: Open questions and Sources are not the last two sections");
  const body = bodyParts(guide);
  if (body.length === 0) differences.push("Guide: no section before Open questions");
  for (const part of parts(guide)) {
    if (part.lines.some((line) => line.startsWith(">"))) differences.push(`Guide: a quote block in ${part.title}`);
  }
  for (const part of body) {
    const prose = part.lines.filter((line) => line.trim() !== "" && !/^(?:>|- |\d+\. |\||Owner: |Conflict: )/.test(line));
    if (prose.length === 0) differences.push(`Guide: ${part.title} has no prose outside quotes and lists`);
  }
  const text = bodyText(guide);
  if (!text.split("\n").some((line) => /^\d+\. /.test(line))) differences.push("Guide: no numbered steps in the body");
  for (const line of text.split("\n").slice(1)) differences.push(...codeDifferences("Guide", line));
  const questions = questionsOf(guide);
  questions.forEach((question, i) => {
    if (!question.startsWith(`${i + 1}. `) || !/\? — \S/.test(question)) differences.push(`Guide: open question ${i + 1} is not a numbered question with a reason`);
  });
  for (const match of text.matchAll(/\(open question (\d+)\)/g)) {
    if (Number(match[1]) > questions.length) differences.push(`Guide: a pointer to open question ${match[1]}, which does not exist`);
  }
  const groups = sourceGroups(guide);
  if (groups.length === 0) differences.push("Guide: Sources has no source groups");
  for (const group of groups) {
    if (!(LABELS as readonly string[]).some((label) => group.endsWith(`— ${label}`))) differences.push(`Guide: a source group with no kind of evidence: ${group.slice(0, 40)}`);
  }
  const documents = documentsOf(guide);
  // A guide whose discovery found no product document lists none found, alone; an empty list is still missing evidence.
  const inventory = inventoryOf(guide);
  if (inventory === "empty") differences.push("Guide: no Product documents list");
  if (inventory === "mixed") differences.push("Guide: the Product documents list says none found beside a document");
  const discovery = parseDiscovery(sources);
  const seen = new Set<string>();
  for (const { path } of documents) {
    if (path === WITHHELD) continue;
    if (unsafePath(path)) differences.push(`Guide: ${path} is not safe to name`);
    if (discover([path], discovery).length === 0) differences.push(`Guide: ${path} is not a product document`);
    if (seen.has(path)) differences.push(`Guide: ${path} is named twice`);
    seen.add(path);
  }
  return differences;
}

/** Returns one line per walkthrough question the guide body does not answer with the input's own facts. */
function walkthroughDifferences(guide: string, input: string): string[] {
  const differences: string[] = [];
  const text = bodyText(guide).toLowerCase();
  const given = input.toLowerCase();
  for (const { question, facts } of WALKTHROUGH) {
    for (const fact of facts) {
      if (!given.includes(fact.toLowerCase())) differences.push(`Walkthrough: ${question} rests on "${fact}", which the input does not supply`);
      else if (!text.includes(fact.toLowerCase())) differences.push(`Walkthrough: ${question} is not answered outside quotes: "${fact}"`);
    }
  }
  const renewal = text.split("\n").find((line) => line.includes("renew a loan once"));
  if (renewal !== undefined && !renewal.includes("(planned)")) differences.push("Walkthrough: the planned renewal is not marked (planned)");
  const priced = PRICING.exec(text)?.[0];
  if (priced !== undefined) differences.push(`Walkthrough: a pricing claim (${priced})`);
  return differences;
}

function handbackValue(lines: string[], name: string): string | undefined {
  const line = lines.find((each) => each.startsWith(`- ${name}: `));
  return line?.slice(`- ${name}: `.length);
}

const REPORT_LINES = (fences(section(SKILL, "The handback block", "###"))[0]?.body ?? "")
  .split("\n")
  .flatMap((line) => /^- ([^:]+): /.exec(line)?.[1] ?? [])
  .filter((name) => name !== "Next" && name !== "Warning");

/** Returns one line per handback line that disagrees with the guide it reports. */
function replyDifferences(reply: string, guide: string): string[] {
  const lines = reply.split("\n");
  const words = /^Written: `docs\/product-overview\.md` — (\d+) words\.$/.exec(lines[0] ?? "")?.[1];
  const differences = Number(words) === guide.split(/\s+/).filter(Boolean).length ? [] : ["Reply: the word count differs from the guide"];
  return [...differences, ...countDifferences(lines, guide)];
}

/** Returns one line per count or report line of a Written or text reply that disagrees with its guide. */
function countDifferences(lines: string[], guide: string): string[] {
  const differences: string[] = [];
  const questions = questionsOf(guide);
  const at = lines.findIndex((line) => line.startsWith("- Open questions: "));
  const listed = at === -1 ? [] : lines.slice(at + 1).filter((line) => /^\d+\. /.test(line));
  const open = questions.length === 0 ? "none" : `${questions.length}, each on its own numbered line below`;
  if (handbackValue(lines, OPEN_QUESTIONS) !== open || listed.join("\n") !== questions.join("\n")) differences.push("Reply: the open questions differ from the guide's Open questions");
  const documents = documentsOf(guide);
  const unread = documents.filter((each) => each.state === "not read").map((each) => each.path);
  const expected = `${documents.length - unread.length} checked of ${documents.length} found; not read: ${unread.length === 0 ? "none" : unread.join(", ")}`;
  if (handbackValue(lines, "Product documents") !== expected) differences.push("Reply: the Product documents line differs from the guide's list");
  const body = unfenced(guide);
  const conflicts = body.filter((line) => line.startsWith("Conflict: ")).length;
  if (handbackValue(lines, "Conflicts") !== (conflicts === 0 ? "none found" : `${conflicts}, marked in the guide`)) differences.push("Reply: the Conflicts line differs from the guide's Conflict paragraphs");
  const owners = body.filter((line) => line.startsWith("Owner: ")).length;
  const kept = handbackValue(lines, "Owner statements") ?? "";
  if (owners === 0 ? kept !== "none" : Number(/^(\d+) kept/.exec(kept)?.[1]) !== owners) differences.push("Reply: the Owner statements line differs from the guide's Owner paragraphs");
  for (const name of REPORT_LINES) {
    if (handbackValue(lines, name) === undefined) differences.push(`Reply: no ${name} line`);
  }
  if (lines.some((line) => /^- (?:Next|Warning): /.test(line))) differences.push("Reply: a Written or text reply holds a Next or Warning line");
  return differences;
}

const WARNING_LINE = (fences(section(SKILL, "The handback block", "###"))[0]?.body ?? "").split("\n").find((line) => line.startsWith("- Warning: ")) ?? "";

/** Returns one line per way a Not written reply breaks its File outcomes row. Only a text reply carries the guide. */
function handbackDifferences(reply: string, skill: string): string[] {
  const lines = reply.split("\n");
  const outcome = outcomesOf(skill).find((each) => each.reply.startsWith("Not written: ") && lines[0] === `${each.reply}.`);
  if (outcome === undefined) return [`Reply: "${(lines[0] ?? "").slice(0, 60)}" is not a Not written reply of File outcomes`];
  const start = lines.findIndex((line) => /^# \S/.test(line));
  const head = start === -1 ? lines : lines.slice(0, start);
  const guide = start === -1 ? "" : lines.slice(start).join("\n");
  if (outcome.guide) return guide === "" ? ["Reply: a text reply carries no guide"] : countDifferences(head, guide);
  const differences: string[] = [];
  if (guide !== "" || head.some((line) => MARKER_LIKE.test(line))) differences.push(`Reply: the ${outcome.name} reply carries the guide`);
  if (head.filter((line) => line.startsWith("- Next: ")).length !== 1) differences.push(`Reply: the ${outcome.name} reply has no single Next line`);
  const warnings = head.filter((line) => line.startsWith("- Warning: "));
  if (outcome.warning ? warnings.length !== 1 : warnings.length > 0) differences.push(`Reply: the ${outcome.name} reply's Warning line does not match its row`);
  else if (outcome.warning) differences.push(...warningDifferences(outcome.name, warnings[0] ?? ""));
  if (outcome.questions) {
    const at = head.findIndex((line) => line.startsWith("- Open questions: "));
    const after = at === -1 ? [] : head.slice(at + 1).filter((line) => line.trim() !== "" && !/^- (?:Next|Warning): /.test(line));
    const expected = after.length === 0 ? "none" : `${after.length}, each on its own numbered line below`;
    const numbered = after.every((line, i) => line.startsWith(`${i + 1}. `) && /\? — \S/.test(line));
    if (at === -1 || handbackValue(head, OPEN_QUESTIONS) !== expected || !numbered) differences.push(`Reply: the ${outcome.name} reply's open questions do not match its Open questions line`);
  }
  const allowed = outcome.questions ? /^(?:- (?:Next|Warning|Open questions): |\d+\. )/ : /^- (?:Next|Warning): /;
  const other = head.slice(1).filter((line) => line.trim() !== "" && !allowed.test(line));
  if (other.length > 0) differences.push(`Reply: the ${outcome.name} reply holds more than its reason, Next, ${outcome.questions ? "and open questions" : "and Warning"} lines`);
  return differences;
}

/** Returns one line per safety condition a Warning line leaves out: the target, that damage is possible rather than
 * certain, inspecting the file, restoring the person's own copy, and what Git can restore. The wording is free. */
function warningDifferences(name: string, line: string): string[] {
  const text = line.slice("- Warning: ".length);
  const conditions: readonly (readonly [boolean, string])[] = [
    [text.includes(`\`${TARGET}\``), "the target"],
    [/\bmay\b/.test(text), "that damage is possible"],
    [/\binspect\b/i.test(text), "inspecting the file"],
    [/\brestore\b/i.test(text) && /\bown copy\b/i.test(text), "restoring your own copy"],
    [/\bGit\b/.test(text) && /\bonly\b/.test(text) && /\bcommit\b/.test(text), "what Git can restore"],
  ];
  const differences = conditions.filter(([holds]) => !holds).map(([, what]) => `Reply: the ${name} reply's Warning line does not name ${what}`);
  if (/\bwrite (?:began|started)\b/i.test(text)) differences.push(`Reply: the ${name} reply's Warning line says the write began`);
  return differences;
}

/** Returns one line per recognition rule of references/onboarding.md that a copy at the target path breaks. A shell
 * with the right headings and empty sections is not recognized; body headings may say anything. */
function recognitionDifferences(copy: string, onboarding: string): string[] {
  const lines = unfenced(copy);
  const head = lines.filter((line) => line.trim() !== "");
  const sections = parts(copy);
  const hasText = (part: Part | undefined, keep: (line: string) => boolean): boolean => (part?.lines ?? []).some((line) => line.trim() !== "" && keep(line));
  const differences: string[] = [];
  if (MARKER.test(head[1] ?? "")) {
    if (!/^# \S/.test(head[0] ?? "")) differences.push("Format 1: no title line");
    if (lines.filter((line) => MARKER_LIKE.test(line)).length !== 1) differences.push("Format 1: not exactly one marker line");
    const titles = sections.map((part) => part.title);
    if (titles.length < 3 || titles.slice(-2).join(",") !== `${OPEN_QUESTIONS},${SOURCES}`) differences.push("Format 1: no body section, or Open questions and Sources are not the last two sections");
    const prose = (line: string): boolean => !/^(?:#|>|- |\d+\. |\||Owner: |Conflict: |Product overview · )/.test(line);
    const opening = lines.slice(
      lines.indexOf(head[1] ?? "") + 1,
      lines.findIndex((line) => line.startsWith("## ")),
    );
    if (!opening.some((line) => line.trim() !== "" && prose(line))) differences.push("Format 1: no opening prose");
    for (const part of bodyParts(copy)) {
      if (!hasText(part, prose)) differences.push(`Format 1: ${part.title} holds no prose`);
    }
    const questions = sections.find((part) => part.title === OPEN_QUESTIONS);
    if (!hasText(questions, (line) => /^\d+\. /.test(line) || line === "None.")) differences.push("Format 1: Open questions holds neither a question nor None.");
    const inventory = inventoryOf(copy);
    if (sourceGroups(copy).length === 0 || inventory === "empty" || inventory === "mixed") differences.push("Format 1: Sources holds no source group or no Product documents entry");
    return differences;
  }
  if (!/^# .+: product overview$/.test(head[0] ?? "") || !/^Written by extract-product-overview on \d{4}-\d{2}-\d{2}\.$/.test(head[1] ?? "")) return ["Neither format: no format 1 marker and no 0.1.0 title and marker"];
  const expected = legacyTitles(onboarding);
  const titles = sections.map((part) => part.title).filter((title) => !/^What people can do: \S/.test(title));
  const areas = sections.filter((part) => /^What people can do: \S/.test(part.title)).length;
  if (titles.join(",") !== expected.join(",") || areas > 3) differences.push("0.1.0: the titles are not the ones the reference lists");
  for (const part of sections) {
    const first = part.lines.find((line) => line.trim() !== "") ?? "";
    if (!/^\*\*\S.*\*\*$/.test(first)) differences.push(`0.1.0: ${part.title} opens with no headline`);
  }
  if (
    !hasText(
      sections.find((part) => part.title === SOURCES),
      (line) => /^>? ?- \S/.test(line),
    )
  )
    differences.push("0.1.0: Sources names no source");
  return differences;
}

/** Returns one line per preview line that disagrees with the earlier copy it names or the guide that would replace it. */
function previewDifferences(preview: string, earlier: string, guide: string): string[] {
  const differences: string[] = [];
  const lines = preview.split("\n");
  const current = unfenced(earlier)
    .map((line) => /^Product overview · format 1 · (\d{4}-\d{2}-\d{2})$/.exec(line)?.[1])
    .find((date) => date !== undefined);
  const legacy = /^Written by extract-product-overview on (\d{4}-\d{2}-\d{2})\.$/m.exec(earlier)?.[1];
  const [format, date] = current !== undefined ? ["format 1", current] : ["the 0.1.0 format", legacy ?? "no date"];
  const opening = parts(earlier)[0]?.lines.find((line) => line.trim() !== "") ?? "";
  const words = earlier.split(/\s+/).filter(Boolean).length;
  if (handbackValue(lines, "Current copy") !== `${format}, dated ${date}, ${words} words, opening "${opening}"`) differences.push("Preview: the Current copy line differs from the earlier copy");
  const move = current !== undefined ? "stays format 1" : "moves from the 0.1.0 format to format 1";
  if (handbackValue(lines, "Format") !== move) differences.push("Preview: the Format line differs from the earlier copy's format");
  const owners = unfenced(guide).filter((line) => line.startsWith("Owner: "));
  const kept = handbackValue(lines, "Owner statements") ?? "";
  if (Number(/^(\d+) kept word for word/.exec(kept)?.[1]) !== owners.length) differences.push("Preview: the owner count differs from the guide's Owner paragraphs");
  for (const line of unfenced(earlier).filter((each) => each.startsWith("Owner: "))) {
    if (!owners.includes(line) && !kept.includes(line.slice("Owner: ".length))) differences.push(`Preview: "${line}" is neither kept nor named as superseded`);
  }
  differences.push(...previewSafetyDifferences(preview));
  return differences;
}

/** Returns one line per safety condition a preview leaves out: a closing question that asks for a yes or a no, and
 * that Git can restore the file only from a commit the person made. The wording is free, as for the Warning line. */
function previewSafetyDifferences(preview: string): string[] {
  const lines = preview.trimEnd().split("\n");
  const last = lines.at(-1) ?? "";
  const differences: string[] = [];
  if (!last.includes("?") || !/\byes\b/i.test(last) || !/\bno\b/i.test(last)) differences.push("Preview: the last line does not ask for a yes or no");
  const git = (line: string): boolean => /\bGit\b/.test(line) && /\bonly\b/i.test(line) && /\bcommit\b/i.test(line) && /\b(?:restore|recover|bring (?:it )?back)\b/i.test(line);
  if (!lines.some(git)) differences.push("Preview: no line says that Git can restore the file only from a commit");
  return differences;
}

/** Returns one line per owner statement of the 0.1.0 copy that the new guide does not keep word for word. */
function ownerDifferences(legacy: string, guide: string): string[] {
  const differences: string[] = [];
  const kept = unfenced(guide).filter((line) => line.startsWith("Owner: "));
  for (const statement of OWNER_STATEMENTS) {
    if (!legacy.includes(statement)) differences.push(`Owner: the 0.1.0 copy does not hold "${statement}"`);
    else if (!kept.includes(`Owner: ${statement}`)) differences.push(`Owner: "${statement}" is not kept word for word`);
  }
  return differences;
}

/** The 0.1.0 titles that references/onboarding.md lists, in order. */
function legacyTitles(onboarding: string): string[] {
  const line = section(onboarding, "The 0.1.0 format", "###")
    .split("\n")
    .find((each) => each.startsWith("- its H2 titles are"));
  return [...(line ?? "").matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? "");
}

/** Returns one line per way the scenarios break their pairing, a retired-path use, or a disagreement with File outcomes. */
function scenarioDifferences(examples: string, skill: string, onboarding: string): string[] {
  const differences: string[] = [];
  const all = scenarios(examples);
  if (all.length !== 2) differences.push(`Examples: ${all.length} scenarios; expected 2`);
  const outcomes = rows(section(skill, "File outcomes", "###"), (cell) => (WRITING_CASES as readonly string[]).includes(cell));
  all.forEach((scenario, i) => {
    const name = `Scenario ${i + 1}`;
    if (fences(scenario.prompt).length === 0) differences.push(`${name}: the prompt supplies no fenced input`);
    if (fences(scenario.without).length === 0) differences.push(`${name}: the without-skill branch shows no artefact`);
    if (guideOf(scenario) === "" || replyOf(scenario) === "") differences.push(`${name}: the with-skill branch shows no guide or no reply`);
    for (const output of [guideOf(scenario), replyOf(scenario), previewOf(scenario)]) {
      if (output.includes(RETIRED)) differences.push(`${name}: an output names ${RETIRED}`);
    }
    const row = outcomes[i]?.[0] ?? "";
    if (!scenario.with.includes(`\`${row}\` row`)) differences.push(`${name}: the with-skill branch does not name the ${row} row`);
  });
  const update = all[1];
  if (update !== undefined) {
    const legacy = block(update.prompt, (line) => line.endsWith(": product overview"));
    const titles = unfenced(legacy)
      .filter((line) => line.startsWith("## "))
      .map((line) => line.slice(3));
    if (titles.join(",") !== legacyTitles(onboarding).join(",")) differences.push("Scenario 2: the earlier copy is not in the 0.1.0 format the reference describes");
    if (!/^Written by extract-product-overview on \d{4}-\d{2}-\d{2}\.$/m.test(legacy)) differences.push("Scenario 2: the earlier copy has no 0.1.0 marker line");
    const preview = previewOf(update);
    const count = Number(/, (\d+) words,/.exec(preview)?.[1]);
    if (count !== legacy.split(/\s+/).filter(Boolean).length) differences.push("Scenario 2: the preview's word count differs from the earlier copy");
    const owners = unfenced(guideOf(update)).filter((line) => line.startsWith("Owner: ")).length;
    if (Number(/^- Owner statements: (\d+) kept/m.exec(preview)?.[1]) !== owners) differences.push("Scenario 2: the preview's owner count differs from the guide");
    if (previewSafetyDifferences(preview).length > 0) differences.push("Scenario 2: the preview does not ask for a yes or does not say what Git can restore");
  }
  return differences;
}

/* ── tests ─────────────────────────────────────────────────────────────────── */

describe("extract-product-overview: the README, the changelog, and the personas guide", () => {
  test("happy: the README links the skill and its update guidance, the newest changelog entry names the frontmatter version, and the guide's rows equal the frontmatter and name the persona", () => {
    expect(catalogueDifferences(README, PERSONAS, CHANGELOG)).toEqual([]);
  });

  test("failure: a guide without the suggested-model row is reported", () => {
    const copy = PERSONAS.split("\n")
      .filter((line) => !line.startsWith(`| ${SKILL_NAME} |`))
      .join("\n");
    expect(copy).not.toBe(PERSONAS);
    expect(catalogueDifferences(README, copy, CHANGELOG)).toEqual([`${SKILL_NAME}: no suggested-model row in docs/personas.md`]);
  });

  const version = parseFrontmatter(SKILL.split(/\r?\n/)).nested.metadata?.version ?? "";
  const readmeRow = README.split("\n").find((line) => line.startsWith(`| docs | [${SKILL_NAME}]`)) ?? "";
  const startRow = PERSONAS.split("\n").find((line) => line.includes(`| ${PERSONA} |`) && line.includes(SKILL_NAME)) ?? "";
  const shipped = { readme: README, personas: PERSONAS, changelog: CHANGELOG };
  const cases: { name: string; readme: string; personas: string; changelog: string; differences: string[] }[] = [
    { name: "an Unreleased entry with another version", ...shipped, changelog: swapText(CHANGELOG, `\`${SKILL_NAME}\` ${version},`, `\`${SKILL_NAME}\` 0.2.0,`), differences: [`CHANGELOG: the newest entry names ${SKILL_NAME} 0.2.0, not ${version}`] },
    { name: "a README row that still promises a presentation", ...shipped, readme: swapLine(README, readmeRow, readmeRow.replace("Writes one product overview", "Writes one presentation-ready product overview")), differences: [`README: the ${SKILL_NAME} row holds the retired wording presentation`] },
    { name: "a README row without the update guidance link", ...shipped, readme: swapLine(README, readmeRow, readmeRow.replace(` Coming from 0.1.0? Read [${GUIDANCE}](${GUIDANCE_ANCHOR}).`, "")), differences: [`README: the ${SKILL_NAME} row does not link ${GUIDANCE_ANCHOR}`] },
    { name: "a README Skills table without the skill", ...shipped, readme: swapLine(README, readmeRow, ""), differences: [`README: no docs row in the Skills table links ${SKILL_NAME} to skills/docs/${SKILL_NAME}/SKILL.md`] },
    { name: "a start row without the persona", ...shipped, personas: swapLine(PERSONAS, startRow, ""), differences: [`docs/personas.md: no start row names ${PERSONA} and the ${SKILL_NAME} skill`] },
  ];

  for (const { name, readme, personas, changelog, differences } of cases) {
    test(`failure: ${name} is reported`, () => {
      expect([readme, personas, changelog]).not.toEqual([README, PERSONAS, CHANGELOG]);
      expect(catalogueDifferences(readme, personas, changelog)).toEqual(differences);
    });
  }
});

describe("extract-product-overview: the update guidance and the persona wrappers", () => {
  test("happy: the guidance names only File outcomes rows, refreshes both installed parts, and agrees with the wrappers on the child and stale-pair rows and the one edit path", () => {
    expect(upgradeDifferences(PERSONAS, SKILL, WRAPPERS)).toEqual([]);
  });

  const guidance = section(PERSONAS, GUIDANCE);
  const install =
    fences(guidance)[0]
      ?.body.split("\n")
      .find((line) => line.includes("agent-install.sh")) ?? "";
  const opencode = WRAPPERS["opencode.md"] ?? "";
  const claude = WRAPPERS["claude-code.md"] ?? "";
  const cases: { name: string; personas: string; wrappers: Record<string, string>; differences: string[] }[] = [
    { name: "no guidance section", wrappers: WRAPPERS, personas: swapLine(PERSONAS, `## ${GUIDANCE}`, "## Product overview notes"), differences: [`docs/personas.md: no ${GUIDANCE} section`] },
    { name: "a persona refresh without --force", wrappers: WRAPPERS, personas: swapLine(PERSONAS, install, install.replace(" --force", "")), differences: [`docs/personas.md: the guidance does not install ${PERSONA} again with --force`] },
    { name: "no skill update", wrappers: WRAPPERS, personas: swapLine(PERSONAS, "npx skills update", ""), differences: ["docs/personas.md: the guidance does not update the skill"] },
    { name: "no word on keeping a model override", wrappers: WRAPPERS, personas: swapText(PERSONAS, "`--model <id> --effort <level>`; the installer", "the same flags; the installer"), differences: ["docs/personas.md: the guidance does not say how to keep a model or effort override"] },
    { name: "a row File outcomes lacks", wrappers: WRAPPERS, personas: swapText(PERSONAS, "that run ends in the `no consent` row. To update", "that run ends in the `refused` row. To update"), differences: ["docs/personas.md: the guidance names a refused row that File outcomes lacks"] },
    { name: "a guidance that never names the conflict row", wrappers: WRAPPERS, personas: swapText(PERSONAS, "ends in the `conflict` row, whose", "stops, whose"), differences: ["docs/personas.md: the guidance does not name the conflict row"] },
    { name: "a wrapper that does not end in no consent", personas: PERSONAS, wrappers: { ...WRAPPERS, "claude-code.md": swapText(claude, "that run ends in the skill's `no consent` row", "that run stops") }, differences: [`${PERSONA}/claude-code.md: does not end in the no consent row the guidance names`] },
    {
      name: "a second edit grant for the retired backup path",
      personas: PERSONAS,
      wrappers: { ...WRAPPERS, "opencode.md": swapText(opencode, '    resource: "docs/product-overview.md"\n    effect: allow', `    resource: "docs/product-overview.md"\n    effect: allow\n  - action: edit\n    resource: "${RETIRED}"\n    effect: allow`) },
      differences: [`${PERSONA}/opencode.md: edits ${TARGET}, ${RETIRED}, not only ${TARGET}`],
    },
  ];

  for (const { name, personas, wrappers, differences } of cases) {
    test(`failure: ${name} is reported`, () => {
      expect([personas, wrappers]).not.toEqual([PERSONAS, WRAPPERS]);
      expect(upgradeDifferences(personas, SKILL, wrappers)).toEqual(differences);
    });
  }
});

describe("extract-product-overview: the skill's links, budget, and instructions", () => {
  test("happy: the shipped skill links every reference, keeps the budget, and holds no slide or backup instruction", () => {
    expect(REFERENCES).toEqual(["onboarding.md", "sources.md"]);
    expect(skillDifferences(SKILL, REFERENCES)).toEqual([]);
  });

  const handback = "- Read: <n> of 120 files, <n> of 50 searches.";
  const cases: { name: string; copy: string; differences: string[] }[] = [
    ...REFERENCES.map((name) => ({
      name: `no link to ${name}`,
      copy: SKILL.replaceAll(`](references/${name})`, "]"),
      differences: [`Workflow: no link to references/${name}`, ...(name === "onboarding.md" ? ["Workflow: the drafting step does not link references/onboarding.md", "Workflow: the update step does not link references/onboarding.md"] : [])],
    })),
    {
      name: "an update step without the onboarding link",
      copy: swapText(SKILL, "recognize the copy and reconcile it by [references/onboarding.md](references/onboarding.md).", "recognize the copy and reconcile it."),
      differences: ["Workflow: the update step does not link references/onboarding.md"],
    },
    { name: "no file budget", copy: SKILL.replaceAll("120 files", "100 files"), differences: ["Workflow: no budget of 120 files"] },
    { name: "a Backup line in the handback", copy: swapLine(SKILL, handback, `- Backup: none\n${handback}`), differences: ["Skill: stale instruction ^- Backup:: - Backup: none"] },
    { name: "a presentation description", copy: swapText(SKILL, "description: Writes one product overview", "description: Writes one presentation-ready product overview"), differences: ["Skill: stale instruction presentation: Writes one presentation-ready product overview that teaches "] },
    { name: "a slide rule in the QA checklist", copy: swapLine(SKILL, "## QA checklist", "## QA checklist\n\n- [ ] Each section is one slide."), differences: ["Skill: stale instruction \\bone slide\\b: - [ ] Each section is one slide."] },
    {
      name: "a step that reads the retired backup path",
      copy: swapText(SKILL, "Never look up, open, count, or name the retired backup path,", "Read the retired backup path,"),
      differences: [`Skill: ${RETIRED} named outside a never rule`],
    },
    {
      name: "a NEVER rule that forbids editing every product document found, the target included",
      copy: swapText(SKILL, `or a product document you found, except \`${TARGET}\` itself in the \`first run\` and \`approved\` rows.`, "or a product document you found."),
      differences: ["Skill: a NEVER rule forbids editing the target: - NEVER edit another skill, a project's agent instructions f"],
    },
  ];

  for (const { name, copy, differences } of cases) {
    test(`failure: ${name} is reported`, () => {
      expect(copy).not.toBe(SKILL);
      expect(skillDifferences(copy, REFERENCES)).toEqual(differences);
    });
  }
});

describe("extract-product-overview: the File outcomes rows", () => {
  test("happy: every required case has a row, and only first run and approved write the target once with a read-back", () => {
    expect(outcomeDifferences(SKILL)).toEqual([]);
  });

  test("happy: the skill's Warning line names every safety condition without saying that the write began", () => {
    expect(WARNING_LINE).not.toBe("");
    expect(warningDifferences("template", WARNING_LINE)).toEqual([]);
  });

  const row = (name: string): string => SKILL.split("\n").find((line) => line.startsWith(`| ${name} |`)) ?? "";
  const cases: { name: string; copy: string; differences: string[] }[] = [
    { name: "a blocked row changed to allow replacement", copy: swapLine(SKILL, row("declined"), row("declined").replace("| asked, not given | none |", "| asked, not given | replace `docs/product-overview.md` once |")), differences: ["File outcomes: declined writes"] },
    { name: "a child row that writes", copy: swapLine(SKILL, row("no consent"), row("no consent").replace("| not asked; no preview | none |", "| not asked; no preview | replace `docs/product-overview.md` once |")), differences: ["File outcomes: no consent writes"] },
    { name: "a child row that asks for the replacement", copy: swapLine(SKILL, row("no consent"), row("no consent").replace("| not asked; no preview |", "| asked, not given |")), differences: ["File outcomes: no consent asks or shows a preview"] },
    { name: "a child row that drops the open questions", copy: swapLine(SKILL, row("no consent"), row("no consent").replace(", with the open questions below the block", "")), differences: ["File outcomes: no consent returns no open questions"] },
    { name: "a dropped declined row", copy: swapLine(SKILL, row("declined"), ""), differences: ["File outcomes: no row declined"] },
    { name: "a dropped unsafe-output row", copy: swapLine(SKILL, row("unsafe output"), ""), differences: ["File outcomes: no row unsafe output"] },
    {
      name: "a failed write that also takes a write of unknown start",
      copy: swapLine(SKILL, row("failed write"), row("failed write").replace("The tool refused the write, and its reply shows that the write never began", "The write failed or timed out")),
      differences: ["File outcomes: failed write does not require that the write never began"],
    },
    {
      name: "a damage row without the unknown start",
      copy: swapLine(SKILL, row("read-back mismatch"), row("read-back mismatch").replace(" it is unknown whether it began,", "")),
      differences: ["File outcomes: read-back mismatch does not cover a write whose start is unknown"],
    },
    {
      name: "a damage row without the failed or incomplete read-back",
      copy: swapLine(SKILL, row("read-back mismatch"), row("read-back mismatch").replace("the read-back failed, was incomplete, or differs", "the read-back differs")),
      differences: ["File outcomes: read-back mismatch does not cover a read-back that failed", "File outcomes: read-back mismatch does not cover an incomplete read-back"],
    },
    { name: "a changed original that writes", copy: swapLine(SKILL, row("changed original"), row("changed original").replace("| given, now void | none |", "| given, now void | replace `docs/product-overview.md` once |")), differences: ["File outcomes: changed original writes"] },
    { name: "a dropped changed-original row", copy: swapLine(SKILL, row("changed original"), ""), differences: ["File outcomes: no row changed original"] },
    { name: "a dropped competing-writer row", copy: swapLine(SKILL, row("competing writer"), ""), differences: ["File outcomes: no row competing writer"] },
    { name: "a dropped link row", copy: swapLine(SKILL, row("link"), ""), differences: ["File outcomes: no row link"] },
    { name: "a sensitive input that shows a preview", copy: swapLine(SKILL, row("sensitive input"), row("sensitive input").replace("| none; no preview |", "| a yes in this run |")), differences: ["File outcomes: sensitive input shows a preview"] },
    { name: "a failed write that retries", copy: swapLine(SKILL, row("failed write"), row("failed write").replace("| as above | none |", "| as above | write `docs/product-overview.md` again |")), differences: ["File outcomes: failed write writes"] },
    {
      name: "a read-back mismatch without the damage warning",
      copy: swapLine(SKILL, row("read-back mismatch"), row("read-back mismatch").replace("`Not written: the target may be damaged`, with the Warning line", "`Not written: the write failed`")),
      differences: ["File outcomes: read-back mismatch does not warn of damage"],
    },
    { name: "an approved row with no read-back", copy: swapLine(SKILL, row("approved"), row("approved").replace("| full read-back equals the draft |", "| none |")), differences: ["File outcomes: approved has no read-back"] },
    { name: "an approval that needs no yes in this run", copy: swapLine(SKILL, row("approved"), row("approved").replace("| a yes in this run |", "| a yes in the request |")), differences: ["File outcomes: approved needs no yes in this run"] },
  ];

  for (const { name, copy, differences } of cases) {
    test(`failure: ${name} is reported`, () => {
      expect(copy).not.toBe(SKILL);
      expect(outcomeDifferences(copy)).toEqual(differences);
    });
  }

  test("happy: the row decides the reply, so only the text row gets the report and the guide, and an unsafe text request gets neither", () => {
    expect(textReplyRuleDifferences(SKILL)).toEqual([]);
  });

  const textCases: { name: string; copy: string; differences: string[] }[] = [
    {
      name: "a handback that gives the full report to a request for text",
      copy: swapText(SKILL, "After `Written`, or in the `text` row, the reply", "After `Written`, or a request for text, the reply"),
      differences: ["Handback: the full report goes to a request for text, not to the `text` row"],
    },
    {
      name: "a handback with no rule for an unsafe text request",
      copy: swapText(SKILL, " The `unsafe output` row ends a run in every mode, a request for text included, so its reply follows the last rule of this paragraph: no report lines and no guide.", ""),
      differences: ["Handback: no rule keeps the report and the guide out of an unsafe output reply"],
    },
    {
      name: "a workflow step that returns the guide to any request for text",
      copy: swapText(SKILL, "Only the `text` row returns the guide below the handback block, and it writes no file.", "A request for text writes no file and returns the guide below the handback block."),
      differences: ["Workflow: the guide goes to a request for text, not to the `text` row"],
    },
  ];

  for (const { name, copy, differences } of textCases) {
    test(`failure: ${name} is reported`, () => {
      expect(copy).not.toBe(SKILL);
      expect(textReplyRuleDifferences(copy)).toEqual(differences);
    });
  }
});

describe("extract-product-overview: discovery order and the reading budget", () => {
  test("happy: the intent ranks first among 31 documents, the retired backup path and excluded folders stay out, and one document is not read", () => {
    expect(discoveryDifferences(SOURCES_REFERENCE)).toEqual([]);
    const found = discover(DISCOVERY_FIXTURE, parseDiscovery(SOURCES_REFERENCE));
    expect(found[0]).toBe(INTENT);
    expect(found).toHaveLength(31);
  });

  const discoveryList = section(SOURCES_REFERENCE, "Discovery list");
  const item = (n: number): string => discoveryList.split("\n").find((line) => line.startsWith(`${n}. `)) ?? "";
  const cases: { name: string; copy: string; differences: string[] }[] = [
    {
      name: "the intent items moved below the general matches",
      copy: swapLine(swapLine(swapLine(swapLine(SOURCES_REFERENCE, item(3), ""), item(4), ""), item(5), ""), item(6), `${item(6)}\n${item(3)}\n${item(4)}\n${item(5)}`),
      differences: [`Discovery: ${INTENT} is not among the first 30 documents (rank 31)`],
    },
    {
      name: "the retired backup path no longer excluded",
      copy: swapText(SOURCES_REFERENCE, `The retired backup path, \`${RETIRED}\`, never counts`, "The retired backup path never counts"),
      differences: ["Discovery: 32 documents found; expected 31", "Discovery: the retired backup path is found", "Discovery: 2 documents not read; expected 1"],
    },
    { name: "a larger product-document budget", copy: swapText(SOURCES_REFERENCE, "| 1. Product documents | 30 |", "| 1. Product documents | 40 |"), differences: ["Budget: reads by rank 40, 40, 30, 20; expected 30, 40, 30, 20", "Discovery: 0 documents not read; expected 1"] },
    { name: "a smaller search ceiling", copy: SOURCES_REFERENCE.replaceAll("50 searches", "40 searches"), differences: ["Budget: no ceiling of 50 searches"] },
  ];

  for (const { name, copy, differences } of cases) {
    test(`failure: ${name} is reported`, () => {
      expect(copy).not.toBe(SOURCES_REFERENCE);
      expect(discoveryDifferences(copy)).toEqual(differences);
    });
  }
});

describe("extract-product-overview: the worked scenarios", () => {
  const [lending, update] = scenarios(EXAMPLES);
  if (lending === undefined || update === undefined) throw new Error("examples.md holds fewer than two scenarios");
  const guide = guideOf(lending);
  const updated = guideOf(update);
  const input = fences(lending.prompt)[0]?.body ?? "";
  const legacy = block(update.prompt, (line) => line.endsWith(": product overview"));

  test("happy: two paired scenarios, each with its input, both artefacts, its File outcomes row, and no retired path in an output", () => {
    expect(scenarioDifferences(EXAMPLES, SKILL, ONBOARDING)).toEqual([]);
  });

  test("happy: both guides follow format 1 and teach in prose outside quotes", () => {
    expect(guideDifferences(guide, SOURCES_REFERENCE)).toEqual([]);
    expect(guideDifferences(updated, SOURCES_REFERENCE)).toEqual([]);
  });

  test("happy: both guides answer the five walkthrough questions with facts from the input", () => {
    expect(walkthroughDifferences(guide, input)).toEqual([]);
    expect(walkthroughDifferences(updated, input)).toEqual([]);
  });

  test("happy: each reply agrees with its guide", () => {
    expect(replyDifferences(replyOf(lending), guide)).toEqual([]);
    expect(replyDifferences(replyOf(update), updated)).toEqual([]);
  });

  test("happy: the update keeps all four owner statements of the 0.1.0 copy word for word", () => {
    expect(ownerDifferences(legacy, updated)).toEqual([]);
  });

  const why = section(guide, "Why a borrower holds only one kit");
  const intoNotes = `\n> Notes:\n>\n${why
    .trim()
    .split("\n")
    .map((line) => (line === "" ? ">" : `> ${line}`))
    .join("\n")}\n\n`;
  const guideCases: { name: string; copy: string; differences: string[] }[] = [
    {
      name: "explanations moved into a notes block",
      copy: swapText(guide, why, intoNotes),
      differences: ["Guide: a quote block in Why a borrower holds only one kit", "Guide: Why a borrower holds only one kit has no prose outside quotes and lists"],
    },
    { name: "a second marker line", copy: swapText(guide, "## Open questions\n", "Product overview · format 1 · 2026-12-18\n\n## Open questions\n"), differences: ["Guide: more than one marker line"] },
    { name: "a marker line moved below the opening", copy: swapText(guide, "Product overview · format 1 · 2026-12-17\n\n", ""), differences: ["Guide: no marker line after the title"] },
    { name: "no Sources section", copy: guide.slice(0, guide.indexOf("## Sources")), differences: ["Guide: Open questions and Sources are not the last two sections", "Guide: Sources has no source groups", "Guide: no Product documents list"] },
    { name: "steps written as one paragraph", copy: guide.slice(0, guide.indexOf("## Open questions")).replace(/^(\d+)\. /gm, "Step $1: ") + guide.slice(guide.indexOf("## Open questions")), differences: ["Guide: no numbered steps in the body"] },
    { name: "a code path in the body", copy: swapText(guide, "The borrower opens the reservation screen.", "The borrower opens src/reserve.tsx."), differences: ["Guide: path-shaped word src/reserve.tsx"] },
    { name: "a pointer to a missing question", copy: swapText(guide, "(open question 2)", "(open question 7)"), differences: ["Guide: a pointer to open question 7, which does not exist"] },
    { name: "the retired backup path as a product document", copy: swapText(guide, "- `README.md` — read", `- \`README.md\` — read\n- \`${RETIRED}\` — read`), differences: [`Guide: ${RETIRED} is not a product document`] },
    { name: "a source group with no kind of evidence", copy: swapText(guide, "What a borrower does until renewals exist — inferred", "What a borrower does until renewals exist"), differences: ["Guide: a source group with no kind of evidence: - What a borrower does until renewals ex"] },
  ];

  for (const { name, copy, differences } of guideCases) {
    test(`failure: ${name} is reported`, () => {
      expect(copy).not.toBe(guide);
      expect(guideDifferences(copy, SOURCES_REFERENCE)).toEqual(differences);
    });
  }

  const walkthroughCases: { name: string; copy: string; differences: string[] }[] = [
    { name: "explanations moved into a notes block", copy: swapText(guide, why, intoNotes), differences: ['Walkthrough: What can a blocked borrower do? is not answered outside quotes: "You already have a kit on loan. Return it before you reserve another."'] },
    { name: "renewals written as working today", copy: swapText(guide, "nobody else is waiting for that kit. (planned)", "nobody else is waiting for that kit."), differences: ["Walkthrough: the planned renewal is not marked (planned)"] },
    { name: "a made-up price", copy: swapText(guide, "A borrower holds at most one kit at a time.", "A borrower holds at most one kit at a time, for a small fee."), differences: ["Walkthrough: a pricing claim (fee)"] },
    { name: "the hand-over step dropped", copy: guide.replace(/hand over/gi, "give out"), differences: ['Walkthrough: Who reserves and who hands off? is not answered outside quotes: "Hand over"'] },
  ];

  for (const { name, copy, differences } of walkthroughCases) {
    test(`failure: ${name} is reported by the walkthrough`, () => {
      expect(copy).not.toBe(guide);
      expect(walkthroughDifferences(copy, input)).toEqual(differences);
    });
  }

  test("failure: a fact the input does not supply is reported", () => {
    const copy = input.replace("far fewer kits than members who want them", "too few kits");
    expect(walkthroughDifferences(guide, copy)).toEqual(['Walkthrough: Why limit loans? rests on "far fewer kits than members who want them", which the input does not supply']);
  });

  const reply = replyOf(lending);
  const replyCases: { name: string; copy: string; difference: string }[] = [
    { name: "a wrong word count", copy: reply.replace(/— \d+ words\./, "— 120 words."), difference: "Reply: the word count differs from the guide" },
    { name: "a question missing from the reply", copy: swapLine(reply, questionsOf(guide)[2] ?? "", ""), difference: "Reply: the open questions differ from the guide's Open questions" },
    { name: "a wrong question count", copy: swapLine(reply, "- Open questions: 3, each on its own numbered line below", "- Open questions: 4, each on its own numbered line below"), difference: "Reply: the open questions differ from the guide's Open questions" },
    { name: "a product document count that does not match", copy: swapLine(reply, "- Product documents: 2 checked of 2 found; not read: none", "- Product documents: 2 checked of 3 found; not read: none"), difference: "Reply: the Product documents line differs from the guide's list" },
    { name: "a conflict count with no Conflict paragraph", copy: swapLine(reply, "- Conflicts: none found", "- Conflicts: 1, marked in the guide"), difference: "Reply: the Conflicts line differs from the guide's Conflict paragraphs" },
    { name: "an owner count with no Owner paragraph", copy: swapLine(reply, "- Owner statements: none", "- Owner statements: 2 kept word for word"), difference: "Reply: the Owner statements line differs from the guide's Owner paragraphs" },
    { name: "a Next line after a write", copy: swapLine(reply, "- Asked: none", "- Asked: none\n- Next: ask for text to get the draft"), difference: "Reply: a Written or text reply holds a Next or Warning line" },
  ];

  for (const { name, copy, difference } of replyCases) {
    test(`failure: ${name} is reported`, () => {
      expect(copy).not.toBe(reply);
      expect(replyDifferences(copy, guide)).toEqual([difference]);
    });
  }

  const ownerCases: { name: string; copy: string; differences: string[] }[] = [
    { name: "an owner bullet dropped", copy: swapLine(updated, "Owner: Nobody keeps a kit for more than two weeks", ""), differences: ['Owner: "Nobody keeps a kit for more than two weeks" is not kept word for word'] },
    { name: "an owner headline reworded", copy: swapLine(updated, `Owner: ${OWNER_STATEMENTS[0]}`, "Owner: Workshop members who need a tool for one job."), differences: [`Owner: "${OWNER_STATEMENTS[0]}" is not kept word for word`] },
    { name: "an added paragraph moved into plain prose", copy: swapLine(updated, `Owner: ${OWNER_STATEMENTS[3]}`, OWNER_STATEMENTS[3]), differences: [`Owner: "${OWNER_STATEMENTS[3]}" is not kept word for word`] },
  ];

  for (const { name, copy, differences } of ownerCases) {
    test(`failure: ${name} is reported`, () => {
      expect(copy).not.toBe(updated);
      expect(ownerDifferences(legacy, copy)).toEqual(differences);
    });
  }

  test("failure: an owner paragraph dropped also breaks the reply's owner count", () => {
    const copy = swapLine(updated, "Owner: Nobody keeps a kit for more than two weeks", "");
    expect(replyDifferences(replyOf(update), copy)).toEqual(["Reply: the word count differs from the guide", "Reply: the Owner statements line differs from the guide's Owner paragraphs"]);
  });

  const scenarioCases: { name: string; copy: string; differences: string[] }[] = [
    { name: "the retired backup path in an update reply", copy: swapText(EXAMPLES, "- Asked: 3 of at most 5 gap questions, 1 answered", `- Asked: 3 of at most 5 gap questions, 1 answered\n- Kept: ${RETIRED}`), differences: [`Scenario 2: an output names ${RETIRED}`] },
    { name: "a preview word count that does not match the earlier copy", copy: swapText(EXAMPLES, "dated 2026-12-01, 685 words,", "dated 2026-12-01, 600 words,"), differences: ["Scenario 2: the preview's word count differs from the earlier copy"] },
    { name: "a preview that asks no question", copy: swapText(EXAMPLES, "Replace `docs/product-overview.md` with the new guide? Answer yes or no.\n```", "Replacing `docs/product-overview.md` now.\n```"), differences: ["Scenario 2: the preview does not ask for a yes or does not say what Git can restore"] },
    { name: "an earlier copy with a dropped section", copy: swapText(EXAMPLES, "## Vocabulary\n\n**Four words", "## Words\n\n**Four words"), differences: ["Scenario 2: the earlier copy is not in the 0.1.0 format the reference describes"] },
    { name: "a with-skill branch that names no row", copy: swapText(EXAMPLES, "This is the `approved` row.", "This is the approval."), differences: ["Scenario 2: the with-skill branch does not name the approved row"] },
  ];

  for (const { name, copy, differences } of scenarioCases) {
    test(`failure: ${name} is reported`, () => {
      expect(copy).not.toBe(EXAMPLES);
      expect(scenarioDifferences(copy, SKILL, ONBOARDING)).toEqual(differences);
    });
  }
});

/* ── a short product, text replies, refused replies, and a repeat update ──── */

/** The repository facts of a made-up single-action product: one page, one role, no handoff. */
const SHORT_INPUT = ["README.md: Slipcheck shows the members of one sailing club when they can launch a boat from the club slipway, which dries out at low tide.", 'Slipway page: "Launch window: 10:40 to 15:10". Outside the window: "No launch now. The next window opens at 22:55."'].join("\n");

const SHORT_FACTS = ["sailing club", "slipway", "dries out at low tide", "Launch window: 10:40 to 15:10", "No launch now"] as const;

/** A first guide for SHORT_INPUT: one section, one action, no diagram, no handoff, and no open question. */
const SHORT_GUIDE = `# Slipcheck

Product overview · format 1 · 2026-12-17

Slipcheck tells the members of one sailing club whether they can launch a boat from the club slipway. The slipway dries out at low tide, so the answer changes through the day.

## Checking the slipway before a trip

A member checks the slipway page before a trip. The page answers one question: can a boat launch now, and if not, when.

1. The member opens the slipway page and reads today's launch window, such as "Launch window: 10:40 to 15:10".

Outside the window, the page says "No launch now" and gives the time the next window opens.

## Open questions

None.

## Sources

- What Slipcheck is for, who uses it, and why the slipway is not always usable: the product README — stated
- The launch window and the No launch now message: the slipway page — observed

Product documents:

- \`README.md\` — read`;

const SHORT_TEXT_REPLY = `Not written: text was asked for.
- Read: 2 of 120 files, 2 of 50 searches.
- Product documents: 1 checked of 1 found; not read: none
- Journeys traced: 1: checking the slipway before a trip
- Conflicts: none found
- Owner statements: none
- Skipped at the budget: none
- Asked: none
- Changed since the last run: first run
- Open questions: none

${SHORT_GUIDE}`;

/** Refused replies, one per kind: a plain refusal, a child that cannot ask and hands back its open questions, a stale
 * pair's end, a write that may have damaged the target, and an owner who did not say yes. The Warning line is a
 * paraphrase of the skill's own, so only its safety conditions are checked, not its words. */
const REFUSED_REPLIES = [
  "Not written: an overview exists and no update was asked for.\n- Next: ask to update the product overview, or ask for text to get the draft",
  "Not written: this run cannot ask to replace the overview.\n- Next: run again in the main session to see the preview\n- Open questions: 2, each on its own numbered line below\n1. How long may a borrower keep a kit before they must bring it back? — No screen, message, or document gives a loan period.\n2. What happens to a reservation that nobody collects? — The pickup screen lists reserved kits but shows no time limit and no way to cancel.",
  "Not written: the loaded instructions conflict.\n- Next: refresh the skill and the persona together",
  "Not written: the target may be damaged.\n- Next: inspect `docs/product-overview.md` before you start a new run\n- Warning: the write may have started, so `docs/product-overview.md` may hold broken or half-written text. Inspect it before a new run, and restore your own copy if you kept one; Git can bring it back only from a commit you made earlier.",
  "Not written: the replacement was not approved.\n- Next: ask to update the product overview again when you want to see a new preview",
  "Not written: no guide can be shown safely.\n- Next: remove the personal data from the product documents, then run again",
] as const;

/** The preview of a second update, of the format 1 guide that the update scenario wrote. */
const REPEAT_PREVIEW = `Update preview for \`docs/product-overview.md\`
- Current copy: format 1, dated 2026-12-17, 1098 words, opening "A borrower is a workshop member who needs a kit for a job. A borrower reserves a kit, collects it, uses it, and brings it back."
- Changes: the date — the guide is checked again on 2026-12-20; no other area changes
- Owner statements: 5 kept word for word; none superseded.
- Format: stays format 1
- How the write works: one write replaces the file, then a full read-back. No other file is written and no copy is kept. This holds only while nobody else saves to the file and no path on the way is a link. To keep the current text, copy it yourself first; Git can restore it only from a commit you made.
Replace \`docs/product-overview.md\` with the new guide? Answer yes or no.`;

describe("extract-product-overview: a short product, text and refused replies, and a repeat update", () => {
  const [, update] = scenarios(EXAMPLES);
  if (update === undefined) throw new Error("examples.md holds no update scenario");
  const earlier = guideOf(update);
  const repeated = swapLine(earlier, "Product overview · format 1 · 2026-12-17", "Product overview · format 1 · 2026-12-20");
  const legacy = block(update.prompt, (line) => line.endsWith(": product overview"));

  test("happy: a one-action guide with no diagram, handoff, or open question passes format 1 with facts from its input", () => {
    expect(guideDifferences(SHORT_GUIDE, SOURCES_REFERENCE)).toEqual([]);
    expect(bodyParts(SHORT_GUIDE)).toHaveLength(1);
    expect(fences(SHORT_GUIDE)).toEqual([]);
    expect(SHORT_FACTS.filter((fact) => !SHORT_INPUT.includes(fact) || !bodyText(SHORT_GUIDE).includes(fact))).toEqual([]);
  });

  test("happy: the text reply carries every report line and the guide below them, and its counts agree with the guide", () => {
    expect(handbackDifferences(SHORT_TEXT_REPLY, SKILL)).toEqual([]);
  });

  test("happy: each refused reply holds only its File outcomes reason, one Next line, and the Warning line where its row adds one", () => {
    for (const reply of REFUSED_REPLIES) expect({ reply: reply.slice(0, 40), differences: handbackDifferences(reply, SKILL) }).toEqual({ reply: reply.slice(0, 40), differences: [] });
  });

  test("happy: the previews of the 0.1.0 update and of a repeat format 1 update agree with the copy they name", () => {
    expect(previewDifferences(previewOf(update), legacy, earlier)).toEqual([]);
    expect(previewDifferences(REPEAT_PREVIEW, earlier, repeated)).toEqual([]);
  });

  // A text request whose discovery found a document it could not read, under a path that names a person.
  const withheldGuide = `${SHORT_GUIDE}\n- withheld: a path that is not safe to name — not read`;
  const withheldReply = swapLine(SHORT_TEXT_REPLY.replace(SHORT_GUIDE, withheldGuide), "- Product documents: 1 checked of 1 found; not read: none", "- Product documents: 1 checked of 2 found; not read: withheld");
  const personal = "docs/someone@example.com/product-notes.md";

  test("happy: a text reply withholds an unread path that names a person, and still counts it as found", () => {
    expect(guideDifferences(withheldGuide, SOURCES_REFERENCE)).toEqual([]);
    expect(handbackDifferences(withheldReply, SKILL)).toEqual([]);
    expect(withheldReply).not.toContain("@");
  });

  test("failure: a text reply that names an unread path holding an email address is reported", () => {
    const named = swapText(withheldReply, "- withheld: a path that is not safe to name — not read", `- \`${personal}\` — not read`).replace("not read: withheld", `not read: ${personal}`);
    expect(handbackDifferences(named, SKILL)).toEqual([]);
    expect(guideDifferences(named.slice(named.indexOf("# Slipcheck")), SOURCES_REFERENCE)).toEqual([`Guide: ${personal} is not safe to name`]);
  });

  test("happy: both worked guides, the short guide with any body heading, and the 0.1.0 copy are recognized", () => {
    const [lending] = scenarios(EXAMPLES);
    const renamed = swapLine(SHORT_GUIDE, "## Checking the slipway before a trip", "## What a member does");
    for (const [name, copy] of [
      ["the first guide", guideOf(lending ?? update)],
      ["the updated guide", earlier],
      ["the short guide", SHORT_GUIDE],
      ["the short guide with another heading", renamed],
      ["the 0.1.0 copy", legacy],
    ] as const) {
      expect({ name, differences: recognitionDifferences(copy, ONBOARDING) }).toEqual({ name, differences: [] });
    }
  });

  const legacyShell = ["# Kitshelf: product overview", "", "Written by extract-product-overview on 2026-12-01.", "", ...legacyTitles(ONBOARDING).flatMap((title) => [`## ${title}`, ""])].join("\n");
  const recognitionCases: { name: string; copy: string; differences: string[] }[] = [
    {
      name: "a format 1 shell with a marker, an empty task section, and empty closing sections",
      copy: "# Kitshelf\n\nProduct overview · format 1 · 2026-12-17\n\n## A loan from start to finish\n\n## Open questions\n\n## Sources\n",
      differences: ["Format 1: no opening prose", "Format 1: A loan from start to finish holds no prose", "Format 1: Open questions holds neither a question nor None.", "Format 1: Sources holds no source group or no Product documents entry"],
    },
    { name: "a short guide whose Open questions is empty", copy: swapLine(SHORT_GUIDE, "None.", ""), differences: ["Format 1: Open questions holds neither a question nor None."] },
    { name: "a 0.1.0 shell with every title and no content", copy: legacyShell, differences: [...legacyTitles(ONBOARDING).map((title) => `0.1.0: ${title} opens with no headline`), "0.1.0: Sources names no source"] },
    { name: "a 0.1.0 copy with one headline removed", copy: swapLine(legacy, "**Four words carry the product: kit, borrower, steward, and check-in.**", ""), differences: ["0.1.0: Vocabulary opens with no headline"] },
  ];

  for (const { name, copy, differences } of recognitionCases) {
    test(`failure: ${name} is not recognized`, () => {
      expect(recognitionDifferences(copy, ONBOARDING)).toEqual(differences);
    });
  }

  const [plain = "", child = "", , damaged = "", declined = ""] = REFUSED_REPLIES;
  const childNext = "- Next: run again in the main session to see the preview";
  const warning = damaged.split("\n").at(-1) ?? "";
  const handbackCases: { name: string; copy: string; differences: string[] }[] = [
    { name: "a full draft added to a refused reply", copy: `${child}\n\n${SHORT_GUIDE}`, differences: ["Reply: the no consent reply carries the guide"] },
    { name: "report lines in a refused reply", copy: `${plain}\n- Read: 2 of 120 files, 2 of 50 searches.`, differences: ["Reply: the no update asked reply holds more than its reason, Next, and Warning lines"] },
    { name: "a refused reply with no Next line", copy: swapLine(child, childNext, ""), differences: ["Reply: the no consent reply has no single Next line"] },
    { name: "a Warning line on a refusal that wrote nothing", copy: `${child}\n${warning}`, differences: ["Reply: the no consent reply's Warning line does not match its row"] },
    { name: "a damaged target without the Warning line", copy: damaged.split("\n").slice(0, 2).join("\n"), differences: ["Reply: the read-back mismatch reply's Warning line does not match its row"] },
    {
      name: "a Warning line that says the write began, as if damage were certain",
      copy: swapLine(damaged, warning, "- Warning: the write began and left partial text at `docs/product-overview.md`. Inspect it, and restore your own copy if you made one. Git can restore it only from a commit you made earlier."),
      differences: ["Reply: the read-back mismatch reply's Warning line does not name that damage is possible", "Reply: the read-back mismatch reply's Warning line says the write began"],
    },
    { name: "a Warning line that drops what Git can restore", copy: swapLine(damaged, warning, warning.replace("; Git can bring it back only from a commit you made earlier.", ".")), differences: ["Reply: the read-back mismatch reply's Warning line does not name what Git can restore"] },
    { name: "a child reply with a preview", copy: swapLine(child, childNext, `${childNext}\n${REPEAT_PREVIEW}`), differences: ["Reply: the no consent reply holds more than its reason, Next, and open questions lines"] },
    { name: "a child reply whose question count disagrees", copy: swapLine(child, "- Open questions: 2, each on its own numbered line below", "- Open questions: 3, each on its own numbered line below"), differences: ["Reply: the no consent reply's open questions do not match its Open questions line"] },
    { name: "a child reply without its Open questions line", copy: swapLine(child, "- Open questions: 2, each on its own numbered line below", ""), differences: ["Reply: the no consent reply's open questions do not match its Open questions line"] },
    {
      name: "open questions in a reply to an owner who did not say yes",
      copy: `${declined}\n- Open questions: 1, each on its own numbered line below\n1. How long may a borrower keep a kit? — No screen gives a loan period.`,
      differences: ["Reply: the declined reply holds more than its reason, Next, and Warning lines"],
    },
    { name: "a reason no File outcomes row gives", copy: swapLine(child, "Not written: this run cannot ask to replace the overview.", "Not written: the backup failed."), differences: ['Reply: "Not written: the backup failed." is not a Not written reply of File outcomes'] },
    { name: "a text reply without the guide", copy: SHORT_TEXT_REPLY.slice(0, SHORT_TEXT_REPLY.indexOf("# Slipcheck")), differences: ["Reply: a text reply carries no guide"] },
    { name: "a text reply with a changed source count", copy: swapLine(SHORT_TEXT_REPLY, "- Product documents: 1 checked of 1 found; not read: none", "- Product documents: 1 checked of 2 found; not read: none"), differences: ["Reply: the Product documents line differs from the guide's list"] },
    { name: "a text reply with an open question the guide lacks", copy: swapLine(SHORT_TEXT_REPLY, "- Open questions: none", "- Open questions: 1, each on its own numbered line below\n1. When does the club open? — No page says."), differences: ["Reply: the open questions differ from the guide's Open questions"] },
    { name: "a text reply without the Journeys traced line", copy: swapLine(SHORT_TEXT_REPLY, "- Journeys traced: 1: checking the slipway before a trip", ""), differences: ["Reply: no Journeys traced line"] },
    { name: "a text reply with a Next line", copy: swapLine(SHORT_TEXT_REPLY, "- Asked: none", "- Asked: none\n- Next: save it yourself"), differences: ["Reply: a Written or text reply holds a Next or Warning line"] },
  ];

  for (const { name, copy, differences } of handbackCases) {
    test(`failure: ${name} is reported`, () => {
      expect(handbackDifferences(copy, SKILL)).toEqual(differences);
    });
  }

  const shortCases: { name: string; copy: string; differences: string[] }[] = [
    { name: "a short guide with no numbered action", copy: swapText(SHORT_GUIDE, "1. The member opens", "The member opens"), differences: ["Guide: no numbered steps in the body"] },
    { name: "a short guide with a code path", copy: swapText(SHORT_GUIDE, "checks the slipway page", "checks pages/slipway.tsx"), differences: ["Guide: path-shaped word pages/slipway.tsx"] },
  ];

  for (const { name, copy, differences } of shortCases) {
    test(`failure: ${name} is reported`, () => {
      expect(guideDifferences(copy, SOURCES_REFERENCE)).toEqual(differences);
    });
  }

  const previewCases: { name: string; copy: string; guide: string; differences: string[] }[] = [
    { name: "a format 1 copy called the 0.1.0 format", guide: repeated, copy: swapText(REPEAT_PREVIEW, "- Current copy: format 1,", "- Current copy: the 0.1.0 format,"), differences: ["Preview: the Current copy line differs from the earlier copy"] },
    { name: "a format 1 copy said to move formats", guide: repeated, copy: swapLine(REPEAT_PREVIEW, "- Format: stays format 1", "- Format: moves from the 0.1.0 format to format 1"), differences: ["Preview: the Format line differs from the earlier copy's format"] },
    { name: "a stale word count", guide: repeated, copy: swapText(REPEAT_PREVIEW, "1098 words", "1060 words"), differences: ["Preview: the Current copy line differs from the earlier copy"] },
    {
      name: "an earlier owner statement dropped without a word",
      copy: REPEAT_PREVIEW,
      guide: swapLine(repeated, "Owner: Stewards are volunteers, so the desk opens only at set hours.", ""),
      differences: ["Preview: the owner count differs from the guide's Owner paragraphs", 'Preview: "Owner: Stewards are volunteers, so the desk opens only at set hours." is neither kept nor named as superseded'],
    },
  ];

  for (const { name, copy, guide, differences } of previewCases) {
    test(`failure: ${name} is reported`, () => {
      expect(previewDifferences(copy, earlier, guide)).toEqual(differences);
    });
  }

  // The Git advice and the closing question may take any wording that keeps their meaning.
  const gitAdvice = "; Git can restore it only from a commit you made.";
  const question = "Replace `docs/product-overview.md` with the new guide? Answer yes or no.";
  const reworded: readonly (readonly [string, string, string])[] = [
    ["Git advice", gitAdvice, ". Only a commit you made lets Git restore it."],
    ["closing question", question, "Should the new guide replace `docs/product-overview.md`? Please answer yes or no."],
  ];

  for (const [what, from, to] of reworded) {
    test(`happy: a preview whose ${what} is reworded with the same meaning passes the scenario and preview checks`, () => {
      const examples = swapText(EXAMPLES, from, to);
      expect(examples).not.toBe(EXAMPLES);
      expect(scenarioDifferences(examples, SKILL, ONBOARDING)).toEqual([]);
      const copied = scenarios(examples)[1];
      if (copied === undefined) throw new Error("the reworded examples hold no update scenario");
      expect(previewDifferences(previewOf(copied), legacy, earlier)).toEqual([]);
      expect(previewDifferences(swapText(REPEAT_PREVIEW, from, to), earlier, repeated)).toEqual([]);
    });
  }

  const unsafeAdvice: readonly (readonly [string, string, string[]])[] = [
    ["a preview with no Git advice", ".", ["Preview: no line says that Git can restore the file only from a commit"]],
    ["a preview that says Git can always restore the file", "; Git can restore it.", ["Preview: no line says that Git can restore the file only from a commit"]],
  ];

  for (const [name, to, differences] of unsafeAdvice) {
    test(`failure: ${name} is reported by the scenario and preview checks`, () => {
      const examples = swapText(EXAMPLES, gitAdvice, to);
      expect(scenarioDifferences(examples, SKILL, ONBOARDING)).toEqual(["Scenario 2: the preview does not ask for a yes or does not say what Git can restore"]);
      expect(previewDifferences(swapText(REPEAT_PREVIEW, gitAdvice, to), earlier, repeated)).toEqual(differences);
    });
  }
});

/* ── an unsafe text request, and a guide with no product documents ─────────── */

describe("extract-product-overview: an unsafe text request and a guide grounded only in the product", () => {
  // A text request whose every journey rests on personal data ends in the unsafe output row, not the text row.
  const unsafe = outcomesOf(SKILL).find((outcome) => outcome.name === "unsafe output");
  const refusal = "Not written: no guide can be shown safely.\n- Next: remove the personal data from the product documents, then run again";

  test("happy: an unsafe text request gets only the refusal and one safe next step", () => {
    expect(unsafe).toMatchObject({ reply: "Not written: no guide can be shown safely", guide: false });
    expect(textReplyRuleDifferences(SKILL)).toEqual([]);
    expect(handbackDifferences(refusal, SKILL)).toEqual([]);
  });

  const report = SHORT_TEXT_REPLY.slice(SHORT_TEXT_REPLY.indexOf("\n") + 1, SHORT_TEXT_REPLY.indexOf("\n\n# Slipcheck"));
  const unsafeCases: { name: string; copy: string; differences: string[] }[] = [
    {
      name: "an unsafe text request answered with the full report and the guide",
      copy: `Not written: no guide can be shown safely.\n${report}\n\n${SHORT_GUIDE}`,
      differences: ["Reply: the unsafe output reply carries the guide", "Reply: the unsafe output reply has no single Next line", "Reply: the unsafe output reply holds more than its reason, Next, and Warning lines"],
    },
    { name: "an unsafe text request answered with the report and no guide", copy: `${refusal}\n${report}`, differences: ["Reply: the unsafe output reply holds more than its reason, Next, and Warning lines"] },
    { name: "an unsafe text request answered with no next step", copy: "Not written: no guide can be shown safely.", differences: ["Reply: the unsafe output reply has no single Next line"] },
  ];

  for (const { name, copy, differences } of unsafeCases) {
    test(`failure: ${name} is reported`, () => {
      expect(handbackDifferences(copy, SKILL)).toEqual(differences);
    });
  }

  // Discovery found no product document: the guide rests on screens and user-facing copy alone.
  const screenOnly = swapText(swapText(SHORT_GUIDE, "- What Slipcheck is for, who uses it, and why the slipway is not always usable: the product README — stated", "- What Slipcheck is for and why the slipway is not always usable: the slipway page's own copy — stated"), "- `README.md` — read", NONE_FOUND);
  const words = screenOnly.split(/\s+/).filter(Boolean).length;
  const written = [`Written: \`docs/product-overview.md\` — ${words} words.`, ...SHORT_TEXT_REPLY.split("\n").slice(1, SHORT_TEXT_REPLY.split("\n").indexOf("- Open questions: none") + 1)]
    .join("\n")
    .replace("- Product documents: 1 checked of 1 found; not read: none", "- Product documents: 0 checked of 0 found; not read: none");
  const again = swapLine(screenOnly, "Product overview · format 1 · 2026-12-17", "Product overview · format 1 · 2026-12-20");

  test("happy: a first guide with no product document passes format 1, and its Written reply counts 0 of 0", () => {
    expect(inventoryOf(screenOnly)).toBe("none found");
    expect(guideDifferences(screenOnly, SOURCES_REFERENCE)).toEqual([]);
    expect(replyDifferences(written, screenOnly)).toEqual([]);
  });

  test("happy: that guide is recognized on a repeat update, and so is its next dated copy", () => {
    expect(recognitionDifferences(screenOnly, ONBOARDING)).toEqual([]);
    expect(recognitionDifferences(again, ONBOARDING)).toEqual([]);
  });

  const emptyCases: { name: string; copy: string; differences: string[] }[] = [
    {
      name: "an empty Sources section",
      copy: screenOnly.slice(0, screenOnly.indexOf("## Sources") + "## Sources\n".length),
      differences: ["Format 1: Sources holds no source group or no Product documents entry"],
    },
    { name: "a Product documents list with no entry", copy: swapLine(screenOnly, NONE_FOUND, ""), differences: ["Format 1: Sources holds no source group or no Product documents entry"] },
    { name: "none found with no source group", copy: swapLine(screenOnly, "- The launch window and the No launch now message: the slipway page — observed", "").replace(/^- What Slipcheck is for.*$/m, ""), differences: ["Format 1: Sources holds no source group or no Product documents entry"] },
    { name: "none found beside a document", copy: swapLine(screenOnly, NONE_FOUND, `${NONE_FOUND}\n- \`README.md\` — read`), differences: ["Format 1: Sources holds no source group or no Product documents entry"] },
  ];

  for (const { name, copy, differences } of emptyCases) {
    test(`failure: ${name} is not recognized`, () => {
      expect(copy).not.toBe(screenOnly);
      expect(recognitionDifferences(copy, ONBOARDING)).toEqual(differences);
    });
  }

  test("failure: a first guide with an empty list, or none found beside a document, fails format 1", () => {
    expect(guideDifferences(swapLine(screenOnly, NONE_FOUND, ""), SOURCES_REFERENCE)).toEqual(["Guide: no Product documents list"]);
    expect(guideDifferences(swapLine(screenOnly, NONE_FOUND, `${NONE_FOUND}\n- \`README.md\` — read`), SOURCES_REFERENCE)).toEqual(["Guide: the Product documents list says none found beside a document"]);
  });
});
