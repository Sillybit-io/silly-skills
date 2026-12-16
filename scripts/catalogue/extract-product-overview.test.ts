/**
 * Contract test for the extract-product-overview skill. The skill's Output
 * format must hold the eleven section titles, the four labels, the
 * no-evidence headline, and the handback lines; its Workflow must hold the
 * budget, a link to each reference file, and the five fixed update sentences.
 * The document in the example's "With skill" branch must follow every slide
 * rule of the document shape, on every line of every slide, in slide order:
 * one headline, bullets, list-item notes, and no path-shaped word or stack
 * name outside the Sources notes. The README must link the skill in a `docs` row
 * and name the persona installer, and the suggested-model row in
 * docs/personas.md must equal the skill's frontmatter. Each check returns one
 * line per difference, so
 * a test can run it on a copy with one thing broken.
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
const NOTE_FRAME = new Set(["> Notes:", ">", "> Basis:"]);
const LIST_ITEM = /^> (?:- |\d+\. )/;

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

/** The product document in the example's "With skill" branch: the fenced
 * block whose first line is an H1. */
function exampleDocument(examples: string): string {
  const lines = section(examples, "With skill").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const fence = /^(`{3,})markdown$/.exec(lines[i] ?? "")?.[1];
    if (fence === undefined || !(lines[i + 1] ?? "").startsWith("# ")) continue;
    const end = lines.indexOf(fence, i + 1);
    return lines.slice(i + 1, end === -1 ? lines.length : end).join("\n");
  }
  return "";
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

/** True for a word shaped like a file path or a file name. */
function pathShaped(word: string): boolean {
  const bare = word.replace(/^[`"'([*_]+/, "").replace(/[`"')\].,;:!?*_]+$/, "");
  return /[\w-]\/[\w.-]/.test(bare) || FILE_NAME.test(bare);
}

/** The stack name a word holds, if any. */
function stackName(word: string): string | undefined {
  const bare = word.replace(/^[`"'([*_]+/, "").replace(/[`"')\].,;:!?*_]+$/, "");
  return STACK_NAMES.has(bare) ? bare : undefined;
}

/** The section order, with up to three repeats of "What people can do". */
function orderDifferences(titles: string[]): string[] {
  const differences: string[] = [];
  const repeats = titles.filter((title) => title.startsWith(`${REPEATED}: `));
  if (repeats.length > MAX_REPEATS) differences.push(`Document: ${repeats.length} repeats of ${REPEATED}, more than ${MAX_REPEATS}`);
  const core = titles.filter((title) => !title.startsWith(`${REPEATED}: `));
  const missing = TITLES.filter((title) => !core.includes(title));
  for (const title of missing) differences.push(`Document: no section ${title}`);
  if (missing.length === 0 && core.join("\n") !== TITLES.join("\n")) differences.push("Document: sections not in the fixed order");
  return differences;
}

/** The numbers of the Open questions notes. */
function questionNumbers(all: Slide[]): string[] {
  const open = all.find((slide) => slide.title === OPEN_QUESTIONS);
  return (open?.lines ?? []).flatMap((line) => /^> (\d+)\. /.exec(line)?.[1] ?? []);
}

/** The label rules of the notes and the `Basis:` list in a section with evidence. */
function evidenceDifferences(title: string, bullets: string[], claims: string[], basis: string[] | undefined): string[] {
  const differences: string[] = [];
  for (const claim of claims) {
    const label = /\[([^\]:]+):[^\]]*\]$/.exec(claim)?.[1];
    if (label === undefined) differences.push(`${title}: a note claim with no label`);
    else if (!(LABELS as readonly string[]).includes(label)) differences.push(`${title}: unknown label ${label}`);
  }
  if (basis === undefined) return [...differences, `${title}: no Basis list`];
  const expected = ["H", ...bullets.map((_, i) => String(i + 1))];
  const ids: string[] = [];
  for (const entry of basis) {
    const match = /^> - (\w+): (\S+) — /.exec(entry);
    if (match === null) {
      differences.push(`${title}: a line under Basis that is not a Basis entry`);
      continue;
    }
    ids.push(match[1] ?? "");
    const label = match[2] ?? "";
    if (!(LABELS as readonly string[]).includes(label)) differences.push(`${title}: unknown label ${label}`);
  }
  if (ids.join(",") !== expected.join(",")) differences.push(`${title}: Basis entries ${ids.join(", ")}; expected ${expected.join(", ")}`);
  return differences;
}

/** The rules of a section with no evidence. */
function noEvidenceDifferences(title: string, bullets: string[], notes: string[], basis: string[] | undefined, questions: string[]): string[] {
  const differences: string[] = [];
  if (bullets.length > 0) differences.push(`${title}: a no-evidence section has bullets`);
  if (basis !== undefined) differences.push(`${title}: a no-evidence section has a Basis list`);
  const pointer = notes.join(" ");
  if (!pointer.includes(OPEN_QUESTIONS)) differences.push(`${title}: the notes do not point to Open questions`);
  else {
    const number = /question (\d+)/.exec(pointer)?.[1];
    if (number === undefined || !questions.includes(number)) differences.push(`${title}: no matching question under Open questions`);
  }
  return differences;
}

/** The notes rules of Open questions and Sources. */
function closingDifferences(title: string, bullets: string[], claims: string[], basis: string[] | undefined): string[] {
  const differences: string[] = [];
  if (basis !== undefined) differences.push(`${title}: a Basis list`);
  if (title === OPEN_QUESTIONS) {
    const numbered = claims.every((claim, i) => claim.startsWith(`> ${i + 1}. `));
    if (!numbered) differences.push(`${title}: the notes are not one numbered list`);
    const asked = claims.map((claim) => /^> \d+\. (.+?) — \S/.exec(claim)?.[1]);
    asked.forEach((question, i) => {
      if (question === undefined) differences.push(`${title}: note ${i + 1} gives no reason after its question`);
    });
    bullets.forEach((bullet, i) => {
      if (!asked.includes(bullet.slice(2))) differences.push(`${title}: bullet ${i + 1} is not a question in the numbered list`);
    });
  } else {
    for (const claim of claims) {
      if (claim.startsWith("> - Conflict: ")) continue;
      const label = / — (not read|[a-z]+)$/.exec(claim)?.[1];
      if (label === undefined) differences.push(`${title}: a note with no label or not read`);
      else if (label !== "not read" && !(LABELS as readonly string[]).includes(label)) differences.push(`${title}: unknown label ${label}`);
    }
  }
  return differences;
}

/** The slide rules of one H2 section. */
function slideDifferences(slide: Slide, questions: string[]): string[] {
  const { title, lines } = slide;
  const differences: string[] = [];
  const filled = lines.filter((line) => line.trim() !== "");
  const headline = /^\*\*(.+)\*\*$/.exec(filled[0] ?? "")?.[1];
  if (headline === undefined) differences.push(`${title}: no bold headline`);
  else if ((headline.match(/[.!?](?=\s|$)/g) ?? []).length !== 1) differences.push(`${title}: the headline is not one sentence`);
  const body = filled.slice(headline === undefined ? 0 : 1);
  const bullets: string[] = [];
  const notes: string[] = [];
  for (const line of body) {
    if (line.startsWith(">")) notes.push(line);
    else if (line.startsWith("- ")) {
      if (notes.length > 0) differences.push(`${title}: a bullet below the notes`);
      bullets.push(line);
    } else if (/^\*\*.+\*\*$/.test(line)) differences.push(`${title}: more than one headline`);
    else differences.push(`${title}: text outside the headline, bullets, and notes`);
  }
  if (bullets.length > MAX_BULLETS) differences.push(`${title}: ${bullets.length} bullets, more than ${MAX_BULLETS}`);
  bullets.forEach((bullet, i) => {
    if (bullet.slice(2).split(/\s+/).filter(Boolean).length > MAX_WORDS) differences.push(`${title}: bullet ${i + 1} has more than ${MAX_WORDS} words`);
  });
  if (notes[0] !== "> Notes:") differences.push(`${title}: no notes block`);
  for (const line of notes) {
    if (!NOTE_FRAME.has(line) && !LIST_ITEM.test(line)) differences.push(`${title}: note text that is not a list item`);
  }
  const basisAt = notes.indexOf("> Basis:");
  const claims = (basisAt === -1 ? notes : notes.slice(0, basisAt)).filter((line) => LIST_ITEM.test(line));
  const basis = basisAt === -1 ? undefined : notes.slice(basisAt + 1).filter((line) => LIST_ITEM.test(line));
  const scanned = [...(headline === undefined ? [] : [headline]), ...body];
  for (const line of title === SOURCES ? scanned.filter((line) => !line.startsWith(">")) : scanned) {
    for (const word of line.split(/\s+/)) {
      if (pathShaped(word)) differences.push(`${title}: path-shaped word ${word}`);
      const name = stackName(word);
      if (name !== undefined) differences.push(`${title}: stack name ${name}`);
    }
  }
  const base = title.startsWith(`${REPEATED}: `) ? REPEATED : title;
  const position = (TITLES as readonly string[]).indexOf(base);
  const beforeOpen = position !== -1 && position < TITLES.indexOf(OPEN_QUESTIONS);
  if (headline === NO_EVIDENCE) differences.push(...noEvidenceDifferences(title, bullets, notes, basis, questions));
  else if (beforeOpen) differences.push(...evidenceDifferences(title, bullets, claims, basis));
  else if (title === OPEN_QUESTIONS || title === SOURCES) differences.push(...closingDifferences(title, bullets, claims, basis));
  return differences;
}

/** Returns one line per broken rule of the document shape; empty when it holds. */
function documentDifferences(doc: string): string[] {
  const differences: string[] = [];
  const lines = doc.split("\n").filter((line) => line.trim() !== "");
  if (!/^# .+: product overview$/.test(lines[0] ?? "")) differences.push("Document: no title line");
  if (!MARKER.test(lines[1] ?? "")) differences.push("Document: no marker line");
  const all = slides(doc);
  differences.push(...orderDifferences(all.map((slide) => slide.title)));
  const questions = questionNumbers(all);
  for (const slide of all) differences.push(...slideDifferences(slide, questions));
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
    { name: "a dropped section", copy: doc.replace(principles, ""), differences: ["Document: no section Product principles"] },
    {
      name: "a fourth repeated section",
      copy: doc.replace("## How the product is organized\n", `${[1, 2, 3, 4].map((n) => `## ${REPEATED}: area ${n}\n${whatPeopleCanDo}`).join("")}## How the product is organized\n`),
      differences: [`Document: 4 repeats of ${REPEATED}, more than ${MAX_REPEATS}`],
    },
    {
      name: "a two-sentence headline",
      copy: doc.replace("**AI agent work changes from run to run, and open-ended runs waste effort.**", "**AI agent work changes from run to run. Open-ended runs waste effort.**"),
      differences: ["The problem: the headline is not one sentence"],
    },
    {
      name: "a sixth bullet",
      copy: doc.replace("- No conflict found between the documents and the catalogue\n", "- No conflict found between the documents and the catalogue\n- The description of each of the twenty-three skills\n"),
      differences: [`Sources: 6 bullets, more than ${MAX_BULLETS}`],
    },
    { name: "a missing notes block on Sources", copy: `${doc.slice(0, doc.lastIndexOf("> Notes:")).trimEnd()}\n`, differences: ["Sources: no notes block"] },
    {
      name: "a sourced bullet with no Basis entry",
      copy: doc.replace("- A persona runs a skill on the model that skill suggests\n", "- A persona runs a skill on the model that skill suggests\n- Each skill ships a worked example of its use\n"),
      differences: ["The product in one sentence: Basis entries H, 1, 2, 3, 4; expected H, 1, 2, 3, 4, 5"],
    },
    {
      name: "a Basis list in a no-evidence section",
      copy: doc.replace("> - See question 1 under Open questions.\n", "> - See question 1 under Open questions.\n>\n> Basis:\n>\n> - H: stated — the README\n"),
      differences: ["Business model: a no-evidence section has a Basis list"],
    },
    { name: "an unknown label", copy: doc.replace("[stated: the README]", "[assumed: the README]"), differences: ["The product in one sentence: unknown label assumed"] },
    {
      name: "a path-shaped word",
      copy: doc.replace("Each skill is one instruction file that an AI agent loads and follows", "Each skill is one SKILL.md file that an AI agent loads and follows"),
      differences: ["The product in one sentence: path-shaped word SKILL.md"],
    },
    {
      name: "a second bold headline",
      copy: doc.replace("**AI agent work changes from run to run, and open-ended runs waste effort.**", "**A second headline.**\n\n**AI agent work changes from run to run, and open-ended runs waste effort.**"),
      differences: ["The problem: more than one headline"],
    },
    {
      name: "loose text between the bullets and the notes",
      copy: doc.replace("- A persona runs a skill on the model that skill suggests\n", "- A persona runs a skill on the model that skill suggests\n\nThere are hundreds of skills.\n"),
      differences: ["The product in one sentence: text outside the headline, bullets, and notes"],
    },
    {
      name: "an unlabelled note claim outside a list item",
      copy: doc.replace("> Notes:\n>\n> - Each skill works", "> Notes:\n>\n> There are hundreds of skills.\n> - Each skill works"),
      differences: ["The product in one sentence: note text that is not a list item"],
    },
    {
      name: "a stack name",
      copy: doc.replace("- Skills cover work quality, review, speed, and standardization\n", "- The catalogue uses Django\n"),
      differences: ["The product in one sentence: stack name Django"],
    },
    {
      name: "a stack name in the headline",
      copy: doc.replace("**silly-skills is a catalogue of AI skills that make agent work run the same way in three coding tools.**", "**React powers the catalogue.**"),
      differences: ["The product in one sentence: stack name React"],
    },
    {
      name: "a numbered note below the Basis list",
      copy: doc.replace("> - 4: stated — the personas guide\n", "> - 4: stated — the personas guide\n> 1. There are hundreds of skills.\n"),
      differences: ["The product in one sentence: a line under Basis that is not a Basis entry"],
    },
    {
      name: "a question bullet missing from the numbered list",
      copy: doc.replace("> 4. When do the two roadmap skills arrive, and in which order? — The roadmap lists them with no date or order.\n", ""),
      differences: ["Open questions: bullet 4 is not a question in the numbered list"],
    },
    {
      name: "a bullet below the notes",
      copy: doc.replace("- The README: what the catalogue is, its skills, and its roadmap\n", "").replace("> - docs/personas.md — stated", "> - docs/personas.md — stated\n- The README: what the catalogue is, its skills, and its roadmap"),
      differences: ["Sources: a bullet below the notes"],
    },
  ];

  for (const { name, copy, differences } of cases) {
    test(`${differences.length === 0 ? "happy" : "failure"}: ${name}`, () => {
      expect(copy).not.toBe(doc);
      expect(documentDifferences(copy)).toEqual(differences);
    });
  }
});
