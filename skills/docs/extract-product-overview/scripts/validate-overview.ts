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
import { join, parse, resolve, sep } from "node:path";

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
/** Anything that starts like a pointer, closed or not, so a cut-off or mistyped pointer is caught too. */
const POINTER = /\(\s*open\s+questions?\b[^()]*\)?/gi;
const INVENTORY_LIKE = /^[*_\s]*product documents\s*:?[*_\s]*:?$/i;
const EXACT_POINTER = /^\(open question ([1-9]\d*)\)$/;
/** Kinds of line a reader takes as the body of a chapter: a pointer only there links a question to its claim. */
const BODY: readonly Kind[] = ["prose", "list", "quote", "table"];
const PERSONAL = new Set(["home", "users", "documents and settings"]);
const GATED = new Set(["node_modules", "vendor", "dist", "build", ".git"]);
const ENV_FILE = /^\.env$|^\.env\.|\.env$/i;
/** The backup an earlier release wrote. A run never looks it up, opens it, counts it, or names it. */
const RETIRED = "docs/product-overview.previous.md";
const KIND = "(?:stated|observed|owner)";
const SOURCE_GROUP = new RegExp(`^- [^:\\s][^:]*: \\S.* — ${KIND}(?:, ${KIND})*$`);
const INVENTORY = "Product documents:";
const NONE_FOUND = "- none found";
const DOCUMENT = /^- (?:`([^`]+)`|withheld: a path that is not safe to name) — (?:read|not read)$/;
const QUESTION = /^(\d+)\. \S.*\? — \S/;
/** A diagram line that holds a link, an interaction command, an init directive, or markup. */
const UNSAFE_LABEL = /:\/\/|javascript:|^\s*(?:click|href|call)\b|%%\{|<[A-Za-z/!]|`|\]\(/i;
/** Markup in a node, edge, or subgraph label: Markdown emphasis or code, an entity code, or a link. A label is plain text. */
const MARKUP = /[*_~`]|#\w*;|&#?\w+;|\[[^\]]*\]\(/;
/** Statements a flowchart may hold besides nodes and edges. Every other statement, a command or a style included, is refused. */
const STRUCTURE = /^(?:subgraph(?:\s+\S.*)?|end|direction\s+(?:TD|TB|BT|LR|RL))$/;
/** The first word of a Mermaid statement that runs, links, or styles something rather than draw it. */
const COMMAND = /^(?:click|call|href|style|classDef|class|linkStyle|accTitle|accDescr)\b/;
/** A node: an ID, then at most one shape around its label. Quoted text is masked before this runs. */
const NODE = /^([A-Za-z_][A-Za-z0-9_]*)(\[\[[^\]]*\]\]|\[\([^)]*\)\]|\(\[[^\]]*\]\)|\(\([^)]*\)\)|\{\{[^}]*\}\}|\[\/[^\]]*\/\]|\[\\[^\]]*\\\]|\[[^\]]*\]|\([^)]*\)|\{[^}]*\}|>[^\]]*\])?/;
/** A link between two nodes: an arrow with an optional |label|, or a label written inside the arrow. */
const LINK = /^\s*(?:(-{2,}>|-\.+->|={2,}>|-{3,}|-\.+-|={3,})(?:\s*\|([^|]*)\|)?|--\s+([^-\s](?:[^-]|-(?!-))*?)\s+(-{2,}>|-{3,})|-\.\s+([^.\s](?:[^.]|\.(?!-))*?)\s+(\.->|\.-)|==\s+([^=\s](?:[^=]|=(?!=))*?)\s+(={2,}>|={3,}))\s*/;
const MASK = /\uE000(\d+)\uE001/g;

type Kind = "blank" | "heading" | "prose" | "list" | "quote" | "table" | "indented" | "break" | "fence" | "code" | "comment";
type Line = { n: number; text: string; kind: Kind; level?: number; title?: string; fence?: Fence };
type Fence = { n: number; info: string; body: { n: number; text: string }[]; closed: boolean; close: number };
/** One broken rule: its line, its rule name, and a fixed message. No message ever holds text or a number from the guide. */
type Problem = { line: number; rule: string; message: string };

/** Returns one line per way `text` breaks the guide contract for `phase`, ordered by line; an empty list is a pass. */
export function checkOverview(text: string, phase: Phase): string[] {
  const problems: Problem[] = [];
  const raw = text.split(/\r?\n/);
  const eof = Math.max(1, raw.length - (raw.at(-1) === "" ? 1 : 0));
  const start = frontmatter(raw, problems);
  if (start !== -1) {
    const lines = scan(raw, start, problems);
    global(lines, problems);
    const sections = structure(lines, phase, eof, problems);
    if (sections !== null) content(lines, sections, phase, problems);
  }
  return problems
    .map((problem, order) => ({ problem, order }))
    .sort((a, b) => a.problem.line - b.problem.line || a.order - b.order)
    .map(({ problem }) => `line ${problem.line}: ${problem.rule}: ${problem.message}`);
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
    // A key is one name from the list; anything else, such as two names joined by a comma, never matches one.
    const key = /^([a-z][a-z-]*):/.exec(line)?.[1] ?? line;
    keys.push(key);
    const quoted = /^[a-z][a-z-]*: "([^"\\]*)"$/.exec(line);
    if (quoted === null) problems.push({ line: i + 1, rule: "metadata", message: "not a key with one quoted value" });
    if (!values.has(key)) values.set(key, { n: i + 1, value: quoted?.[1] ?? null });
  }
  if (keys.length !== KEYS.length || KEYS.some((key, i) => keys[i] !== key)) problems.push({ line: 1, rule: "metadata", message: `the keys are not ${KEYS.join(", ")}, in that order, once each` });
  for (const key of KEYS) {
    if (!values.has(key)) problems.push({ line: 1, rule: "metadata", message: `${key} has no value` });
  }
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

/** A real date of the proleptic Gregorian calendar, written YYYY-MM-DD. Any four-digit year counts. */
function realDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return days !== undefined && day >= 1 && day <= days;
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
    if (STALE.some((pattern) => pattern.test(line.text.trimStart()))) problems.push({ line: line.n, rule: "stale-marker", message: "a marker of an earlier guide format" });
    if (INFERENCE.test(line.text)) problems.push({ line: line.n, rule: "inference", message: "an inference label; ask the owner instead" });
  }
}

/* ── chapters ──────────────────────────────────────────────────────────────── */

type Section = { title: string; n: number; lines: Line[] };

/** Checks the title and the chapter headings, and returns the chapters, or null when their order cannot be trusted. */
function structure(lines: Line[], phase: Phase, eof: number, problems: Problem[]): Map<string, Section> | null {
  const first = lines.find((line) => line.kind !== "blank" && line.kind !== "comment");
  const titles = lines.filter((line) => line.kind === "heading" && line.level === 1);
  if (first === undefined) problems.push({ line: eof, rule: "title", message: "the guide has no product-name title" });
  else if (first.kind !== "heading" || first.level !== 1 || first.title === "") problems.push({ line: first.n, rule: "title", message: "the first line after the frontmatter is not the product-name title" });
  for (const extra of titles.filter((line) => line !== first)) problems.push({ line: extra.n, rule: "title", message: "a second H1 title" });
  for (const deep of lines.filter((line) => line.kind === "heading" && (line.level ?? 0) > 3)) problems.push({ line: deep.n, rule: "headings", message: "a heading below H3; subtopics and extra journeys use H3" });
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
  expected.forEach((title, i) => {
    if (seen.has(title)) return;
    // The line a missing chapter belongs before: the heading of the next chapter that is there, or the end of the file.
    const next = expected.slice(i + 1).find((later) => seen.has(later));
    const at = next === undefined ? eof : (headings.find((heading) => heading.title === next)?.n ?? eof);
    problems.push({ line: at, rule: "chapters", message: `missing chapter "${title}"` });
    broken = true;
  });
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

/** True for a fence a renderer may draw as a Mermaid diagram: its info string starts with the word mermaid, in any case. */
const mermaidLike = (fence: Fence): boolean => /^mermaid(?:\s|$)/i.test(fence.info);

/** The text a line shows as a label, without heading, quote, or list marks, for the Product documents test. */
function inventoryLike(line: Line): boolean {
  const label = (line.kind === "heading" ? (line.title ?? "") : line.text.trim()).replace(/^(?:>\s*)+/, "").replace(/^(?:[-*+]|\d{1,9}[.)])\s+/, "");
  return INVENTORY_LIKE.test(label.trim());
}

function content(lines: Line[], sections: Map<string, Section>, phase: Phase, problems: Problem[]): void {
  const at = (title: string): Section => sections.get(title) ?? { title, n: 0, lines: [] };
  for (const title of CHAPTERS) {
    if (title === OPEN_QUESTIONS || title === SOURCES || !sections.has(title)) continue;
    const section = at(title);
    if (!section.lines.some((line) => line.kind === "prose")) problems.push({ line: section.n, rule: "prose", message: `"${title}" holds no prose` });
  }
  const actions = at(ACTIONS);
  if (!actions.lines.some((line) => line.kind === "list" && /^1[.)]\s+\S/.test(line.text))) problems.push({ line: actions.n, rule: "steps", message: `"${ACTIONS}" has no numbered steps` });

  const process = diagrams(at(PROCESS), false, problems);
  const work = diagrams(at(WORK), true, problems);
  const normal = (fence: Fence): string =>
    fence.body
      .map((line) => line.text.trim().replace(/\s+/g, " "))
      .filter((line) => line !== "" && !line.startsWith("%%"))
      .join("\n");
  const processBodies = new Set(process.map(normal));
  for (const fence of work) {
    if (processBodies.has(normal(fence))) problems.push({ line: fence.n, rule: "copied-graph", message: `the work graph repeats a ${PROCESS} diagram` });
  }
  // Every Mermaid block is a checked graph-chapter diagram or refused, so none escapes the statement and label checks.
  let chapter = "";
  for (const line of lines) {
    if (line.kind === "heading" && line.level === 2) chapter = line.title ?? "";
    if (line.kind !== "fence" || line.fence === undefined || line.fence.n !== line.n || !mermaidLike(line.fence)) continue;
    if (line.fence.info !== "mermaid") problems.push({ line: line.n, rule: "diagram", message: "a Mermaid block whose info string is not exactly mermaid" });
    else if (chapter !== PROCESS && chapter !== WORK) problems.push({ line: line.n, rule: "diagram", message: `a Mermaid block outside "${PROCESS}" and "${WORK}"` });
    for (const each of line.fence.body) {
      if (UNSAFE_LABEL.test(each.text)) problems.push({ line: each.n, rule: "diagram-label", message: "a diagram line holds a link, a command, or markup" });
    }
  }

  const asked = phase === "draft" ? questions(at(OPEN_QUESTIONS), problems) : [];
  const pointed = new Set<number>();
  chapter = "";
  for (const line of lines) {
    if (line.kind === "heading" && line.level === 2) chapter = line.title ?? "";
    if (!visible(line)) continue;
    // Every visible pointer is checked; only one in a reader chapter's body links its question to a claim.
    const body = chapter !== "" && chapter !== OPEN_QUESTIONS && chapter !== SOURCES && BODY.includes(line.kind);
    for (const match of line.text.matchAll(POINTER)) {
      const exact = EXACT_POINTER.exec(match[0]);
      if (exact === null) problems.push({ line: line.n, rule: "pointer", message: "a malformed pointer to an open question" });
      else if (phase === "clean") problems.push({ line: line.n, rule: "pointer", message: "a pointer to an open question in a clean guide" });
      else if (Number(exact[1]) > asked.length) problems.push({ line: line.n, rule: "pointer", message: "a pointer to an open question that does not exist" });
      else if (body) pointed.add(Number(exact[1]));
    }
    // The Product documents list lives only at the end of Sources: anywhere else it survives cleanup unseen.
    if (chapter === SOURCES) continue;
    const listed = line.kind === "list" && (DOCUMENT.test(line.text.trimStart()) || line.text.trimStart() === NONE_FOUND);
    if (inventoryLike(line) || listed) {
      if (phase === "clean") problems.push({ line: line.n, rule: "phase", message: "a clean guide omits the Product documents list" });
      else problems.push({ line: line.n, rule: "inventory", message: `the Product documents list belongs at the end of ${SOURCES}` });
    }
  }
  // Each question is linked to the claim it holds back, so cleanup can strip the pointer and keep the caveat.
  asked.forEach((line, i) => {
    if (!pointed.has(i + 1)) problems.push({ line, rule: "pointer", message: "an open question with no pointer in a reader chapter" });
  });
  sources(at(SOURCES), phase, problems);
}

type Edge = { directed: boolean; label: string | null };
type Statement = { kind: "edges"; edges: Edge[] } | { kind: "structure" } | { kind: "command" } | { kind: "syntax" };

/** Splits one diagram line at its semicolons and reads each statement. Quoted text is masked first, so it never counts as syntax. */
function statements(text: string): Statement[] {
  const quoted: string[] = [];
  const masked = text.replace(/"([^"]*)"/g, (_, inner: string) => `\uE000${quoted.push(inner) - 1}\uE001`);
  if (masked.includes('"')) return [{ kind: "syntax" }];
  const unmask = (part: string): string => part.replace(MASK, (_, i: string) => quoted[Number(i)] ?? "");
  return masked
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .map((part) => statement(part, unmask));
}

/** Reads one statement of the narrow flowchart form: a node, or nodes joined by links, or a subgraph line. */
function statement(text: string, unmask: (part: string) => string): Statement {
  const shape = (node: RegExpExecArray): string => unmask((node[2] ?? "").replace(/^[[({>/\\]+/, "").replace(/[\])}/\\]+$/, ""));
  if (STRUCTURE.test(text)) return MARKUP.test(unmask(text)) ? { kind: "command" } : { kind: "structure" };
  if (COMMAND.test(text)) return { kind: "command" };
  const first = NODE.exec(text);
  if (first === null) return { kind: "syntax" };
  const labels = [shape(first)];
  let rest = text.slice(first[0].length);
  const edges: Edge[] = [];
  while (rest.trim() !== "") {
    const link = LINK.exec(rest);
    if (link === null) return { kind: "syntax" };
    rest = rest.slice(link[0].length);
    const node = NODE.exec(rest);
    if (node === null) return { kind: "syntax" };
    rest = rest.slice(node[0].length);
    const arrow = link[1] ?? link[4] ?? link[6] ?? link[8] ?? "";
    const label = link[2] ?? link[3] ?? link[5] ?? link[7];
    labels.push(shape(node), unmask(label ?? ""));
    edges.push({ directed: arrow.endsWith(">"), label: label === undefined ? null : unmask(label).trim() });
  }
  if (labels.some((label) => MARKUP.test(label))) return { kind: "command" };
  return { kind: "edges", edges };
}

/** Checks each Mermaid flowchart of a graph chapter and returns the chapter's Mermaid blocks. In the work graph, each edge is a directed, labeled exchange. */
function diagrams(section: Section, work: boolean, problems: Problem[]): Fence[] {
  const fences: Fence[] = [];
  for (const line of section.lines) {
    if (line.kind !== "fence" || line.fence === undefined || line.fence.n !== line.n || line.fence.info !== "mermaid") continue;
    const fence = line.fence;
    fences.push(fence);
    const header = fence.body.find((each) => each.text.trim() !== "" && !each.text.trim().startsWith("%%"));
    const flowchart = header !== undefined && /^flowchart\s+(?:TD|TB|BT|LR|RL)\s*$/.test(header.text.trim());
    let directed = 0;
    for (const each of flowchart ? fence.body : []) {
      const text = each.text.trim();
      // Comment lines and the header draw nothing; a line the label rule already refuses is not read again.
      if (text === "" || text.startsWith("%%") || each === header || UNSAFE_LABEL.test(each.text)) continue;
      const parsed = statements(text);
      if (parsed.some((one) => one.kind === "command")) {
        problems.push({ line: each.n, rule: "diagram-label", message: "a diagram line holds a link, a command, or markup" });
        continue;
      }
      if (parsed.some((one) => one.kind === "syntax")) {
        problems.push({ line: each.n, rule: "diagram-syntax", message: `a line in "${section.title}" that is not a node, an edge, or a subgraph` });
        continue;
      }
      const edges = parsed.flatMap((one) => (one.kind === "edges" ? one.edges : []));
      directed += edges.filter((edge) => edge.directed).length;
      if (work) {
        if (edges.some((edge) => !edge.directed)) problems.push({ line: each.n, rule: "exchange", message: "an undirected link in the work graph" });
        if (edges.some((edge) => edge.directed && (edge.label === null || edge.label === ""))) problems.push({ line: each.n, rule: "exchange", message: "an exchange in the work graph has no label" });
      } else if (edges.some((edge) => edge.label === "")) problems.push({ line: each.n, rule: "diagram", message: `an edge in "${section.title}" has an empty label` });
    }
    if (!flowchart) {
      problems.push({ line: fence.n, rule: "diagram", message: `a Mermaid block in "${section.title}" is not a flowchart` });
    } else if (directed === 0) {
      problems.push({ line: fence.n, rule: "diagram", message: `a flowchart in "${section.title}" has no directed edge` });
    }
    const rest = fence.closed ? section.lines.filter((each) => each.n > fence.close) : [];
    const stop = rest.findIndex((each) => each.kind === "heading" || each.kind === "fence");
    if (!(stop === -1 ? rest : rest.slice(0, stop)).some((each) => each.kind === "prose")) problems.push({ line: fence.n, rule: "explanation", message: `no prose follows the diagram in "${section.title}"` });
  }
  if (fences.length === 0) problems.push({ line: section.n, rule: "diagram", message: `"${section.title}" has no Mermaid flowchart` });
  return fences;
}

/** Checks the draft's Open questions and returns the line of each question, in order. */
function questions(section: Section, problems: Problem[]): number[] {
  const lines = section.lines.filter((line) => line.kind !== "blank" && line.kind !== "comment" && line.kind !== "code");
  if (lines.length === 0) {
    problems.push({ line: section.n, rule: "questions", message: `${OPEN_QUESTIONS} holds neither None. nor a numbered question` });
    return [];
  }
  if (lines.length === 1 && lines[0]?.text === "None.") return [];
  const found: number[] = [];
  for (const line of lines) {
    const match = line.kind === "list" ? QUESTION.exec(line.text) : null;
    if (match === null) problems.push({ line: line.n, rule: "questions", message: "not a numbered question with a reason" });
    else if (Number(match[1]) !== found.length + 1) problems.push({ line: line.n, rule: "questions", message: "the questions are not numbered 1, 2, 3 in order" });
    else found.push(line.n);
  }
  return found;
}

/** Why a listed path may not be named, or null. It reads the path as text and checks each folder name, for both slash kinds. */
function pathProblem(path: string): string | null {
  const names = path.split(/[\\/]+/).filter((name) => name !== "" && name !== ".");
  const unsafe = path.includes("@") || /^[\\/~]/.test(path) || /^[A-Za-z]:/.test(path) || names.some((name) => name === ".." || name.startsWith("~") || PERSONAL.has(name.toLowerCase()));
  if (unsafe) return "a path that is not safe to name";
  const lower = names.map((name) => name.toLowerCase());
  if (lower.join("/") === RETIRED) return "the retired backup, which a run never names";
  if (lower.slice(0, -1).some((name) => GATED.has(name)) || ENV_FILE.test(names.at(-1) ?? "")) return "a path the read gate keeps out";
  return null;
}

const pathKey = (path: string): string =>
  path
    .split(/[\\/]+/)
    .filter((name) => name !== "" && name !== ".")
    .join("/")
    .toLowerCase();

/** Checks the source groups, and the Product documents list a draft needs and a clean guide omits. */
function sources(section: Section, phase: Phase, problems: Problem[]): void {
  let inventory: Line | null = null;
  let groups = 0;
  const documents: string[] = [];
  let none: Line | null = null;
  for (const line of section.lines) {
    if (line.kind === "blank" || line.kind === "comment" || line.kind === "code") continue;
    if ((line.kind === "prose" && line.text === INVENTORY) || (phase === "clean" && visible(line) && inventoryLike(line))) {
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
      if (none !== null) problems.push({ line: line.n, rule: "inventory", message: "none found more than once" });
      else none = line;
      continue;
    }
    const entry = line.kind === "list" ? DOCUMENT.exec(line.text) : null;
    if (entry === null) {
      problems.push({ line: line.n, rule: "sources", message: "a line in the Product documents list that is not an entry" });
      continue;
    }
    const path = entry[1];
    const why = path === undefined ? null : pathProblem(path);
    if (why !== null) problems.push({ line: line.n, rule: "inventory", message: why });
    if (path !== undefined && documents.includes(pathKey(path))) problems.push({ line: line.n, rule: "inventory", message: "a document is listed twice" });
    documents.push(path === undefined ? "" : pathKey(path));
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
  // Every folder on the way to the root counts too: lstat on the root alone would follow a link above it.
  const base = parse(root).root;
  const names = root
    .slice(base.length)
    .split(sep)
    .filter((name) => name !== "");
  for (let i = 1; i < names.length; i++) {
    const folder = join(base, ...names.slice(0, i));
    try {
      if (lstatSync(folder).isSymbolicLink()) return { error: "a folder above the product root is a link" };
    } catch {
      return { error: "the product root is missing or cannot be read" };
    }
  }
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
