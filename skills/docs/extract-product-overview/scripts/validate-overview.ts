#!/usr/bin/env bun
/**
 * validate-overview — checks the structure of one saved product overview, the
 * {@link TARGET} below a product root, against the 0.2.0 guide contract of
 * extract-product-overview, in its draft or its clean phase.
 *
 * Run it from the skill directory, outside the product checkout, with the
 * command {@link USAGE} gives.
 *
 * It reads that one file and nothing else, writes nothing, runs no product
 * code, and never prints the file's text: each problem is a rule name and a
 * line number. It checks the narrow authored template, not Markdown in
 * general. It proves neither who wrote the guide, nor that a diagram renders,
 * nor that a claim is true; those stay the writer's duties. It assumes a
 * single writer while it reads; it is not proof against a race.
 *
 * Exit codes: 0 — the guide passes for the phase; 1 — the guide breaks the
 * contract, one line per problem; 2 — bad arguments, or a target that is
 * missing, a link, behind a link, hard-linked, not a regular file, or not
 * valid UTF-8.
 */

import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, type Stats } from "node:fs";
import { join, resolve } from "node:path";

export const TARGET = "docs/product-overview.md";
export const VERSION = "0.2.0";
export const USAGE = "Usage: bun --no-env-file --no-install ./scripts/validate-overview.ts <draft|clean> --root <product-root>";

export type Phase = "draft" | "clean";

const KEYS = ["created-date", "updated-date", "updated-by-model", "version"] as const;
const OPEN_QUESTIONS = "Open questions";
const SOURCES = "Sources";
const ACTIONS = "What people can do";
const PROCESS = "Process flow";
const WORK = "Product work graph";
const CHAPTERS = ["The product in one sentence", "The problem", "Who it is for", ACTIONS, "How the product is organized", PROCESS, WORK, "Product principles", "Vocabulary", "Business model", "Where it stands today", OPEN_QUESTIONS, SOURCES] as const;

/** Words that mark a model ID as a stand-in rather than the writer's own ID. */
const PLACEHOLDER = /^(?:unknown|placeholder|example|sample|todo|tbd|tba|xxx+|latest|default|auto|none|null|undefined|your)$/i;
/** Lines left by an earlier guide format: the PR marker, the 0.1.0 marker, and the 0.1.0 notes block. */
const STALE = [/^Product overview · format \d/, /^Written by extract-product-overview on /, /^> ?(?:Notes|Basis):/];
const INFERENCE = /\(inferred\)|— inferred\s*$/i;
const POINTER = /\(open questions? [^)]*\)/gi;
const EXACT_POINTER = /^\(open question ([1-9]\d*)\)$/;
const KIND = "(?:stated|observed|owner)";
const SOURCE_GROUP = new RegExp(`^- [^:\\s][^:]*: \\S.* — ${KIND}(?:, ${KIND})*$`);
const INVENTORY = "Product documents:";
const NONE_FOUND = "- none found";
const DOCUMENT = /^- (?:`([^`]+)`|withheld: a path that is not safe to name) — (?:read|not read)$/;
const QUESTION = /^(\d+)\. \S.*\? — \S/;
/** A diagram line that holds a link, an interaction command, an init directive, or markup. */
const UNSAFE_LABEL = /:\/\/|javascript:|^\s*(?:click|href|call)\b|%%\{|<[A-Za-z/!]|`|\]\(/i;
const DIRECTED = /-->|-\.->|==>/g;
const UNDIRECTED = /(?<![-<])---(?![->])|(?<![-<])-\.-(?![->])|(?<![=<])===(?![=>])/;
const PIPE_LABEL = /(?:-->|-\.->|==>)\s*\|[^|]*\S[^|]*\|/g;
const TEXT_LABEL = /(?:^|\s)(?:--\s+[^\s>|-][^>|]*?\s+-->|-\.\s+[^\s>|.][^>|]*?\s+\.->|==\s+[^\s>|=][^>|]*?\s+==>)/g;

type Kind = "blank" | "heading" | "prose" | "list" | "quote" | "table" | "indented" | "break" | "fence" | "code" | "comment";
type Line = { n: number; text: string; kind: Kind; level?: number; title?: string; fence?: Fence };
type Fence = { n: number; info: string; body: { n: number; text: string }[]; closed: boolean; close: number };
type Problem = { line?: number; rule: string; message: string };

/** Returns one line per way `text` breaks the guide contract for `phase`, ordered by line; an empty list is a pass. */
export function checkOverview(text: string, phase: Phase): string[] {
  const problems: Problem[] = [];
  const raw = text.split(/\r?\n/);
  const start = frontmatter(raw, problems);
  if (start !== -1) {
    const lines = scan(raw, start, problems);
    global(lines, problems);
    const sections = structure(lines, phase, problems);
    if (sections !== null) content(sections, phase, problems);
  }
  return problems
    .map((problem, order) => ({ problem, order }))
    .sort((a, b) => (a.problem.line ?? Number.POSITIVE_INFINITY) - (b.problem.line ?? Number.POSITIVE_INFINITY) || a.order - b.order)
    .map(({ problem }) => (problem.line === undefined ? `${problem.rule}: ${problem.message}` : `line ${problem.line}: ${problem.rule}: ${problem.message}`));
}

/* ── metadata ──────────────────────────────────────────────────────────────── */

/** Checks the frontmatter and returns the index of the first line after it, or -1 when the guide cannot be read past it. */
function frontmatter(lines: string[], problems: Problem[]): number {
  if (lines[0] !== "---") {
    problems.push({ line: 1, rule: "metadata", message: "the guide does not open with --- frontmatter" });
    return 0;
  }
  const end = lines.indexOf("---", 1);
  if (end === -1) {
    problems.push({ line: 1, rule: "metadata", message: "the frontmatter is never closed" });
    return -1;
  }
  const values = new Map<string, { n: number; value: string | null }>();
  const keys: string[] = [];
  for (let i = 1; i < end; i++) {
    const line = lines[i] ?? "";
    const key = /^([^:\s]+):/.exec(line)?.[1] ?? "";
    keys.push(key);
    const quoted = /^[^:\s]+: "([^"\\]*)"$/.exec(line);
    if (quoted === null) problems.push({ line: i + 1, rule: "metadata", message: "not a key with one quoted value" });
    if (!values.has(key)) values.set(key, { n: i + 1, value: quoted?.[1] ?? null });
  }
  if (keys.join(",") !== KEYS.join(",")) problems.push({ line: 1, rule: "metadata", message: `the keys are not ${KEYS.join(", ")}, in that order, once each` });
  const created = values.get("created-date");
  const updated = values.get("updated-date");
  for (const [name, entry] of [
    ["created-date", created],
    ["updated-date", updated],
  ] as const) {
    if (entry?.value != null && !realDate(entry.value)) problems.push({ line: entry.n, rule: "metadata", message: `${name} is not a real calendar date` });
  }
  if (created?.value != null && updated?.value != null && realDate(created.value) && realDate(updated.value) && updated.value < created.value) problems.push({ line: updated.n, rule: "metadata", message: "updated-date is before created-date" });
  const model = values.get("updated-by-model");
  if (model?.value != null && !plausibleModel(model.value)) problems.push({ line: model.n, rule: "metadata", message: "updated-by-model is not a plausible model ID" });
  const version = values.get("version");
  if (version?.value != null && version.value !== VERSION) problems.push({ line: version.n, rule: "metadata", message: `version is not "${VERSION}"` });
  return end + 1;
}

function realDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year < 1970) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** A model ID looks real: no spaces, brackets, or effort suffix, at least one letter and digit, and no stand-in word. */
function plausibleModel(value: string): boolean {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{1,99}$/.test(value)) return false;
  if (!/\d/.test(value) || !/[A-Za-z]/.test(value)) return false;
  return !value.split(/[._:/-]/).some((part) => PLACEHOLDER.test(part));
}

/* ── lines ─────────────────────────────────────────────────────────────────── */

/** Classifies each line after the frontmatter. Code, comment, quote, and indented lines never count as headings. */
function scan(raw: string[], start: number, problems: Problem[]): Line[] {
  const lines: Line[] = [];
  let fence: { fence: Fence; char: string; length: number } | null = null;
  let comment = 0;
  for (let i = start; i < raw.length; i++) {
    const text = raw[i] ?? "";
    const n = i + 1;
    if (fence !== null) {
      const close = /^(`{3,}|~{3,})\s*$/.exec(text)?.[1];
      if (close !== undefined && close[0] === fence.char && close.length >= fence.length) {
        fence.fence.closed = true;
        fence.fence.close = n;
        lines.push({ n, text, kind: "fence", fence: fence.fence });
        fence = null;
      } else {
        fence.fence.body.push({ n, text });
        lines.push({ n, text, kind: "code" });
      }
      continue;
    }
    if (comment !== 0) {
      lines.push({ n, text, kind: "comment" });
      if (text.includes("-->")) comment = 0;
      continue;
    }
    if (text.trim() === "") {
      lines.push({ n, text, kind: "blank" });
      continue;
    }
    if (/^(?:\t| {4})/.test(text) || /^ {0,3}\t/.test(text)) {
      lines.push({ n, text, kind: "indented" });
      continue;
    }
    const indent = /^ */.exec(text)?.[0].length ?? 0;
    const body = text.slice(indent);
    const opener = /^(`{3,}|~{3,})(.*)$/.exec(body);
    if (opener !== null || /^#{1,6}(?:\s|$)/.test(body)) {
      if (indent > 0 || (opener !== null && opener[1]?.[0] === "`" && (opener[2] ?? "").includes("`"))) {
        problems.push({ line: n, rule: "ambiguous", message: "an indented heading or code fence" });
        lines.push({ n, text, kind: "prose" });
        continue;
      }
    }
    if (opener !== null) {
      const marker = opener[1] ?? "```";
      const block: Fence = { n, info: (opener[2] ?? "").trim(), body: [], closed: false, close: 0 };
      fence = { fence: block, char: marker[0] ?? "`", length: marker.length };
      lines.push({ n, text, kind: "fence", fence: block });
      continue;
    }
    if (body.startsWith("<!--")) {
      lines.push({ n, text, kind: "comment" });
      if (!body.includes("-->", 4)) comment = n;
      continue;
    }
    const heading = /^(#{1,6})(?:\s+(.*?))?(?:\s+#+)?\s*$/.exec(body);
    if (heading !== null) {
      lines.push({ n, text, kind: "heading", level: heading[1]?.length ?? 0, title: (heading[2] ?? "").trim() });
      continue;
    }
    if (/^#{1,6}[^#\s]/.test(body)) {
      problems.push({ line: n, rule: "ambiguous", message: "a line that starts with # but is not a heading" });
      lines.push({ n, text, kind: "prose" });
      continue;
    }
    if (/^(?:=+|-+)\s*$/.test(body) && lines.at(-1)?.kind === "prose") {
      problems.push({ line: n, rule: "ambiguous", message: "a setext underline that turns the line above into a heading" });
      lines.push({ n, text, kind: "break" });
      continue;
    }
    if (/^(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(body)) lines.push({ n, text, kind: "break" });
    else if (body.startsWith(">")) lines.push({ n, text, kind: "quote" });
    else if (/^(?:[-*+]|\d{1,9}[.)])(?:\s|$)/.test(body)) lines.push({ n, text, kind: "list" });
    else if (body.startsWith("|")) lines.push({ n, text, kind: "table" });
    else lines.push({ n, text, kind: "prose" });
    const open = body.lastIndexOf("<!--");
    if (open !== -1 && !body.includes("-->", open + 4)) comment = n;
  }
  if (fence !== null) problems.push({ line: fence.fence.n, rule: "fence", message: "a code block is never closed" });
  if (comment !== 0) problems.push({ line: comment, rule: "comment", message: "an HTML comment is never closed" });
  return lines;
}

/** Lines whose text a reader sees as text: everything outside code, comments, and indented blocks. */
const visible = (line: Line): boolean => line.kind !== "code" && line.kind !== "comment" && line.kind !== "fence" && line.kind !== "indented" && line.kind !== "blank";

/** Stale format markers and inference labels, wherever a reader sees them. */
function global(lines: Line[], problems: Problem[]): void {
  for (const line of lines) {
    if (!visible(line)) continue;
    if (STALE.some((pattern) => pattern.test(line.text))) problems.push({ line: line.n, rule: "stale-marker", message: "a marker of an earlier guide format" });
    if (INFERENCE.test(line.text)) problems.push({ line: line.n, rule: "inference", message: "an inference label; ask the owner instead" });
  }
}

/* ── chapters ──────────────────────────────────────────────────────────────── */

type Section = { title: string; n: number; lines: Line[] };

/** Checks the title and the chapter headings, and returns the chapters, or null when their order cannot be trusted. */
function structure(lines: Line[], phase: Phase, problems: Problem[]): Map<string, Section> | null {
  const first = lines.find((line) => line.kind !== "blank" && line.kind !== "comment");
  const titles = lines.filter((line) => line.kind === "heading" && line.level === 1);
  if (first === undefined) problems.push({ rule: "title", message: "the guide has no product-name title" });
  else if (first.kind !== "heading" || first.level !== 1 || first.title === "") problems.push({ line: first.n, rule: "title", message: "the first line after the frontmatter is not the product-name title" });
  for (const extra of titles.filter((line) => line !== first)) problems.push({ line: extra.n, rule: "title", message: "a second H1 title" });
  if (first?.kind === "heading" && first.level === 1) {
    const at = lines.indexOf(first);
    const stray = lines.slice(at + 1).find((line) => !(line.kind === "heading" && line.level === 2) && line.kind !== "blank" && line.kind !== "comment");
    const chapter = lines.findIndex((line, i) => i > at && line.kind === "heading" && line.level === 2);
    if (stray !== undefined && (chapter === -1 || lines.indexOf(stray) < chapter)) problems.push({ line: stray.n, rule: "title", message: "text between the title and the first chapter" });
  }

  const expected: readonly string[] = phase === "draft" ? CHAPTERS : CHAPTERS.filter((title) => title !== OPEN_QUESTIONS);
  const headings = lines.filter((line) => line.kind === "heading" && line.level === 2);
  const seen = new Set<string>();
  let broken = false;
  let last = -1;
  for (const heading of headings) {
    const title = heading.title ?? "";
    if (!(CHAPTERS as readonly string[]).includes(title)) {
      problems.push({ line: heading.n, rule: "chapters", message: "an H2 heading that is not a chapter of the guide" });
      broken = true;
    } else if (!expected.includes(title)) {
      problems.push({ line: heading.n, rule: "phase", message: `"${title}" belongs to a draft; a clean guide omits it` });
      broken = true;
    } else if (seen.has(title)) {
      problems.push({ line: heading.n, rule: "chapters", message: `"${title}" appears more than once` });
      broken = true;
    } else {
      seen.add(title);
      const position = expected.indexOf(title);
      if (position < last) {
        problems.push({ line: heading.n, rule: "chapters", message: `"${title}" is out of order` });
        broken = true;
      } else last = position;
    }
  }
  for (const title of expected) {
    if (!seen.has(title)) {
      problems.push({ rule: "chapters", message: `missing chapter "${title}"` });
      broken = true;
    }
  }
  if (broken) return null;

  const sections = new Map<string, Section>();
  let current: Section | null = null;
  for (const line of lines) {
    if (line.kind === "heading" && line.level === 2) {
      current = { title: line.title ?? "", n: line.n, lines: [] };
      sections.set(current.title, current);
    } else current?.lines.push(line);
  }
  return sections;
}

/* ── chapter content ───────────────────────────────────────────────────────── */

function content(sections: Map<string, Section>, phase: Phase, problems: Problem[]): void {
  const at = (title: string): Section => sections.get(title) ?? { title, n: 0, lines: [] };
  for (const title of CHAPTERS) {
    if (title === OPEN_QUESTIONS || title === SOURCES || !sections.has(title)) continue;
    const section = at(title);
    if (!section.lines.some((line) => line.kind === "prose")) problems.push({ line: section.n, rule: "prose", message: `"${title}" holds no prose` });
  }
  const actions = at(ACTIONS);
  if (!actions.lines.some((line) => line.kind === "list" && /^1[.)]\s+\S/.test(line.text))) problems.push({ line: actions.n, rule: "steps", message: `"${ACTIONS}" has no numbered steps` });

  const process = diagrams(at(PROCESS), problems);
  const work = diagrams(at(WORK), problems);
  const normal = (fence: Fence): string =>
    fence.body
      .map((line) => line.text.trim().replace(/\s+/g, " "))
      .filter((line) => line !== "" && !line.startsWith("%%"))
      .join("\n");
  const processBodies = new Set(process.map(normal));
  for (const fence of work) {
    if (processBodies.has(normal(fence))) problems.push({ line: fence.n, rule: "copied-graph", message: `the work graph repeats a ${PROCESS} diagram` });
    for (const line of fence.body) {
      if (line.text.trim() === "" || line.text.trim().startsWith("%%")) continue;
      if (UNDIRECTED.test(line.text)) problems.push({ line: line.n, rule: "exchange", message: "an undirected link in the work graph" });
      const arrows = line.text.match(DIRECTED)?.length ?? 0;
      const labels = (line.text.match(PIPE_LABEL)?.length ?? 0) + (line.text.match(TEXT_LABEL)?.length ?? 0);
      if (labels < arrows) problems.push({ line: line.n, rule: "exchange", message: "an exchange in the work graph has no label" });
    }
  }
  for (const section of sections.values()) {
    for (const line of section.lines) {
      if (line.kind !== "fence" || line.fence === undefined || line.fence.n !== line.n || line.fence.info !== "mermaid") continue;
      for (const each of line.fence.body) {
        if (UNSAFE_LABEL.test(each.text)) problems.push({ line: each.n, rule: "diagram-label", message: "a diagram line holds a link, a command, or markup" });
      }
    }
  }

  const count = phase === "draft" ? questions(at(OPEN_QUESTIONS), problems) : 0;
  for (const section of sections.values()) {
    if (section.title === OPEN_QUESTIONS) continue;
    for (const line of section.lines) {
      if (!visible(line)) continue;
      for (const match of line.text.matchAll(POINTER)) {
        const exact = EXACT_POINTER.exec(match[0]);
        if (exact === null) problems.push({ line: line.n, rule: "pointer", message: "a malformed pointer to an open question" });
        else if (phase === "clean") problems.push({ line: line.n, rule: "pointer", message: "a pointer to an open question in a clean guide" });
        else if (Number(exact[1]) > count) problems.push({ line: line.n, rule: "pointer", message: `a pointer to open question ${Number(exact[1])}, which does not exist` });
      }
    }
  }
  sources(at(SOURCES), phase, problems);
}

/** Checks each Mermaid flowchart of a graph chapter and returns the chapter's Mermaid blocks. */
function diagrams(section: Section, problems: Problem[]): Fence[] {
  const fences: Fence[] = [];
  for (const line of section.lines) {
    if (line.kind !== "fence" || line.fence === undefined || line.fence.n !== line.n || line.fence.info !== "mermaid") continue;
    const fence = line.fence;
    fences.push(fence);
    const header = fence.body.find((each) => each.text.trim() !== "" && !each.text.trim().startsWith("%%"));
    if (header === undefined || !/^flowchart\s+(?:TD|TB|BT|LR|RL)\s*$/.test(header.text.trim())) {
      problems.push({ line: fence.n, rule: "diagram", message: `a Mermaid block in "${section.title}" is not a flowchart` });
    } else if (!fence.body.some((each) => /-->|-\.->|==>/.test(each.text))) {
      problems.push({ line: fence.n, rule: "diagram", message: `a flowchart in "${section.title}" has no directed edge` });
    }
    const rest = fence.closed ? section.lines.filter((each) => each.n > fence.close) : [];
    const stop = rest.findIndex((each) => each.kind === "heading" || each.kind === "fence");
    if (!(stop === -1 ? rest : rest.slice(0, stop)).some((each) => each.kind === "prose")) problems.push({ line: fence.n, rule: "explanation", message: `no prose follows the diagram in "${section.title}"` });
  }
  if (fences.length === 0) problems.push({ line: section.n, rule: "diagram", message: `"${section.title}" has no Mermaid flowchart` });
  return fences;
}

/** Checks the draft's Open questions and returns how many questions it holds. */
function questions(section: Section, problems: Problem[]): number {
  const lines = section.lines.filter((line) => line.kind !== "blank" && line.kind !== "comment" && line.kind !== "code");
  if (lines.length === 0) {
    problems.push({ line: section.n, rule: "questions", message: `${OPEN_QUESTIONS} holds neither None. nor a numbered question` });
    return 0;
  }
  if (lines.length === 1 && lines[0]?.text === "None.") return 0;
  let count = 0;
  for (const line of lines) {
    const match = line.kind === "list" ? QUESTION.exec(line.text) : null;
    if (match === null) problems.push({ line: line.n, rule: "questions", message: "not a numbered question with a reason" });
    else if (Number(match[1]) !== count + 1) problems.push({ line: line.n, rule: "questions", message: "the questions are not numbered 1, 2, 3 in order" });
    else count++;
  }
  return count;
}

/** True for a path that names a person, a personal folder, or a place outside the product. */
function unsafePath(path: string): boolean {
  return path.includes("@") || path.startsWith("~") || path.startsWith("/") || path.split("/").includes("..") || /^(?:home|Users)\//.test(path);
}

/** Checks the source groups, and the Product documents list a draft needs and a clean guide omits. */
function sources(section: Section, phase: Phase, problems: Problem[]): void {
  let inventory: Line | null = null;
  let groups = 0;
  const documents: string[] = [];
  let none: Line | null = null;
  for (const line of section.lines) {
    if (line.kind === "blank" || line.kind === "comment" || line.kind === "code") continue;
    if (line.kind === "prose" && line.text === INVENTORY) {
      if (inventory !== null) problems.push({ line: line.n, rule: "sources", message: "a second Product documents list" });
      else inventory = line;
      continue;
    }
    if (inventory === null) {
      if (line.kind === "list" && SOURCE_GROUP.test(line.text)) groups++;
      else if (!(line.kind === "list" && INFERENCE.test(line.text))) problems.push({ line: line.n, rule: "sources", message: "a line that is not a source group tagged stated, observed, or owner" });
      continue;
    }
    if (line.text === NONE_FOUND) {
      none = line;
      continue;
    }
    const entry = line.kind === "list" ? DOCUMENT.exec(line.text) : null;
    if (entry === null) {
      problems.push({ line: line.n, rule: "sources", message: "a line in the Product documents list that is not an entry" });
      continue;
    }
    const path = entry[1];
    if (path !== undefined && unsafePath(path)) problems.push({ line: line.n, rule: "inventory", message: "a path that is not safe to name" });
    if (path !== undefined && documents.includes(path)) problems.push({ line: line.n, rule: "inventory", message: "a document is listed twice" });
    documents.push(path ?? "");
  }
  if (groups === 0) problems.push({ line: section.n, rule: "sources", message: `${SOURCES} has no source group` });
  if (phase === "clean") {
    if (inventory !== null) problems.push({ line: inventory.n, rule: "phase", message: "a clean guide omits the Product documents list" });
    return;
  }
  if (inventory === null) problems.push({ line: section.n, rule: "inventory", message: "a draft needs the Product documents list" });
  else if (none === null && documents.length === 0) problems.push({ line: inventory.n, rule: "inventory", message: "the Product documents list is empty" });
  else if (none !== null && documents.length > 0) problems.push({ line: none.n, rule: "inventory", message: "none found beside a document" });
}

/* ── the target ────────────────────────────────────────────────────────────── */

/** Reads the target below `root` without following a link, or says why it cannot. */
function readTarget(root: string): { text: string } | { error: string } {
  const file = join(root, TARGET);
  const steps: readonly (readonly [string, string, boolean])[] = [
    [root, "the product root", true],
    [join(root, "docs"), "the docs folder", true],
    [file, TARGET, false],
  ];
  let info: Stats | null = null;
  for (const [path, name, folder] of steps) {
    try {
      info = lstatSync(path);
    } catch {
      return { error: `${name} is missing or cannot be read` };
    }
    if (info.isSymbolicLink()) return { error: `${name} is a link` };
    if (folder && !info.isDirectory()) return { error: `${name} is not a folder` };
    if (!folder && !info.isFile()) return { error: `${name} is not a regular file` };
  }
  if (info === null || info.nlink !== 1) return { error: `${TARGET} has more than one hard link` };
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch {
    return { error: `${TARGET} cannot be opened` };
  }
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== info.dev || opened.ino !== info.ino) return { error: `${TARGET} changed while it was opened` };
    const bytes = readFileSync(fd);
    try {
      return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) };
    } catch {
      return { error: `${TARGET} is not valid UTF-8` };
    }
  } catch {
    return { error: `${TARGET} cannot be read` };
  } finally {
    closeSync(fd);
  }
}

type Io = { out: (line: string) => void; err: (line: string) => void };

/** The command's reply goes to standard output; a refused target or bad arguments go to standard error. */
const STANDARD: Io = { out: (line) => process.stdout.write(`${line}\n`), err: (line) => process.stderr.write(`${line}\n`) };

export function main(argv: string[], io: Io = STANDARD): number {
  const [phase, flag, root] = argv;
  if (argv.length !== 3 || (phase !== "draft" && phase !== "clean") || flag !== "--root" || root === undefined || root === "") {
    io.err(`validate-overview: expected a phase, draft or clean, then --root <product-root>, and nothing else\n${USAGE}`);
    return 2;
  }
  const read = readTarget(resolve(root));
  if ("error" in read) {
    io.err(`validate-overview: ${phase}: ${read.error}`);
    return 2;
  }
  const problems = checkOverview(read.text, phase);
  if (problems.length === 0) {
    io.out(`validate-overview: ${phase}: pass (${TARGET})`);
    return 0;
  }
  io.out(`validate-overview: ${phase}: fail (${TARGET}), ${problems.length} ${problems.length === 1 ? "problem" : "problems"}`);
  for (const problem of problems) io.out(`- ${problem}`);
  return 1;
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2));
}
