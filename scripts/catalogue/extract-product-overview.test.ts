/**
 * Contract test for the extract-product-overview skill. The skill's Output
 * format must hold the eleven section titles, the four labels, the
 * no-evidence headline, and the handback lines; its Workflow must hold the
 * budget, a link to each reference file, and the five fixed update sentences.
 * Each H2 section of the example document is parsed in slide order against
 * every rule of references/slides.md, and the example's handback must agree
 * with the document. The README and docs/personas.md must list the skill.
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
const README = readFileSync(join(repo, "README.md"), "utf8");
const PERSONAS = readFileSync(join(repo, "docs", "personas.md"), "utf8");
const INSTALLER = "scripts/agent-install.sh";
const EXAMPLES = readFileSync(join(SKILL_DIR, "examples.md"), "utf8");
const REFERENCES = readdirSync(join(SKILL_DIR, "references"))
  .filter((name) => name.endsWith(".md"))
  .sort();

const TITLES = ["The product in one sentence", "The problem", "Who it is for", "What people can do", "How the product is organized", "Product principles", "Vocabulary", "Business model", "Where it stands today", "Open questions", "Sources"] as const;
const OPEN_QUESTIONS = "Open questions";
const SOURCES = "Sources";
const REPEATED = "What people can do";
const LABELLED = TITLES.slice(0, TITLES.indexOf(OPEN_QUESTIONS)) as readonly string[];
const MAX_REPEATS = 3;
const MAX_BULLETS = 5;
const MAX_WORDS = 15;
const LABELS = ["stated", "observed", "inferred", "owner"] as const;
const NO_EVIDENCE = "Not found in the repository.";
const HANDBACK_LINES = ["Product documents:", "Backup:", "Open questions:"] as const;
const BUDGET = ["120 files", "50 searches"] as const;
const UPDATE_SENTENCES = [
  "Only a yes given in this run, to the question about the copy now at the target path, is a confirmation.",
  "Write the old text to the backup path and read it back before any write to the target path.",
  "When an update condition fails, write nothing to the target path and reply with the document as text.",
  "When someone else may be writing to the target path or the backup path, write to neither and reply with the document as text.",
  "When the copy at the target path holds anything that looks like a secret or personal data, show no preview, write to neither path, and quote nothing from it.",
] as const;
const MARKER = /^Written by extract-product-overview on \d{4}-\d{2}-\d{2}\.$/;
const FILE_NAME = /^[\w.-]*\w\.(?:md|mdx|txt|ts|tsx|js|jsx|mjs|cjs|json|jsonc|ya?ml|toml|py|rb|go|rs|sh|html|css|sql|lock)$/i;
/** Framework, runtime, language, and data-store names that mark code-level
 * detail. Matched as whole words, case-sensitive, so plain English words stay out. */
const STACK_NAMES = new Set(
  "React Vue Angular Svelte Next.js Nuxt Remix Django Flask FastAPI Rails Laravel Symfony Node.js Deno Bun TypeScript JavaScript Python Ruby PHP Java Kotlin Golang Elixir Phoenix PostgreSQL Postgres MySQL SQLite MongoDB Redis GraphQL Prisma Drizzle Docker Kubernetes Tailwind Vite Webpack Elysia TanStack Expo SwiftUI".split(
    " ",
  ),
);
const NUMBER_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
/** The fixed paths of the discovery list in references/sources.md. */
const PRODUCT_DOCUMENTS = new Set(["docs/product-overview.md", "PRODUCT.md", "VISION.md", "MISSION.md", "ROADMAP.md", "README.md", ".kiro/steering/product.md", ".agents/product-marketing.md", "AGENTS.md", "CLAUDE.md"]);
const DOCS_NAME_WORDS = ["product", "vision", "mission", "pitch", "strategy", "roadmap", "prd", "persona", "positioning", "overview", "brief"];
const EXCLUDED_FOLDERS = new Set(["node_modules", "vendor", "dist", "build", ".git"]);
const BACKUP = "docs/product-overview.previous.md";
const LIST_ITEM = /^(?:- |\d+\. )/;
const LABEL_AT_END = /\[([^\]:]+):([^\]]*)\]$/;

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

/** A copy of `text` with `from` replaced by `to` inside one H2 section only. */
function replaceIn(text: string, heading: string, from: string, to: string): string {
  const part = section(text, heading);
  return text.replace(part, part.replaceAll(from, to));
}

/** Returns one line per missing part of the skill's contract; empty when it holds. */
function skillDifferences(text: string): string[] {
  const differences: string[] = [];
  const output = section(text, "Output format");
  const lines = output.split("\n");
  let at = -1;
  for (const title of TITLES) {
    const found = lines.findIndex((line, i) => i > at && line === `## ${title}`);
    if (found === -1) differences.push(`Output format: no section title ${title} in order`);
    else at = found;
  }
  for (const label of LABELS) {
    if (!output.includes(`\`${label}\``)) differences.push(`Output format: no label ${label}`);
  }
  if (!output.includes(`**${NO_EVIDENCE}**`)) differences.push("Output format: no no-evidence headline");
  for (const start of HANDBACK_LINES) {
    if (!lines.some((line) => line.startsWith(`- ${start}`))) differences.push(`Output format: no handback line ${start}`);
  }
  const workflow = section(text, "Workflow").replace(/\s+/g, " ");
  for (const limit of BUDGET) {
    if (!workflow.includes(limit)) differences.push(`Workflow: no budget of ${limit}`);
  }
  for (const name of REFERENCES) {
    if (!workflow.includes(`](references/${name})`)) differences.push(`Workflow: no link to references/${name}`);
  }
  for (const sentence of UPDATE_SENTENCES) {
    if (!workflow.includes(sentence)) differences.push(`Workflow: no sentence "${sentence}"`);
  }
  return differences;
}

/** The first fenced markdown block in the example's "With skill" branch
 * whose first line passes `first`. */
function exampleBlock(examples: string, first: (line: string) => boolean): string {
  const lines = section(examples, "With skill").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const fence = /^(`{3,})markdown$/.exec(lines[i] ?? "")?.[1];
    if (fence === undefined || !first(lines[i + 1] ?? "")) continue;
    const end = lines.indexOf(fence, i + 1);
    return lines.slice(i + 1, end === -1 ? lines.length : end).join("\n");
  }
  return "";
}

function exampleDocument(examples: string): string {
  return exampleBlock(examples, (line) => line.startsWith("# "));
}

function exampleHandback(examples: string): string {
  return exampleBlock(examples, (line) => /^(?:Not )?[Ww]ritten/.test(line));
}

type Slide = { title: string; lines: string[] };

/** Splits a document into its H2 sections. */
function slides(doc: string): Slide[] {
  const result: Slide[] = [];
  for (const line of doc.split("\n")) {
    if (line.startsWith("## ")) result.push({ title: line.slice(3), lines: [] });
    else result.at(-1)?.lines.push(line);
  }
  return result;
}

/** `claims` are the note items before `Basis:`, `basis` those after it. */
type Parsed = { title: string; headline: string | undefined; bullets: string[]; claims: string[]; basis: string[] | undefined; shape: string[] };

function bare(word: string): string {
  return word.replace(/^[`"'([*_]+/, "").replace(/[`"')\].,;:!?*_]+$/, "");
}

/** True for a word shaped like a file path or a file name. */
function pathShaped(word: string): boolean {
  const text = bare(word);
  return /[\w-]\/[\w.-]/.test(text) || FILE_NAME.test(text);
}

/** One line per path, endpoint, snake_case name, or stack name in `text`. */
function codeDifferences(title: string, text: string): string[] {
  const differences: string[] = [];
  for (const word of text.split(/\s+/)) {
    const text = bare(word);
    if (text === "") continue;
    if (pathShaped(text)) differences.push(`${title}: path-shaped word ${text}`);
    else if (/^\/[\w:{-]/.test(text)) differences.push(`${title}: endpoint-shaped word ${text}`);
    else if (/[a-z\d]_[a-z\d]/i.test(text)) differences.push(`${title}: code-shaped word ${text}`);
    if (STACK_NAMES.has(text)) differences.push(`${title}: stack name ${text}`);
  }
  return differences;
}

/** True for a path the discovery list in references/sources.md finds. */
function isProductDocument(path: string): boolean {
  if (path === BACKUP || path.split("/").some((part) => EXCLUDED_FOLDERS.has(part))) return false;
  if (PRODUCT_DOCUMENTS.has(path) || /^agent-os\/product\/[^/]+\.md$/.test(path)) return true;
  const name = path.split("/").at(-1)?.toLowerCase() ?? "";
  return path.startsWith("docs/") && /\.(?:md|mdx|markdown)$/.test(name) && DOCS_NAME_WORDS.some((word) => name.includes(word));
}

function parseNotes(title: string, quoted: string[]): Pick<Parsed, "claims" | "basis" | "shape"> {
  const shape: string[] = [];
  const claims: string[] = [];
  let basis: string[] | undefined;
  if (quoted.length === 0) return { claims, basis, shape: [`${title}: no notes block`] };
  if (quoted[0] !== "> Notes:") shape.push(`${title}: the notes block does not open with Notes:`);
  for (const line of quoted.slice(quoted[0] === "> Notes:" ? 1 : 0)) {
    if (line === ">") continue;
    const content = line.startsWith("> ") ? line.slice(2) : "";
    if (content === "Notes:") shape.push(`${title}: more than one notes block`);
    else if (content === "Basis:") {
      if (basis === undefined) basis = [];
      else shape.push(`${title}: more than one Basis list`);
    } else if (LIST_ITEM.test(content)) (basis ?? claims).push(content);
    else shape.push(`${title}: note text that is not a list item`);
  }
  return { claims, basis, shape };
}

/** Headline, bullets, one notes block, nothing after; a blank line ends the notes. */
function parseSlide(slide: Slide): Parsed {
  const { title } = slide;
  const shape: string[] = [];
  let headline: string | undefined;
  const bullets: string[] = [];
  const quoted: string[] = [];
  let state: "headline" | "bullets" | "notes" | "after" = "headline";
  for (const line of slide.lines) {
    if (line.trim() === "") {
      if (state === "notes") state = "after";
      continue;
    }
    if (state === "headline") {
      state = "bullets";
      const bold = /^\*\*(.+)\*\*$/.exec(line)?.[1];
      if (bold !== undefined) {
        headline = bold;
        continue;
      }
      shape.push(`${title}: no bold headline`);
      if (!line.startsWith("- ") && !line.startsWith(">")) continue;
    }
    if (state === "notes") {
      if (line.startsWith(">")) {
        quoted.push(line);
        continue;
      }
      state = "after";
    }
    if (state === "bullets") {
      if (line.startsWith("- ")) bullets.push(line.slice(2));
      else if (line.startsWith(">")) {
        state = "notes";
        quoted.push(line);
      } else if (/^\*\*.+\*\*$/.test(line)) shape.push(`${title}: more than one headline`);
      else shape.push(`${title}: text outside the headline, bullets, and notes`);
    } else if (line.startsWith("- ")) shape.push(`${title}: a bullet below the notes`);
    else if (line.startsWith(">")) {
      shape.push(`${title}: more than one notes block`);
      quoted.push(line);
    } else shape.push(`${title}: text outside the headline, bullets, and notes`);
  }
  const notes = parseNotes(title, quoted);
  return { title, headline, bullets, claims: notes.claims, basis: notes.basis, shape: [...shape, ...notes.shape] };
}

/** The section order, with up to three repeats of "What people can do" right after it. */
function orderDifferences(titles: string[]): string[] {
  const differences: string[] = [];
  const isRepeat = (title: string | undefined): boolean => title?.startsWith(`${REPEATED}: `) === true && title.length > REPEATED.length + 2;
  const repeats = titles.filter(isRepeat);
  if (repeats.length > MAX_REPEATS) differences.push(`Document: ${repeats.length} repeats of ${REPEATED}, more than ${MAX_REPEATS}`);
  titles.forEach((title, i) => {
    if (isRepeat(title)) {
      if (titles[i - 1] !== REPEATED && !isRepeat(titles[i - 1])) differences.push(`Document: ${title} does not come right after ${REPEATED}`);
    } else if (!(TITLES as readonly string[]).includes(title)) differences.push(`Document: unknown section ${title}`);
  });
  const core = titles.filter((title) => (TITLES as readonly string[]).includes(title));
  const missing = TITLES.filter((title) => !core.includes(title));
  for (const title of missing) differences.push(`Document: no section ${title}`);
  if (missing.length === 0 && core.join("\n") !== TITLES.join("\n")) differences.push("Document: sections not in the fixed order");
  return differences;
}

function commonDifferences(slide: Parsed): string[] {
  const { title, headline, bullets } = slide;
  const differences: string[] = [];
  if (headline !== undefined && !/^[^.!?]*[^.!?\s][.!?]$/.test(headline)) differences.push(`${title}: the headline is not one sentence`);
  if (bullets.length > MAX_BULLETS) differences.push(`${title}: ${bullets.length} bullets, more than ${MAX_BULLETS}`);
  bullets.forEach((bullet, i) => {
    const words = bullet.split(/\s+/).filter(Boolean);
    if (words.length === 0) differences.push(`${title}: bullet ${i + 1} is empty`);
    if (words.length > MAX_WORDS) differences.push(`${title}: bullet ${i + 1} has more than ${MAX_WORDS} words`);
    if (bullet.replace(/\.$/, "").includes(".")) differences.push(`${title}: bullet ${i + 1} has a period in the middle`);
  });
  const notes = title === SOURCES ? [] : [...slide.claims, ...(slide.basis ?? [])];
  for (const line of [headline ?? "", ...bullets, ...notes]) differences.push(...codeDifferences(title, line));
  return differences;
}

/** A section with evidence; an `inferred` Basis label needs the bullet's `(inferred)` mark. */
function evidenceDifferences(slide: Parsed): string[] {
  const { title, bullets, claims, basis } = slide;
  const differences: string[] = [];
  for (const claim of claims) {
    const label = LABEL_AT_END.exec(claim);
    if (!claim.startsWith("- ")) differences.push(`${title}: a note claim that is not a hyphen list item`);
    else if (label === null) differences.push(`${title}: a note claim with no label`);
    else if (!(LABELS as readonly string[]).includes(label[1] ?? "")) differences.push(`${title}: unknown label ${label[1]}`);
    else if ((label[2] ?? "").trim() === "") differences.push(`${title}: a note claim with an empty source`);
  }
  if (basis === undefined) return [...differences, `${title}: no Basis list`];
  const expected = ["H", ...bullets.map((_, i) => String(i + 1))];
  const ids: string[] = [];
  const labels = new Map<string, string>();
  for (const entry of basis) {
    const match = /^- (\w+): (\S+) —(.*)$/.exec(entry);
    if (match === null) {
      differences.push(`${title}: a line under Basis that is not a Basis entry`);
      continue;
    }
    const [, id = "", label = "", source = ""] = match;
    ids.push(id);
    labels.set(id, label);
    if (!(LABELS as readonly string[]).includes(label)) differences.push(`${title}: unknown label ${label}`);
    else if (source.trim() === "") differences.push(`${title}: Basis entry ${id} has no source`);
  }
  if (ids.join(",") !== expected.join(",")) differences.push(`${title}: Basis entries ${ids.join(", ")}; expected ${expected.join(", ")}`);
  bullets.forEach((bullet, i) => {
    const label = labels.get(String(i + 1));
    const marked = bullet.endsWith(" (inferred)");
    if (label === "inferred" && !marked) differences.push(`${title}: bullet ${i + 1} rests on inference alone but has no (inferred) mark`);
    if (label !== undefined && label !== "inferred" && marked) differences.push(`${title}: bullet ${i + 1} is marked (inferred), but its Basis label is ${label}`);
  });
  return differences;
}

/** A section with no evidence holds only an unlabelled pointer to an open question. */
function noEvidenceDifferences(slide: Parsed, questions: string[]): string[] {
  const { title, bullets, claims, basis } = slide;
  const differences: string[] = [];
  if (bullets.length > 0) differences.push(`${title}: a no-evidence section has bullets`);
  if (basis !== undefined) differences.push(`${title}: a no-evidence section has a Basis list`);
  const pointer = claims[0] ?? "";
  const number = /^- .*\bquestion (\d+) under Open questions\b/.exec(pointer)?.[1];
  if (number === undefined) differences.push(`${title}: the notes do not point to Open questions`);
  else if (LABEL_AT_END.test(pointer)) differences.push(`${title}: a no-evidence section carries a label`);
  else if (!questions.includes(number)) differences.push(`${title}: no matching question under Open questions`);
  if (claims.length > 1) differences.push(`${title}: a no-evidence section has notes beyond the question pointer`);
  return differences;
}

function headlineCount(headline: string | undefined): number | undefined {
  for (const word of (headline ?? "").toLowerCase().split(/\s+/)) {
    const text = bare(word);
    if (/^\d+$/.test(text)) return Number(text);
    const at = NUMBER_WORDS.indexOf(text);
    if (at !== -1) return at;
  }
  return undefined;
}

/** The bullets are the top five questions, so all of them when there are five or fewer. */
function openQuestionsDifferences(slide: Parsed): string[] {
  const { title, headline, bullets, claims, basis } = slide;
  const differences: string[] = [];
  if (basis !== undefined) differences.push(`${title}: a Basis list`);
  const items = claims.map((claim) => /^(\d+)\. (.+)$/.exec(claim));
  if (items.some((item, i) => item?.[1] !== String(i + 1))) differences.push(`${title}: the notes are not one numbered list`);
  const asked: string[] = [];
  items.forEach((item, i) => {
    const text = item?.[2];
    if (text === undefined) return;
    if (LABEL_AT_END.test(text)) differences.push(`${title}: note ${i + 1} carries a label`);
    const question = /^(.+?) — \S/.exec(text)?.[1];
    if (question === undefined) differences.push(`${title}: note ${i + 1} gives no reason after its question`);
    asked.push(question ?? text);
  });
  const count = headlineCount(headline);
  if (count === undefined) differences.push(`${title}: the headline does not say how many questions are open`);
  const inList = new Set(bullets.filter((bullet) => asked.includes(bullet))).size;
  const bulletsMatch = bullets.length === Math.min(claims.length, MAX_BULLETS) && inList === bullets.length;
  if ((count !== undefined && count !== claims.length) || !bulletsMatch) {
    differences.push(`${title}: the headline count, the numbered list, and the bullets do not match (headline ${count ?? "none"}, list ${claims.length}, bullets ${bullets.length}, ${inList} of them in the list)`);
  }
  return differences;
}

/** Each Sources note is a product document's path with a label or `not read`, or a conflict. */
function sourcesDifferences(slide: Parsed): string[] {
  const { title, claims, basis } = slide;
  const differences: string[] = [];
  if (basis !== undefined) differences.push(`${title}: a Basis list`);
  const named = new Set<string>();
  for (const claim of claims) {
    if (claim.startsWith("- Conflict:")) {
      const conflict = /^- Conflict: (.+?) says (.+); the product does (.+)\.$/.exec(claim);
      if (conflict === null) {
        differences.push(`${title}: a conflict note not in the form Conflict: <document> says <X>; the product does <Y>.`);
        continue;
      }
      const [, document = "", said = "", does = ""] = conflict;
      if (/^\S+$/.test(document) && pathShaped(document)) {
        if (!isProductDocument(document)) differences.push(`${title}: ${document} is not a product document`);
      } else differences.push(...codeDifferences(title, document));
      differences.push(...codeDifferences(title, `${said} ${does}`));
      continue;
    }
    const note = /^- (.+?) — (.+)$/.exec(claim);
    if (note === null) {
      differences.push(`${title}: a note with no label or not read`);
      continue;
    }
    const [, path = "", label = ""] = note;
    if (!/^\S+$/.test(path) || !pathShaped(path)) differences.push(`${title}: a note that names no product document by its path`);
    else if (!isProductDocument(path)) differences.push(`${title}: ${path} is not a product document`);
    else if (named.has(path)) differences.push(`${title}: ${path} is named twice`);
    named.add(path);
    if (label !== "not read" && !(LABELS as readonly string[]).includes(label)) differences.push(`${title}: unknown label ${label}`);
  }
  return differences;
}

function slideDifferences(slide: Parsed, questions: string[]): string[] {
  const differences = [...slide.shape, ...commonDifferences(slide)];
  const base = slide.title.startsWith(`${REPEATED}: `) ? REPEATED : slide.title;
  if (LABELLED.includes(base)) {
    if (slide.headline === NO_EVIDENCE) differences.push(...noEvidenceDifferences(slide, questions));
    else differences.push(...evidenceDifferences(slide));
  } else if (slide.title === OPEN_QUESTIONS) differences.push(...openQuestionsDifferences(slide));
  else if (slide.title === SOURCES) differences.push(...sourcesDifferences(slide));
  return [...new Set(differences)];
}

/** Returns one line per broken rule of the document shape; empty when it holds. */
function documentDifferences(doc: string): string[] {
  const differences: string[] = [];
  const lines = doc.split("\n");
  const first = lines.findIndex((line) => line.startsWith("## "));
  const head = lines.slice(0, first === -1 ? lines.length : first).filter((line) => line.trim() !== "");
  if (!/^# .+: product overview$/.test(head[0] ?? "")) differences.push("Document: no title line");
  if (!MARKER.test(head[1] ?? "")) differences.push("Document: no marker line");
  if (head.length > 2) differences.push("Document: text between the marker line and the first section");
  differences.push(...codeDifferences("Document", head[0] ?? ""));
  const parsed = slides(doc).map(parseSlide);
  differences.push(...orderDifferences(parsed.map((slide) => slide.title)));
  const open = parsed.find((slide) => slide.title === OPEN_QUESTIONS);
  const questions = (open?.claims ?? []).flatMap((claim) => /^(\d+)\. /.exec(claim)?.[1] ?? []);
  for (const slide of parsed) differences.push(...slideDifferences(slide, questions));
  return differences;
}

function handbackValue(lines: string[], name: string): string | undefined {
  const line = lines.find((each) => each.startsWith(`- ${name}: `));
  return line?.slice(`- ${name}: `.length).replaceAll("`", "");
}

/** Returns one line per handback line that disagrees with the document. */
function handbackDifferences(reply: string, doc: string): string[] {
  const differences: string[] = [];
  const lines = reply.split("\n");
  const parsed = slides(doc).map(parseSlide);
  const questions = parsed.find((slide) => slide.title === OPEN_QUESTIONS)?.claims ?? [];
  const notes = parsed.find((slide) => slide.title === SOURCES)?.claims ?? [];
  const at = lines.findIndex((line) => line.startsWith("- Open questions: "));
  const listed = at === -1 ? [] : lines.slice(at + 1).filter((line) => /^\d+\. /.test(line));
  const open = questions.length === 0 ? "none" : `${questions.length}, each on its own numbered line below`;
  if (handbackValue(lines, "Open questions") !== open || listed.join("\n") !== questions.join("\n")) differences.push("Reply: the open questions differ from the document's Open questions");
  const notFound = parsed.filter((slide) => slide.headline === NO_EVIDENCE).map((slide) => slide.title);
  if (handbackValue(lines, "Not found") !== (notFound.length === 0 ? "none" : notFound.join(", "))) differences.push("Reply: the Not found line differs from the document's no-evidence sections");
  const conflicts = notes.filter((note) => note.startsWith("- Conflict:")).length;
  if (handbackValue(lines, "Conflicts") !== (conflicts === 0 ? "none found" : `${conflicts}, listed under Sources`)) differences.push("Reply: the Conflicts line differs from the document's Conflict notes");
  const documents = notes.filter((note) => !note.startsWith("- Conflict:")).map((note) => /^- (.+?) — (.+)$/.exec(note));
  const unread = documents.filter((note) => note?.[2] === "not read").map((note) => note?.[1]);
  const expected = `${documents.length - unread.length} checked of ${documents.length} found; not read: ${unread.length === 0 ? "none" : unread.join(", ")}`;
  if (handbackValue(lines, "Product documents") !== expected) differences.push("Reply: the Product documents line differs from the document's Sources notes");
  return differences;
}

/** The lines of one H2 section of a document, from its title up to the next. */
function slideText(doc: string, title: string, next: string): string {
  const start = doc.indexOf(`## ${title}\n`);
  const end = doc.indexOf(`## ${next}\n`, start);
  return doc.slice(start, end);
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

/** Replaces the one line `from`; throws unless it occurs exactly once, so no case edits nothing. */
function swapLine(text: string, from: string, to: string): string {
  const lines = text.split("\n");
  const at = lines.indexOf(from);
  if (at === -1 || lines.lastIndexOf(from) !== at) throw new Error(`not exactly one line: ${from}`);
  return [...lines.slice(0, at), ...(to === "" ? [] : to.split("\n")), ...lines.slice(at + 1)].join("\n");
}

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

describe("extract-product-overview: the skill's Output format and Workflow", () => {
  test("happy: the shipped skill holds the titles, labels, headline, handback lines, budget, links, and update sentences", () => {
    expect(REFERENCES.length).toBeGreaterThan(0);
    expect(skillDifferences(SKILL)).toEqual([]);
  });

  const cases: { name: string; copy: string; difference: string }[] = [
    { name: "a dropped section title", copy: replaceIn(SKILL, "Output format", "## Vocabulary\n", ""), difference: "Output format: no section title Vocabulary in order" },
    { name: "a dropped label", copy: replaceIn(SKILL, "Output format", "`observed`", "`seen`"), difference: "Output format: no label observed" },
    { name: "no no-evidence headline", copy: replaceIn(SKILL, "Output format", `**${NO_EVIDENCE}**`, "**Nothing found.**"), difference: "Output format: no no-evidence headline" },
    { name: "no Backup line", copy: replaceIn(SKILL, "Output format", "- Backup:", "- Copy:"), difference: "Output format: no handback line Backup:" },
    { name: "no Product documents line", copy: replaceIn(SKILL, "Output format", "- Product documents:", "- Documents:"), difference: "Output format: no handback line Product documents:" },
    { name: "no Open questions line", copy: replaceIn(SKILL, "Output format", "- Open questions:", "- Questions:"), difference: "Output format: no handback line Open questions:" },
    { name: "no file budget", copy: replaceIn(SKILL, "Workflow", "120 files", "100 files"), difference: "Workflow: no budget of 120 files" },
    { name: "no search budget", copy: replaceIn(SKILL, "Workflow", "50 searches", "40 searches"), difference: "Workflow: no budget of 50 searches" },
    ...REFERENCES.map((name) => ({ name: `no link to ${name}`, copy: replaceIn(SKILL, "Workflow", `](references/${name})`, "]"), difference: `Workflow: no link to references/${name}` })),
    ...UPDATE_SENTENCES.map((sentence, i) => ({ name: `update sentence ${i + 1} changed`, copy: SKILL.replace(sentence, sentence.replace(/ \S+$/, " later.")), difference: `Workflow: no sentence "${sentence}"` })),
  ];

  for (const { name, copy, difference } of cases) {
    test(`failure: ${name} is reported`, () => {
      expect(copy).not.toBe(SKILL);
      expect(skillDifferences(copy)).toEqual([difference]);
    });
  }
});

describe("extract-product-overview: the example document's shape", () => {
  const doc = exampleDocument(EXAMPLES);
  const whatPeopleCanDo = slideText(doc, REPEATED, "How the product is organized").slice(`## ${REPEATED}\n`.length);
  const principles = slideText(doc, "Product principles", "Vocabulary");
  const problemHeadline = "**AI agent work changes from run to run, and open-ended runs waste effort.**";
  const firstBullet = "- Each skill is one instruction file that an AI agent loads and follows";
  const lastBasis = "> - 4: stated — the personas guide";
  const pointer = "> - See question 1 under Open questions.";
  const questionFour = "> 4. When do the two roadmap skills arrive, and in which order? — The roadmap lists them with no date or order.";
  const readmeNote = "> - README.md — stated";

  test("happy: the document in the With skill branch follows every slide rule", () => {
    expect(doc.split("\n")[0]).toBe("# silly-skills: product overview");
    expect(slides(doc).map((slide) => slide.title)).toEqual([...TITLES]);
    expect(documentDifferences(doc)).toEqual([]);
  });

  const cases: { name: string; copy: string; differences: string[] }[] = [
    {
      name: "a valid no-evidence section",
      copy: doc.replace(principles, `## Product principles\n\n**${NO_EVIDENCE}**\n\n> Notes:\n>\n> - See question 3 under Open questions.\n\n`),
      differences: [],
    },
    { name: "a valid repeated section right after What people can do", copy: doc.replace("## How the product is organized\n", `## ${REPEATED}: planning\n${whatPeopleCanDo}## How the product is organized\n`), differences: [] },
    // The table the plan's T2 names.
    { name: "a dropped section", copy: doc.replace(principles, ""), differences: ["Document: no section Product principles"] },
    {
      name: "a fourth repeated section",
      copy: doc.replace("## How the product is organized\n", `${[1, 2, 3, 4].map((n) => `## ${REPEATED}: area ${n}\n${whatPeopleCanDo}`).join("")}## How the product is organized\n`),
      differences: [`Document: 4 repeats of ${REPEATED}, more than ${MAX_REPEATS}`],
    },
    { name: "a two-sentence headline", copy: swapLine(doc, problemHeadline, "**AI agent work changes from run to run. Open-ended runs waste effort.**"), differences: ["The problem: the headline is not one sentence"] },
    {
      name: "a sixth bullet",
      copy: swapLine(doc, "- No conflict found between the documents and the catalogue", "- No conflict found between the documents and the catalogue\n- The description of each of the twenty-three skills"),
      differences: [`Sources: 6 bullets, more than ${MAX_BULLETS}`],
    },
    { name: "a missing notes block on Sources", copy: `${doc.slice(0, doc.lastIndexOf("> Notes:")).trimEnd()}\n`, differences: ["Sources: no notes block"] },
    {
      name: "a sourced bullet with no Basis entry",
      copy: swapLine(doc, "- A persona runs a skill on the model that skill suggests", "- A persona runs a skill on the model that skill suggests\n- Each skill ships a worked example of its use"),
      differences: ["The product in one sentence: Basis entries H, 1, 2, 3, 4; expected H, 1, 2, 3, 4, 5"],
    },
    { name: "a Basis list in a no-evidence section", copy: swapLine(doc, pointer, `${pointer}\n>\n> Basis:\n>\n> - H: stated — the README`), differences: ["Business model: a no-evidence section has a Basis list"] },
    { name: "an unknown label", copy: doc.replace("[stated: the README]", "[assumed: the README]"), differences: ["The product in one sentence: unknown label assumed"] },
    { name: "a path-shaped word in a bullet", copy: swapLine(doc, firstBullet, "- Each skill is one skills/docs file that an AI agent loads and follows"), differences: ["The product in one sentence: path-shaped word skills/docs"] },
    // Round 1 of the result review.
    { name: "a second bold headline", copy: swapLine(doc, problemHeadline, `**A second headline.**\n\n${problemHeadline}`), differences: ["The problem: more than one headline"] },
    {
      name: "loose text between the bullets and the notes",
      copy: swapLine(doc, "- A persona runs a skill on the model that skill suggests", "- A persona runs a skill on the model that skill suggests\n\nThere are hundreds of skills."),
      differences: ["The product in one sentence: text outside the headline, bullets, and notes"],
    },
    {
      name: "an unlabelled note claim outside a list item",
      copy: doc.replace("> Notes:\n>\n> - Each skill works", "> Notes:\n>\n> There are hundreds of skills.\n> - Each skill works"),
      differences: ["The product in one sentence: note text that is not a list item"],
    },
    { name: "a stack name in a bullet", copy: swapLine(doc, "- Skills cover work quality, review, speed, and standardization", "- The catalogue uses Django"), differences: ["The product in one sentence: stack name Django"] },
    // Round 2 of the result review.
    {
      name: "a stack name in the headline",
      copy: swapLine(doc, "**silly-skills is a catalogue of AI skills that make agent work run the same way in three coding tools.**", "**React powers the catalogue.**"),
      differences: ["The product in one sentence: stack name React"],
    },
    { name: "a numbered note below the Basis list", copy: swapLine(doc, lastBasis, `${lastBasis}\n> 1. There are hundreds of skills.`), differences: ["The product in one sentence: a line under Basis that is not a Basis entry"] },
    {
      name: "a question dropped from the numbered list but kept as a bullet",
      copy: swapLine(doc, questionFour, ""),
      differences: ["Open questions: the headline count, the numbered list, and the bullets do not match (headline 4, list 3, bullets 4, 3 of them in the list)"],
    },
    {
      name: "a bullet moved below the notes",
      copy: swapLine(swapLine(doc, "- The README: what the catalogue is, its skills, and its roadmap", ""), "> - docs/personas.md — stated", "> - docs/personas.md — stated\n- The README: what the catalogue is, its skills, and its roadmap"),
      differences: ["Sources: a bullet below the notes"],
    },
    // Round 3 of the result review.
    {
      name: "an inferred bullet without its (inferred) mark",
      copy: swapLine(doc, "- Without a shared method, each session picks its own approach (inferred)", "- Without a shared method, each session picks its own approach"),
      differences: ["The problem: bullet 1 rests on inference alone but has no (inferred) mark"],
    },
    {
      name: "a second Notes line inside the notes block",
      copy: swapLine(
        doc,
        "> - No secret, personal data, or internal reference goes into the repository, and every pull request is checked for them. [stated: the security policy]",
        "> Notes:\n> - No secret, personal data, or internal reference goes into the repository, and every pull request is checked for them. [stated: the security policy]",
      ),
      differences: ["Product principles: more than one notes block"],
    },
    { name: "a claim beside the pointer in a no-evidence section", copy: swapLine(doc, pointer, `${pointer}\n> - The catalogue charges monthly. [stated: the README]`), differences: ["Business model: a no-evidence section has notes beyond the question pointer"] },
    {
      name: "a note claim with an empty source",
      copy: swapLine(doc, "> - Every pull request runs a scan for committed credentials and the catalogue's own checks. [stated: the security policy]", "> - Every pull request runs a scan for committed credentials and the catalogue's own checks. [stated: ]"),
      differences: ["Where it stands today: a note claim with an empty source"],
    },
    {
      name: "a headline count that does not match the questions",
      copy: swapLine(doc, "**Four questions need an owner answer.**", "**Nine questions need an owner answer.**"),
      differences: ["Open questions: the headline count, the numbered list, and the bullets do not match (headline 9, list 4, bullets 4, 4 of them in the list)"],
    },
    { name: "a Sources note that names a code file", copy: swapLine(doc, readmeNote, "> - src/app.ts — stated"), differences: ["Sources: src/app.ts is not a product document"] },
    { name: "a slide with no bold headline", copy: swapLine(doc, problemHeadline, "AI agent work changes from run to run, and open-ended runs waste effort."), differences: ["The problem: no bold headline"] },
    { name: "a period in the middle of a headline", copy: swapLine(doc, "**The catalogue is in active release, with two more skills on its roadmap.**", "**Release 2.0 is out, with two more skills on its roadmap.**"), differences: ["Where it stands today: the headline is not one sentence"] },
    { name: "a bullet of sixteen words", copy: swapLine(doc, firstBullet, "- Each skill is one instruction file that an AI agent loads and then follows step by step"), differences: ["The product in one sentence: bullet 1 has more than 15 words"] },
    { name: "a period in the middle of a bullet", copy: swapLine(doc, firstBullet, "- Each skill is one instruction file. An AI agent loads and follows it"), differences: ["The product in one sentence: bullet 1 has a period in the middle"] },
    { name: "a bullet marked (inferred) with a stated Basis", copy: swapLine(doc, firstBullet, `${firstBullet} (inferred)`), differences: ["The product in one sentence: bullet 1 is marked (inferred), but its Basis label is stated"] },
    { name: "a file path as a note claim's source", copy: doc.replace("[stated: the README]", "[stated: README.md]"), differences: ["The product in one sentence: path-shaped word README.md"] },
    { name: "an endpoint in a note claim", copy: doc.replace("[stated: the personas guide]", "[stated: the /personas page]"), differences: [`${REPEATED}: endpoint-shaped word /personas`] },
    { name: "a schema name in a bullet", copy: swapLine(doc, "- Receipt: the record of one built todo, with its real checks", "- Receipt: one build_receipts row for each built todo"), differences: ["Vocabulary: code-shaped word build_receipts"] },
    { name: "a Basis entry with no source", copy: swapLine(doc, "> - 2: stated — the changelog", "> - 2: stated — "), differences: ["Where it stands today: Basis entry 2 has no source"] },
    { name: "a Basis entry with an unknown label", copy: swapLine(doc, "> - 2: stated — the changelog", "> - 2: guessed — the changelog"), differences: ["Where it stands today: unknown label guessed"] },
    { name: "a note claim with no label", copy: doc.replace(" [stated: the changelog]", ""), differences: ["Where it stands today: a note claim with no label"] },
    {
      name: "a section with evidence and no Basis list",
      copy: doc.replace(">\n> Basis:\n>\n> - H: stated — the README\n> - 1: stated — the README\n> - 2: stated — the README\n> - 3: stated — the README\n> - 4: stated — the personas guide\n", ""),
      differences: ["The product in one sentence: no Basis list"],
    },
    { name: "a blank line that splits the notes block", copy: doc.replace("> - Grok Build was formerly named Cursor. [stated: the README]\n>\n> Basis:", "> - Grok Build was formerly named Cursor. [stated: the README]\n\n> Basis:"), differences: ["Vocabulary: more than one notes block"] },
    { name: "a no-evidence pointer to a missing question", copy: swapLine(doc, pointer, "> - See question 7 under Open questions."), differences: ["Business model: no matching question under Open questions"] },
    { name: "a no-evidence section with a bullet", copy: swapLine(doc, `**${NO_EVIDENCE}**`, `**${NO_EVIDENCE}**\n\n- The catalogue is free`), differences: ["Business model: a no-evidence section has bullets"] },
    { name: "a no-evidence pointer with a label", copy: swapLine(doc, pointer, "> - See question 1 under Open questions. [inferred: the license]"), differences: ["Business model: a no-evidence section carries a label"] },
    { name: "a no-evidence section with no pointer", copy: swapLine(doc, pointer, "> - Nothing in the repository says how the product earns."), differences: ["Business model: the notes do not point to Open questions"] },
    { name: "a label on an open question", copy: swapLine(doc, questionFour, `${questionFour} [inferred: the README]`), differences: ["Open questions: note 4 carries a label"] },
    { name: "an open question with no reason", copy: swapLine(doc, questionFour, "> 4. When do the two roadmap skills arrive, and in which order?"), differences: ["Open questions: note 4 gives no reason after its question"] },
    { name: "open questions out of number order", copy: swapLine(doc, questionFour, questionFour.replace("> 4.", "> 5.")), differences: ["Open questions: the notes are not one numbered list"] },
    {
      name: "an open-questions bullet that is not in the list",
      copy: swapLine(doc, "- Which result shows that the catalogue works?", "- Who maintains the catalogue?"),
      differences: ["Open questions: the headline count, the numbered list, and the bullets do not match (headline 4, list 4, bullets 4, 3 of them in the list)"],
    },
    { name: "an open-questions headline with no count", copy: swapLine(doc, "**Four questions need an owner answer.**", "**Some questions need an owner answer.**"), differences: ["Open questions: the headline does not say how many questions are open"] },
    { name: "a Sources note that names the backup", copy: swapLine(doc, readmeNote, `> - ${BACKUP} — stated`), differences: [`Sources: ${BACKUP} is not a product document`] },
    { name: "a Sources note in plain words", copy: swapLine(doc, readmeNote, "> - the README — stated"), differences: ["Sources: a note that names no product document by its path"] },
    { name: "a Sources note with an unknown label", copy: swapLine(doc, readmeNote, "> - README.md — skimmed"), differences: ["Sources: unknown label skimmed"] },
    { name: "a Sources note with no label", copy: swapLine(doc, readmeNote, "> - README.md"), differences: ["Sources: a note with no label or not read"] },
    { name: "a Sources note named twice", copy: swapLine(doc, readmeNote, `${readmeNote}\n${readmeNote}`), differences: ["Sources: README.md is named twice"] },
    { name: "a conflict that names a stack", copy: swapLine(doc, readmeNote, `${readmeNote}\n> - Conflict: README.md says three tools; the product does Docker.`), differences: ["Sources: stack name Docker"] },
    { name: "a conflict that names a code file", copy: swapLine(doc, readmeNote, `${readmeNote}\n> - Conflict: src/app.ts says three tools; the product does two.`), differences: ["Sources: src/app.ts is not a product document"] },
    { name: "a path in a Sources bullet", copy: swapLine(doc, "- The personas guide: suggested models and which agent to start", "- The docs/personas guide: suggested models and which agent to start"), differences: ["Sources: path-shaped word docs/personas"] },
    { name: "a repeated section away from What people can do", copy: doc.replace("## Vocabulary\n", `## ${REPEATED}: planning\n${whatPeopleCanDo}## Vocabulary\n`), differences: [`Document: ${REPEATED}: planning does not come right after ${REPEATED}`] },
    { name: "an unknown section", copy: doc.replace("## Vocabulary\n", `## Architecture\n${whatPeopleCanDo}## Vocabulary\n`), differences: ["Document: unknown section Architecture"] },
    { name: "text between the marker and the first section", copy: doc.replace("## The product in one sentence\n", "An overview for new teammates.\n\n## The product in one sentence\n"), differences: ["Document: text between the marker line and the first section"] },
  ];

  for (const { name, copy, differences } of cases) {
    test(`${differences.length === 0 ? "happy" : "failure"}: ${name}`, () => {
      expect(copy).not.toBe(doc);
      expect(documentDifferences(copy)).toEqual(differences);
    });
  }
});

describe("extract-product-overview: the example handback against its document", () => {
  const doc = exampleDocument(EXAMPLES);
  const reply = exampleHandback(EXAMPLES);

  test("happy: the handback lists the document's open questions, missing sections, conflicts, and product documents", () => {
    expect(reply.split("\n")[0]).toStartWith("Not written:");
    expect(handbackDifferences(reply, doc)).toEqual([]);
  });

  const cases: { name: string; copy: string; difference: string }[] = [
    { name: "a question missing from the reply", copy: swapLine(reply, "4. When do the two roadmap skills arrive, and in which order? — The roadmap lists them with no date or order.", ""), difference: "Reply: the open questions differ from the document's Open questions" },
    { name: "a wrong question count in the reply", copy: swapLine(reply, "- Open questions: 4, each on its own numbered line below", "- Open questions: 5, each on its own numbered line below"), difference: "Reply: the open questions differ from the document's Open questions" },
    { name: "a Not found line without the no-evidence section", copy: swapLine(reply, "- Not found: Business model", "- Not found: none"), difference: "Reply: the Not found line differs from the document's no-evidence sections" },
    { name: "a conflict count with no Conflict note", copy: swapLine(reply, "- Conflicts: none found", "- Conflicts: 1, listed under Sources"), difference: "Reply: the Conflicts line differs from the document's Conflict notes" },
    { name: "a product document count that does not match Sources", copy: swapLine(reply, "- Product documents: 2 checked of 2 found; not read: none", "- Product documents: 2 checked of 3 found; not read: none"), difference: "Reply: the Product documents line differs from the document's Sources notes" },
  ];

  for (const { name, copy, difference } of cases) {
    test(`failure: ${name} is reported`, () => {
      expect(copy).not.toBe(reply);
      expect(handbackDifferences(copy, doc)).toEqual([difference]);
    });
  }
});
