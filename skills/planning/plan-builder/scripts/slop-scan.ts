#!/usr/bin/env bun
/**
 * slop-scan — compares the project with the last recorded snapshot of a
 * plan-builder build and reports new lines that break the slop limits:
 * comment share, narrating comments, suppressions without a reason, emoji,
 * debug leftovers, commented-out code, and, with --message, the commit
 * message. Size is reported as a number and never as a hit. `--help` prints
 * the arguments, the output, and the exit codes.
 *
 * The script writes nothing. Its only process is git with fixed flags. The
 * build record and the snapshots are read through the plan-review validator
 * installed beside this skill (`../../plan-review/scripts/validate-plan.ts`).
 * The plan directory, lockfiles, and env and key files are dropped by their
 * names before any of their bytes are read, so no output holds their text.
 */

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import type * as Validator from "../../plan-review/scripts/validate-plan.ts";

const VALIDATOR = resolve(dirname(import.meta.path), "../../plan-review/scripts/validate-plan.ts");

export const USAGE = `Usage: slop-scan <plan> [--root <project>] [--message <text>] [--keep]
       slop-scan <plan> [--root <project>] --build [--diff] [--keep]

Compares the working tree with a snapshot of the plan's build and checks the
new lines of each changed file. The base is the after-snapshot of the last
pass, fix, or amend receipt, or the baseline when there is none; with --build
it is the baseline. The plan directory, binary files, lockfiles, env files
(.env and .env.<name>, but not .env.example), and key files (.pem, .key, .p12,
.pfx) are left out.

  --message <text>  Also check this commit message. This is the form to chain
                    in front of a commit: it exits 1 only on a hit, and 0 when
                    the scan cannot run, which it reports as one line
                    "slop: not run — <reason>".
  --keep            Keep the file hits: report them and exit 0. A hit in the
                    commit message is never kept.
  --build           Scan the whole build, from the baseline, and list each
                    receipt that kept hits as "kept <todo>: <its note>".
  --diff            With --build: print the build's diff for a judgment read
                    instead, files with the most changed lines first, at most
                    1000 changed lines in all.
  --root <dir>      Project root. Default: cwd.
  --help            Show this message.

Prints "slop: clean — <n> changed lines, <m> files" when clean, with ", large"
above 400 changed lines or 10 files. Otherwise one line per hit,
"<path>:<line> <signal> — <what to do>", at most 12, then "and <n> more", the
size line, and one line that says what to do.

Exit codes: 0 clean, or hits kept with --keep; 1 hits; 2 a bad argument, a
missing build file, or an unreadable snapshot. With --message: 1 on a hit in
the message, or on a file hit without --keep; 0 otherwise.`;

type V = typeof Validator;
type Ref = { snapshot: string; manifestSha256: string; stateDigest: string };
type Row = { path: string; worktree: { state: string; sha256?: string } };
type Snapshot = { location: string; dir: string; rows: Map<string, Row> };
type Context = { v: V; root: string; inGit: boolean; planDir: string; baselineRef: Ref; baseRef: Ref; receipts: Record<string, unknown>[] };
type Changed = { path: string; lang: Lang | null; markdown: boolean; left: string; right: string; base: Buffer | null; current: Buffer | null; added: number; removed: number; newLines: number[] };
type Args = { plan: string; root: string; message?: string; keep: boolean; build: boolean; diff: boolean };

export type Signal = "comment-share" | "narration" | "suppression" | "commit-message" | "emoji" | "debug" | "dead-code";
export type Hit = { path: string; line: number; signal: Signal; fix: string };
export type Size = { lines: number; files: number; large: boolean };
export type ScanResult = { hits: Hit[]; counts: Record<Signal, number>; size: Size; kept: { todo: string; note: string }[] };

/** A problem that keeps the scan from running: a missing build file, an unreadable snapshot, or a failed git call. */
export class ScanError extends Error {}

const SIGNALS: Signal[] = ["comment-share", "narration", "suppression", "commit-message", "emoji", "debug", "dead-code"];
const MESSAGE = "commit message";
const MAX_HITS = 12;
const DIFF_BUDGET = 1000;
const LOCKFILES = new Set(["bun.lock", "bun.lockb", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "uv.lock", "poetry.lock", "Cargo.lock", "go.sum", "Package.resolved"]);
const KEY_EXTENSIONS = new Set([".pem", ".key", ".p12", ".pfx"]);
const GIT_ENV = { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_CONFIG_NOSYSTEM: "1" };

type Lang = {
  line: string[];
  block?: [string, string];
  keyword: RegExp;
  suppress: RegExp;
  attribute?: RegExp;
  stop: RegExp | null;
  print: RegExp | null;
};

const AST_GREP = /(?<![\w-])ast-grep-ignore(?![\w-])/;
const C_BLOCK: [string, string] = ["/*", "*/"];

const JS: Lang = {
  line: ["//"],
  block: C_BLOCK,
  keyword: /^(const|let|var)\s+\S+\s*[:=]|^(function|class|interface|enum)\s+\w+|^import\s.*(\bfrom\b|["'])|^export\s+(default|const|function|class|type|interface|\{|\*)|^(if|for|while|switch|catch)\s*\(/,
  suppress: /(?<![\w-])(biome-ignore(?:-all|-start|-end)?|eslint-disable(?:-next-line|-line)?|@ts-ignore|@ts-expect-error|@ts-nocheck|ast-grep-ignore)(?![\w-])/,
  stop: /^\s*debugger\s*;?\s*$/,
  print: /\bconsole\.(?:log|debug|info|trace|dir|table)\s*\(/,
};
const PYTHON: Lang = {
  line: ["#"],
  keyword: /^(def|class)\s+\w+|^(import|raise|elif|lambda)\s|^from\s+\S+\s+import\b|^(if|for|while|with|try|except|else)\b.*:$/,
  suppress: /(?<![\w-])(noqa|type:\s*ignore|ast-grep-ignore)(?![\w-])/,
  stop: /(?<![\w.])(breakpoint\s*\(\s*\)|i?pdb\.set_trace\s*\()/,
  print: /(?<![\w.])print\s*\(/,
};
const SWIFT: Lang = {
  line: ["//"],
  block: C_BLOCK,
  keyword: /^(let|var)\s+\w+\s*[:=]|^(func|struct|enum|protocol|extension|class)\s+\w+|^import\s+\w+$|^guard\s.*\belse\b/,
  suppress: /(?<![\w-])(swiftlint:disable(?::next|:this|:previous)?|swift-format-ignore(?:-file)?|ast-grep-ignore)(?![\w-])/,
  stop: /\braise\s*\(\s*SIGTRAP\s*\)/,
  print: /(?<![\w.])(print|debugPrint|dump)\s*\(/,
};
const GO: Lang = {
  line: ["//"],
  block: C_BLOCK,
  keyword: /^(func|defer)\s+[\w(]|^package\s+\w+$|^import\s+["(]|^(var|const)\s+\w+\s.*=|^\w+(,\s*\w+)*\s*:=/,
  suppress: /(?<![\w-])(nolint|ast-grep-ignore)(?![\w-])/,
  stop: /\bruntime\.Breakpoint\s*\(/,
  print: /\bfmt\.Print(?:ln|f)?\s*\(|(?<![\w.])print(?:ln)?\s*\(/,
};
const RUST: Lang = {
  line: ["//"],
  block: C_BLOCK,
  keyword: /^(fn|impl|pub|struct|enum|mod|trait)\s+[\w<(]|^let\s+(mut\s+)?\w+\s*[:=]|^use\s+[\w:]+(::|;)/,
  suppress: AST_GREP,
  attribute: /#!?\[allow\([^)]*\)\]/,
  stop: /\bdbg!\s*\(/,
  print: /\be?print(?:ln)?!\s*\(/,
};
const SHELL: Lang = {
  line: ["#"],
  keyword: /^(if\s+\[|for\s+\w+\s+in\b|local\s+\w+=|export\s+\w+=|set\s+-)|^(then|fi|do|done|esac)$/,
  suppress: AST_GREP,
  stop: null,
  print: /^\s*(echo|printf)\b/,
};
const YAML: Lang = { line: ["#"], keyword: /^-?\s*[\w.-]+:(\s+\S+)?$/, suppress: AST_GREP, stop: null, print: null };
const TOML: Lang = { line: ["#"], keyword: /^\[[\w.-]+\]$|^[\w.-]+\s*=\s*\S/, suppress: AST_GREP, stop: null, print: null };
const CSS: Lang = { line: [], block: C_BLOCK, keyword: /^@(media|import|supports|keyframes)\b/, suppress: AST_GREP, stop: null, print: null };
const HTML: Lang = { line: [], block: ["<!--", "-->"], keyword: /^<\/?[a-zA-Z][\w-]*(\s|>|\/>|$)/, suppress: AST_GREP, stop: null, print: null };

const LANGS: Record<string, Lang> = {
  ".ts": JS, ".tsx": JS, ".mts": JS, ".cts": JS, ".js": JS, ".jsx": JS, ".mjs": JS, ".cjs": JS,
  ".py": PYTHON, ".swift": SWIFT, ".go": GO, ".rs": RUST,
  ".sh": SHELL, ".bash": SHELL, ".zsh": SHELL,
  ".yml": YAML, ".yaml": YAML, ".toml": TOML, ".css": CSS, ".html": HTML, ".htm": HTML,
};
const MARKDOWN = new Set([".md", ".markdown"]);

const NARRATION = /^(added|removed|changed|updated|fixed|refactored|moved|renamed|replaced|now|no longer|previously|used to)\b/i;
const LICENCE = /licen[cs]e|copyright|spdx/i;
const DIRECTIVE =
  /^(eslint\b|eslint-|biome-|@ts-|prettier-ignore|istanbul\s|[cv]8\s|noqa\b|type:\s*ignore|pyright:|mypy:|pylint:|ruff:|isort:|fmt:\s*(off|on|skip)|pragma:|-\*-.*-\*-|swiftlint:|swift-format-ignore|nolint\b|go:\w|\+build\b|ast-grep-ignore|shellcheck\s|yamllint\s|markdownlint|stylelint-|deno-lint|jshint|@jsx|@flow|<reference\s|#?(end)?region\b|MARK:|sourceMappingURL|@license|@preserve|webpack\w*:|@vite-ignore|cspell:|taplo:|rustfmt::|clippy::|@generated)/i;
const EMOJI = /\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F/u;
const SEPARATOR = /^(--?|—|:|\/\/|#|\*)$/;
const DOC_TAG = /^@\w+\s/;

const isObject = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x);
const isText = (x: unknown): x is string => typeof x === "string" && x.trim() !== "";
const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();
const printable = (path: string): string => path.replace(/[\x00-\x1f\x7f]/g, "?");
const byPath = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function refOf(x: unknown): Ref | null {
  if (!isObject(x) || !isText(x.snapshot) || typeof x.manifestSha256 !== "string" || typeof x.stateDigest !== "string") return null;
  return { snapshot: x.snapshot, manifestSha256: x.manifestSha256, stateDigest: x.stateDigest };
}

/** True for a path the scan leaves out by its name alone: the plan directory, a lockfile, an env file, or a key file. */
export function leftOut(path: string, planDir: string): boolean {
  if (planDir !== "" && (path === planDir || path.startsWith(`${planDir}/`))) return true;
  const name = basename(path);
  if (LOCKFILES.has(name)) return true;
  if ((name === ".env" || name.startsWith(".env.")) && name !== ".env.example") return true;
  return KEY_EXTENSIONS.has(extname(name).toLowerCase());
}

function langOf(path: string, text: string | null): { lang: Lang | null; markdown: boolean } {
  const ext = extname(path).toLowerCase();
  if (MARKDOWN.has(ext)) return { lang: null, markdown: true };
  if (LANGS[ext]) return { lang: LANGS[ext], markdown: false };
  if (ext === "" && text !== null) {
    const first = text.slice(0, text.indexOf("\n") === -1 ? text.length : text.indexOf("\n"));
    if (/^#!.*\b(ba|z)?sh\b/.test(first)) return { lang: SHELL, markdown: false };
    if (/^#!.*\bpython/.test(first)) return { lang: PYTHON, markdown: false };
  }
  return { lang: null, markdown: false };
}

/* ── reading the build ───────────────────────────────────────────────────── */

function open(plan: string, rootArg: string): Context {
  if (!existsSync(VALIDATOR)) throw new ScanError(`the plan-review skill is not installed beside this skill (expected ${VALIDATOR})`);
  // biome-ignore lint: dynamic require resolves the bundled validator at its installed path
  const v: V = require(VALIDATOR);
  const root = resolve(rootArg);
  const planAbs = resolve(root, plan);
  if (!planAbs.startsWith(root + sep)) throw new ScanError(`the plan ${JSON.stringify(plan)} is outside the root`);
  const planRel = planAbs.slice(root.length + 1).split(sep).join("/");
  const files = v.planFiles(planRel);
  let text: string;
  try {
    text = readFileSync(resolve(root, files.build), "utf8");
  } catch {
    throw new ScanError(`no build file ${files.build}`);
  }
  const merged = v.buildRecord(text);
  if (merged === null || "error" in merged) throw new ScanError(`the build file ${files.build} is malformed`);
  const record = merged.value;
  if (isObject(record) && record.schemaVersion === 1) throw new ScanError(v.FORMAT_1_MESSAGE);
  if (!isObject(record) || record.schemaVersion !== v.SCHEMA_VERSION) throw new ScanError(`the build file ${files.build} is not format ${v.SCHEMA_VERSION}`);
  const baselineRef = refOf(record.baseline);
  if (baselineRef === null) throw new ScanError(`the build file ${files.build} has no baseline snapshot`);
  if (!Array.isArray(record.receipts)) throw new ScanError(`the build file ${files.build} has no receipts list`);
  const receipts = record.receipts.filter(isObject);
  let baseRef = baselineRef;
  for (let i = receipts.length - 1; i >= 0; i--) {
    const r = receipts[i];
    const after = refOf(r.after);
    if ((r.event === "pass" || r.event === "fix" || r.event === "amend") && after !== null) {
      baseRef = after;
      break;
    }
  }
  return { v, root, inGit: v.isGitRoot(root), planDir: files.dir, baselineRef, baseRef, receipts };
}

function loadSnapshot(ctx: Context, ref: Ref): Snapshot {
  const dir = ctx.v.resolveSnapshot(ctx.root, ref.snapshot, ctx.inGit);
  let raw: Buffer;
  try {
    raw = readFileSync(join(dir, "manifest.json"));
  } catch {
    throw new ScanError(`cannot read the snapshot ${ref.snapshot}`);
  }
  if (ctx.v.sha256(raw) !== ref.manifestSha256) throw new ScanError(`the snapshot ${ref.snapshot} does not match the digest the build file records`);
  let manifest: unknown;
  try {
    manifest = JSON.parse(raw.toString("utf8"));
  } catch {
    manifest = null;
  }
  if (!isObject(manifest) || manifest.kind !== "silly-skills.build-state" || !Array.isArray(manifest.paths)) throw new ScanError(`the snapshot ${ref.snapshot} has an unknown manifest`);
  const rows = new Map<string, Row>();
  for (const row of manifest.paths as Row[]) if (isObject(row) && typeof row.path === "string" && isObject(row.worktree)) rows.set(row.path, row);
  return { location: ref.snapshot, dir, rows };
}

/** The bytes a snapshot holds for a path, or null when the path is no file there. */
function snapshotBytes(ctx: Context, snap: Snapshot, path: string): Buffer | null {
  const layer = snap.rows.get(path)?.worktree;
  if (layer?.state !== "file" || typeof layer.sha256 !== "string") return null;
  try {
    return ctx.v.readSnapshotBlob(snap.dir, layer.sha256);
  } catch {
    throw new ScanError(`the snapshot ${snap.location} is missing or corrupts the object of ${printable(path)}`);
  }
}

function currentPaths(ctx: Context): string[] {
  const found = new Set<string>();
  if (ctx.inGit) {
    const p = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: ctx.root, env: GIT_ENV, maxBuffer: 1024 * 1024 * 1024 });
    if (p.status !== 0) throw new ScanError("git ls-files failed");
    for (const path of p.stdout.toString("utf8").split("\0")) if (path !== "") found.add(path);
  } else {
    const walk = (rel: string): void => {
      for (const entry of readdirSync(rel === "" ? ctx.root : join(ctx.root, rel), { withFileTypes: true })) {
        if (entry.name === ".git") continue;
        const child = rel === "" ? entry.name : `${rel}/${entry.name}`;
        if (entry.isDirectory()) walk(child);
        else found.add(child);
      }
    };
    walk("");
  }
  return [...found];
}

function gitDiff(root: string, flags: string[], left: string, right: string): string {
  const p = spawnSync("git", ["diff", "--no-index", "--no-color", "--no-ext-diff", "--no-textconv", ...flags, "--", left, right], {
    cwd: root,
    env: GIT_ENV,
    maxBuffer: 1024 * 1024 * 1024,
  });
  if (p.status !== 0 && p.status !== 1) throw new ScanError(`git diff failed: ${oneLine(p.stderr?.toString() ?? "")}`);
  return p.stdout.toString("utf8");
}

/** Each compared path whose working-tree bytes differ from the base, with its sizes and the numbers of its new lines. */
function compare(ctx: Context, base: Snapshot): Changed[] {
  const paths = new Set<string>(currentPaths(ctx));
  for (const [path, row] of base.rows) if (row.worktree.state === "file") paths.add(path);
  const out: Changed[] = [];
  for (const path of [...paths].sort(byPath)) {
    if (leftOut(path, ctx.planDir)) continue;
    const abs = join(ctx.root, path);
    let isFile = false;
    try {
      isFile = lstatSync(abs).isFile();
    } catch {
      isFile = false;
    }
    const current = isFile ? readFileSync(abs) : null;
    const baseSha = base.rows.get(path)?.worktree.state === "file" ? base.rows.get(path)?.worktree.sha256 : undefined;
    if (current === null && baseSha === undefined) continue;
    if (current !== null && baseSha === ctx.v.sha256(current)) continue;
    const baseBytes = snapshotBytes(ctx, base, path);
    const left = baseSha === undefined ? "/dev/null" : join(base.dir, "objects", baseSha);
    const right = current === null ? "/dev/null" : abs;
    const numstat = gitDiff(ctx.root, ["--numstat"], left, right).split("\n")[0] ?? "";
    const [a, r] = numstat.split("\t");
    if (a === "-" || r === "-") continue;
    const added = Number(a) || 0;
    const removed = Number(r) || 0;
    if (added + removed === 0) continue;
    const newLines: number[] = [];
    if (current !== null) {
      let next = 0;
      for (const line of gitDiff(ctx.root, ["--unified=0"], left, right).split("\n")) {
        const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
        if (hunk) next = Number(hunk[1]);
        else if (next > 0 && line.startsWith("+") && !line.startsWith("+++")) newLines.push(next++);
      }
    }
    const { lang, markdown } = langOf(path, (current ?? baseBytes)?.toString("utf8") ?? null);
    out.push({ path, lang, markdown, left, right, base: baseBytes, current, added, removed, newLines });
  }
  return out;
}

/* ── reading a file ──────────────────────────────────────────────────────── */

type Kind = "blank" | "code" | "comment" | "directive" | "licence" | "shebang" | "heading";
type Line = { text: string; kind: Kind; note: string };

function noteOf(text: string): string {
  return text
    .trim()
    .replace(/^(\/\/+!?|#+|\/\*+|<!--|\*+(?!\/))/, "")
    .replace(/(\*\/|-->)\s*$/, "")
    .replace(/^[\s*]+/, "")
    .replace(/^[-•]\s+/, "")
    .trim();
}

function splitLines(text: string): string[] {
  return text.split(/\r\n|\r|\n/);
}

/** Sorts each line of a file into code, blank, comment, or a line that is not counted as a comment. */
function classify(text: string, lang: Lang | null, markdown: boolean): Line[] {
  const lines: Line[] = [];
  if (markdown) {
    let fence = false;
    for (const t of splitLines(text)) {
      if (/^\s*(```|~~~)/.test(t)) fence = !fence;
      lines.push({ text: t, kind: t.trim() === "" ? "blank" : !fence && /^#{1,6}\s/.test(t) ? "heading" : "code", note: "" });
    }
    return lines;
  }
  let inBlock = false;
  for (const [i, t] of splitLines(text).entries()) {
    const s = t.trim();
    let kind: Kind = "code";
    if (i === 0 && s.startsWith("#!")) kind = "shebang";
    else if (s === "") kind = "blank";
    else if (lang === null) kind = "code";
    else if (inBlock) {
      kind = "comment";
      if (lang.block && s.includes(lang.block[1])) inBlock = false;
    } else if (lang.block && s.startsWith(lang.block[0])) {
      kind = "comment";
      if (!s.slice(lang.block[0].length).includes(lang.block[1])) inBlock = true;
    } else if (lang.line.some((token) => s.startsWith(token))) kind = "comment";
    const note = kind === "comment" ? noteOf(s) : "";
    if (kind === "comment" && lang !== null && (DIRECTIVE.test(note) || lang.suppress.test(note))) kind = "directive";
    lines.push({ text: t, kind, note });
  }
  const head: number[] = [];
  for (const [i, line] of lines.entries()) {
    if (line.kind === "code") break;
    if (line.kind === "comment") head.push(i);
  }
  if (head.some((i) => LICENCE.test(lines[i].text))) for (const i of head) lines[i].kind = "licence";
  return lines;
}

/** Where the comment of a code line starts, or -1. A token counts only at the start or after whitespace, so a URL or a string does not. */
function commentStart(text: string, lang: Lang): number {
  const marks = [...lang.line, ...(lang.block ? [lang.block[0]] : [])];
  let at = -1;
  for (const mark of marks) {
    let from = 0;
    for (;;) {
      const i = text.indexOf(mark, from);
      if (i === -1) break;
      if (i === 0 || /\s/.test(text[i - 1])) {
        if (at === -1 || i < at) at = i;
        break;
      }
      from = i + 1;
    }
  }
  return at;
}

function commentPart(line: Line, lang: Lang): string {
  if (line.kind === "comment" || line.kind === "directive" || line.kind === "licence") return line.text;
  const at = commentStart(line.text, lang);
  return at === -1 ? "" : line.text.slice(at);
}

function codePart(line: Line, lang: Lang): string {
  const at = commentStart(line.text, lang);
  return at === -1 ? line.text : line.text.slice(0, at);
}

const isRule = (w: string): boolean => /^[\w@/.:-]+,?$/.test(w) && (/[/_.@\d:-]/.test(w) || /[a-z][A-Z]/.test(w));

/** True when the text after a suppression holds a reason: three words or more after its rule names. */
function hasReason(rest: string): boolean {
  const s = rest
    .replace(/(\*\/|-->)\s*$/, "")
    .replace(/^\s*[[(][^\])]*[\])]+/, "")
    .replace(/^:[\w@/.,-]+/, "")
    .replace(/^\s*:/, "");
  const words = s.trim().split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < words.length) {
    const w = words[i];
    if (SEPARATOR.test(w) || w.endsWith(":")) {
      i++;
      break;
    }
    if (!isRule(w)) break;
    i++;
  }
  if (i < words.length && SEPARATOR.test(words[i])) i++;
  return words.slice(i).filter((w) => /\p{L}/u.test(w)).length >= 3;
}

function suppressionAt(lines: Line[], i: number, lang: Lang): boolean {
  const line = lines[i];
  let rest: string | null = null;
  const part = commentPart(line, lang);
  const found = lang.suppress.exec(part);
  if (found) rest = part.slice(found.index + found[0].length);
  else if (lang.attribute) {
    const attr = lang.attribute.exec(line.text);
    if (attr) {
      const after = line.text.slice(attr.index + attr[0].length);
      const at = commentStart(after, lang);
      rest = at === -1 ? "" : after.slice(at);
    }
  }
  if (rest === null) return false;
  const above = i > 0 ? lines[i - 1] : null;
  return !(hasReason(rest) || above?.kind === "comment");
}

const emojiSite = (line: Line): boolean => line.kind === "comment" || line.kind === "directive" || line.kind === "licence" || line.kind === "heading";
const readsAsCode = (note: string, lang: Lang): boolean => note !== "" && !DOC_TAG.test(note) && (/[;{})]$/.test(note) || lang.keyword.test(note));

type Profile = { comments: number; nonBlank: number; prints: boolean; emoji: boolean };

function profile(lines: Line[], lang: Lang | null): Profile {
  const p: Profile = { comments: 0, nonBlank: 0, prints: false, emoji: false };
  for (const line of lines) {
    if (line.kind !== "blank") p.nonBlank++;
    if (line.kind === "comment") p.comments++;
    if (emojiSite(line) && EMOJI.test(line.text)) p.emoji = true;
    if (lang?.print && line.kind === "code" && lang.print.test(codePart(line, lang))) p.prints = true;
  }
  return p;
}

/* ── the scan ────────────────────────────────────────────────────────────── */

type Prepared = { ctx: Context; changed: Changed[] };

function prepare(plan: string, root: string, build: boolean): Prepared {
  const ctx = open(plan, root);
  const base = loadSnapshot(ctx, build ? ctx.baselineRef : ctx.baseRef);
  return { ctx, changed: compare(ctx, base) };
}

function fileHits(c: Changed, baseline: Snapshot, ctx: Context, neighbours: (path: string, lang: Lang) => Profile): Hit[] {
  if (c.current === null || c.newLines.length === 0) return [];
  if (c.lang === null && !c.markdown) return [];
  const lines = classify(c.current.toString("utf8"), c.lang, c.markdown);
  const baseLines = c.base === null ? null : classify(c.base.toString("utf8"), c.lang, c.markdown);
  const baseProfile = baseLines === null ? null : profile(baseLines, c.lang);
  const hits: Hit[] = [];
  const hit = (line: number, signal: Signal, fix: string): void => {
    hits.push({ path: printable(c.path), line, signal, fix });
  };
  const at = (n: number): Line | undefined => lines[n - 1];

  if (!c.markdown && c.lang !== null) {
    const lang = c.lang;
    const atBaseline = snapshotBytes(ctx, baseline, c.path);
    let share: number;
    if (atBaseline !== null) {
      const p = profile(classify(atBaseline.toString("utf8"), lang, false), lang);
      share = p.nonBlank === 0 ? 0 : p.comments / p.nonBlank;
    } else {
      const n = neighbours(c.path, lang);
      share = n.nonBlank === 0 ? 0.1 : n.comments / n.nonBlank;
    }
    const comments = c.newLines.filter((n) => at(n)?.kind === "comment");
    const nonBlank = c.newLines.filter((n) => at(n) !== undefined && at(n)?.kind !== "blank");
    const limit = Math.ceil(share * nonBlank.length - 1e-9) + 2;
    if (comments.length > limit) hit(comments[limit], "comment-share", `${comments.length} new comment lines, the limit is ${limit}; cut the comments that repeat the code`);
    const printsAllowed = baseProfile !== null ? baseProfile.prints : neighbours(c.path, lang).prints;
    for (const n of c.newLines) {
      const line = at(n);
      if (line === undefined) continue;
      if (line.kind === "comment" && NARRATION.test(line.note)) hit(n, "narration", "describe the code, not the change");
      if (suppressionAt(lines, n - 1, lang)) hit(n, "suppression", "fix the cause, or give a reason of three words or more");
      if (line.kind === "code") {
        const code = codePart(line, lang);
        if (lang.stop?.test(code)) hit(n, "debug", "remove the debugger or breakpoint call");
        else if (lang.print?.test(code) && !printsAllowed) hit(n, "debug", "remove the print call; this file had none");
      }
    }
    let run: number[] = [];
    const flush = (): void => {
      if (run.length >= 2) hit(run[0], "dead-code", `delete the ${run.length} commented-out lines`);
      run = [];
    };
    for (const n of c.newLines) {
      const line = at(n);
      const code = line !== undefined && line.kind === "comment" && readsAsCode(line.note, lang);
      if (code && run.length > 0 && run[run.length - 1] === n - 1) run.push(n);
      else {
        flush();
        if (code) run.push(n);
      }
    }
    flush();
  }
  if (!baseProfile?.emoji) {
    for (const n of c.newLines) {
      const line = at(n);
      if (line !== undefined && emojiSite(line) && EMOJI.test(line.text)) hit(n, "emoji", "remove the emoji");
    }
  }
  return hits.sort((a, b) => a.line - b.line);
}

/**
 * Scans the files of a build: from the base the receipts give, or with
 * `build` from the baseline. Returns the file hits, the count of each signal,
 * the size, and each receipt that kept hits. Throws ScanError when it cannot
 * run. It checks no commit message.
 */
export function scan(plan: string, options: { root?: string; build?: boolean } = {}): ScanResult {
  const { ctx, changed } = prepare(plan, options.root ?? ".", options.build === true);
  const baseline = loadSnapshot(ctx, ctx.baselineRef);
  const cache = new Map<string, Profile>();
  const neighbours = (path: string, lang: Lang): Profile => {
    const dir = dirname(path);
    const ext = extname(path).toLowerCase();
    const key = `${dir}\0${ext}`;
    const known = cache.get(key);
    if (known) return known;
    const total: Profile = { comments: 0, nonBlank: 0, prints: false, emoji: false };
    for (const [other, row] of baseline.rows) {
      if (other === path || row.worktree.state !== "file" || dirname(other) !== dir || extname(other).toLowerCase() !== ext || leftOut(other, ctx.planDir)) continue;
      const bytes = snapshotBytes(ctx, baseline, other);
      if (bytes === null) continue;
      const p = profile(classify(bytes.toString("utf8"), lang, false), lang);
      total.comments += p.comments;
      total.nonBlank += p.nonBlank;
      total.prints ||= p.prints;
    }
    cache.set(key, total);
    return total;
  };
  const hits = changed.flatMap((c) => fileHits(c, baseline, ctx, neighbours));
  const counts = Object.fromEntries(SIGNALS.map((s) => [s, hits.filter((h) => h.signal === s).length])) as Record<Signal, number>;
  const lines = changed.reduce((sum, c) => sum + c.added + c.removed, 0);
  const size: Size = { lines, files: changed.length, large: lines > 400 || changed.length > 10 };
  const kept: { todo: string; note: string }[] = [];
  for (const r of ctx.receipts) {
    const checks = Array.isArray(r.checks) ? r.checks : [];
    if (checks.some((c) => isObject(c) && c.id === "slop" && typeof c.observed === "string" && /^\d+ kept\b/.test(c.observed))) {
      kept.push({ todo: String(r.todo), note: oneLine(String(r.note ?? "")) });
    }
  }
  return { hits, counts, size, kept };
}

/** The hits of a commit message: its subject form and length, its body, and any emoji. */
export function messageHits(message: string): Hit[] {
  const lines = message.split(/\r\n|\r|\n/);
  const hits: Hit[] = [];
  const subject = lines[0] ?? "";
  if (!/^[a-z]+\([^()\s][^()]*\)!?: \S/.test(subject) || [...subject].length > 72) {
    hits.push({ path: MESSAGE, line: 1, signal: "commit-message", fix: "write the subject as type(scope): summary, at most 72 characters" });
  }
  const body = lines.map((text, i) => ({ text, n: i + 1 })).slice(1).filter((l) => l.text.trim() !== "");
  if (body.length > 3) hits.push({ path: MESSAGE, line: body[3].n, signal: "commit-message", fix: "keep the body to at most 3 lines" });
  for (const l of body) if ([...l.text].length > 100) hits.push({ path: MESSAGE, line: l.n, signal: "commit-message", fix: "keep each body line to at most 100 characters" });
  for (const [i, text] of lines.entries()) if (EMOJI.test(text)) hits.push({ path: MESSAGE, line: i + 1, signal: "emoji", fix: "remove the emoji" });
  return hits.sort((a, b) => a.line - b.line);
}

/* ── output ──────────────────────────────────────────────────────────────── */

const sizeText = (s: Size): string => `${s.lines} changed lines, ${s.files} files${s.large ? ", large" : ""}`;

function report(hits: Hit[], size: Size, keep: boolean): string[] {
  if (hits.length === 0) return [`slop: clean — ${sizeText(size)}`];
  const out = hits.slice(0, MAX_HITS).map((h) => `${h.path}:${h.line} ${h.signal} — ${h.fix}`);
  if (hits.length > MAX_HITS) out.push(`and ${hits.length - MAX_HITS} more`);
  out.push(`slop: ${sizeText(size)}`);
  const inMessage = hits.filter((h) => h.path === MESSAGE).length;
  const inFiles = hits.length - inMessage;
  const todo: string[] = [];
  if (inMessage > 0) todo.push("rewrite the message; it cannot be kept.");
  if (inFiles > 0 && keep) todo.push(`${inFiles} kept: give the reason to the receipt command as --note, in at most 200 characters.`);
  if (inFiles > 0 && !keep) todo.push("fix these and run the command again; after one fix round, add --keep and give the reason to the receipt command as --note, in at most 200 characters.");
  out.push(`slop: ${todo.join(" ")}`);
  return out;
}

/** The build's diff for the judgment read: the most changed files first, cut at 1000 changed lines. */
function diffOutput(prepared: Prepared): string[] {
  const order = [...prepared.changed].sort((a, b) => b.added + b.removed - (a.added + a.removed) || byPath(a.path, b.path));
  const out: string[] = [];
  let budget = DIFF_BUDGET;
  let leftFiles = 0;
  for (const [i, c] of order.entries()) {
    if (budget <= 0) {
      leftFiles = order.length - i;
      break;
    }
    const text = gitDiff(prepared.ctx.root, [], c.left, c.right).split("\n");
    const start = text.findIndex((l) => l.startsWith("@@"));
    const body = start === -1 ? [] : text.slice(start).filter((l, j, all) => !(j === all.length - 1 && l === ""));
    const total = body.filter((l) => /^[+-]/.test(l)).length;
    out.push(`diff -- ${printable(c.path)}`);
    let shown = 0;
    for (const line of body) {
      const change = /^[+-]/.test(line);
      if (change && shown === budget) break;
      out.push(line);
      if (change) shown++;
    }
    budget -= shown;
    if (shown < total) out.push(`… ${total - shown} changed lines of ${printable(c.path)} left out`);
  }
  out.push(`${leftFiles} files left out`);
  return out;
}

function parseArgs(argv: string[]): Args | "help" | string {
  const args: Partial<Args> & { keep: boolean; build: boolean; diff: boolean } = { keep: false, build: false, diff: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") return "help";
    if (arg === "--keep" || arg === "--build" || arg === "--diff") {
      args[arg.slice(2) as "keep" | "build" | "diff"] = true;
    } else if (arg === "--root" || arg === "--message") {
      const value = argv[++i];
      if (value === undefined) return `${arg} needs a value`;
      const key = arg === "--root" ? "root" : "message";
      if (args[key] !== undefined) return `${arg} is given twice`;
      args[key] = value;
    } else if (arg.startsWith("-")) return `unknown argument ${JSON.stringify(arg.slice(0, 40))}`;
    else if (args.plan === undefined) args.plan = arg;
    else return `unexpected argument ${JSON.stringify(arg.slice(0, 40))}`;
  }
  if (args.plan === undefined) return "a plan path is required";
  if (args.diff && !args.build) return "--diff needs --build";
  if (args.build && args.message !== undefined) return "--message cannot be combined with --build";
  return { ...args, plan: args.plan, root: args.root ?? "." };
}

export function main(argv: string[], write: (text: string) => void = (t) => console.log(t)): number {
  const args = parseArgs(argv);
  if (args === "help") {
    write(USAGE);
    return 0;
  }
  const guarded = argv.includes("--message");
  const notRun = (reason: string): number => {
    write(`slop: not run — ${oneLine(reason)}`);
    return 0;
  };
  if (typeof args === "string") {
    if (guarded) return notRun(args);
    write(`error: ${args}\n${USAGE}`);
    return 2;
  }
  let result: ScanResult;
  try {
    if (args.diff) {
      for (const line of diffOutput(prepare(args.plan, args.root, true))) write(line);
      return 0;
    }
    result = scan(args.plan, { root: args.root, build: args.build });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (guarded) return notRun(reason);
    write(`error: ${oneLine(reason)}`);
    return 2;
  }
  const inMessage = args.message === undefined ? [] : messageHits(args.message);
  for (const line of report([...inMessage, ...result.hits], result.size, args.keep)) write(line);
  if (args.build) for (const k of result.kept) write(`kept ${k.todo}: ${k.note}`);
  if (inMessage.length > 0) return 1;
  return result.hits.length > 0 && !args.keep ? 1 : 0;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
