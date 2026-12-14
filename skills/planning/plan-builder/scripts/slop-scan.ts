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
import { closeSync, constants, type Dirent, existsSync, fstatSync, lstatSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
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
missing build file, a last pass, fix, or amend receipt with no
after-snapshot, with --build, also with --diff, a pass or fix receipt with
no slop check, an unreadable snapshot, or a file the scan cannot read or
cannot show is inside the project. With --message: 1 on a hit in
the message, or on a file hit without --keep; 0 otherwise.`;

type V = typeof Validator;
type Ref = { snapshot: string; manifestSha256: string; stateDigest: string };
type Row = { path: string; worktree: { state: string; sha256?: string } };
type Snapshot = { location: string; dir: string; rows: Map<string, Row>; includes: string[] };
type Context = { v: V; root: string; inGit: boolean; planDir: string; baselineRef: Ref; baseRef: Ref; receipts: Record<string, unknown>[] };
type Changed = { path: string; lang: Lang | null; markdown: boolean; left: string; base: Buffer | null; current: Buffer | null; added: number; removed: number; newLines: number[] };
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
/** The environment of a git call, built at each call, so it reads `process.env` as the caller left it. */
const gitEnv = (): Record<string, string | undefined> => ({ ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_CONFIG_NOSYSTEM: "1" });

/** Code inside a string, from `open` to the `close` that ends it at depth 0; `nest` counts the depth. A `literal` mark is text, not an opening. */
type Interp = { open: string; close: string; nest: [string, string]; literal?: string };
/** A string literal form: its marks, whether a backslash escapes, whether it spans lines, and its interpolation. */
type Quote = { open: string; close: string; escape: boolean; multiline: boolean; interp?: Interp };

type Lang = {
  line: string[];
  block?: [string, string];
  /** True when block comments nest, as in Swift and Rust. */
  nests?: boolean;
  /** The string literal that opens at an index of a line, or null. Its contents are masked before a code part is matched. */
  quote: (text: string, at: number) => Quote | null;
  /** True when `<<WORD` opens a here-document. */
  heredoc?: boolean;
  /** True when JSX elements hold display text, as in .jsx and .tsx files. */
  jsx?: boolean;
  /** The character before a `#` line token that lets it open a comment; without it, only whitespace does. */
  hashAfter?: RegExp;
  /** True when a script may start with a `#!` interpreter line. */
  shebang?: boolean;
  /** The text right before a name that makes it a declaration, not a call, such as `def `. */
  declares?: RegExp;
  keyword: RegExp;
  suppress: RegExp;
  /** A suppression attribute; its `body` group may hold a `reason = "..."`. */
  attribute?: RegExp;
  /** Matched on the whole file's code, so a call may span lines; `at` marks its start. */
  stop: RegExp | null;
  print: RegExp | null;
};

const AST_GREP = /(?<![\w-])ast-grep-ignore(?![\w-])/;
const C_BLOCK: [string, string] = ["/*", "*/"];

/** A comment reads as code when it has the given shape, or opens with one of the language's keywords, spelled as the language spells it. */
const keywords = (shape: RegExp | null, words: string): RegExp => new RegExp(`${shape === null ? "" : `${shape.source}|`}^(?:${words.trim().split(/\s+/).join("|")})(?![\\w$-])`);

const q = (open: string, more: Partial<Quote> = {}): Quote => ({ open, close: open, escape: true, multiline: false, ...more });
/** The first listed quote that opens at an index; longer marks come first. */
const quotes =
  (...list: Quote[]) =>
  (text: string, at: number): Quote | null =>
    list.find((x) => text.startsWith(x.open, at)) ?? null;
const word = (text: string, at: number): boolean => at > 0 && /\w/.test(text[at - 1]);

const PY_QUOTE = /([rRbBuUfF]{0,2})("""|'''|"|')/y;
/** A Python string, with its prefix; an f-string's braces hold code. */
function pythonQuote(text: string, at: number): Quote | null {
  PY_QUOTE.lastIndex = at;
  const m = PY_QUOTE.exec(text);
  if (m === null || (m[1] !== "" && word(text, at))) return null;
  const interp: Interp | null = /f/i.test(m[1]) ? { open: "{", close: "}", nest: ["{", "}"], literal: "{{" } : null;
  return { open: m[0], close: m[2], escape: true, multiline: m[2].length === 3, ...(interp === null ? {} : { interp }) };
}

const RUST_RAW = /b?r(#*)"/y;
const RUST_CHAR = /'(?:\\(?:x[0-9a-fA-F]{2}|u\{[0-9a-fA-F]{1,6}\}|.)|[^\\'])'/y;
/** A Rust string, which may span lines, a raw string, or a character literal; a lifetime opens none. */
function rustQuote(text: string, at: number): Quote | null {
  if (!word(text, at)) {
    RUST_RAW.lastIndex = at;
    const raw = RUST_RAW.exec(text);
    if (raw !== null) return { open: raw[0], close: `"${raw[1]}`, escape: false, multiline: true };
  }
  if (text[at] === '"') return q('"', { multiline: true });
  RUST_CHAR.lastIndex = at;
  return RUST_CHAR.test(text) ? q("'") : null;
}

const SWIFT_INTERP: Interp = { open: "\\(", close: ")", nest: ["(", ")"] };

/**
 * JavaScript's keywords and reserved words. TypeScript adds its own
 * declaration words, which JavaScript does not reserve.
 */
const JS_WORDS =
  "as async await break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield";
const TS_WORDS = "abstract accessor declare keyof module namespace override readonly type";
const JS_SHAPE = /^(const|let|var)\s+\S+\s*[:=]|^import\s.*(\bfrom\b|["'])/;
const JS: Lang = {
  line: ["//"],
  block: C_BLOCK,
  shebang: true,
  quote: quotes(q("`", { multiline: true, interp: { open: "${", close: "}", nest: ["{", "}"] } }), q('"'), q("'")),
  keyword: keywords(JS_SHAPE, JS_WORDS),
  suppress: /(?<![\w-])(biome-ignore(?:-all|-start|-end)?|eslint-disable(?:-next-line|-line)?|@ts-ignore|@ts-expect-error|@ts-nocheck|ast-grep-ignore)(?![\w-])/,
  stop: /(?:^|[;{})])\s*(?<at>debugger)\s*(?:[;}]|$)/,
  print: /\b(?<at>console)\s*\.\s*(?:log|debug|info|trace|dir|table)\s*\(/,
};
const TS: Lang = { ...JS, keyword: keywords(JS_SHAPE, `${JS_WORDS} ${TS_WORDS}`) };
const JSX: Lang = { ...JS, jsx: true };
const TSX: Lang = { ...TS, jsx: true };
const PYTHON: Lang = {
  line: ["#"],
  hashAfter: /[\s\S]/,
  shebang: true,
  quote: pythonQuote,
  keyword: keywords(/^from\s+\S+\s+import\b/, "False None True and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try type while with yield"),
  suppress: /(?<![\w-])(noqa|type:\s*ignore|ast-grep-ignore)(?![\w-])/,
  declares: /\bdef\s+$/,
  stop: /(?<![\w.])(?<at>breakpoint\s*\(|i?pdb\s*\.\s*set_trace\s*\()/,
  print: /(?<![\w.])(?<at>print)\s*\(/,
};
const SWIFT: Lang = {
  line: ["//"],
  block: C_BLOCK,
  nests: true,
  shebang: true,
  quote: quotes(q('"""', { multiline: true, interp: SWIFT_INTERP }), q('"', { interp: SWIFT_INTERP })),
  keyword: keywords(
    null,
    "Any Self actor as associatedtype await borrowing break case catch class consuming continue convenience default defer deinit didSet do dynamic else enum extension fallthrough false fileprivate final for func guard if import in indirect infix init inout internal is lazy let macro mutating nil nonisolated nonmutating open operator optional override package postfix precedencegroup prefix private protocol public repeat required rethrows return self static struct subscript super switch throw throws true try typealias unowned var weak where while willSet",
  ),
  suppress: /(?<![\w-])(swiftlint:disable(?::next|:this|:previous)?|swift-format-ignore(?:-file)?|ast-grep-ignore)(?![\w-])/,
  declares: /\bfunc\s+$/,
  stop: /\b(?<at>raise)\s*\(\s*SIGTRAP\s*\)/,
  print: /(?<![\w.])(?<at>print|debugPrint|dump)\s*\(/,
};
const GO: Lang = {
  line: ["//"],
  block: C_BLOCK,
  quote: quotes(q("`", { escape: false, multiline: true }), q('"'), q("'")),
  keyword: keywords(/^\w+(,\s*\w+)*\s*:=/, "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var"),
  suppress: /(?<![\w-])(nolint|ast-grep-ignore)(?![\w-])/,
  declares: /\bfunc\s*(?:\([^()]*\)\s*)?$/,
  stop: /\b(?<at>runtime)\s*\.\s*Breakpoint\s*\(/,
  print: /(?<![\w.])(?<at>fmt\s*\.\s*Print(?:ln|f)?|print(?:ln)?)\s*\(/,
};
const RUST: Lang = {
  line: ["//"],
  block: C_BLOCK,
  nests: true,
  shebang: true,
  quote: rustQuote,
  keyword: keywords(null, "Self as async await break const continue crate dyn else enum extern false fn for if impl in let loop macro_rules match mod move mut pub ref return self static struct super trait true type union unsafe use where while"),
  suppress: AST_GREP,
  attribute: /#!?\[\s*allow\s*\((?<body>[^)]*)\)\s*\]/,
  stop: /\b(?<at>dbg)!\s*[([{]/,
  print: /\b(?<at>e?print(?:ln)?)!\s*[([{]/,
};
/**
 * A shell command begins at a line start or after `;`, `&`, `|`, `(`, `{`,
 * `!`, or a reserved word that a command follows. A name followed by `()`
 * defines a function instead.
 */
const SHELL_COMMAND = String.raw`(?:^|[;&|()!]|(?<!\$)\{|(?<![\w$-])(?:then|do|else|elif|if|while|until|time)(?![\w-]))[ \t]*`;
/** Shell strings span lines; ANSI-C quotes take escapes. */
const SHELL: Lang = {
  line: ["#"],
  hashAfter: /[\s;&|()<>]/,
  shebang: true,
  quote: quotes(q("$'", { multiline: true }), q('"', { multiline: true }), q("'", { escape: false, multiline: true })),
  heredoc: true,
  keyword: keywords(/^(local|export)\s+\w+=|^set\s+-/, "case coproc declare do done elif else esac exit export fi for function if in local readonly return select shift then time typeset unset until while"),
  suppress: AST_GREP,
  declares: /\bfunction\s+$/,
  stop: null,
  print: new RegExp(`${SHELL_COMMAND}(?<at>echo|printf)(?![\\w-])(?![ \\t]*\\()`),
};
const YAML: Lang = { line: ["#"], quote: quotes(q('"'), q("'", { escape: false })), keyword: /^-?\s*[\w.-]+:(\s+\S+)?$/, suppress: AST_GREP, stop: null, print: null };
const TOML: Lang = {
  line: ["#"],
  hashAfter: /[\s\S]/,
  quote: quotes(q('"""', { multiline: true }), q("'''", { escape: false, multiline: true }), q('"'), q("'", { escape: false })),
  keyword: /^\[[\w.-]+\]$|^[\w.-]+\s*=\s*\S/,
  suppress: AST_GREP,
  stop: null,
  print: null,
};
const CSS: Lang = {
  line: [],
  block: C_BLOCK,
  quote: quotes(q('"'), q("'")),
  keyword: /^@(charset|container|counter-style|font-face|font-feature-values|font-palette-values|import|keyframes|layer|media|namespace|page|property|scope|starting-style|supports)\b/,
  suppress: AST_GREP,
  stop: null,
  print: null,
};
const HTML: Lang = { line: [], block: ["<!--", "-->"], quote: quotes(q('"', { escape: false })), keyword: /^<\/?[a-zA-Z][\w-]*(\s|>|\/>|$)/, suppress: AST_GREP, stop: null, print: null };

const LANGS: Record<string, Lang> = {
  ".ts": TS,
  ".tsx": TSX,
  ".mts": TS,
  ".cts": TS,
  ".js": JS,
  ".jsx": JSX,
  ".mjs": JS,
  ".cjs": JS,
  ".py": PYTHON,
  ".swift": SWIFT,
  ".go": GO,
  ".rs": RUST,
  ".sh": SHELL,
  ".bash": SHELL,
  ".zsh": SHELL,
  ".yml": YAML,
  ".yaml": YAML,
  ".toml": TOML,
  ".css": CSS,
  ".html": HTML,
  ".htm": HTML,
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
/** Git's test for a binary file: a NUL byte in the first 8000 bytes. Every place that compares or profiles bytes leaves such a file out. */
export const isBinary = (bytes: Buffer): boolean => bytes.subarray(0, 8000).includes(0);
/** The text of bytes the scan may profile, or null for none or a binary file. */
const textOf = (bytes: Buffer | null): string | null => (bytes === null || isBinary(bytes) ? null : bytes.toString("utf8"));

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
  const v: V = require(VALIDATOR);
  const root = resolve(rootArg);
  const planAbs = resolve(root, plan);
  if (!planAbs.startsWith(root + sep)) throw new ScanError(`the plan ${JSON.stringify(plan)} is outside the root`);
  const planRel = planAbs
    .slice(root.length + 1)
    .split(sep)
    .join("/");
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
  const last = receipts.findLast((r) => r.event === "pass" || r.event === "fix" || r.event === "amend");
  if (last !== undefined) {
    const after = refOf(last.after);
    if (after === null) throw new ScanError(`the ${String(last.event)} receipt seq ${String(last.seq)} has no after-snapshot`);
    baseRef = after;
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
  for (const row of manifest.paths as Row[]) {
    if (!isObject(row) || typeof row.path !== "string" || !isObject(row.worktree)) continue;
    const path = normal(row.path);
    if (path === null) throw new ScanError(`the snapshot ${ref.snapshot} holds the path ${JSON.stringify(printable(row.path))}, which leaves the project`);
    if (path !== "" && !rows.has(path)) rows.set(path, { ...row, path });
  }
  const includes: string[] = [];
  for (const raw of Array.isArray(manifest.includes) ? manifest.includes : []) {
    if (typeof raw !== "string") continue;
    const include = normal(raw);
    if (include === null) throw new ScanError(`the snapshot ${ref.snapshot} includes ${JSON.stringify(printable(raw))}, which leaves the project`);
    includes.push(include);
  }
  return { location: ref.snapshot, dir, rows, includes };
}

/**
 * A relative path in one spelling, with empty and "." components dropped, so
 * "./a/" and "a" are one path; "" is the project itself. Null when the path is
 * absolute, holds "..", or enters .git.
 */
export function normal(path: string): string | null {
  if (path.includes("\0") || path.startsWith("/")) return null;
  const parts = path.split("/").filter((p) => p !== "" && p !== ".");
  if (parts.includes("..") || parts[0] === ".git") return null;
  return parts.join("/");
}

/** True for a path already in its one spelling, inside the project. */
const inside = (path: string): boolean => path !== "" && normal(path) === path;

const ABSENT = new Set(["ENOENT", "ENOTDIR"]);
const codeOf = (error: unknown): string => (isObject(error) && typeof error.code === "string" ? error.code : "");
/** The error for a path the scan finds but cannot read: never a clean result. */
const unreadable = (path: string, error: unknown): ScanError => new ScanError(`cannot read ${printable(path)}: ${codeOf(error) || oneLine(error instanceof Error ? error.message : String(error))}`);

/** The kind of the entry at a path, or null when it is absent or a parent is not a real directory. Throws when an entry cannot be read. */
function entryKind(root: string, path: string): "file" | "dir" | "other" | null {
  if (path === "") return "dir";
  const parts = path.split("/");
  let at = root;
  for (const [i, part] of parts.entries()) {
    at = join(at, part);
    let st: ReturnType<typeof lstatSync>;
    try {
      st = lstatSync(at);
    } catch (error) {
      if (ABSENT.has(codeOf(error))) return null;
      throw unreadable(path, error);
    }
    if (i < parts.length - 1) {
      if (!st.isDirectory()) return null;
    } else return st.isFile() ? "file" : st.isDirectory() ? "dir" : "other";
  }
  return null;
}

/** Test hooks around the open: `fdName` stands in for the kernel's name of an open file. */
export type ReadHooks = { beforeOpen?: () => void; afterOpen?: () => void; fdName?: (fd: number) => string };

const procName = (fd: number): string => readlinkSync(`/proc/self/fd/${fd}`);

/**
 * True when the open file is the regular file at the path: the kernel's name
 * for the open file is the path under the real root. Where the kernel names
 * no open file, nothing proves containment, so the scan cannot run.
 */
function contained(root: string, path: string, fd: number, opened: { dev: number; ino: number }, fdName: (fd: number) => string): boolean {
  let name: string;
  let realRoot: string;
  try {
    name = fdName(fd);
    realRoot = realpathSync(root);
  } catch (error) {
    throw new ScanError(`cannot show that ${printable(path)} is inside the project: ${codeOf(error) || "the system names no open file"}`);
  }
  if (name !== join(realRoot, path)) return false;
  if (entryKind(root, path) !== "file") return false;
  const now = lstatSync(join(root, path));
  return now.dev === opened.dev && now.ino === opened.ino;
}

/**
 * The working-tree bytes of a path, or null when it is absent or no regular
 * file. The open follows no link, and the bytes are read only once the open
 * file is shown to be the one at the path. A path it cannot read throws.
 */
export function readInside(root: string, path: string, race: ReadHooks = {}): Buffer | null {
  if (entryKind(root, path) !== "file") return null;
  race.beforeOpen?.();
  let fd: number;
  try {
    fd = openSync(join(root, path), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (ABSENT.has(codeOf(error))) return null;
    throw unreadable(path, error);
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return null;
    race.afterOpen?.();
    if (!contained(root, path, fd, st, race.fdName ?? procName)) throw new ScanError(`${printable(path)} changed while the scan read it; run the scan again`);
    return readFileSync(fd);
  } catch (error) {
    throw error instanceof ScanError ? error : unreadable(path, error);
  } finally {
    closeSync(fd);
  }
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

/** The paths to compare: git's tracked and untracked ones, or a walk outside git, plus each file under a snapshot's explicit include. */
function currentPaths(ctx: Context, includes: string[]): string[] {
  const found = new Set<string>();
  const walk = (rel: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(rel === "" ? ctx.root : join(ctx.root, rel), { withFileTypes: true });
    } catch (error) {
      throw unreadable(rel === "" ? "." : rel, error);
    }
    for (const entry of entries) {
      if (rel === "" && entry.name === ".git") continue;
      const child = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else found.add(child);
    }
  };
  if (ctx.inGit) {
    const p = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: ctx.root, env: gitEnv(), maxBuffer: 1024 * 1024 * 1024 });
    if (p.status !== 0) throw new ScanError("git ls-files failed");
    const skipped = /could not open directory '([^']*)'/.exec(p.stderr?.toString() ?? "");
    if (skipped !== null) throw new ScanError(`cannot read ${printable(skipped[1])}: git could not open the directory`);
    for (const path of p.stdout.toString("utf8").split("\0")) if (path !== "") found.add(path);
  } else walk("");
  for (const include of includes) {
    const kind = entryKind(ctx.root, include);
    if (kind === "dir") walk(include);
    else if (kind !== null) found.add(include);
  }
  return [...found];
}

/** Runs git diff from a snapshot object to the given bytes, which git reads from its input, never from the project. */
function gitDiff(root: string, flags: string[], left: string, current: Buffer | null): string {
  const p = spawnSync("git", ["diff", "--no-index", "--no-color", "--no-ext-diff", "--no-textconv", ...flags, "--", left, current === null ? "/dev/null" : "-"], {
    cwd: root,
    env: gitEnv(),
    input: current ?? undefined,
    maxBuffer: 1024 * 1024 * 1024,
  });
  if (p.status !== 0 && p.status !== 1) throw new ScanError(`git diff failed: ${oneLine(p.stderr?.toString() ?? "")}`);
  return p.stdout.toString("utf8");
}

/**
 * The line numbers of the added lines of a diff. A line counts by the hunk
 * header's counts, so an added "+++" line is no file header. A context line,
 * which git's hunk settings can add even at --unified=0, moves both sides, and
 * a "\ No newline" note moves neither.
 */
export function addedLines(diff: string): number[] {
  const out: number[] = [];
  let oldLeft = 0;
  let newLeft = 0;
  let next = 0;
  for (const line of diff.split("\n")) {
    if (oldLeft > 0 || newLeft > 0) {
      if (line.startsWith("\\")) continue;
      if (line.startsWith("+")) {
        out.push(next++);
        newLeft--;
      } else if (line.startsWith("-")) oldLeft--;
      else {
        next++;
        oldLeft--;
        newLeft--;
      }
      continue;
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      oldLeft = hunk[1] === undefined ? 1 : Number(hunk[1]);
      next = Number(hunk[2]);
      newLeft = hunk[3] === undefined ? 1 : Number(hunk[3]);
    }
  }
  return out;
}

/** Each compared path whose working-tree bytes differ from the base, with its sizes and the numbers of its new lines. */
function compare(ctx: Context, base: Snapshot, includes: string[]): Changed[] {
  const paths = new Set<string>(currentPaths(ctx, includes));
  for (const [path, row] of base.rows) if (row.worktree.state === "file") paths.add(path);
  const out: Changed[] = [];
  for (const path of [...paths].sort(byPath)) {
    if (!inside(path) || leftOut(path, ctx.planDir)) continue;
    const current = readInside(ctx.root, path);
    const layer = base.rows.get(path)?.worktree;
    const baseSha = layer?.state === "file" ? layer.sha256 : undefined;
    if (baseSha !== undefined && !/^[0-9a-f]{64}$/.test(baseSha)) throw new ScanError(`the snapshot ${base.location} names a bad object for ${printable(path)}`);
    if (current === null && baseSha === undefined) continue;
    if (current !== null && baseSha === ctx.v.sha256(current)) continue;
    const baseBytes = snapshotBytes(ctx, base, path);
    if ((current !== null && isBinary(current)) || (baseBytes !== null && isBinary(baseBytes))) continue;
    const left = baseSha === undefined ? "/dev/null" : join(base.dir, "objects", baseSha);
    const numstat = gitDiff(ctx.root, ["--numstat"], left, current).split("\n")[0] ?? "";
    const [a, r] = numstat.split("\t");
    if (a === "-" || r === "-") continue;
    const added = Number(a) || 0;
    const removed = Number(r) || 0;
    const newLines = current === null || added === 0 ? [] : addedLines(gitDiff(ctx.root, ["--unified=0", "--inter-hunk-context=0"], left, current));
    const { lang, markdown } = langOf(path, (current ?? baseBytes)?.toString("utf8") ?? null);
    out.push({ path, lang, markdown, left, base: baseBytes, current, added, removed, newLines });
  }
  return out;
}

/* ── reading a file ──────────────────────────────────────────────────────── */

type Kind = "blank" | "code" | "comment" | "directive" | "licence" | "shebang" | "heading";
/** A line, with its code part (string contents masked), its comment part, and where in it a comment's text begins. */
type Line = { text: string; kind: Kind; note: string; code: string; comment: string; starts: number[] };
/** How a line meets block comments: inside one at its start. */
type Edges = { startsInBlock: boolean };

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

/** True when a string that cannot span lines closes on its line, from `from` on. */
function closes(text: string, from: number, quote: Quote): boolean {
  for (let j = from; j < text.length; j++) {
    if (quote.escape && text[j] === "\\") j++;
    else if (text.startsWith(quote.close, j)) return true;
  }
  return false;
}

/**
 * A comment token counts at the start, after whitespace, or, for a slash
 * token, after anything but a colon or a backslash. A `#` token counts after
 * what its language allows: anywhere outside a string in Python and TOML,
 * at a word start in shell.
 */
function tokenAt(text: string, at: number, token: string, lang: Lang): boolean {
  if (!text.startsWith(token, at)) return false;
  if (at === 0 || /\s/.test(text[at - 1])) return true;
  if (token === "#") return lang.hashAfter?.test(text[at - 1]) ?? false;
  return token.startsWith("/") || token.startsWith("<") ? !/[:\\/]/.test(text[at - 1]) : false;
}

/** A `#!` interpreter line: line 1 of a script, `#!` then a path or a program name. Rust's `#![...]` is an inner attribute. */
const SHEBANG = /^#![ \t]*[\w.~/-]/;

/**
 * What is open where a line ends, innermost last: a string, code interpolated
 * in a string, a block comment (`blank` while it holds nothing but space and
 * stars), or a here-document.
 */
type Frame =
  | { kind: "string"; quote: Quote }
  | { kind: "interp"; interp: Interp; depth: number }
  | { kind: "block"; depth: number; blank: boolean }
  | { kind: "heredoc"; end: string; tabs: boolean }
  /** A JSX element: `depth` elements open, inside a tag or in the display text between tags. */
  | { kind: "jsx"; depth: number; tag: boolean; closing: boolean };

const JSX_EXPR: Interp = { open: "{", close: "}", nest: ["{", "}"] };
const JSX_ATTR = q('"', { escape: false, multiline: true });
/** A type parameter list in a .tsx file, `<T,>` or `<T extends U>`, which opens no element. */
const TYPE_PARAMS = /<\s*[A-Za-z_$][\w$]*\s*(?:,|extends\b|>\s*\()/y;

/**
 * True when a `<` opens a JSX element: a name or `>` follows, and it stands
 * where an expression starts, at the start of the code or after an operator,
 * an opening bracket, `return`, or `=>`.
 */
function opensJsx(text: string, at: number, before: string): boolean {
  if (!/[A-Za-z_$>]/.test(text[at + 1] ?? "")) return false;
  TYPE_PARAMS.lastIndex = at;
  if (TYPE_PARAMS.test(text)) return false;
  const prior = before.trimEnd();
  return prior === "" || /[(,=:?&|!{[;>]$/.test(prior) || /(?<![\w$.])(?:return|yield|default)$/.test(prior);
}

/** A line split into its code part, the same length as the text before any line comment, and its comment part. */
type Split = { code: string; comment: string; starts: number[]; state: Frame[] };

const HEREDOC = /(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([A-Za-z_][\w.-]*))/y;
const count = (text: string, mark: string): number => text.split(mark).length - 1;

/**
 * Splits a line into its code part, string contents masked and comments
 * blanked, and its comment part. Strings, interpolated code, block comments,
 * and here-documents carry across lines. `starts` holds where a comment's
 * text begins, the only place a tool reads a directive; in a `#` comment,
 * also after each further `#`, as noqa reads it.
 */
function splitLine(text: string, lang: Lang, carried: Frame[]): Split {
  const stack: Frame[] = carried.map((f) => ({ ...f }));
  const starts: number[] = [];
  const first = stack.at(-1);
  if (first?.kind === "heredoc") {
    if ((first.tabs ? text.replace(/^\t+/, "") : text) === first.end) stack.pop();
    return { code: text.replace(/\S/g, "_"), comment: "", starts, state: stack };
  }
  if (first?.kind === "block" && first.blank) starts.push(0);
  let code = "";
  let comment = "";
  const pending: Frame[] = [];
  const toComment = (part: string): void => {
    comment += part;
    code += " ".repeat(part.length);
  };
  let i = 0;
  const [open, close] = lang.block ?? ["", ""];
  while (i < text.length) {
    const top = stack.at(-1);
    if (top?.kind === "block") {
      if (lang.nests && text.startsWith(open, i)) {
        top.depth++;
        toComment(open);
        i += open.length;
      } else if (text.startsWith(close, i)) {
        toComment(close);
        i += close.length;
        if (--top.depth === 0) stack.pop();
      } else {
        if (!/[\s*]/.test(text[i])) top.blank = false;
        toComment(text[i++]);
      }
      continue;
    }
    if (top?.kind === "string") {
      const { quote } = top;
      const literal = quote.interp?.literal;
      if (literal !== undefined && text.startsWith(literal, i)) {
        code += "_".repeat(literal.length);
        i += literal.length;
      } else if (quote.interp !== undefined && text.startsWith(quote.interp.open, i)) {
        code += quote.interp.open;
        i += quote.interp.open.length;
        stack.push({ kind: "interp", interp: quote.interp, depth: 0 });
      } else if (quote.escape && text[i] === "\\") {
        code += i + 1 < text.length ? "__" : "_";
        i += 2;
      } else if (text.startsWith(quote.close, i)) {
        code += quote.close;
        i += quote.close.length;
        stack.pop();
      } else {
        code += "_";
        i++;
      }
      continue;
    }
    if (top?.kind === "jsx") {
      // Tags and display text are masked; `{...}` holds code, and an attribute's string is masked as a string.
      if (text[i] === "{") {
        code += "{";
        i++;
        stack.push({ kind: "interp", interp: JSX_EXPR, depth: 0 });
      } else if (top.tag && (text[i] === '"' || text[i] === "'")) {
        code += text[i];
        stack.push({ kind: "string", quote: { ...JSX_ATTR, open: text[i], close: text[i] } });
        i++;
      } else if (top.tag && (text.startsWith("/>", i) || text[i] === ">")) {
        const selfClosing = text[i] === "/";
        code += selfClosing ? "__" : "_";
        i += selfClosing ? 2 : 1;
        if (selfClosing || top.closing) top.depth--;
        top.tag = false;
        top.closing = false;
        if (top.depth === 0) stack.pop();
      } else if (!top.tag && text.startsWith("</", i)) {
        code += "__";
        i += 2;
        top.tag = true;
        top.closing = true;
      } else if (!top.tag && text[i] === "<" && /[A-Za-z_$>]/.test(text[i + 1] ?? "")) {
        code += "_";
        i++;
        top.depth++;
        top.tag = true;
      } else {
        code += "_";
        i++;
      }
      continue;
    }
    if (lang.jsx && text[i] === "<" && opensJsx(text, i, code)) {
      code += "_";
      i++;
      stack.push({ kind: "jsx", depth: 1, tag: true, closing: false });
      continue;
    }
    if (top?.kind === "interp") {
      if (top.depth === 0 && text.startsWith(top.interp.close, i)) {
        code += top.interp.close;
        i += top.interp.close.length;
        stack.pop();
        continue;
      }
      if (text.startsWith(top.interp.nest[0], i)) top.depth++;
      else if (text.startsWith(top.interp.nest[1], i)) top.depth--;
    }
    const quote = lang.quote(text, i);
    if (quote !== null && (quote.multiline || closes(text, i + quote.open.length, quote))) {
      code += quote.open;
      i += quote.open.length;
      stack.push({ kind: "string", quote });
      continue;
    }
    if (open !== "" && tokenAt(text, i, open, lang)) {
      toComment(open);
      starts.push(comment.length);
      i += open.length;
      stack.push({ kind: "block", depth: 1, blank: true });
      continue;
    }
    const token = lang.line.find((t) => tokenAt(text, i, t, lang));
    if (token !== undefined) {
      const at = comment.length;
      comment += text.slice(i);
      starts.push(at + token.length);
      if (token === "#") for (let j = at + 1; j < comment.length; j++) if (comment[j] === "#") starts.push(j + 1);
      break;
    }
    if (lang.heredoc && text.startsWith("<<", i) && text[i + 2] !== "<" && text[i - 1] !== "<" && count(code, "((") <= count(code, "))")) {
      HEREDOC.lastIndex = i + 2;
      const m = HEREDOC.exec(text);
      if (m !== null) {
        pending.push({ kind: "heredoc", end: m[2] ?? m[3] ?? m[4], tabs: m[1] === "-" });
        code += text.slice(i, HEREDOC.lastIndex);
        i = HEREDOC.lastIndex;
        continue;
      }
    }
    code += text[i];
    i++;
  }
  const cut = stack.findIndex((f) => f.kind === "string" && !f.quote.multiline);
  if (cut !== -1) stack.length = cut;
  // The first here-document of a line is read first, so it goes on top.
  stack.push(...pending.reverse());
  return { code, comment, starts, state: stack };
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const ATX = /^ {0,3}#{1,6}(\s|$)/;
const UNDERLINE = /^ {0,3}(=+|-+)\s*$/;
const BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE_MARK = /^ {0,3}> ?/;
const ITEM_MARK = /^( {0,3})([-*+]|\d{1,9}[.)])( +|$)/;

/** An open Markdown container: a block quote, or a list item whose content starts `indent` columns in. */
type Container = { quote: true } | { quote: false; indent: number };

/** A line with its tabs expanded to the next multiple of four columns, as Markdown reads indentation. */
function expandTabs(t: string): string {
  let out = "";
  for (const ch of t) out += ch === "\t" ? " ".repeat(4 - (out.length % 4)) : ch;
  return out;
}

/** The rest of a line after an open container, or null when the line does not continue it. A blank line continues a list item. */
function within(rest: string, c: Container): string | null {
  if (c.quote) {
    const quote = QUOTE_MARK.exec(rest);
    return quote === null ? null : rest.slice(quote[0].length);
  }
  if (rest.trim() === "") return "";
  return rest.search(/\S/) >= c.indent ? rest.slice(c.indent) : null;
}

/** The block quote or list item a line's rest opens, with the content after its mark, or null. */
function opener(rest: string): { container: Container; rest: string } | null {
  if (/^ {4}/.test(rest)) return null;
  const quote = QUOTE_MARK.exec(rest);
  if (quote !== null) return { container: { quote: true }, rest: rest.slice(quote[0].length) };
  const item = BREAK.test(rest) ? null : ITEM_MARK.exec(rest);
  if (item === null) return null;
  const mark = item[1].length + item[2].length;
  const after = rest.slice(item[0].length);
  // An empty item, or content indented five or more, starts its content one column after the mark.
  if (after.trim() === "" || item[3].length >= 5) return { container: { quote: false, indent: mark + 1 }, rest: rest.slice(mark + 1) };
  return { container: { quote: false, indent: item[0].length }, rest: after };
}

/**
 * Sorts the lines of a Markdown file into blank, heading, and other lines.
 * A heading is an ATX heading or the text above a setext underline, also in
 * a block quote or list item. Each line first continues the open containers:
 * a block quote by its mark, a list item by its content indentation. An
 * underline counts only when it continues every container of its paragraph,
 * never as a lazy continuation line. Front matter and fenced code hold none;
 * a fence closes with its own mark, at least as long, or with its container.
 */
function markdownLines(text: string): Line[] {
  const all = splitLines(text);
  const lines: Line[] = all.map((t) => ({ text: t, kind: t.trim() === "" ? "blank" : "code", note: "", code: t, comment: "", starts: [] }));
  let i = 0;
  if (/^---\s*$/.test(all[0] ?? "")) {
    const end = all.findIndex((t, j) => j > 0 && /^(---|\.\.\.)\s*$/.test(t));
    if (end !== -1) i = end + 1;
  }
  let stack: Container[] = [];
  let fence: { mark: string; depth: number } | null = null;
  let paragraph: number[] = [];
  for (; i < all.length; i++) {
    let rest = expandTabs(all[i]);
    let matched = 0;
    for (const c of stack) {
      const inner = within(rest, c);
      if (inner === null) break;
      rest = inner;
      matched++;
    }
    if (fence !== null) {
      if (matched >= fence.depth) {
        const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(rest)?.[1];
        if (close !== undefined && close[0] === fence.mark[0] && close.length >= fence.mark.length) fence = null;
        continue;
      }
      fence = null;
    }
    const opened: Container[] = [];
    for (let next = opener(rest); next !== null; next = opener(rest)) {
      opened.push(next.container);
      rest = next.rest;
    }
    const mark = FENCE.exec(rest)?.[1];
    if (opened.length === 0 && matched < stack.length) {
      // A lazy line continues a paragraph without its containers; it can never underline it.
      if (paragraph.length > 0 && rest.trim() !== "" && mark === undefined && !ATX.test(rest) && !BREAK.test(rest)) {
        paragraph.push(i);
        continue;
      }
      stack = stack.slice(0, matched);
      paragraph = [];
    }
    if (opened.length > 0) {
      stack = [...stack.slice(0, matched), ...opened];
      paragraph = [];
    }
    if (rest.trim() === "") paragraph = [];
    else if (mark !== undefined) {
      fence = { mark, depth: stack.length };
      paragraph = [];
    } else if (ATX.test(rest)) {
      lines[i].kind = "heading";
      paragraph = [];
    } else if (paragraph.length > 0 && UNDERLINE.test(rest)) {
      for (const j of paragraph) lines[j].kind = "heading";
      paragraph = [];
    } else if (BREAK.test(rest)) paragraph = [];
    else if (paragraph.length > 0) paragraph.push(i);
    else if (!/^ {4}/.test(rest)) paragraph = [i];
  }
  return lines;
}

/** Sorts each line of a file into code, blank, comment, or a line that is not counted as a comment. */
function classify(text: string, lang: Lang | null, markdown: boolean): Line[] {
  if (markdown) return markdownLines(text);
  const lines: Line[] = [];
  const edges: Edges[] = [];
  let state: Frame[] = [];
  for (const [i, t] of splitLines(text).entries()) {
    const s = t.trim();
    const startsInBlock = state.at(-1)?.kind === "block";
    let kind: Kind = "code";
    let parts: Pick<Split, "code" | "comment" | "starts"> = { code: t, comment: "", starts: [] };
    if (i === 0 && lang?.shebang === true && SHEBANG.test(t)) {
      kind = "shebang";
      parts = { code: "", comment: "", starts: [] };
    } else if (lang !== null) {
      const split = splitLine(t, lang, state);
      state = split.state;
      parts = split;
      if (s === "") kind = "blank";
      else if (split.code.trim() === "") kind = "comment";
    } else if (s === "") kind = "blank";
    const note = kind === "comment" ? noteOf(s) : "";
    if (kind === "comment" && lang !== null && (DIRECTIVE.test(note) || directiveIn(parts.comment, parts.starts, lang.suppress) !== null)) kind = "directive";
    lines.push({ text: t, kind, note, code: parts.code, comment: parts.comment, starts: parts.starts });
    edges.push({ startsInBlock });
  }
  markLicence(lines, edges, lang);
  return lines;
}

/**
 * Marks the licence header: each comment group before the first code line
 * that names a licence, copyright, or SPDX. A group is one block comment, or
 * line comments in a row, so a later comment keeps its kind.
 */
function markLicence(lines: Line[], edges: Edges[], lang: Lang | null): void {
  if (lang === null) return;
  const isComment = (line: Line): boolean => line.kind === "comment" || line.kind === "directive";
  const viaLine = (i: number): boolean => !edges[i].startsInBlock && lang.line.some((token) => lines[i].text.trim().startsWith(token));
  let group: number[] = [];
  const close = (): void => {
    if (group.some((i) => LICENCE.test(lines[i].text))) for (const i of group) if (lines[i].kind === "comment") lines[i].kind = "licence";
    group = [];
  };
  for (const [i, line] of lines.entries()) {
    if (line.kind === "code") break;
    if (!isComment(line)) {
      if (!edges[i].startsInBlock) close();
      continue;
    }
    const joins = group.length > 0 && (edges[i].startsInBlock || (viaLine(i) && viaLine(group[group.length - 1]) && i === group[group.length - 1] + 1));
    if (!joins) close();
    group.push(i);
  }
  close();
}

/** Drops a comma-separated rule list from the front: its first name, and one more after each name that ends with a comma. */
function dropList(words: string[]): string[] {
  if (words.length === 0 || SEPARATOR.test(words[0])) return words;
  let i = 1;
  while (i < words.length && words[i - 1].endsWith(",")) i++;
  return words.slice(i);
}

/** The words after the first word that matches a separator, or none when no word does. */
function after(words: string[], separator: RegExp): string[] {
  const at = words.findIndex((w) => separator.test(w));
  return at === -1 ? [] : words.slice(at + 1);
}

/**
 * True when the text after a suppression holds a reason: three words or more
 * after its rule names. The rule names follow each directive's own syntax:
 * ESLint's reason follows "--", SwiftLint's follows " - ", since every word
 * before it is a rule name, and noqa's codes have the form E501.
 */
function hasReason(directive: string, rest: string): boolean {
  const s = rest.replace(/(\*\/|-->)\s*$/, "");
  const split = (x: string): string[] => x.trim().split(/\s+/).filter(Boolean);
  let words: string[];
  if (directive.startsWith("@ts-")) words = split(s);
  else if (directive.startsWith("eslint-")) words = after(split(s), /^-{2,}$/);
  else if (directive.startsWith("biome-")) words = after(split(s), /:$/);
  else if (/^type:/.test(directive)) words = split(s.replace(/^\[[^\]]*\]/, ""));
  else if (directive.startsWith("swiftlint:")) words = after(split(s), SEPARATOR);
  else if (directive === "noqa") {
    words = split(s.replace(/^\s*:/, ""));
    while (words.length > 0 && /^([A-Z]+[0-9]+)?,?$/.test(words[0])) words.shift();
  } else words = /^\s*:/.test(s) ? dropList(split(s.replace(/^\s*:/, ""))) : split(s);
  if (words.length > 0 && SEPARATOR.test(words[0])) words = words.slice(1);
  return words.filter((w) => /\p{L}/u.test(w)).length >= 3;
}

/**
 * The directive at a place where a comment's text begins, after the stars,
 * slashes, and space of its opening, with the text after it; null when none
 * begins there. A directive named inside prose is no directive.
 */
function directiveIn(comment: string, starts: number[], suppress: RegExp): { directive: string; rest: string } | null {
  const sticky = new RegExp(suppress.source, "y");
  for (const start of starts) {
    let at = start;
    while (at < comment.length && /[\s*/!]/.test(comment[at])) at++;
    sticky.lastIndex = at;
    const m = sticky.exec(comment);
    if (m !== null) return { directive: m[1] ?? m[0], rest: comment.slice(sticky.lastIndex) };
  }
  return null;
}

/** True when a line is a comment line with text, which can give the reason for a suppression below it; a bare "/*" gives none. */
const reasonAbove = (line: Line | undefined): boolean => line?.kind === "comment" && line.note !== "";

/** True when the suppression comment on a line has no reason: three words after it, or a comment line above. */
function suppressionAt(lines: Line[], i: number, lang: Lang): boolean {
  const found = directiveIn(lines[i].comment, lines[i].starts, lang.suppress);
  if (found === null) return false;
  return !(hasReason(found.directive, found.rest) || reasonAbove(lines[i - 1]));
}

/** The code of a whole file, string contents masked and comments blanked, as one text, with a way back to the lines. */
type Stream = { text: string; lineOf: (offset: number) => number; rawAt: (offset: number) => string };

function stream(lines: Line[]): Stream {
  const starts: number[] = [];
  let text = "";
  for (const line of lines) {
    starts.push(text.length);
    text += `${line.code}\n`;
  }
  const index = (offset: number): number => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  return {
    text,
    lineOf: (offset) => index(offset) + 1,
    rawAt: (offset) => {
      const n = index(offset);
      return lines[n].text[offset - starts[n]] ?? "\n";
    },
  };
}

/** A match on the code stream: the lines it spans, from its `at` group, or its start, to its end. */
type Span = { from: number; to: number; at: number; match: RegExpExecArray };

function spans(s: Stream, pattern: RegExp): Span[] {
  const out: Span[] = [];
  for (const m of s.text.matchAll(new RegExp(pattern.source, "gmd"))) {
    const at = m.indices?.groups?.at?.[0] ?? m.index;
    out.push({ from: s.lineOf(at), to: s.lineOf(m.index + Math.max(m[0].length - 1, 0)), at, match: m });
  }
  return out;
}

/** The spans of a call pattern that are calls: a name that a declaration keyword stands before, such as `def breakpoint():`, is defined, not called. */
function calls(s: Stream, pattern: RegExp | null, lang: Lang): Span[] {
  if (pattern === null) return [];
  const { declares } = lang;
  return spans(s, pattern).filter((span) => declares === undefined || !declares.test(s.text.slice(Math.max(0, span.at - 200), span.at)));
}

/** The line a span is reported on when one of its lines is new: its first line when new, else its first new line. */
function newLineOf(span: Span, isNew: Set<number>): number | null {
  if (isNew.has(span.from)) return span.from;
  for (let n = span.from + 1; n <= span.to; n++) if (isNew.has(n)) return n;
  return null;
}

const RUST_REASON = /\breason\s*=\s*(?:b?r(#*))?"(?<text>[^"]*)"\1/d;

/**
 * True when a suppression attribute has no reason: a `reason = "..."` of
 * three words or more inside it, a comment of three words after it, or a
 * comment line directly above it.
 */
function attributeUnexplained(s: Stream, span: Span, lines: Line[]): boolean {
  const body = span.match.indices?.groups?.body;
  if (body !== undefined) {
    const r = RUST_REASON.exec(s.text.slice(body[0], body[1]));
    const text = r?.indices?.groups?.text;
    if (text !== undefined) {
      let reason = "";
      for (let k = body[0] + text[0]; k < body[0] + text[1]; k++) reason += s.rawAt(k);
      if (hasReason("reason", reason)) return false;
    }
  }
  return !(hasReason("allow", lines[span.to - 1].comment) || reasonAbove(lines[span.from - 2]));
}

const emojiSite = (line: Line): boolean => line.kind === "comment" || line.kind === "directive" || line.kind === "licence" || line.kind === "heading";
/** A doc tag such as `@param x` is prose, except in CSS, where `@media` and its kin open rules. */
const readsAsCode = (note: string, lang: Lang): boolean => note !== "" && (lang === CSS || !DOC_TAG.test(note)) && (/[;{})]$/.test(note) || lang.keyword.test(note));

type Profile = { comments: number; nonBlank: number; prints: boolean; emoji: boolean };

function profile(lines: Line[], lang: Lang | null): Profile {
  const p: Profile = { comments: 0, nonBlank: 0, prints: false, emoji: false };
  for (const line of lines) {
    if (line.kind !== "blank") p.nonBlank++;
    if (line.kind === "comment") p.comments++;
    if (emojiSite(line) && EMOJI.test(line.text)) p.emoji = true;
  }
  if (lang?.print) p.prints = calls(stream(lines), lang.print, lang).length > 0;
  return p;
}

/* ── the scan ────────────────────────────────────────────────────────────── */

type Prepared = { ctx: Context; baseline: Snapshot; changed: Changed[]; kept: ScanResult["kept"] };

/** Reads the build and compares the files. With `build`, the receipts are checked first, whatever the output. */
function prepare(plan: string, root: string, build: boolean): Prepared {
  const ctx = open(plan, root);
  const kept = build ? keptHits(ctx.receipts) : [];
  const baseline = loadSnapshot(ctx, ctx.baselineRef);
  const base = build ? baseline : loadSnapshot(ctx, ctx.baseRef);
  const includes = [...new Set([...baseline.includes, ...base.includes])];
  return { ctx, baseline, changed: compare(ctx, base, includes), kept };
}

function fileHits(c: Changed, baseline: Snapshot, ctx: Context, neighbours: (path: string, lang: Lang) => Profile): Hit[] {
  if (c.current === null || c.newLines.length === 0) return [];
  if (c.lang === null && !c.markdown) return [];
  const current = textOf(c.current);
  if (current === null) return [];
  const lines = classify(current, c.lang, c.markdown);
  const baseText = textOf(c.base);
  const baseProfile = baseText === null ? null : profile(classify(baseText, c.lang, c.markdown), c.lang);
  const hits: Hit[] = [];
  const hit = (line: number, signal: Signal, fix: string): void => {
    hits.push({ path: printable(c.path), line, signal, fix });
  };
  const at = (n: number): Line | undefined => lines[n - 1];

  if (!c.markdown && c.lang !== null) {
    const lang = c.lang;
    const atBaseline = textOf(snapshotBytes(ctx, baseline, c.path));
    let share: number;
    if (atBaseline !== null) {
      const p = profile(classify(atBaseline, lang, false), lang);
      share = p.nonBlank === 0 ? 0 : p.comments / p.nonBlank;
    } else {
      const n = neighbours(c.path, lang);
      share = n.nonBlank === 0 ? 0.1 : n.comments / n.nonBlank;
    }
    const comments = c.newLines.filter((n) => at(n)?.kind === "comment");
    const limit = Math.ceil(share * c.newLines.length - 1e-9) + 2;
    if (comments.length > limit) hit(comments[limit], "comment-share", `${comments.length} new comment lines, the limit is ${limit}; cut the comments that repeat the code`);
    const printsAllowed = baseProfile !== null ? baseProfile.prints : neighbours(c.path, lang).prints;
    for (const n of c.newLines) {
      const line = at(n);
      if (line === undefined) continue;
      if (line.kind === "comment" && NARRATION.test(line.note)) hit(n, "narration", "describe the code, not the change");
      if (suppressionAt(lines, n - 1, lang)) hit(n, "suppression", "fix the cause, or give a reason of three words or more");
    }
    const isNew = new Set(c.newLines);
    const code = stream(lines);
    const stops = new Set<number>();
    for (const span of calls(code, lang.stop, lang)) {
      const n = newLineOf(span, isNew);
      if (n !== null && !stops.has(n)) {
        stops.add(n);
        hit(n, "debug", "remove the debugger or breakpoint call");
      }
    }
    const prints = new Set<number>();
    for (const span of printsAllowed ? [] : calls(code, lang.print, lang)) {
      const n = newLineOf(span, isNew);
      if (n !== null && !stops.has(n) && !prints.has(n)) {
        prints.add(n);
        hit(n, "debug", "remove the print call; this file had none");
      }
    }
    for (const span of lang.attribute === undefined ? [] : spans(code, lang.attribute)) {
      const n = newLineOf(span, isNew);
      if (n !== null && attributeUnexplained(code, span, lines)) hit(n, "suppression", "fix the cause, or give a reason of three words or more");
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

/** Each pass or fix receipt that kept hits, with its note. A pass or fix with no slop check stops the scan: no fallback reads it. */
function keptHits(receipts: Record<string, unknown>[]): ScanResult["kept"] {
  const kept: ScanResult["kept"] = [];
  for (const r of receipts) {
    if (r.event !== "pass" && r.event !== "fix") continue;
    const slop = (Array.isArray(r.checks) ? r.checks : []).find((c) => isObject(c) && c.id === "slop");
    if (!isObject(slop) || typeof slop.observed !== "string") throw new ScanError(`the ${String(r.event)} receipt seq ${String(r.seq)} has no slop check`);
    if (/^\d+ kept\b/.test(slop.observed)) kept.push({ todo: String(r.todo), note: oneLine(String(r.note ?? "")) });
  }
  return kept;
}

/**
 * Scans the files of a build: from the base the receipts give, or with
 * `build` from the baseline. Returns the file hits, the count of each signal,
 * the size, and each receipt that kept hits. Throws ScanError when it cannot
 * run. It checks no commit message.
 */
export function scan(plan: string, options: { root?: string; build?: boolean } = {}): ScanResult {
  const { ctx, baseline, changed, kept } = prepare(plan, options.root ?? ".", options.build === true);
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
      const body = textOf(snapshotBytes(ctx, baseline, other));
      if (body === null) continue;
      const p = profile(classify(body, lang, false), lang);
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
  const body = lines
    .map((text, i) => ({ text, n: i + 1 }))
    .slice(1)
    .filter((l) => l.text.trim() !== "");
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
    const text = gitDiff(prepared.ctx.root, [], c.left, c.current).split("\n");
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
  if (args.build) {
    for (const k of result.kept) write(`kept ${k.todo}: ${k.note}`);
  }
  if (inMessage.length > 0) return 1;
  return result.hits.length > 0 && !args.keep ? 1 : 0;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
