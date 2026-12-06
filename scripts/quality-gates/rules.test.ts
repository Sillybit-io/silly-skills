/**
 * The ast-grep rule pack of the quality-gates skill.
 *
 * Every case runs the pinned binary through astGrepBin(), never `sg`. The
 * first part runs `ast-grep test` on the pack's own rule tests. The second
 * part scans fixtures in disposable directories: one breaks every rule, one
 * holds only comments that state a reason, and one hides a directory with a
 * `.ignore` file, which a directory scan honours and a scan by path does not.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { astGrepBin, REPO_ROOT } from "./tool-binaries";

const RULES = join(REPO_ROOT, "skills", "engineering", "quality-gates", "rules");
const SGCONFIG = join(RULES, "sgconfig.yml");
const TESTS = join(RULES, "rule-tests");

const LANGUAGES = ["typescript", "tsx", "javascript", "python", "swift", "go", "rust", "markdown"] as const;
const CODE_RULES = ["narrating-comment", "emoji-in-comment", "debug-leftover", "new-suppression"];

type Rule = { id: string; language: string; severity: string; message: string };
type TestCase = { id: string; valid?: string[]; invalid?: string[] };

function documents<T>(path: string): T[] {
  const parsed = Bun.YAML.parse(readFileSync(path, "utf8")) as T | T[];
  return Array.isArray(parsed) ? parsed : [parsed];
}

function rulesOf(language: string): Rule[] {
  return documents<Rule>(join(RULES, `${language}.yml`));
}

const ALL_RULES: Rule[] = LANGUAGES.flatMap(rulesOf);
const ALL_IDS = ALL_RULES.map((rule) => rule.id).sort();

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "quality-gates-rules-"));
  dirs.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

type Run = { exit: number; stdout: string; stderr: string };

function astGrep(args: string[], cwd: string): Run {
  const run = Bun.spawnSync([astGrepBin(), ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { exit: run.exitCode ?? -1, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

function scan(cwd: string, paths: string[]): Run {
  return astGrep(["scan", "-c", SGCONFIG, "--report-style", "short", ...paths], cwd);
}

function lines(text: string): string[] {
  return text.split("\n").filter((line) => line.trim() !== "");
}

/** `<path>:<line>:<column>: error[<id>]: <message>`, the short report's finding line. */
const FINDING = /^(?<path>[^:]+):\d+:\d+: error\[(?<id>[a-z-]+)\]: (?<message>.+)$/;

describe("rule files", () => {
  test("each language has its rules, as errors with a one-line message that ends in a fix", () => {
    for (const language of LANGUAGES) {
      const expected = (language === "markdown" ? ["emoji-in-heading"] : CODE_RULES).map((name) => `${name}-${language}`);
      expect(rulesOf(language).map((rule) => rule.id)).toEqual(expected);
    }
    for (const rule of ALL_RULES) {
      expect(rule.severity).toBe("error");
      expect(rule.message).not.toContain("\n");
      expect(rule.message).toMatch(/^\S.*\. Fix: \S.*\.$/);
    }
  });

  test("sgconfig lists every rule file, and every rule has a test case with both kinds of snippet", () => {
    const config = Bun.YAML.parse(readFileSync(SGCONFIG, "utf8")) as { ruleDirs: string[]; testConfigs: { testDir: string }[] };
    expect(config.ruleDirs).toEqual(LANGUAGES.map((language) => `${language}.yml`));
    expect(config.testConfigs).toEqual([{ testDir: "rule-tests" }]);

    const cases = LANGUAGES.flatMap((language) => documents<TestCase>(join(TESTS, `${language}-test.yml`)));
    expect(cases.map((testCase) => testCase.id).sort()).toEqual(ALL_IDS);
    for (const testCase of cases) {
      expect(testCase.valid?.length ?? 0).toBeGreaterThan(0);
      expect(testCase.invalid?.length ?? 0).toBeGreaterThan(0);
    }
  });

  test("no snapshot file sits beside the rule tests", () => {
    const entries = readdirSync(RULES, { recursive: true }).map(String);
    expect(entries.filter((entry) => /snapshot/i.test(entry))).toEqual([]);
    expect(existsSync(join(TESTS, "__snapshots__"))).toBe(false);
  });
});

describe("ast-grep test", () => {
  test("every rule's test case passes on the pinned binary", () => {
    const run = astGrep(["test", "-c", SGCONFIG, "--skip-snapshot-tests"], tmpdir());
    expect(run.exit).toBe(0);
    const passed = lines(run.stdout)
      .map((line) => /^PASS (\S+)/.exec(line)?.[1])
      .filter((id): id is string => id !== undefined)
      .sort();
    expect(passed).toEqual(ALL_IDS);
    expect(run.stdout).toContain(`test result: ok. ${ALL_IDS.length} passed; 0 failed;`);
  });
});

/** One file per language; each line breaks exactly one rule. */
const BREAKING: Record<string, string> = {
  "break.ts": "// Now we loop over the users\n// Done ✅\n// @ts-ignore\nfunction f() { debugger; }\n",
  "break.tsx": "// Now we render the list\n// Looks great 🎉\n// eslint-disable-next-line\nit.only(\"renders\", () => render(<List />));\n",
  "break.js": "// Here we read the file\n// Fast path 🚀\n/* eslint-disable */\ntest.only(\"reads\", () => {});\n",
  "break.py": "# Now we sort the rows\n# Sorted ✅\nimport os  # noqa: F401\nbreakpoint()\n",
  "break.swift": "// Now we load the items\n// Loaded 🚀\n// swiftlint:disable:next force_cast\ndump(items)\n",
  "break.go": "package main\n\n// Now we close the body\n// Closed ✅\nfunc main() {\n\tprintln(\"done\") //nolint:all\n}\n",
  "break.rs": "// Now we clone the name\n// Cloned ✅\n#[allow(dead_code)]\nfn main() { dbg!(1); }\n",
  "break.md": "# Setup 🚀\n\nRun the check first.\n",
};

/** One file per language, whose only comment states a reason. */
const CLEAN: Record<string, string> = {
  "clean.ts": "// Retry once: the API drops the first request after a cold start.\nexport const retries = 1;\n",
  "clean.tsx": "// Keep the list short: the panel has room for five rows.\nexport const view = <List rows={5} />;\n",
  "clean.js": "// Read the file once: the watcher fires twice on save.\nexport const text = read(path);\n",
  "clean.py": "# Sort first: the report groups rows by date.\nrows.sort()\n",
  "clean.swift": "// Load on the main actor: the view reads the list right away.\nlet items = load()\n",
  "clean.go": "package main\n\n// Close late: the caller still reads the body.\nfunc main() {\n\tdefer body.Close()\n}\n",
  "clean.rs": "// Clone here: the worker outlives this borrow.\nfn main() { let name = user.name.clone(); }\n",
  "clean.md": "# Setup\n\nRun the check first: the hook reads its output.\n",
};

describe("ast-grep scan", () => {
  test("a fixture that breaks every rule fails, with one short line per finding, each with a fix", () => {
    const dir = fixture(BREAKING);
    const run = scan(dir, Object.keys(BREAKING));
    expect(run.exit).not.toBe(0);
    const findings = lines(run.stdout);
    expect(findings).toHaveLength(ALL_IDS.length);
    const ids: string[] = [];
    for (const line of findings) {
      const match = FINDING.exec(line);
      expect(match).not.toBeNull();
      expect(match?.groups?.message).toContain("Fix: ");
      ids.push(match?.groups?.id ?? "");
    }
    expect(ids.sort()).toEqual(ALL_IDS);
  });

  test("comments that state a reason pass every rule", () => {
    const dir = fixture(CLEAN);
    const run = scan(dir, Object.keys(CLEAN));
    expect(run.stdout).toBe("");
    expect(run.exit).toBe(0);
  });

  test("a directory that .ignore lists is skipped by a directory scan and scanned when named by path", () => {
    const leftover = "export function f() { debugger; }\n";
    const dir = fixture({ ".ignore": "hidden/\n", "hidden/leftover.ts": leftover, "shown/leftover.ts": leftover });

    const whole = scan(dir, ["."]);
    expect(whole.exit).not.toBe(0);
    const wholeFindings = lines(whole.stdout);
    expect(wholeFindings).toHaveLength(1);
    expect(wholeFindings[0]).toStartWith("shown/leftover.ts:");
    expect(whole.stdout).not.toContain("hidden/");

    const named = scan(dir, ["hidden/leftover.ts"]);
    expect(named.exit).not.toBe(0);
    const namedFindings = lines(named.stdout);
    expect(namedFindings).toHaveLength(1);
    expect(namedFindings[0]).toMatch(/^hidden\/leftover\.ts:\d+:\d+: error\[debug-leftover-typescript\]: .*Fix: /);
  });
});
