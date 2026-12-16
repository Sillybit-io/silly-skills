/**
 * Contract test for the extract-product-overview skill. It checks the shipped
 * files, not a copy of the workflow: the discovery order and the reading
 * budget as references/sources.md states them, the reference links and the
 * File outcomes rows of SKILL.md, and the two worked scenarios in examples.md.
 * Each worked guide must teach in prose outside quotes, answer the five
 * walkthrough questions with facts the input supplies, and agree with its
 * reply; the update scenario must keep every owner statement word for word.
 * The README and docs/personas.md must list the skill. Each check returns one
 * line per difference, so a test can run it on a copy with one thing broken.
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
const INSTALLER = "scripts/agent-install.sh";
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
const REQUIRED_CASES = ["text", "conflict", "competing writer", "link", "first run", "appeared", "no update asked", "sensitive input", "unrecognized", "unresolved", "no consent", "changed original", "approved", "failed write", "read-back mismatch"] as const;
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

/** Returns one line per difference between the README, the personas guide, and the skill. */
function catalogueDifferences(readme: string, personas: string): string[] {
  const differences: string[] = [];
  const target = `skills/docs/${SKILL_NAME}/SKILL.md`;
  const skillRow = rows(section(readme, "Skills"), (cell) => cell === "docs").find((cells) => cells[1] === `[${SKILL_NAME}](${target})`);
  if (skillRow === undefined) differences.push(`README: no docs row in the Skills table links ${SKILL_NAME} to ${target}`);
  if (!section(readme, "Install").includes(INSTALLER)) differences.push(`README: the Install section does not name ${INSTALLER}`);
  const metadata = parseFrontmatter(SKILL.split(/\r?\n/)).nested.metadata ?? {};
  const expected = [metadata["suggested-model"] ?? "none", metadata["suggested-effort"] ?? "none set"];
  const modelRow = rows(section(personas, "Running a skill on its suggested model"), (cell) => cell === SKILL_NAME)[0];
  if (modelRow === undefined) differences.push(`${SKILL_NAME}: no suggested-model row in docs/personas.md`);
  else if (modelRow.slice(1, 3).join(" ") !== expected.join(" ")) differences.push(`${SKILL_NAME}: docs/personas.md says ${modelRow.slice(1, 3).join(" ")}, not ${expected.join(" ")}`);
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
    if (line.includes(RETIRED) && !prohibits) differences.push(`Skill: ${RETIRED} named outside a never rule`);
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
    const match = /^- `([^`]+)` — (read|not read)$/.exec(line);
    return match === null ? [] : [{ path: match[1] ?? "", state: match[2] ?? "" }];
  });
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
  const sourceLines = (parts(guide).find((part) => part.title === SOURCES)?.lines ?? []).filter((line) => line.startsWith("- "));
  const groups = sourceLines.filter((line) => !line.startsWith("- `"));
  if (groups.length === 0) differences.push("Guide: Sources has no source groups");
  for (const group of groups) {
    if (!(LABELS as readonly string[]).some((label) => group.endsWith(`— ${label}`))) differences.push(`Guide: a source group with no kind of evidence: ${group.slice(0, 40)}`);
  }
  const documents = documentsOf(guide);
  if (documents.length === 0) differences.push("Guide: no Product documents list");
  const discovery = parseDiscovery(sources);
  const seen = new Set<string>();
  for (const { path } of documents) {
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

/** Returns one line per handback line that disagrees with the guide it reports. */
function replyDifferences(reply: string, guide: string): string[] {
  const differences: string[] = [];
  const lines = reply.split("\n");
  const words = /^Written: `docs\/product-overview\.md` — (\d+) words\.$/.exec(lines[0] ?? "")?.[1];
  if (Number(words) !== guide.split(/\s+/).filter(Boolean).length) differences.push("Reply: the word count differs from the guide");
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
  if (lines.some((line) => /^- (?:Next|Warning): /.test(line))) differences.push("Reply: a Written reply holds a Next or Warning line");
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
    if (!preview.trimEnd().endsWith("Answer yes or no.") || !preview.includes("Git can restore it only from a commit")) differences.push("Scenario 2: the preview does not ask for a yes or does not say what Git can restore");
  }
  return differences;
}

/* ── tests ─────────────────────────────────────────────────────────────────── */

describe("extract-product-overview: the README and the personas guide", () => {
  test("happy: the README links the skill and names the persona installer, and the guide's row equals the frontmatter", () => {
    expect(catalogueDifferences(README, PERSONAS)).toEqual([]);
  });

  test("failure: a guide without the suggested-model row is reported", () => {
    const copy = PERSONAS.split("\n")
      .filter((line) => !line.startsWith(`| ${SKILL_NAME} |`))
      .join("\n");
    expect(copy).not.toBe(PERSONAS);
    expect(catalogueDifferences(README, copy)).toEqual([`${SKILL_NAME}: no suggested-model row in docs/personas.md`]);
  });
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
      copy: swapText(SKILL, "Recognize the copy and reconcile it by [references/onboarding.md](references/onboarding.md).", "Recognize the copy and reconcile it."),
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

  const row = (name: string): string => SKILL.split("\n").find((line) => line.startsWith(`| ${name} |`)) ?? "";
  const cases: { name: string; copy: string; differences: string[] }[] = [
    { name: "a blocked row changed to allow replacement", copy: swapLine(SKILL, row("no consent"), row("no consent").replace("| asked, not given | none |", "| asked, not given | replace `docs/product-overview.md` once |")), differences: ["File outcomes: no consent writes"] },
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
    { name: "a Next line after a write", copy: swapLine(reply, "- Asked: none", "- Asked: none\n- Next: ask for text to get the draft"), difference: "Reply: a Written reply holds a Next or Warning line" },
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
