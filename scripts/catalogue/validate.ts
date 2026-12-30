#!/usr/bin/env bun
/**
 * silly-skills repository validator.
 *
 * Zero runtime dependencies. Runs on Bun and uses only built-ins: Bun's
 * Node-compatible `node:fs` / `node:path` for traversal and reading, plus a
 * hand-rolled frontmatter parser (no YAML or markdown package).
 *
 * This module holds the implementation. The repository's validate entry is
 * the public one: it forwards its arguments, its exit status, and every export
 * here, so `bun run validate` and the modules that import that entry keep
 * working.
 *
 * Usage:
 *   bun run validate [rootDir]    # rootDir defaults to process.cwd()
 *
 * Every failure prints exactly one line:
 *   ERROR[<CODE>] <file>:<line> <message>
 * Warnings use the same shape with the WARNING prefix and never change the exit
 * code. The run always ends with the summary line:
 *   <N> skills validated, <M> errors, <P> agent personas
 * Exit code is 0 when there are no errors, 1 otherwise.
 *
 * ── Error codes ──────────────────────────────────────────────────────────────
 *   LAYOUT              A SKILL.md under skills/ is not at exactly
 *                       skills/<category>/<skill-name>/SKILL.md, or its category
 *                       directory is not review | ai-health | docs | engineering |
 *                       planning | research | workflow.
 *   FRONTMATTER         Frontmatter is missing or malformed: no `---` on line 1,
 *                       no closing `---`, an unparsable line, a duplicate key, a
 *                       missing required key (`name`, `description`, `license`,
 *                       or the `metadata:` mapping), or `license` is not
 *                       CC-BY-ND-4.0.
 *   NAME_MISMATCH       `name` is not 1-64 chars, does not match
 *                       ^[a-z0-9]+(-[a-z0-9]+)*$, or is not exactly the skill
 *                       directory name. One code deliberately covers all three
 *                       `name` failures so callers can grep a single code.
 *   RESERVED_NAME       `name` contains a reserved word — `anthropic` or
 *                       `claude` — as a case-insensitive substring. Reported
 *                       separately from NAME_MISMATCH because the name is
 *                       otherwise well-formed; only the word is disallowed.
 *   DESCRIPTION_LENGTH  `description` is not 1-1024 characters.
 *   VERSION             `metadata.version` is missing or is not valid SemVer.
 *   CATEGORY            `metadata.category` is missing or is not exactly the
 *                       parent category directory name.
 *   FOOTER              The last non-empty line of the file is not exactly the
 *                       required attribution footer. This is a full-string
 *                       comparison, not a substring or prefix check.
 *   MISSING_EXAMPLES    A skill directory has no examples.md beside its
 *                       SKILL.md, that examples.md is blank — zero bytes or
 *                       nothing but whitespace — or it does not carry the three
 *                       required top-level sections `## Prompt`,
 *                       `## Without skill` and `## With skill` in that order.
 *                       Headings inside fenced code blocks do not count. Other
 *                       headings may appear around or between the three. Every
 *                       skill ships worked examples.
 *   FORBIDDEN_CONTENT   A secret-shaped string, a non-example email address, or
 *                       an absolute local filesystem path was found in a
 *                       non-gitignored text file anywhere in the working tree.
 *                       Untracked-but-not-ignored files are scanned too.
 *   BADGE_COUNT         README.md's canonical skill-count badge is missing,
 *                       appears more than once, or reports a number other than
 *                       the discovered skill count.
 *   AGENT_BADGE_COUNT   README.md's canonical agent-count badge is missing,
 *                       appears more than once, or reports a number other than
 *                       the discovered agent-persona count (directories under
 *                       agents/).
 *   DUPLICATE_NAME      Two or more skills declare the same frontmatter `name`.
 *   SUGGESTED_MODEL     `metadata.suggested-model` is present but does not match
 *                       provider/model (`^[a-z0-9-]+/[a-z0-9.-]+$`), or
 *                       `metadata.suggested-effort` is present but is not one of
 *                       low | medium | high | xhigh | max, or is present without
 *                       `metadata.suggested-model`. One code covers both keys.
 *   AGENT_WRAPPERS      A skill that declares `metadata.suggested-model` is not
 *                       named by at least one agents/<persona>/skill sidecar, a
 *                       persona folder is missing one of claude-code.md,
 *                       opencode.md, or grok-build.md, a wrapper is blank or has
 *                       malformed frontmatter, claude-code.md / grok-build.md
 *                       `name` is not the persona folder name, or the sidecar
 *                       is missing, empty or has a blank or duplicate entry.
 *                       List one selectable skill per line.
 *                       Each name must match a skill directory and appear as
 *                       a whole word in each body. If any listed skill has a
 *                       model hint, every wrapper must set `model`.
 *                       A leftover skills/<category>/<skill>/agents/ directory
 *                       fails too. In an OpenCode `permissions` list, the
 *                       quoted wildcard action `"*"` is allowed only in the
 *                       first rule, as a deny on the quoted resource `"*"`.
 *
 * ── Warning codes ────────────────────────────────────────────────────────────
 *   BADGE_COUNT         Skipped because the repository has 0 skills or has no
 *                       README.md yet. The hard check activates once skills exist.
 *   AGENT_BADGE_COUNT   Skipped because the repository has 0 agent personas or
 *                       has no README.md yet. The hard check activates once
 *                       agent personas exist.
 *   INTERNAL_REFERENCE  An internal-host or localhost reference outside a fenced
 *                       code block. Reported, never fatal.
 */

import { type Dirent, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export const CATEGORIES = ["review", "ai-health", "docs", "engineering", "planning", "research", "workflow"] as const;

export const FOOTER = "© Sillybit — https://github.com/Sillybit-io/silly-skills — CC BY-ND 4.0. Attribution required; do not republish modified versions without written approval.";

export const LICENSE_ID = "CC-BY-ND-4.0";

export const REQUIRED_EXAMPLE_SECTIONS_IN_ORDER = ["Prompt", "Without skill", "With skill"] as const;

const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const RESERVED_NAME_WORDS = ["anthropic", "claude"] as const;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const BADGE_SOURCE = "https://img\\.shields\\.io/badge/skills-(\\d+)-blue";
const AGENT_BADGE_SOURCE = "https://img\\.shields\\.io/badge/agents-(\\d+)-blue";

export const SUGGESTED_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
const SUGGESTED_MODEL_RE = /^[a-z0-9-]+\/[a-z0-9.-]+$/;
export const AGENT_WRAPPERS = ["claude-code.md", "opencode.md", "grok-build.md"] as const;

/**
 * Secret / privacy patterns. Every pattern is written with character classes so
 * that this source file never matches itself — the scanner covers the whole
 * working tree, including scripts/.
 */
const FORBIDDEN_PATTERNS: { label: string; source: string }[] = [
  { label: "PEM key marker", source: "[-]{5}BEGIN" },
  { label: "AWS access key id", source: "AKIA[0-9A-Z]{16}" },
  { label: "GitHub token", source: "ghp_[A-Za-z0-9]{36}" },
  { label: "Slack token", source: "xox[bap]-" },
  { label: "API-key-shaped secret", source: "sk-[A-Za-z0-9]{20,}" },
  { label: "absolute local path", source: "\\/Users\\/" },
  { label: "absolute Windows path", source: "C:[\\\\]" },
];

const WARN_PATTERNS: { label: string; source: string }[] = [
  { label: "internal hostname", source: "[.]internal[.]" },
  { label: "localhost reference", source: "localhost[:]" },
];

const EMAIL_SOURCE = "[A-Za-z0-9._%+-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\\.[A-Za-z]{2,}";

const MAX_SCAN_BYTES = 1024 * 1024;

export type Finding = {
  code: string;
  file: string;
  line: number;
  message: string;
};

export type Result = {
  skillCount: number;
  skillNames: string[];
  agentCount: number;
  errors: Finding[];
  warnings: Finding[];
};

/* ── .gitignore handling ───────────────────────────────────────────────────── */

type IgnoreRule = {
  base: string;
  negate: boolean;
  dirOnly: boolean;
  anchored: boolean;
  re: RegExp;
};

function compileIgnorePattern(base: string, pattern: string): IgnoreRule | null {
  let p = pattern.trim();
  if (p === "" || p.startsWith("#")) return null;

  let negate = false;
  if (p.startsWith("!")) {
    negate = true;
    p = p.slice(1);
  }

  let dirOnly = false;
  if (p.endsWith("/")) {
    dirOnly = true;
    p = p.slice(0, -1);
  }
  if (p === "") return null;

  let anchored = false;
  if (p.startsWith("/")) {
    anchored = true;
    p = p.slice(1);
  } else if (p.includes("/")) {
    anchored = true;
  }

  let src = "";
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    if (ch === "*") {
      if (p[i + 1] === "*") {
        src += ".*";
        i++;
      } else {
        src += "[^/]*";
      }
    } else if (ch === "?") {
      src += "[^/]";
    } else {
      src += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }

  return { base, negate, dirOnly, anchored, re: new RegExp(`^${src}$`) };
}

function ignoreMatches(rule: IgnoreRule, relPath: string): boolean {
  let target = relPath;
  if (rule.base !== "") {
    if (!target.startsWith(`${rule.base}/`)) return false;
    target = target.slice(rule.base.length + 1);
  }
  if (rule.anchored) return rule.re.test(target);

  const segments = target.split("/");
  for (let i = 0; i < segments.length; i++) {
    if (rule.re.test(segments.slice(i).join("/"))) return true;
  }
  return false;
}

function isIgnored(relPath: string, isDir: boolean, rules: IgnoreRule[]): boolean {
  let ignored = false;
  for (const rule of rules) {
    if (rule.dirOnly && !isDir) continue;
    if (ignoreMatches(rule, relPath)) ignored = !rule.negate;
  }
  return ignored;
}

/* ── filesystem helpers ────────────────────────────────────────────────────── */

/** All non-ignored files under `root`, repo-relative, posix separators, sorted. */
export function listFiles(root: string): string[] {
  const out: string[] = [];

  const walkDir = (relDir: string, rules: IgnoreRule[]): void => {
    const abs = relDir === "" ? root : join(root, relDir);
    let entries: Dirent[];
    try {
      entries = readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }

    let localRules = rules;
    if (entries.some((e) => e.isFile() && e.name === ".gitignore")) {
      const text = readTextFile(join(abs, ".gitignore"));
      if (text !== null) {
        const added: IgnoreRule[] = [];
        for (const line of text.split(/\r?\n/)) {
          const rule = compileIgnorePattern(relDir, line);
          if (rule) added.push(rule);
        }
        localRules = rules.concat(added);
      }
    }

    for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === ".git") continue;
      const rel = relDir === "" ? entry.name : `${relDir}/${entry.name}`;
      const isDir = entry.isDirectory();
      if (isIgnored(rel, isDir, localRules)) continue;
      if (isDir) walkDir(rel, localRules);
      else if (entry.isFile()) out.push(rel);
    }
  };

  walkDir("", []);
  return out.sort();
}

/** Reads a file as UTF-8 text. Returns null for missing, oversized, or binary files. */
function readTextFile(abs: string): string | null {
  try {
    const stat = statSync(abs);
    if (!stat.isFile() || stat.size > MAX_SCAN_BYTES) return null;
    const buf = readFileSync(abs);
    if (buf.subarray(0, 8192).includes(0)) return null;
    return buf.toString("utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return null;
  }
}

/* ── frontmatter ───────────────────────────────────────────────────────────── */

export type PermissionRule = {
  action: string;
  resource: string;
  effect: string;
  line: number;
};

type Frontmatter = {
  ok: boolean;
  top: Record<string, string>;
  nested: Record<string, Record<string, string>>;
  lineOf: Record<string, number>;
  permissions: PermissionRule[];
  problems: { line: number; message: string }[];
};

function isQuoted(value: string): boolean {
  if (value.length < 2) return false;
  const first = value[0];
  const last = value[value.length - 1];
  return (first === '"' && last === '"') || (first === "'" && last === "'");
}

function unquote(value: string): string {
  return isQuoted(value) ? value.slice(1, -1) : value;
}

const PERMISSION_EFFECTS = ["allow", "ask", "deny"] as const;

/** A rule while it is parsed: its place in the list and which fields were quoted. */
type RuleDraft = PermissionRule & { index: number; quoted: Set<string> };

const WILDCARD_ACTION_RULE = 'permissions action "*" is allowed only in the first rule, as a deny on resource "*", with both values quoted';

/**
 * Parses the fixed frontmatter shape used by this repository: `---`, a block of
 * `key: value` pairs plus one level of nested mapping (`metadata:` with indented
 * sub-keys), then a closing `---`.
 *
 * Agent files pass `{ permissionList: true }` so an OpenCode `permissions` list
 * is stored as an array. SKILL.md parsing leaves the flag off, and a YAML list
 * there is still an error. The nested map cannot hold that list: every rule
 * repeats `action`, `resource`, and `effect`.
 *
 * An action is a lowercase word, with one exception: the quoted wildcard
 * `"*"` may open the list as a deny on the quoted resource `"*"`. That rule
 * turns OpenCode's allow-all base policy into a deny-all one, so the rules
 * after it are the only grants. Anywhere else, or with another resource or
 * effect, a wildcard action would grant or ask for every tool at once. Two
 * quoted patterns on the quoted resource `"*"` are allowed after it: `"*_*"`
 * may only ask, which covers every MCP tool, since OpenCode names one
 * `<server>_<tool>`; and `"<server>_*"` may only deny.
 */
export function parseFrontmatter(lines: string[], options?: { permissionList?: boolean }): Frontmatter {
  const top: Record<string, string> = {};
  const nested: Record<string, Record<string, string>> = {};
  const lineOf: Record<string, number> = {};
  const permissions: PermissionRule[] = [];
  const problems: { line: number; message: string }[] = [];
  const allowPermissionList = options?.permissionList === true;

  if (lines.length === 0 || lines[0].trimEnd() !== "---") {
    problems.push({ line: 1, message: "file must start with '---' on line 1" });
    return { ok: false, top, nested, lineOf, permissions, problems };
  }

  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trimEnd() === "---") {
      end = i;
      break;
    }
  }
  if (end === -1) {
    problems.push({
      line: Math.max(lines.length, 1),
      message: "frontmatter has no closing '---'",
    });
    return { ok: false, top, nested, lineOf, permissions, problems };
  }

  let currentMap: string | null = null;
  let inPermissionList = false;
  let currentRule: RuleDraft | null = null;
  let ruleCount = 0;

  const finishRule = (): void => {
    if (currentRule === null) return;
    const draft = currentRule;
    currentRule = null;
    const rule: PermissionRule = {
      action: draft.action,
      resource: draft.resource,
      effect: draft.effect,
      line: draft.line,
    };
    if (rule.action === "" || rule.resource === "" || rule.effect === "") {
      problems.push({
        line: rule.line,
        message: "permissions rule needs action, resource, and effect",
      });
      return;
    }
    if (!(PERMISSION_EFFECTS as readonly string[]).includes(rule.effect)) {
      problems.push({
        line: rule.line,
        message: `permissions effect '${rule.effect}' must be one of ${PERMISSION_EFFECTS.join(" | ")}`,
      });
      return;
    }
    if (rule.action === "*") {
      const initialDeny = draft.index === 0 && draft.quoted.has("action") && rule.resource === "*" && draft.quoted.has("resource") && rule.effect === "deny";
      if (!initialDeny) {
        problems.push({ line: rule.line, message: WILDCARD_ACTION_RULE });
        return;
      }
      permissions.push(rule);
      return;
    }
    const quotedAll = draft.quoted.has("action") && rule.resource === "*" && draft.quoted.has("resource");
    const asksEveryMcpTool = rule.action === "*_*" && rule.effect === "ask";
    const deniesOneServer = /^[a-z][a-z0-9-]*_\*$/.test(rule.action) && rule.effect === "deny";
    if (quotedAll && (asksEveryMcpTool || deniesOneServer)) {
      permissions.push(rule);
      return;
    }
    if (!/^[a-z][a-z0-9_-]*$/.test(rule.action)) {
      problems.push({
        line: rule.line,
        message: `permissions action '${rule.action}' must be a lowercase word`,
      });
      return;
    }
    permissions.push(rule);
  };

  const setRuleField = (rule: RuleDraft, key: string, value: string, line: number): void => {
    if (key !== "action" && key !== "resource" && key !== "effect") {
      problems.push({ line, message: `permissions rule has unknown field '${key}'` });
      return;
    }
    if (rule[key] !== "") {
      problems.push({ line, message: `permissions rule repeats '${key}'` });
      return;
    }
    if (isQuoted(value)) rule.quoted.add(key);
    rule[key] = unquote(value);
  };

  for (let i = 1; i < end; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;

    const indent = raw.length - raw.trimStart().length;
    const listItem = /^-\s+([A-Za-z0-9_-]+):[ \t]*(.*)$/.exec(trimmed);

    if (inPermissionList && listItem) {
      finishRule();
      currentRule = { action: "", resource: "", effect: "", line: i + 1, index: ruleCount++, quoted: new Set() };
      setRuleField(currentRule, listItem[1], listItem[2].trim(), i + 1);
      continue;
    }

    if (inPermissionList && indent > 0) {
      const field = /^([A-Za-z0-9_-]+):[ \t]*(.*)$/.exec(trimmed);
      if (!field || currentRule === null) {
        problems.push({ line: i + 1, message: `cannot parse frontmatter line: ${trimmed}` });
        continue;
      }
      setRuleField(currentRule, field[1], field[2].trim(), i + 1);
      continue;
    }

    if (inPermissionList && indent === 0) {
      finishRule();
      inPermissionList = false;
      currentMap = null;
    }

    const match = /^([A-Za-z0-9_-]+):[ \t]*(.*)$/.exec(trimmed);
    if (!match) {
      problems.push({ line: i + 1, message: `cannot parse frontmatter line: ${trimmed}` });
      continue;
    }

    const key = match[1];
    const value = match[2].trim();

    if (indent === 0) {
      currentMap = null;
      if (key in top || key in nested || (key === "permissions" && permissions.length > 0)) {
        problems.push({ line: i + 1, message: `duplicate frontmatter key '${key}'` });
        continue;
      }
      if (key === "permissions" && value === "" && allowPermissionList) {
        lineOf[key] = i + 1;
        inPermissionList = true;
        continue;
      }
      if (value === "") {
        nested[key] = {};
        lineOf[key] = i + 1;
        currentMap = key;
      } else {
        top[key] = unquote(value);
        lineOf[key] = i + 1;
      }
    } else {
      if (currentMap === null) {
        problems.push({
          line: i + 1,
          message: `indented key '${key}' has no parent mapping`,
        });
        continue;
      }
      if (key in nested[currentMap]) {
        problems.push({
          line: i + 1,
          message: `duplicate frontmatter key '${currentMap}.${key}'`,
        });
        continue;
      }
      nested[currentMap][key] = unquote(value);
      lineOf[`${currentMap}.${key}`] = i + 1;
    }
  }

  finishRule();

  return { ok: problems.length === 0, top, nested, lineOf, permissions, problems };
}

/* ── content scanning ──────────────────────────────────────────────────────── */

function emailIsAllowed(address: string): boolean {
  const domain = address.slice(address.lastIndexOf("@") + 1).toLowerCase();
  if (domain === "example.com" || domain.endsWith(".example.com")) return true;
  if (domain.startsWith("noreply.") || domain.includes(".noreply.")) return true;
  return false;
}

function scanForbiddenContent(root: string, files: string[], errors: Finding[], warnings: Finding[]): void {
  const emailRe = new RegExp(EMAIL_SOURCE, "g");

  for (const rel of files) {
    const text = readTextFile(join(root, rel));
    if (text === null) continue;

    const lines = text.split(/\r?\n/);
    let inFence = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const lineNo = i + 1;

      if (/^\s*(?:```|~~~)/.test(line)) {
        inFence = !inFence;
        continue;
      }

      for (const pattern of FORBIDDEN_PATTERNS) {
        const re = new RegExp(pattern.source);
        const hit = re.exec(line);
        if (hit) {
          errors.push({
            code: "FORBIDDEN_CONTENT",
            file: rel,
            line: lineNo,
            message: `${pattern.label} detected (matched '${hit[0]}')`,
          });
        }
      }

      for (const hit of line.matchAll(emailRe)) {
        if (emailIsAllowed(hit[0])) continue;
        errors.push({
          code: "FORBIDDEN_CONTENT",
          file: rel,
          line: lineNo,
          message: `email address '${hit[0]}' is not an example.com or noreply address`,
        });
      }

      if (inFence) continue;
      for (const pattern of WARN_PATTERNS) {
        const re = new RegExp(pattern.source);
        const hit = re.exec(line);
        if (hit) {
          warnings.push({
            code: "INTERNAL_REFERENCE",
            file: rel,
            line: lineNo,
            message: `${pattern.label} outside a fenced code block (matched '${hit[0]}')`,
          });
        }
      }
    }
  }
}

function checkBadgeCount(root: string, skillCount: number, errors: Finding[], warnings: Finding[]): void {
  const readme = readTextFile(join(root, "README.md"));

  if (readme === null) {
    warnings.push({
      code: "BADGE_COUNT",
      file: "README.md",
      line: 0,
      message: "skipped: no README.md found at the repository root",
    });
    return;
  }

  if (skillCount === 0) {
    warnings.push({
      code: "BADGE_COUNT",
      file: "README.md",
      line: 0,
      message: "skipped: 0 skills discovered, so the README skill-count badge is not asserted yet",
    });
    return;
  }

  const lines = readme.split(/\r?\n/);
  const hits: { line: number; count: number }[] = [];
  for (let i = 0; i < lines.length; i++) {
    for (const hit of lines[i].matchAll(new RegExp(BADGE_SOURCE, "g"))) {
      hits.push({ line: i + 1, count: Number(hit[1]) });
    }
  }

  if (hits.length === 0) {
    errors.push({
      code: "BADGE_COUNT",
      file: "README.md",
      line: 1,
      message: `missing the canonical skill-count badge https://img.shields.io/badge/skills-${skillCount}-blue`,
    });
    return;
  }
  if (hits.length > 1) {
    for (const hit of hits) {
      errors.push({
        code: "BADGE_COUNT",
        file: "README.md",
        line: hit.line,
        message: `the skill-count badge must appear exactly once, found ${hits.length} occurrences`,
      });
    }
    return;
  }
  if (hits[0].count !== skillCount) {
    errors.push({
      code: "BADGE_COUNT",
      file: "README.md",
      line: hits[0].line,
      message: `badge reports ${hits[0].count} skills but ${skillCount} skills were discovered`,
    });
  }
}

function checkAgentBadgeCount(root: string, agentCount: number, errors: Finding[], warnings: Finding[]): void {
  const readme = readTextFile(join(root, "README.md"));

  if (readme === null) {
    warnings.push({
      code: "AGENT_BADGE_COUNT",
      file: "README.md",
      line: 0,
      message: "skipped: no README.md found at the repository root",
    });
    return;
  }

  if (agentCount === 0) {
    warnings.push({
      code: "AGENT_BADGE_COUNT",
      file: "README.md",
      line: 0,
      message: "skipped: 0 agent personas discovered, so the README agent-count badge is not asserted yet",
    });
    return;
  }

  const lines = readme.split(/\r?\n/);
  const hits: { line: number; count: number }[] = [];
  for (let i = 0; i < lines.length; i++) {
    for (const hit of lines[i].matchAll(new RegExp(AGENT_BADGE_SOURCE, "g"))) {
      hits.push({ line: i + 1, count: Number(hit[1]) });
    }
  }

  if (hits.length === 0) {
    errors.push({
      code: "AGENT_BADGE_COUNT",
      file: "README.md",
      line: 1,
      message: `missing the canonical agent-count badge https://img.shields.io/badge/agents-${agentCount}-blue`,
    });
    return;
  }
  if (hits.length > 1) {
    for (const hit of hits) {
      errors.push({
        code: "AGENT_BADGE_COUNT",
        file: "README.md",
        line: hit.line,
        message: `the agent-count badge must appear exactly once, found ${hits.length} occurrences`,
      });
    }
    return;
  }
  if (hits[0].count !== agentCount) {
    errors.push({
      code: "AGENT_BADGE_COUNT",
      file: "README.md",
      line: hits[0].line,
      message: `badge reports ${hits[0].count} agent personas but ${agentCount} were discovered`,
    });
  }
}

/* ── skill validation ──────────────────────────────────────────────────────── */

function topLevelHeadingsOutsideFences(text: string): string[] {
  const headings: string[] = [];
  let openFenceChar = "";
  let openFenceLength = 0;

  for (const line of text.split(/\r?\n/)) {
    const fence = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      const char = fence[1][0];
      const length = fence[1].length;
      if (openFenceLength === 0) {
        openFenceChar = char;
        openFenceLength = length;
      } else if (char === openFenceChar && length >= openFenceLength) {
        // CommonMark: only a same-character run at least as long as the opener
        // closes a fence, so a ```` block may quote ``` lines without ending.
        openFenceLength = 0;
      }
      continue;
    }
    if (openFenceLength > 0) continue;

    const heading = /^##[ \t]+(.+?)[ \t]*$/.exec(line);
    if (heading) headings.push(heading[1]);
  }

  return headings;
}

function hasRequiredExampleSections(text: string): boolean {
  let matched = 0;
  for (const heading of topLevelHeadingsOutsideFences(text)) {
    if (heading === REQUIRED_EXAMPLE_SECTIONS_IN_ORDER[matched]) matched++;
    if (matched === REQUIRED_EXAMPLE_SECTIONS_IN_ORDER.length) return true;
  }
  return false;
}

/**
 * Checks the optional `metadata.suggested-model` / `metadata.suggested-effort`
 * hint. Both keys are optional and advisory — no tool reads them — but when
 * present their shape is checked so a typo does not silently ship.
 */
function checkModelHint(rel: string, metadata: Record<string, string>, lineOf: Record<string, number>, errors: Finding[]): void {
  const model = metadata["suggested-model"];
  const effort = metadata["suggested-effort"];

  if (model !== undefined && !SUGGESTED_MODEL_RE.test(model)) {
    errors.push({
      code: "SUGGESTED_MODEL",
      file: rel,
      line: lineOf["metadata.suggested-model"] ?? 1,
      message: `metadata.suggested-model '${model}' must look like provider/model, matching ^[a-z0-9-]+/[a-z0-9.-]+$`,
    });
  }

  if (effort !== undefined) {
    if (model === undefined) {
      errors.push({
        code: "SUGGESTED_MODEL",
        file: rel,
        line: lineOf["metadata.suggested-effort"] ?? 1,
        message: "metadata.suggested-effort is set but metadata.suggested-model is missing",
      });
    }
    if (!(SUGGESTED_EFFORTS as readonly string[]).includes(effort)) {
      errors.push({
        code: "SUGGESTED_MODEL",
        file: rel,
        line: lineOf["metadata.suggested-effort"] ?? 1,
        message: `metadata.suggested-effort '${effort}' must be one of ${SUGGESTED_EFFORTS.join(" | ")}`,
      });
    }
  }
}

const AGENT_MODES = ["primary", "subagent", "all"] as const;

/** True when `token` appears as its own word. `plan-reviewer` does not count as `plan-review`. */
function containsToken(text: string, token: string): boolean {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9-])${escaped}([^A-Za-z0-9-]|$)`).test(text);
}

function frontmatterBody(text: string): string {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trimEnd() !== "---") return text;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trimEnd() === "---") return lines.slice(i + 1).join("\n");
  }
  return text;
}

/** Keep valid bindings even when another line needs fixing. */
function personaSkills(root: string, file: string, skillDirs: Set<string>, errors: Finding[]): Set<string> {
  const text = readTextFile(join(root, file));
  const names = new Set<string>();
  const report = (line: number, message: string) => {
    errors.push({ code: "AGENT_WRAPPERS", file, line, message });
  };
  if (!text) {
    report(1, text === null ? "skill sidecar is missing or unreadable" : "skill sidecar is empty");
    return names;
  }
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  for (const [index, raw] of lines.entries()) {
    const name = raw.replace(/^[ \t]+|[ \t]+$/g, "");
    if (!name) report(index + 1, "blank skill sidecar entry");
    else if (!skillDirs.has(name)) report(index + 1, `skill sidecar names '${name}', which is not a skill directory`);
    else if (names.has(name)) report(index + 1, `duplicate skill sidecar entry '${name}'`);
    else names.add(name);
  }
  return names;
}

/**
 * Persona folders live at agents/<persona>/, not inside a skill. A skill that
 * declares metadata.suggested-model is named by at least one sidecar. A leftover
 * skills/<category>/<skill>/agents/ directory is an error.
 */
function validatePersonas(root: string, skillDirs: Set<string>, modelSkills: { name: string; file: string }[], errors: Finding[]): number {
  for (const rel of listFiles(root)) {
    const parts = rel.split("/");
    if (parts.length === 5 && parts[0] === "skills" && parts[3] === "agents") {
      errors.push({
        code: "AGENT_WRAPPERS",
        file: rel,
        line: 1,
        message: "agent wrappers live in agents/<persona>/ at the repository root, not under the skill directory",
      });
    }
  }

  const agentsRoot = join(root, "agents");
  let personas: string[] = [];
  try {
    personas = readdirSync(agentsRoot);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  personas = personas.filter((name) => statSync(join(agentsRoot, name), { throwIfNoEntry: false })?.isDirectory()).sort();

  const boundSkills = new Set<string>();

  for (const persona of personas) {
    if (!NAME_RE.test(persona) || persona.length > 64) {
      errors.push({
        code: "AGENT_WRAPPERS",
        file: `agents/${persona}`,
        line: 1,
        message: `persona folder '${persona}' must be lowercase words separated by hyphens, 1-64 characters`,
      });
    }

    const names = personaSkills(root, `agents/${persona}/skill`, skillDirs, errors);
    for (const name of names) boundSkills.add(name);
    const hinted = modelSkills.filter((skill) => names.has(skill.name)).map((skill) => skill.name);

    for (const wrapper of AGENT_WRAPPERS) {
      const rel = `agents/${persona}/${wrapper}`;
      const text = readTextFile(join(root, rel));
      if (text === null || text.trim() === "") {
        errors.push({
          code: "AGENT_WRAPPERS",
          file: rel,
          line: 1,
          message: `${wrapper} is missing or blank; a persona ships claude-code.md, opencode.md, and grok-build.md`,
        });
        continue;
      }

      const wrapperFm = parseFrontmatter(text.split(/\r?\n/), {
        permissionList: wrapper === "opencode.md",
      });
      if (wrapperFm.problems.length > 0) {
        for (const problem of wrapperFm.problems) {
          errors.push({
            code: "AGENT_WRAPPERS",
            file: rel,
            line: problem.line,
            message: `${wrapper}: ${problem.message}`,
          });
        }
        continue;
      }

      if (!("description" in wrapperFm.top)) {
        errors.push({
          code: "AGENT_WRAPPERS",
          file: rel,
          line: 1,
          message: `${wrapper} is missing required frontmatter key 'description'`,
        });
      }
      if (hinted.length && !wrapperFm.top.model?.trim()) {
        errors.push({
          code: "AGENT_WRAPPERS",
          file: rel,
          line: 1,
          message: `${wrapper} must set 'model' for skills with metadata.suggested-model: ${hinted.join(", ")}`,
        });
      }
      if (wrapper !== "opencode.md" && wrapperFm.top.name !== persona) {
        errors.push({
          code: "AGENT_WRAPPERS",
          file: rel,
          line: wrapperFm.lineOf.name ?? 1,
          message: `${wrapper} 'name' must equal the persona folder '${persona}', got '${wrapperFm.top.name ?? "(missing)"}'`,
        });
      }
      if (wrapper === "opencode.md") {
        const mode = wrapperFm.top.mode;
        if (!(AGENT_MODES as readonly string[]).includes(mode ?? "")) {
          errors.push({
            code: "AGENT_WRAPPERS",
            file: rel,
            line: wrapperFm.lineOf.mode ?? 1,
            message: `opencode.md 'mode' must be one of ${AGENT_MODES.join(" | ")}`,
          });
        }
        if (wrapperFm.permissions.length === 0) {
          errors.push({
            code: "AGENT_WRAPPERS",
            file: rel,
            line: wrapperFm.lineOf.permissions ?? 1,
            message: "opencode.md must set a permissions list",
          });
        }
      }
      if (wrapper === "claude-code.md" && !wrapperFm.top.tools?.trim()) {
        errors.push({
          code: "AGENT_WRAPPERS",
          file: rel,
          line: 1,
          message: "claude-code.md must set a tools allowlist",
        });
      }
      if (wrapper === "grok-build.md" && wrapperFm.top.readonly !== "true" && wrapperFm.top.readonly !== "false") {
        errors.push({
          code: "AGENT_WRAPPERS",
          file: rel,
          line: wrapperFm.lineOf.readonly ?? 1,
          message: "grok-build.md 'readonly' must be true or false",
        });
      }
      const body = frontmatterBody(text);
      for (const skillName of names) {
        if (containsToken(body, skillName)) continue;
        errors.push({
          code: "AGENT_WRAPPERS",
          file: rel,
          line: 1,
          message: `${wrapper} body must name the skill '${skillName}' as its own word`,
        });
      }
    }
  }

  for (const skill of modelSkills) {
    if (boundSkills.has(skill.name)) continue;
    errors.push({
      code: "AGENT_WRAPPERS",
      file: skill.file,
      line: 1,
      message: `metadata.suggested-model requires at least one agents/<persona>/skill sidecar naming '${skill.name}'`,
    });
  }

  return personas.length;
}

function validateSkill(root: string, rel: string, category: string, dirName: string, errors: Finding[], modelSkills: { name: string; file: string }[]): string | null {
  // examples.md: checked before the SKILL.md body so that a skill whose
  // SKILL.md is unreadable still reports its missing companion file.
  const examplesRel = `skills/${category}/${dirName}/examples.md`;
  const examples = readTextFile(join(root, examplesRel));
  if (examples === null) {
    errors.push({
      code: "MISSING_EXAMPLES",
      file: examplesRel,
      line: 1,
      message: "examples.md is missing, unreadable, or not UTF-8 text",
    });
  } else if (examples.trim() === "") {
    errors.push({
      code: "MISSING_EXAMPLES",
      file: examplesRel,
      line: 1,
      message: "examples.md is blank, so the skill ships no worked examples",
    });
  } else if (!hasRequiredExampleSections(examples)) {
    errors.push({
      code: "MISSING_EXAMPLES",
      file: examplesRel,
      line: 1,
      message: `examples.md does not contain the three required sections (${REQUIRED_EXAMPLE_SECTIONS_IN_ORDER.join(", ")}) in order`,
    });
  }

  const text = readTextFile(join(root, rel));
  if (text === null) {
    errors.push({
      code: "FRONTMATTER",
      file: rel,
      line: 1,
      message: "file is unreadable, empty, or not UTF-8 text",
    });
    return null;
  }

  const lines = text.split(/\r?\n/);
  const fm = parseFrontmatter(lines);
  for (const problem of fm.problems) {
    errors.push({
      code: "FRONTMATTER",
      file: rel,
      line: problem.line,
      message: problem.message,
    });
  }

  // name
  let name: string | null = null;
  if (!("name" in fm.top)) {
    if (fm.problems.length === 0) {
      errors.push({
        code: "FRONTMATTER",
        file: rel,
        line: 1,
        message: "missing required frontmatter key 'name'",
      });
    }
  } else {
    name = fm.top.name;
    const line = fm.lineOf.name ?? 1;
    if (name.length < 1 || name.length > 64) {
      errors.push({
        code: "NAME_MISMATCH",
        file: rel,
        line,
        message: `name must be 1-64 characters, got ${name.length}`,
      });
    } else if (!NAME_RE.test(name)) {
      errors.push({
        code: "NAME_MISMATCH",
        file: rel,
        line,
        message: `name '${name}' must match ^[a-z0-9]+(-[a-z0-9]+)*$`,
      });
    }
    if (name !== dirName) {
      errors.push({
        code: "NAME_MISMATCH",
        file: rel,
        line,
        message: `name '${name}' does not match its directory name '${dirName}'`,
      });
    }
    const lowerName = name.toLowerCase();
    for (const word of RESERVED_NAME_WORDS) {
      if (!lowerName.includes(word)) continue;
      errors.push({
        code: "RESERVED_NAME",
        file: rel,
        line,
        message: `name '${name}' contains the reserved word '${word}'`,
      });
    }
  }

  // description
  if (!("description" in fm.top)) {
    if (fm.problems.length === 0) {
      errors.push({
        code: "FRONTMATTER",
        file: rel,
        line: 1,
        message: "missing required frontmatter key 'description'",
      });
    }
  } else {
    const description = fm.top.description;
    if (description.length < 1 || description.length > 1024) {
      errors.push({
        code: "DESCRIPTION_LENGTH",
        file: rel,
        line: fm.lineOf.description ?? 1,
        message: `description must be 1-1024 characters, got ${description.length}`,
      });
    }
  }

  // license
  if (!("license" in fm.top)) {
    if (fm.problems.length === 0) {
      errors.push({
        code: "FRONTMATTER",
        file: rel,
        line: 1,
        message: `missing required frontmatter key 'license' (expected ${LICENSE_ID})`,
      });
    }
  } else if (fm.top.license !== LICENSE_ID) {
    errors.push({
      code: "FRONTMATTER",
      file: rel,
      line: fm.lineOf.license ?? 1,
      message: `license must be exactly ${LICENSE_ID}, got '${fm.top.license}'`,
    });
  }

  // metadata.version / metadata.category
  if (!("metadata" in fm.nested)) {
    if (fm.problems.length === 0) {
      errors.push({
        code: "FRONTMATTER",
        file: rel,
        line: 1,
        message: "missing required frontmatter mapping 'metadata'",
      });
    }
  } else {
    const metadata = fm.nested.metadata;
    const metadataLine = fm.lineOf.metadata ?? 1;

    if (!("version" in metadata)) {
      errors.push({
        code: "VERSION",
        file: rel,
        line: metadataLine,
        message: "missing required key 'metadata.version'",
      });
    } else if (!SEMVER_RE.test(metadata.version)) {
      errors.push({
        code: "VERSION",
        file: rel,
        line: fm.lineOf["metadata.version"] ?? metadataLine,
        message: `metadata.version '${metadata.version}' is not a valid SemVer string`,
      });
    }

    if (!("category" in metadata)) {
      errors.push({
        code: "CATEGORY",
        file: rel,
        line: metadataLine,
        message: `missing required key 'metadata.category' (expected '${category}')`,
      });
    } else if (metadata.category !== category) {
      errors.push({
        code: "CATEGORY",
        file: rel,
        line: fm.lineOf["metadata.category"] ?? metadataLine,
        message: `metadata.category '${metadata.category}' does not match its category directory '${category}'`,
      });
    }

    checkModelHint(rel, metadata, fm.lineOf, errors);
  }

  // footer: exact full-string match on the last non-empty line
  let lastIndex = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trim() !== "") {
      lastIndex = i;
      break;
    }
  }
  if (lastIndex === -1) {
    errors.push({
      code: "FOOTER",
      file: rel,
      line: 1,
      message: "file has no content, so the attribution footer is missing",
    });
  } else if (lines[lastIndex].trimEnd() !== FOOTER) {
    errors.push({
      code: "FOOTER",
      file: rel,
      line: lastIndex + 1,
      message: `last non-empty line must be exactly the attribution footer, got '${lines[lastIndex].trimEnd()}'`,
    });
  }

  if ("metadata" in fm.nested && "suggested-model" in fm.nested.metadata) {
    modelSkills.push({ name: dirName, file: rel });
  }

  return name;
}

/* ── entry point ───────────────────────────────────────────────────────────── */

export function validate(root: string): Result {
  const errors: Finding[] = [];
  const warnings: Finding[] = [];
  const files = listFiles(root);

  const skillFiles = files.filter((file) => file.startsWith("skills/") && file.endsWith("/SKILL.md"));

  const byName = new Map<string, { file: string; line: number }[]>();
  const skillNames: string[] = [];
  const skillDirs = new Set<string>();
  const modelSkills: { name: string; file: string }[] = [];
  let skillCount = 0;

  for (const rel of skillFiles) {
    const parts = rel.split("/");
    if (parts.length !== 4 || !(CATEGORIES as readonly string[]).includes(parts[1])) {
      errors.push({
        code: "LAYOUT",
        file: rel,
        line: 1,
        message: `SKILL.md must be at skills/<category>/<skill-name>/SKILL.md with category one of ${CATEGORIES.join(" | ")}`,
      });
      continue;
    }

    skillCount++;
    skillDirs.add(parts[2]);
    const before = errors.length;
    const name = validateSkill(root, rel, parts[1], parts[2], errors, modelSkills);
    if (name !== null) {
      skillNames.push(name);
      const nameLine = errors.slice(before).find((e) => e.code === "NAME_MISMATCH")?.line ?? 2;
      const list = byName.get(name) ?? [];
      list.push({ file: rel, line: nameLine });
      byName.set(name, list);
    }
  }

  for (const [name, occurrences] of byName) {
    if (occurrences.length < 2) continue;
    for (const occurrence of occurrences) {
      errors.push({
        code: "DUPLICATE_NAME",
        file: occurrence.file,
        line: occurrence.line,
        message: `skill name '${name}' is declared ${occurrences.length} times: ${occurrences.map((o) => o.file).join(", ")}`,
      });
    }
  }

  const agentCount = validatePersonas(root, skillDirs, modelSkills, errors);
  scanForbiddenContent(root, files, errors, warnings);
  checkBadgeCount(root, skillCount, errors, warnings);
  checkAgentBadgeCount(root, agentCount, errors, warnings);

  const order = (a: Finding, b: Finding): number => a.file.localeCompare(b.file) || a.line - b.line || a.code.localeCompare(b.code);
  errors.sort(order);
  warnings.sort(order);

  return { skillCount, skillNames: skillNames.sort(), agentCount, errors, warnings };
}

function format(prefix: string, finding: Finding): string {
  return `${prefix}[${finding.code}] ${finding.file}:${finding.line} ${finding.message}`;
}

/**
 * The command line: validates `argv[0]` (default: the working directory),
 * prints every warning and error and the summary line, and returns the exit
 * code, 0 without errors and 1 otherwise.
 */
export function main(argv: string[]): number {
  const root = argv[0] ?? process.cwd();
  const result = validate(root);

  for (const warning of result.warnings) console.log(format("WARNING", warning));
  for (const error of result.errors) console.log(format("ERROR", error));

  console.log(`${result.skillCount} skills validated, ${result.errors.length} errors, ${result.agentCount} agent personas`);
  if (result.warnings.length > 0) {
    console.log(`${result.warnings.length} warnings (warnings do not fail the run)`);
  }

  return result.errors.length > 0 ? 1 : 0;
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)));
}
