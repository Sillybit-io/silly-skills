#!/usr/bin/env bun
/**
 * validate-plan — structural and identity checks for plan-writer plans,
 * plan-review gate records, and plan-builder resume state.
 *
 * Bundled with the plan-review skill so an installed copy works without this
 * repository. Uses Bun/Node built-ins only. It never edits files, except that
 * --init creates a new plan directory, and it never invokes a model, fetches a
 * URL, or runs a command taken from a plan. The only subprocesses are fixed,
 * read-only git commands.
 *
 * A plan is a directory, docs/plans/<stem>/, holding <stem>.md (the spec) and
 * four siblings: <stem>.evidence-index.md, <stem>.reviews.md,
 * <stem>.gate-record.json, and <stem>.build.md. <plan> names <stem>.md.
 *
 * Exit codes: 0 — the requested record is structurally consistent (this is not
 * approval; read gateEligible or resumeEligible); 1 — invalid structure,
 * inconsistent evidence, or unexpected drift; 2 — invalid arguments or an
 * unreadable input, including a missing snapshot.
 *
 * The grammar is documented in ../references/validator-contract.md; --grammar
 * prints its Plan grammar and Field caps sections.
 */

import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { closeSync, existsSync, constants as fsConstants, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, type Stats, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const SCHEMA_VERSION = 2;

/** Format 1 plans were written by the plan skills before 2.0.0; they finish on that install. */
export const FORMAT_1_MESSAGE = "This plan uses format 1. Finish it with the plan skills from before 2.0.0, or write it again.";

/** Areas where the owner keeps the full rules: a todo's `Strict:` field names them. */
export const STRICT_AREAS = ["security", "production"] as const;

export const FRONTMATTER_KEYS = ["title", "request", "source", "date", "status", "tier", "intent", "branch", "ui", "review", "review_round"] as const;

/** The pattern each frontmatter value must match; `title`, `request`, and `branch` have none. */
const FRONTMATTER_PATTERNS: Record<string, RegExp> = {
  source: /^(chat|ticket:\S+)$/,
  date: /^\d{4}-\d{2}-\d{2}$/,
  status: /^(draft|planned|reviewed)$/,
  tier: /^(standard|architecture)$/,
  intent: /^(refactor|build|change|architecture|research)$/,
  ui: /^(yes|no)$/,
  review: /^(required|optional)$/,
  review_round: /^\d+$/,
};

export const SECTIONS = ["TL;DR", "Scope", "Research", "Questions", "Design", "Execution strategy", "Todos", "Final verification wave", "Success criteria"] as const;

export const SCOPE_SUBSECTIONS = ["IS / GAP ledger", "Risks", "Must have", "Must NOT have", "Critical flows", "Baseline"] as const;

/** The four files beside the spec, by suffix, in the order the links line names them. */
export const SIBLINGS = {
  evidenceIndex: ".evidence-index.md",
  reviews: ".reviews.md",
  gateRecord: ".gate-record.json",
  build: ".build.md",
} as const;

/** The prior copy `--keep-prior` writes beside the spec and `--changes` compares against. */
export const PRIOR = {
  plan: ".prior.md",
  evidenceIndex: ".prior.evidence-index.md",
} as const;

export type PlanFiles = {
  dir: string;
  stem: string;
  plan: string;
  evidenceIndex: string;
  reviews: string;
  gateRecord: string;
  build: string;
  prior: string;
  priorEvidenceIndex: string;
};

/**
 * Derives the five plan files from the spec's path, `<dir>/<stem>/<stem>.md`,
 * and the two files of the prior copy.
 */
export function planFiles(planPath: string): PlanFiles {
  const norm = planPath.split(sep).join("/");
  const slash = norm.lastIndexOf("/");
  const dir = slash === -1 ? "" : norm.slice(0, slash);
  const stem = norm.slice(slash + 1).replace(/\.md$/, "");
  const at = (suffix: string) => (dir === "" ? `${stem}${suffix}` : `${dir}/${stem}${suffix}`);
  return {
    dir,
    stem,
    plan: norm,
    evidenceIndex: at(SIBLINGS.evidenceIndex),
    reviews: at(SIBLINGS.reviews),
    gateRecord: at(SIBLINGS.gateRecord),
    build: at(SIBLINGS.build),
    prior: at(PRIOR.plan),
    priorEvidenceIndex: at(PRIOR.evidenceIndex),
  };
}

/**
 * Length caps. Past `soft` a field is listed under `gaps` with a "soft cap:"
 * prefix and the plan still validates; past `hard` (twice the soft cap) it is
 * a FIELD_CAP error. Words are counted outside backticked spans, so commands
 * and paths cost nothing; characters are counted for machine-record prose.
 */
export const CAPS = {
  todoDo: { soft: 150, hard: 300, unit: "words" },
  todoAcceptance: { soft: 120, hard: 240, unit: "words" },
  todoQa: { soft: 120, hard: 240, unit: "words" },
  todoMustNot: { soft: 60, hard: 120, unit: "words" },
  requirement: { soft: 40, hard: 80, unit: "words" },
  tldrBullet: { soft: 60, hard: 120, unit: "words" },
  ledgerCell: { soft: 60, hard: 120, unit: "words" },
  proofCell: { soft: 30, hard: 60, unit: "words" },
  blocker: { soft: 120, hard: 240, unit: "words" },
  recordProse: { soft: 200, hard: 400, unit: "characters" },
} as const;

type Cap = (typeof CAPS)[keyof typeof CAPS];

/** Words outside backticked spans: tokens that contain a letter or a digit. */
export function proseWords(text: string): number {
  return text
    .replace(/`[^`]*`/g, " ")
    .split(/\s+/)
    .filter((t) => /[\p{L}\p{N}]/u.test(t)).length;
}

/**
 * Keys a receipt may carry. Anything else is an error: a receipt is a record,
 * not a notebook. `todoDigest` belongs to a pass receipt alone, and
 * `approval` to an amend receipt alone.
 */
export const RECEIPT_KEYS = ["seq", "todo", "event", "state", "prev", "before", "after", "checks", "prerequisites", "commit", "note", "log", "todoDigest", "approval"] as const;

/** The keys of an approval: the build record's, and an amend receipt's. */
const APPROVAL_KEYS = ["specDigest", "round", "verdict", "gateRecordDigest"] as const;

export const TODO_FIELDS = ["Do", "Must not", "Closes gap", "Depends on", "References", "Acceptance", "QA scenario", "Strict", "Commit"] as const;

/** The cases of a Behavior line. A plan states a `primary` line and covers each other case with a line or an exclusion. */
export const BEHAVIOR_CASES = ["primary", "alternate", "error", "recovery"] as const;

/** Words that say how well instead of what happens. One in a Behavior line is a gap, never an error. */
export const VAGUE_WORDS = ["fast", "quick", "quickly", "robust", "secure", "scalable", "reliable", "efficient", "intuitive", "seamless", "user-friendly", "properly", "correctly"] as const;

/** A word without a `/` that ends with a dot and one of these names a file. */
const FILE_EXTENSIONS = ["md", "json", "ts", "tsx", "py", "sh", "yml", "yaml", "toml", "lock", "sql", "css", "html", "txt"] as const;

export const CHECK_LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"] as const;
const EVIDENCE_KINDS = ["source", "probe", "documentation", "plan-inspection", "planned-qa"] as const;
const OBLIGATION_STATUSES = ["verified", "contradicted", "unverified"] as const;
const VERDICTS = ["OKAY", "REJECT", "INCOMPLETE"] as const;
const RECEIPT_EVENTS = ["pass", "block", "recovery", "fix", "amend"] as const;

export type Verdict = (typeof VERDICTS)[number];
export type Mode = "plan" | "review" | "resume";

export type Finding = { code: string; file: string; line: number; message: string };

export type ValidationResult = {
  schemaVersion: 1;
  validationMode: Mode;
  plan: string;
  files: Omit<PlanFiles, "dir" | "stem">;
  errors: Finding[];
  gaps: string[];
  planDigest: string | null;
  sourceDigests: Record<string, string | null>;
  expectedVerdict: Verdict | null;
  recordedVerdict: Verdict | null;
  gateRecordDigest: string | null;
  gateEligible: boolean;
  resumeEligible: boolean;
  nextTodo: string | null;
  activeTodo: string | null;
  recoveryRequired: boolean;
  unresolvedAction: string | null;
  requiredRechecks: { todo: string; paths: string[] }[];
  reconcileBoxes: string[];
  drift: string[];
  /** Only when git ignores the plan's spec, in every mode. */
  planIgnored?: true;
  /** Only for a plan with slices, in every mode. */
  slices?: { id: string; name: string; branch: string | null; todos: string[] }[];
  /** Only for a plan with slices, in resume mode: the slice of nextTodo, or null. */
  nextSlice?: string | null;
  /** Only for a plan with slices, in resume mode: no todo is active and nextTodo is the first todo of nextSlice. */
  sliceStart?: boolean;
  /**
   * Only for a plan with slices, in resume mode, when no todo is active and
   * nextTodo lies in a slice the live gate record's scope does not cover: that
   * slice's id. resumeEligible is then false, with no error of its own.
   */
  sliceReview?: string;
  /** Only in resume mode, when the receipt command would refuse an amend receipt now: the first reason that applies. */
  amendRefusal?: string;
  /** Only in resume mode, after every todo passed: the number of plan-only commits HEAD moved by since the last receipt, accepted as no drift. */
  planOnlyClose?: number;
  /** Only in resume mode: two or three todos of nextTodo's wave that may build together, each in its own slot. */
  parallel?: string[];
  /** Only in resume mode: the finished, unmerged slot commit the wave state holds for nextTodo. */
  ready?: string;
  /** Only in resume mode: that commit when nextTodo has a required recheck, so the coordinator stops instead of building the todo again. */
  kept?: string;
  /** Only in resume mode: the todo whose commit the wave state holds as landed at HEAD without its receipt. */
  receipt?: string;
  /** Only in resume mode: the unfinished todos of nextTodo's wave, or nextTodo alone in a serial wave, so the coordinator merges them before any child starts. */
  launched?: string[];
  exitCode: 0 | 1 | 2;
};

/* ── small helpers ─────────────────────────────────────────────────────────── */

export function sha256(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

/** JSON with recursively sorted keys and no whitespace. Matches Python's
 * json.dumps(sort_keys=True, separators=(",", ":"), ensure_ascii=False). */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortKeys((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

function byteCompare(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function strArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

class UnreadableInput extends Error {}
export class UnsupportedState extends Error {}

/* ── markdown scanning ─────────────────────────────────────────────────────── */

type Line = { text: string; no: number; fenced: boolean; fenceMarker: boolean; fenceInfo: string };

export function scanLines(text: string): Line[] {
  const raw = text.replace(/\r\n?/g, "\n").split("\n");
  if (raw.length > 0 && raw[raw.length - 1] === "") raw.pop();
  const lines: Line[] = [];
  let fenceChar = "";
  let fenceLen = 0;
  for (let i = 0; i < raw.length; i++) {
    const text_ = raw[i];
    const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(text_);
    if (m) {
      if (fenceLen === 0) {
        fenceChar = m[1][0];
        fenceLen = m[1].length;
        lines.push({ text: text_, no: i + 1, fenced: false, fenceMarker: true, fenceInfo: m[2].trim() });
        continue;
      }
      if (m[1][0] === fenceChar && m[1].length >= fenceLen) {
        fenceLen = 0;
        lines.push({ text: text_, no: i + 1, fenced: false, fenceMarker: true, fenceInfo: "" });
        continue;
      }
    }
    lines.push({ text: text_, no: i + 1, fenced: fenceLen > 0, fenceMarker: false, fenceInfo: "" });
  }
  return lines;
}

/**
 * Canonical spec digest. The main plan's canonical text drops the frontmatter
 * `status` and `review_round` lines and normalizes CRLF plus todo/gate
 * checkbox progress. Given the evidence index's text too, the digest is the
 * SHA-256 of both digests in hex, main first, one per line, so a changed
 * citation or flow is a changed spec. Without it, the digest covers the main
 * plan alone, which is what a build snapshot normalizes the plan file to.
 */
export function canonicalSpecDigest(text: string, evidenceText?: string): string {
  const main = mainSpecDigest(text);
  if (evidenceText === undefined) return main;
  const ev = evidenceText.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  return sha256(`${main}\n${sha256(`${ev}\n`)}\n`);
}

function mainSpecDigest(text: string): string {
  const lines = scanLines(text);
  const out: string[] = [];
  let inFrontmatter = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i === 0 && line.text.trimEnd() === "---") {
      inFrontmatter = true;
      out.push(line.text);
      continue;
    }
    if (inFrontmatter) {
      if (line.text.trimEnd() === "---") inFrontmatter = false;
      else if (/^(status|review_round):/.test(line.text)) continue;
      out.push(line.text);
      continue;
    }
    if (!line.fenced && !line.fenceMarker && /^- \[[ xX]\] (Open|Done)\s*$/.test(line.text)) {
      out.push("- [ ] Open");
      continue;
    }
    out.push(line.text);
  }
  return sha256(`${out.join("\n")}\n`);
}

type Section = { title: string; start: number; end: number; headingLine: number };

/** Headings of the given level outside fences, with [start, end) line indexes. */
function sectionsOf(lines: Line[], level: number, from = 0, to = lines.length): Section[] {
  const prefix = `${"#".repeat(level)} `;
  const out: Section[] = [];
  for (let i = from; i < to; i++) {
    const line = lines[i];
    if (line.fenced || line.fenceMarker) continue;
    if (!line.text.startsWith(prefix)) continue;
    if (out.length > 0) out[out.length - 1].end = i;
    out.push({ title: line.text.slice(prefix.length).trim(), start: i + 1, end: to, headingLine: line.no });
  }
  // A lower-level heading closes the section too.
  for (const section of out) {
    for (let i = section.start; i < section.end; i++) {
      const line = lines[i];
      if (line.fenced || line.fenceMarker) continue;
      const h = /^(#{1,6}) /.exec(line.text);
      if (h && h[1].length < level) {
        section.end = i;
        break;
      }
    }
  }
  return out;
}

function tableRows(lines: Line[], from: number, to: number): { cells: string[]; no: number }[] {
  const rows: { cells: string[]; no: number }[] = [];
  for (let i = from; i < to; i++) {
    const line = lines[i];
    if (line.fenced || line.fenceMarker) continue;
    const t = line.text.trim();
    if (!t.startsWith("|") || !t.endsWith("|")) continue;
    const inner = t.slice(1, -1);
    const cells: string[] = [];
    let cur = "";
    for (let j = 0; j < inner.length; j++) {
      if (inner[j] === "\\" && inner[j + 1] === "|") {
        cur += "|";
        j++;
      } else if (inner[j] === "|") {
        cells.push(cur.trim());
        cur = "";
      } else cur += inner[j];
    }
    cells.push(cur.trim());
    if (cells.every((c) => /^:?-{3,}:?$/.test(c))) continue;
    rows.push({ cells, no: line.no });
  }
  return rows;
}

/** Table rows without each table's header, the row directly above a `| --- |` separator. */
function tableBodyRows(lines: Line[], from: number, to: number): { cells: string[]; no: number }[] {
  const headers = new Set<number>();
  for (let i = from; i + 1 < to; i++) {
    if (!lines[i].fenced && /^\|(\s*:?-{3,}:?\s*\|)+$/.test(lines[i + 1].text.trim())) headers.add(lines[i].no);
  }
  return tableRows(lines, from, to).filter((r) => !headers.has(r.no));
}

function fencedJson(lines: Line[], from: number, to: number): { value: unknown; no: number; raw: string } | { error: string; no: number } | null {
  for (let i = from; i < to; i++) {
    const line = lines[i];
    if (!line.fenceMarker || line.fenceInfo !== "json") continue;
    const body: string[] = [];
    let j = i + 1;
    for (; j < to && !lines[j].fenceMarker; j++) body.push(lines[j].text);
    const raw = body.join("\n");
    try {
      return { value: JSON.parse(raw), no: line.no, raw };
    } catch (error) {
      return { error: (error as Error).message, no: line.no };
    }
  }
  return null;
}

/** Merges every fenced json block in the range into one object, so a writer can
 * append one small block per entry. Arrays concatenate, nested objects merge one
 * level deep, and any other later value replaces an earlier one. A single block
 * is returned as it is. */
function fencedJsonBlocks(lines: Line[], from: number, to: number): { value: unknown; no: number } | { error: string; no: number } | null {
  const blocks: unknown[] = [];
  let first = 0;
  for (let i = from; i < to; i++) {
    const line = lines[i];
    if (!line.fenceMarker || line.fenceInfo !== "json") continue;
    const found = fencedJson(lines, i, to);
    if (found === null) break;
    if ("error" in found) return found;
    if (blocks.length === 0) first = found.no;
    blocks.push(found.value);
    const close = lines.findIndex((l, k) => k > i && l.fenceMarker && k < to);
    if (close < 0) break;
    i = close;
  }
  if (blocks.length === 0) return null;
  if (blocks.length === 1) return { value: blocks[0], no: first };
  const merged: Record<string, unknown> = {};
  for (const block of blocks) {
    if (!isObject(block)) return { error: "every fenced json block must be a JSON object", no: first };
    for (const [key, next] of Object.entries(block)) {
      const prev = merged[key];
      if (Array.isArray(prev) && Array.isArray(next)) merged[key] = [...prev, ...next];
      else if (isObject(prev) && isObject(next)) {
        const inner: Record<string, unknown> = { ...prev };
        for (const [k, v] of Object.entries(next)) {
          inner[k] = Array.isArray(inner[k]) && Array.isArray(v) ? [...(inner[k] as unknown[]), ...v] : v;
        }
        merged[key] = inner;
      } else merged[key] = next;
    }
  }
  return { value: merged, no: first };
}

/* ── plan model ────────────────────────────────────────────────────────────── */

export type Todo = {
  id: string;
  title: string;
  line: number;
  box: "Open" | "Done" | null;
  fields: Record<string, string>;
  closes: string[];
  dependsOn: string[];
  references: string[];
  commit: boolean;
  /** Strict areas the todo touches; empty for `Strict: no`. */
  strict: string[];
  /** Behavior ids from `Serves`; empty for `Serves: none` or no field. */
  serves: string[];
  /** The backticked entries of the optional `Owns` field: paths, directories ending in `/`, or globs; empty without the field. */
  owns: string[];
};

/** A Behavior line: `- B<n> (<case>): Given ..., when ..., then ...`. `text` is the part after the colon. */
export type BehaviorLine = { id: string; case: string; text: string; line: number };

/**
 * A slice line in the execution strategy: `- Slice S<n> — <name>. Independent
 * test: <test>`, with an optional `. Branch: <branch>`, the branch in
 * backticks. It holds the wave lines after it, up to the next slice line;
 * `todos` lists their todos in order.
 */
export type Slice = { id: string; name: string; test: string; branch: string | null; waves: number[]; todos: string[]; line: number };

export type ParsedPlan = {
  text: string;
  lines: Line[];
  frontmatter: Record<string, string>;
  frontmatterLine: Record<string, number>;
  frontmatterEnd: number;
  sections: Section[];
  todos: Todo[];
  finals: { id: string; line: number; box: "Open" | "Done" | null }[];
  waves: { wave: number; todos: string[]; line: number }[];
  /** The slices of the execution strategy, in order; empty when the plan has none. */
  slices: Slice[];
  gaps: { id: string; line: number }[];
  mustHave: { id: string; line: number }[];
  mustNotHave: { id: string; line: number }[];
  success: { gaps: string[]; todos: string[]; line: number }[];
  /** The Behavior lines of the optional `## Behavior` section; empty when the plan has none. */
  behavior: BehaviorLine[];
  /** The merged json blocks of the evidence index file; null when the file is missing or holds none. */
  evidenceIndex: { value: unknown; no: number } | { error: string; no: number } | null;
  citations: { path: string; start: number; end: number; line: number }[];
};

/** Two `Owns` entries overlap when equal, when a directory holds the other, or when a glob's text before `*` and the other's start one another. */
export function ownsEntriesOverlap(a: string, b: string): boolean {
  const x = a.replace(/^(\.\/)+/, "");
  const y = b.replace(/^(\.\/)+/, "");
  if (x.includes("*") || y.includes("*")) {
    const px = x.split("*")[0];
    const py = y.split("*")[0];
    return px.startsWith(py) || py.startsWith(px);
  }
  if (x.replace(/\/+$/, "") === y.replace(/\/+$/, "")) return true;
  return (x.endsWith("/") && y.startsWith(x)) || (y.endsWith("/") && x.startsWith(y));
}

/** The first pair of entries, one from each `Owns` list, that overlap, or null when the lists are disjoint. */
export function ownsOverlap(a: readonly string[], b: readonly string[]): [string, string] | null {
  for (const x of a) {
    for (const y of b) if (ownsEntriesOverlap(x, y)) return [x, y];
  }
  return null;
}

/** One advisory line per wave whose todos overlap in `Owns`, naming each pair and its entries. */
export function ownsOverlapLines(plan: ParsedPlan): string[] {
  const out: string[] = [];
  for (const wave of plan.waves) {
    const todos = wave.todos.map((id) => plan.todos.find((t) => t.id === id)).filter((t): t is Todo => t !== undefined && t.owns.length > 0);
    const pairs: string[] = [];
    for (let i = 0; i < todos.length; i++) {
      for (let j = i + 1; j < todos.length; j++) {
        const hit = ownsOverlap(todos[i].owns, todos[j].owns);
        if (hit) pairs.push(ownsPair(todos[i].id, todos[j].id, hit));
      }
    }
    if (pairs.length > 0) out.push(`Owns overlap in wave ${wave.wave}: ${pairs.join("; ")}`);
  }
  return out;
}

/** `T<a> and T<b> at <entry>`, naming both entries when they differ. */
function ownsPair(a: string, b: string, hit: [string, string]): string {
  return `${a} and ${b} at \`${hit[0]}\`${hit[0] === hit[1] ? "" : ` and \`${hit[1]}\``}`;
}

/**
 * The plan mode wave hint: how many todos the waves hold, how many waves, and
 * the widest one. Each pair of todos in consecutive waves with no dependency
 * between them whose `Owns` overlap is added with its shared entry, since that
 * file is what keeps them apart. It is advice and never changes a verdict.
 */
export function waveHint(plan: ParsedPlan): string {
  const count = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;
  const todos = plan.todos.filter((t) => t.id !== "T0");
  let line = `Wave hint: ${count(todos.length, "todo")} in ${count(plan.waves.length, "wave")}`;
  const widest = plan.waves.reduce<(typeof plan.waves)[number] | null>((w, x) => (w === null || x.todos.length > w.todos.length ? x : w), null);
  if (widest) line += `, the widest wave ${widest.wave} with ${count(widest.todos.length, "todo")}`;
  const byId = new Map(plan.todos.map((t) => [t.id, t]));
  // A todo reaches every todo it depends on, directly or through others.
  const reaches = (from: string, to: string): boolean => {
    const seen = new Set<string>();
    const stack = [from];
    while (stack.length > 0) {
      const id = stack.pop() as string;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const dep of byId.get(id)?.dependsOn ?? []) {
        if (dep === to) return true;
        stack.push(dep);
      }
    }
    return false;
  };
  const pairs: string[] = [];
  for (let i = 0; i + 1 < plan.waves.length; i++) {
    for (const a of plan.waves[i].todos) {
      for (const b of plan.waves[i + 1].todos) {
        const ta = byId.get(a);
        const tb = byId.get(b);
        if (!ta || !tb || ta.owns.length === 0 || tb.owns.length === 0 || reaches(b, a) || reaches(a, b)) continue;
        const hit = ownsOverlap(ta.owns, tb.owns);
        if (hit) pairs.push(ownsPair(a, b, hit));
      }
    }
  }
  if (pairs.length > 0) line += `. Shared Owns keep apart ${pairs.join("; ")}`;
  return `${line}.`;
}

/** Merged fenced json blocks of a whole sibling file, such as the evidence index or the build file. */
export function jsonBlocksOf(text: string): { value: unknown; no: number } | { error: string; no: number } | null {
  const lines = scanLines(text);
  return fencedJsonBlocks(lines, 0, lines.length);
}

function section(plan: ParsedPlan, title: string): Section | undefined {
  return plan.sections.find((s) => s.title === title);
}

type BehaviorEntry = { kind: "line"; id: string; case: string; text: string; no: number } | { kind: "exclusion"; case: string; text: string; no: number } | { kind: "other"; no: number };

/** The lines of a `## Behavior` section that are not blank and sit outside fences and HTML comments. */
function behaviorEntries(lines: Line[], s: Section): BehaviorEntry[] {
  const out: BehaviorEntry[] = [];
  let comment = false;
  for (let i = s.start; i < s.end; i++) {
    const line = lines[i];
    if (line.fenced || line.fenceMarker) continue;
    let text = line.text;
    if (comment) {
      const close = text.indexOf("-->");
      if (close === -1) continue;
      comment = false;
      text = text.slice(close + 3);
    }
    text = text.replace(/<!--.*?-->/g, "");
    const open = text.indexOf("<!--");
    if (open !== -1) {
      comment = true;
      text = text.slice(0, open);
    }
    text = text.trim();
    if (text === "") continue;
    const b = /^- (B\d+) \(([^)]*)\): (\S.*)$/.exec(text);
    const x = /^- No (\S+) case: (\S.*)$/.exec(text);
    if (b) out.push({ kind: "line", id: b[1], case: b[2], text: b[3], no: line.no });
    else if (x) out.push({ kind: "exclusion", case: x[1], text: x[2], no: line.no });
    else out.push({ kind: "other", no: line.no });
  }
  return out;
}

/** A line that starts with the word `Slice` is a slice line, so it must match SLICE_LINE. */
const SLICE_START = /^- Slice\b/;
/** `- Slice S<n> — <name>. Independent test: <test>`, with an optional `. Branch: <branch>` at the end, the branch in backticks. */
const SLICE_LINE = /^- Slice (S\d+) — (.*?)\.\s+Independent test:\s*((?:(?!\.\s+Branch:).)*?)(?:\.\s+Branch:\s*`([^`\s]+)`)?\.?$/;

export function parsePlan(text: string, evidenceText?: string): ParsedPlan {
  const lines = scanLines(text);
  const frontmatter: Record<string, string> = {};
  const frontmatterLine: Record<string, number> = {};
  let frontmatterEnd = 0;
  if (lines[0]?.text.trimEnd() === "---") {
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].text.trimEnd() === "---") {
        frontmatterEnd = i + 1;
        break;
      }
      const m = /^([A-Za-z_][A-Za-z0-9_-]*):\s*(.*)$/.exec(lines[i].text);
      if (m) {
        let value = m[2].trim();
        if (value.length >= 2 && ((value[0] === '"' && value.endsWith('"')) || (value[0] === "'" && value.endsWith("'")))) {
          value = value.slice(1, -1);
        }
        if (m[1] in frontmatter) frontmatterLine[`duplicate:${m[1]}`] = i + 1;
        frontmatter[m[1]] = value;
        frontmatterLine[m[1]] = i + 1;
      }
    }
  }
  const sections = sectionsOf(lines, 2, frontmatterEnd);

  const plan: ParsedPlan = {
    text,
    lines,
    frontmatter,
    frontmatterLine,
    frontmatterEnd,
    sections,
    todos: [],
    finals: [],
    waves: [],
    slices: [],
    gaps: [],
    mustHave: [],
    mustNotHave: [],
    success: [],
    behavior: [],
    evidenceIndex: evidenceText === undefined ? null : jsonBlocksOf(evidenceText),
    citations: [],
  };

  const behavior = section(plan, "Behavior");
  if (behavior) {
    for (const e of behaviorEntries(lines, behavior)) {
      if (e.kind === "line") plan.behavior.push({ id: e.id, case: e.case, text: e.text, line: e.no });
    }
  }

  const scope = section(plan, "Scope");
  if (scope) {
    const subs = sectionsOf(lines, 3, scope.start, scope.end);
    const ledger = subs.find((s) => s.title === "IS / GAP ledger");
    if (ledger) {
      for (const row of tableRows(lines, ledger.start, ledger.end)) {
        const m = /^G\d+$/.exec(row.cells[0] ?? "");
        if (m) plan.gaps.push({ id: m[0], line: row.no });
      }
    }
    const ids = (title: string, prefix: string) => {
      const sub = subs.find((s) => s.title === title);
      const out: { id: string; line: number }[] = [];
      if (!sub) return out;
      for (let i = sub.start; i < sub.end; i++) {
        const line = lines[i];
        if (line.fenced || line.fenceMarker || !line.text.startsWith("- ")) continue;
        const m = new RegExp(`^- (${prefix}\\d+)(?::| —)`).exec(line.text);
        out.push({ id: m ? m[1] : "", line: line.no });
      }
      return out;
    };
    plan.mustHave = ids("Must have", "MH");
    plan.mustNotHave = ids("Must NOT have", "MN");
  }

  const todos = section(plan, "Todos");
  if (todos) {
    for (const sub of sectionsOf(lines, 3, todos.start, todos.end)) {
      const m = /^(T\d+) — (.+)$/.exec(sub.title);
      if (!m) continue;
      const todo: Todo = {
        id: m[1],
        title: m[2],
        line: sub.headingLine,
        box: null,
        fields: {},
        closes: [],
        dependsOn: [],
        references: [],
        commit: false,
        strict: [],
        serves: [],
        owns: [],
      };
      let first = true;
      for (let i = sub.start; i < sub.end; i++) {
        const line = lines[i];
        if (line.fenced || line.fenceMarker || line.text.trim() === "") continue;
        if (first) {
          first = false;
          const box = /^- \[( |x)\] (Open|Done)$/.exec(line.text.trimEnd());
          if (box) {
            todo.box = box[1] === "x" && box[2] === "Done" ? "Done" : box[1] === " " && box[2] === "Open" ? "Open" : null;
            continue;
          }
        }
        const f = /^- ([A-Za-z][A-Za-z ]*?): (.*)$/.exec(line.text);
        if (f && (TODO_FIELDS as readonly string[]).includes(f[1])) todo.fields[f[1]] = f[2].trim();
        // `Serves` counts only after `Closes gap`, where a plan with Behavior lines puts it.
        else if (f && f[1] === "Serves" && "Closes gap" in todo.fields) todo.fields.Serves = f[2].trim();
        // `Owns` is optional and counts only after `References`, so a plan without it keeps its todo digests.
        else if (f && f[1] === "Owns" && "References" in todo.fields) todo.fields.Owns = f[2].trim();
      }
      const closes = todo.fields["Closes gap"] ?? "";
      todo.closes = /^none\.?$/i.test(closes) ? [] : (closes.match(/\bG\d+\b/g) ?? []);
      const deps = todo.fields["Depends on"] ?? "";
      todo.dependsOn = /^none\.?$/i.test(deps) ? [] : (deps.match(/\bT\d+\b/g) ?? []);
      todo.commit = /^yes\b/i.test(todo.fields.Commit ?? "");
      todo.references = [...(todo.fields.References ?? "").matchAll(/`([^`]+)`/g)].map((r) => r[1]);
      const strict = (todo.fields.Strict ?? "").replace(/\.$/, "").trim();
      todo.strict = /^no$/i.test(strict) ? [] : strict.split(/\s*,\s*/).filter(Boolean);
      const serves = todo.fields.Serves ?? "";
      todo.serves = /^none\.?$/i.test(serves) ? [] : (serves.match(/\bB\d+\b/g) ?? []);
      todo.owns = [...(todo.fields.Owns ?? "").matchAll(/`([^`]+)`/g)].map((r) => r[1].trim()).filter(Boolean);
      plan.todos.push(todo);
    }
  }

  const finals = section(plan, "Final verification wave");
  if (finals) {
    for (const sub of sectionsOf(lines, 3, finals.start, finals.end)) {
      const m = /^(F\d+) — /.exec(sub.title);
      if (!m) continue;
      let box: "Open" | "Done" | null = null;
      for (let i = sub.start; i < sub.end; i++) {
        if (lines[i].text.trim() === "") continue;
        const b = /^- \[( |x)\] (Open|Done)$/.exec(lines[i].text.trimEnd());
        if (b) box = b[2] as "Open" | "Done";
        break;
      }
      plan.finals.push({ id: m[1], line: sub.headingLine, box });
    }
  }

  const execution = section(plan, "Execution strategy");
  if (execution) {
    // A slice holds the wave lines after it, up to the next slice line. A slice
    // line that does not parse holds none; validateSlices reports it.
    let slice: Slice | null = null;
    for (let i = execution.start; i < execution.end; i++) {
      const line = lines[i];
      if (line.fenced || line.fenceMarker) continue;
      if (SLICE_START.test(line.text)) {
        const s = SLICE_LINE.exec(line.text.trimEnd());
        slice = s ? { id: s[1], name: s[2].trim(), test: s[3].trim(), branch: s[4] ?? null, waves: [], todos: [], line: line.no } : null;
        if (slice) plan.slices.push(slice);
        continue;
      }
      const m = /^- Wave (\d+): (.+)$/.exec(line.text);
      if (!m) continue;
      const head = m[2].split(/\s+[—(]/)[0];
      const wave = { wave: Number(m[1]), todos: head.match(/\bT\d+\b/g) ?? [], line: line.no };
      plan.waves.push(wave);
      if (slice) {
        slice.waves.push(wave.wave);
        slice.todos.push(...wave.todos);
      }
    }
  }

  const success = section(plan, "Success criteria");
  if (success) {
    for (const row of tableRows(lines, success.start, success.end)) {
      const gaps = row.cells[0]?.match(/\bG\d+\b/g) ?? [];
      if (gaps.length === 0) continue;
      plan.success.push({ gaps, todos: row.cells[1]?.match(/\bT\d+\b/g) ?? [], line: row.no });
    }
  }

  // Backticked `path:line[-line]` citations in the spec, outside fences.
  for (const s of sections) {
    for (let i = s.start - 1; i < s.end; i++) {
      const line = lines[i];
      if (!line || line.fenced || line.fenceMarker) continue;
      let last = "";
      for (const token of line.text.matchAll(/`([^`]+)`/g)) {
        const full = /^([^\s:`]+):(\d+)(?:-(\d+))?$/.exec(token[1]);
        const short = /^:(\d+)(?:-(\d+))?$/.exec(token[1]);
        if (full && /[./]/.test(full[1]) && !/^[a-z]+:\/\//i.test(token[1])) {
          last = full[1];
          plan.citations.push({ path: full[1], start: Number(full[2]), end: Number(full[3] ?? full[2]), line: line.no });
        } else if (short && last) {
          plan.citations.push({ path: last, start: Number(short[1]), end: Number(short[2] ?? short[1]), line: line.no });
        }
      }
    }
  }
  return plan;
}

/* ── path safety and file access ───────────────────────────────────────────── */

/** Resolves a repository-relative path, rejecting traversal and symlink escape. */
export function safeResolve(root: string, rel: string): { abs: string } | { error: string } {
  if (rel === "" || rel.includes("\0")) return { error: "empty or NUL path" };
  if (isAbsolute(rel) || /^[A-Za-z]:[\\/]/.test(rel)) return { error: `absolute path '${rel}'` };
  if (rel.split(/[\\/]/).some((part) => part === "..")) return { error: `path '${rel}' traverses outside the project` };
  const abs = resolve(root, rel);
  if (existsSync(abs)) {
    let realRoot: string;
    let realAbs: string;
    try {
      realRoot = realpathSync(root);
      realAbs = realpathSync(abs);
    } catch {
      return { error: `path '${rel}' is unreadable` };
    }
    if (realAbs !== realRoot && !realAbs.startsWith(realRoot + sep)) {
      return { error: `path '${rel}' resolves outside the project through a symlink` };
    }
  }
  return { abs };
}

function readBytes(abs: string): Buffer | null {
  try {
    return readFileSync(abs);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTDIR" && code !== "EISDIR") throw error;
    return null;
  }
}

/** The longest excerpt that may anchor a longer cited range instead of quoting it whole. */
export const ANCHOR_MAX_LINES = 3;
/** An anchor needs this many non-blank characters, so `}` cannot anchor anything. */
export const ANCHOR_MIN_CHARS = 10;

/** An excerpt matches when it is the whole cited range, or an anchor: one to
 * ANCHOR_MAX_LINES consecutive whole lines inside the range. Both compare after
 * trimming the ends and normalizing line endings; internal whitespace must match. */
function excerptMatches(content: string, start: number, end: number, excerpt: string): boolean {
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  if (start < 1 || end < start || end > lines.length) return false;
  const range = lines.slice(start - 1, end);
  const want = excerpt.replace(/\r\n?/g, "\n").trim();
  if (range.join("\n").trim() === want) return true;
  if (range.length <= ANCHOR_MAX_LINES) return false;
  const count = want.split("\n").length;
  if (count > ANCHOR_MAX_LINES || want.replace(/\s/g, "").length < ANCHOR_MIN_CHARS) return false;
  for (let i = 0; i + count <= range.length; i++) {
    if (
      range
        .slice(i, i + count)
        .join("\n")
        .trim() === want
    )
      return true;
  }
  return false;
}

function lineCount(content: string): number {
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines.length;
}

/* ── build-state inventory (D4) ────────────────────────────────────────────── */

/**
 * A `commit` layer is a gitlink: a submodule, or another repository nested in
 * the project. In HEAD and the index, `commit` is the commit the gitlink
 * records. In the working tree, it is the commit the checkout has checked
 * out, or null when nothing is checked out, and `changes`, present only when
 * the checkout has uncommitted changes, tells one such state from another.
 */
export type Layer = { state: "absent" } | { state: "unavailable" } | { state: "file" | "symlink"; mode: string; length: number; sha256: string } | { state: "commit"; mode: "160000"; commit: string | null; changes?: string };

export type PathRow = { path: string; head: Layer; index: Layer; worktree: Layer };
export type StateBody = { headRevision: string | null; paths: PathRow[] };

function git(root: string, args: string[], input?: string): { code: number; out: Buffer; err: string } {
  const p = spawnSync("git", args, {
    cwd: root,
    input,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_CONFIG_NOSYSTEM: "1" },
    maxBuffer: 1024 * 1024 * 1024,
  });
  return { code: p.status ?? 1, out: p.stdout ?? Buffer.alloc(0), err: p.stderr?.toString() ?? "" };
}

/** Git's variables that name one repository. A command run inside a nested checkout drops them, so it reads that checkout's own repository. */
const REPOSITORY_ENV = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_COMMON_DIR", "GIT_NAMESPACE", "GIT_PREFIX"];

function checkoutGit(dir: string, args: string[]): { code: number; out: Buffer } {
  const env: Record<string, string | undefined> = { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_CONFIG_NOSYSTEM: "1" };
  for (const name of REPOSITORY_ENV) delete env[name];
  const p = spawnSync("git", args, { cwd: dir, env, maxBuffer: 1024 * 1024 * 1024 });
  return { code: p.status ?? 1, out: p.stdout ?? Buffer.alloc(0) };
}

/** Git for the conversion check: the inherited configuration, system file included, as a wave script reads it, and the file system monitor off. */
function conversionGit(root: string, args: string[]): { code: number; out: Buffer } {
  const env: Record<string, string | undefined> = { ...process.env, GIT_OPTIONAL_LOCKS: "0" };
  for (const name of REPOSITORY_ENV) delete env[name];
  const p = spawnSync("git", ["-c", "core.fsmonitor=false", ...args], { cwd: root, env, maxBuffer: 1024 * 1024 * 1024 });
  return { code: p.status ?? 1, out: p.stdout ?? Buffer.alloc(0) };
}

const FALSE_VALUES = new Set(["false", "no", "off", "0"]);

/**
 * The conversion check: a reason to refuse a parallel wave in the checkout at
 * `root`, or null. It refuses when the git configuration holds a filter driver
 * command, a conditional include, or per-worktree configuration, when HEAD's
 * tree or the index holds a submodule, when the untracked list holds a nested
 * repository, and when a git call it needs fails. It reads no attribute, and
 * its git calls read the configuration, the index, HEAD's tree, and the
 * directory listing, never a working file's content.
 */
export function conversionRefusal(root: string): string | null {
  const config = conversionGit(root, ["config", "--list", "-z"]);
  if (config.code !== 0) return "git could not list its configuration";
  for (const entry of splitNul(config.out).map((e) => e.toString("utf8"))) {
    const cut = entry.indexOf("\n");
    const key = cut === -1 ? entry : entry.slice(0, cut);
    const value = cut === -1 ? "true" : entry.slice(cut + 1);
    const lower = key.toLowerCase();
    if (/^filter\..+\.(clean|smudge|process)$/.test(lower)) return `the git configuration holds a filter driver command, ${key}`;
    if (lower.startsWith("includeif.")) return `the git configuration holds a conditional include, ${key}`;
    if (lower === "extensions.worktreeconfig" && !FALSE_VALUES.has(value.trim().toLowerCase())) return "the git configuration turns on per-worktree configuration, extensions.worktreeConfig";
  }
  const gitlink = (out: Buffer, where: string): string | null => {
    for (const entry of splitNul(out).map((e) => e.toString("utf8"))) {
      if (entry.startsWith("160000 ")) return `${where} holds a submodule, ${entry.slice(entry.indexOf("\t") + 1)}`;
    }
    return null;
  };
  const tree = conversionGit(root, ["ls-tree", "-r", "-z", "--full-tree", "HEAD"]);
  if (tree.code !== 0) return "git could not list HEAD's tree";
  const index = conversionGit(root, ["ls-files", "--stage", "-z"]);
  if (index.code !== 0) return "git could not list the index";
  const inTree = gitlink(tree.out, "HEAD's tree") ?? gitlink(index.out, "the index");
  if (inTree) return inTree;
  const untracked = conversionGit(root, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (untracked.code !== 0) return "git could not list the untracked paths";
  // Git lists a nested repository as its directory, with a trailing slash, and never a plain file that way.
  const nested = splitNul(untracked.out)
    .map((e) => e.toString("utf8"))
    .find((p) => p.endsWith("/"));
  if (nested) return `the untracked list holds a nested repository, ${nested.slice(0, -1)}`;
  return null;
}

/** True when the directory holds a `.git` entry, as a submodule checkout or a nested repository does. */
function holdsGit(abs: string): boolean {
  return entryExists(join(abs, ".git"));
}

/** The path of a `git status --porcelain=v2 -z` record: the last field of an ordinary or unmerged entry, or what follows `? `. */
function statusPath(record: string): string {
  const fields = record[0] === "1" ? 8 : record[0] === "u" ? 10 : 1;
  let at = 0;
  for (let i = 0; i < fields; i++) at = record.indexOf(" ", at) + 1;
  return record.slice(at);
}

/** The layer of one path inside a checkout, from its bytes; a directory or any other entry has none. */
function checkoutEntry(abs: string, path: string): Record<string, unknown> {
  const st = lstatSync(abs, { throwIfNoEntry: false });
  if (st === undefined) return { state: "absent" };
  try {
    if (st.isSymbolicLink()) {
      const data = readlinkSync(abs, { encoding: "buffer" });
      return { state: "symlink", mode: "120000", length: data.length, sha256: sha256(data) };
    }
    if (st.isFile()) {
      const data = readFileSync(abs);
      return { state: "file", mode: st.mode & 0o111 ? "100755" : "100644", length: data.length, sha256: sha256(data) };
    }
  } catch {
    throw new UnsupportedState(`cannot read ${path} in a nested checkout`);
  }
  return { state: st.isDirectory() ? "directory" : "other" };
}

/**
 * The working-tree layer of a gitlink path that is a directory, or of a
 * nested repository. With no `.git` entry, the submodule is not checked out:
 * an empty directory has `commit: null`. Otherwise `commit` is the checkout's
 * HEAD. When `git status --porcelain=v2 -z --untracked-files=all
 * --ignore-submodules=none --no-renames` in the checkout prints any record
 * other than a `#` header, `changes` is the SHA-256 of the canonical JSON of
 * `[{record, worktree}]`, in git's order, where `worktree` is the layer of the
 * record's path in the checkout. Read-only. Throws UnsupportedState when the
 * checkout cannot be read.
 */
export function checkoutLayer(root: string, path: string): Layer {
  const abs = join(root, path);
  if (!holdsGit(abs)) {
    let entries: string[];
    try {
      entries = readdirSync(abs);
    } catch {
      throw new UnsupportedState(`${path} is a gitlink but not a readable directory`);
    }
    if (entries.length > 0) throw new UnsupportedState(`${path} is a gitlink directory that holds files but no checkout`);
    return { state: "commit", mode: "160000", commit: null };
  }
  const top = checkoutGit(abs, ["rev-parse", "--show-toplevel"]);
  let own = false;
  try {
    own = top.code === 0 && realpathSync(top.out.toString().trim()) === realpathSync(abs);
  } catch {
    own = false;
  }
  if (!own) throw new UnsupportedState(`git cannot read the checkout at ${path}`);
  const head = checkoutGit(abs, ["rev-parse", "--verify", "-q", "HEAD"]);
  if (head.code !== 0) throw new UnsupportedState(`the checkout at ${path} has no commit checked out`);
  const commit = head.out.toString().trim();
  const status = checkoutGit(abs, ["status", "--porcelain=v2", "-z", "--untracked-files=all", "--ignore-submodules=none", "--no-renames"]);
  if (status.code !== 0) throw new UnsupportedState(`git status failed in the checkout at ${path}`);
  const records = splitNul(status.out)
    .map((r) => r.toString("utf8"))
    .filter((r) => !r.startsWith("#"));
  if (records.length === 0) return { state: "commit", mode: "160000", commit };
  const entries = records.map((record) => ({ record, worktree: checkoutEntry(join(abs, statusPath(record)), `${path}/${statusPath(record)}`) }));
  return { state: "commit", mode: "160000", commit, changes: sha256(canonicalJson(entries)) };
}

export function isGitRoot(root: string): boolean {
  const p = git(root, ["rev-parse", "--show-toplevel"]);
  return p.code === 0 && realpathSync(p.out.toString().trim()) === realpathSync(root);
}

/**
 * True when git ignores the plan's spec: the project root is a git repository
 * and `git check-ignore -q -- <spec>` exits 0 there. Git never reports a
 * tracked file as ignored, so a tracked spec is not ignored, whatever the
 * ignore rules say. Outside git, and on any other exit code, it is false.
 * Read-only.
 */
export function planIgnored(root: string, planRel: string): boolean {
  if (!isGitRoot(root)) return false;
  return git(root, ["check-ignore", "-q", "--", planRel]).code === 0;
}

/** A walk through more links than this is a loop. */
const MAX_LINKS = 40;

/**
 * Walks a project path one component at a time and replaces each component
 * that `linkAt` reports as a link by its target: relative to the link's
 * directory, or absolute under `root`. An absolute target must start with the
 * root's own components; the walk then takes its remaining components in
 * order, so a `..` after a link steps up from the link's target. Returns the
 * link-free path and the links met, each at its own link-free path. A target
 * outside the project, a `..` above the root, or more than 40 links, gives null. `linkAt` takes a project-relative path and
 * returns its link text, or null when it is no link. When `canStepUp` is
 * given, a `..` may cancel a component only when it returns true for that
 * component's path and the link whose target text gave the component, or
 * null when the walked path itself gave it; otherwise the walk gives null.
 * Pure.
 */
export function resolveLinks(path: string, linkAt: (p: string) => string | null, root: string, canStepUp?: (component: string, from: string | null) => boolean): { real: string; links: string[] } | null {
  type Part = { name: string; from: string | null };
  const done: Part[] = [];
  const joined = (parts: Part[]): string => parts.map((p) => p.name).join("/");
  let pending: Part[] = path.split("/").map((name) => ({ name, from: null }));
  const links: string[] = [];
  let hops = 0;
  while (pending.length > 0) {
    const part = pending.shift() as Part;
    if (part.name === "" || part.name === ".") continue;
    if (part.name === "..") {
      if (done.length === 0) return null;
      const top = done[done.length - 1];
      if (canStepUp && !canStepUp(joined(done), top.from)) return null;
      done.pop();
      continue;
    }
    const at = joined([...done, part]);
    const target = linkAt(at);
    if (target === null) {
      done.push(part);
      continue;
    }
    if (++hops > MAX_LINKS) return null;
    if (!links.includes(at)) links.push(at);
    const given = (names: string[]): Part[] => names.map((name) => ({ name, from: at }));
    if (isAbsolute(target)) {
      // Keep the target's own components: `..` after a link must step up from
      // the link's target, which only the walk knows.
      const split = (p: string): string[] => p.split(sep === "/" ? "/" : /[\\/]/).filter((c) => c !== "" && c !== ".");
      const base = split(resolve(root));
      const parts = split(target);
      if (base.some((c, i) => parts[i] !== c)) return null;
      done.length = 0;
      pending = [...given(parts.slice(base.length)), ...pending];
    } else pending = [...given(target.split("/")), ...pending];
  }
  return { real: joined(done), links };
}

/** A `linkAt` for `resolveLinks` that reads the live links under `root`. Read-only. */
function liveLinkAt(root: string): (p: string) => string | null {
  return (p) => {
    const abs = join(root, p);
    return lstatSync(abs, { throwIfNoEntry: false })?.isSymbolicLink() ? readlinkSync(abs, "utf8") : null;
  };
}

/**
 * The cited sources git ignores: each `source` citation path of the evidence
 * index and each gate record `sources` path that `safeResolve` accepts,
 * resolved through the live links. Each link on the way, and the regular file
 * the path reaches at its real path, is listed when `git check-ignore -q`
 * exits 0 for it. Sorted and unique; empty outside git and for a missing or
 * malformed file. Read-only.
 */
export function citedSources(root: string, planRel: string): string[] {
  if (!isGitRoot(root)) return [];
  const files = planFiles(planRel);
  const textOf = (rel: string): string | null => {
    const safe = safeResolve(root, rel);
    return "error" in safe ? null : (readBytes(safe.abs)?.toString("utf8") ?? null);
  };
  const cited = new Set<string>();
  const indexText = textOf(files.evidenceIndex);
  const index = indexText === null ? null : jsonBlocksOf(indexText);
  if (index && "value" in index && isObject(index.value) && Array.isArray(index.value.citations)) {
    for (const c of index.value.citations) if (isObject(c) && c.kind === "source" && typeof c.path === "string") cited.add(c.path);
  }
  const gateText = textOf(files.gateRecord);
  let gate: unknown = null;
  try {
    gate = gateText === null ? null : JSON.parse(gateText);
  } catch {
    gate = null;
  }
  if (isObject(gate) && Array.isArray(gate.sources)) {
    for (const s of gate.sources) if (isObject(s) && typeof s.path === "string") cited.add(s.path);
  }
  const linkAt = liveLinkAt(root);
  const asked = new Map<string, boolean>();
  const ignoredPath = (p: string): boolean => {
    if (!asked.has(p)) asked.set(p, git(root, ["check-ignore", "-q", "--", p]).code === 0);
    return asked.get(p) as boolean;
  };
  const out = new Set<string>();
  for (const path of cited) {
    if ("error" in safeResolve(root, path)) continue;
    const walked = resolveLinks(path, linkAt, root);
    if (walked === null) continue;
    for (const link of walked.links) if (ignoredPath(link)) out.add(link);
    let file = false;
    try {
      file = lstatSync(join(root, walked.real)).isFile();
    } catch {
      file = false;
    }
    if (file && ignoredPath(walked.real)) out.add(walked.real);
  }
  return [...out].sort(byteCompare);
}

/** The line `--todo` prints under the branch when git ignores the plan directory. */
const PLAN_IGNORED_LINE = "Plan directory: ignored by git. Leave it out of every commit.";

function splitNul(buf: Buffer): Buffer[] {
  const out: Buffer[] = [];
  let start = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0) {
      if (i > start) out.push(buf.subarray(start, i));
      start = i + 1;
    }
  }
  if (start < buf.length) out.push(buf.subarray(start));
  return out;
}

function walkInclude(root: string, rel: string, found: Set<string>): void {
  const abs = join(root, rel);
  let st: Stats;
  try {
    st = lstatSync(abs);
  } catch {
    found.add(rel);
    return;
  }
  // A nested checkout is one entry, recorded by its commit, never walked.
  if (!st.isDirectory() || (rel !== "" && holdsGit(abs))) {
    found.add(rel);
    return;
  }
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    const child = `${rel}/${entry.name}`;
    if (entry.isDirectory()) walkInclude(root, child, found);
    else found.add(child);
  }
}

function walkAll(root: string, rel: string, found: Set<string>): void {
  const abs = rel === "" ? root : join(root, rel);
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    if (rel === "" && entry.name === ".git") continue;
    const child = rel === "" ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory() && !holdsGit(join(abs, entry.name))) walkAll(root, child, found);
    else found.add(child);
  }
}

/**
 * Reads HEAD, index, and working-tree layers for the union of tracked, staged,
 * non-ignored untracked, carried, and explicitly included paths. Read-only:
 * uses `git ls-tree`, `git ls-files`, and `git cat-file --batch`, which apply
 * no filters or text conversion. A gitlink, and a nested repository that git
 * lists as untracked, is one path with `commit` layers; its files are not
 * walked.
 */
export function inventoryState(root: string, options: { carry?: string[]; include?: string[] } = {}): { body: StateBody; blobs: Map<string, Buffer>; git: boolean } {
  const blobs = new Map<string, Buffer>();
  const put = (data: Buffer, mode: string): Layer => {
    const digest = sha256(data);
    blobs.set(digest, data);
    return { state: mode === "120000" ? "symlink" : "file", mode, length: data.length, sha256: digest };
  };
  const inGit = isGitRoot(root);
  const head = new Map<string, [string, string]>();
  const index = new Map<string, [string, string]>();
  const extra = new Set<string>(options.carry ?? []);
  let headRevision: string | null = null;
  const objects = new Map<string, Buffer>();
  const gitlinks = new Set<string>();

  if (inGit) {
    const rev = git(root, ["rev-parse", "--verify", "-q", "HEAD"]);
    headRevision = rev.code === 0 ? rev.out.toString().trim() : null;
    if (headRevision) {
      for (const row of splitNul(git(root, ["ls-tree", "-r", "-z", "--full-tree", "HEAD"]).out)) {
        const tab = row.indexOf(9);
        const [mode, kind, oid] = row.subarray(0, tab).toString().split(" ");
        const path = row.subarray(tab + 1).toString("utf8");
        head.set(path, [mode, oid]);
        // A gitlink's commit lives in the submodule's repository, not in this one.
        if (kind === "commit") gitlinks.add(path);
        else if (kind === "blob") objects.set(oid, Buffer.alloc(0));
        else throw new UnsupportedState(`HEAD entry ${path} is a ${kind}`);
      }
    }
    for (const row of splitNul(git(root, ["ls-files", "--stage", "-z"]).out)) {
      const tab = row.indexOf(9);
      const [mode, oid, stage] = row.subarray(0, tab).toString().split(" ");
      const path = row.subarray(tab + 1).toString("utf8");
      if (stage !== "0") throw new UnsupportedState(`index entry ${path} is unmerged (stage ${stage})`);
      index.set(path, [mode, oid]);
      if (mode === "160000") gitlinks.add(path);
      else objects.set(oid, Buffer.alloc(0));
    }
    if (objects.size > 0) {
      const oids = [...objects.keys()];
      const batch = git(root, ["cat-file", "--batch"], `${oids.join("\n")}\n`).out;
      let pos = 0;
      for (const oid of oids) {
        const nl = batch.indexOf(10, pos);
        const header = batch.subarray(pos, nl).toString().split(" ");
        if (header.length !== 3 || header[0] !== oid || header[1] !== "blob") {
          throw new Error(`git cat-file returned an unexpected header for ${oid}`);
        }
        const size = Number(header[2]);
        objects.set(oid, Buffer.from(batch.subarray(nl + 1, nl + 1 + size)));
        pos = nl + 1 + size + 1;
      }
    }
    // Git lists a nested repository it does not track as `<path>/`.
    for (const p of splitNul(git(root, ["ls-files", "--others", "--exclude-standard", "-z"]).out)) {
      extra.add(p.toString("utf8").replace(/\/$/, ""));
    }
  } else {
    walkAll(root, "", extra);
  }
  for (const inc of options.include ?? []) walkInclude(root, inc, extra);

  const all = new Set<string>([...head.keys(), ...index.keys(), ...extra]);
  const paths = [...all].sort(byteCompare);
  const rows: PathRow[] = [];
  for (const path of paths) {
    const parts = path.split("/");
    if (isAbsolute(path) || parts.includes("..") || parts[0] === ".git") {
      throw new UnsupportedState(`path escapes the project or enters .git: ${path}`);
    }
    const abs = join(root, path);
    let worktree: Layer;
    let st: Stats;
    try {
      st = lstatSync(abs);
    } catch {
      st = null;
    }
    if (st === null) worktree = { state: "absent" };
    else if (st.isSymbolicLink()) worktree = put(Buffer.from(readlinkSync(abs, { encoding: "buffer" })), "120000");
    else if (st.isFile()) worktree = put(readFileSync(abs), st.mode & 0o111 ? "100755" : "100644");
    else if (st.isDirectory() && (gitlinks.has(path) || holdsGit(abs))) worktree = checkoutLayer(root, path);
    else if (st.isDirectory()) throw new UnsupportedState(`${path} is a directory where a file entry is recorded`);
    else throw new UnsupportedState(`${path} is not a regular file or symlink`);
    const layer = (map: Map<string, [string, string]>): Layer => {
      if (!inGit) return { state: "unavailable" };
      const entry = map.get(path);
      if (!entry) return { state: "absent" };
      if (entry[0] === "160000") return { state: "commit", mode: "160000", commit: entry[1] };
      return put(objects.get(entry[1]) as Buffer, entry[0]);
    };
    rows.push({ path, head: layer(head), index: layer(index), worktree });
  }
  return { body: { headRevision, paths: rows }, blobs, git: inGit };
}

/**
 * State identity used for receipt-chain equality. The plan's working-tree
 * bytes are replaced by its canonical spec digest, and declared report
 * payloads are excluded, so progress and report appends are not drift.
 */
export function stateDigest(body: StateBody, planRel: string, readBlob: (digest: string) => Buffer, reports: string[] = []): string {
  const skip = new Set(reports);
  const entries: unknown[] = [];
  for (const row of body.paths) {
    if (skip.has(row.path)) continue;
    if (row.path === planRel && row.worktree.state === "file") {
      const spec = canonicalSpecDigest(readBlob(row.worktree.sha256).toString("utf8"));
      entries.push({ ...row, worktree: { state: "plan", specDigest: spec } });
    } else entries.push(row);
  }
  return sha256(canonicalJson({ headRevision: body.headRevision, paths: entries }));
}

export type Manifest = {
  schemaVersion: number;
  kind: string;
  runId: string;
  repository: unknown;
  baseRevision: string | null;
  headRevision: string | null;
  approvedSpecDigest: string;
  plan: { path: string; sha256: string; specDigest: string };
  administrative: { plan: string; reports: string[] };
  includes?: string[];
  stateDigest: string;
  paths: PathRow[];
  producer?: { name?: string; sha256?: string };
};

/** Reads and fully verifies a snapshot directory. Throws UnreadableInput when
 * it is missing and Error when it is corrupt. */
export function verifySnapshot(dir: string): { manifest: Manifest; manifestSha256: string } {
  const raw = readBytes(join(dir, "manifest.json"));
  if (raw === null) throw new UnreadableInput(`snapshot manifest is missing: ${dir}`);
  let manifest: Manifest;
  try {
    manifest = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new Error("snapshot manifest is not valid JSON");
  }
  if (manifest.schemaVersion !== 1 || manifest.kind !== "silly-skills.build-state" || !Array.isArray(manifest.paths)) {
    throw new Error("snapshot manifest has an unknown schema");
  }
  const cache = new Map<string, Buffer>();
  const readBlob = (digest: string): Buffer => {
    if (!/^[0-9a-f]{64}$/.test(digest)) throw new Error(`invalid object name ${digest}`);
    const cached = cache.get(digest);
    if (cached) return cached;
    const data = readBytes(join(dir, "objects", digest));
    if (data === null) throw new Error(`snapshot object ${digest} is missing`);
    if (sha256(data) !== digest) throw new Error(`snapshot object ${digest} is corrupt`);
    cache.set(digest, data);
    return data;
  };
  for (const row of manifest.paths) {
    for (const layer of [row.head, row.index, row.worktree]) {
      if (layer.state === "file" || layer.state === "symlink") {
        const data = readBlob(layer.sha256);
        if (data.length !== layer.length) throw new Error(`snapshot object for ${row.path} has the wrong length`);
      }
    }
  }
  const recomputed = stateDigest(manifest, manifest.administrative?.plan ?? "", readBlob, manifest.administrative?.reports ?? []);
  if (recomputed !== manifest.stateDigest) throw new Error("snapshot stateDigest does not match its paths");
  return { manifest, manifestSha256: sha256(raw) };
}

export function readSnapshotBlob(dir: string, digest: string): Buffer {
  const data = readFileSync(join(dir, "objects", digest));
  if (sha256(data) !== digest) throw new Error(`snapshot object ${digest} is corrupt`);
  return data;
}

/**
 * The bytes a snapshot stands for at a path inside a nested checkout, which
 * it records only as the checkout's `commit` layer: the current bytes while
 * the checkout's layer still equals the recorded one, or else the bytes of the
 * recorded commit when the checkout had no changes then. Null when neither
 * holds, or when no recorded checkout holds the path. `layers` caches each
 * checkout's current layer. Read-only.
 */
export function checkoutBytes(root: string, rows: Map<string, PathRow>, path: string, layers = new Map<string, Layer | null>()): Buffer | null {
  const parts = path.split("/");
  for (let n = parts.length - 1; n >= 1; n--) {
    const top = parts.slice(0, n).join("/");
    const recorded = rows.get(top)?.worktree;
    if (recorded === undefined) continue;
    if (recorded.state !== "commit" || recorded.commit === null) return null;
    if (!layers.has(top)) {
      let now: Layer | null;
      try {
        now = checkoutLayer(root, top);
      } catch {
        now = null;
      }
      layers.set(top, now);
    }
    const now = layers.get(top) ?? null;
    if (now !== null && canonicalJson(now) === canonicalJson(recorded)) {
      const safe = safeResolve(root, path);
      return "error" in safe ? null : readBytes(safe.abs);
    }
    if (recorded.changes !== undefined || now?.state !== "commit" || now.commit === null) return null;
    const blob = checkoutGit(join(root, top), ["cat-file", "blob", `${recorded.commit}:${parts.slice(n).join("/")}`]);
    return blob.code === 0 ? blob.out : null;
  }
  return null;
}

let captureScriptDigest: string | null | undefined;

/**
 * The digest of plan-builder's capture-build-state script installed beside this
 * skill, as a capture records it in `producer.sha256`, or null when it is
 * missing. Read-only.
 */
function captureDigest(): string | null {
  if (captureScriptDigest === undefined) {
    const bytes = readBytes(fileURLToPath(new URL("../../plan-builder/scripts/capture-build-state.ts", import.meta.url)));
    captureScriptDigest = bytes === null ? null : sha256(bytes);
  }
  return captureScriptDigest;
}

/**
 * What one snapshot supplies at a cited path, step 1 of the rule on
 * `citedSourceReader`: the bytes of the `file` row the path reaches, by its
 * own row or through the snapshot's `symlink` rows, never the live links, or
 * else by the checkout rule of `checkoutBytes`. `read` gives null when the
 * snapshot does not supply the path, as when its walk is not proven, and
 * `{ bytes: null }` when a checkout it records holds the path it reaches but
 * cannot supply its bytes: the checkout rule then decides. `way` holds each
 * link the walk met and the path it reached. Read-only.
 */
function snapshotSource(root: string, snap: { manifest: Manifest; dir: string }): { rows: Map<string, PathRow>; read: (path: string) => { bytes: Buffer | null; way: string[] } | null } {
  const rows = new Map(snap.manifest.paths.map((r) => [r.path, r]));
  // A path the snapshot has no row for may lie inside a submodule, which it records by commit.
  const layers = new Map<string, Layer | null>();
  const linkAt = (p: string): string | null => {
    const w = rows.get(p)?.worktree;
    return w?.state === "symlink" ? readSnapshotBlob(snap.dir, w.sha256).toString("utf8") : null;
  };
  /** True when the nearest recorded parent of `path` is a checkout, which records the path by its commit. */
  const inCheckout = (path: string): boolean => {
    const parts = path.split("/");
    for (let n = parts.length - 1; n >= 1; n--) {
      const row = rows.get(parts.slice(0, n).join("/"));
      if (row) return row.worktree.state === "commit";
    }
    return false;
  };
  // A component a `..` cancels must be shown, by this snapshot alone, to be
  // no link it missed; see `citedSourceReader`. The working tree never shows
  // it: a link the snapshot missed may be a directory now.
  const complete = captureDigest() !== null && snap.manifest.producer?.sha256 === captureDigest();
  const includes = (snap.manifest.includes ?? []).map((inc) => inc.replace(/\/+$/, "")).filter((inc) => inc !== "");
  const canStepUp = (component: string): boolean => {
    const own = rows.get(component);
    // A directory has no row of its own, except a checkout.
    if (own) return own.worktree.state === "commit";
    if (inCheckout(component)) return false;
    if (complete) return true;
    if (includes.some((inc) => component === inc || component.startsWith(`${inc}/`))) return true;
    return snap.manifest.paths.some((r) => r.path.startsWith(`${component}/`) && (r.head.state !== "absent" || r.index.state !== "absent"));
  };
  const read = (path: string): { bytes: Buffer | null; way: string[] } | null => {
    const own = rows.get(path)?.worktree;
    if (own?.state === "file") return { bytes: readSnapshotBlob(snap.dir, own.sha256), way: [path] };
    const walked = resolveLinks(path, linkAt, root, canStepUp);
    if (walked === null) return null;
    const { real } = walked;
    const way = [...walked.links, real];
    const row = rows.get(real);
    if (row) return row.worktree.state === "file" ? { bytes: readSnapshotBlob(snap.dir, row.worktree.sha256), way } : null;
    return inCheckout(real) ? { bytes: checkoutBytes(root, rows, real, layers), way } : null;
  };
  return { rows, read };
}

type Snapshot = { manifest: Manifest; dir: string };

/**
 * The one rule resume applies to a cited path, a gate record source or a
 * source citation, against the reference snapshot (the baseline, or the last
 * amend receipt's after snapshot) and the receipt snapshots after it, in order.
 *
 * 1. A snapshot proves a walk when it walks the path through its own `symlink`
 *    rows to a `file` row, or into a checkout it records, and each `..` cancels
 *    a component the snapshot itself shows is no link it missed: the capture
 *    beside this skill wrote it (`producer.sha256`), since that capture records
 *    each link on a cited path's live walk; or one of its includes lies at or
 *    above the component; or a tracked or staged row lies under it. A component
 *    with a row of its own cancels only as a recorded checkout, and none inside
 *    one cancels. The working tree and today's ignore rules never prove a walk,
 *    so a link that became a directory proves nothing about the old walk.
 * 2. The reference decides a walk it proves, even when a checkout cannot supply
 *    the bytes.
 * 3. Held: the reference has a row at the path, at a link or the file of the
 *    walk below, or above one of them. Such a chain is held in part, and only a
 *    new round's amend receipt, whose snapshot becomes the reference, clears it.
 * 4. Otherwise the first later snapshot that proves a walk decides: its bytes,
 *    when the reference holds none of that walk, whether a new include or git
 *    took the file in; else the source does not match.
 * 5. With none, the working tree supplies the bytes only when `citedSources`
 *    lists each link on the live walk and the file it reaches, and the
 *    reference holds none of them. `fromTree` keeps such reads, which match the
 *    approval only as drift that a recovery receipt takes in.
 *
 * Null means the source does not match. Read-only.
 */
function citedSourceReader(root: string, reference: Snapshot, later: Snapshot[], cited: () => Set<string>): { read: SourceReader; fromTree: Map<string, Buffer> } {
  const [own, ...after] = [reference, ...later].map((snap) => snapshotSource(root, snap));
  const held = (p: string): boolean => p.split("/").some((_, n, parts) => own.rows.has(parts.slice(0, n + 1).join("/")));
  const fromTree = new Map<string, Buffer>();
  const read: SourceReader = (path) => {
    const first = own.read(path);
    if (first !== null) return first.bytes;
    for (const s of after) {
      const got = s.read(path);
      if (got !== null) return [path, ...got.way].some(held) ? null : got.bytes;
    }
    const known = fromTree.get(path);
    if (known) return known;
    const live = "error" in safeResolve(root, path) ? null : resolveLinks(path, liveLinkAt(root), root);
    if (live === null || [path, ...live.links, live.real].some(held)) return null;
    const listed = cited();
    if (![...live.links, live.real].every((p) => listed.has(p))) return null;
    const bytes = readBytes(join(root, live.real));
    if (bytes !== null) fromTree.set(path, bytes);
    return bytes;
  };
  return { read, fromTree };
}

/** Resolves a snapshot location recorded in a Build record. */
export function resolveSnapshot(root: string, location: string, inGit: boolean): string {
  if (isAbsolute(location)) return location;
  if (inGit) {
    const p = git(root, ["rev-parse", "--git-path", location]);
    if (p.code === 0) return resolve(root, p.out.toString().trim());
  }
  return resolve(root, location);
}

function layerEqual(a: Layer | undefined, b: Layer | undefined): boolean {
  return canonicalJson(a ?? { state: "absent" }) === canonicalJson(b ?? { state: "absent" });
}

export function diffStates(a: StateBody, b: StateBody, ignore: string[] = []): string[] {
  const ra = new Map(a.paths.map((r) => [r.path, r]));
  const rb = new Map(b.paths.map((r) => [r.path, r]));
  const skip = new Set(ignore);
  const out: string[] = [];
  if (a.headRevision !== b.headRevision) out.push(`HEAD ${a.headRevision ?? "none"} → ${b.headRevision ?? "none"}`);
  for (const path of [...new Set([...ra.keys(), ...rb.keys()])].sort(byteCompare)) {
    if (skip.has(path)) continue;
    for (const layer of ["head", "index", "worktree"] as const) {
      if (!layerEqual(ra.get(path)?.[layer], rb.get(path)?.[layer])) out.push(`${path} [${layer}]`);
    }
  }
  return out;
}

/**
 * The paths `after` takes in late: each one with a `file` or `symlink`
 * working-tree row in `after` and no row in `before` that lies at or under an
 * `after.includes` entry `before.includes` lacks. Such a row records a file
 * the snapshot newly includes, not a change. Pure.
 */
export function lateIncluded(before: Manifest, after: Manifest): Set<string> {
  const had = new Set((before.includes ?? []).map((inc) => inc.replace(/\/+$/, "")));
  const fresh = (after.includes ?? []).map((inc) => inc.replace(/\/+$/, "")).filter((inc) => inc !== "" && !had.has(inc));
  const out = new Set<string>();
  if (fresh.length === 0) return out;
  const known = new Set(before.paths.map((row) => row.path));
  for (const row of after.paths) {
    if (known.has(row.path) || (row.worktree.state !== "file" && row.worktree.state !== "symlink")) continue;
    if (fresh.some((inc) => row.path === inc || row.path.startsWith(`${inc}/`))) out.add(row.path);
  }
  return out;
}

/* ── validation ────────────────────────────────────────────────────────────── */

type Context = {
  file: string;
  root: string;
  files: PlanFiles;
  errors: Finding[];
  /** Review gaps: they decide the expected verdict. */
  gaps: string[];
  /** Soft-cap and vague-word findings, reported under `gaps` but never part of a verdict. */
  capGaps: string[];
};

function err(ctx: Context, code: string, line: number, message: string): void {
  ctx.errors.push({ code, file: ctx.file, line, message });
}

/** The same context, attributing findings to another plan file. */
function inFile(ctx: Context, file: string): Context {
  return { ...ctx, file };
}

/** Applies a two-tier cap: a soft-cap gap past `soft`, a FIELD_CAP error past `hard`. */
function capCheck(ctx: Context, line: number, label: string, text: string, cap: Cap): void {
  const size = cap.unit === "words" ? proseWords(text) : text.length;
  if (size > cap.hard) {
    err(ctx, "FIELD_CAP", line, `${label} is ${size} ${cap.unit}; the hard cap is ${cap.hard} (aim for ${cap.soft})`);
  } else if (size > cap.soft) {
    ctx.capGaps.push(`soft cap: ${ctx.file}:${line} ${label} is ${size} ${cap.unit} (soft cap ${cap.soft})`);
  }
}

/** The line directly under the spec's H1, which names the four sibling files. */
function linksLine(stem: string): string {
  return `Files: [Evidence index](${stem}${SIBLINGS.evidenceIndex}) · [Reviews](${stem}${SIBLINGS.reviews}) · [Gate record](${stem}${SIBLINGS.gateRecord}) · [Build](${stem}${SIBLINGS.build})`;
}

/** The links line directly under the H1 that names the four sibling files. */
function validateLinksLine(ctx: Context, plan: ParsedPlan): void {
  const lines = plan.lines;
  const h1 = lines.findIndex((l, i) => i >= plan.frontmatterEnd && !l.fenced && !l.fenceMarker && /^# /.test(l.text));
  const want = linksLine(ctx.files.stem);
  if (h1 === -1) {
    err(ctx, "PLAN_FILES", 1, "the plan has no '# <title>' heading");
    return;
  }
  const next = lines.slice(h1 + 1).find((l) => l.text.trim() !== "");
  if (!next || next.text.trim() !== want) {
    err(ctx, "PLAN_FILES", next?.no ?? lines[h1].no, `the line under the H1 must be exactly: ${want}`);
  }
}

/** The two-tier caps on the spec's own prose. Drafts are exempt: they are still being written. */
function validateCaps(ctx: Context, plan: ParsedPlan): void {
  const lines = plan.lines;
  for (const todo of plan.todos) {
    const fieldLine = (name: string) => lines.find((l, i) => i >= todo.line && !l.fenced && l.text.startsWith(`- ${name}: `))?.no ?? todo.line;
    for (const [field, cap] of [
      ["Do", CAPS.todoDo],
      ["Must not", CAPS.todoMustNot],
      ["Acceptance", CAPS.todoAcceptance],
      ["QA scenario", CAPS.todoQa],
    ] as const) {
      const value = todo.fields[field];
      if (value) capCheck(ctx, fieldLine(field), `${todo.id} ${field}`, value, cap);
    }
  }
  const bullets = (from: number, to: number) => lines.slice(from, to).filter((l) => !l.fenced && !l.fenceMarker && l.text.startsWith("- "));
  const tldr = section(plan, "TL;DR");
  if (tldr) for (const b of bullets(tldr.start, tldr.end)) capCheck(ctx, b.no, "TL;DR bullet", b.text.slice(2), CAPS.tldrBullet);
  // A Behavior line has the caps of a Must have bullet.
  for (const b of plan.behavior) capCheck(ctx, b.line, `Behavior ${b.id}`, b.text, CAPS.requirement);
  const scope = section(plan, "Scope");
  if (scope) {
    const subs = sectionsOf(lines, 3, scope.start, scope.end);
    for (const title of ["Must have", "Must NOT have"]) {
      const sub = subs.find((s) => s.title === title);
      if (!sub) continue;
      for (const b of bullets(sub.start, sub.end)) {
        capCheck(ctx, b.no, `${/^- (M[HN]\d+)/.exec(b.text)?.[1] ?? title} bullet`, b.text.replace(/^- M[HN]\d+(:| —)\s*/, ""), CAPS.requirement);
      }
    }
    const ledger = subs.find((s) => s.title === "IS / GAP ledger");
    if (ledger) {
      for (const row of tableBodyRows(lines, ledger.start, ledger.end)) {
        for (const i of [1, 2]) if (row.cells[i]) capCheck(ctx, row.no, `${row.cells[0]} ledger cell ${i + 1}`, row.cells[i], CAPS.ledgerCell);
      }
    }
  }
  const success = section(plan, "Success criteria");
  if (success) {
    for (const row of tableBodyRows(lines, success.start, success.end)) {
      if (row.cells[2]) capCheck(ctx, row.no, `Success criteria ${row.cells[0]} cell 3`, row.cells[2], CAPS.proofCell);
    }
  }
}

function validateStructure(ctx: Context, plan: ParsedPlan): void {
  const fm = plan.frontmatter;
  if (plan.frontmatterEnd === 0) {
    err(ctx, "FRONTMATTER", 1, "plan must start with a '---' frontmatter block");
    return;
  }
  validateLinksLine(ctx, plan);
  for (const key of Object.keys(plan.frontmatterLine)) {
    if (key.startsWith("duplicate:")) err(ctx, "FRONTMATTER", plan.frontmatterLine[key], `duplicate key '${key.slice(10)}'`);
  }
  for (const key of FRONTMATTER_KEYS) {
    if (!(key in fm)) err(ctx, "FRONTMATTER", 1, `missing frontmatter key '${key}'`);
  }
  for (const key of Object.keys(fm)) {
    if (!(FRONTMATTER_KEYS as readonly string[]).includes(key)) {
      err(ctx, "FRONTMATTER", plan.frontmatterLine[key], `unknown frontmatter key '${key}'`);
    }
  }
  for (const [key, re] of Object.entries(FRONTMATTER_PATTERNS)) {
    if (key in fm && !re.test(fm[key])) err(ctx, "FRONTMATTER", plan.frontmatterLine[key], `invalid value '${fm[key]}' for '${key}'`);
  }

  const titles = plan.sections.map((s) => s.title);
  const expected = [...SECTIONS];
  let at = 0;
  for (const s of plan.sections) {
    // Optional; validateBehavior checks where it sits.
    if (s.title === "Behavior") continue;
    if (!(SECTIONS as readonly string[]).includes(s.title)) {
      const moved: Record<string, string> = { Review: ctx.files.reviews, "Result review": ctx.files.reviews, Build: ctx.files.build };
      err(ctx, "SECTION", s.headingLine, moved[s.title] ? `'## ${s.title}' belongs in ${moved[s.title]}, not in the spec` : `unknown top-level section '${s.title}'`);
      continue;
    }
    const idx = expected.indexOf(s.title as (typeof SECTIONS)[number]);
    if (idx < at) err(ctx, "SECTION", s.headingLine, `section '${s.title}' is out of order`);
    at = Math.max(at, idx + 1);
  }
  for (const title of SECTIONS) {
    if (!titles.includes(title)) err(ctx, "SECTION", 1, `missing section '## ${title}'`);
    else if (titles.filter((t) => t === title).length > 1) err(ctx, "SECTION", 1, `section '## ${title}' appears more than once`);
  }

  const scope = section(plan, "Scope");
  if (scope) {
    const subs = sectionsOf(plan.lines, 3, scope.start, scope.end).map((s) => s.title);
    for (const title of SCOPE_SUBSECTIONS) {
      if (!subs.includes(title)) err(ctx, "SECTION", scope.headingLine, `Scope is missing '### ${title}'`);
    }
    const inline = sectionsOf(plan.lines, 3, scope.start, scope.end).find((s) => s.title === "Evidence index");
    if (inline) err(ctx, "SECTION", inline.headingLine, `'### Evidence index' belongs in ${ctx.files.evidenceIndex}, not in the spec`);
  }
  const status = fm.status;
  const seen = new Set<string>();
  for (const [list, prefix] of [
    [plan.mustHave, "MH"],
    [plan.mustNotHave, "MN"],
  ] as const) {
    for (const item of list) {
      if (item.id === "") err(ctx, "REQUIREMENT_ID", item.line, `bullet has no ${prefix}<n> identifier`);
      else if (seen.has(item.id)) err(ctx, "REQUIREMENT_ID", item.line, `duplicate identifier ${item.id}`);
      seen.add(item.id);
    }
  }
  const gapIds = new Set<string>();
  for (const gap of plan.gaps) {
    if (gapIds.has(gap.id)) err(ctx, "GAP_MAP", gap.line, `duplicate gap ${gap.id}`);
    gapIds.add(gap.id);
  }

  const questions = section(plan, "Questions");
  if (questions) {
    const subs = sectionsOf(plan.lines, 3, questions.start, questions.end);
    const product = subs.findIndex((s) => s.title === "Product");
    const technical = subs.findIndex((s) => s.title === "Technical");
    if (product === -1 || technical === -1 || product > technical) {
      err(ctx, "QUESTIONS", questions.headingLine, "Questions needs '### Product' before '### Technical'");
    }
    for (const sub of subs.filter((s) => s.title === "Product" || s.title === "Technical")) {
      const bullets = plan.lines.slice(sub.start, sub.end).filter((l) => !l.fenced && l.text.startsWith("- "));
      if (bullets.length === 0) err(ctx, "QUESTIONS", sub.headingLine, `'### ${sub.title}' is empty`);
    }
  }
  validateBehavior(ctx, plan);

  if (status === "draft") return;
  validateCaps(ctx, plan);

  for (const line of plan.lines) {
    if (!line.fenced && !line.fenceMarker && /^<!-- todo: .* -->\s*$/.test(line.text)) {
      err(ctx, "PLACEHOLDER", line.no, "a skeleton placeholder is still in the plan; fill the slot or remove the line");
    }
  }

  const design = section(plan, "Design");
  if (design) {
    const body = plan.lines.slice(design.start, design.end);
    const mermaidStart = body.findIndex((l) => l.fenceMarker && l.fenceInfo === "mermaid");
    const omitted = body.some((l) => !l.fenced && l.text.startsWith("Diagram: omitted —"));
    if (mermaidStart !== -1) {
      const firstCode = body.slice(mermaidStart + 1).find((l) => l.text.trim() !== "");
      if (!firstCode || !/^\s*(flowchart|sequenceDiagram|stateDiagram)/.test(firstCode.text)) {
        err(ctx, "DESIGN", design.headingLine, "mermaid diagram must start with flowchart, sequenceDiagram, or stateDiagram");
      }
    } else if (!omitted) {
      err(ctx, "DESIGN", design.headingLine, "Design needs a mermaid block or 'Diagram: omitted — <reason>'");
    }
  }
  validateOpenDesign(ctx, plan);

  // Todos.
  const todoIds = new Set<string>();
  if (plan.todos.length === 0) err(ctx, "TODO", section(plan, "Todos")?.headingLine ?? 1, "no todos found");
  if (plan.todos.length > 0 && plan.todos[0].id !== "T0") err(ctx, "TODO", plan.todos[0].line, "T0 must be the first todo");
  for (const todo of plan.todos) {
    if (todoIds.has(todo.id)) err(ctx, "TODO", todo.line, `duplicate todo ${todo.id}`);
    todoIds.add(todo.id);
    if (todo.box === null) err(ctx, "TODO", todo.line, `${todo.id} must start with '- [ ] Open' or '- [x] Done'`);
    for (const field of TODO_FIELDS) {
      if (!todo.fields[field]) err(ctx, "TODO", todo.line, `${todo.id} is missing '- ${field}:'`);
    }
    for (const area of todo.strict) {
      if (!(STRICT_AREAS as readonly string[]).includes(area)) {
        err(ctx, "TODO", todo.line, `${todo.id} names unknown strict area '${area}'; use no, or ${STRICT_AREAS.join(", ")}`);
      }
    }
    for (const gap of todo.closes) {
      if (!gapIds.has(gap)) err(ctx, "GAP_MAP", todo.line, `${todo.id} closes unknown gap ${gap}`);
    }
    if (todo.id !== "T0" && todo.closes.length === 0) err(ctx, "GAP_MAP", todo.line, `${todo.id} closes no gap`);
  }
  for (const gap of gapIds) {
    if (!plan.todos.some((t) => t.id !== "T0" && t.closes.includes(gap))) {
      err(ctx, "GAP_MAP", plan.gaps.find((g) => g.id === gap)?.line ?? 1, `gap ${gap} is not closed by any todo`);
    }
  }
  for (const todo of plan.todos) {
    for (const dep of todo.dependsOn) {
      if (!todoIds.has(dep)) err(ctx, "DEPENDENCY", todo.line, `${todo.id} depends on missing producer ${dep}`);
      if (dep === todo.id) err(ctx, "DEPENDENCY", todo.line, `${todo.id} depends on itself`);
    }
  }
  const cycle = findCycle(plan.todos);
  if (cycle) err(ctx, "DEPENDENCY", 1, `dependency cycle: ${cycle.join(" → ")}`);

  // Waves.
  const waveOf = new Map<string, number>([["T0", 0]]);
  let lastWave = 0;
  for (const wave of plan.waves) {
    if (wave.wave !== lastWave + 1) err(ctx, "WAVE", wave.line, `Wave ${wave.wave} is out of sequence`);
    lastWave = wave.wave;
    for (const id of wave.todos) {
      if (id === "T0") err(ctx, "WAVE", wave.line, "T0 runs alone before wave 1");
      else if (waveOf.has(id)) err(ctx, "WAVE", wave.line, `${id} appears in more than one wave`);
      else if (!todoIds.has(id)) err(ctx, "WAVE", wave.line, `wave lists unknown todo ${id}`);
      waveOf.set(id, wave.wave);
    }
  }
  for (const todo of plan.todos) {
    if (!waveOf.has(todo.id)) {
      err(ctx, "WAVE", todo.line, `${todo.id} is not placed in any wave`);
      continue;
    }
    for (const dep of todo.dependsOn) {
      const a = waveOf.get(todo.id) as number;
      const b = waveOf.get(dep);
      if (b === undefined) continue;
      if (b === a) err(ctx, "WAVE", todo.line, `${todo.id} depends on ${dep} in the same wave`);
      else if (b > a) err(ctx, "WAVE", todo.line, `${todo.id} depends on ${dep}, which runs in a later wave`);
    }
  }
  validateSlices(ctx, plan);

  // Final wave.
  const finalIds = plan.finals.map((f) => f.id);
  for (const [i, id] of ["F1", "F2", "F3", "F4"].entries()) {
    if (finalIds[i] !== id) {
      err(ctx, "FINAL_WAVE", section(plan, "Final verification wave")?.headingLine ?? 1, `final wave must list F1–F4 in order; expected ${id} at position ${i + 1}`);
      break;
    }
  }
  for (const final of plan.finals) {
    if (final.box === null) err(ctx, "FINAL_WAVE", final.line, `${final.id} must start with '- [ ] Open' or '- [x] Done'`);
  }
  if (fm.ui === "yes") {
    const finals = section(plan, "Final verification wave");
    const subs = finals ? sectionsOf(plan.lines, 3, finals.start, finals.end) : [];
    if (subs.length === 0 || subs[subs.length - 1].title !== "Automated UI QA") {
      err(ctx, "FINAL_WAVE", finals?.headingLine ?? 1, "ui: yes requires '### Automated UI QA' as the last gate");
    }
  }

  // Success criteria map.
  const listed = new Set<string>();
  for (const row of plan.success) {
    for (const gap of row.gaps) {
      listed.add(gap);
      if (!gapIds.has(gap)) err(ctx, "SUCCESS_MAP", row.line, `success row names unknown gap ${gap}`);
      for (const id of row.todos) {
        const todo = plan.todos.find((t) => t.id === id);
        if (!todo) err(ctx, "SUCCESS_MAP", row.line, `success row names unknown todo ${id}`);
      }
      if (row.todos.length > 0 && !row.todos.some((id) => plan.todos.find((t) => t.id === id)?.closes.includes(gap))) {
        err(ctx, "SUCCESS_MAP", row.line, `none of ${row.todos.join(", ")} closes ${gap}`);
      }
    }
  }
  for (const gap of gapIds) {
    if (!listed.has(gap)) err(ctx, "SUCCESS_MAP", section(plan, "Success criteria")?.headingLine ?? 1, `gap ${gap} has no success criteria row`);
  }
}

/**
 * A spec that mentions OpenDesign outside a fence names its project in
 * `## Design` → `### OpenDesign`: the id, a home-relative folder, and a
 * `/projects/<id>` link with no session-only part.
 */
function validateOpenDesign(ctx: Context, plan: ParsedPlan): void {
  const mention = plan.lines.find((l) => !l.fenced && !l.fenceMarker && /\bopen-?design\b/i.test(l.text));
  if (!mention) return;
  const design = section(plan, "Design");
  const block = design && sectionsOf(plan.lines, 3, design.start, design.end).find((s) => s.title === "OpenDesign");
  if (!block) {
    err(ctx, "OPENDESIGN", design?.headingLine ?? mention.no, "the plan mentions OpenDesign, so '## Design' needs a '### OpenDesign' block");
    return;
  }
  const field = (name: string) => plan.lines.slice(block.start, block.end).find((l) => !l.fenced && l.text.startsWith(`- ${name}:`));
  const project = field("Project");
  const folder = field("Folder");
  const link = field("Link");
  for (const [name, line] of [
    ["Project", project],
    ["Folder", folder],
    ["Link", link],
  ] as const) {
    if (!line) err(ctx, "OPENDESIGN", block.headingLine, `'### OpenDesign' is missing '- ${name}:'`);
  }
  const id = project && /`([^`\s]+)`/.exec(project.text)?.[1];
  if (project && !id) err(ctx, "OPENDESIGN", project.no, "'- Project:' needs the OpenDesign project id in backticks");
  if (folder) {
    const path = folder.text.slice("- Folder:".length).trim().replace(/^`|`$/g, "");
    if (!path.startsWith("~/")) err(ctx, "OPENDESIGN", folder.no, "'- Folder:' must be relative to the home directory and start with '~/'");
  }
  if (link) {
    const url = /https?:\/\/[^\s<>`]+/.exec(link.text)?.[0];
    if (!url) err(ctx, "OPENDESIGN", link.no, "'- Link:' needs an http or https URL");
    else if (/\/conversations\//.test(url)) err(ctx, "OPENDESIGN", link.no, "'- Link:' must not carry a session-only '/conversations/' part");
    else if (id && !url.replace(/\/$/, "").endsWith(`/projects/${id}`)) {
      err(ctx, "OPENDESIGN", link.no, `'- Link:' must end in '/projects/${id}'`);
    }
  }
}

const EXTENSION_RE = new RegExp(`\\.(${FILE_EXTENSIONS.join("|")})$`);

/** A word without its wrapping backticks, quotes, and brackets, its trailing punctuation, and a trailing line number. */
function bareWord(raw: string): string {
  let word = raw;
  for (let prev = ""; prev !== word; ) {
    prev = word;
    word = word
      .replace(/^[`'"‘“([{<]+/, "")
      .replace(/[`'"’”)\]}>.,;:!?]+$/, "")
      .replace(/:\d+(?:-\d+)?$/, "");
  }
  return word;
}

/**
 * The words of a Behavior or exclusion line that name a file. A URL is skipped.
 * A word is a file path when it starts with `./`, `../`, or `~/`; when it
 * contains `/` and ends with a dot, one letter, and up to four more letters or
 * digits; or when it has no `/` and ends with a dot and a FILE_EXTENSIONS entry.
 */
export function filePathWords(text: string): string[] {
  return text
    .split(/\s+/)
    .map(bareWord)
    .filter((w) => w !== "" && !/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(w))
    .filter((w) => /^(\.\.?|~)\//.test(w) || (w.includes("/") ? /\.[A-Za-z][A-Za-z0-9]{0,4}$/.test(w) : EXTENSION_RE.test(w)));
}

/** The VAGUE_WORDS a line uses, each once, in lower case. */
function vagueWords(text: string): string[] {
  return [...new Set(text.split(/\s+/).map((w) => bareWord(w).toLowerCase()))].filter((w) => (VAGUE_WORDS as readonly string[]).includes(w));
}

/** True when `Given`, `when`, and `then` appear in that order, as whole words in any case. */
function givenWhenThen(text: string): boolean {
  let at = 0;
  for (const word of ["given", "when", "then"]) {
    const m = new RegExp(`\\b${word}\\b`, "i").exec(text.slice(at));
    if (!m) return false;
    at += m.index + word.length;
  }
  return true;
}

/**
 * The optional `## Behavior` section and the `Serves` field that ties todos to
 * its lines. A plan without the section skips every rule here. The grammar
 * holds at every status; coverage and `Serves` hold from `planned` on.
 */
function validateBehavior(ctx: Context, plan: ParsedPlan): void {
  const found = plan.sections.filter((s) => s.title === "Behavior");
  if (found.length === 0) return;
  const [s] = found;
  if (plan.sections[plan.sections.indexOf(s) - 1]?.title !== "TL;DR") {
    err(ctx, "BEHAVIOR", s.headingLine, "'## Behavior' must come directly after '## TL;DR'");
  }
  for (const extra of found.slice(1)) err(ctx, "BEHAVIOR", extra.headingLine, "section '## Behavior' appears more than once");
  const entries = behaviorEntries(plan.lines, s);
  const seen = new Set<string>();
  let next = 1;
  for (const e of entries) {
    if (e.kind === "other") {
      err(ctx, "BEHAVIOR", e.no, "a Behavior section line must be '- B<n> (<case>): Given ..., when ..., then ...' or '- No <case> case: <reason>'");
      continue;
    }
    const label = e.kind === "line" ? `Behavior ${e.id}` : `the 'No ${e.case} case' line`;
    if (!(BEHAVIOR_CASES as readonly string[]).includes(e.case)) {
      err(ctx, "BEHAVIOR", e.no, `${label} has unknown case '${e.case}'; use ${BEHAVIOR_CASES.join(", ")}`);
    }
    if (e.kind === "line") {
      if (seen.has(e.id)) err(ctx, "BEHAVIOR", e.no, `duplicate Behavior line ${e.id}`);
      else if (e.id !== `B${next}`) err(ctx, "BEHAVIOR", e.no, `Behavior ${e.id} is out of sequence; ids count up from B1, so expected B${next}`);
      seen.add(e.id);
      next = Number(e.id.slice(1)) + 1;
      if (!givenWhenThen(e.text)) err(ctx, "BEHAVIOR", e.no, `Behavior ${e.id} needs 'Given', 'when', and 'then' in that order`);
      // Advice, like a soft cap: listed under gaps, never part of a verdict.
      for (const word of vagueWords(e.text)) ctx.capGaps.push(`vague word '${word}' in ${e.id}`);
    }
    for (const path of filePathWords(e.text)) {
      err(ctx, "BEHAVIOR", e.no, `${label} names the file path '${path}'; say what a user or an operator sees`);
    }
  }
  if (plan.frontmatter.status === "draft") return;

  const lines = entries.filter((e): e is Extract<BehaviorEntry, { kind: "line" }> => e.kind === "line");
  const exclusions = entries.filter((e): e is Extract<BehaviorEntry, { kind: "exclusion" }> => e.kind === "exclusion");
  if (!lines.some((l) => l.case === "primary")) err(ctx, "BEHAVIOR", s.headingLine, "Behavior needs a primary line");
  for (const c of BEHAVIOR_CASES.filter((k) => k !== "primary")) {
    if (!lines.some((l) => l.case === c) && !exclusions.some((x) => x.case === c)) {
      err(ctx, "BEHAVIOR", s.headingLine, `Behavior has no ${c} line and no '- No ${c} case: <reason>' line`);
    }
  }
  const ids = new Set(lines.map((l) => l.id));
  const served = new Set<string>();
  for (const todo of plan.todos) {
    if (todo.id === "T0") continue;
    const value = todo.fields.Serves;
    if (value === undefined) {
      err(ctx, "BEHAVIOR", todo.line, `${todo.id} is missing '- Serves:' after '- Closes gap:'; write none or the Behavior ids it serves`);
      continue;
    }
    if (todo.serves.length === 0 && !/^none\.?$/i.test(value)) {
      err(ctx, "BEHAVIOR", todo.line, `${todo.id} Serves names no Behavior id; write none or ids such as B1`);
    }
    for (const id of todo.serves) {
      if (ids.has(id)) served.add(id);
      else err(ctx, "BEHAVIOR", todo.line, `${todo.id} serves unknown Behavior line ${id}`);
    }
  }
  for (const l of lines) {
    if (!served.has(l.id)) err(ctx, "BEHAVIOR", l.no, `Behavior ${l.id} is not served by any todo`);
  }
}

/**
 * Slice lines in the execution strategy, from `planned` on. A plan without a
 * slice line skips every rule here. Slices group waves; they change neither
 * the order of todos nor nextTodo.
 */
function validateSlices(ctx: Context, plan: ParsedPlan): void {
  const execution = section(plan, "Execution strategy");
  if (!execution) return;
  const starts = plan.lines.slice(execution.start, execution.end).filter((l) => !l.fenced && !l.fenceMarker && SLICE_START.test(l.text));
  if (starts.length === 0) return;
  for (const l of starts) {
    if (!plan.slices.some((s) => s.line === l.no)) {
      err(ctx, "SLICE", l.no, "a slice line must be '- Slice S<n> — <name>. Independent test: <test>', with an optional '. Branch: `<branch>`' at the end");
    }
  }
  const firstWave = plan.waves[0];
  if (firstWave && firstWave.line < starts[0].no) {
    err(ctx, "SLICE", starts[0].no, `the first slice line must come before Wave ${firstWave.wave}, so every wave is in a slice`);
  }
  const seen = new Set<string>();
  let next = 1;
  for (const s of plan.slices) {
    if (seen.has(s.id)) err(ctx, "SLICE", s.line, `duplicate slice ${s.id}`);
    else if (s.id !== `S${next}`) err(ctx, "SLICE", s.line, `Slice ${s.id} is out of sequence; ids count up from S1, so expected S${next}`);
    seen.add(s.id);
    next = Number(s.id.slice(1)) + 1;
    if (s.name === "") err(ctx, "SLICE", s.line, `Slice ${s.id} needs a name`);
    if (s.test === "") err(ctx, "SLICE", s.line, `Slice ${s.id} needs an independent test`);
    if (s.waves.length === 0) err(ctx, "SLICE", s.line, `Slice ${s.id} has no wave`);
    if (s.todos.length > MAX_SLICE_TODOS) {
      err(ctx, "SLICE_SIZE", s.line, `Slice ${s.id} holds ${s.todos.length} todos; a slice holds at most ${MAX_SLICE_TODOS}, so split it`);
    }
  }
}

/** The most todos one slice may hold, so one review round can cover it. */
const MAX_SLICE_TODOS = 12;

/** The most bytes a spec and its evidence index may hold together, so every round can read them. */
const MAX_PLAN_BYTES = 125 * 1024;

/**
 * The slice a review round covers now: walking T0 and then the waves in
 * order, the slice of the first todo without a Done box, with T0 counting as
 * S1, or the last slice when every todo is Done. Null for a plan without slices.
 */
export function planScope(plan: ParsedPlan): string | null {
  if (plan.slices.length === 0) return null;
  const last = plan.slices[plan.slices.length - 1].id;
  const done = (id: string): boolean => plan.todos.find((t) => t.id === id)?.box === "Done";
  if (plan.todos.some((t) => t.id === "T0") && !done("T0")) return plan.slices[0].id;
  for (const wave of plan.waves) {
    for (const id of wave.todos) {
      if (id === "T0" || !plan.todos.some((t) => t.id === id) || done(id)) continue;
      return sliceOf(plan, id)?.id ?? last;
    }
  }
  return last;
}

/**
 * The slice a todo or gate belongs to for review, as planScope counts it: T0
 * in the first slice, a final gate or a todo outside every slice in the last.
 * Only for a plan with slices.
 */
function slicePosition(plan: ParsedPlan, id: string): string {
  if (id === "T0") return plan.slices[0].id;
  return sliceOf(plan, id)?.id ?? plan.slices[plan.slices.length - 1].id;
}

/** The slice that holds a todo; undefined for T0, a final gate, or a plan without slices. */
function sliceOf(plan: ParsedPlan, id: string): Slice | undefined {
  return plan.slices.find((s) => s.todos.includes(id));
}

/** The slice whose last todo is `id`: that todo runs the slice's independent test. */
function sliceEndingAt(plan: ParsedPlan, id: string): Slice | undefined {
  return plan.slices.find((s) => s.todos[s.todos.length - 1] === id);
}

function findCycle(todos: Todo[]): string[] | null {
  const deps = new Map(todos.map((t) => [t.id, t.dependsOn]));
  const state = new Map<string, number>();
  const stack: string[] = [];
  const visit = (id: string): string[] | null => {
    if (state.get(id) === 2) return null;
    if (state.get(id) === 1) return [...stack.slice(stack.indexOf(id)), id];
    state.set(id, 1);
    stack.push(id);
    for (const dep of deps.get(id) ?? []) {
      if (!deps.has(dep)) continue;
      const found = visit(dep);
      if (found) return found;
    }
    stack.pop();
    state.set(id, 2);
    return null;
  };
  for (const todo of todos) {
    const found = visit(todo.id);
    if (found) return found;
  }
  return null;
}

type Citation = Record<string, unknown> & { id: string; kind: string };

type SourceReader = (path: string) => Buffer | null;

/** Checks the Evidence index. `reader` supplies the bytes the citations must
 * match: the current files, or the baseline snapshot on resume. */
function validateEvidenceIndex(mainCtx: Context, plan: ParsedPlan, reader: SourceReader, options: { planned: "strict" | "lenient" }): Map<string, Citation> {
  const citations = new Map<string, Citation>();
  const index = plan.evidenceIndex;
  const status = plan.frontmatter.status;
  // Findings about the index itself point into the evidence file; a backticked
  // citation that no entry covers points into the spec.
  const ctx = inFile(mainCtx, mainCtx.files.evidenceIndex);
  if (index === null) {
    err(ctx, "PLAN_FILES", 1, `${mainCtx.files.evidenceIndex} is missing or holds no fenced json block`);
    return citations;
  }
  if ("error" in index) {
    err(ctx, "EVIDENCE_INDEX", index.no, `Evidence index is not valid JSON: ${index.error}`);
    return citations;
  }
  const value = index.value;
  const line = index.no;
  if (!isObject(value)) {
    err(ctx, "EVIDENCE_INDEX", line, "Evidence index must be a JSON object");
    return citations;
  }
  if (value.schemaVersion === 1) {
    err(ctx, "FORMAT_1", line, FORMAT_1_MESSAGE);
    return citations;
  }
  if (value.schemaVersion !== SCHEMA_VERSION) {
    err(ctx, "EVIDENCE_INDEX", line, `unknown Evidence index schemaVersion ${String(value.schemaVersion)}`);
    return citations;
  }
  for (const key of ["citations", "coverage", "frontier", "flows", "baseline"]) {
    if (!(key in value)) err(ctx, "EVIDENCE_INDEX", line, `Evidence index is missing '${key}'`);
  }
  const todoIds = new Set(plan.todos.map((t) => t.id));
  const requirementIds = new Set([...plan.mustHave, ...plan.mustNotHave].map((r) => r.id));
  for (const raw of Array.isArray(value.citations) ? value.citations : []) {
    if (!isObject(raw) || typeof raw.id !== "string" || typeof raw.kind !== "string") {
      err(ctx, "CITATION", line, "each citation needs a string id and kind");
      continue;
    }
    const c = raw as Citation;
    if (citations.has(c.id)) err(ctx, "CITATION", line, `duplicate citation id ${c.id}`);
    citations.set(c.id, c);
    if (c.kind === "source") {
      const path = str(c.path);
      const start = Number(c.startLine);
      const end = Number(c.endLine);
      const safe = safeResolve(ctx.root, path);
      if ("error" in safe) {
        err(ctx, "PATH", line, `citation ${c.id}: ${safe.error}`);
        continue;
      }
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) {
        err(ctx, "CITATION", line, `citation ${c.id} has an invalid line range`);
        continue;
      }
      if (!/^[0-9a-f]{64}$/.test(str(c.sha256))) {
        err(ctx, "CITATION", line, `citation ${c.id} has no sha256; run stamp-evidence.ts to fill it`);
        continue;
      }
      const bytes = reader(path);
      if (bytes === null) {
        err(ctx, "CITATION", line, `citation ${c.id}: source ${path} is missing or unreadable`);
        continue;
      }
      const content = bytes.toString("utf8");
      if (end > lineCount(content)) err(ctx, "CITATION", line, `citation ${c.id}: ${path} has no line ${end}`);
      else if (typeof c.excerpt === "string" && !excerptMatches(content, start, end, c.excerpt)) {
        err(ctx, "EXCERPT", line, `citation ${c.id}: excerpt does not match ${path}:${start}-${end}`);
      }
      if (sha256(bytes) !== c.sha256) {
        err(ctx, "CITATION_DRIFT", line, `citation ${c.id}: ${path} changed since it was cited (sha256 differs)`);
      }
    } else if (c.kind === "planned") {
      const path = str(c.path);
      const safe = safeResolve(ctx.root, path);
      if ("error" in safe) err(ctx, "PATH", line, `citation ${c.id}: ${safe.error}`);
      if (!todoIds.has(str(c.createdBy))) err(ctx, "CITATION", line, `planned citation ${c.id} names unknown producer '${str(c.createdBy)}'`);
      if (options.planned === "strict" && !("error" in safe) && reader(path) !== null) {
        err(ctx, "PLANNED_EXISTS", line, `planned citation ${c.id}: ${path} already exists; cite and read it as a source`);
      }
    } else if (c.kind === "external") {
      if (!/^https?:\/\//.test(str(c.url))) err(ctx, "CITATION", line, `external citation ${c.id} needs an http(s) url`);
      for (const key of ["version", "accessed", "excerpt", "obligation"]) {
        if (!str(c[key]) && !Array.isArray(c[key])) err(ctx, "CITATION", line, `external citation ${c.id} is missing '${key}'`);
      }
    } else if (c.kind !== "self") {
      err(ctx, "CITATION", line, `citation ${c.id} has unknown kind '${c.kind}'`);
    }
  }

  // Every backticked path:line reference must sit inside an indexed source citation.
  const sources = [...citations.values()].filter((c) => c.kind === "source" || c.kind === "planned");
  for (const ref of plan.citations) {
    const covered = sources.some((c) => str(c.path) === ref.path && (c.kind === "planned" || (Number(c.startLine) <= ref.start && ref.end <= Number(c.endLine))));
    if (!covered) err(mainCtx, "UNINDEXED_CITATION", ref.line, `\`${ref.path}:${ref.start}${ref.end !== ref.start ? `-${ref.end}` : ""}\` has no Evidence index citation covering it`);
  }

  for (const raw of Array.isArray(value.coverage) ? value.coverage : []) {
    if (!isObject(raw) || typeof raw.id !== "string") {
      err(ctx, "COVERAGE", line, "each coverage row needs a string id");
      continue;
    }
    const state = str(raw.state);
    if (!["inspected", "excluded", "pending"].includes(state)) err(ctx, "COVERAGE", line, `coverage ${raw.id} has invalid state '${state}'`);
    for (const key of ["paths", "citationIds"]) {
      if (!Array.isArray(raw[key])) err(ctx, "COVERAGE", line, `coverage ${raw.id} needs a '${key}' array`);
    }
    if (state === "excluded" && !str(raw.reason)) err(ctx, "COVERAGE", line, `coverage ${raw.id} is excluded without a boundary reason`);
    if (state === "inspected" && strArray(raw.citationIds).length === 0) err(ctx, "COVERAGE", line, `coverage ${raw.id} is inspected but cites no evidence`);
    for (const id of strArray(raw.citationIds)) {
      if (!citations.has(id)) err(ctx, "COVERAGE", line, `coverage ${raw.id} cites unknown citation ${id}`);
    }
    if (state === "pending" && status !== "draft") err(ctx, "COVERAGE", line, `coverage ${raw.id} is still pending in a ${status} plan`);
  }
  const frontier = Array.isArray(value.frontier) ? value.frontier : [];
  for (const item of frontier) {
    if (!isObject(item) || !str(item.reason) || !str(item.nextAction)) {
      err(ctx, "FRONTIER", line, "each frontier item needs 'reason' and 'nextAction'");
    }
  }
  if (frontier.length > 0 && status !== "draft") {
    err(ctx, "FRONTIER", line, `investigation frontier has ${frontier.length} open item(s); a ${status} plan needs an empty frontier`);
  }
  const flows = Array.isArray(value.flows) ? value.flows : [];
  const flowIds = new Set<string>();
  for (const raw of flows) {
    if (!isObject(raw) || typeof raw.id !== "string") {
      err(ctx, "FLOW", line, "each flow needs a string id");
      continue;
    }
    if (flowIds.has(raw.id)) err(ctx, "FLOW", line, `duplicate flow ${raw.id}`);
    flowIds.add(raw.id);
    for (const key of ["entry", "startingState", "recovery", "counterexample"]) {
      if (!str(raw[key])) err(ctx, "FLOW", line, `flow ${raw.id} is missing '${key}'`);
    }
    if (strArray(raw.effects).length === 0) err(ctx, "FLOW", line, `flow ${raw.id} needs ordered 'effects'`);
    for (const id of strArray(raw.requirementIds)) {
      if (!requirementIds.has(id)) err(ctx, "FLOW", line, `flow ${raw.id} names unknown requirement ${id}`);
    }
    for (const id of strArray(raw.todoIds)) {
      if (!todoIds.has(id)) err(ctx, "FLOW", line, `flow ${raw.id} names unknown todo ${id}`);
    }
    for (const id of strArray(raw.evidenceIds)) {
      if (!citations.has(id)) err(ctx, "FLOW", line, `flow ${raw.id} names unknown citation ${id}`);
    }
  }
  if (flows.length === 0 && !str(value.noRuntimeFlowReason)) {
    err(ctx, "FLOW", line, "an empty flows list needs 'noRuntimeFlowReason'");
  }
  const baseline = value.baseline;
  if (!isObject(baseline)) err(ctx, "BASELINE", line, "baseline must be an object");
  else {
    if (!str(baseline.revision) && baseline.nonGit !== true) err(ctx, "BASELINE", line, "baseline needs a revision or nonGit: true");
    if (!Array.isArray(baseline.dirty)) err(ctx, "BASELINE", line, "baseline needs a 'dirty' array");
    const checks = Array.isArray(baseline.checks) ? baseline.checks : null;
    if (!checks) err(ctx, "BASELINE", line, "baseline needs a 'checks' array");
    for (const check of checks ?? []) {
      if (!isObject(check) || !str(check.command) || typeof check.exit !== "number" || !str(check.result)) {
        err(ctx, "BASELINE", line, "each baseline check needs command, numeric exit, and result");
      }
    }
  }
  return citations;
}

export function evidenceFlows(plan: ParsedPlan): string[] {
  const index = plan.evidenceIndex;
  if (!index || "error" in index || !isObject(index.value) || !Array.isArray(index.value.flows)) return [];
  return index.value.flows
    .filter(isObject)
    .map((f) => str(f.id))
    .filter(Boolean);
}

/** One `behavior:B<n>` review target per Behavior line; none for a plan without the section. */
function behaviorTargets(plan: ParsedPlan): string[] {
  return [...new Set(plan.behavior.map((b) => `behavior:${b.id}`))];
}

/** One `slice:S<n>` review target per slice; none for a plan without slices. */
function sliceTargets(plan: ParsedPlan): string[] {
  return [...new Set(plan.slices.map((s) => `slice:${s.id}`))];
}

/**
 * What a review round covers: the todos, slices, and final gates whose targets
 * it must hold. No scope is the whole plan. Scope S<k> holds S<k>'s todos (and
 * T0 when k is 1), `slice:S<k>`, and the final gates only when S<k> is the last slice.
 */
function scopeParts(plan: ParsedPlan, scope?: string | null): { todos: Todo[]; slices: string[]; finals: boolean } {
  if (!scope) return { todos: plan.todos, slices: sliceTargets(plan), finals: true };
  const slice = plan.slices.find((s) => s.id === scope);
  const first = plan.slices[0]?.id === scope;
  const last = plan.slices[plan.slices.length - 1]?.id === scope;
  const todos = plan.todos.filter((t) => (t.id === "T0" ? first : (slice?.todos.includes(t.id) ?? false)));
  return { todos, slices: [`slice:${scope}`], finals: last };
}

/** One todo's review targets: its start, acceptance, QA, and each dependency. */
function todoTargets(todo: Todo): string[] {
  return [`${todo.id}.start`, `${todo.id}.acceptance`, `${todo.id}.qa`, ...todo.dependsOn.map((d) => `dep:${todo.id}:${d}`)];
}

/** The review targets a gate record must cover: the whole plan, or one slice and the shared text when `scope` names it. */
export function requiredTargets(plan: ParsedPlan, citations: Map<string, Citation>, scope?: string | null): string[] {
  const parts = scopeParts(plan, scope);
  const out: string[] = [];
  for (const r of [...plan.mustHave, ...plan.mustNotHave]) if (r.id) out.push(r.id);
  out.push(...behaviorTargets(plan));
  for (const todo of parts.todos) out.push(...todoTargets(todo));
  out.push(...parts.slices);
  if (parts.finals) for (const final of plan.finals) out.push(`${final.id}.acceptance`);
  for (const flow of evidenceFlows(plan)) out.push(`flow:${flow}`);
  for (const c of citations.values()) if (c.kind === "external") out.push(`contract:${c.id}`);
  for (const letter of CHECK_LETTERS) out.push(`check:${letter}`);
  return out;
}

type Round = { number: number; start: number; end: number; headingLine: number };

/**
 * The review record of a plan: the reviews file's `## Review` section, its
 * rounds (newest first by convention; the highest number is the latest,
 * wherever it sits), and the gate record file, which holds the latest round's
 * gate record alone.
 */
export type ReviewBundle = {
  lines: Line[];
  review: Section | undefined;
  rounds: Round[];
  latest: Round | null;
  record: Record<string, unknown> | null;
  recordError: string | null;
};

export function loadReview(reviewsText: string | null, gateText: string | null): ReviewBundle {
  const lines = reviewsText === null ? [] : scanLines(reviewsText);
  const review = sectionsOf(lines, 2).find((s) => s.title === "Review");
  const rounds = review
    ? sectionsOf(lines, 3, review.start, review.end)
        .map((s) => {
          const m = /^Round (\d+)$/.exec(s.title);
          return m ? { number: Number(m[1]), start: s.start, end: s.end, headingLine: s.headingLine } : null;
        })
        .filter((r): r is Round => r !== null)
    : [];
  const latest = rounds.reduce<Round | null>((best, r) => (best === null || r.number > best.number ? r : best), null);
  let record: Record<string, unknown> | null = null;
  let recordError: string | null = null;
  if (gateText === null) recordError = "the gate record file is missing";
  else {
    try {
      const value = JSON.parse(gateText);
      if (isObject(value)) record = value;
      else recordError = "the gate record must be a JSON object";
    } catch (error) {
      recordError = `the gate record is not valid JSON: ${(error as Error).message}`;
    }
  }
  return { lines, review, rounds, latest, record, recordError };
}

type ReviewOutcome = {
  expected: Verdict | null;
  recorded: Verdict | null;
  digest: string | null;
  sources: Record<string, string | null>;
  eligible: boolean;
};

function validateReview(mainCtx: Context, plan: ParsedPlan, bundle: ReviewBundle, citations: Map<string, Citation>, currentDigest: string, reader: SourceReader): ReviewOutcome {
  const outcome: ReviewOutcome = { expected: null, recorded: null, digest: null, sources: {}, eligible: false };
  // Gate record findings point into the gate record file; rendered-round findings into the reviews file.
  const ctx = inFile(mainCtx, mainCtx.files.gateRecord);
  const rctx = inFile(mainCtx, mainCtx.files.reviews);
  const latest = bundle.latest;
  if (!bundle.review || !latest) {
    err(rctx, "GATE_RECORD", bundle.review?.headingLine ?? 1, `no '### Round <n>' under '## Review' in ${mainCtx.files.reviews}`);
    return outcome;
  }
  if (!bundle.record) {
    err(ctx, "GATE_RECORD", 1, bundle.recordError ?? "missing gate record");
    return outcome;
  }
  const g = bundle.record;
  const line = 1;
  outcome.digest = sha256(canonicalJson(g));
  for (const key of ["schemaVersion", "round", "planDigest", "repository", "sources", "obligations", "flows", "checks", "blockers", "verdict"]) {
    if (!(key in g)) err(ctx, "GATE_RECORD", line, `gate record is missing '${key}'`);
  }
  if (g.schemaVersion === 1) err(ctx, "FORMAT_1", line, FORMAT_1_MESSAGE);
  else if (g.schemaVersion !== SCHEMA_VERSION) err(ctx, "GATE_RECORD", line, `unknown gate record schemaVersion ${String(g.schemaVersion)}`);
  if (g.round !== latest.number) err(ctx, "GATE_RECORD", line, `gate record round ${String(g.round)} does not match the latest round, Round ${latest.number}`);
  if (String(g.round) !== plan.frontmatter.review_round) {
    err(mainCtx, "GATE_RECORD", plan.frontmatterLine.review_round ?? 1, `review_round ${plan.frontmatter.review_round} does not match the latest round ${String(g.round)}`);
  }
  if (g.planDigest !== currentDigest) {
    err(ctx, "STALE_REVIEW", line, `gate record planDigest ${str(g.planDigest).slice(0, 12)} does not match the current spec ${currentDigest.slice(0, 12)}`);
  }
  const recorded = (VERDICTS as readonly string[]).includes(str(g.verdict)) ? (g.verdict as Verdict) : null;
  if (!recorded) err(ctx, "GATE_RECORD", line, `verdict must be one of ${VERDICTS.join(", ")}`);
  outcome.recorded = recorded;

  // A file the Evidence index already cites has its digest recorded once already.
  const indexed = new Set([...citations.values()].filter((c) => c.kind === "source").map((c) => str(c.path)));
  for (const s of Array.isArray(g.sources) ? g.sources : []) {
    if (!isObject(s) || !str(s.path) || !/^[0-9a-f]{64}$/.test(str(s.sha256))) {
      err(ctx, "GATE_RECORD", line, "each gate source needs a path and sha256");
      continue;
    }
    if (indexed.has(str(s.path))) {
      err(ctx, "GATE_RECORD", line, `gate source ${str(s.path)} is already cited by the Evidence index; list only files inspected outside it`);
    }
    const bytes = "error" in safeResolve(ctx.root, str(s.path)) ? null : reader(str(s.path));
    const current = bytes === null ? null : sha256(bytes);
    outcome.sources[str(s.path)] = current;
    if (current !== s.sha256) {
      err(ctx, "SOURCE_DRIFT", line, `reviewed source ${str(s.path)} ${current === null ? "is missing" : "changed after the review"}`);
    }
  }

  // Evidence entries.
  const evidence = new Map<string, Record<string, unknown>>();
  for (const e of Array.isArray(g.evidence) ? g.evidence : []) {
    if (!isObject(e) || !str(e.id) || !(EVIDENCE_KINDS as readonly string[]).includes(str(e.kind))) {
      err(ctx, "GATE_EVIDENCE", line, `each evidence entry needs an id and a kind (${EVIDENCE_KINDS.join(", ")})`);
      continue;
    }
    if (evidence.has(str(e.id)) || citations.has(str(e.id))) err(ctx, "GATE_EVIDENCE", line, `duplicate evidence id ${str(e.id)}`);
    evidence.set(str(e.id), e);
    const need: Record<string, string[]> = {
      probe: ["command", "inputs", "result", "omissions"],
      source: ["path", "sha256"],
      documentation: ["url", "version"],
      "plan-inspection": ["location"],
      "planned-qa": ["command"],
    };
    for (const key of need[str(e.kind)]) {
      if (!str(e[key])) err(ctx, "GATE_EVIDENCE", line, `${str(e.kind)} evidence ${str(e.id)} is missing '${key}'`);
    }
    if (e.kind === "probe" && typeof e.exit !== "number") err(ctx, "GATE_EVIDENCE", line, `probe evidence ${str(e.id)} needs a numeric exit`);
    if (str(e.result)) capCheck(ctx, line, `evidence ${str(e.id)} result`, str(e.result), CAPS.recordProse);
  }
  const kindOf = (id: string): string | null => {
    const e = evidence.get(id);
    if (e) return str(e.kind);
    const c = citations.get(id);
    if (!c) return null;
    return c.kind === "planned" ? "planned-qa" : c.kind === "external" ? "documentation" : c.kind === "self" ? "plan-inspection" : "source";
  };

  // Obligations.
  const covered = new Set<string>();
  const obligationStatus = new Map<string, string>();
  let required = 0;
  let verified = 0;
  let contradicted = 0;
  let unverified = 0;
  for (const o of Array.isArray(g.obligations) ? g.obligations : []) {
    if (!isObject(o) || !str(o.id)) {
      err(ctx, "GATE_RECORD", line, "each obligation needs an id");
      continue;
    }
    const id = str(o.id);
    if (obligationStatus.has(id)) err(ctx, "GATE_RECORD", line, `duplicate obligation ${id}`);
    const status = str(o.status);
    if (!(OBLIGATION_STATUSES as readonly string[]).includes(status)) err(ctx, "GATE_RECORD", line, `obligation ${id} has invalid status '${status}'`);
    obligationStatus.set(id, status);
    const isRequired = o.required !== false;
    if (strArray(o.targets).length === 0) err(ctx, "GATE_RECORD", line, `obligation ${id} names no targets`);
    if (!str(o.observed)) err(ctx, "GATE_RECORD", line, `obligation ${id} has no observed result`);
    else capCheck(ctx, line, `obligation ${id} observed`, str(o.observed), CAPS.recordProse);
    if (!isRequired) continue;
    required++;
    for (const t of strArray(o.targets)) covered.add(t);
    if (status === "verified") verified++;
    if (status === "contradicted") contradicted++;
    if (status === "unverified") unverified++;
    const ids = strArray(o.evidenceIds);
    if (status === "verified" || status === "contradicted") {
      if (ids.length === 0) err(ctx, "GATE_EVIDENCE", line, `obligation ${id} is ${status} without evidence`);
      const kinds = ids.map((e) => {
        const k = kindOf(e);
        if (k === null) err(ctx, "GATE_EVIDENCE", line, `obligation ${id} cites unknown evidence ${e}`);
        return k;
      });
      if (ids.length > 0 && kinds.every((k) => k === "planned-qa")) {
        err(ctx, "PLANNED_QA_AS_EVIDENCE", line, `obligation ${id} is ${status} using only planned QA; a future test is not evidence`);
      }
    }
  }
  // A record with a scope covers that slice and the shared text; one without covers the whole plan.
  const scope = "scope" in g ? g.scope : undefined;
  if (scope !== undefined && scope !== planScope(plan)) {
    const want = planScope(plan);
    err(ctx, "SCOPE", line, `gate record scope ${JSON.stringify(scope)} differs from the plan's scope ${want === null ? "(none: the plan has no slices)" : want}`);
  }
  // A scope that names no slice of the plan is already SCOPE; its record must still cover the whole plan.
  const known = typeof scope === "string" && plan.slices.some((s) => s.id === scope);
  const targets = requiredTargets(plan, citations, known ? scope : null);
  const uncovered = targets.filter((t) => !covered.has(t));
  for (const t of uncovered) ctx.gaps.push(`required target ${t} has no required obligation`);

  // Flows and checks.
  const planFlows = evidenceFlows(plan);
  const gateFlows = new Map<string, Record<string, unknown>>();
  for (const f of Array.isArray(g.flows) ? g.flows : []) {
    if (!isObject(f) || !str(f.id)) {
      err(ctx, "GATE_RECORD", line, "each gate flow needs an id");
      continue;
    }
    gateFlows.set(str(f.id), f);
    if (!planFlows.includes(str(f.id))) err(ctx, "GATE_RECORD", line, `gate flow ${str(f.id)} is not a plan flow`);
    if (!str(f.counterexample)) err(ctx, "GATE_RECORD", line, `gate flow ${str(f.id)} records no counterexample`);
  }
  let flowsVerified = 0;
  let flowsContradicted = 0;
  for (const id of planFlows) {
    const f = gateFlows.get(id);
    if (!f) ctx.gaps.push(`critical flow ${id} has no gate record entry`);
    else if (f.status === "verified") flowsVerified++;
    else if (f.status === "contradicted") flowsContradicted++;
    else ctx.gaps.push(`critical flow ${id} is ${str(f.status) || "unset"}`);
  }
  const checks = isObject(g.checks) ? g.checks : {};
  let checksContradicted = 0;
  for (const letter of CHECK_LETTERS) {
    const c = checks[letter];
    if (!isObject(c)) {
      ctx.gaps.push(`check ${letter} has no result`);
      continue;
    }
    if (c.status === "contradicted") checksContradicted++;
    else if (c.status !== "verified") ctx.gaps.push(`check ${letter} is ${str(c.status) || "unset"}`);
    if (!str(c.observed)) err(ctx, "GATE_RECORD", line, `check ${letter} has no observed result`);
    else capCheck(ctx, line, `check ${letter} observed`, str(c.observed), CAPS.recordProse);
  }
  if (unverified > 0) ctx.gaps.push(`${unverified} required obligation(s) unverified`);

  // Blockers.
  const blockers = Array.isArray(g.blockers) ? g.blockers : [];
  const linked = new Set<string>();
  for (const b of blockers) {
    if (!isObject(b) || !str(b.id)) {
      err(ctx, "GATE_BLOCKER", line, "each blocker needs an id");
      continue;
    }
    for (const key of ["location", "failure", "fix"]) {
      if (!str(b[key])) err(ctx, "GATE_BLOCKER", line, `blocker ${str(b.id)} is missing '${key}'`);
    }
    if (strArray(b.evidenceIds).length === 0) err(ctx, "GATE_BLOCKER", line, `blocker ${str(b.id)} cites no evidence`);
    for (const e of strArray(b.evidenceIds)) {
      if (kindOf(e) === null) err(ctx, "GATE_BLOCKER", line, `blocker ${str(b.id)} cites unknown evidence ${e}`);
    }
    for (const o of strArray(b.obligationIds)) {
      if (obligationStatus.get(o) !== "contradicted") err(ctx, "GATE_BLOCKER", line, `blocker ${str(b.id)} names ${o}, which is not a contradicted obligation`);
      linked.add(o);
    }
  }
  for (const [id, status] of obligationStatus) {
    if (status === "contradicted" && !linked.has(id)) err(ctx, "GATE_BLOCKER", line, `contradicted obligation ${id} has no detailed blocker`);
  }

  let expected: Verdict;
  if (contradicted + flowsContradicted + checksContradicted > 0) expected = "REJECT";
  else if (ctx.gaps.length > 0) expected = "INCOMPLETE";
  else expected = "OKAY";
  outcome.expected = expected;
  if (recorded && recorded !== expected) {
    err(ctx, "VERDICT", line, `recorded verdict ${recorded} but the ledger supports ${expected}${ctx.gaps.length ? ` (${ctx.gaps.slice(0, 3).join("; ")})` : ""}`);
  }
  if (recorded === "REJECT" && blockers.length === 0) err(ctx, "GATE_BLOCKER", line, "REJECT needs at least one blocker");
  if (recorded !== "REJECT" && blockers.length > 0) err(ctx, "GATE_BLOCKER", line, `${recorded ?? "this"} verdict must not list blockers`);
  const status = plan.frontmatter.status;
  if (recorded === "OKAY" && status !== "reviewed") err(mainCtx, "STATUS", plan.frontmatterLine.status ?? 1, "an OKAY round must set status: reviewed");
  if (recorded && recorded !== "OKAY" && status !== "planned") err(mainCtx, "STATUS", plan.frontmatterLine.status ?? 1, `a ${recorded} round must set status: planned`);

  // Rendered verdict, scope counts, history row, blockers, and open obligations,
  // all in the latest round of the reviews file.
  const lines = bundle.lines;
  const body = lines.slice(latest.start, latest.end).filter((l) => !l.fenced && !l.fenceMarker);
  const verdictLine = body.find((l) => l.text.startsWith("**Verdict:**"));
  const rendered = verdictLine ? /PLAN-REVIEW: (OKAY|INCOMPLETE|REJECT \((\d+) blockers?\))/.exec(verdictLine.text) : null;
  if (!rendered) err(rctx, "RENDERED_MISMATCH", latest.headingLine, "round has no '**Verdict:** PLAN-REVIEW: ...' line");
  else {
    const v = rendered[1].startsWith("REJECT") ? "REJECT" : rendered[1];
    if (v !== recorded) err(rctx, "RENDERED_MISMATCH", verdictLine?.no ?? 1, `rendered verdict ${v} differs from gate record ${recorded ?? "none"}`);
    if (rendered[2] && Number(rendered[2]) !== blockers.length) {
      err(rctx, "RENDERED_MISMATCH", verdictLine?.no ?? 1, `rendered blocker count ${rendered[2]} differs from ${blockers.length} gate blockers`);
    }
  }
  const scopeLine = body.find((l) => l.text.startsWith("**Scope:**"));
  const obligationsCount = scopeLine ? /(\d+)\/(\d+) required obligations verified/.exec(scopeLine.text) : null;
  const flowsCount = scopeLine ? /(\d+)\/(\d+) critical flows verified/.exec(scopeLine.text) : null;
  if (!obligationsCount || Number(obligationsCount[1]) !== verified || Number(obligationsCount[2]) !== required) {
    err(rctx, "RENDERED_MISMATCH", scopeLine?.no ?? latest.headingLine, `Scope must state ${verified}/${required} required obligations verified`);
  }
  if (!flowsCount || Number(flowsCount[1]) !== flowsVerified || Number(flowsCount[2]) !== planFlows.length) {
    err(rctx, "RENDERED_MISMATCH", scopeLine?.no ?? latest.headingLine, `Scope must state ${flowsVerified}/${planFlows.length} critical flows verified`);
  }
  const review = bundle.review as Section;
  const firstRound = bundle.rounds[0];
  const history = tableBodyRows(lines, review.start, firstRound ? firstRound.headingLine - 1 : review.end).filter((r) => /^\d+$/.test(r.cells[0] ?? ""));
  const row = history.find((r) => Number(r.cells[0]) === latest.number);
  if (!row || !(row.cells[2] ?? "").startsWith(recorded ?? "?")) {
    err(rctx, "RENDERED_MISMATCH", row?.no ?? review.headingLine, `the history table needs a row for round ${latest.number} with verdict ${recorded ?? "?"}`);
  } else if (row.cells.length < 5 || row.cells[4] === "") {
    err(rctx, "RENDERED_MISMATCH", row.no, `the history row for round ${latest.number} needs a Summary cell`);
  }
  const blockerSection = sectionsOf(lines, 4, latest.start, latest.end).find((s) => s.title === "Blockers");
  if (blockerSection) {
    for (const l of lines.slice(blockerSection.start, blockerSection.end)) {
      if (!l.fenced && !l.fenceMarker && /^\d+\. /.test(l.text)) capCheck(rctx, l.no, "blocker paragraph", l.text.replace(/^\d+\. /, ""), CAPS.blocker);
    }
  }
  // Every obligation that is not verified is rendered with its status; verified
  // ones live in the gate record alone.
  const ledger = sectionsOf(lines, 4, latest.start, latest.end).find((s) => s.title === "Open obligations");
  const open = [...obligationStatus].filter(([, s]) => s !== "verified");
  const ledgerLine = ledger?.headingLine ?? latest.headingLine;
  if (!ledger && open.length > 0) {
    err(rctx, "RENDERED_MISMATCH", ledgerLine, `round has no '#### Open obligations' list for ${open.map(([id]) => id).join(", ")}`);
  }
  if (ledger) {
    const renderedIds = new Set<string>();
    for (const r of tableBodyRows(lines, ledger.start, ledger.end)) {
      const id = r.cells[0].split(/\s+/)[0];
      const renderedStatus = r.cells.length >= 2 ? r.cells[r.cells.length - 1] : "";
      if (renderedIds.has(id)) err(rctx, "RENDERED_MISMATCH", r.no, `duplicate rendered obligation ${id}`);
      renderedIds.add(id);
      if (!obligationStatus.has(id)) err(rctx, "RENDERED_MISMATCH", r.no, `rendered row ${id} is not in the gate record`);
      else if (obligationStatus.get(id) !== renderedStatus) err(rctx, "RENDERED_MISMATCH", r.no, `rendered status of ${id} is '${renderedStatus}', gate record says '${obligationStatus.get(id)}'`);
    }
    for (const [id] of open) {
      if (!renderedIds.has(id)) err(rctx, "RENDERED_MISMATCH", ledgerLine, `open obligation ${id} is missing from the rendered list`);
    }
  }
  outcome.eligible = expected === "OKAY" && recorded === "OKAY";
  return outcome;
}

/* ── resume (D2/D4) ────────────────────────────────────────────────────────── */

type Receipt = Record<string, unknown> & {
  seq: number;
  todo: string;
  event: string;
  state: string;
  prev: string | null;
  before: { snapshot: string; manifestSha256: string; stateDigest: string };
  after: { snapshot: string; manifestSha256: string; stateDigest: string } | null;
};

function checkPassed(c: Record<string, unknown>): boolean {
  if (c.passed === false || typeof c.exit !== "number") return false;
  return typeof c.expectedExit === "number" ? c.exit === c.expectedExit : c.exit === 0;
}

/**
 * The labelled parts of a todo's QA scenario, such as `happy` and `failure`
 * in "happy — greets; failure — empty name". A part whose text is `n/a` is not
 * run. A scenario with no labels counts as one part, `qa`.
 */
export function qaLabels(todo: Todo): string[] {
  const text = (todo.fields["QA scenario"] ?? "").trim();
  const labels: string[] = [];
  let labelled = false;
  for (const part of text.split(";")) {
    const m = /^\s*([A-Za-z][A-Za-z -]*?)\s+—\s+(.*)$/.exec(part);
    if (!m) continue;
    labelled = true;
    if (/^n\/a\b/i.test(m[2].trim())) continue;
    labels.push(m[1].trim().toLowerCase().replace(/\s+/g, "-"));
  }
  return labelled ? labels : text === "" ? [] : ["qa"];
}

/**
 * The check ids a todo's pass receipt must record as passing: `acceptance` and
 * one `qa:<label>` per QA part. Given the plan, the last todo of a slice adds
 * `slice:S<n>`, the slice's independent test.
 */
export function requiredCheckIds(todo: Todo, plan?: ParsedPlan): string[] {
  const ids = ["acceptance", ...qaLabels(todo).map((l) => (l === "qa" ? "qa" : `qa:${l}`))];
  const slice = plan ? sliceEndingAt(plan, todo.id) : undefined;
  return slice ? [...ids, `slice:${slice.id}`] : ids;
}

/**
 * The build file's record: its fenced json blocks merged, so the first block
 * holds the record with `receipts: []` and each later block appends
 * `{"receipts": [<one receipt>]}`. Null when there is no build file.
 */
export function buildRecord(buildText: string | null): { value: unknown; no: number } | { error: string; no: number } | null {
  if (buildText === null) return null;
  return jsonBlocksOf(buildText) ?? { error: "the build file holds no fenced json block", no: 1 };
}

/**
 * The digest a pass receipt records of its todo: the SHA-256 of the canonical
 * JSON `{"id", "title", "fields"}`, where `fields` holds every field the todo
 * has but `References`, each value as parsed. The box is not part of it, and
 * neither is `References`, which a built todo's own edits make stale. The
 * receipt command writes it on every pass receipt; the validator compares it
 * with the plan as it is.
 */
export function todoDigest(todo: Todo): string {
  const fields = Object.fromEntries(Object.entries(todo.fields).filter(([name]) => name !== "References"));
  return sha256(canonicalJson({ id: todo.id, title: todo.title, fields }));
}

/** The index of the last amend receipt, or -1 when there is none. */
function lastAmendIndex(receipts: unknown[]): number {
  for (let i = receipts.length - 1; i >= 0; i--) {
    const r = receipts[i];
    if (isObject(r) && r.event === "amend") return i;
  }
  return -1;
}

/** True when the reviews file holds a result review: a `## Result review` or a `### Result round <n>` heading outside a fence. */
function holdsResultReview(reviewsText: string): boolean {
  return scanLines(reviewsText).some((l) => !l.fenced && !l.fenceMarker && (/^## Result review\s*$/.test(l.text) || /^### Result round \d+\b/.test(l.text)));
}

/**
 * Why the receipt command refuses to record a plan change now, or null. These
 * are its first three refusals, and the first that applies is the reason: the
 * reviews file holds a result review round; a pass receipt has no
 * `todoDigest`; a todo is active, from its recovery receipt until its pass or
 * block receipt. Resume mode reports the reason as `amendRefusal`.
 */
export function amendRefusal(receipts: unknown[], reviewsText: string | null): string | null {
  if (reviewsText !== null && holdsResultReview(reviewsText)) {
    return "the reviews file holds a result review round; a build takes no plan change after its first result review, so later work is a build fix, or a new plan the owner agrees to";
  }
  const bare = receipts.findIndex((r) => isObject(r) && r.event === "pass" && !("todoDigest" in r));
  if (bare !== -1) {
    const todo = String((receipts[bare] as Record<string, unknown>).todo);
    return `receipt ${bare + 1}, the pass receipt of ${todo}, has no todoDigest; a build begun before plan-builder 2.3.0 finishes on its approved plan`;
  }
  let active: string | null = null;
  for (const r of receipts) {
    if (!isObject(r) || typeof r.todo !== "string" || !/^T\d+$/.test(r.todo)) continue;
    if (r.event === "recovery") active = r.todo;
    else if ((r.event === "pass" || r.event === "block") && r.todo === active) active = null;
  }
  return active === null ? null : `${active} is active; close it with a block receipt before the plan changes`;
}

/** The check ids a todo's pass receipt lacks: each required id without a passing check. */
function missingCheckIds(todo: Todo, plan: ParsedPlan, r: Record<string, unknown>): string[] {
  const checks = (Array.isArray(r.checks) ? r.checks : []).filter(isObject);
  return requiredCheckIds(todo, plan).filter((id) => !checks.some((c) => str(c.id) === id && checkPassed(c)));
}

/**
 * The Passed todos rule for one pass receipt. A receipt with `todoDigest`
 * needs its todo in the plan with that digest; otherwise the todo changed
 * after it was built. A receipt without one is accepted only when no amend
 * receipt follows it. Findings name the todo in the spec; the missing digest
 * points into the build file.
 */
function checkPassedTodo(mainCtx: Context, plan: ParsedPlan, r: Record<string, unknown>, label: string, amendFollows: boolean, buildLine: number): void {
  const id = String(r.todo);
  const todo = plan.todos.find((t) => t.id === id);
  if ("todoDigest" in r) {
    if (!todo) {
      err(mainCtx, "PASSED_TODO_CHANGED", section(plan, "Todos")?.headingLine ?? 1, `${id} has a pass receipt (${label}) but is no longer in the plan; a built todo stays, and undoing built work is a new todo`);
    } else if (r.todoDigest !== todoDigest(todo)) {
      err(mainCtx, "PASSED_TODO_CHANGED", todo.line, `${id} changed after its pass receipt (${label}); a built todo keeps its title and every field but References, and undoing built work is a new todo`);
    }
  } else if (amendFollows) {
    err(inFile(mainCtx, mainCtx.files.build), "AMENDMENT", buildLine, `${label}: the pass receipt of ${id} has no todoDigest, so no amend receipt may follow it; a build begun before plan-builder 2.3.0 finishes on its approved plan`);
  }
}

/**
 * Plan and review modes: when the build file holds receipts, the Passed todos
 * and Boxes rules of the resume check, and the check ids each pass receipt
 * needs, read from the build file alone. So the writer's and the reviewer's
 * runs refuse a changed built todo before the build resumes. A build file
 * that cannot be parsed is left to resume mode, which reports it.
 */
function validateBuiltTodos(mainCtx: Context, plan: ParsedPlan, buildText: string | null): void {
  const record = buildRecord(buildText);
  if (record === null || "error" in record) return;
  const b = record.value;
  if (!isObject(b) || b.schemaVersion !== SCHEMA_VERSION || !Array.isArray(b.receipts) || b.receipts.length === 0) return;
  const receipts: unknown[] = b.receipts;
  const ctx = inFile(mainCtx, mainCtx.files.build);
  const lastAmend = lastAmendIndex(receipts);
  const passed = new Set<string>();
  for (let i = 0; i < receipts.length; i++) {
    const r = receipts[i];
    if (!isObject(r) || r.event !== "pass" || /^F\d+$/.test(String(r.todo))) continue;
    const label = `receipt ${i + 1}`;
    checkPassedTodo(mainCtx, plan, r, label, i < lastAmend, record.no);
    const todo = plan.todos.find((t) => t.id === r.todo);
    if (!todo) continue;
    passed.add(todo.id);
    for (const id of missingCheckIds(todo, plan, r)) {
      err(ctx, "MISSING_CHECK", record.no, `${label}: ${todo.id} has no passing '${id}' check, which the plan now asks of it; a plan change must not ask a built todo for a new check`);
    }
  }
  for (const todo of plan.todos) {
    if (todo.box === "Done" && !passed.has(todo.id)) err(mainCtx, "DONE_WITHOUT_RECEIPT", todo.line, `${todo.id} is marked Done without a passed receipt`);
  }
}

type ResumeOutcome = {
  eligible: boolean;
  nextTodo: string | null;
  activeTodo: string | null;
  recoveryRequired: boolean;
  unresolvedAction: string | null;
  requiredRechecks: { todo: string; paths: string[] }[];
  reconcileBoxes: string[];
  drift: string[];
  exit2: boolean;
  /** The todos with a passed receipt, for the wave keys. */
  passed: string[];
  /** The build's run directory as an absolute path, or null when the record names none. */
  runDir: string | null;
  /** The number of plan-only commits a finished build's HEAD moved by, when resume accepts them as no drift. */
  planOnlyClose?: number;
};

function executionOrder(plan: ParsedPlan): string[] {
  const order = plan.todos.some((t) => t.id === "T0") ? ["T0"] : [];
  for (const wave of [...plan.waves].sort((a, b) => a.wave - b.wave)) {
    for (const id of wave.todos) if (!order.includes(id)) order.push(id);
  }
  for (const todo of plan.todos) if (!order.includes(todo.id)) order.push(todo.id);
  return order;
}

/** The number of commits from the recorded revision to HEAD when all are single-parent plan-only commits and the other drift lies in the plan directory; else null. */
function planOnlyClose(root: string, recorded: string | null, head: string | null, drift: string[], planDir: string): number | null {
  if (!recorded || !head || recorded === head) return null;
  const headMove = `HEAD ${recorded} → ${head}`;
  if (!drift.includes(headMove)) return null;
  if (drift.some((d) => d !== headMove && !d.startsWith(planDir))) return null;
  if (git(root, ["merge-base", "--is-ancestor", recorded, head]).code !== 0) return null;
  const list = git(root, ["rev-list", "--parents", `${recorded}..${head}`]);
  if (list.code !== 0) return null;
  const commits = list.out.toString("utf8").split("\n").filter(Boolean);
  if (commits.length === 0) return null;
  for (const line of commits) {
    const [commit, ...parents] = line.split(" ");
    if (parents.length !== 1) return null;
    const changed = git(root, ["diff-tree", "--no-commit-id", "--name-only", "-r", "-z", "--no-renames", parents[0], commit]);
    if (changed.code !== 0) return null;
    const paths = changed.out.toString("utf8").split("\0").filter(Boolean);
    if (paths.some((p) => !p.startsWith(planDir))) return null;
  }
  return commits.length;
}

function validateResume(mainCtx: Context, plan: ParsedPlan, bundle: ReviewBundle, buildText: string | null, currentDigest: string, inGit: boolean, ignored: boolean): ResumeOutcome {
  const ctx = inFile(mainCtx, mainCtx.files.build);
  const planRel = mainCtx.files.plan;
  // The reviews and build files change during a build by design; a capture declares them as reports.
  const siblingReports = [mainCtx.files.reviews, mainCtx.files.build];
  const out: ResumeOutcome = {
    eligible: false,
    nextTodo: null,
    activeTodo: null,
    recoveryRequired: false,
    unresolvedAction: null,
    requiredRechecks: [],
    reconcileBoxes: [],
    drift: [],
    exit2: false,
    passed: [],
    runDir: null,
  };
  const record = buildRecord(buildText);
  if (!record) {
    err(ctx, "BUILD_RECORD", 1, `--resume needs the build file ${mainCtx.files.build}`);
    out.exit2 = true;
    return out;
  }
  if ("error" in record) {
    err(ctx, "BUILD_RECORD", record.no, record.error);
    return out;
  }
  const b = record.value;
  const line = record.no;
  if (isObject(b) && b.schemaVersion === 1) {
    err(ctx, "FORMAT_1", line, FORMAT_1_MESSAGE);
    return out;
  }
  if (!isObject(b) || b.schemaVersion !== SCHEMA_VERSION) {
    err(ctx, "BUILD_RECORD", line, `Build record must be an object with schemaVersion ${SCHEMA_VERSION}`);
    return out;
  }
  const approval = isObject(b.approval) ? b.approval : {};
  const baselineRef = isObject(b.baseline) ? b.baseline : {};
  const receipts = (Array.isArray(b.receipts) ? b.receipts : []) as Receipt[];
  out.runDir = runDirOf(ctx.root, b, inGit);
  // The approval in force: the last amend receipt's, or the record's when there is none.
  const lastAmend = lastAmendIndex(receipts);
  const amendApproval = lastAmend === -1 ? null : receipts[lastAmend].approval;
  const inForce = lastAmend === -1 ? approval : isObject(amendApproval) ? amendApproval : {};

  // Spec and live approval.
  let blocked = false;
  if (inForce.specDigest !== currentDigest) {
    err(ctx, "SPEC_CHANGED", line, "the plan's canonical spec differs from the approved spec; review the changed plan in a new round, and after an OKAY verdict record an amend receipt");
    blocked = true;
  }
  const latest = bundle.latest && bundle.record ? { round: bundle.latest, record: bundle.record } : null;
  const liveDigest = latest ? sha256(canonicalJson(latest.record)) : null;
  if (plan.frontmatter.status !== "reviewed" || !latest || latest.round.number !== inForce.round || latest.record.round !== inForce.round || liveDigest !== inForce.gateRecordDigest || latest.record.verdict !== "OKAY") {
    err(ctx, "APPROVAL_CHANGED", line, "the live review no longer matches the approval in force; after an OKAY round on the plan as it is, record an amend receipt before continuing");
    blocked = true;
  }

  // Baseline snapshot.
  const snapshots = new Map<string, { manifest: Manifest; dir: string }>();
  const load = (ref: unknown, label: string): { manifest: Manifest; dir: string } | null => {
    if (!isObject(ref) || !str(ref.snapshot)) {
      err(ctx, "BUILD_RECORD", line, `${label} has no snapshot reference`);
      return null;
    }
    const key = str(ref.snapshot);
    const dir = resolveSnapshot(ctx.root, key, inGit);
    let loaded = snapshots.get(key);
    if (!loaded) {
      try {
        const v = verifySnapshot(dir);
        if (v.manifestSha256 !== ref.manifestSha256) {
          err(ctx, "SNAPSHOT_CORRUPT", line, `${label}: manifest ${key} does not match its recorded digest`);
          return null;
        }
        loaded = { manifest: v.manifest, dir };
        snapshots.set(key, loaded);
      } catch (error) {
        if (error instanceof UnreadableInput) {
          err(ctx, "SNAPSHOT_MISSING", line, `${label}: ${(error as Error).message}`);
          out.exit2 = true;
        } else err(ctx, "SNAPSHOT_CORRUPT", line, `${label}: ${(error as Error).message}`);
        return null;
      }
    }
    if (loaded.manifest.stateDigest !== ref.stateDigest) {
      err(ctx, "SNAPSHOT_CORRUPT", line, `${label}: snapshot state ${loaded.manifest.stateDigest.slice(0, 12)} differs from the recorded ${str(ref.stateDigest).slice(0, 12)}`);
    }
    return loaded;
  };
  const baseline = load(baselineRef, "baseline");
  if (!baseline) return out;
  const declared = baseline.manifest.administrative?.reports ?? [];
  const undeclared = siblingReports.filter((p) => !declared.includes(p));
  if (undeclared.length > 0) {
    err(ctx, "BUILD_RECORD", line, `the baseline snapshot does not declare ${undeclared.join(" and ")} as reports; capture it with capture-build-state.ts, which declares them`);
    blocked = true;
  }
  if (canonicalJson(baseline.manifest.repository) !== canonicalJson(b.repository)) {
    err(ctx, "REPOSITORY_MISMATCH", line, "baseline snapshot belongs to a different repository than the Build record");
    blocked = true;
  }
  if (baseline.manifest.approvedSpecDigest !== approval.specDigest) {
    err(ctx, "REPOSITORY_MISMATCH", line, "baseline snapshot was captured for a different approved spec");
  }
  if (inGit) {
    const identity = gitRepositoryIdentity(ctx.root);
    const recorded = isObject(b.repository) ? strArray(b.repository.rootCommits).join(",") : "";
    if (recorded !== identity.rootCommits.join(",")) {
      err(ctx, "REPOSITORY_MISMATCH", line, "the Build record names a different repository than the current project");
      blocked = true;
    }
  }

  // The approval in force must describe the reference snapshot's bytes: the
  // baseline, or after a plan change the last amend receipt's after snapshot,
  // checked once the receipt chain has loaded every snapshot, by the rule of
  // `citedSourceReader`.
  const unrecorded = new Set<string>();
  let cited: Set<string> | null = null;
  const citedNow = (): Set<string> => {
    cited ??= new Set(citedSources(ctx.root, planRel));
    return cited;
  };
  const checkReference = (reference: Snapshot, later: Snapshot[], name: string, prefix: string): void => {
    const { read: reader, fromTree } = citedSourceReader(ctx.root, reference, later, citedNow);
    const matches = new Map<string, boolean>();
    const compare = (path: string, digest: unknown): void => {
      const bytes = fromTree.get(path);
      if (bytes) matches.set(path, (matches.get(path) ?? true) && sha256(bytes) === digest);
    };
    if (latest?.record) {
      for (const s of Array.isArray(latest.record.sources) ? latest.record.sources : []) {
        if (!isObject(s)) continue;
        const bytes = reader(str(s.path));
        compare(str(s.path), s.sha256);
        if ((bytes && sha256(bytes)) !== s.sha256) {
          err(ctx, "APPROVAL_BASELINE_MISMATCH", line, `approved source ${str(s.path)} does not match ${name}`);
          blocked = true;
        }
      }
    }
    const refCtx: Context = { ...mainCtx, errors: [], gaps: [], capGaps: [] };
    validateEvidenceIndex(refCtx, plan, reader, { planned: "lenient" });
    for (const e of refCtx.errors) {
      if (["CITATION", "EXCERPT", "CITATION_DRIFT"].includes(e.code)) err(inFile(ctx, e.file), e.code, e.line, `${prefix}: ${e.message}`);
    }
    const index = plan.evidenceIndex;
    if (index && "value" in index && isObject(index.value) && Array.isArray(index.value.citations)) {
      for (const c of index.value.citations) if (isObject(c) && c.kind === "source") compare(str(c.path), c.sha256);
    }
    for (const [path, same] of matches) if (same) unrecorded.add(`${path} [unrecorded: bytes match the approval]`);
  };

  // Receipt chain.
  const todoById = new Map(plan.todos.map((t) => [t.id, t]));
  const passed = new Map<string, Receipt>();
  let prevEnd = { stateDigest: str(baselineRef.stateDigest), snapshot: str(baselineRef.snapshot) };
  let prevDigest: string | null = null;
  let active: string | null = null;
  let lastState = "passed";
  let lastNote = "";
  const changedByDone = new Map<string, number>();
  const rechecks: { targets: string[]; status: string; seq: number }[] = [];
  let prevManifest = baseline.manifest;
  // The approval each amend receipt must rise above, and the last amend receipt's after snapshot.
  let prevApproval: Record<string, unknown> = approval;
  let reference: { manifest: Manifest; dir: string } | null = null;
  const afters: { at: number; snap: { manifest: Manifest; dir: string } }[] = [];
  const planDir = `${mainCtx.files.dir}/`;
  for (let i = 0; i < receipts.length; i++) {
    const r = receipts[i];
    const label = `receipt ${i + 1}`;
    if (!isObject(r)) {
      err(ctx, "RECEIPT_CHAIN", line, `${label} is not an object`);
      continue;
    }
    if (r.seq !== i + 1) err(ctx, "RECEIPT_CHAIN", line, `${label} has seq ${String(r.seq)}`);
    for (const key of Object.keys(r)) {
      if (!(RECEIPT_KEYS as readonly string[]).includes(key)) {
        err(ctx, "RECEIPT_FIELD", line, `${label} has unknown key '${key}'; the snapshots record what changed, and long output belongs in a log file named by 'log'`);
      } else if ((key === "todoDigest" && r.event !== "pass") || (key === "approval" && r.event !== "amend")) {
        err(ctx, "RECEIPT_FIELD", line, `${label} has the key '${key}', which only ${key === "approval" ? "an amend" : "a pass"} receipt holds`);
      }
    }
    if (str(r.note)) capCheck(ctx, line, `${label} note`, str(r.note), CAPS.recordProse);
    for (const c of Array.isArray(r.checks) ? r.checks : []) {
      if (isObject(c) && str(c.observed)) capCheck(ctx, line, `${label} check ${str(c.id) || str(c.command)} observed`, str(c.observed), CAPS.recordProse);
    }
    for (const p of Array.isArray(r.prerequisites) ? r.prerequisites : []) {
      if (isObject(p) && str(p.observed)) capCheck(ctx, line, `${label} prerequisite observed`, str(p.observed), CAPS.recordProse);
    }
    if (r.prev !== prevDigest) err(ctx, "RECEIPT_CHAIN", line, `${label} does not chain to the previous receipt (tampered or reordered)`);
    prevDigest = sha256(canonicalJson(r));
    if (!(RECEIPT_EVENTS as readonly string[]).includes(r.event)) err(ctx, "RECEIPT_CHAIN", line, `${label} has unknown event '${String(r.event)}'`);
    const amend = r.event === "amend";
    // A block, recovery, or fix receipt before the last amend receipt may name a
    // todo the plan no longer has, and its dependencies, or the todos before a
    // fix, are not checked against the changed plan. A pass receipt keeps every rule.
    const earlier = i < lastAmend && (r.event === "block" || r.event === "recovery" || r.event === "fix");
    if (amend) {
      if (r.todo !== "plan") err(ctx, "AMENDMENT", line, `${label}: an amend receipt names plan as its todo, not ${String(r.todo)}`);
    } else if (!todoById.has(r.todo) && !/^F\d+$/.test(r.todo) && !(earlier && /^T\d+$/.test(r.todo))) {
      err(ctx, "RECEIPT_CHAIN", line, `${label} names unknown todo ${String(r.todo)}`);
    }
    if (!isObject(r.before) || r.before.stateDigest !== prevEnd.stateDigest) {
      err(ctx, "RECEIPT_CHAIN", line, `${label} (${r.todo} ${r.event}) does not start from the previous recorded state`);
    }
    const beforeSnap = load(r.before, `${label} before`);
    const afterSnap = r.after ? load(r.after, `${label} after`) : null;
    if (afterSnap) afters.push({ at: i, snap: afterSnap });
    if (!r.after) err(ctx, "RECEIPT_CHAIN", line, `${label} (${r.event}) has no after state`);
    const planTodo = todoById.get(r.todo);
    // A path this receipt's snapshot first takes in under a new include is no change.
    const late = afterSnap ? lateIncluded(prevManifest, afterSnap.manifest) : new Set<string>();
    const pathOf = (d: string): string => d.replace(/ \[(head|index|worktree)\]$/, "");
    if (amend) {
      // An approved plan change: the new approval, with only the plan directory and HEAD changed.
      if (active) err(ctx, "RECEIPT_ORDER", line, `${label} records a plan change while ${active} is still active`);
      const a = r.approval;
      const digestLike = (x: unknown): boolean => typeof x === "string" && /^[0-9a-f]{64}$/.test(x);
      if (!isObject(a) || Object.keys(a).some((k) => !(APPROVAL_KEYS as readonly string[]).includes(k)) || !digestLike(a.specDigest) || !Number.isInteger(a.round) || typeof a.verdict !== "string" || !digestLike(a.gateRecordDigest)) {
        err(ctx, "AMENDMENT", line, `${label}: an amend receipt's approval holds specDigest, round, verdict, and gateRecordDigest, and nothing else`);
      } else {
        if (a.verdict !== "OKAY") err(ctx, "AMENDMENT", line, `${label}: the approval's verdict is ${a.verdict}; a plan change needs an OKAY round`);
        if (typeof prevApproval.round !== "number" || (a.round as number) <= prevApproval.round) {
          err(ctx, "AMENDMENT", line, `${label}: the approval's round ${String(a.round)} is not above round ${String(prevApproval.round)} of the approval in force`);
        }
      }
      if (r.state !== "amended") err(ctx, "AMENDMENT", line, `${label}: an amend receipt's state is amended, not ${String(r.state)}`);
      if (!Array.isArray(r.checks) || r.checks.length > 0 || !Array.isArray(r.prerequisites) || r.prerequisites.length > 0) {
        err(ctx, "AMENDMENT", line, `${label}: an amend receipt records no checks and no prerequisites`);
      }
      if (str(r.note).trim() === "") err(ctx, "AMENDMENT", line, `${label}: an amend receipt's note names the change`);
      if (afterSnap) {
        // HEAD may move; diffStates names that move in this one line, and every path change ends with its layer.
        // Only the reports the baseline declares are left out, so a later snapshot cannot excuse a source file.
        const headMove = `HEAD ${prevManifest.headRevision ?? "none"} → ${afterSnap.manifest.headRevision ?? "none"}`;
        const outside = diffStates(prevManifest, afterSnap.manifest, declared).filter((d) => d !== headMove && !d.startsWith(planDir) && !late.has(pathOf(d)));
        if (outside.length > 0) {
          err(ctx, "AMENDMENT", line, `${label}: a plan change may change only the plan directory and HEAD, but ${outside.slice(0, 5).join(", ")}${outside.length > 5 ? ", …" : ""} changed`);
        }
      }
      const sha = isObject(r.commit) ? str(r.commit.sha) : "";
      if (sha) {
        if (afterSnap && afterSnap.manifest.headRevision !== sha) err(ctx, "COMMIT", line, `${label}: after-state HEAD is not the recorded commit ${sha.slice(0, 12)}`);
      } else if (!isObject(r.commit) || str(r.commit.none) === "") {
        err(ctx, "COMMIT", line, `${label}: an amend receipt names its plan-only commit, or none with the reason`);
      } else if (inGit && !ignored) {
        err(ctx, "COMMIT", line, `${label}: an amend receipt names its plan-only commit unless git ignores the plan directory or there is no git`);
      }
      prevApproval = isObject(a) ? a : {};
    } else if (r.event === "fix") {
      // A fix child repairs blocking result-review differences after every todo passed.
      if (!/^F\d+$/.test(r.todo)) err(ctx, "RECEIPT_ORDER", line, `${label}: a fix receipt names a final gate such as F4, not ${r.todo}`);
      if (active) err(ctx, "RECEIPT_ORDER", line, `${label} records a fix while ${active} is still active`);
      const open = earlier ? [] : executionOrder(plan).filter((id) => !passed.has(id));
      if (open.length > 0) err(ctx, "RECEIPT_ORDER", line, `${label} records a fix before ${open.join(", ")} passed`);
    } else if (planTodo || (earlier && /^T\d+$/.test(r.todo))) {
      // One record per todo: a pass or block may be a todo's first receipt; a
      // recovery receipt makes its todo active until that todo passes or blocks.
      if (active && active !== r.todo) err(ctx, "RECEIPT_ORDER", line, `${label} records ${r.todo} while ${active} is still active`);
      if (passed.has(r.todo)) err(ctx, "RECEIPT_ORDER", line, `${label} records ${r.event} for ${r.todo}, which already passed`);
      if (active !== r.todo && planTodo && !earlier) {
        for (const dep of planTodo.dependsOn) {
          if (!passed.has(dep)) err(ctx, "DEPENDENCY_ORDER", line, `${r.todo} has a ${r.event} receipt before its dependency ${dep} passed`);
        }
      }
      if (r.event === "recovery") active = r.todo;
    }
    for (const p of Array.isArray(r.prerequisites) ? r.prerequisites : []) {
      if (isObject(p)) rechecks.push({ targets: strArray(p.targets), status: str(p.status), seq: r.seq });
    }
    const end = afterSnap ?? beforeSnap;
    if (end && afterSnap) {
      for (const d of diffStates(prevManifest, afterSnap.manifest, [planRel, ...siblingReports, ...(afterSnap.manifest.administrative?.reports ?? [])])) {
        const path = pathOf(d);
        if (!late.has(path)) changedByDone.set(path, r.seq);
      }
    }
    if (r.event === "pass" || r.event === "fix") {
      const checks = Array.isArray(r.checks) ? r.checks : [];
      if (checks.length === 0) err(ctx, "PASS_WITHOUT_CHECKS", line, `${label}: ${r.todo} ${r.event} has no recorded checks`);
      for (const c of checks) {
        if (!isObject(c) || !str(c.command) || typeof c.exit !== "number") err(ctx, "PASS_WITHOUT_CHECKS", line, `${label}: each check needs a command and numeric exit`);
        else if (!checkPassed(c)) {
          err(ctx, "PASS_WITHOUT_CHECKS", line, `${label}: ${r.todo} ${r.event} has a failing check '${str(c.id) || str(c.command)}'`);
        }
      }
    }
    if (r.event === "pass" && planTodo) {
      for (const id of missingCheckIds(planTodo, plan, r)) {
        err(ctx, "MISSING_CHECK", line, `${label}: ${r.todo} has no passing '${id}' check, so it is not done; run it and record it`);
      }
      if (planTodo.commit) {
        const commit = isObject(r.commit) ? str(r.commit.sha) : "";
        if (!commit) {
          // Where git ignores the plan directory, T0 has nothing to commit; every other todo keeps the rule.
          if (!(ignored && r.todo === "T0")) err(ctx, "COMMIT", line, `${label}: ${r.todo} says Commit: yes but its passed receipt has no commit`);
        } else if (afterSnap && afterSnap.manifest.headRevision !== commit) err(ctx, "COMMIT", line, `${label}: after-state HEAD is not the recorded commit ${commit.slice(0, 12)}`);
      }
      passed.set(r.todo, r);
      if (active === r.todo) active = null;
    }
    if (r.event === "pass" && !/^F\d+$/.test(r.todo)) checkPassedTodo(mainCtx, plan, r, label, i < lastAmend, line);
    if (r.event === "block" && active === r.todo) active = null;
    if (amend) {
      // The new review read the code as it is: the recorded rechecks and the
      // paths changed so far no longer count, and the state is no longer blocked.
      rechecks.length = 0;
      changedByDone.clear();
      if (i === lastAmend) reference = afterSnap;
    }
    lastState = r.state;
    lastNote = str(r.note);
    if (end) {
      prevEnd = { stateDigest: end.manifest.stateDigest, snapshot: str((r.after ?? r.before).snapshot) };
      prevManifest = end.manifest;
    }
  }
  const laterThan = (at: number) => afters.filter((a) => a.at > at).map((a) => a.snap);
  if (lastAmend === -1) checkReference(baseline, laterThan(-1), "the baseline snapshot", "against the baseline");
  else if (reference) checkReference(reference, laterThan(lastAmend), `the amend snapshot of receipt ${lastAmend + 1}`, `against the amend snapshot of receipt ${lastAmend + 1}`);

  // Boxes.
  for (const todo of plan.todos) {
    if (todo.box === "Done" && !passed.has(todo.id)) err(mainCtx, "DONE_WITHOUT_RECEIPT", todo.line, `${todo.id} is marked Done without a passed receipt`);
    if (todo.box === "Open" && passed.has(todo.id)) out.reconcileBoxes.push(todo.id);
  }

  // Current state against the last recorded state.
  const carry = new Set<string>();
  const includes = new Set<string>();
  for (const s of snapshots.values()) {
    for (const row of s.manifest.paths) carry.add(row.path);
    for (const inc of s.manifest.includes ?? []) includes.add(inc);
  }
  const reports = prevManifest.administrative?.reports ?? [];
  try {
    const inv = inventoryState(ctx.root, { carry: [...carry], include: [...includes] });
    const digest = stateDigest(inv.body, planRel, (d) => inv.blobs.get(d) as Buffer, reports);
    if (digest !== prevEnd.stateDigest) {
      const drift = diffStates(prevManifest, inv.body, [planRel, ...siblingReports, ...reports]);
      // After every todo passed, a HEAD move made only of plan-only commits, such as the closing commit, is no drift.
      const finished = inGit && !ignored && active === null && unrecorded.size === 0 && executionOrder(plan).every((id) => passed.has(id));
      const close = finished ? planOnlyClose(ctx.root, prevManifest.headRevision, inv.body.headRevision, drift, planDir) : null;
      if (close !== null) out.planOnlyClose = close;
      else out.drift = drift.length === 0 ? [`${planRel} [spec]`] : drift;
    }
  } catch (error) {
    err(ctx, "STATE_DRIFT", line, `cannot inventory the current project: ${(error as Error).message}`);
    out.recoveryRequired = true;
  }
  // A cited source that no snapshot holds, read from the working tree with the approved bytes, is drift too.
  out.drift.push(...[...unrecorded].sort(byteCompare));
  if (out.drift.length > 0) {
    out.recoveryRequired = true;
    out.unresolvedAction = `investigate unrecorded changes (${out.drift.slice(0, 5).join(", ")}${out.drift.length > 5 ? ", …" : ""}); rerun affected checks, then record a recovery receipt before advancing`;
    err(ctx, "STATE_DRIFT", line, `current project state differs from the last receipt: ${out.drift.slice(0, 10).join(", ")}`);
  }

  // Next todo, prerequisites.
  const order = executionOrder(plan);
  out.activeTodo = active;
  out.nextTodo = active ?? order.find((id) => !passed.has(id)) ?? plan.finals.find((f) => f.box !== "Done")?.id ?? null;
  for (const id of order) {
    if (passed.has(id)) continue;
    const todo = todoById.get(id);
    if (!todo) continue;
    const refPaths = todo.references.map((r) => r.replace(/:\d+(-\d+)?$/, "")).filter((p) => p !== "this file");
    // A changed submodule touches every referenced path inside it.
    const changedAt = (p: string): number => Math.max(0, ...[...changedByDone].filter(([c]) => p === c || p.startsWith(`${c}/`)).map(([, seq]) => seq));
    const touched = refPaths.filter((p) => changedAt(p) > 0);
    if (touched.length === 0) continue;
    const lastChange = Math.max(...touched.map(changedAt));
    const done = rechecks.filter((r) => r.seq >= lastChange && r.targets.some((t) => t === id || t.startsWith(`${id}.`)));
    if (done.some((r) => r.status === "fails")) {
      err(ctx, "PREREQUISITE_FAILED", line, `a recorded recheck says ${id}'s prerequisites no longer hold; the plan needs a new review`);
      blocked = true;
    } else if (!done.some((r) => r.status === "holds")) out.requiredRechecks.push({ todo: id, paths: touched });
  }
  if (lastState === "blocked") {
    blocked = true;
    out.unresolvedAction = out.unresolvedAction ?? `the last receipt is blocked: ${lastNote || "no note"}`;
  }
  out.passed = [...passed.keys()];
  out.eligible = !blocked && ctx.errors.length === 0;
  return out;
}

/** The run directory, absolute: the record's runDir, or else the baseline's parent; null when it names neither. */
function runDirOf(root: string, record: Record<string, unknown>, inGit: boolean): string | null {
  const named = str(record.runDir);
  if (named) return resolveSnapshot(root, named, inGit);
  const baseline = isObject(record.baseline) ? str(record.baseline.snapshot) : "";
  return baseline ? dirname(resolveSnapshot(root, baseline, inGit)) : null;
}

/* ── parallel waves ────────────────────────────────────────────────────────── */

/** The statuses a todo can have in the wave state. */
export const WAVE_STATUSES = ["running", "ready", "blocked", "failed", "committed", "merged"] as const;

/** One todo in the wave state; `commit` is the slot commit and `landed` the main checkout's. */
export type WaveTodo = { slot: number | null; status: (typeof WAVE_STATUSES)[number]; commit: string | null; landed: string | null };

/** `<run directory>/wave/state.json`: the wave it describes, whether that wave builds one todo at a time, and its todos. */
export type WaveState = { wave: number; serial: boolean; todos: Record<string, WaveTodo> };

/** The wave state file of a run directory. */
export function waveStatePath(runDir: string): string {
  return join(runDir, "wave", "state.json");
}

/** The wave state of a run directory: null when no wave has started, "invalid" when the file is not one. */
export function readWaveState(runDir: string): WaveState | null | "invalid" {
  const abs = waveStatePath(runDir);
  if (!entryExists(abs)) return null;
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(abs, "utf8"));
  } catch {
    return "invalid";
  }
  if (!isObject(value) || !Number.isInteger(value.wave) || typeof value.serial !== "boolean" || !isObject(value.todos)) return "invalid";
  const todos: Record<string, WaveTodo> = {};
  const commitLike = (x: unknown): boolean => x === undefined || x === null || (typeof x === "string" && /^[0-9a-f]{7,64}$/.test(x));
  for (const [id, entry] of Object.entries(value.todos)) {
    if (!/^T\d+$/.test(id) || !isObject(entry)) return "invalid";
    if (!(WAVE_STATUSES as readonly string[]).includes(str(entry.status))) return "invalid";
    if (!(entry.slot === undefined || entry.slot === null || Number.isInteger(entry.slot))) return "invalid";
    if (!commitLike(entry.commit) || !commitLike(entry.landed)) return "invalid";
    todos[id] = { slot: (entry.slot as number | undefined) ?? null, status: entry.status as WaveTodo["status"], commit: (entry.commit as string | undefined) ?? null, landed: (entry.landed as string | undefined) ?? null };
  }
  return { wave: value.wave as number, serial: value.serial, todos };
}

/** A path or `Owns` entry meets another when they overlap as `Owns` entries do, or when one, written without a final `/`, is a directory that holds the other. */
function pathsMeet(a: string, b: string): boolean {
  if (ownsEntriesOverlap(a, b)) return true;
  const x = a.replace(/^(\.\/)+/, "").replace(/\/+$/, "");
  const y = b.replace(/^(\.\/)+/, "").replace(/\/+$/, "");
  return x !== "" && y !== "" && (y.startsWith(`${x}/`) || x.startsWith(`${y}/`));
}

/** The paths that differ from HEAD in the checkout at `root`: staged, changed, deleted, or untracked. Null when git cannot say. */
function changedPaths(root: string): string[] | null {
  const status = git(root, ["-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"]);
  if (status.code !== 0) return null;
  return status.out
    .toString("utf8")
    .split("\0")
    .filter((e) => e.length > 3 && /^[ MADRCTU?]{2} /.test(e))
    .map((e) => e.slice(3));
}

/** A todo's referenced paths, without line ranges and without `this file`. */
function referencedPaths(todo: Todo): string[] {
  return todo.references.map((r) => r.replace(/:\d+(-\d+)?$/, "")).filter((p) => p !== "this file");
}

type WaveKeys = { parallel?: string[]; ready?: string; kept?: string; receipt?: string; launched?: string[]; gaps: string[] };

/** The resume keys parallel, ready, kept, and receipt, by the contract's Parallel waves rules. Read-only. */
function waveKeys(plan: ParsedPlan, resume: ResumeOutcome, root: string, inGit: boolean, eligible: boolean): WaveKeys {
  const out: WaveKeys = { gaps: [] };
  const read = resume.runDir === null ? null : readWaveState(resume.runDir);
  if (read === "invalid") {
    // A doubt counts as serial: nothing is read from a state the scripts did not write.
    out.gaps.push("The wave state in the run directory is not a valid wave state, so the wave builds one todo at a time");
    return out;
  }
  const state = read;
  const passed = new Set(resume.passed);
  const rechecked = new Set(resume.requiredRechecks.map((r) => r.todo));
  const order = executionOrder(plan);

  // A commit that landed without its receipt: the merge made it, and HEAD is still it.
  if (state && inGit) {
    const head = git(root, ["rev-parse", "HEAD"]);
    const headSha = head.code === 0 ? head.out.toString().trim() : "";
    const ids = Object.keys(state.todos).sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const landed = ids.find((id) => state.todos[id].status === "committed" && headSha !== "" && state.todos[id].landed === headSha && !passed.has(id));
    if (landed) out.receipt = landed;
  }

  const next = resume.nextTodo;
  const wave = next === null ? undefined : plan.waves.find((w) => w.todos.includes(next));
  if (!wave || next === null) return out;
  const ofWave = state !== null && state.wave === wave.wave ? state : null;

  const entry = ofWave?.todos[next];
  // A finished commit with a required recheck is still reported, so the coordinator never builds the todo again.
  if (entry && entry.status === "ready" && entry.commit && !passed.has(next)) {
    if (rechecked.has(next)) out.kept = entry.commit;
    else out.ready = entry.commit;
  }

  // Unfinished wave work is merged before any child starts, recovery included; a serial wave names nextTodo alone, unless ready.
  // A failed todo is not unfinished: its work, if any, is in the main checkout, and a recovery or an ordinary child finishes it.
  const unfinished = (id: string): boolean => !passed.has(id) && id !== out.receipt && ["running", "ready", "blocked", "committed", "merged"].includes(ofWave?.todos[id]?.status ?? "");
  let launched: string[] = [];
  if (ofWave && !ofWave.serial) launched = wave.todos.filter(unfinished);
  else if (ofWave?.serial && unfinished(next) && ofWave.todos[next]?.status !== "ready") launched = [next];
  if (launched.length > 0) {
    out.launched = order.filter((id) => launched.includes(id));
    return out;
  }

  if (!eligible || !inGit || resume.activeTodo !== null || resume.recoveryRequired) return out;
  if (ofWave?.serial) return out;
  const todoById = new Map(plan.todos.map((t) => [t.id, t]));
  const ids = order.filter((id) => wave.todos.includes(id));
  // A todo of this wave that passed outside a batch means the wave began serially, and stays so.
  if (ids.some((id) => passed.has(id) && ofWave?.todos[id]?.status !== "merged")) return out;
  const pending = ids.filter((id) => !passed.has(id) && sliceEndingAt(plan, id) === undefined).map((id) => todoById.get(id));
  if (pending.length < 2 || pending.some((t) => t === undefined)) return out;
  const todos = pending as Todo[];
  for (const t of todos) {
    if (t.owns.length === 0 || !t.commit || rechecked.has(t.id) || qaLabels(t).includes("owner")) return out;
  }
  for (let i = 0; i < todos.length; i++) {
    for (let j = 0; j < todos.length; j++) {
      if (i === j) continue;
      if (i < j && ownsOverlap(todos[i].owns, todos[j].owns)) return out;
      // A todo that reads what a sibling writes would see a different file in its slot.
      if (referencedPaths(todos[i]).some((p) => todos[j].owns.some((o) => pathsMeet(o, p)))) return out;
    }
  }
  // A git setup that can run a project command on a working file builds the wave serially, before the status below reads any file.
  const refusal = conversionRefusal(root);
  if (refusal !== null) {
    out.gaps.push(`The git setup can run a project command on a working file, so the wave builds one todo at a time: ${refusal}`);
    return out;
  }
  const changed = changedPaths(root);
  if (changed === null) return out;
  if (todos.some((t) => referencedPaths(t).some((p) => changed.some((c) => pathsMeet(p, c))))) return out;
  out.parallel = todos.slice(0, 3).map((t) => t.id);
  return out;
}

export function gitRepositoryIdentity(root: string): { rootCommits: string[] } {
  const p = git(root, ["rev-list", "--max-parents=0", "HEAD"]);
  return { rootCommits: p.code === 0 ? p.out.toString().split(/\s+/).filter(Boolean).sort() : [] };
}

/* ── briefs for builders and reviewers ─────────────────────────────────────── */

/** The raw text of one `### T<n> —` or `### F<n> —` block, so a child reads its own todo and nothing else. */
function blockText(plan: ParsedPlan, id: string): { title: string; text: string } | null {
  for (const parent of ["Todos", "Final verification wave"]) {
    const s = section(plan, parent);
    if (!s) continue;
    const sub = sectionsOf(plan.lines, 3, s.start, s.end).find((x) => x.title.startsWith(`${id} — `) || (id === "UI" && x.title === "Automated UI QA"));
    if (sub) {
      const body = plan.lines.slice(sub.start - 1, sub.end).map((l) => l.text);
      while (body.length > 0 && body[body.length - 1].trim() === "") body.pop();
      return { title: sub.title, text: body.join("\n") };
    }
  }
  return null;
}

/** A block's text or a Design title as `--todo` compares them: lower case, no backticks, runs of whitespace as one space. */
function designKey(text: string): string {
  return text.toLowerCase().replace(/`/g, "").replace(/\s+/g, " ").trim();
}

/**
 * The `###` subsections of `## Design` that a todo's or a gate's block names,
 * in document order, each from its heading up to the next `###` or `##`
 * heading, without trailing blank lines. A block names a subsection when the
 * subsection's title appears in the block's text, both compared by designKey,
 * between characters that are not letters or digits. A heading in a fence is
 * not a subsection. Nothing here is validated.
 */
function namedDesignSubsections(plan: ParsedPlan, text: string): { title: string; lines: string[] }[] {
  const design = section(plan, "Design");
  if (!design) return [];
  const block = designKey(text);
  const out: { title: string; lines: string[] }[] = [];
  for (const sub of sectionsOf(plan.lines, 3, design.start, design.end)) {
    const title = designKey(sub.title);
    if (title === "") continue;
    const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (!new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "u").test(block)) continue;
    const body = plan.lines.slice(sub.start, sub.end).map((l) => l.text);
    while (body.length > 0 && body[body.length - 1].trim() === "") body.pop();
    out.push({ title: sub.title, lines: [`### ${sub.title}`, ...body] });
  }
  return out;
}

/**
 * The bullet lines of the Scope subsection `### Assumptions`, as written, or
 * none when the plan has no such subsection. Bullets inside a fence are not
 * bullets. Nothing here is validated: the ids are the writer's.
 */
function assumptionLines(plan: ParsedPlan): string[] {
  const scope = section(plan, "Scope");
  if (!scope) return [];
  const sub = sectionsOf(plan.lines, 3, scope.start, scope.end).find((s) => s.title === "Assumptions");
  if (!sub) return [];
  return plan.lines
    .slice(sub.start, sub.end)
    .filter((l) => !l.fenced && !l.fenceMarker && /^\s*[-*+] /.test(l.text))
    .map((l) => l.text);
}

/**
 * One todo with what a todo child needs around it: its slice, the gaps it
 * closes, the Behavior lines it serves, the titles of its dependencies, its
 * strict areas, the check ids its pass receipt must record, the Design
 * subsections it names, and the plan's assumptions. About one todo's worth
 * of text instead of the whole spec. With `planIgnored`, a line under the branch says that git ignores the
 * plan directory.
 */
export function todoBrief(plan: ParsedPlan, id: string, options: { planIgnored?: boolean } = {}): string | null {
  const block = blockText(plan, id);
  if (!block) return null;
  const todo = plan.todos.find((t) => t.id === id);
  // A todo in a slice builds on the slice's branch when the slice names one.
  const slice = todo ? sliceOf(plan, todo.id) : undefined;
  const out = [`# ${plan.frontmatter.title ?? "Plan"}: ${block.title}`, "", `Branch: \`${slice?.branch ?? plan.frontmatter.branch ?? ""}\``];
  if (options.planIgnored) out.push(PLAN_IGNORED_LINE);
  if (slice) out.push(`Slice: ${slice.id} — ${slice.name}`);
  out.push("", block.text);
  if (todo) {
    const gaps = todo.closes.map((g) => plan.gaps.find((x) => x.id === g)).filter((g): g is { id: string; line: number } => Boolean(g));
    if (gaps.length > 0) out.push("", "Gaps it closes:", "", ...gaps.map((g) => plan.lines[g.line - 1].text));
    const served = plan.behavior.filter((b) => todo.serves.includes(b.id));
    if (served.length > 0) out.push("", "Behavior lines it serves:", "", ...served.map((b) => plan.lines[b.line - 1].text));
    const deps = todo.dependsOn.map((d) => plan.todos.find((t) => t.id === d)).filter((t): t is Todo => Boolean(t));
    if (deps.length > 0) out.push("", `Depends on: ${deps.map((t) => `${t.id} — ${t.title}`).join("; ")}`);
    out.push("", `Strict areas: ${todo.strict.length > 0 ? todo.strict.join(", ") : "none"}`);
    out.push(
      `Checks its pass receipt must record: ${requiredCheckIds(todo, plan)
        .map((c) => `\`${c}\``)
        .join(", ")}`,
    );
    const ends = sliceEndingAt(plan, todo.id);
    if (ends) out.push(`Independent test of ${ends.id}, recorded as \`slice:${ends.id}\`: ${ends.test}`);
  }
  for (const sub of namedDesignSubsections(plan, block.text)) out.push("", `Design — ${sub.title}:`, "", ...sub.lines);
  const assumptions = assumptionLines(plan);
  if (assumptions.length > 0) out.push("", "Assumptions (whole plan):", "", ...assumptions);
  const must = [...plan.mustHave, ...plan.mustNotHave].map((r) => plan.lines[r.line - 1].text);
  if (must.length > 0) out.push("", "Must have and must not have (whole plan):", "", ...must);
  return `${out.join("\n")}\n`;
}

/** The slot rules that `--todo <id> --slot <path>` prints under the brief. */
export function slotRules(todo: Todo, slot: string, runDir: string): string {
  const folder = join(runDir, "wave", todo.id);
  const owns = todo.owns.map((o) => `\`${o}\``).join(", ");
  return [
    `Slot rules for ${todo.id}. They override the ordinary todo child rules:`,
    "",
    `- Make every edit and run every check in the slot, \`${slot}\`, never in the main checkout.`,
    `- Commit there only the owned paths, ${owns}, with the todo's commit subject. Never commit the plan directory.`,
    `- Write each check to \`${folder}/checks/<check id>\`, with \`.\` for \`:\`, as in \`checks/qa.happy\`. Each file holds the JSON object a receipt takes: \`id\`, \`command\`, \`exit\`, and \`observed\`, plus \`expectedExit\` when it is not 0.`,
    `- Write the commit id to \`${folder}/commit\`, and this todo digest to \`${folder}/digest\`: \`${todoDigest(todo)}\`.`,
    `- When you keep a slop hit, write the reason to \`${folder}/note\`.`,
    "- Record no receipt, not a block receipt either.",
    `- Reply \`TODO-RESULT: READY ${todo.id} (<sha>)\`.`,
    `- When you cannot finish, write the reason to \`${folder}/blocked\` and reply \`TODO-RESULT: BLOCKED ${todo.id} (<reason>)\`. Leave your edits to the owned paths in the slot. Commit all of them in one commit, or none, and write the commit id to \`${folder}/commit\` when you committed them: the merge script hands them to the main checkout.`,
  ].join("\n");
}

/**
 * The HEAD revision and the dirty paths that `git status --porcelain` lists,
 * for a gate record's repository and a new plan's baseline. Each is empty when
 * git cannot report it. Read-only.
 */
function headAndDirty(root: string): { revision: string; dirty: string[] } {
  const head = git(root, ["rev-parse", "HEAD"]);
  const status = git(root, ["status", "--porcelain=v1", "-z"]);
  const dirty =
    status.code === 0
      ? status.out
          .toString("utf8")
          .split("\0")
          .filter((e) => e.length > 3 && /^[ MADRCU?!]{2} /.test(e))
          .map((e) => e.slice(3))
      : [];
  return { revision: head.code === 0 ? head.out.toString().trim() : "", dirty };
}

/**
 * A gate record with every required target already in an obligation, every
 * status `unverified`, and every check, flow, and contract listed. The reviewer
 * fills in evidence and statuses, splitting an obligation when its targets'
 * evidence differs, instead of typing the whole record.
 */
export function gateSkeleton(plan: ParsedPlan, root: string, planDigest: string): Record<string, unknown> {
  const index = plan.evidenceIndex;
  const citations = index && !("error" in index) && isObject(index.value) && Array.isArray(index.value.citations) ? index.value.citations.filter(isObject) : [];
  const scope = planScope(plan);
  const parts = scopeParts(plan, scope);
  const groups: string[][] = [];
  for (const r of [...plan.mustHave, ...plan.mustNotHave]) if (r.id) groups.push([r.id]);
  const behavior = behaviorTargets(plan);
  if (behavior.length > 0) groups.push(behavior);
  for (const todo of parts.todos) groups.push(todoTargets(todo));
  if (parts.slices.length > 0) groups.push(parts.slices);
  if (parts.finals) for (const final of plan.finals) groups.push([`${final.id}.acceptance`]);
  for (const flow of evidenceFlows(plan)) groups.push([`flow:${flow}`]);
  for (const c of citations) if (c.kind === "external") groups.push([`contract:${str(c.id)}`]);
  for (const letter of CHECK_LETTERS) groups.push([`check:${letter}`]);
  const { revision, dirty } = headAndDirty(root);
  return {
    schemaVersion: SCHEMA_VERSION,
    round: Number(plan.frontmatter.review_round ?? 0) + 1,
    planDigest,
    // Only a plan with slices gets a scope, so the skeleton of any other plan stays as it was.
    ...(scope === null ? {} : { scope }),
    repository: { revision, dirty },
    sources: [],
    evidence: [],
    obligations: groups.map((targets, i) => ({ id: `O${i + 1}`, targets, evidenceIds: [], observed: "", status: "unverified" })),
    flows: evidenceFlows(plan).map((id) => ({ id, status: "unverified", counterexample: "", evidenceIds: [] })),
    checks: Object.fromEntries(CHECK_LETTERS.map((l) => [l, { status: "unverified", evidenceIds: [], observed: "" }])),
    blockers: [],
    verdict: "INCOMPLETE",
  };
}

/* ── plan skeleton and plan grammar ────────────────────────────────────────── */

/** A slug: words of lower-case letters and digits, joined by single hyphens. */
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const INIT_REQUIRED = ["title", "slug", "request", "intent", "tier", "branch"] as const;
const INIT_OPTIONAL = ["source", "date", "ui"] as const;
type InitKey = (typeof INIT_REQUIRED)[number] | (typeof INIT_OPTIONAL)[number];

/** The values `--init` writes into a new plan, checked and with the defaults filled in. */
export type InitValues = Record<InitKey, string>;

/** The flags of `--init` that take a value, each with the key it sets. */
const INIT_FLAGS = new Map<string, InitKey>([...INIT_REQUIRED, ...INIT_OPTIONAL].map((key) => [`--${key}`, key]));

/** Today's date in local time, as YYYY-MM-DD. */
function localDate(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * Checks the values given to `--init` and fills in the defaults: source
 * `chat`, today's local date, and ui `no`. The title and the request become
 * one line, each run of whitespace one space, and a double quote in the
 * request becomes a single quote. The intent, tier, source, date, and ui must
 * pass the frontmatter patterns, and the branch is one word.
 */
export function initValues(given: Partial<Record<InitKey, string>>, today = localDate()): { values: InitValues } | { error: string } {
  for (const key of INIT_REQUIRED) {
    if (given[key] === undefined) return { error: `--init needs --${key}` };
  }
  const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
  const values: InitValues = {
    title: oneLine(given.title as string),
    slug: given.slug as string,
    request: oneLine(given.request as string).replace(/"/g, "'"),
    intent: given.intent as string,
    tier: given.tier as string,
    branch: given.branch as string,
    source: given.source ?? "chat",
    date: given.date ?? today,
    ui: given.ui ?? "no",
  };
  if (values.title === "") return { error: "--title is empty" };
  if (values.request === "") return { error: "--request is empty" };
  if (!SLUG.test(values.slug)) {
    return { error: `--slug ${JSON.stringify(values.slug)} must be words of lower-case letters and digits joined by single hyphens` };
  }
  for (const key of ["intent", "tier", "source", "date", "ui"] as const) {
    if (!FRONTMATTER_PATTERNS[key].test(values[key])) return { error: `invalid value ${JSON.stringify(values[key])} for --${key}` };
  }
  if (!/^\S+$/.test(values.branch)) return { error: `--branch ${JSON.stringify(values.branch)} must be one word without whitespace` };
  return { values };
}

/** The slot a placeholder line names, `<!-- todo: <slot> -->`: the title in lower case unless listed here. */
const SLOTS: Record<string, string> = { "TL;DR": "tldr", "IS / GAP ledger": "ledger" };

function placeholder(title: string): string {
  return `<!-- todo: ${SLOTS[title] ?? title.toLowerCase()} -->`;
}

/** The four standard final gates, each with its `Do` text. */
const FINAL_GATES = [
  ["F1 — Plan compliance", "every Must Have exists and every Must NOT Have is absent"],
  ["F2 — Code quality", "the project's test, lint, and build commands against the baseline, and the slop pass"],
  ["F3 — Scenario QA", "every todo's QA scenario"],
  ["F4 — Scope fidelity", "an independent result review against the build baseline"],
] as const;

/**
 * The two files `--init` writes. The spec is a draft with every section and
 * Scope subsection in order, `## Behavior` directly after `## TL;DR`, T0, a
 * todo template, the four final gates, and a placeholder line in every empty
 * slot. The template's fields hold no value, so a template left in place
 * cannot reach `planned`. The evidence index holds the baseline, or
 * `"nonGit": true` when `baseline` is null. The slug in T0's commit subject
 * carries no collision suffix; the stem may.
 */
export function planSkeleton(values: InitValues, stem: string, baseline: { revision: string; dirty: string[] } | null): { spec: string; evidence: string } {
  const front: Record<(typeof FRONTMATTER_KEYS)[number], string> = {
    title: values.title,
    request: `"${values.request}"`,
    source: values.source,
    date: values.date,
    status: "draft",
    tier: values.tier,
    intent: values.intent,
    branch: values.branch,
    ui: values.ui,
    review: values.tier === "architecture" ? "required" : "optional",
    review_round: "0",
  };
  const t0: Record<(typeof TODO_FIELDS)[number], string> = {
    Do: "copy the plan directory into `docs/plans/` when it is not already there, and commit it unless git ignores it",
    "Must not": "overwrite a conflicting destination",
    "Closes gap": "none",
    "Depends on": "none",
    References: "this file",
    Acceptance: `\`test -f docs/plans/${stem}/${stem}.md\` exits 0`,
    "QA scenario": "happy — the plan directory is in `docs/plans/`, and committed unless git ignores it; failure — n/a",
    Strict: "no",
    Commit: `yes — \`docs(plans): add ${values.slug} plan\``,
  };
  // The template has Serves after Closes gap, where a plan with Behavior lines needs it.
  const template = TODO_FIELDS.flatMap((field) => (field === "Closes gap" ? [field, "Serves"] : [field]));
  // A section's body is a list of blocks, and a blank line separates blocks.
  const sub = (title: string, ...blocks: string[][]): string[][] => [[`### ${title}`], ...blocks];
  const body = (title: string): string[][] => {
    switch (title) {
      case "Scope":
        return SCOPE_SUBSECTIONS.flatMap((s) => sub(s, [placeholder(s)]));
      case "Questions":
        return ["Product", "Technical"].flatMap((s) => sub(s, [placeholder(s)]));
      case "Execution strategy":
        return [["Build with `plan-builder`: T0, then each wave in this order, then the final wave, without stopping to ask; fix a failing todo and rerun its checks until they pass."], ["- T0 runs alone before wave 1."], ["<!-- todo: waves -->"]];
      case "Todos":
        return [
          ["A todo passes its Acceptance and every QA part, commits when it says `Commit: yes`, and only then turns `- [ ] Open` into `- [x] Done`; the final wave is exempt."],
          ...sub("T0 — Copy the plan into the project", ["- [ ] Open", ...TODO_FIELDS.map((field) => `- ${field}: ${t0[field]}`)]),
          ...sub("T1 — Title", ["- [ ] Open", ...template.map((field) => `- ${field}:`)]),
        ];
      case "Final verification wave":
        return [...FINAL_GATES.flatMap(([gate, todo]) => sub(gate, ["- [ ] Open", `- Do: ${todo}`, "- Commit: no"])), ["<!-- todo: ui line, or the Automated UI QA todo -->"]];
      case "Success criteria":
        return [["| Gap | Closed by | Proof |", "| --- | --- | --- |"], [placeholder(title)]];
      default:
        return [[placeholder(title)]];
    }
  };
  const titles = [SECTIONS[0], "Behavior", ...SECTIONS.slice(1)];
  const blocks: string[][] = [["---", ...FRONTMATTER_KEYS.map((key) => `${key}: ${front[key]}`), "---"], ["<!-- markdownlint-disable-next-line MD025 -->", `# ${values.title}`], [linksLine(stem)], ...titles.flatMap((title) => [[`## ${title}`], ...body(title)])];
  const base = baseline === null ? `{ "nonGit": true, "dirty": [], "checks": [] }` : `{ "revision": ${JSON.stringify(baseline.revision)}, "dirty": ${JSON.stringify(baseline.dirty)}, "checks": [] }`;
  return {
    spec: `${blocks.map((b) => b.join("\n")).join("\n\n")}\n`,
    evidence: `# Evidence index: ${values.title}\n\n\`\`\`json\n{ "schemaVersion": ${SCHEMA_VERSION}, "citations": [], "coverage": [], "frontier": [], "flows": [], "baseline": ${base} }\n\`\`\`\n`,
  };
}

/** True when the path exists as any kind of entry, a dangling symlink included. */
function entryExists(abs: string): boolean {
  return lstatSync(abs, { throwIfNoEntry: false }) !== undefined;
}

/** A new, empty directory in `parent` with a random name, made with the default mode. */
function makeTempDir(parent: string, prefix: string): string {
  for (;;) {
    const dir = join(parent, `${prefix}${randomBytes(6).toString("hex")}`);
    try {
      mkdirSync(dir);
      return dir;
    } catch (error) {
      if ((error as { code?: string }).code !== "EEXIST") throw error;
    }
  }
}

/**
 * `--init`: creates `docs/plans/<stem>/` under the root, `<stem>` being
 * `<date>-<slug>`, with the two files of planSkeleton, and returns the spec
 * path relative to the root. It reads the HEAD revision and the dirty paths
 * before it creates anything. When `docs/plans/<stem>` exists, as any kind of
 * entry, it tries `<stem>-2`, then `-3`, and so on. It builds the files in a
 * temporary sibling directory and renames that into place, so a failure
 * leaves no partial plan directory. It never overwrites a file or merges into
 * an existing directory, and it refuses a `docs` or `docs/plans` that
 * resolves outside the root.
 */
export function initPlan(values: InitValues, root: string): { plan: string } | { error: string } {
  let realRoot: string;
  try {
    realRoot = realpathSync(root);
    if (!statSync(realRoot).isDirectory()) return { error: `the root ${JSON.stringify(root)} is not a directory` };
  } catch {
    return { error: `cannot read the root ${JSON.stringify(root)}` };
  }
  const inside = (abs: string) => abs.startsWith(realRoot.endsWith(sep) ? realRoot : realRoot + sep);
  const baseline = isGitRoot(root) ? headAndDirty(root) : null;
  const plans = join(root, "docs", "plans");
  for (const [abs, name] of [
    [join(root, "docs"), "docs"],
    [plans, "docs/plans"],
  ] as const) {
    if (!entryExists(abs)) {
      try {
        mkdirSync(abs);
      } catch (error) {
        return { error: `cannot create ${name}: ${(error as Error).message}` };
      }
      continue;
    }
    let real: string;
    try {
      real = realpathSync(abs);
    } catch {
      return { error: `${name} cannot be resolved` };
    }
    if (!inside(real)) return { error: `${name} resolves outside the root` };
    if (!statSync(real).isDirectory()) return { error: `${name} is not a directory` };
  }
  const base = `${values.date}-${values.slug}`;
  for (let n = 1; ; n++) {
    const stem = n === 1 ? base : `${base}-${n}`;
    const target = join(plans, stem);
    if (entryExists(target)) continue;
    const { spec, evidence } = planSkeleton(values, stem, baseline);
    let tmp: string;
    try {
      tmp = makeTempDir(plans, `.${base}-`);
    } catch (error) {
      return { error: `cannot create a temporary directory in docs/plans: ${(error as Error).message}` };
    }
    try {
      writeFileSync(join(tmp, `${stem}.md`), spec, { flag: "wx" });
      writeFileSync(join(tmp, `${stem}${SIBLINGS.evidenceIndex}`), evidence, { flag: "wx" });
      renameSync(tmp, target);
    } catch (error) {
      rmSync(tmp, { recursive: true, force: true });
      // Another process took the name in the meantime: try the next one.
      if (entryExists(target)) continue;
      return { error: `cannot create docs/plans/${stem}: ${(error as Error).message}` };
    }
    return { plan: `docs/plans/${stem}/${stem}.md` };
  }
}

/** The validator contract, beside the script's own directory. */
function contractPath(): string {
  return fileURLToPath(new URL("../references/validator-contract.md", import.meta.url));
}

/**
 * `--grammar`: the Plan grammar and Field caps sections of the validator
 * contract, as they stand: from the line `## Plan grammar` up to, and not
 * including, the next `## ` heading after `## Field caps`. It reads the
 * contract only when called, so a copy of the script alone still validates.
 */
export function grammarText(path = contractPath()): { text: string } | { error: string } {
  const bytes = readBytes(path);
  if (bytes === null) return { error: `cannot read ${path}` };
  const lines = scanLines(bytes.toString("utf8"));
  const heading = (from: number, match: (text: string) => boolean) => lines.findIndex((l, i) => i >= from && !l.fenced && !l.fenceMarker && match(l.text.trimEnd()));
  const start = heading(0, (t) => t === "## Plan grammar");
  if (start === -1) return { error: `${path} has no '## Plan grammar' heading` };
  const caps = heading(start + 1, (t) => t === "## Field caps");
  if (caps === -1) return { error: `${path} has no '## Field caps' heading after '## Plan grammar'` };
  const next = heading(caps + 1, (t) => t.startsWith("## "));
  const body = lines.slice(start, next === -1 ? lines.length : next).map((l) => l.text);
  while (body.length > 0 && body[body.length - 1].trim() === "") body.pop();
  return { text: body.join("\n") };
}

/* ── entry point ───────────────────────────────────────────────────────────── */

export type Options = { root?: string; review?: boolean; resume?: boolean };

export function validatePlan(planPath: string, options: Options = {}): ValidationResult {
  const root = resolve(options.root ?? process.cwd());
  const mode: Mode = options.resume ? "resume" : options.review ? "review" : "plan";
  const absPlan = resolve(root, planPath);
  const planRel = absPlan.startsWith(root + sep)
    ? absPlan
        .slice(root.length + 1)
        .split(sep)
        .join("/")
    : planPath;
  const files = planFiles(planRel);
  const result: ValidationResult = {
    schemaVersion: 1,
    validationMode: mode,
    plan: planRel,
    files: { plan: files.plan, evidenceIndex: files.evidenceIndex, reviews: files.reviews, gateRecord: files.gateRecord, build: files.build },
    errors: [],
    gaps: [],
    planDigest: null,
    sourceDigests: {},
    expectedVerdict: null,
    recordedVerdict: null,
    gateRecordDigest: null,
    gateEligible: false,
    resumeEligible: false,
    nextTodo: null,
    activeTodo: null,
    recoveryRequired: false,
    unresolvedAction: null,
    requiredRechecks: [],
    reconcileBoxes: [],
    drift: [],
    exitCode: 0,
  };
  const ctx: Context = { file: planRel, root, files, errors: result.errors, gaps: result.gaps, capGaps: [] };
  const bytes = readBytes(absPlan);
  if (bytes === null) {
    err(ctx, "UNREADABLE", 0, `cannot read plan ${planPath}`);
    result.exitCode = 2;
    return result;
  }
  const sibling = (rel: string): string | null => {
    const b = readBytes(resolve(root, rel));
    return b === null ? null : b.toString("utf8");
  };
  const dirName = files.dir.split("/").pop() ?? "";
  if (dirName !== files.stem) {
    err(ctx, "PLAN_FILES", 1, `a plan lives in a directory named after it: expected .../${files.stem}/${files.stem}.md, got ${planRel}`);
  }
  const text = bytes.toString("utf8");
  const evidenceText = sibling(files.evidenceIndex);
  const plan = parsePlan(text, evidenceText ?? undefined);
  const digest = canonicalSpecDigest(text, evidenceText ?? "");
  result.planDigest = digest;
  // Only a plan that git ignores gets the key, so the output of any other plan stays as it was.
  const ignored = planIgnored(root, planRel);
  if (ignored) result.planIgnored = true;
  // Only a plan with slices gets the slice keys, so the output of any other plan stays as it was.
  if (plan.slices.length > 0) result.slices = plan.slices.map(({ id, name, branch, todos }) => ({ id, name, branch, todos }));
  validateStructure(ctx, plan);
  // An overlap in `Owns` is advice: like a soft cap, it never decides a verdict.
  ctx.capGaps.push(...ownsOverlapLines(plan));
  // A running build keeps the plan it was approved with, so resume mode does not weigh it.
  if (mode !== "resume") {
    const size = bytes.length + (evidenceText === null ? 0 : Buffer.byteLength(evidenceText, "utf8"));
    if (size > MAX_PLAN_BYTES) {
      err(ctx, "PLAN_SIZE", 1, `the spec and the evidence index hold ${size} bytes together; a plan holds at most ${MAX_PLAN_BYTES}, so cut scope or split it into separate plans`);
    }
  }

  const currentReader: SourceReader = (path) => {
    const safe = safeResolve(root, path);
    return "error" in safe ? null : readBytes(safe.abs);
  };
  const buildText = sibling(files.build);
  const citations = mode === "resume" ? validateEvidenceIndexQuiet(ctx, plan) : validateEvidenceIndex(ctx, plan, currentReader, { planned: buildText !== null ? "lenient" : "strict" });
  for (const c of citations.values()) {
    if (c.kind === "source")
      result.sourceDigests[str(c.path)] = (() => {
        const b = currentReader(str(c.path));
        return b === null ? null : sha256(b);
      })();
  }
  // The writer's and the reviewer's runs refuse a changed built todo; resume mode checks the whole record.
  if (mode !== "resume") validateBuiltTodos(ctx, plan, buildText);

  const reviewsText = mode === "plan" ? null : sibling(files.reviews);
  const bundle = mode === "plan" ? null : loadReview(reviewsText, sibling(files.gateRecord));
  if (bundle) {
    const reviewCtx = mode === "resume" ? { ...ctx, errors: [] as Finding[] } : ctx;
    const review = validateReview(reviewCtx, plan, bundle, citations, digest, currentReader);
    if (mode === "resume") {
      // Current-source drift is expected during a build, and boxes move on after the approval,
      // so the plan's scope may too; keep only record-shape errors.
      for (const e of reviewCtx.errors) {
        if (e.code !== "SOURCE_DRIFT" && e.code !== "STALE_REVIEW" && e.code !== "SCOPE") ctx.errors.push(e);
      }
    }
    result.expectedVerdict = review.expected;
    result.recordedVerdict = review.recorded;
    result.gateRecordDigest = review.digest;
    Object.assign(result.sourceDigests, review.sources);
    if (mode === "review") result.gateEligible = review.eligible && result.errors.length === 0;
  }
  if (mode === "resume" && bundle) {
    const inGit = isGitRoot(root);
    const resume = validateResume(ctx, plan, bundle, buildText, digest, inGit, ignored);
    result.resumeEligible = resume.eligible && result.errors.length === 0;
    result.nextTodo = resume.nextTodo;
    result.activeTodo = resume.activeTodo;
    result.recoveryRequired = resume.recoveryRequired;
    result.unresolvedAction = resume.unresolvedAction;
    result.requiredRechecks = resume.requiredRechecks;
    result.reconcileBoxes = resume.reconcileBoxes;
    result.drift = resume.drift;
    if (plan.slices.length > 0) {
      const slice = resume.nextTodo === null ? undefined : sliceOf(plan, resume.nextTodo);
      result.nextSlice = slice?.id ?? null;
      result.sliceStart = slice !== undefined && resume.activeTodo === null && slice.todos[0] === resume.nextTodo;
      // A slice boundary is a state, not an error: the next slice waits for a review of its own.
      // A gate record without a scope covers every slice.
      const scope = bundle.record?.scope;
      if (resume.activeTodo === null && resume.nextTodo !== null && typeof scope === "string") {
        const next = slicePosition(plan, resume.nextTodo);
        if (next !== scope) {
          result.sliceReview = next;
          result.resumeEligible = false;
        }
      }
    }
    // Only a build whose plan change the receipt command would refuse now gets the key.
    const record = buildRecord(buildText);
    if (record !== null && !("error" in record) && isObject(record.value) && record.value.schemaVersion === SCHEMA_VERSION && Array.isArray(record.value.receipts)) {
      const refusal = amendRefusal(record.value.receipts, reviewsText);
      if (refusal !== null) result.amendRefusal = refusal;
    }
    if (resume.planOnlyClose !== undefined) result.planOnlyClose = resume.planOnlyClose;
    if (resume.exit2) {
      result.gaps.push(...ctx.capGaps);
      result.exitCode = 2;
      return result;
    }
    // Only a build whose wave state or next wave calls for one gets each wave key.
    const wave = waveKeys(plan, resume, root, inGit, result.resumeEligible && result.errors.length === 0);
    if (wave.parallel) result.parallel = wave.parallel;
    if (wave.ready) result.ready = wave.ready;
    if (wave.kept) result.kept = wave.kept;
    if (wave.receipt) result.receipt = wave.receipt;
    if (wave.launched) result.launched = wave.launched;
    ctx.capGaps.push(...wave.gaps);
  }
  // Soft caps and vague words never decide a verdict, so they join the gaps list only now.
  result.gaps.push(...ctx.capGaps);
  result.exitCode = result.errors.length > 0 ? 1 : 0;
  return result;
}

/** Structure-only index check used on resume, where citations are checked
 * against the baseline snapshot instead of the current files. */
function validateEvidenceIndexQuiet(ctx: Context, plan: ParsedPlan): Map<string, Citation> {
  const quiet: Context = { ...ctx, errors: [], gaps: [], capGaps: [] };
  const citations = validateEvidenceIndex(quiet, plan, () => Buffer.alloc(0), { planned: "lenient" });
  for (const e of quiet.errors) {
    if (!["CITATION", "EXCERPT", "CITATION_DRIFT"].includes(e.code)) ctx.errors.push(e);
  }
  return citations;
}

/* ── the prior copy for a re-review ────────────────────────────────────────── */

type PriorOutcome = { code: number; lines: string[] };

/** The gate record's planDigest and round, or an error line when it cannot be read. */
function gateDigest(abs: string): { planDigest: string; round: number } | { error: string } {
  const bytes = readBytes(abs);
  if (bytes === null) return { error: "cannot read the gate record" };
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString("utf8"));
  } catch {
    return { error: "the gate record is not JSON" };
  }
  if (!isObject(value) || typeof value.planDigest !== "string" || !Number.isInteger(value.round)) return { error: "the gate record has no planDigest or round" };
  return { planDigest: value.planDigest, round: value.round as number };
}

/**
 * `--keep-prior`: when the gate record's planDigest equals the current spec
 * digest, copies the spec and the evidence index verbatim to
 * `<stem>.prior.md` and `<stem>.prior.evidence-index.md`, replacing older
 * copies with private files as `replaceEntries` says. Otherwise exit 1, and
 * nothing is written. Runs no git.
 */
export function keepPrior(root: string, planPath: string): PriorOutcome {
  const files = planFiles(resolve(root, planPath));
  const spec = readBytes(files.plan);
  if (spec === null) return { code: 2, lines: [`error: cannot read plan ${planPath}`] };
  const evidence = readBytes(files.evidenceIndex);
  if (evidence === null) return { code: 2, lines: ["error: cannot read the evidence index"] };
  const gate = gateDigest(files.gateRecord);
  if ("error" in gate) return { code: 2, lines: [`error: ${gate.error}`] };
  if (canonicalSpecDigest(spec.toString("utf8"), evidence.toString("utf8")) !== gate.planDigest) {
    return { code: 1, lines: [`prior: not kept — the spec no longer matches round ${gate.round}`] };
  }
  const replaced = replaceEntries(files.plan, [
    [files.priorEvidenceIndex, evidence],
    [files.prior, spec],
  ]);
  if (replaced !== null) return { code: 2, lines: [`error: ${replaced}`] };
  return { code: 0, lines: [`prior: kept round ${gate.round}`] };
}

/** Removes the entry at `path` itself, a link included, never what a link points to. Absent is fine. */
function unlinkEntry(path: string): void {
  try {
    unlinkSync(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
}

/**
 * Replaces each destination's directory entry with a new private regular file
 * holding its bytes, and writes under no other name. Every destination must
 * sit in the plan's own directory, and none may be a directory; otherwise
 * nothing is written. It removes each old entry without following it, then
 * creates the file under the same name with O_CREAT | O_EXCL | O_NOFOLLOW and
 * mode 0600: a link's target, or another name of a hard-linked file, is left
 * alone, and no umask can widen the copy's access. When any step fails, it
 * removes every copy it created, so no copy is left half written, and returns
 * the reason; `--changes` then reports the copies missing. Returns null on
 * success.
 */
function replaceEntries(planAbs: string, entries: [string, Buffer][]): string | null {
  const dir = dirname(planAbs);
  for (const [dest] of entries) {
    if (dirname(dest) !== dir) return `${basename(dest)} is not in the plan directory`;
    try {
      if (lstatSync(dest).isDirectory()) return `${basename(dest)} is a directory`;
    } catch {
      // Absent: it is created.
    }
  }
  const created: string[] = [];
  try {
    for (const [dest] of entries) unlinkEntry(dest);
    for (const [dest, bytes] of entries) {
      // O_EXCL fails when any entry, a link included, took the name since it was removed.
      const fd = openSync(dest, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW, 0o600);
      created.push(dest);
      try {
        writeFileSync(fd, bytes);
      } finally {
        closeSync(fd);
      }
    }
    return null;
  } catch (e) {
    for (const dest of created) {
      try {
        unlinkEntry(dest);
      } catch {
        // The reason below names the first failure; a copy that cannot be removed fails --changes as missing or mismatched.
      }
    }
    return `cannot write the prior copy: ${e instanceof Error ? e.message : String(e)}`;
  }
}

/**
 * `--changes`: when both prior files exist and their canonical spec digest
 * equals the gate record's planDigest, prints `prior: matches round <n>`, then
 * `git diff --no-index` from each prior file to its current file. A missing or
 * mismatched copy runs no git and exits 1. It classifies nothing.
 */
export function priorChanges(root: string, planPath: string): PriorOutcome {
  const base = resolve(root);
  const files = planFiles(resolve(base, planPath));
  const gate = gateDigest(files.gateRecord);
  if ("error" in gate) return { code: 2, lines: [`error: ${gate.error}`] };
  const prior = readBytes(files.prior);
  const priorEvidence = readBytes(files.priorEvidenceIndex);
  if (prior === null || priorEvidence === null) return { code: 1, lines: ["prior: missing"] };
  if (canonicalSpecDigest(prior.toString("utf8"), priorEvidence.toString("utf8")) !== gate.planDigest) {
    return { code: 1, lines: ["prior: mismatch — recheck the whole scope"] };
  }
  const rel = (abs: string): string =>
    abs.startsWith(base + sep)
      ? abs
          .slice(base.length + 1)
          .split(sep)
          .join("/")
      : abs;
  const lines = [`prior: matches round ${gate.round}`];
  for (const [from, to] of [
    [files.prior, files.plan],
    [files.priorEvidenceIndex, files.evidenceIndex],
  ]) {
    // At git 2.47.3, --no-index implies --exit-code: 0 is no difference, 1 a difference; a missing path also exits 1, with stderr.
    const p = spawnSync("git", ["diff", "--no-index", "--no-color", "--no-ext-diff", "--", rel(from), rel(to)], {
      cwd: base,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_CONFIG_NOSYSTEM: "1" },
      maxBuffer: 1024 * 1024 * 1024,
    });
    const stderr = p.stderr?.toString("utf8") ?? "";
    if (p.error || (p.status !== 0 && p.status !== 1) || stderr !== "") {
      return { code: 2, lines: [stderr.trimEnd() || `error: git diff did not run: ${p.error?.message ?? `exit ${String(p.status)}`}`] };
    }
    const out = (p.stdout ?? Buffer.alloc(0)).toString("utf8").replace(/\n$/, "");
    if (out !== "") lines.push(out);
  }
  return { code: 0, lines };
}

export const USAGE = `Usage: validate-plan <plan> [--review [--resume]] [--root <project>] [--json]
       validate-plan <plan> --todo <T<n>|F<n>> [--slot <path>] [--root <project>]
       validate-plan <plan> --gate-skeleton [--root <project>]
       validate-plan <plan> (--keep-prior | --changes) [--root <project>]
       validate-plan --init --title <title> --slug <slug> --request <text>
         --intent <intent> --tier <tier> --branch <branch>
         [--source <chat|ticket:<id>>] [--date <YYYY-MM-DD>] [--ui <yes|no>] [--root <project>]
       validate-plan --grammar

Checks a plan-writer plan (default), its latest plan-review gate record
(--review), or a plan-builder resume state (--review --resume). <plan> is
docs/plans/<stem>/<stem>.md; the four sibling files are found beside it.

  --review        Also check the latest '### Round <n>' in <stem>.reviews.md
                  against <stem>.gate-record.json and report gateEligible.
                  Exit 0 is not approval: read gateEligible.
  --resume        With --review: verify the approval against the build
                  baseline and the receipt chain in <stem>.build.md against
                  the current project, and report resumeEligible and nextTodo,
                  and for a plan with slices nextSlice and sliceStart.
  --todo <id>     Print one todo or final gate with its slice, the gaps it
                  closes, the Behavior lines it serves, its dependencies, its
                  strict areas, the check ids its pass receipt must record,
                  and the Design subsections it names. Does not validate.
  --slot <path>   With --todo T<n>: also print the slot rules for a child
                  that builds the todo in the slot at <path>: where it
                  commits, where it writes its checks and commit id, and the
                  todo digest. Needs the build file's run directory and the
                  todo's Owns.
  --gate-skeleton Print a gate record for the next round with every required
                  target in an obligation and every status unverified, for the
                  reviewer to fill in. Does not validate.
  --keep-prior    When the gate record's planDigest equals the current spec
                  digest, copy the spec and the evidence index verbatim to
                  <stem>.prior.md and <stem>.prior.evidence-index.md,
                  replacing older copies: each old entry is removed, a link
                  never followed, and a new 0600 file created under its name.
                  A failed write removes the copies it created. Otherwise
                  exit 1, writing nothing.
  --changes       When both prior files exist and their digest equals the
                  gate record's planDigest, print 'prior: matches round <n>'
                  and git diff --no-index from each prior file to its current
                  file, and exit 0. A missing or mismatched copy prints
                  'prior: missing' or 'prior: mismatch', runs no git, and
                  exits 1. A git failure exits 2 with git's stderr.
  --init          Create a new plan directory, docs/plans/<date>-<slug>/ under
                  the root, with the spec and evidence index skeletons, and
                  print the spec path. When that name exists, -2, -3, and so on
                  are tried; nothing is overwritten. Defaults: --source chat,
                  --date today, --ui no. Takes no plan path. A bad argument
                  exits 2 and writes nothing.
  --grammar       Print the Plan grammar and Field caps sections of
                  references/validator-contract.md. Takes no other argument.
  --root <dir>    Project root for citations, snapshots, and --init.
                  Default: cwd.
  --json          Print one JSON object instead of text findings.
  --help          Show this message.

Exit codes: 0 structurally consistent; 1 invalid structure, inconsistent
evidence, or unexpected drift; 2 invalid arguments or unreadable input.
Never edits files, except that --init creates a new plan directory and
--keep-prior writes the prior copy, and never calls a model, fetches a URL,
or runs plan commands.`;

export function main(argv: string[], write: (text: string) => void = (t) => console.log(t)): number {
  let plan: string | null = null;
  let root: string | undefined;
  let review = false;
  let resume = false;
  let json = false;
  let todo: string | null = null;
  let slot: string | null = null;
  let skeleton = false;
  let init = false;
  let grammar = false;
  let keep = false;
  let changes = false;
  const given: Partial<Record<InitKey, string>> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      write(USAGE);
      return 0;
    }
    const initKey = INIT_FLAGS.get(arg);
    if (arg === "--review") review = true;
    else if (arg === "--resume") resume = true;
    else if (arg === "--json") json = true;
    else if (arg === "--gate-skeleton") skeleton = true;
    else if (arg === "--init") init = true;
    else if (arg === "--grammar") grammar = true;
    else if (arg === "--keep-prior") keep = true;
    else if (arg === "--changes") changes = true;
    else if (initKey) {
      const value = argv[++i];
      if (value === undefined) {
        write(`error: ${arg} needs a value`);
        return 2;
      }
      if (initKey in given) {
        write(`error: ${arg} is given twice`);
        return 2;
      }
      given[initKey] = value;
    } else if (arg === "--todo") {
      todo = argv[++i] ?? null;
      if (!todo || !/^(T\d+|F\d+|UI)$/.test(todo)) {
        write("error: --todo needs a todo or gate id such as T3 or F2");
        return 2;
      }
    } else if (arg === "--slot") {
      slot = argv[++i] ?? null;
      if (!slot) {
        write("error: --slot needs a directory");
        return 2;
      }
    } else if (arg === "--root") {
      root = argv[++i];
      if (!root) {
        write("error: --root needs a directory");
        return 2;
      }
    } else if (arg.startsWith("-")) {
      // --init and --grammar answer every bad argument with one error line.
      const brief = argv.includes("--init") || argv.includes("--grammar");
      write(brief ? `error: unknown argument '${arg}'` : `error: unknown argument '${arg}'\n${USAGE}`);
      return 2;
    } else if (plan === null) plan = arg;
    else {
      write(`error: unexpected argument '${arg}'`);
      return 2;
    }
  }
  if (slot !== null && (todo === null || !/^T\d+$/.test(todo))) {
    write("error: --slot needs --todo with a todo id such as T3");
    return 2;
  }
  if (init) {
    const other = (
      [
        ["--review", review],
        ["--resume", resume],
        ["--json", json],
        ["--todo", todo !== null],
        ["--gate-skeleton", skeleton],
        ["--grammar", grammar],
        ["--keep-prior", keep],
        ["--changes", changes],
      ] as const
    ).find(([, on]) => on);
    if (other) {
      write(`error: --init cannot be combined with ${other[0]}`);
      return 2;
    }
    if (plan !== null) {
      write("error: --init takes no plan path");
      return 2;
    }
    const checked = initValues(given);
    if ("error" in checked) {
      write(`error: ${checked.error}`);
      return 2;
    }
    let made: { plan: string } | { error: string };
    try {
      made = initPlan(checked.values, resolve(root ?? process.cwd()));
    } catch (error) {
      made = { error: (error as Error).message };
    }
    if ("error" in made) {
      write(`error: ${made.error}`);
      return 2;
    }
    write(made.plan);
    return 0;
  }
  const stray = Object.keys(given)[0];
  if (stray !== undefined) {
    write(`error: --${stray} needs --init`);
    return 2;
  }
  if (grammar) {
    if (argv.length !== 1) {
      write("error: --grammar takes no plan path and no other argument");
      return 2;
    }
    const printed = grammarText();
    if ("error" in printed) {
      write(`error: ${printed.error}`);
      return 2;
    }
    write(printed.text);
    return 0;
  }
  if (plan === null) {
    write(`error: a plan path is required\n${USAGE}`);
    return 2;
  }
  if (keep || changes) {
    const flag = keep ? "--keep-prior" : "--changes";
    const other = (
      [
        ["--changes", keep && changes],
        ["--review", review],
        ["--resume", resume],
        ["--json", json],
        ["--todo", todo !== null],
        ["--gate-skeleton", skeleton],
      ] as const
    ).find(([, on]) => on);
    if (other) {
      write(`error: ${flag} cannot be combined with ${other[0]}`);
      return 2;
    }
    const outcome = keep ? keepPrior(resolve(root ?? process.cwd()), plan) : priorChanges(resolve(root ?? process.cwd()), plan);
    for (const line of outcome.lines) write(line);
    return outcome.code;
  }
  if (resume && !review) {
    write("error: --resume requires --review");
    return 2;
  }
  if (todo !== null || skeleton) {
    if (todo !== null && skeleton) {
      write("error: --todo and --gate-skeleton cannot be combined");
      return 2;
    }
    const base = resolve(root ?? process.cwd());
    const absPlan = resolve(base, plan);
    const files = planFiles(absPlan);
    const text = readBytes(absPlan)?.toString("utf8");
    if (text === undefined) {
      write(`error: cannot read plan ${plan}`);
      return 2;
    }
    const evidence = readBytes(files.evidenceIndex)?.toString("utf8");
    const parsed = parsePlan(text, evidence);
    if (skeleton) {
      write(JSON.stringify(gateSkeleton(parsed, base, canonicalSpecDigest(text, evidence ?? "")), null, 2));
      return 0;
    }
    const planRel = absPlan.startsWith(base + sep)
      ? absPlan
          .slice(base.length + 1)
          .split(sep)
          .join("/")
      : plan;
    const brief = todoBrief(parsed, todo as string, { planIgnored: planIgnored(base, planRel) });
    if (brief === null) {
      write(`error: the plan has no ${todo}`);
      return 2;
    }
    if (slot === null) {
      write(brief.trimEnd());
      return 0;
    }
    const slotTodo = parsed.todos.find((t) => t.id === todo) as Todo;
    if (slotTodo.owns.length === 0) {
      write(`error: --slot needs a todo with Owns; ${todo} has none`);
      return 2;
    }
    const slotAbs = resolve(base, slot);
    if (!statSync(slotAbs, { throwIfNoEntry: false })?.isDirectory()) {
      write(`error: the slot ${slot} is not a directory`);
      return 2;
    }
    const record = buildRecord(readBytes(files.build)?.toString("utf8") ?? null);
    const runDir = record !== null && !("error" in record) && isObject(record.value) ? runDirOf(base, record.value, isGitRoot(base)) : null;
    if (runDir === null) {
      write(`error: --slot needs the run directory of the build file ${files.build}`);
      return 2;
    }
    write(`${brief.trimEnd()}\n\n${slotRules(slotTodo, slotAbs, runDir)}`);
    return 0;
  }
  let result: ValidationResult;
  try {
    result = validatePlan(plan, { root, review, resume });
  } catch (error) {
    write(`error: ${(error as Error).message}`);
    return 2;
  }
  if (json) write(JSON.stringify(result, null, 2));
  else {
    for (const e of result.errors) write(`ERROR[${e.code}] ${e.file}:${e.line} ${e.message}`);
    for (const g of result.gaps) write(`GAP ${g}`);
    const parts = [`${result.plan}: ${result.validationMode} mode`, `${result.errors.length} errors`];
    if (result.validationMode !== "plan") parts.push(`expected verdict ${result.expectedVerdict ?? "none"}`, `gateEligible ${result.gateEligible}`);
    if (result.validationMode === "resume") parts.push(`resumeEligible ${result.resumeEligible}`, `next ${result.nextTodo ?? "none"}`);
    write(parts.join("; "));
    // The wave hint is advice for the writer: plan mode only, and it never changes the exit code.
    if (result.validationMode === "plan" && result.exitCode !== 2) {
      const base = resolve(root ?? process.cwd());
      const absPlan = resolve(base, plan);
      const text = readBytes(absPlan)?.toString("utf8");
      if (text !== undefined) write(waveHint(parsePlan(text, readBytes(planFiles(absPlan).evidenceIndex)?.toString("utf8"))));
    }
  }
  return result.exitCode;
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)));
}
