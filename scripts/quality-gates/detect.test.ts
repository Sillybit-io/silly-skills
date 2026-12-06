/**
 * Tests the quality-gates detect script by running it as the skill does, on
 * fixture projects in temporary directories, with a tokei 15.0.0 report
 * passed through --tokei-json.
 *
 * Every run gets an environment without GIT_* variables, so a hook that runs
 * these tests never points git at the outer repository's index, and
 * GIT_CEILING_DIRECTORIES stops git at the temporary directory.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const repo = join(import.meta.dir, "../..");
const DETECT = join(repo, "skills/engineering/quality-gates/scripts/detect.ts");
const TOKEI_FIXTURE = join(import.meta.dir, "fixtures/tokei-15.json");

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "qg-detect-"));
  dirs.push(dir);
  return dir;
}

function cleanEnv(ceiling: string, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith("GIT_")) env[key] = value;
  }
  return {
    ...env,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CEILING_DIRECTORIES: ceiling,
    ...extra,
  };
}

type Run = { exit: number; stdout: string; stderr: string };

function detect(args: string[], ceiling: string, extraEnv: Record<string, string> = {}): Run {
  const result = Bun.spawnSync([process.execPath, DETECT, ...args], {
    env: cleanEnv(ceiling, extraEnv),
    stdout: "pipe",
    stderr: "pipe",
  });
  return { exit: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

function git(root: string, ...args: string[]): void {
  const result = Bun.spawnSync(["git", ...args], { cwd: root, env: cleanEnv(dirname(root)), stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
}

function tokeiLanguage(code: number, files: string[]): Record<string, unknown> {
  return {
    blanks: 0,
    code,
    comments: 0,
    reports: files.map((name) => ({ stats: { blanks: 0, code, comments: 0, blobs: {} }, name })),
    children: {},
    inaccurate: false,
  };
}

function tokeiFile(dir: string, languages: Record<string, Record<string, unknown>>): string {
  const path = join(dir, "tokei.json");
  writeFileSync(path, JSON.stringify({ ...languages, Total: tokeiLanguage(0, []) }));
  return path;
}

function report(run: Run): Record<string, unknown> {
  expect(run.stderr).toBe("");
  expect(run.exit).toBe(0);
  return JSON.parse(run.stdout) as Record<string, unknown>;
}

describe("detect report", () => {
  test("happy: a manifest, bun.lock, and a Biome config", () => {
    const outer = tempDir();
    const project = join(outer, "project");
    writeFiles(project, {
      "package.json": JSON.stringify({ name: "fixture", scripts: { test: "bun test", lint: "biome check" } }),
      "bun.lock": "{}\n",
      "biome.json": "{}\n",
      "tsconfig.json": "{}\n",
      "AGENTS.md": "# Rules\n",
      ".github/workflows/ci.yml": "on: push\n",
      ".claude/settings.json": "{}\n",
    });
    const result = report(detect([project, "--tokei-json", TOKEI_FIXTURE], outer));

    expect(result.ecosystems).toEqual(["typescript-javascript"]);
    expect(result.packageManager).toBe("bun");
    expect(result.manifests).toEqual(["package.json"]);
    expect(result.lockfiles).toEqual(["bun.lock"]);
    expect(result.checkConfigs).toEqual([
      { tool: "biome", path: "biome.json" },
      { tool: "typescript", path: "tsconfig.json" },
    ]);
    expect(result.scripts).toEqual(["test", "lint"]);
    expect(result.hooks).toEqual({ manager: "none", paths: [] });
    expect(result.ci).toEqual([{ provider: "github", paths: [".github/workflows/ci.yml"] }]);
    expect(result.crossCutting).toEqual(["markdown", "ci-files"]);
    expect(result.rulesFiles).toEqual(["AGENTS.md"]);
    expect(result.agentTools).toEqual(["claude-code"]);
    expect(result.ignoreHidden).toEqual([]);
    expect(result.languages).toEqual([
      { name: "TypeScript", code: 120, files: 2 },
      { name: "JSON", code: 15, files: 1 },
      { name: "Markdown", code: 0, files: 1 },
    ]);
    expect(Object.keys(result)).toEqual([
      "languages",
      "ecosystems",
      "crossCutting",
      "manifests",
      "lockfiles",
      "packageManager",
      "checkConfigs",
      "scripts",
      "hooks",
      "ci",
      "rulesFiles",
      "agentTools",
      "ignoreHidden",
    ]);
  });

  test("happy: a tracked TypeScript file that .ignore lists is under ignoreHidden", () => {
    const outer = tempDir();
    const project = join(outer, "project");
    writeFiles(project, {
      ".ignore": "src/hidden.ts\nnotes.txt\n",
      "src/hidden.ts": "export const hidden = 1;\n",
      "src/seen.ts": "export const seen = 1;\n",
      "notes.txt": "not a rule pack language\n",
      "lefthook.yml": "pre-commit:\n  jobs: []\n",
    });
    git(project, "init", "-q");
    git(project, "add", "-A");
    const result = report(detect([project, "--tokei-json", TOKEI_FIXTURE], outer));

    expect(result.ignoreHidden).toEqual(["src/hidden.ts"]);
    expect(result.hooks).toEqual({ manager: "lefthook", paths: ["lefthook.yml"] });
  });

  test("an ecosystem comes from tokei's code count alone, without a manifest", () => {
    const outer = tempDir();
    const project = join(outer, "project");
    mkdirSync(project);
    const tokei = tokeiFile(outer, { Rust: tokeiLanguage(40, ["./main.rs"]), Shell: tokeiLanguage(3, ["./run.sh"]) });
    const result = report(detect([project, "--tokei-json", tokei], outer));

    expect(result.ecosystems).toEqual(["rust"]);
    expect(result.manifests).toEqual([]);
    expect(result.packageManager).toBeNull();
    expect(result.crossCutting).toEqual(["shell"]);
  });

  test("Python manifests, uv.lock, and pyproject tool tables", () => {
    const outer = tempDir();
    const project = join(outer, "project");
    writeFiles(project, {
      "pyproject.toml": '[project]\nname = "fixture"\n[project.scripts]\nserve = "fixture:main"\n[tool.ruff]\nline-length = 100\n',
      "uv.lock": "version = 1\n",
    });
    const result = report(detect([project, "--tokei-json", TOKEI_FIXTURE], outer));

    expect(result.ecosystems).toEqual(["typescript-javascript", "python"]);
    expect(result.packageManager).toBe("uv");
    expect(result.checkConfigs).toEqual([{ tool: "ruff", path: "pyproject.toml" }]);
    expect(result.scripts).toEqual(["serve"]);
  });

  test("this repository reports bun as its package manager", () => {
    const result = report(detect([repo, "--tokei-json", TOKEI_FIXTURE], dirname(repo)));
    expect(result.packageManager).toBe("bun");
  });
});

describe("tokei probe", () => {
  const expectTokeiMessage = (run: Run) => {
    expect(run.exit).toBe(3);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("crates.io");
    expect(run.stderr).toContain("`tokei` 15.0.0");
    expect(run.stderr).toContain("MIT OR Apache-2.0");
    expect(run.stderr).toContain("cargo install tokei");
    expect(run.stderr.trim().split("\n")).toHaveLength(1);
  };

  test("failure: a report that holds {} exits 3 and names the source and licence", () => {
    const outer = tempDir();
    const empty = join(outer, "empty.json");
    writeFileSync(empty, "{}\n");
    expectTokeiMessage(detect([outer, "--tokei-json", empty], outer));
  });

  test("an empty file exits 3", () => {
    const outer = tempDir();
    expectTokeiMessage(detect([outer, "--tokei-json", "/dev/null"], outer));
  });

  test("text that is not JSON exits 3", () => {
    const outer = tempDir();
    const text = join(outer, "text.txt");
    writeFileSync(text, "Language  Files  Lines\n");
    expectTokeiMessage(detect([outer, "--tokei-json", text], outer));
  });

  test("a language entry outside the 15.0.0 shape exits 3", () => {
    const outer = tempDir();
    const path = join(outer, "old.json");
    writeFileSync(path, JSON.stringify({ Rust: { code: 4 }, Total: tokeiLanguage(4, []) }));
    expectTokeiMessage(detect([outer, "--tokei-json", path], outer));
  });

  test("tokei missing from PATH exits 3", () => {
    const outer = tempDir();
    const emptyBin = join(outer, "bin");
    mkdirSync(emptyBin);
    expectTokeiMessage(detect([outer], outer, { PATH: emptyBin }));
  });
});

describe("bad arguments", () => {
  test.each([
    ["no root", []],
    ["a root that does not exist", ["/nonexistent/qg-detect-root"]],
    ["an unknown option", [".", "--json"]],
    ["--tokei-json without a file", [".", "--tokei-json"]],
    ["two roots", [".", "."]],
    ["a tokei file that does not exist", [".", "--tokei-json", "/nonexistent/tokei.json"]],
  ])("%s exits 2", (_name, args) => {
    const outer = tempDir();
    const run = detect(args as string[], outer);
    expect(run.exit).toBe(2);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("usage: bun detect.ts <root> [--tokei-json <file>]");
  });
});
