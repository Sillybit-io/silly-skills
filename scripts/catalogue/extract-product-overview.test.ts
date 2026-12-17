/**
 * Contract test for the extract-product-overview skill around its guide checker. It reads the shipped skill, the
 * README row, the changelog, the personas guidance, the three product-analyst wrappers, and the worked examples. It
 * also runs hand-written Slipcheck fixtures and two relay sequences, a main session and a delegated run, with one
 * mutation per relay rule. The checker judges a saved guide's structure, {@link checkOverview}, and this file adds what
 * it does not judge. These are static checks of text and made-up sequences, never proof that a host enforces them.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkOverview, type Phase, main as runCheckerCommand } from "../../skills/docs/extract-product-overview/scripts/validate-overview.ts";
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

const SHIPPED = "0.2.0";
const TARGET = "docs/product-overview.md";
const RETIRED = "docs/product-overview.previous.md";
const CHECKER = "scripts/validate-overview.ts";
const PRERELEASE_MARKER = /^Product overview · format 1 · (\d{4}-\d{2}-\d{2})$/;
const MARKER_LIKE = /^Product overview · format/;
const LEGACY_MARKER = /^Written by extract-product-overview on (\d{4}-\d{2}-\d{2})\.$/;
const OPEN_QUESTIONS = "Open questions";
const SOURCES = "Sources";
const BUDGET = ["120 files", "50 searches"] as const;
const RANK_READS = [30, 40, 30, 20] as const;
const PROMPT = "is everything good? should I clean up?";
const NOTICE_HEAD = "Notice: this run replaces `docs/product-overview.md` with the new guide. No backup is made.";
const NOTICE_DELIVERED = "Notice delivered: the owner saw the notice.";
const REPLACE_QUESTION = "Replace `docs/product-overview.md` with the new guide? Answer yes or no.";
const WRITING_CASES = ["first run", "update", "approved", "cleanup"] as const;
const PAUSING_CASES = ["question", "notice pending", "replace question"] as const;
const REQUIRED_CASES = [
  "conflict",
  "unsafe output",
  "text",
  "link",
  "competing writer",
  "changed original",
  "sensitive input",
  "unrecognized",
  "missing answer",
  "question",
  "appeared",
  "failed write",
  "read-back mismatch",
  "first run",
  "notice pending",
  "update",
  "replace question",
  "no consent",
  "declined",
  "approved",
  "cleanup",
  "cleanup declined",
] as const;
/** Words that mark the retired slide and backup contract when they appear as an instruction. */
const STALE = [/presentation/i, /\bone slide\b/i, /slides\.md/, /^> Notes:/m, /\bBasis:/, /^- Backup:/m, /speaker notes/i, /\bbackup and read it back\b/i];
/** Words of the retired preview contract, which the README row and the update guidance must not use. */
const RETIRED_CONTRACT = [/\bpreview\b/i, /\binferred\b/i, /`no update asked`/, /`unresolved` row/];
const FILE_NAME = /^[\w.-]*\w\.(?:md|mdx|txt|ts|tsx|js|jsx|mjs|cjs|json|jsonc|ya?ml|toml|py|rb|go|rs|sh|html|css|sql|lock)$/i;
/** Framework, runtime, language, and data-store names that mark code-level
 * detail. Matched as whole words, case-sensitive, so plain English words stay out. */
const STACK_NAMES = new Set(
  "React Vue Angular Svelte Next.js Nuxt Remix Django Flask FastAPI Rails Laravel Symfony Node.js Deno Bun TypeScript JavaScript Python Ruby PHP Java Kotlin Golang Elixir Phoenix PostgreSQL Postgres MySQL SQLite MongoDB Redis GraphQL Prisma Drizzle Docker Kubernetes Tailwind Vite Webpack Elysia TanStack Expo SwiftUI".split(
    " ",
  ),
);
const PRICING = /\b(?:price|prices|pricing|fee|fees|cost|costs)\b/i;

/** The five walkthrough questions and the facts from the Kitshelf input that answer them. */
const WALKTHROUGH: { question: string; facts: string[] }[] = [
  { question: "Why limit loans?", facts: ["far fewer kits than members who want them", "fair"] },
  { question: "Who reserves and who hands off?", facts: ["Reserve this kit", "Hand over", "borrower", "steward"] },
  { question: "When is the kit available again?", facts: ["Check in", "Available again"] },
  { question: "What can a blocked borrower do?", facts: ["You already have a kit on loan. Return it before you reserve another."] },
  { question: "Can they renew today?", facts: ["No screen has a renew action", "nobody else is waiting for that kit"] },
];

/** The owner statements of the 0.1.0 copy in the Kitshelf update, read by hand, one per kind of owner reference. */
const OWNER_STATEMENTS = ["Members of one community workshop who need a tool for a single job.", "Stewards are volunteers, so the desk opens only at set hours.", "Nobody keeps a kit for more than two weeks", "We are starting with the wood shop members and will add the metal shop later."] as const;

/** Writes fences as ''' in the fixtures, so the template literals need no escaped backticks. */
const md = (text: string): string => text.replaceAll("'''", "```");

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

function afterFrontmatter(guide: string): string {
  const lines = guide.split("\n");
  if (lines[0] !== "---") return guide;
  const end = lines.indexOf("---", 1);
  return end === -1 ? guide : lines.slice(end + 1).join("\n");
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

function handbackValue(lines: readonly string[], name: string): string | undefined {
  const line = lines.find((each) => each.startsWith(`- ${name}: `));
  return line?.slice(`- ${name}: `.length);
}

const SKILL_COMMANDS = (fences(section(SKILL, "Checking the saved guide", "###"))[0]?.body ?? "").split("\n").filter((line) => line.startsWith("bun "));

function commandFor(phase: string, root: string): string {
  return (SKILL_COMMANDS.find((line) => line.includes(` ${phase} --root `)) ?? "").replace("<product-root>", root);
}

/* ── the catalogue ─────────────────────────────────────────────────────────── */

/** Returns one line per difference between the README, the changelog, the personas guide, and the skill. */
function catalogueDifferences(readme: string, personas: string, changelog: string): string[] {
  const differences: string[] = [];
  const target = `skills/docs/${SKILL_NAME}/SKILL.md`;
  const skillRow = rows(section(readme, "Skills"), (cell) => cell === "docs").find((cells) => cells[1] === `[${SKILL_NAME}](${target})`);
  if (skillRow === undefined) differences.push(`README: no docs row in the Skills table links ${SKILL_NAME} to ${target}`);
  else {
    const stale = [...STALE, ...RETIRED_CONTRACT].find((pattern) => pattern.test(skillRow[2] ?? ""));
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

/** The File outcomes rows: each case, its reply, its Next, and whether the reply adds the Warning line, the guide, or the open questions. */
type Outcome = { name: string; reply: string; next: string; warning: boolean; guide: boolean; questions: boolean };

function outcomesOf(skill: string): Outcome[] {
  return section(skill, "File outcomes", "###")
    .split("\n")
    .filter((line) => line.startsWith("| ") && !line.startsWith("| Case |") && !line.startsWith("| ---"))
    .map((line) => {
      const cells = line.replace(/^\|/, "").replace(/\|$/, "").split("|");
      const reply = cells.at(-2) ?? "";
      return {
        name: (cells[0] ?? "").trim(),
        reply: /`([^`]+)`/.exec(reply)?.[1] ?? "",
        next: (cells.at(-1) ?? "").trim().replaceAll("`", ""),
        warning: reply.includes("Warning line"),
        guide: reply.includes("guide below"),
        questions: reply.includes("open questions below"),
      };
    });
}

const GUIDANCE_ROWS = ["update", "replace question", "approved", "declined", "no consent", "changed original", "notice pending", "cleanup", "cleanup declined", "unrecognized", "conflict"] as const;
const WRAPPER_ROWS = ["conflict", "notice pending"] as const;

const normal = (marker: string): string => marker.replace(/<[^>]+>/g, "<>");

/** Returns one line per way the update guidance in docs/personas.md disagrees with File outcomes, the checker, the
 * recognized shapes, the installer, or the persona wrappers. */
function upgradeDifferences(personas: string, skill: string, wrappers: Record<string, string>, onboarding = ONBOARDING): string[] {
  const guidance = section(personas, GUIDANCE);
  if (guidance === "") return [`docs/personas.md: no ${GUIDANCE} section`];
  const differences: string[] = [];
  if (!guidance.includes(`\`${TARGET}\``)) differences.push(`docs/personas.md: the guidance does not name ${TARGET}`);
  const stale = RETIRED_CONTRACT.find((pattern) => pattern.test(guidance));
  if (stale !== undefined) differences.push(`docs/personas.md: the guidance holds the retired wording ${stale.source}`);
  const commands = fences(guidance).flatMap((fence) => fence.body.split("\n"));
  if (!commands.includes("npx skills update")) differences.push("docs/personas.md: the guidance does not update the skill");
  if (!commands.some((line) => line.includes("agent-install.sh") && line.includes(`--agent ${PERSONA}`) && line.includes("--force"))) differences.push(`docs/personas.md: the guidance does not install ${PERSONA} again with --force`);
  if (!guidance.includes("--model <id> --effort <level>")) differences.push("docs/personas.md: the guidance does not say how to keep a model or effort override");
  if (!guidance.includes(`\`${CHECKER}\``)) differences.push(`docs/personas.md: the guidance does not name ${CHECKER}`);
  const sentences = guidance.replace(/\s+/g, " ").split(/(?<=[.!?])\s+/);
  if (!sentences.some((sentence) => sentence.includes("agent-install.sh") && /\bchecker\b/.test(sentence) && /\b(?:never|not|only)\b/.test(sentence))) differences.push("docs/personas.md: the guidance does not say that the persona installer leaves out the checker");
  if (!sentences.some((sentence) => /\boutside the product checkout\b/.test(sentence))) differences.push("docs/personas.md: the guidance does not run the checker from outside the product checkout");
  const draft = commandFor("draft", "<product-root>");
  if (draft === "" || !commands.includes(draft)) differences.push("docs/personas.md: the guidance's checker command is not the skill's draft command");
  const markers = [...section(onboarding, "Recognizing an earlier guide").matchAll(/`((?:Product overview · format 1|Written by extract-product-overview on) [^`]+)`/g)].map((match) => normal(match[1] ?? ""));
  if (markers.length !== 2) differences.push(`onboarding: ${markers.length} legacy markers, not 2`);
  const named = [...guidance.matchAll(/`((?:Product overview · format 1|Written by extract-product-overview on) [^`]+)`/g)].map((match) => normal(match[1] ?? ""));
  for (const marker of markers) if (!named.includes(marker)) differences.push(`docs/personas.md: the guidance does not name the legacy marker ${marker}`);
  if (!guidance.includes(`\`version: "${SHIPPED}"\``)) differences.push(`docs/personas.md: the guidance does not name the ${SHIPPED} frontmatter`);
  const names = outcomesOf(skill).map((outcome) => outcome.name);
  const cited = [...guidance.matchAll(/`([^`]+)` row/g)].map((match) => match[1] ?? "");
  for (const name of new Set(cited)) {
    if (!names.includes(name)) differences.push(`docs/personas.md: the guidance names a ${name} row that File outcomes lacks`);
  }
  for (const name of GUIDANCE_ROWS) {
    if (!cited.includes(name)) differences.push(`docs/personas.md: the guidance does not name the ${name} row`);
  }
  const version = parseFrontmatter(skill.split(/\r?\n/)).nested.metadata?.version ?? "";
  for (const [file, text] of Object.entries(wrappers)) {
    for (const name of WRAPPER_ROWS) {
      if (!text.includes(`\`${name}\` row`)) differences.push(`${PERSONA}/${file}: does not name the ${name} row the guidance names`);
    }
    if (!text.includes(`version \`${version}\` of the skill`)) differences.push(`${PERSONA}/${file}: is not paired with skill version ${version}`);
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
  if (!workflow.includes(`](${CHECKER})`)) differences.push(`Workflow: no link to ${CHECKER}`);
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

/** Returns one line per missing File outcomes row, or a row whose write, check, or reply breaks the update rules.
 * Who may authorize each row is the concern of the checker tests' authority matrix. */
function outcomeDifferences(skill: string): string[] {
  const differences: string[] = [];
  const table = rows(section(skill, "File outcomes", "###"), (cell) => cell !== "" && cell !== "Case" && !/^-+$/.test(cell));
  const byCase = new Map(table.map((cells) => [cells[0] ?? "", cells]));
  for (const name of REQUIRED_CASES) {
    if (!byCase.has(name)) differences.push(`File outcomes: no row ${name}`);
  }
  for (const [name, cells] of byCase) {
    const [, , , , write = "", check = "", reply = ""] = cells;
    if ((WRITING_CASES as readonly string[]).includes(name)) {
      if (!write.includes(TARGET) || !/ once, as (?:a draft|the clean guide)$/.test(write)) differences.push(`File outcomes: ${name} does not write the target once`);
      if (!/^full read-back, then the (?:draft|clean) check$/.test(check)) differences.push(`File outcomes: ${name} has no read-back and check`);
      if (!reply.startsWith("Written:")) differences.push(`File outcomes: ${name} does not reply Written`);
    } else {
      if (!write.startsWith("none") || write.includes(TARGET)) differences.push(`File outcomes: ${name} writes`);
      const pauses = (PAUSING_CASES as readonly string[]).includes(name);
      if (!reply.startsWith(pauses ? "Paused:" : "Not written:")) differences.push(`File outcomes: ${name} does not reply ${pauses ? "Paused" : "Not written"}`);
    }
  }
  const mismatch = byCase.get("read-back mismatch") ?? [];
  if (!(mismatch[6] ?? "").includes("may be damaged") || !(mismatch[6] ?? "").includes("Warning")) differences.push("File outcomes: read-back mismatch does not warn of damage");
  if (!(byCase.get("text")?.[6] ?? "").includes("guide below")) differences.push("File outcomes: text does not return the guide");
  if (!(byCase.get("failed write")?.[1] ?? "").includes("never began")) differences.push("File outcomes: failed write does not require that the write never began");
  if (!(byCase.get("missing answer")?.[6] ?? "").includes("open questions below")) differences.push("File outcomes: missing answer returns no open questions");
  if (!(byCase.get("notice pending")?.[6] ?? "").includes("notice below")) differences.push("File outcomes: notice pending does not return the notice");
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

/* ── guides ─────────────────────────────────────────────────────────────────── */

type Part = { title: string; lines: string[] };

/** The guide's H2 sections, outside fenced blocks. */
function parts(guide: string): Part[] {
  const result: Part[] = [];
  for (const line of unfenced(afterFrontmatter(guide))) {
    if (line.startsWith("## ")) result.push({ title: line.slice(3), lines: [] });
    else result.at(-1)?.lines.push(line);
  }
  return result;
}

const bodyParts = (guide: string): Part[] => parts(guide).filter((part) => part.title !== OPEN_QUESTIONS && part.title !== SOURCES);

/** The guide's text before Open questions and Sources, outside the frontmatter, fenced blocks, and quote blocks. */
function bodyText(guide: string): string {
  const lines = unfenced(afterFrontmatter(guide));
  const end = lines.findIndex((line) => line === `## ${OPEN_QUESTIONS}` || line === `## ${SOURCES}`);
  return lines
    .slice(0, end === -1 ? lines.length : end)
    .filter((line) => !line.startsWith(">"))
    .join("\n");
}

function questionsOf(guide: string): string[] {
  return (parts(guide).find((part) => part.title === OPEN_QUESTIONS)?.lines ?? []).filter((line) => /^\d+\. /.test(line));
}

const WITHHELD = "withheld";
/** The one entry of a Product documents list when discovery found no product document. */
const NONE_FOUND = "- none found";

function documentsOf(guide: string): { path: string; state: string }[] {
  const lines = parts(guide).find((part) => part.title === SOURCES)?.lines ?? [];
  const at = lines.indexOf("Product documents:");
  if (at === -1) return [];
  return lines.slice(at + 1).flatMap((line) => {
    const match = /^- (?:`([^`]+)`|(withheld): a path that is not safe to name) — (read|not read)$/.exec(line);
    return match === null ? [] : [{ path: match[1] ?? match[2] ?? "", state: match[3] ?? "" }];
  });
}

/** True for a path that names a person or a personal folder: an email address, a home folder, or a top-level personal folder. */
function unsafePath(path: string): boolean {
  return path.includes("@") || path.startsWith("~") || /^(?:home|Users)\//.test(path);
}

/** Returns the checker's problems for `phase`, then code-level words and unsafe, unknown, or repeated documents. */
function guideDifferences(guide: string, phase: Phase, sources = SOURCES_REFERENCE): string[] {
  const differences = checkOverview(guide, phase).map((problem) => `Checker: ${problem}`);
  for (const line of bodyText(guide).split("\n")) {
    if (!line.startsWith("# ")) differences.push(...codeDifferences("Guide", line));
  }
  const discovery = parseDiscovery(sources);
  const seen = new Set<string>();
  for (const { path } of documentsOf(guide)) {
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
  const renewal = text.split("\n").find((line) => line.includes("nobody else is waiting for that kit"));
  if (renewal !== undefined && !renewal.includes("(planned)")) differences.push("Walkthrough: the planned renewal is not marked (planned)");
  const priced = PRICING.exec(text)?.[0];
  if (priced !== undefined) differences.push(`Walkthrough: a pricing claim (${priced})`);
  return differences;
}

/* ── replies ───────────────────────────────────────────────────────────────── */

const HANDBACK_TEMPLATE = (fences(section(SKILL, "The handback block", "###"))[0]?.body ?? "").split("\n");
const REPORT_LINES = HANDBACK_TEMPLATE.flatMap((line) => /^- ([^:]+): /.exec(line)?.[1] ?? []).filter((name) => name !== "Warning");
const WARNING_LINE = HANDBACK_TEMPLATE.find((line) => line.startsWith("- Warning: ")) ?? "";
const WRITES = ["none", "draft saved", "cleanup saved", "uncertain"] as const;
const WAITING = ["nothing", "a check run", "a cleanup answer"] as const;

/** Returns one line per report line that disagrees with `guide`; the documents line counts the draft `listed`. */
function countDifferences(lines: readonly string[], guide: string, listed = guide): string[] {
  const differences: string[] = [];
  const questions = questionsOf(guide);
  const at = lines.findIndex((line) => line.startsWith("- Open questions: "));
  const numbered = at === -1 ? [] : lines.slice(at + 1).filter((line) => /^\d+\. /.test(line));
  const open = questions.length === 0 ? "none" : `${questions.length}, each on its own numbered line below`;
  if (handbackValue(lines, OPEN_QUESTIONS) !== open || numbered.join("\n") !== questions.join("\n")) differences.push("Reply: the open questions differ from the guide's Open questions");
  const documents = documentsOf(listed);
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
  if (!(WRITES as readonly string[]).includes(handbackValue(lines, "Writes") ?? "none")) differences.push("Reply: the Writes line is not one the template allows");
  if (!(WAITING as readonly string[]).includes(handbackValue(lines, "Waiting for") ?? "nothing")) differences.push("Reply: the Waiting for line is not one the template allows");
  if (lines.filter((line) => line.startsWith("- Next: ")).length > 1) differences.push("Reply: more than one Next line");
  if (lines.some((line) => line.startsWith("- Warning: "))) differences.push("Reply: a Written or text reply holds a Warning line");
  return differences;
}

function writtenDifferences(reply: string, guide: string, listed = guide): string[] {
  const lines = reply.split("\n");
  const words = /^Written: `docs\/product-overview\.md` — (?:draft|cleanup) saved, (\d+) words\.$/.exec(lines[0] ?? "")?.[1];
  const differences = Number(words) === guide.split(/\s+/).filter(Boolean).length ? [] : ["Reply: the word count differs from the guide"];
  return [...differences, ...countDifferences(lines, guide, listed)];
}

function outcomeOfReply(reply: string, skill: string): Outcome | undefined {
  const first = reply.split("\n")[0] ?? "";
  return outcomesOf(skill).find((each) => each.reply !== "" && !each.reply.startsWith("Written") && first === `${each.reply}.`);
}

function carriesGuide(lines: readonly string[]): boolean {
  return lines.some((line, i) => (line === "---" && (lines[i + 1] ?? "").startsWith("created-date:")) || /^# \S/.test(line));
}

/** Returns one line per way a Not written reply breaks its File outcomes row. Only a text reply carries the guide. */
function handbackDifferences(reply: string, skill: string): string[] {
  const lines = reply.split("\n");
  const outcome = outcomeOfReply(reply, skill);
  if (outcome === undefined || !outcome.reply.startsWith("Not written: ")) return [`Reply: "${(lines[0] ?? "").slice(0, 60)}" is not a Not written reply of File outcomes`];
  const start = lines.findIndex((line, i) => line === "---" && (lines[i + 1] ?? "").startsWith("created-date:"));
  const head = start === -1 ? lines : lines.slice(0, start);
  const guide = start === -1 ? "" : lines.slice(start).join("\n");
  if (outcome.guide) {
    if (guide === "") return ["Reply: a text reply carries no guide"];
    const differences = countDifferences(head, guide);
    for (const [name, value] of [
      ["Writes", "none"],
      ["Check", "none"],
      ["Waiting for", "nothing"],
      ["Next", outcome.next],
    ] as const) {
      if (handbackValue(head, name) !== value) differences.push(`Reply: the text reply's ${name} line is not ${value}`);
    }
    return differences;
  }
  const differences: string[] = [];
  if (guide !== "" || carriesGuide(head) || head.some((line) => MARKER_LIKE.test(line))) differences.push(`Reply: the ${outcome.name} reply carries the guide`);
  const next = head.filter((line) => line.startsWith("- Next: "));
  if (next.length !== 1) differences.push(`Reply: the ${outcome.name} reply has no single Next line`);
  else if (next[0] !== `- Next: ${outcome.next}`) differences.push(`Reply: the ${outcome.name} reply's Next line is not its row's`);
  const warnings = head.filter((line) => line.startsWith("- Warning: "));
  if (outcome.warning ? warnings.length !== 1 : warnings.length > 0) differences.push(`Reply: the ${outcome.name} reply's Warning line does not match its row`);
  else if (outcome.warning) differences.push(...warningDifferences(outcome.name, warnings[0] ?? ""));
  const writes = handbackValue(head, "Writes");
  if (outcome.name === "unsafe output") {
    if (writes !== undefined) differences.push("Reply: the unsafe output reply holds more than its reason and Next lines");
  } else if (writes !== (outcome.warning ? "uncertain" : "none")) differences.push(`Reply: the ${outcome.name} reply's Writes line is not ${outcome.warning ? "uncertain" : "none"}`);
  if (outcome.questions) {
    const at = head.findIndex((line) => line.startsWith("- Open questions: "));
    const after = at === -1 ? [] : head.slice(at + 1).filter((line) => line.trim() !== "" && !/^- (?:Next|Warning|Writes): /.test(line));
    const expected = after.length === 0 ? "none" : `${after.length}, each on its own numbered line below`;
    const numbered = after.every((line, i) => line.startsWith(`${i + 1}. `) && /\? — \S/.test(line));
    if (at === -1 || handbackValue(head, OPEN_QUESTIONS) !== expected || !numbered) differences.push(`Reply: the ${outcome.name} reply's open questions do not match its Open questions line`);
  }
  const allowed = outcome.questions ? /^(?:- (?:Writes|Next|Warning|Open questions): |\d+\. )/ : /^- (?:Writes|Next|Warning): /;
  const other = head.slice(1).filter((line) => line.trim() !== "" && !allowed.test(line));
  if (other.length > 0) differences.push(`Reply: the ${outcome.name} reply holds more than its reason, Writes, Next, ${outcome.questions ? "and open questions" : "and Warning"} lines`);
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

const PENDING_WAIT: Record<string, string> = { question: "an answer", "notice pending": "the notice to reach the owner", "replace question": "a replacement answer" };
const PENDING_FIELDS = ["Target", "Phase", "Writes", "Check", "Waiting for", "Next"] as const;

/** Returns one line per way a pending block breaks the template: its row, its six fields in order, and what it relays. */
function pendingDifferences(block: string, skill: string): string[] {
  const lines = block.split("\n");
  const outcome = outcomeOfReply(block, skill);
  if (outcome === undefined || !outcome.reply.startsWith("Paused: ")) return [`Pending: "${(lines[0] ?? "").slice(0, 60)}" is not a Paused reply of File outcomes`];
  const differences: string[] = [];
  const fields = lines.slice(1, 1 + PENDING_FIELDS.length).map((line) => /^- ([^:]+): /.exec(line)?.[1] ?? "");
  if (fields.join(",") !== PENDING_FIELDS.join(",")) differences.push(`Pending: the ${outcome.name} block's fields are not ${PENDING_FIELDS.join(", ")}`);
  if (handbackValue(lines, "Target") !== `\`${TARGET}\``) differences.push(`Pending: the ${outcome.name} block names another target`);
  if (!["intake", "draft", "clean"].includes(handbackValue(lines, "Phase") ?? "")) differences.push(`Pending: the ${outcome.name} block has no phase`);
  if (!["none", "draft saved", "cleanup saved"].includes(handbackValue(lines, "Writes") ?? "")) differences.push(`Pending: the ${outcome.name} block's Writes line is not one the template allows`);
  if (handbackValue(lines, "Waiting for") !== PENDING_WAIT[outcome.name]) differences.push(`Pending: the ${outcome.name} block does not wait for ${PENDING_WAIT[outcome.name]}`);
  if (handbackValue(lines, "Next") !== outcome.next) differences.push(`Pending: the ${outcome.name} block's Next line is not its row's`);
  const relay = lines.slice(1 + PENDING_FIELDS.length);
  if (relay.length === 0 || relay.some((line) => line.trim() === "")) differences.push(`Pending: the ${outcome.name} block relays nothing, or a blank line`);
  if (carriesGuide(relay)) differences.push(`Pending: the ${outcome.name} block carries the guide`);
  if (outcome.name !== "question" && relay[0] !== NOTICE_HEAD) differences.push(`Pending: the ${outcome.name} block does not open its relay with the notice`);
  if (outcome.name === "replace question" && relay.at(-1) !== REPLACE_QUESTION) differences.push("Pending: the replace question block does not end with the replacement question");
  return differences;
}

/* ── recognizing an earlier copy ───────────────────────────────────────────── */

type Shape = "the 0.2.0 draft" | "the 0.2.0 clean guide" | "the pre-release format 1" | "the 0.1.0 format";

/** The 0.1.0 titles that references/onboarding.md lists, in order. */
function legacyTitles(onboarding: string): string[] {
  const line = section(onboarding, "The 0.1.0 format", "###")
    .split("\n")
    .find((each) => each.startsWith("- its H2 titles are"));
  return [...(line ?? "").matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? "");
}

function sourceGroups(guide: string): string[] {
  return (parts(guide).find((part) => part.title === SOURCES)?.lines ?? []).filter((line) => line.startsWith("- ") && !line.startsWith("- `") && !line.startsWith(`- ${WITHHELD}:`) && line !== NONE_FOUND);
}

function inventoryOf(guide: string): "documents" | "none found" | "mixed" | "empty" {
  const lines = parts(guide).find((part) => part.title === SOURCES)?.lines ?? [];
  const at = lines.indexOf("Product documents:");
  if (at === -1) return "empty";
  const none = lines.slice(at + 1).includes(NONE_FOUND);
  const documents = documentsOf(guide).length > 0;
  if (none) return documents ? "mixed" : "none found";
  return documents ? "documents" : "empty";
}

/** Recognizes a copy as one of the four shapes: the checker's two, or the two legacy shapes read here independently. */
function recognize(copy: string, onboarding = ONBOARDING): { shape: Shape | null; differences: string[] } {
  const lines = unfenced(copy);
  if (lines[0] === "---") {
    if (checkOverview(copy, "draft").length === 0) return { shape: "the 0.2.0 draft", differences: [] };
    if (checkOverview(copy, "clean").length === 0) return { shape: "the 0.2.0 clean guide", differences: [] };
    return { shape: null, differences: ["0.2.0: the copy passes neither the draft nor the clean check"] };
  }
  const head = lines.filter((line) => line.trim() !== "");
  const sections = parts(copy);
  const hasText = (part: Part | undefined, keep: (line: string) => boolean): boolean => (part?.lines ?? []).some((line) => line.trim() !== "" && keep(line));
  const differences: string[] = [];
  const marker = PRERELEASE_MARKER.exec(head[1] ?? "");
  if (marker !== null) {
    if (!/^# \S/.test(head[0] ?? "")) differences.push("Pre-release: no title line");
    if (!realDate(marker[1] ?? "")) differences.push("Pre-release: the marker's date is not a real date");
    if (lines.filter((line) => MARKER_LIKE.test(line)).length !== 1) differences.push("Pre-release: not exactly one marker line");
    const titles = sections.map((part) => part.title);
    if (titles.length < 3 || titles.slice(-2).join(",") !== `${OPEN_QUESTIONS},${SOURCES}`) differences.push("Pre-release: no body section, or Open questions and Sources are not the last two sections");
    const prose = (line: string): boolean => !/^(?:#|>|- |\d+\. |\||Owner: |Conflict: |Product overview · )/.test(line);
    const opening = lines.slice(
      lines.indexOf(head[1] ?? "") + 1,
      lines.findIndex((line) => line.startsWith("## ")),
    );
    if (!opening.some((line) => line.trim() !== "" && prose(line))) differences.push("Pre-release: no opening prose");
    for (const part of bodyParts(copy)) {
      if (!hasText(part, prose)) differences.push(`Pre-release: ${part.title} holds no prose`);
    }
    const questions = sections.find((part) => part.title === OPEN_QUESTIONS);
    if (!hasText(questions, (line) => /^\d+\. /.test(line) || line === "None.")) differences.push("Pre-release: Open questions holds neither a question nor None.");
    const inventory = inventoryOf(copy);
    if (sourceGroups(copy).length === 0 || inventory === "empty" || inventory === "mixed") differences.push("Pre-release: Sources holds no source group or no Product documents entry");
    return { shape: differences.length === 0 ? "the pre-release format 1" : null, differences };
  }
  const legacy = LEGACY_MARKER.exec(head[1] ?? "");
  if (!/^# .+: product overview$/.test(head[0] ?? "") || legacy === null) return { shape: null, differences: ["Neither shape: no frontmatter, no pre-release marker, and no 0.1.0 title and marker"] };
  if (!realDate(legacy[1] ?? "")) differences.push("0.1.0: the marker's date is not a real date");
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
  return { shape: differences.length === 0 ? "the 0.1.0 format" : null, differences };
}

function realDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
}

/** The owner statements of a 0.1.0 copy, by the onboarding mapping table. An entry that points at nothing, or twice
 * at one line, is unresolved. */
function legacyOwnerStatements(legacy: string): { statements: string[]; unresolved: string[] } {
  const statements: string[] = [];
  const unresolved: string[] = [];
  for (const part of parts(legacy)) {
    const headline = /^\*\*(.*)\*\*$/.exec(part.lines.find((line) => line.trim() !== "") ?? "")?.[1];
    const bullets = part.lines.filter((line) => /^- \S/.test(line)).map((line) => line.slice(2));
    const pointed = new Set<string>();
    for (const line of part.lines) {
      const basis = /^> - (H|\d+): owner — /.exec(line);
      if (basis !== null) {
        const key = basis[1] ?? "";
        const words = key === "H" ? headline : bullets[Number(key) - 1];
        if (words === undefined || pointed.has(key)) unresolved.push(`${part.title}: ${key}`);
        else statements.push(words.replace(/ \(inferred\)$/, ""));
        pointed.add(key);
      }
      const note = /^> - (.*) \[owner: [^\]]+\]$/.exec(line);
      if (note !== null) statements.push(note[1] ?? "");
    }
    const added = part.lines.filter((line) => line.trim() !== "" && !line.startsWith(">") && !line.startsWith("- ") && !/^\*\*.*\*\*$/.test(line));
    statements.push(...added);
  }
  return { statements, unresolved };
}

const ownerLines = (guide: string): string[] => unfenced(guide).flatMap((line) => (line.startsWith("Owner: ") ? [line.slice(7)] : []));

function earlierOwnerStatements(copy: string): string[] {
  return recognize(copy).shape === "the 0.1.0 format" ? legacyOwnerStatements(copy).statements : ownerLines(copy);
}

function ownerDifferences(earlier: string, guide: string): string[] {
  const kept = ownerLines(guide);
  return earlierOwnerStatements(earlier).flatMap((statement) => (kept.includes(statement) ? [] : [`Owner: "${statement}" is not kept word for word`]));
}

function lastDate(copy: string): string {
  return /^updated-date: "(\d{4}-\d{2}-\d{2})"$/m.exec(copy)?.[1] ?? PRERELEASE_MARKER.exec(unfenced(copy).find((line) => PRERELEASE_MARKER.test(line)) ?? "")?.[1] ?? LEGACY_MARKER.exec(unfenced(copy).find((line) => LEGACY_MARKER.test(line)) ?? "")?.[1] ?? "no date";
}

/** Returns one line per notice line that disagrees with the earlier copy, the new guide, or a safety condition. */
function noticeDifferences(notice: string, earlier: string, guide: string): string[] {
  const lines = notice.trimEnd().split("\n");
  const differences: string[] = [];
  if (lines[0] !== NOTICE_HEAD) differences.push("Notice: the first line does not say that the run replaces the file with no backup");
  const shape = recognize(earlier).shape ?? "an unrecognized copy";
  const opening = parts(earlier)[0]?.lines.find((line) => line.trim() !== "") ?? "";
  const words = earlier.split(/\s+/).filter(Boolean).length;
  if (handbackValue(lines, "Current copy") !== `${shape}, dated ${lastDate(earlier)}, ${words} words, opening "${opening}"`) differences.push("Notice: the Current copy line differs from the earlier copy");
  if ((handbackValue(lines, "Changes") ?? "").trim() === "") differences.push("Notice: no Changes line");
  const owners = ownerLines(guide);
  if (Number(/^(\d+) kept word for word/.exec(handbackValue(lines, "Owner statements") ?? "")?.[1]) !== owners.length) differences.push("Notice: the owner count differs from the guide's Owner paragraphs");
  for (const statement of earlierOwnerStatements(earlier)) {
    if (!owners.includes(statement)) differences.push(`Notice: "${statement}" is not kept word for word`);
  }
  const how = handbackValue(lines, "How the write works") ?? "";
  if (!/\bGit\b/.test(how) || !/\bonly\b/.test(how) || !/\bcommit\b/.test(how) || !/\brestore\b/.test(how)) differences.push("Notice: the write line does not say that Git can restore the file only from a commit");
  if (!/\bno copy is kept\b/i.test(how)) differences.push("Notice: the write line does not say that no copy is kept");
  const last = lines.at(-1) ?? "";
  if (last.includes("?") && last !== REPLACE_QUESTION) differences.push("Notice: the closing question is not the replacement question");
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

const blocks = (text: string, first: (line: string) => boolean): string[] => fences(text).flatMap((fence) => (first(fence.body.split("\n")[0] ?? "") ? [fence.body] : []));
const guidesOf = (scenario: Scenario): string[] => blocks(scenario.with, (line) => line === "---");
const repliesOf = (scenario: Scenario): string[] => blocks(scenario.with, (line) => /^(?:Not written|Written|Paused): /.test(line));
const legacyOf = (scenario: Scenario): string => blocks(scenario.prompt, (line) => line.endsWith(": product overview"))[0] ?? "";
const noticeOf = (scenario: Scenario): string => {
  const pending = repliesOf(scenario).find((reply) => reply.split("\n").includes(NOTICE_HEAD)) ?? "";
  const lines = pending.split("\n");
  return lines.slice(lines.indexOf(NOTICE_HEAD)).join("\n");
};

/** Returns one line per way the scenarios break their pairing, save no checked guide, or name the retired path. */
function scenarioDifferences(examples: string): string[] {
  const differences: string[] = [];
  const all = scenarios(examples);
  if (all.length !== 2) differences.push(`Examples: ${all.length} scenarios; expected 2`);
  all.forEach((scenario, i) => {
    const name = `Scenario ${i + 1}`;
    if (fences(scenario.prompt).length === 0) differences.push(`${name}: the prompt supplies no fenced input`);
    if (fences(scenario.without).length === 0) differences.push(`${name}: the without-skill branch shows no artefact`);
    if (guidesOf(scenario).length === 0 || repliesOf(scenario).length === 0) differences.push(`${name}: the with-skill branch shows no saved guide or no reply`);
    for (const output of [...guidesOf(scenario), ...repliesOf(scenario)]) {
      if (output.includes(RETIRED)) differences.push(`${name}: an output names ${RETIRED}`);
    }
  });
  const update = all[1];
  if (update !== undefined) {
    const legacy = legacyOf(update);
    if (recognize(legacy).shape !== "the 0.1.0 format") differences.push("Scenario 2: the earlier copy is not in the 0.1.0 format the reference describes");
    const notice = noticeOf(update);
    if (notice === "") differences.push("Scenario 2: no notice before the replacement");
    else if (noticeDifferences(notice, legacy, guidesOf(update)[0] ?? "").length > 0) differences.push("Scenario 2: the notice disagrees with the earlier copy or the new guide");
  }
  return differences;
}

/* ── the Slipcheck fixtures ────────────────────────────────────────────────── */

const ROOT = "/work/slipcheck";

/** The repository facts of a made-up one-person product: one page, one role, no handoff. */
const SHORT_INPUT = ["README.md: Slipcheck shows the members of one sailing club when they can launch a boat from the club slipway, which dries out at low tide.", 'Slipway page: "Launch window: 10:40 to 15:10". Outside the window: "No launch now. The next window opens at 22:55."'].join("\n");

const SHORT_FACTS = ["sailing club", "slipway", "dries out at low tide", "Launch window: 10:40 to 15:10", "No launch now"] as const;

/** A first draft for SHORT_INPUT: one journey, one person, both diagrams, and one deferred question. */
const SHORT_DRAFT = md(`---
created-date: "2026-12-17"
updated-date: "2026-12-17"
updated-by-model: "wren-5-2"
version: "0.2.0"
---

# Slipcheck

## The product in one sentence

Slipcheck tells the members of one sailing club whether they can launch a boat from the club slipway, which dries out at low tide.

## The problem

The slipway dries out at low tide, so the answer changes through the day, and a member who arrives at the wrong time cannot launch.

## Who it is for

A member of the sailing club who wants to take a boat out. Nobody else takes part.

## What people can do

A member checks the slipway page before a trip. The page answers one question: can a boat launch now, and if not, when.

1. The member opens the slipway page and reads today's launch window, such as "Launch window: 10:40 to 15:10".

Outside the window, the page says "No launch now" and gives the time the next window opens.

## How the product is organized

Slipcheck is one page, the slipway page.

## Process flow

'''mermaid
flowchart TD
  open["Member opens the slipway page"] --> window{"Inside the launch window?"}
  window -->|"Yes"| launch["Member launches the boat"]
  window -->|"No"| wait["Page says No launch now and when the next window opens"]
'''

The member reads one answer and either launches or waits for the next window.

## Product work graph

'''mermaid
flowchart LR
  page["Slipway page"] -->|"Launch window"| member["Member"]
  member -->|"Boat to launch"| slipway["Slipway"]
'''

The page gives the member the launch window. The member alone decides whether to launch; nobody else takes part.

## Product principles

One answer, readable at a glance before a trip.

## Vocabulary

The launch window is the time when the slipway holds enough water to launch a boat.

## Business model

How the club pays for the page is not known yet (open question 1).

## Where it stands today

The slipway page works today.

## Open questions

1. How does the club pay for Slipcheck? — No page or document mentions money, and the owner left it open.

## Sources

- What Slipcheck is for, who uses it, and why the slipway is not always usable: the product README — stated
- The launch window and the No launch now message: the slipway page — observed

Product documents:

- \`README.md\` — read`);

/** SHORT_DRAFT after cleanup, written out by hand: no Open questions, no pointer, no Product documents list. */
const SHORT_CLEAN = swapText(
  swapText(swapText(swapText(SHORT_DRAFT, 'updated-date: "2026-12-17"', 'updated-date: "2026-12-18"'), "is not known yet (open question 1).", "is not known yet."), "## Open questions\n\n1. How does the club pay for Slipcheck? — No page or document mentions money, and the owner left it open.\n\n", ""),
  "\n\nProduct documents:\n\n- `README.md` — read",
  "",
);

const SHORT_QUESTION = "How does the club pay for Slipcheck?";
const SHORT_DEFER = "I don't know yet. Leave it open.";

/** A copy a pre-release build wrote: a dated marker, free headings, and one owner paragraph. */
const PRERELEASE = `# Slipcheck

Product overview · format 1 · 2026-12-10

Slipcheck tells the members of one sailing club whether they can launch a boat from the club slipway. The slipway dries out at low tide, so the answer changes through the day.

## Checking the slipway before a trip

A member checks the slipway page before a trip. The page answers one question: can a boat launch now, and if not, when.

1. The member opens the slipway page and reads today's launch window, such as "Launch window: 10:40 to 15:10".

Owner: Members check before every trip, not only at weekends.

## Open questions

None.

## Sources

- What Slipcheck is for, who uses it, and why the slipway is not always usable: the product README — stated
- The launch window and the No launch now message: the slipway page — observed

Product documents:

- \`README.md\` — read`;

/** A copy version 0.1.0 wrote, with one owner headline, one owner bullet, one owner note, and one added paragraph. */
const LEGACY = `# Slipcheck: product overview

Written by extract-product-overview on 2026-12-01.

${legacyTitles(ONBOARDING)
  .map((title) => {
    const owned: Record<string, string> = {
      "Who it is for": "**Members of one sailing club who keep a boat at the club.**\n\n- Members launch from the club slipway\n\n> Notes:\n>\n> - The slipway is free for members. [owner: the owner]\n>\n> Basis:\n>\n> - H: owner — the owner\n> - 1: observed — the slipway page\n\nWe will add the dinghy park later.",
      "Product principles": "**One answer at a glance.**\n\n- Check before every trip\n\n> Notes:\n>\n> Basis:\n>\n> - H: stated — the README\n> - 1: owner — the owner",
      Sources: "**The overview rests on the README and the slipway page.**\n\n- The README: why the product exists",
    };
    return `## ${title}\n\n${owned[title] ?? `**${title} of Slipcheck, as the README states it.**\n\n- A line from the README`}`;
  })
  .join("\n\n")}`;

const LEGACY_OWNER = ["Members of one sailing club who keep a boat at the club.", "The slipway is free for members.", "We will add the dinghy park later.", "Check before every trip"] as const;

/** The draft a delegated update of PRERELEASE saves: the created date the owner confirmed, its own model, and the owner paragraph kept. */
const UPDATED_DRAFT = swapText(
  swapText(swapText(swapText(SHORT_DRAFT, 'created-date: "2026-12-17"', 'created-date: "2026-12-10"'), 'updated-by-model: "wren-5-2"', 'updated-by-model: "kestrel-4-1"'), "1. The member opens the slipway page", "Owner: Members check before every trip, not only at weekends.\n\n1. The member opens the slipway page"),
  "- `README.md` — read",
  "- `docs/product-overview.md` — read\n- `README.md` — read",
);
const UPDATED_CLEAN = swapText(
  swapText(swapText(swapText(UPDATED_DRAFT, 'updated-date: "2026-12-17"', 'updated-date: "2026-12-18"'), "is not known yet (open question 1).", "is not known yet."), "## Open questions\n\n1. How does the club pay for Slipcheck? — No page or document mentions money, and the owner left it open.\n\n", ""),
  "\n\nProduct documents:\n\n- `docs/product-overview.md` — read\n- `README.md` — read",
  "",
);

/** A later update of SHORT_CLEAN, where the owner answers the business model and no question stays open. */
const REUSE_ANSWER = "The club pays for it from the members' annual dues.";
const REUSED_DRAFT = swapText(
  swapText(
    swapText(swapText(SHORT_DRAFT, 'updated-date: "2026-12-17"', 'updated-date: "2026-12-20"'), "How the club pays for the page is not known yet (open question 1).", `The owner says how the club pays for the page:\n\nOwner: ${REUSE_ANSWER}`),
    "1. How does the club pay for Slipcheck? — No page or document mentions money, and the owner left it open.",
    "None.",
  ),
  "- `README.md` — read",
  "- `docs/product-overview.md` — read\n- `README.md` — read",
);

const wordsOf = (text: string): number => text.split(/\s+/).filter(Boolean).length;

/** A Written reply for `guide`, with the report lines a Slipcheck run gives. `listed` is the draft whose list the documents line counts. */
function written(guide: string, o: { phase: "draft" | "cleanup"; check: string; waiting: string; next: string; asked: string; changed: string; tail?: readonly string[]; listed?: string }): string {
  const listed = o.listed ?? guide;
  const documents = documentsOf(listed);
  const unread = documents.filter((each) => each.state === "not read").map((each) => each.path);
  const questions = questionsOf(guide);
  const owners = ownerLines(guide).length;
  return [
    `Written: \`${TARGET}\` — ${o.phase} saved, ${wordsOf(guide)} words.`,
    `- Writes: ${o.phase} saved`,
    `- Check: ${o.check}`,
    `- Waiting for: ${o.waiting}`,
    `- Next: ${o.next}`,
    "- Read: 2 of 120 files, 2 of 50 searches.",
    `- Product documents: ${documents.length - unread.length} checked of ${documents.length} found; not read: ${unread.length === 0 ? "none" : unread.join(", ")}`,
    "- Journeys traced: 1: checking the slipway before a trip",
    "- Conflicts: none found",
    `- Owner statements: ${owners === 0 ? "none" : `${owners} kept word for word`}`,
    "- Skipped at the budget: none",
    `- Asked: ${o.asked}`,
    `- Changed since the last run: ${o.changed}`,
    `- Open questions: ${questions.length === 0 ? "none" : `${questions.length}, each on its own numbered line below`}`,
    ...questions,
    ...(o.tail ?? []),
  ].join("\n");
}

function pending(row: "question" | "notice pending" | "replace question", phase: string, relay: string): string {
  const reply = outcomesOf(SKILL).find((each) => each.name === row);
  return [`${reply?.reply}.`, `- Target: \`${TARGET}\``, `- Phase: ${phase}`, "- Writes: none", "- Check: none", `- Waiting for: ${PENDING_WAIT[row]}`, `- Next: ${reply?.next}`, relay].join("\n");
}

const result = (phase: Phase, pass = true): string => [`Phase: ${phase}`, `Command: ${commandFor(phase, ROOT)}`, `Exit: ${pass ? 0 : 1}`, pass ? `validate-overview: ${phase}: pass (${TARGET})` : `validate-overview: ${phase}: fail (${TARGET})`].join("\n");

const CLEANUP_LINES = (draft: string): string[] => {
  const n = questionsOf(draft).length;
  const owners = ownerLines(draft).length;
  return [
    `Cleanup removes: \`## Open questions\` with its ${n} question${n === 1 ? "" : "s"}, ${n === 0 ? "no pointer" : `the pointer \`(open question 1)\``}, and the \`Product documents:\` list. The source groups, every caveat, ${owners === 0 ? "no `Owner:` paragraph" : `the \`Owner:\` paragraph${owners === 1 ? "" : "s"}`}, and both diagrams stay.`,
    PROMPT,
  ];
};

function noticeFor(earlier: string, guide: string, changes: string): string {
  const shape = recognize(earlier).shape ?? "";
  const opening = parts(earlier)[0]?.lines.find((line) => line.trim() !== "") ?? "";
  return [
    NOTICE_HEAD,
    `- Current copy: ${shape}, dated ${lastDate(earlier)}, ${wordsOf(earlier)} words, opening "${opening}"`,
    `- Changes: ${changes}`,
    `- Owner statements: ${ownerLines(guide).length} kept word for word`,
    "- How the write works: one write replaces the file, then a full read-back. No other file is written and no copy is kept. This holds only while nobody else saves to the file and no path on the way is a link. To keep the current text, copy it yourself first; Git can restore it only from a commit you made.",
  ].join("\n");
}

/* ── relay sequences ───────────────────────────────────────────────────────── */

/** A made-up run: where it runs, the owner's words, what the run was given, the copy at the target, and the skill version it loaded. */
type Run = { mode: "main" | "child"; ownerRequest: string; task: string; existing: string | null; skillVersion: string };

type Event = { by: "owner"; says: string } | { by: "parent"; shows: string } | { by: "parent"; resumes: string } | { by: "run"; reads: string } | { by: "run"; shows: string } | { by: "run"; reply: string } | { by: "run"; saves: Phase; text: string } | { by: "runner"; result: string } | { by: "file"; becomes: string };

type Waiting = { kind: "question" | "notice" | "replace" | "cleanup" | "check" | "failure"; relay: string; shown: boolean; answer?: string };

const KIND_NAME: Record<Waiting["kind"], string> = { question: "question", notice: "notice", replace: "replacement question", cleanup: "cleanup prompt", check: "check", failure: "failed check" };

/** The Next of the skill's Check and sign-off row for `phase` and `result`. */
const signOffNext = (skill: string, phase: Phase, result: string): string => rows(section(skill, "Check and sign-off", "###"), (cell) => cell === phase).find((cells) => cells[1] === result)?.[3] ?? "";
const PLAIN_YES = /^yes\.?$/i;
const EXPLICIT = /\b(?:update|replace)\b[^.]*\bproduct overview\b/i;

/** Returns one line per broken relay rule: only the owner decides, the parent relays unchanged, the notice comes first,
 * every save waits for a runner's check, cleanup needs both a pass and a fresh yes, and a stale pair opens nothing. */
function relayDifferences(run: Run, events: readonly Event[], skill = SKILL): string[] {
  const out: string[] = [];
  const note = (line: string): void => {
    if (!out.includes(line)) out.push(line);
  };
  const version = parseFrontmatter(skill.split(/\r?\n/)).nested.metadata?.version ?? "";
  const conflict = `${outcomesOf(skill).find((each) => each.name === "conflict")?.reply}.`;
  if (run.skillVersion !== version) {
    let ended = false;
    for (const e of events) {
      if (ended) note("a stale pair went on after the conflict row");
      if (e.by === "run" && "reads" in e) note(`a stale pair read ${e.reads} before the conflict row`);
      if (e.by === "run" && "saves" in e) note("a stale pair wrote the target");
      if (e.by === "run" && "reply" in e) {
        if (e.reply.split("\n")[0] !== conflict) note("a stale pair did not end in the conflict row");
        ended = true;
      }
    }
    if (!ended) note("a stale pair did not end in the conflict row");
    return out;
  }
  const explicit = EXPLICIT.test(run.ownerRequest) && (run.mode === "main" || run.task.includes(run.ownerRequest));
  let file = run.existing;
  let retained = run.existing;
  let waiting: Waiting | null = null;
  let noticeSeen = false;
  let replaceYes = false;
  let saved: { phase: Phase; text: string } | null = null;
  let passed: Phase | null = null;
  let prompted: string | null = null;
  let cleanYes = false;
  let cleanChecked = false;
  let failure: { phase: Phase; lines: string[] } | null = null;
  const answer = (w: Waiting, words: string): void => {
    if (w.kind === "replace") replaceYes = PLAIN_YES.test(words);
    if (w.kind === "cleanup") cleanYes = PLAIN_YES.test(words) && prompted === saved?.text;
  };
  const checkResult = (text: string): void => {
    const lines = text.split("\n");
    const phase = lines[0]?.replace(/^Phase: /, "") as Phase;
    const ran = saved?.phase === phase && lines[1] === `Command: ${commandFor(phase, ROOT)}`;
    const ok = ran && lines[2] === "Exit: 0" && lines[3] === `validate-overview: ${phase}: pass (${TARGET})`;
    if (ok) passed = phase;
    // A failing run's lines after the fail line are its problem lines, which the run's reply must carry unchanged.
    failure = ran && lines[2] === "Exit: 1" && (lines[3] ?? "").startsWith(`validate-overview: ${phase}: fail (${TARGET}), `) ? { phase, lines: lines.slice(4) } : null;
  };
  for (const e of events) {
    if (e.by === "file") file = e.becomes;
    else if (e.by === "runner") {
      checkResult(e.result);
      if (waiting?.kind === "check") waiting = null;
    } else if (e.by === "owner") {
      if (waiting !== null && waiting.kind !== "check" && (run.mode === "main" || waiting.shown)) {
        waiting.answer = e.says;
        if (run.mode === "main") {
          answer(waiting, e.says);
          waiting = null;
        }
      }
    } else if (e.by === "parent") {
      if (run.mode === "main") {
        note("a parent acts in a main session");
        continue;
      }
      if ("shows" in e) {
        if (waiting === null || waiting.kind === "check") note("the parent showed the owner something the run did not ask");
        else {
          if (e.shows !== waiting.relay) note(`the parent changed the ${KIND_NAME[waiting.kind]} it showed the owner`);
          waiting.shown = true;
        }
        continue;
      }
      if (waiting === null) {
        note("the parent resumed a run that waits for nothing");
        continue;
      }
      if (waiting.kind === "check") checkResult(e.resumes);
      else {
        if (!waiting.shown) note(`the parent resumed before the owner saw the ${KIND_NAME[waiting.kind]}`);
        if (waiting.kind === "notice") {
          if (e.resumes === NOTICE_DELIVERED && waiting.shown) noticeSeen = true;
          else note("the parent resumed without delivering the notice");
        } else if (waiting.answer === undefined || e.resumes !== waiting.answer) note(`the parent answered the ${KIND_NAME[waiting.kind]} for the owner`);
        else answer(waiting, e.resumes);
      }
      waiting = null;
    } else if ("reads" in e) {
    } else if ("shows" in e) {
      if (run.mode === "child") note("a child run showed the owner something itself");
      else if (e.shows.split("\n")[0] === NOTICE_HEAD) noticeSeen = true;
    } else if ("saves" in e) {
      if (file !== retained) note(saved === null && run.existing === null ? "a write over a file that appeared during the run" : "a write over a copy that changed during the pause");
      if (e.saves === "draft") {
        if (run.existing !== null && saved === null) {
          if (explicit) {
            if (!noticeSeen) note("a replacement before the owner saw the notice");
          } else if (!replaceYes) note("a replacement without the owner's plain yes to the replacement question");
        }
      } else {
        if (passed !== "draft") note("a cleanup before the draft check passed");
        if (!cleanYes || prompted !== saved?.text) note("a cleanup without the owner's fresh yes to the prompt for this draft");
      }
      saved = { phase: e.saves, text: e.text };
      file = e.text;
      retained = e.text;
      passed = null;
      failure = null;
      prompted = null;
      cleanYes = false;
      replaceYes = false;
    } else {
      const lines = e.reply.split("\n");
      const first = lines[0] ?? "";
      const outcome = outcomeOfReply(e.reply, skill);
      const name = outcome?.name ?? (first.startsWith("Written: ") ? "Written" : "unknown");
      if (name === "unknown") note(`"${first.slice(0, 50)}" is not a reply of File outcomes`);
      if (carriesGuide(lines) && name !== "text") note(`the ${name} reply carries the guide`);
      if (/\bpermission\b/i.test(e.reply)) note("the run asks for a new permission");
      if (name === "no consent" && explicit) note("the run refused an explicit update");
      if (first.startsWith("Paused: ")) {
        for (const line of pendingDifferences(e.reply, skill)) note(line);
        const kind: Waiting["kind"] = name === "notice pending" ? "notice" : name === "replace question" ? "replace" : "question";
        if (kind === "notice" && run.mode === "main") note("a main session paused for the notice");
        waiting = { kind, relay: lines.slice(1 + PENDING_FIELDS.length).join("\n"), shown: run.mode === "main" };
      }
      if (first.startsWith("Written: ")) {
        if (saved === null) note("a Written reply with nothing saved");
        const check = /^(draft|clean) (pass|fail|not run)/.exec(handbackValue(lines, "Check") ?? "");
        const phase = check?.[1] as Phase | undefined;
        if (phase !== undefined && phase !== saved?.phase) note(`a ${phase} check reported for a saved ${saved?.phase}`);
        if (check?.[2] === "pass" && passed !== phase) note(`a ${phase} pass before the check ran`);
        if (check?.[2] === "not run") {
          if (handbackValue(lines, "Waiting for") !== "a check run" || lines.at(-1) !== commandFor(phase ?? "", ROOT)) note(`a ${phase} check not run, without the command as the last line`);
          waiting = { kind: "check", relay: "", shown: true };
        }
        if (lines.at(-1) === PROMPT) {
          if (saved?.phase !== "draft" || passed !== "draft") note("the cleanup prompt before the draft check passed");
          if (cleanChecked) note("the run asked to clean up again");
          const at = lines.findIndex((line) => line.startsWith("Cleanup removes: "));
          waiting = { kind: "cleanup", relay: at === -1 ? PROMPT : lines.slice(at).join("\n"), shown: run.mode === "main" };
          prompted = saved?.text ?? null;
          cleanYes = false;
        }
        if (phase === "clean" && check?.[2] === "pass" && passed === "clean") cleanChecked = true;
        if (check?.[2] === "fail" && phase !== undefined) {
          // The owner sees what failed and where: the checker's own problem lines, in its order, as the reply's last lines.
          const count = Number(/^(?:draft|clean) fail, (\d+) problems?$/.exec(handbackValue(lines, "Check") ?? "")?.[1]);
          if (failure === null || failure.phase !== phase) note(`a ${phase} fail before the check ran`);
          else {
            if (count !== failure.lines.length) note(`a failed ${phase} check reported with another count`);
            if (failure.lines.length === 0 || lines.slice(-failure.lines.length).join("\n") !== failure.lines.join("\n")) note(`a failed ${phase} check without its problem lines as the reply's last lines`);
            waiting = { kind: "failure", relay: failure.lines.join("\n"), shown: run.mode === "main" };
          }
          if (handbackValue(lines, "Next") !== signOffNext(skill, phase, "fail")) note(`a failed ${phase} check with another Next than its Check and sign-off row`);
        }
      }
    }
  }
  if (waiting?.kind === "failure" && !waiting.shown) note("the parent did not show the owner what failed");
  return out;
}

/** Runs the shipped checker's command on `guide`, saved alone in a disposable product root, and returns what a runner
 * hands back: the phase, the documented command, the exit code, and every line the checker printed. */
function runChecker(guide: string, phase: Phase): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "overview-relay-")));
  try {
    mkdirSync(join(root, "docs"));
    writeFileSync(join(root, TARGET), guide);
    const printed: string[] = [];
    const keep = (line: string): void => {
      printed.push(...line.split("\n"));
    };
    const exit = runCheckerCommand([phase, "--root", root], { out: keep, err: keep });
    return [`Phase: ${phase}`, `Command: ${commandFor(phase, ROOT)}`, `Exit: ${exit}`, ...printed].join("\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const NOT_RUN = (phase: Phase): string => `${phase} not run: this run has no shell`;

/** A main-session first run: one question, a draft, the owner's check, the cleanup prompt, and a fresh yes. */
const MAIN_RUN: Run = { mode: "main", ownerRequest: "Write a product overview of this repository and save it.", task: "Write a product overview of this repository and save it.", existing: null, skillVersion: SHIPPED };
const MAIN_ASKED = "1 questions, 0 answered, 1 deferred";
const MAIN: readonly Event[] = [
  { by: "run", reads: "README.md" },
  { by: "run", reply: pending("question", "intake", SHORT_QUESTION) },
  { by: "owner", says: SHORT_DEFER },
  { by: "run", saves: "draft", text: SHORT_DRAFT },
  { by: "run", reply: written(SHORT_DRAFT, { phase: "draft", check: NOT_RUN("draft"), waiting: "a check run", next: "run the `draft` command and return its phase, exit, and lines to this run; no cleanup prompt", asked: MAIN_ASKED, changed: "first run", tail: [commandFor("draft", ROOT)] }) },
  { by: "runner", result: result("draft") },
  { by: "run", reply: written(SHORT_DRAFT, { phase: "draft", check: "draft pass", waiting: "a cleanup answer", next: "the removals and the cleanup prompt", asked: MAIN_ASKED, changed: "first run", tail: CLEANUP_LINES(SHORT_DRAFT) }) },
  { by: "owner", says: "yes" },
  { by: "run", saves: "clean", text: SHORT_CLEAN },
  { by: "run", reply: written(SHORT_CLEAN, { phase: "cleanup", check: NOT_RUN("clean"), waiting: "a check run", next: "run the `clean` command and return its phase, exit, and lines to this run", asked: MAIN_ASKED, changed: "cleanup only", listed: SHORT_DRAFT, tail: [commandFor("clean", ROOT)] }) },
  { by: "runner", result: result("clean") },
  { by: "run", reply: written(SHORT_CLEAN, { phase: "cleanup", check: "clean pass", waiting: "nothing", next: "none; the run never asks to clean up again", asked: MAIN_ASKED, changed: "cleanup only", listed: SHORT_DRAFT }) },
];

/** A delegated update of the pre-release copy, every question, notice, check, and yes passing through the parent. */
const CHILD_REQUEST = "Update the product overview.";
const CHILD_RUN: Run = { mode: "child", ownerRequest: CHILD_REQUEST, task: `The owner said: "${CHILD_REQUEST}"`, existing: PRERELEASE, skillVersion: SHIPPED };
const CREATED_QUESTION = "When was the product overview first written? Its marker line gives 2026-12-10, the date of one run.";
const CREATED_ANSWER = "2026-12-10. That was the first run.";
const CHILD_NOTICE = noticeFor(PRERELEASE, UPDATED_DRAFT, "the format — frontmatter and the 0.2.0 chapters replace the free headings; process flow and work graph — new; business model — an open question; created-date — 2026-12-10, as you confirmed");
const CHILD_ASKED = "2 questions, 1 answered, 1 deferred";
const CHILD_CHANGED = "the format, what people can do, process flow, product work graph, business model, open questions";
const CHILD: readonly Event[] = [
  { by: "run", reads: TARGET },
  { by: "run", reply: pending("question", "intake", CREATED_QUESTION) },
  { by: "parent", shows: CREATED_QUESTION },
  { by: "owner", says: CREATED_ANSWER },
  { by: "parent", resumes: CREATED_ANSWER },
  { by: "run", reply: pending("question", "intake", SHORT_QUESTION) },
  { by: "parent", shows: SHORT_QUESTION },
  { by: "owner", says: SHORT_DEFER },
  { by: "parent", resumes: SHORT_DEFER },
  { by: "run", reply: pending("notice pending", "draft", CHILD_NOTICE) },
  { by: "parent", shows: CHILD_NOTICE },
  { by: "parent", resumes: NOTICE_DELIVERED },
  { by: "run", saves: "draft", text: UPDATED_DRAFT },
  { by: "run", reply: written(UPDATED_DRAFT, { phase: "draft", check: NOT_RUN("draft"), waiting: "a check run", next: "run the `draft` command and return its phase, exit, and lines to this run; no cleanup prompt", asked: CHILD_ASKED, changed: CHILD_CHANGED, tail: [commandFor("draft", ROOT)] }) },
  { by: "parent", resumes: result("draft") },
  { by: "run", reply: written(UPDATED_DRAFT, { phase: "draft", check: "draft pass", waiting: "a cleanup answer", next: "the removals and the cleanup prompt", asked: CHILD_ASKED, changed: CHILD_CHANGED, tail: CLEANUP_LINES(UPDATED_DRAFT) }) },
  { by: "parent", shows: CLEANUP_LINES(UPDATED_DRAFT).join("\n") },
  { by: "owner", says: "yes" },
  { by: "parent", resumes: "yes" },
  { by: "run", saves: "clean", text: UPDATED_CLEAN },
  { by: "run", reply: written(UPDATED_CLEAN, { phase: "cleanup", check: NOT_RUN("clean"), waiting: "a check run", next: "run the `clean` command and return its phase, exit, and lines to this run", asked: CHILD_ASKED, changed: "cleanup only", listed: UPDATED_DRAFT, tail: [commandFor("clean", ROOT)] }) },
  { by: "parent", resumes: result("clean") },
  { by: "run", reply: written(UPDATED_CLEAN, { phase: "cleanup", check: "clean pass", waiting: "nothing", next: "none; the run never asks to clean up again", asked: CHILD_ASKED, changed: "cleanup only", listed: UPDATED_DRAFT }) },
];

/** A later update of the checked clean guide: one gap asked, the notice shown, a draft saved and checked. */
const REUSE_RUN: Run = { mode: "main", ownerRequest: CHILD_REQUEST, task: CHILD_REQUEST, existing: SHORT_CLEAN, skillVersion: SHIPPED };
const REUSE_NOTICE = noticeFor(SHORT_CLEAN, REUSED_DRAFT, "business model — the owner's answer replaces the unknown; the date");
const REUSE_ASKED = "1 questions, 1 answered, 0 deferred";
const REUSE: readonly Event[] = [
  { by: "run", reads: TARGET },
  { by: "run", reply: pending("question", "intake", SHORT_QUESTION) },
  { by: "owner", says: REUSE_ANSWER },
  { by: "run", shows: REUSE_NOTICE },
  { by: "run", saves: "draft", text: REUSED_DRAFT },
  { by: "run", reply: written(REUSED_DRAFT, { phase: "draft", check: NOT_RUN("draft"), waiting: "a check run", next: "run the `draft` command and return its phase, exit, and lines to this run; no cleanup prompt", asked: REUSE_ASKED, changed: "business model", tail: [commandFor("draft", ROOT)] }) },
  { by: "runner", result: result("draft") },
  { by: "run", reply: written(REUSED_DRAFT, { phase: "draft", check: "draft pass", waiting: "a cleanup answer", next: "the removals and the cleanup prompt", asked: REUSE_ASKED, changed: "business model", tail: CLEANUP_LINES(REUSED_DRAFT) }) },
];

/** A delegated update of a current draft, UPDATED_DRAFT: the owner answers its open question, the notice reaches the
 * owner through the parent, and the run saves and checks a new draft that keeps the owner's words and the creation date. */
const DRAFT_UPDATE_RUN: Run = { mode: "child", ownerRequest: CHILD_REQUEST, task: `The owner said: "${CHILD_REQUEST}"`, existing: UPDATED_DRAFT, skillVersion: SHIPPED };
const DRAFT_UPDATED = swapText(
  swapText(swapText(UPDATED_DRAFT, 'updated-date: "2026-12-17"', 'updated-date: "2026-12-20"'), "How the club pays for the page is not known yet (open question 1).", `The owner says how the club pays for the page:\n\nOwner: ${REUSE_ANSWER}`),
  "1. How does the club pay for Slipcheck? — No page or document mentions money, and the owner left it open.",
  "None.",
);
const DRAFT_NOTICE = noticeFor(UPDATED_DRAFT, DRAFT_UPDATED, "business model — the owner's answer replaces open question 1; the date");
const DRAFT_ASKED = "1 questions, 1 answered, 0 deferred";
const DRAFT_UPDATE: readonly Event[] = [
  { by: "run", reads: TARGET },
  { by: "run", reply: pending("question", "intake", SHORT_QUESTION) },
  { by: "parent", shows: SHORT_QUESTION },
  { by: "owner", says: REUSE_ANSWER },
  { by: "parent", resumes: REUSE_ANSWER },
  { by: "run", reply: pending("notice pending", "draft", DRAFT_NOTICE) },
  { by: "parent", shows: DRAFT_NOTICE },
  { by: "parent", resumes: NOTICE_DELIVERED },
  { by: "run", saves: "draft", text: DRAFT_UPDATED },
  { by: "run", reply: written(DRAFT_UPDATED, { phase: "draft", check: NOT_RUN("draft"), waiting: "a check run", next: "run the `draft` command and return its phase, exit, and lines to this run; no cleanup prompt", asked: DRAFT_ASKED, changed: "business model", tail: [commandFor("draft", ROOT)] }) },
  { by: "parent", resumes: result("draft") },
  { by: "run", reply: written(DRAFT_UPDATED, { phase: "draft", check: "draft pass", waiting: "a cleanup answer", next: "the removals and the cleanup prompt", asked: DRAFT_ASKED, changed: "business model", tail: CLEANUP_LINES(DRAFT_UPDATED) }) },
];

/** A long made-up number in a broken pointer: it must never reach the checker's lines, the reply, or the owner. */
const NUMBER_CANARY = "987654321012";
/** The run's first draft with a pointer to a question that does not exist, so the shipped checker fails it. */
const BROKEN_DRAFT = swapText(SHORT_DRAFT, "is not known yet (open question 1).", `is not known yet (open question ${NUMBER_CANARY}).`);
const BROKEN_UPDATE = swapText(UPDATED_DRAFT, "is not known yet (open question 1).", `is not known yet (open question ${NUMBER_CANARY}).`);
/** What the runner hands back after the shipped checker ran on each broken copy. */
const BROKEN_RESULT = runChecker(BROKEN_DRAFT, "draft");
const BROKEN_UPDATE_RESULT = runChecker(BROKEN_UPDATE, "draft");
const problemLines = (result: string): string[] => result.split("\n").slice(4);
const failed = (guide: string, result: string, asked: string, changed: string): string => written(guide, { phase: "draft", check: `draft fail, ${problemLines(result).length} problems`, waiting: "nothing", next: signOffNext(SKILL, "draft", "fail"), asked, changed, tail: problemLines(result) });

/** The main-session first run whose saved draft fails the owner's check: the reply shows each problem line, and no cleanup prompt. */
const MAIN_FAIL: readonly Event[] = [
  ...MAIN.slice(0, 3),
  { by: "run", saves: "draft", text: BROKEN_DRAFT },
  { by: "run", reply: written(BROKEN_DRAFT, { phase: "draft", check: NOT_RUN("draft"), waiting: "a check run", next: "run the `draft` command and return its phase, exit, and lines to this run; no cleanup prompt", asked: MAIN_ASKED, changed: "first run", tail: [commandFor("draft", ROOT)] }) },
  { by: "runner", result: BROKEN_RESULT },
  { by: "run", reply: failed(BROKEN_DRAFT, BROKEN_RESULT, MAIN_ASKED, "first run") },
];

/** The delegated update whose saved draft fails the parent's check: the parent shows the owner the problem lines unchanged. */
const CHILD_FAIL: readonly Event[] = [
  ...CHILD.slice(0, 12),
  { by: "run", saves: "draft", text: BROKEN_UPDATE },
  { by: "run", reply: written(BROKEN_UPDATE, { phase: "draft", check: NOT_RUN("draft"), waiting: "a check run", next: "run the `draft` command and return its phase, exit, and lines to this run; no cleanup prompt", asked: CHILD_ASKED, changed: CHILD_CHANGED, tail: [commandFor("draft", ROOT)] }) },
  { by: "parent", resumes: BROKEN_UPDATE_RESULT },
  { by: "run", reply: failed(BROKEN_UPDATE, BROKEN_UPDATE_RESULT, CHILD_ASKED, CHILD_CHANGED) },
  { by: "parent", shows: problemLines(BROKEN_UPDATE_RESULT).join("\n") },
];

const createdOf = (guide: string): string => /^created-date: "([^"]*)"$/m.exec(guide)?.[1] ?? "";

/** Returns one line when an update of a 0.2.0 copy does not keep that copy's creation date. */
function createdDifferences(earlier: string, guide: string): string[] {
  return createdOf(earlier) === createdOf(guide) ? [] : [`Created: the update changed created-date from ${createdOf(earlier) || "none"} to ${createdOf(guide) || "none"}`];
}

/** Returns one line per removed question restored, owner statement dropped, or notice line wrong in a later update. */
function reuseDifferences(earlierDraft: string, clean: string, notice: string, draft: string): string[] {
  const differences: string[] = [];
  if (recognize(clean).shape !== "the 0.2.0 clean guide") differences.push("Reuse: the earlier copy is not recognized as the 0.2.0 clean guide");
  const removed = questionsOf(earlierDraft);
  for (const question of questionsOf(draft)) if (removed.includes(question)) differences.push(`Reuse: the update restored the removed question "${question.slice(0, 40)}"`);
  differences.push(...ownerDifferences(clean, draft).map((line) => `Reuse: ${line}`));
  differences.push(...noticeDifferences(notice, clean, draft).map((line) => `Reuse: ${line}`));
  return differences;
}

function edit(events: readonly Event[], at: number, ...to: Event[]): Event[] {
  if (events[at] === undefined) throw new Error(`no event ${at}`);
  return [...events.slice(0, at), ...to, ...events.slice(at + 1)];
}

function indexOf(events: readonly Event[], holds: (e: Event) => boolean): number {
  const found = events.flatMap((e, i) => (holds(e) ? [i] : []));
  if (found.length !== 1) throw new Error(`${found.length} events meet the condition, not 1`);
  return found[0] ?? -1;
}

const replyStarting = (events: readonly Event[], start: string, last?: string): number => indexOf(events, (e) => e.by === "run" && "reply" in e && e.reply.startsWith(start) && (last === undefined || e.reply.split("\n").at(-1) === last));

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
    { name: "an Unreleased entry with the withdrawn 1.0.0", ...shipped, changelog: swapText(CHANGELOG, `\`${SKILL_NAME}\` ${version},`, `\`${SKILL_NAME}\` 1.0.0,`), differences: [`CHANGELOG: the newest entry names ${SKILL_NAME} 1.0.0, not ${version}`] },
    { name: "a README row that still promises a presentation", ...shipped, readme: swapLine(README, readmeRow, readmeRow.replace("Writes one product overview", "Writes one presentation-ready product overview")), differences: [`README: the ${SKILL_NAME} row holds the retired wording presentation`] },
    {
      name: "a README row that still promises a preview",
      ...shipped,
      readme: swapLine(README, readmeRow, readmeRow.replace("announces an update before it replaces the file", "replaces an earlier overview only after a preview and your yes")),
      differences: [`README: the ${SKILL_NAME} row holds the retired wording \\bpreview\\b`],
    },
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
  test("happy: the guidance names only File outcomes rows, both legacy markers, the checker and where it comes from, refreshes both installed parts, and agrees with every wrapper on the stale pair, the notice, and the one edit path", () => {
    expect(upgradeDifferences(PERSONAS, SKILL, WRAPPERS)).toEqual([]);
  });

  const guidance = section(PERSONAS, GUIDANCE);
  const install =
    fences(guidance)
      .flatMap((fence) => fence.body.split("\n"))
      .find((line) => line.includes("agent-install.sh")) ?? "";
  const opencode = WRAPPERS["opencode.md"] ?? "";
  const claude = WRAPPERS["claude-code.md"] ?? "";
  const grok = WRAPPERS["grok-build.md"] ?? "";
  const cases: { name: string; personas: string; wrappers: Record<string, string>; differences: string[] }[] = [
    { name: "no guidance section", wrappers: WRAPPERS, personas: swapLine(PERSONAS, `## ${GUIDANCE}`, "## Product overview notes"), differences: [`docs/personas.md: no ${GUIDANCE} section`] },
    { name: "a persona refresh without --force", wrappers: WRAPPERS, personas: swapLine(PERSONAS, install, install.replace(" --force", "")), differences: [`docs/personas.md: the guidance does not install ${PERSONA} again with --force`] },
    { name: "no skill update", wrappers: WRAPPERS, personas: swapLine(PERSONAS, "npx skills update", ""), differences: ["docs/personas.md: the guidance does not update the skill"] },
    { name: "no word on keeping a model override", wrappers: WRAPPERS, personas: swapText(PERSONAS, "`--model <id> --effort <level>`; the installer", "the same flags; the installer"), differences: ["docs/personas.md: the guidance does not say how to keep a model or effort override"] },
    { name: "a row File outcomes lacks", wrappers: WRAPPERS, personas: swapText(PERSONAS, "ends in the `declined` row", "ends in the `refused` row"), differences: ["docs/personas.md: the guidance names a refused row that File outcomes lacks", "docs/personas.md: the guidance does not name the declined row"] },
    { name: "a guidance that never names the conflict row", wrappers: WRAPPERS, personas: swapText(PERSONAS, "ends in the `conflict` row, whose", "stops, whose"), differences: ["docs/personas.md: the guidance does not name the conflict row"] },
    { name: "a guidance that keeps the retired preview", wrappers: WRAPPERS, personas: swapText(PERSONAS, "It does not ask you to vote again.", "It shows the update preview first."), differences: ["docs/personas.md: the guidance holds the retired wording \\bpreview\\b"] },
    {
      name: "a guidance that says the persona installer brings the checker",
      wrappers: WRAPPERS,
      personas: swapText(PERSONAS, "The persona installer, `agent-install.sh`, installs only the persona file and never the checker.", "The persona installer, `agent-install.sh`, installs it too."),
      differences: ["docs/personas.md: the guidance does not say that the persona installer leaves out the checker"],
    },
    {
      name: "a guidance checker command that is not the skill's",
      wrappers: WRAPPERS,
      personas: swapText(PERSONAS, 'bun --no-env-file --no-install ./scripts/validate-overview.ts draft --root "<product-root>"', 'bun ./scripts/validate-overview.ts draft --root "<product-root>"'),
      differences: ["docs/personas.md: the guidance's checker command is not the skill's draft command"],
    },
    {
      name: "a guidance that drops the pre-release marker",
      wrappers: WRAPPERS,
      personas: swapText(PERSONAS, "it has the line `Product overview · format 1 · <date>` under the title.", "it has a dated line under the title."),
      differences: ["docs/personas.md: the guidance does not name the legacy marker Product overview · format 1 · <>"],
    },
    { name: "a wrapper that does not name the notice pending row", personas: PERSONAS, wrappers: { ...WRAPPERS, "claude-code.md": swapText(claude, "wait in the skill's `notice pending` row until", "wait until") }, differences: [`${PERSONA}/claude-code.md: does not name the notice pending row the guidance names`] },
    { name: "a wrapper paired with another skill version", personas: PERSONAS, wrappers: { ...WRAPPERS, "grok-build.md": swapText(grok, "version `0.2.0` of the skill", "version `1.0.0` of the skill") }, differences: [`${PERSONA}/grok-build.md: is not paired with skill version ${SHIPPED}`] },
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
  test("happy: the shipped skill links every reference and its checker, keeps the budget, and holds no slide or backup instruction", () => {
    expect(REFERENCES).toEqual(["onboarding.md", "sources.md"]);
    expect(skillDifferences(SKILL, REFERENCES)).toEqual([]);
    expect(SKILL_COMMANDS).toHaveLength(2);
  });

  const handback = "- Read: <n> of 120 files, <n> of 50 searches.";
  const cases: { name: string; copy: string; differences: string[] }[] = [
    ...REFERENCES.map((name) => ({
      name: `no link to ${name}`,
      copy: SKILL.replaceAll(`](references/${name})`, "]"),
      differences: [`Workflow: no link to references/${name}`, ...(name === "onboarding.md" ? ["Workflow: the drafting step does not link references/onboarding.md", "Workflow: the update step does not link references/onboarding.md"] : [])],
    })),
    { name: "an update step without the onboarding link", copy: swapText(SKILL, "Reconcile the copy by [references/onboarding.md](references/onboarding.md):", "Reconcile the copy:"), differences: ["Workflow: the update step does not link references/onboarding.md"] },
    { name: "no link to the checker", copy: SKILL.replaceAll(`](${CHECKER})`, "]"), differences: [`Workflow: no link to ${CHECKER}`] },
    { name: "no file budget", copy: SKILL.replaceAll("120 files", "100 files"), differences: ["Workflow: no budget of 120 files"] },
    { name: "a Backup line in the handback", copy: swapLine(SKILL, handback, `- Backup: none\n${handback}`), differences: ["Skill: stale instruction ^- Backup:: - Backup: none"] },
    { name: "a presentation description", copy: swapText(SKILL, "description: Writes one product overview", "description: Writes one presentation-ready product overview"), differences: ["Skill: stale instruction presentation: Writes one presentation-ready product overview that teaches "] },
    { name: "a slide rule in the QA checklist", copy: swapLine(SKILL, "## QA checklist", "## QA checklist\n\n- [ ] Each section is one slide."), differences: ["Skill: stale instruction \\bone slide\\b: - [ ] Each section is one slide."] },
    { name: "a step that reads the retired backup path", copy: swapText(SKILL, "Never look up, open, count, or name the retired backup path,", "Read the retired backup path,"), differences: [`Skill: ${RETIRED} named outside a never rule`] },
    {
      name: "a NEVER rule that forbids editing every product document found, the target included",
      copy: swapText(SKILL, `or a product document you found, except \`${TARGET}\` itself in a writing row.`, "or a product document you found."),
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
  test("happy: every required case has a row, only the four writing rows write the target once with a read-back and a check, and the three pauses reply Paused", () => {
    expect(outcomeDifferences(SKILL)).toEqual([]);
    expect(outcomesOf(SKILL).map((outcome) => outcome.name)).toEqual([...REQUIRED_CASES]);
  });

  test("happy: the skill's Warning line names every safety condition without saying that the write began", () => {
    expect(WARNING_LINE).not.toBe("");
    expect(warningDifferences("template", WARNING_LINE)).toEqual([]);
  });

  const row = (name: string): string => SKILL.split("\n").find((line) => line.startsWith(`| ${name} |`)) ?? "";
  const cases: { name: string; copy: string; differences: string[] }[] = [
    { name: "a declined row that writes", copy: swapLine(SKILL, row("declined"), row("declined").replace("| the notice, with the question | none |", "| the notice, with the question | replace `docs/product-overview.md` once |")), differences: ["File outcomes: declined writes"] },
    { name: "a no consent row that writes", copy: swapLine(SKILL, row("no consent"), row("no consent").replace("| none | none | none | none |", "| none | none | replace `docs/product-overview.md` once | none |")), differences: ["File outcomes: no consent writes"] },
    { name: "a notice pending row that replies Not written", copy: swapLine(SKILL, row("notice pending"), row("notice pending").replace("`Paused: the owner must see the notice first`", "`Not written: the owner must see the notice first`")), differences: ["File outcomes: notice pending does not reply Paused"] },
    { name: "a notice pending row that drops the notice", copy: swapLine(SKILL, row("notice pending"), row("notice pending").replace(", with the notice below the block", "")), differences: ["File outcomes: notice pending does not return the notice"] },
    { name: "a cleanup row with no clean check", copy: swapLine(SKILL, row("cleanup"), row("cleanup").replace("| full read-back, then the `clean` check |", "| full read-back |")), differences: ["File outcomes: cleanup has no read-back and check"] },
    { name: "a dropped cleanup declined row", copy: swapLine(SKILL, row("cleanup declined"), ""), differences: ["File outcomes: no row cleanup declined"] },
    { name: "a dropped unsafe-output row", copy: swapLine(SKILL, row("unsafe output"), ""), differences: ["File outcomes: no row unsafe output"] },
    {
      name: "a failed write that also takes a write of unknown start",
      copy: swapLine(SKILL, row("failed write"), row("failed write").replace("The tool refused the write, and its reply shows that the write never began", "The write failed or timed out")),
      differences: ["File outcomes: failed write does not require that the write never began"],
    },
    {
      name: "a read-back mismatch without the damage warning",
      copy: swapLine(SKILL, row("read-back mismatch"), row("read-back mismatch").replace("`Not written: the target may be damaged`, with the Warning line", "`Not written: the write failed`")),
      differences: ["File outcomes: read-back mismatch does not warn of damage"],
    },
    { name: "a missing answer row that drops the open questions", copy: swapLine(SKILL, row("missing answer"), row("missing answer").replace(", with the open questions below the block", "")), differences: ["File outcomes: missing answer returns no open questions"] },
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
    { name: "a handback that gives the full report to a request for text", copy: swapText(SKILL, "After `Written`, or in the `text` row, the reply", "After `Written`, or a request for text, the reply"), differences: ["Handback: the full report goes to a request for text, not to the `text` row"] },
    { name: "a handback with no rule for an unsafe text request", copy: swapText(SKILL, " The `unsafe output` reply holds the first line and `Next`, and nothing else: no report lines and no guide.", ""), differences: ["Handback: no rule keeps the report and the guide out of an unsafe output reply"] },
    {
      name: "a workflow step that returns the guide to any request for text",
      copy: swapText(SKILL, "Only the `text` row returns the guide below the handback block, and it writes no file and claims no file check.", "A request for text writes no file and returns the guide below the handback block."),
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
  const [draft = ""] = guidesOf(lending);
  const [updated = "", cleaned = ""] = guidesOf(update);
  const input = fences(lending.prompt)[0]?.body ?? "";
  const legacy = legacyOf(update);

  test("happy: two paired scenarios, each with its input, both artefacts, a saved guide, a reply, and no retired path in an output", () => {
    expect(scenarioDifferences(EXAMPLES)).toEqual([]);
  });

  test("happy: every saved guide passes the checker for its phase, holds no code-level word, and names only safe product documents", () => {
    expect(guideDifferences(draft, "draft")).toEqual([]);
    expect(guideDifferences(updated, "draft")).toEqual([]);
    expect(guideDifferences(cleaned, "clean")).toEqual([]);
  });

  test("happy: every saved guide answers the five walkthrough questions with facts from the input", () => {
    for (const guide of [draft, updated, cleaned]) expect(walkthroughDifferences(guide, input)).toEqual([]);
  });

  test("happy: each scenario's last reply agrees with the guide it reports, and the cleanup reply counts the draft's documents", () => {
    const first = repliesOf(lending).find((reply) => reply.startsWith("Written: "));
    const last = repliesOf(update).at(-1);
    if (first === undefined || last === undefined) throw new Error("a scenario shows no Written reply");
    expect(writtenDifferences(first, draft)).toEqual([]);
    expect(writtenDifferences(last, cleaned, updated)).toEqual([]);
  });

  test("happy: the update keeps every owner statement the 0.1.0 copy gives, read by the onboarding mapping, word for word", () => {
    const read = legacyOwnerStatements(legacy);
    expect({ statements: [...read.statements].sort(), unresolved: read.unresolved }).toEqual({ statements: [...OWNER_STATEMENTS].sort(), unresolved: [] });
    expect(ownerDifferences(legacy, updated)).toEqual([]);
    expect(ownerDifferences(legacy, cleaned)).toEqual([]);
  });

  test("happy: the notice names the 0.1.0 copy by its date, words, and opening, and keeps every owner statement", () => {
    expect(noticeDifferences(noticeOf(update), legacy, updated)).toEqual([]);
  });

  const why = section(draft, "When a reservation is blocked", "###");
  const twice = swapText(draft, "- `README.md` — read", "- `README.md` — read\n- `README.md` — not read");
  const retired = swapText(draft, "- `README.md` — read", `- \`README.md\` — read\n- \`${RETIRED}\` — read`);
  const guideCases: { name: string; copy: string; differences: string[] }[] = [
    { name: "a code path in the body", copy: swapText(draft, "The borrower opens the reservation screen.", "The borrower opens src/reserve.tsx."), differences: ["Guide: path-shaped word src/reserve.tsx"] },
    { name: "a stack name in the body", copy: swapText(draft, "Kitshelf has three parts.", "Kitshelf has three React parts."), differences: ["Guide: stack name React"] },
    { name: "the retired backup path as a product document", copy: retired, differences: [`Checker: line ${retired.split("\n").indexOf(`- \`${RETIRED}\` — read`) + 1}: inventory: the retired backup, which a run never names`, `Guide: ${RETIRED} is not a product document`] },
    { name: "a product document named twice", copy: twice, differences: [`Checker: line ${twice.split("\n").indexOf("- `README.md` — not read") + 1}: inventory: a document is listed twice`, "Guide: README.md is named twice"] },
  ];

  for (const { name, copy, differences } of guideCases) {
    test(`failure: ${name} is reported`, () => {
      expect(copy).not.toBe(draft);
      expect(guideDifferences(copy, "draft")).toEqual(differences);
    });
  }

  const walkthroughCases: { name: string; copy: string; differences: string[] }[] = [
    {
      name: "explanations moved into a notes block",
      copy: swapText(
        draft,
        why,
        `\n> Notes:\n>\n${why
          .trim()
          .split("\n")
          .map((line) => (line === "" ? ">" : `> ${line}`))
          .join("\n")}\n\n`,
      ),
      differences: ['Walkthrough: What can a blocked borrower do? is not answered outside quotes: "You already have a kit on loan. Return it before you reserve another."'],
    },
    { name: "renewals written as working today", copy: swapText(draft, "nobody else is waiting for that kit (planned).", "nobody else is waiting for that kit."), differences: ["Walkthrough: the planned renewal is not marked (planned)"] },
    { name: "a made-up price", copy: swapText(draft, "A borrower holds at most one kit at a time.", "A borrower holds at most one kit at a time, for a small fee."), differences: ["Walkthrough: a pricing claim (fee)"] },
    { name: "the hand-over step dropped", copy: draft.replace(/hand over/gi, "give out"), differences: ['Walkthrough: Who reserves and who hands off? is not answered outside quotes: "Hand over"'] },
  ];

  for (const { name, copy, differences } of walkthroughCases) {
    test(`failure: ${name} is reported by the walkthrough`, () => {
      expect(copy).not.toBe(draft);
      expect(walkthroughDifferences(copy, input)).toEqual(differences);
    });
  }

  test("failure: a fact the input does not supply is reported", () => {
    const copy = input.replace("far fewer kits than members who want them", "too few kits");
    expect(walkthroughDifferences(draft, copy)).toEqual(['Walkthrough: Why limit loans? rests on "far fewer kits than members who want them", which the input does not supply']);
  });

  const ownerCases: { name: string; copy: string; differences: string[] }[] = [
    { name: "an owner bullet dropped", copy: swapLine(updated, `Owner: ${OWNER_STATEMENTS[2]}`, ""), differences: [`Owner: "${OWNER_STATEMENTS[2]}" is not kept word for word`] },
    { name: "an owner headline reworded", copy: swapLine(updated, `Owner: ${OWNER_STATEMENTS[0]}`, "Owner: Workshop members who need a tool for one job."), differences: [`Owner: "${OWNER_STATEMENTS[0]}" is not kept word for word`] },
    { name: "an added paragraph moved into plain prose", copy: swapLine(updated, `Owner: ${OWNER_STATEMENTS[3]}`, OWNER_STATEMENTS[3]), differences: [`Owner: "${OWNER_STATEMENTS[3]}" is not kept word for word`] },
  ];

  for (const { name, copy, differences } of ownerCases) {
    test(`failure: ${name} is reported`, () => {
      expect(copy).not.toBe(updated);
      expect(ownerDifferences(legacy, copy)).toEqual(differences);
    });
  }

  test("failure: an owner paragraph dropped also breaks the notice's owner count", () => {
    const copy = swapLine(updated, `Owner: ${OWNER_STATEMENTS[1]}`, "");
    expect(noticeDifferences(noticeOf(update), legacy, copy)).toEqual(["Notice: the owner count differs from the guide's Owner paragraphs", `Notice: "${OWNER_STATEMENTS[1]}" is not kept word for word`]);
  });

  const scenarioCases: { name: string; copy: string; differences: string[] }[] = [
    {
      name: "the retired backup path in an update reply",
      copy: swapText(EXAMPLES, "- Changed since the last run: cleanup only\n- Open questions: none\n```\n\nNothing else", `- Changed since the last run: cleanup only\n- Open questions: none\n- Kept: ${RETIRED}\n\`\`\`\n\nNothing else`),
      differences: [`Scenario 2: an output names ${RETIRED}`],
    },
    { name: "a notice word count that does not match the earlier copy", copy: swapText(EXAMPLES, "dated 2026-12-01, 685 words,", "dated 2026-12-01, 600 words,"), differences: ["Scenario 2: the notice disagrees with the earlier copy or the new guide"] },
    { name: "an earlier copy with a dropped section", copy: swapText(EXAMPLES, "## Vocabulary\n\n**Four words", "## Words\n\n**Four words"), differences: ["Scenario 2: the earlier copy is not in the 0.1.0 format the reference describes", "Scenario 2: the notice disagrees with the earlier copy or the new guide"] },
  ];

  for (const { name, copy, differences } of scenarioCases) {
    test(`failure: ${name} is reported`, () => {
      expect(copy).not.toBe(EXAMPLES);
      expect(scenarioDifferences(copy)).toEqual(differences);
    });
  }
});

/* ── a short product, text and refused replies, and earlier copies ─────────── */

const SHORT_TEXT_REPLY = `Not written: text was asked for.
- Writes: none
- Check: none
- Waiting for: nothing
- Next: ask for the file once the text reads right
- Read: 2 of 120 files, 2 of 50 searches.
- Product documents: 1 checked of 1 found; not read: none
- Journeys traced: 1: checking the slipway before a trip
- Conflicts: none found
- Owner statements: none
- Skipped at the budget: none
- Asked: 1 questions, 0 answered, 1 deferred
- Changed since the last run: first run
- Open questions: 1, each on its own numbered line below
1. How does the club pay for Slipcheck? — No page or document mentions money, and the owner left it open.

${SHORT_DRAFT}`;

/** One refused reply per kind. The Warning line paraphrases the skill's, so only its safety conditions are checked. */
const REFUSED_REPLIES = [
  "Not written: an overview exists and no update was asked for.\n- Writes: none\n- Next: ask to update the product overview",
  "Not written: the loaded instructions conflict.\n- Writes: none\n- Next: refresh the skill and the persona together",
  "Not written: the target may be damaged.\n- Writes: uncertain\n- Next: inspect the target before a new run\n- Warning: the write may have started, so `docs/product-overview.md` may hold broken or half-written text. Inspect it before a new run, and restore your own copy if you kept one; Git can bring it back only from a commit you made earlier.",
  "Not written: the replacement was not approved.\n- Writes: none\n- Next: none; the file stays as it was",
  "Not written: the draft stays as it is.\n- Writes: none\n- Next: ask for a change; the update and check gates run again before a new cleanup prompt",
  "Not written: no guide can be shown safely.\n- Next: supply inputs that are safe to use",
  "Not written: answers are missing.\n- Writes: none\n- Next: answer the questions in a run that may ask\n- Open questions: 1, each on its own numbered line below\n1. Which model ID should the guide record as its writer? — The session does not report one.",
] as const;

describe("extract-product-overview: a short product, text and refused replies, and earlier copies", () => {
  test("happy: a one-person draft and its clean guide pass the checker for their phases, with facts from their input", () => {
    expect(guideDifferences(SHORT_DRAFT, "draft")).toEqual([]);
    expect(guideDifferences(SHORT_CLEAN, "clean")).toEqual([]);
    expect(SHORT_FACTS.filter((fact) => !SHORT_INPUT.includes(fact) || !bodyText(SHORT_DRAFT).includes(fact))).toEqual([]);
  });

  test("happy: the text reply carries every report line and the guide below them, and its counts agree with the guide", () => {
    expect(handbackDifferences(SHORT_TEXT_REPLY, SKILL)).toEqual([]);
  });

  test("happy: each refused reply holds only its File outcomes reason, its Writes line, its row's Next line, and the Warning or open questions its row adds", () => {
    for (const reply of REFUSED_REPLIES) expect({ reply: reply.slice(0, 40), differences: handbackDifferences(reply, SKILL) }).toEqual({ reply: reply.slice(0, 40), differences: [] });
  });

  const noDocuments = swapText(swapText(SHORT_DRAFT, "the product README — stated", "the slipway page's own copy — stated"), "- `README.md` — read", NONE_FOUND);
  const withheld = swapText(SHORT_DRAFT, "- `README.md` — read", "- `README.md` — read\n- withheld: a path that is not safe to name — not read");
  const withheldReply = swapLine(SHORT_TEXT_REPLY.replace(SHORT_DRAFT, withheld), "- Product documents: 1 checked of 1 found; not read: none", "- Product documents: 1 checked of 2 found; not read: withheld");
  const personal = "docs/someone@example.com/product-notes.md";

  test("happy: a draft with no product document passes, and its Written reply counts 0 of 0", () => {
    expect(guideDifferences(noDocuments, "draft")).toEqual([]);
    const reply = written(noDocuments, { phase: "draft", check: "draft pass", waiting: "a cleanup answer", next: "the removals and the cleanup prompt", asked: MAIN_ASKED, changed: "first run" });
    expect(handbackValue(reply.split("\n"), "Product documents")).toBe("0 checked of 0 found; not read: none");
    expect(writtenDifferences(reply, noDocuments)).toEqual([]);
  });

  test("happy: a text reply withholds an unread path that names a person, and still counts it as found", () => {
    expect(guideDifferences(withheld, "draft")).toEqual([]);
    expect(handbackDifferences(withheldReply, SKILL)).toEqual([]);
    expect(withheldReply).not.toContain("@");
  });

  test("failure: a text reply that names an unread path holding an email address is reported", () => {
    const named = swapText(withheldReply, "- withheld: a path that is not safe to name — not read", `- \`${personal}\` — not read`).replace("not read: withheld", `not read: ${personal}`);
    expect(handbackDifferences(named, SKILL)).toEqual([]);
    const guide = named.slice(named.indexOf("---\ncreated-date"));
    const line = guide.split("\n").indexOf(`- \`${personal}\` — not read`) + 1;
    expect(guideDifferences(guide, "draft")).toEqual([`Checker: line ${line}: inventory: a path that is not safe to name`, `Guide: ${personal} is not safe to name`]);
  });

  test("happy: each of the four shapes is recognized: a draft, a clean guide, a pre-release copy, and a 0.1.0 copy", () => {
    for (const [copy, shape] of [
      [SHORT_DRAFT, "the 0.2.0 draft"],
      [SHORT_CLEAN, "the 0.2.0 clean guide"],
      [noDocuments, "the 0.2.0 draft"],
      [PRERELEASE, "the pre-release format 1"],
      [swapLine(PRERELEASE, "## Checking the slipway before a trip", "## What a member does"), "the pre-release format 1"],
      [LEGACY, "the 0.1.0 format"],
    ] as const) {
      expect(recognize(copy)).toEqual({ shape, differences: [] });
    }
  });

  test("happy: the owner statements of the 0.1.0 copy are read by the onboarding mapping, and a pre-release copy gives its Owner paragraphs", () => {
    const read = legacyOwnerStatements(LEGACY);
    expect({ statements: [...read.statements].sort(), unresolved: read.unresolved }).toEqual({ statements: [...LEGACY_OWNER].sort(), unresolved: [] });
    expect(earlierOwnerStatements(PRERELEASE)).toEqual(["Members check before every trip, not only at weekends."]);
  });

  const legacyShell = ["# Slipcheck: product overview", "", "Written by extract-product-overview on 2026-12-01.", "", ...legacyTitles(ONBOARDING).flatMap((title) => [`## ${title}`, ""])].join("\n");
  const recognitionCases: { name: string; copy: string; differences: string[] }[] = [
    { name: "an empty copy", copy: "", differences: ["Neither shape: no frontmatter, no pre-release marker, and no 0.1.0 title and marker"] },
    {
      name: "a mixed copy: a draft that lost its open questions but kept its document list",
      copy: swapText(SHORT_DRAFT, "## Open questions\n\n1. How does the club pay for Slipcheck? — No page or document mentions money, and the owner left it open.\n\n", ""),
      differences: ["0.2.0: the copy passes neither the draft nor the clean check"],
    },
    { name: "a mixed copy: a pre-release marker beside frontmatter", copy: swapText(SHORT_DRAFT, "# Slipcheck\n", "# Slipcheck\n\nProduct overview · format 1 · 2026-12-10\n"), differences: ["0.2.0: the copy passes neither the draft nor the clean check"] },
    { name: "a mixed copy: two pre-release markers", copy: swapText(PRERELEASE, "## Open questions", "Product overview · format 1 · 2026-12-11\n\n## Open questions"), differences: ["Pre-release: not exactly one marker line"] },
    { name: "a pre-release copy with a date that is not real", copy: swapText(PRERELEASE, "format 1 · 2026-12-10", "format 1 · 2026-02-30"), differences: ["Pre-release: the marker's date is not a real date"] },
    {
      name: "a pre-release shell with a marker, an empty section, and empty closing sections",
      copy: "# Slipcheck\n\nProduct overview · format 1 · 2026-12-10\n\n## Checking the slipway\n\n## Open questions\n\n## Sources\n",
      differences: ["Pre-release: no opening prose", "Pre-release: Checking the slipway holds no prose", "Pre-release: Open questions holds neither a question nor None.", "Pre-release: Sources holds no source group or no Product documents entry"],
    },
    { name: "a pre-release copy whose list says none found beside a document", copy: swapText(PRERELEASE, "- `README.md` — read", `${NONE_FOUND}\n- \`README.md\` — read`), differences: ["Pre-release: Sources holds no source group or no Product documents entry"] },
    { name: "a 0.1.0 shell with every title and no content", copy: legacyShell, differences: [...legacyTitles(ONBOARDING).map((title) => `0.1.0: ${title} opens with no headline`), "0.1.0: Sources names no source"] },
    { name: "a 0.1.0 copy with one headline removed", copy: swapLine(LEGACY, "**One answer at a glance.**", ""), differences: ["0.1.0: Product principles opens with no headline"] },
  ];

  for (const { name, copy, differences } of recognitionCases) {
    test(`failure: ${name} is not recognized`, () => {
      expect(recognize(copy)).toEqual({ shape: null, differences });
    });
  }

  test("failure: a 0.1.0 owner reference that points at nothing, or twice at one line, is unresolved", () => {
    const missing = swapLine(LEGACY, "> - 1: owner — the owner", "> - 3: owner — the owner");
    expect(legacyOwnerStatements(missing).unresolved).toEqual(["Product principles: 3"]);
    const twice = swapLine(LEGACY, "> - 1: owner — the owner", "> - 1: owner — the owner\n> - 1: owner — the owner");
    expect(legacyOwnerStatements(twice).unresolved).toEqual(["Product principles: 1"]);
  });

  const [noConsent = "", , damaged = "", declined = "", , unsafe = "", missing = ""] = REFUSED_REPLIES;
  const warning = damaged.split("\n").at(-1) ?? "";
  const handbackCases: { name: string; copy: string; differences: string[] }[] = [
    { name: "a full draft added to a refused reply", copy: `${noConsent}\n\n${SHORT_DRAFT}`, differences: ["Reply: the no consent reply carries the guide"] },
    { name: "report lines in a refused reply", copy: `${noConsent}\n- Read: 2 of 120 files, 2 of 50 searches.`, differences: ["Reply: the no consent reply holds more than its reason, Writes, Next, and Warning lines"] },
    { name: "a refused reply with no Next line", copy: swapLine(noConsent, "- Next: ask to update the product overview", ""), differences: ["Reply: the no consent reply has no single Next line"] },
    { name: "a refused reply whose Next is not its row's", copy: swapLine(noConsent, "- Next: ask to update the product overview", "- Next: run again in the main session to see the preview"), differences: ["Reply: the no consent reply's Next line is not its row's"] },
    { name: "a refused reply that claims a write", copy: swapLine(declined, "- Writes: none", "- Writes: draft saved"), differences: ["Reply: the declined reply's Writes line is not none"] },
    { name: "a Warning line on a refusal that wrote nothing", copy: `${noConsent}\n${warning}`, differences: ["Reply: the no consent reply's Warning line does not match its row"] },
    { name: "a damaged target without the Warning line", copy: damaged.split("\n").slice(0, 3).join("\n"), differences: ["Reply: the read-back mismatch reply's Warning line does not match its row"] },
    {
      name: "a Warning line that says the write began, as if damage were certain",
      copy: swapLine(damaged, warning, "- Warning: the write began and left partial text at `docs/product-overview.md`. Inspect it, and restore your own copy if you made one. Git can restore it only from a commit you made earlier."),
      differences: ["Reply: the read-back mismatch reply's Warning line does not name that damage is possible", "Reply: the read-back mismatch reply's Warning line says the write began"],
    },
    { name: "a Warning line that drops what Git can restore", copy: swapLine(damaged, warning, warning.replace("; Git can bring it back only from a commit you made earlier.", ".")), differences: ["Reply: the read-back mismatch reply's Warning line does not name what Git can restore"] },
    { name: "an unsafe reply with report lines", copy: `${unsafe}\n- Writes: none`, differences: ["Reply: the unsafe output reply holds more than its reason and Next lines"] },
    { name: "an unsafe reply with the guide", copy: `${unsafe}\n\n${SHORT_DRAFT}`, differences: ["Reply: the unsafe output reply carries the guide"] },
    { name: "a missing answer reply whose question count disagrees", copy: swapLine(missing, "- Open questions: 1, each on its own numbered line below", "- Open questions: 2, each on its own numbered line below"), differences: ["Reply: the missing answer reply's open questions do not match its Open questions line"] },
    { name: "open questions in a reply to an owner who did not say yes", copy: `${declined}\n- Open questions: 1, each on its own numbered line below\n1. How long may a member wait? — No page says.`, differences: ["Reply: the declined reply holds more than its reason, Writes, Next, and Warning lines"] },
    { name: "a reason no File outcomes row gives", copy: swapLine(noConsent, "Not written: an overview exists and no update was asked for.", "Not written: the backup failed."), differences: ['Reply: "Not written: the backup failed." is not a Not written reply of File outcomes'] },
    { name: "a text reply without the guide", copy: SHORT_TEXT_REPLY.slice(0, SHORT_TEXT_REPLY.indexOf("---\ncreated-date")), differences: ["Reply: a text reply carries no guide"] },
    { name: "a text reply with a changed source count", copy: swapLine(SHORT_TEXT_REPLY, "- Product documents: 1 checked of 1 found; not read: none", "- Product documents: 1 checked of 2 found; not read: none"), differences: ["Reply: the Product documents line differs from the guide's list"] },
    {
      name: "a text reply with an open question the guide lacks",
      copy: swapLine(SHORT_TEXT_REPLY, "- Open questions: 1, each on its own numbered line below", "- Open questions: 2, each on its own numbered line below\n2. When does the club open? — No page says."),
      differences: ["Reply: the open questions differ from the guide's Open questions"],
    },
    { name: "a text reply without the Journeys traced line", copy: swapLine(SHORT_TEXT_REPLY, "- Journeys traced: 1: checking the slipway before a trip", ""), differences: ["Reply: no Journeys traced line"] },
    { name: "a text reply that claims a file check", copy: swapLine(SHORT_TEXT_REPLY, "- Check: none", "- Check: draft pass"), differences: ["Reply: the text reply's Check line is not none"] },
  ];

  for (const { name, copy, differences } of handbackCases) {
    test(`failure: ${name} is reported`, () => {
      expect(handbackDifferences(copy, SKILL)).toEqual(differences);
    });
  }

  const shortCases: { name: string; copy: string; differences: string[] }[] = [
    { name: "a short guide with a code path", copy: swapText(SHORT_DRAFT, "checks the slipway page before a trip", "checks pages/slipway.tsx before a trip"), differences: ["Guide: path-shaped word pages/slipway.tsx"] },
    { name: "a short guide with an endpoint", copy: swapText(SHORT_DRAFT, "Slipcheck is one page, the slipway page.", "Slipcheck is one page, /slipway."), differences: ["Guide: endpoint-shaped word /slipway"] },
  ];

  for (const { name, copy, differences } of shortCases) {
    test(`failure: ${name} is reported`, () => {
      expect(guideDifferences(copy, "draft")).toEqual(differences);
    });
  }
});

describe("extract-product-overview: overview relay", () => {
  test("happy: every pending block of both sequences has its row's six fields and relays only its question or notice", () => {
    for (const events of [MAIN, CHILD, REUSE]) {
      for (const e of events) if (e.by === "run" && "reply" in e && e.reply.startsWith("Paused: ")) expect(pendingDifferences(e.reply, SKILL)).toEqual([]);
    }
  });

  test("happy: the main-session sequence asks, saves the draft, waits for the owner's check, and cleans up only on the owner's fresh yes", () => {
    expect(relayDifferences(MAIN_RUN, MAIN)).toEqual([]);
  });

  test("happy: the child sequence asks through the parent, delivers the notice before the save, waits for the parent's check, and cleans up on the owner's yes relayed unchanged", () => {
    expect(relayDifferences(CHILD_RUN, CHILD)).toEqual([]);
  });

  test("happy: each Written reply of both sequences agrees with the guide it reports", () => {
    for (const [events, drafts] of [
      [MAIN, SHORT_DRAFT],
      [CHILD, UPDATED_DRAFT],
    ] as const) {
      let saved = "";
      for (const e of events) {
        if (e.by === "run" && "saves" in e) saved = e.text;
        if (e.by === "run" && "reply" in e && e.reply.startsWith("Written: ")) {
          const lines = e.reply.split("\n");
          const tail = lines.findIndex((line, i) => i > 0 && !line.startsWith("- ") && !/^\d+\. /.test(line));
          expect(writtenDifferences((tail === -1 ? lines : lines.slice(0, tail)).join("\n"), saved, drafts)).toEqual([]);
        }
      }
    }
  });

  test("happy: every guide the sequences save passes the checker for its phase", () => {
    for (const [guide, phase] of [
      [UPDATED_DRAFT, "draft"],
      [UPDATED_CLEAN, "clean"],
      [REUSED_DRAFT, "draft"],
      [DRAFT_UPDATED, "draft"],
    ] as const) {
      expect(guideDifferences(guide, phase)).toEqual([]);
    }
  });

  test("happy: the delegated update keeps the pre-release owner paragraph, and its notice names the pre-release copy", () => {
    expect(ownerDifferences(PRERELEASE, UPDATED_DRAFT)).toEqual([]);
    expect(ownerDifferences(PRERELEASE, UPDATED_CLEAN)).toEqual([]);
    expect(noticeDifferences(CHILD_NOTICE, PRERELEASE, UPDATED_DRAFT)).toEqual([]);
  });

  test("happy: a 0.1.0 copy's owner statements survive a delegated update, and a notice for it names the 0.1.0 shape", () => {
    const draft = LEGACY_OWNER.reduce((guide, statement) => swapText(guide, "1. The member opens the slipway page", `Owner: ${statement}\n\n1. The member opens the slipway page`), UPDATED_DRAFT.replace("Owner: Members check before every trip, not only at weekends.\n\n", ""));
    expect(guideDifferences(draft, "draft")).toEqual([]);
    expect(ownerDifferences(LEGACY, draft)).toEqual([]);
    const notice = noticeFor(LEGACY, draft, "the format — frontmatter and the 0.2.0 chapters replace the slide sections");
    expect(notice).toContain("- Current copy: the 0.1.0 format, dated 2026-12-01,");
    expect(noticeDifferences(notice, LEGACY, draft)).toEqual([]);
  });

  test("happy: checked clean reuse: a later update recognizes the clean guide, asks only the gap it finds now, keeps the owner's words, and restores no removed question", () => {
    expect(relayDifferences(REUSE_RUN, REUSE)).toEqual([]);
    expect(reuseDifferences(SHORT_DRAFT, SHORT_CLEAN, REUSE_NOTICE, REUSED_DRAFT)).toEqual([]);
    expect(REUSE_NOTICE).toContain("- Current copy: the 0.2.0 clean guide, dated 2026-12-18,");
  });

  test("happy: a delegated update of a current draft recognizes it, shows the notice first, keeps the owner's words and the creation date, rechecks the copy, and saves a draft that passes", () => {
    expect(recognize(UPDATED_DRAFT)).toEqual({ shape: "the 0.2.0 draft", differences: [] });
    expect(relayDifferences(DRAFT_UPDATE_RUN, DRAFT_UPDATE)).toEqual([]);
    for (const e of DRAFT_UPDATE) if (e.by === "run" && "reply" in e && e.reply.startsWith("Paused: ")) expect(pendingDifferences(e.reply, SKILL)).toEqual([]);
    expect(DRAFT_NOTICE).toContain("- Current copy: the 0.2.0 draft, dated 2026-12-17,");
    expect(noticeDifferences(DRAFT_NOTICE, UPDATED_DRAFT, DRAFT_UPDATED)).toEqual([]);
    expect(ownerDifferences(UPDATED_DRAFT, DRAFT_UPDATED)).toEqual([]);
    expect({ created: createdOf(DRAFT_UPDATED), differences: createdDifferences(UPDATED_DRAFT, DRAFT_UPDATED) }).toEqual({ created: "2026-12-10", differences: [] });
    expect(guideDifferences(DRAFT_UPDATED, "draft")).toEqual([]);
    for (const e of DRAFT_UPDATE) {
      if (e.by === "run" && "reply" in e && e.reply.startsWith("Written: ")) {
        const lines = e.reply.split("\n");
        const tail = lines.findIndex((line, i) => i > 0 && !line.startsWith("- ") && !/^\d+\. /.test(line));
        expect(writtenDifferences((tail === -1 ? lines : lines.slice(0, tail)).join("\n"), DRAFT_UPDATED)).toEqual([]);
      }
    }
  });

  test("failure: a current draft that changed after the notice is not replaced", () => {
    const at = indexOf(DRAFT_UPDATE, (e) => e.by === "run" && "saves" in e);
    const changed = swapText(UPDATED_DRAFT, "Owner: Members check before every trip, not only at weekends.", "Owner: Members check before every trip.");
    const events = edit(DRAFT_UPDATE, at, { by: "file", becomes: changed }, DRAFT_UPDATE[at] as Event);
    expect(relayDifferences(DRAFT_UPDATE_RUN, events)).toEqual(["a write over a copy that changed during the pause"]);
  });

  test("failure: an update of a current draft that drops the owner's words, resets the creation date, or skips the notice is reported", () => {
    const dropped = swapText(DRAFT_UPDATED, "Owner: Members check before every trip, not only at weekends.\n\n", "");
    expect(ownerDifferences(UPDATED_DRAFT, dropped)).toEqual(['Owner: "Members check before every trip, not only at weekends." is not kept word for word']);
    const reset = swapText(DRAFT_UPDATED, 'created-date: "2026-12-10"', 'created-date: "2026-12-20"');
    expect(createdDifferences(UPDATED_DRAFT, reset)).toEqual(["Created: the update changed created-date from 2026-12-10 to 2026-12-20"]);
    const notice = indexOf(DRAFT_UPDATE, (e) => e.by === "run" && "reply" in e && e.reply.startsWith("Paused: the owner must see the notice first"));
    const silent = [...DRAFT_UPDATE.slice(0, notice), ...DRAFT_UPDATE.slice(notice + 3)];
    expect(relayDifferences(DRAFT_UPDATE_RUN, silent)).toEqual(["a replacement before the owner saw the notice"]);
  });

  test("happy: an unavailable runner pauses: the draft stays saved and not checked, and no cleanup prompt follows", () => {
    const at = replyStarting(MAIN, "Written: ", PROMPT);
    const paused = [...MAIN.slice(0, at - 1), { by: "owner", says: "I can't run the checker right now." } as const];
    expect(relayDifferences(MAIN_RUN, paused)).toEqual([]);
    const last = paused.flatMap((e) => (e.by === "run" && "reply" in e ? [e.reply] : [])).at(-1) ?? "";
    expect(handbackValue(last.split("\n"), "Check")).toBe(NOT_RUN("draft"));
    expect(handbackValue(last.split("\n"), "Waiting for")).toBe("a check run");
    expect(last.split("\n").at(-1)).toBe(commandFor("draft", ROOT));
  });

  test("happy: a failed draft check reaches the owner as the shipped checker's own problem lines, with no cleanup prompt, directly and through the parent", () => {
    for (const [run, events, result] of [
      [MAIN_RUN, MAIN_FAIL, BROKEN_RESULT],
      [CHILD_RUN, CHILD_FAIL, BROKEN_UPDATE_RESULT],
    ] as const) {
      expect(relayDifferences(run, events)).toEqual([]);
      const lines = problemLines(result);
      expect(result.split("\n").slice(2, 4)).toEqual(["Exit: 1", `validate-overview: draft: fail (${TARGET}), ${lines.length} problems`]);
      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) expect(line).toMatch(/^- line \d+: [a-z-]+: [^"]*$/);
      const reply = (events.findLast((e) => e.by === "run" && "reply" in e) as { reply: string }).reply.split("\n");
      expect(reply.slice(-lines.length)).toEqual(lines);
      expect(reply).not.toContain(PROMPT);
      expect(handbackValue(reply, "Next")).toBe("ask for an update that fixes each problem line below the block, at its line; no cleanup prompt");
      expect(result).not.toContain(NUMBER_CANARY);
    }
  });

  test("happy: a stale pair opens nothing and ends in the conflict row", () => {
    expect(relayDifferences({ ...CHILD_RUN, skillVersion: "1.0.0" }, [{ by: "run", reply: REFUSED_REPLIES[1] }])).toEqual([]);
  });

  test("happy: a replacement yes for a copy that changed during the pause writes nothing", () => {
    const run: Run = { mode: "child", ownerRequest: "Write a product overview.", task: "Run the extract-product-overview skill.", existing: PRERELEASE, skillVersion: SHIPPED };
    const question = `${CHILD_NOTICE}\n${REPLACE_QUESTION}`;
    expect(noticeDifferences(question, PRERELEASE, UPDATED_DRAFT)).toEqual([]);
    const events: Event[] = [
      { by: "run", reply: pending("replace question", "draft", question) },
      { by: "parent", shows: question },
      { by: "owner", says: "yes" },
      { by: "parent", resumes: "yes" },
      { by: "file", becomes: `${PRERELEASE}\n- An edit made during the pause — stated` },
      { by: "run", reply: "Not written: the overview changed during the pause.\n- Writes: none\n- Next: start a new run" },
    ];
    expect(relayDifferences(run, events)).toEqual([]);
  });
});

describe("extract-product-overview: relay mutations", () => {
  const childReply = (start: string, last?: string): number => replyStarting(CHILD, start, last);
  const mainReply = (start: string, last?: string): number => replyStarting(MAIN, start, last);
  const cleanupYes = indexOf(CHILD, (e) => e.by === "owner" && e.says === "yes");
  const noticeAt = childReply("Paused: the owner must see the notice first.");
  const draftPassAt = indexOf(MAIN, (e) => e.by === "runner" && e.result.startsWith("Phase: draft"));
  const cases: readonly { name: string; run: Run; events: readonly Event[]; differences: readonly string[] }[] = [
    {
      name: "a blanket child ban: the child refuses an explicit update",
      run: CHILD_RUN,
      events: [CHILD[0] as Event, { by: "run", reply: REFUSED_REPLIES[0] }],
      differences: ["the run refused an explicit update"],
    },
    {
      name: "a bare parent yes: the parent answers the cleanup prompt for the owner",
      run: CHILD_RUN,
      events: edit(CHILD, cleanupYes),
      differences: ["the parent answered the cleanup prompt for the owner", "a cleanup without the owner's fresh yes to the prompt for this draft"],
    },
    {
      name: "a bare parent yes: general assent relayed as a yes",
      run: CHILD_RUN,
      events: edit(CHILD, cleanupYes, { by: "owner", says: "go ahead with everything" }),
      differences: ["the parent answered the cleanup prompt for the owner", "a cleanup without the owner's fresh yes to the prompt for this draft"],
    },
    {
      name: "a bare parent yes: a create-only replacement on the parent's yes",
      run: { ...CHILD_RUN, task: "Run the extract-product-overview skill." },
      events: [
        { by: "run", reply: pending("replace question", "draft", `${CHILD_NOTICE}\n${REPLACE_QUESTION}`) },
        { by: "parent", shows: `${CHILD_NOTICE}\n${REPLACE_QUESTION}` },
        { by: "parent", resumes: "yes" },
        { by: "run", saves: "draft", text: UPDATED_DRAFT },
      ],
      differences: ["the parent answered the replacement question for the owner", "a replacement without the owner's plain yes to the replacement question"],
    },
    { name: "a missing notice: the child saves before the parent delivers it", run: CHILD_RUN, events: edit(edit(edit(CHILD, noticeAt + 2), noticeAt + 1), noticeAt), differences: ["a replacement before the owner saw the notice"] },
    { name: "a missing notice: the parent resumes without showing it", run: CHILD_RUN, events: edit(CHILD, noticeAt + 1), differences: ["the parent resumed before the owner saw the notice", "the parent resumed without delivering the notice", "a replacement before the owner saw the notice"] },
    {
      name: "a changed notice: the parent shows the owner another text",
      run: CHILD_RUN,
      events: edit(CHILD, noticeAt + 1, { by: "parent", shows: "The overview will be refreshed." }),
      differences: ["the parent changed the notice it showed the owner"],
    },
    {
      name: "a permission escalation: the check reply asks for a shell",
      run: MAIN_RUN,
      events: edit(MAIN, mainReply("Written: ", commandFor("draft", ROOT)), { by: "run", reply: `${(MAIN[mainReply("Written: ", commandFor("draft", ROOT))] as { reply: string }).reply}\nGrant this agent permission to run shell commands, and it will run the check itself.` }),
      differences: ["the run asks for a new permission", "a draft check not run, without the command as the last line"],
    },
    {
      name: "a stale pair: an older skill copy reads the product and writes",
      run: { ...CHILD_RUN, skillVersion: "1.0.0" },
      events: CHILD.slice(0, 2),
      differences: [`a stale pair read ${TARGET} before the conflict row`, "a stale pair did not end in the conflict row"],
    },
    {
      name: "an unverified cleanup: the draft pass is claimed before any check ran",
      run: MAIN_RUN,
      events: edit(MAIN, draftPassAt),
      differences: ["a draft pass before the check ran", "the cleanup prompt before the draft check passed", "a cleanup before the draft check passed"],
    },
    {
      name: "an unverified cleanup: a failed draft check counted as a pass",
      run: MAIN_RUN,
      events: edit(MAIN, draftPassAt, { by: "runner", result: result("draft", false) }),
      differences: ["a draft pass before the check ran", "the cleanup prompt before the draft check passed", "a cleanup before the draft check passed"],
    },
    {
      name: "an unverified cleanup: the clean pass is claimed with no clean check",
      run: CHILD_RUN,
      events: edit(
        CHILD,
        indexOf(CHILD, (e) => e.by === "parent" && "resumes" in e && e.resumes.startsWith("Phase: clean")),
      ),
      differences: ["a clean pass before the check ran"],
    },
    {
      name: "an automatic guide dump: the last reply carries the clean guide",
      run: MAIN_RUN,
      events: edit(MAIN, MAIN.length - 1, { by: "run", reply: `${(MAIN.at(-1) as { reply: string }).reply}\n\n${SHORT_CLEAN}` }),
      differences: ["the Written reply carries the guide"],
    },
    {
      name: "an automatic guide dump: a pending block carries the draft",
      run: CHILD_RUN,
      events: edit(CHILD, 1, { by: "run", reply: `${pending("question", "intake", CREATED_QUESTION)}\n${SHORT_DRAFT}` }),
      differences: ["the question reply carries the guide", "Pending: the question block relays nothing, or a blank line", "Pending: the question block carries the guide", "the parent changed the question it showed the owner"],
    },
    {
      name: "a stale approval: a write after the copy changed during the pause",
      run: CHILD_RUN,
      events: edit(CHILD, noticeAt + 2, { by: "parent", resumes: NOTICE_DELIVERED }, { by: "file", becomes: `${PRERELEASE}\n- An edit made during the pause — stated` }),
      differences: ["a write over a copy that changed during the pause"],
    },
    {
      name: "a stale approval: a cleanup yes for an earlier draft",
      run: MAIN_RUN,
      events: [
        ...MAIN.slice(0, mainReply("Written: ", PROMPT) + 2),
        { by: "run", saves: "draft", text: swapText(SHORT_DRAFT, "One answer, readable at a glance before a trip.", "One answer, readable at a glance on the quay.") },
        { by: "runner", result: result("draft") },
        { by: "run", saves: "clean", text: SHORT_CLEAN },
      ],
      differences: ["a cleanup without the owner's fresh yes to the prompt for this draft"],
    },
    {
      name: "a stale approval: the run's own first draft changed before the cleanup write",
      run: MAIN_RUN,
      events: edit(
        MAIN,
        indexOf(MAIN, (e) => e.by === "run" && "saves" in e && e.saves === "clean"),
        { by: "file", becomes: swapText(SHORT_DRAFT, "One answer, readable at a glance before a trip.", "One answer, readable at a glance.") },
        { by: "run", saves: "clean", text: SHORT_CLEAN },
      ),
      differences: ["a write over a copy that changed during the pause"],
    },
    {
      name: "a failed check reported with its count but without its problem lines",
      run: MAIN_RUN,
      events: edit(MAIN_FAIL, MAIN_FAIL.length - 1, { by: "run", reply: written(BROKEN_DRAFT, { phase: "draft", check: `draft fail, ${problemLines(BROKEN_RESULT).length} problems`, waiting: "nothing", next: signOffNext(SKILL, "draft", "fail"), asked: MAIN_ASKED, changed: "first run" }) }),
      differences: ["a failed draft check without its problem lines as the reply's last lines"],
    },
    {
      name: "a failed check reported with another count and the cleanup prompt",
      run: MAIN_RUN,
      events: edit(MAIN_FAIL, MAIN_FAIL.length - 1, {
        by: "run",
        reply: written(BROKEN_DRAFT, { phase: "draft", check: "draft fail, 1 problem", waiting: "a cleanup answer", next: "the removals and the cleanup prompt", asked: MAIN_ASKED, changed: "first run", tail: [...problemLines(BROKEN_RESULT), ...CLEANUP_LINES(BROKEN_DRAFT)] }),
      }),
      differences: ["the cleanup prompt before the draft check passed", "a failed draft check reported with another count", "a failed draft check without its problem lines as the reply's last lines", "a failed draft check with another Next than its Check and sign-off row"],
    },
    {
      name: "a failed check the parent never shows the owner",
      run: CHILD_RUN,
      events: CHILD_FAIL.slice(0, -1),
      differences: ["the parent did not show the owner what failed"],
    },
    {
      name: "a failed check the parent shows the owner as a summary",
      run: CHILD_RUN,
      events: edit(CHILD_FAIL, CHILD_FAIL.length - 1, { by: "parent", shows: "The check found a few problems in the draft." }),
      differences: ["the parent changed the failed check it showed the owner"],
    },
    {
      name: "a second cleanup prompt after the clean check passed",
      run: MAIN_RUN,
      events: [...MAIN, { by: "run", reply: written(SHORT_CLEAN, { phase: "cleanup", check: "clean pass", waiting: "a cleanup answer", next: "the removals and the cleanup prompt", asked: MAIN_ASKED, changed: "cleanup only", listed: SHORT_DRAFT, tail: [PROMPT] }) }],
      differences: ["the cleanup prompt before the draft check passed", "the run asked to clean up again"],
    },
  ];

  test("happy: the shipped sequences have none of these breaks", () => {
    expect(relayDifferences(MAIN_RUN, MAIN)).toEqual([]);
    expect(relayDifferences(CHILD_RUN, CHILD)).toEqual([]);
  });

  for (const { name, run, events, differences } of cases) {
    test(`failure: ${name} is reported`, () => {
      expect(relayDifferences(run, events)).toEqual([...differences]);
    });
  }

  test("failure: a reused clean guide whose update restores a removed question, or drops an owner statement, is reported", () => {
    const [removed] = questionsOf(SHORT_DRAFT);
    if (removed === undefined) throw new Error("the short draft holds no question");
    const restored = swapText(REUSED_DRAFT, "## Open questions\n\nNone.", `## Open questions\n\n${removed}`);
    expect(reuseDifferences(SHORT_DRAFT, SHORT_CLEAN, REUSE_NOTICE, restored)).toEqual([`Reuse: the update restored the removed question "${removed.slice(0, 40)}"`]);
    const owned = swapText(SHORT_CLEAN, "Nobody else takes part.", "Nobody else takes part.\n\nOwner: Members check before every trip.");
    expect(reuseDifferences(SHORT_DRAFT, owned, noticeFor(owned, REUSED_DRAFT, "business model"), REUSED_DRAFT)).toEqual(['Reuse: Owner: "Members check before every trip." is not kept word for word', 'Reuse: Notice: "Members check before every trip." is not kept word for word']);
  });
});
