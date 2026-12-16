/**
 * Tests the cost report against a fixture database that holds only the two
 * session tables: totals and medians, a role whose pin changed between two
 * windows, a rise above 10%, too few sessions, children that overlap in
 * time, the plan counts, a missing database, and that no title, directory,
 * or message text reaches the output.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PRIVATE, standardSessions, writeDatabase } from "./fixture.ts";

const REPORT = join(import.meta.dir, "../../skills/ai-health/ai-audit/scripts/cost-report.ts");
const COMPARE = ["--before", "2026-11-01..2026-11-30", "--after", "2026-12-01..2026-12-31"];

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "cost-report-"));
  dirs.push(dir);
  return dir;
}

function fixtureDb(): string {
  const path = join(tempDir(), "opencode.db");
  writeDatabase(path, standardSessions());
  return path;
}

function run(...args: string[]): { code: number; out: string; err: string } {
  const p = spawnSync(process.execPath, [REPORT, ...args], { encoding: "utf8" });
  return { code: p.status ?? 1, out: p.stdout, err: p.stderr };
}

/** The cells of the table row whose first cell is `label`, in the first table that has one. */
function row(out: string, label: string): string[] {
  const line = out.split("\n").find((l) => l.startsWith(`| ${label} |`));
  if (line === undefined) throw new Error(`no row ${label} in:\n${out}`);
  return line
    .slice(2, -2)
    .split(" | ")
    .map((cell) => cell.trim());
}

const rows = (out: string, label: string): number => out.split("\n").filter((l) => l.startsWith(`| ${label} |`)).length;

describe("one window", () => {
  test("a role row sums its model lines, with medians and totals", () => {
    const { code, out } = run("--db", fixtureDb());
    expect(code).toBe(0);
    const header = row(out, "Role or model line");
    const writer = Object.fromEntries(header.map((name, i) => [name, row(out, "plan-writer")[i]]));
    expect(writer).toEqual({
      "Role or model line": "plan-writer",
      Sessions: "5",
      Share: "-",
      "Median tokens": "3345",
      "Total tokens": "16725",
      Input: "1500",
      Output: "225",
      "Cache read": "15000",
      "Cache write": "0",
      "Median active min": "3.0",
      "Median cost": "$0.30",
      "Total cost": "$1.50",
      Note: "",
    });
    expect(row(out, "↳ anthropic/claude-fable-5-2#high").slice(1, 3)).toEqual(["5", "100%"]);
    expect(row(out, "plan-scout").slice(1, 2)).toEqual(["10"]);
    expect(row(out, "↳ anthropic/claude-sonnet-5-5#xhigh").slice(1, 3)).toEqual(["5", "50%"]);
  });

  test("a role with fewer than five sessions says not measured yet", () => {
    const { out } = run("--db", fixtureDb());
    const reviewer = row(out, "plan-reviewer");
    expect(reviewer[1]).toBe("2");
    expect(reviewer[3]).toBe("-");
    expect(reviewer.at(-1)).toBe("not measured yet");
    expect(row(out, "↳ openai/gpt-6.3-astra#high").at(-1)).toBe("not measured yet");
  });

  test("--role keeps the roles with the prefix, one row each with its session count", () => {
    const { code, out } = run("--db", fixtureDb(), "--role", "plan-");
    expect(code).toBe(0);
    const roles = out
      .split("\n")
      .filter((l) => l.startsWith("| ") && !l.startsWith("| ↳") && !l.startsWith("| ---") && !l.startsWith("| Role"))
      .map((l) => l.slice(2, -2).split(" | ").slice(0, 2));
    expect(roles).toEqual([
      ["plan-builder", "4"],
      ["plan-loop", "10"],
      ["plan-result-reviewer", "10"],
      ["plan-reviewer", "2"],
      ["plan-scout", "10"],
      ["plan-writer", "5"],
    ]);
  });

  test("--since, --until, and --project narrow the sessions", () => {
    const db = fixtureDb();
    expect(row(run("--db", db, "--since", "2026-12-01").out, "plan-scout")[1]).toBe("5");
    expect(row(run("--db", db, "--until", "2026-11-30").out, "plan-scout")[1]).toBe("5");
    const project = run("--db", db, "--project", "prj_other").out;
    expect(row(project, "other-role")[1]).toBe("1");
    expect(rows(project, "plan-writer")).toBe(0);
  });
});

describe("two windows", () => {
  test("a role that ran at xhigh before and high after compares on its one role row", () => {
    const { code, out } = run("--db", fixtureDb(), ...COMPARE);
    expect(code).toBe(0);
    expect(rows(out, "plan-scout")).toBe(1);
    expect(row(out, "plan-scout")).toEqual(["plan-scout", "5 → 5", "1000 → 1000", "+0.0%", "$1.00 → $1.00", "+0.0%", "0.0 → 0.0", "pass"]);
    expect(row(out, "↳ anthropic/claude-sonnet-5-5#xhigh")[1]).toBe("5 → 0");
    expect(row(out, "↳ anthropic/claude-sonnet-5-5#high")[1]).toBe("0 → 5");
  });

  test("a rise above 10% is FAIL, and exactly 10% is not", () => {
    const { out } = run("--db", fixtureDb(), ...COMPARE);
    const loop = row(out, "plan-loop");
    expect(loop[5]).toBe("+20.0%");
    expect(loop.at(-1)).toBe("FAIL");
    expect(row(out, "↳ anthropic/claude-opus-5-5#high").at(-1)).not.toBe("FAIL");
    const result = row(out, "plan-result-reviewer");
    expect(result[5]).toBe("+10.0%");
    expect(result.at(-1)).toBe("pass");
  });

  test("a window with fewer than five sessions is not measured yet", () => {
    const { out } = run("--db", fixtureDb(), ...COMPARE);
    expect(row(out, "plan-writer").at(-1)).toBe("not measured yet");
    expect(row(out, "plan-writer")[3]).toBe("-");
    expect(row(out, "plan-reviewer").at(-1)).toBe("not measured yet");
  });
});

describe("--parents", () => {
  test("two children that overlap in time show as 2 at once", () => {
    const { code, out } = run("--db", fixtureDb(), "--parents");
    expect(code).toBe(0);
    const header = row(out, "Parent role");
    const parent = Object.fromEntries(header.map((name, i) => [name, rowIn(out, "plan-builder", 1)[i]]));
    expect(parent).toEqual({ "Parent role": "plan-builder", "Started (UTC)": "2026-12-12 09:55", Children: "3", "Most at once": "2", "Wall-clock min": "75.0", "Children active min": "45.0" });
  });
});

/** The row with `label` in the table after the first `skip` tables that have one. */
function rowIn(out: string, label: string, skip: number): string[] {
  const lines = out.split("\n").filter((l) => l.startsWith(`| ${label} |`));
  const line = lines[skip];
  if (line === undefined) throw new Error(`no row ${label} number ${skip + 1}`);
  return row(line, label);
}

describe("--plans", () => {
  test("counts rounds, spec bytes, todos, and waves from the headings", () => {
    const plans = tempDir();
    const dir = join(plans, "2026-01-01-sample");
    mkdirSync(dir);
    const spec = ["# Sample", "", "## Execution strategy", "", "- Wave 1: T1", "- Wave 2: T2, T3", "", "## Todos", "", "### T1 — one", "", "### T2 — two", "", "### T3 — three", "", "```markdown", "### T9 — inside a fence", "- Wave 9: T9", "```", ""].join("\n");
    writeFileSync(join(dir, "2026-01-01-sample.md"), spec);
    writeFileSync(join(dir, "2026-01-01-sample.reviews.md"), ["# Reviews", "", "## Review", "", "### Round 2", "", "### Round 1", "", "## Result review", "", "### Result round 1", ""].join("\n"));
    mkdirSync(join(plans, "not-a-plan"));
    const { code, out } = run("--db", fixtureDb(), "--plans", plans);
    expect(code).toBe(0);
    expect(row(out, "2026-01-01-sample")).toEqual(["2026-01-01-sample", "2", "1", String(statSync(join(dir, "2026-01-01-sample.md")).size), "3", "2"]);
    expect(rows(out, "not-a-plan")).toBe(0);
    expect(row(run("--db", fixtureDb(), "--plans", dir).out, "2026-01-01-sample")[4]).toBe("3");
  });
});

describe("safety", () => {
  test("no session title, directory, or message text in any output", () => {
    const db = fixtureDb();
    const plans = tempDir();
    for (const args of [[], ["--parents"], [...COMPARE, "--parents"], ["--role", "plan-", "--parents", "--plans", plans]]) {
      const { code, out, err } = run("--db", db, ...args);
      expect(code).toBe(0);
      for (const text of [PRIVATE.title, PRIVATE.directory, PRIVATE.text, "PRIVATE", "slug-"]) {
        expect(out).not.toContain(text);
        expect(err).not.toContain(text);
      }
    }
  });

  test("the database file is unchanged and nothing is written beside it", () => {
    const db = fixtureDb();
    const hash = (): string => createHash("sha256").update(readFileSync(db)).digest("hex");
    const before = hash();
    const files = readdirSync(join(db, ".."));
    expect(run("--db", db, ...COMPARE, "--parents").code).toBe(0);
    expect(hash()).toBe(before);
    expect(readdirSync(join(db, ".."))).toEqual(files);
  });

  test("the SQL names session_v2 and session_message and no other table, and never writes", () => {
    const source = readFileSync(REPORT, "utf8");
    const tables = new Set([...source.matchAll(/\b(?:FROM|JOIN)\s+([A-Za-z_][\w.]*)/g)].map((m) => m[1]));
    expect([...tables].sort()).toEqual(["session_message", "session_v2"]);
    expect(source).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|ATTACH|REPLACE|VACUUM)\b/);
    expect(source).toContain("{ readonly: true }");
  });

  test("a missing database exits 2 with one line and creates nothing", () => {
    const dir = tempDir();
    const missing = join(dir, "missing.db");
    const { code, out, err } = run("--db", missing);
    expect(code).toBe(2);
    expect(out).toBe("");
    expect(err.trimEnd().split("\n")).toHaveLength(1);
    expect(readdirSync(dir)).toEqual([]);
  });

  test("a file that is not a database exits 2 with one line", () => {
    const path = join(tempDir(), "not.db");
    writeFileSync(path, "plain text, not SQLite\n".repeat(200));
    const { code, err } = run("--db", path);
    expect(code).toBe(2);
    expect(err.trimEnd().split("\n")).toHaveLength(1);
  });

  test("a bad argument exits 2 with one line", () => {
    for (const args of [["--before", "2026-11-01..2026-11-30"], ["--since", "yesterday"], ["--before", "2026-11-01", "--after", "2026-12-01..2026-12-31"], ["--wat"]]) {
      const { code, err } = run("--db", fixtureDb(), ...args);
      expect(code).toBe(2);
      expect(err.trimEnd().split("\n")).toHaveLength(1);
    }
  });
});
