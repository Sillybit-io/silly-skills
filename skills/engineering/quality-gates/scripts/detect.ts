/**
 * Detect what a project has, as one JSON report: languages from tokei, then
 * manifests, lockfiles, check configs, scripts, hooks, CI files, rules files,
 * the agent tools in use, and the tracked rule pack files a `.ignore` file
 * hides from a directory scan.
 *
 * Usage: bun detect.ts <root> [--tokei-json <file>]
 *
 * Without `--tokei-json` it runs `tokei --output json <root>`. Exits 0 with the
 * report on standard output, 2 on a bad argument, and 3 when tokei is missing
 * or does not print its JSON report. Bun built-ins only.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export const EXIT_BAD_ARGUMENT = 2;
export const EXIT_NO_TOKEI = 3;

export const TOKEI_MESSAGE =
  "detect: tokei did not print its JSON report, and detection needs it. " +
  "Source: crates.io `tokei` 15.0.0 (https://crates.io/crates/tokei), licence MIT OR Apache-2.0. " +
  "Install it with `cargo install tokei` after the owner's yes, then run detect again.";

const USAGE = "usage: bun detect.ts <root> [--tokei-json <file>]";

type Language = { name: string; code: number; files: number };
type CheckConfig = { tool: string; path: string };
type CiEntry = { provider: string; paths: string[] };

export type DetectReport = {
  languages: Language[];
  ecosystems: string[];
  crossCutting: string[];
  manifests: string[];
  lockfiles: string[];
  packageManager: string | null;
  checkConfigs: CheckConfig[];
  scripts: string[];
  hooks: { manager: string; paths: string[] };
  ci: CiEntry[];
  rulesFiles: string[];
  agentTools: string[];
  ignoreHidden: string[];
};

/** Ecosystems, with the tokei 15.0.0 language names and the manifests that detect each. */
const ECOSYSTEMS: { id: string; languages: string[]; manifests: string[] }[] = [
  { id: "typescript-javascript", languages: ["TypeScript", "TSX", "JavaScript", "JSX"], manifests: ["package.json"] },
  {
    id: "python",
    languages: ["Python"],
    manifests: ["pyproject.toml", "setup.py", "setup.cfg", "requirements.txt", "Pipfile"],
  },
  { id: "swift", languages: ["Swift"], manifests: ["Package.swift"] },
  { id: "go", languages: ["Go"], manifests: ["go.mod"] },
  { id: "rust", languages: ["Rust"], manifests: ["Cargo.toml"] },
];

const CROSS_CUTTING_LANGUAGES: { id: string; languages: string[] }[] = [
  { id: "markdown", languages: ["Markdown"] },
  { id: "shell", languages: ["Shell", "BASH"] },
  { id: "dockerfile", languages: ["Dockerfile"] },
];

/** Lockfiles in order of precedence, with the package manager each names. */
const LOCKFILES: { path: string; manager: string }[] = [
  { path: "bun.lock", manager: "bun" },
  { path: "bun.lockb", manager: "bun" },
  { path: "pnpm-lock.yaml", manager: "pnpm" },
  { path: "yarn.lock", manager: "yarn" },
  { path: "package-lock.json", manager: "npm" },
  { path: "uv.lock", manager: "uv" },
  { path: "poetry.lock", manager: "poetry" },
  { path: "Pipfile.lock", manager: "pipenv" },
  { path: "Package.resolved", manager: "swiftpm" },
  { path: "go.sum", manager: "go" },
  { path: "Cargo.lock", manager: "cargo" },
];

const CHECK_CONFIG_FILES: { tool: string; paths: string[] }[] = [
  { tool: "biome", paths: ["biome.json", "biome.jsonc"] },
  {
    tool: "eslint",
    paths: [
      "eslint.config.js",
      "eslint.config.mjs",
      "eslint.config.cjs",
      "eslint.config.ts",
      "eslint.config.mts",
      "eslint.config.cts",
    ],
  },
  {
    tool: "prettier",
    paths: [
      ".prettierrc",
      ".prettierrc.json",
      ".prettierrc.json5",
      ".prettierrc.yaml",
      ".prettierrc.yml",
      ".prettierrc.toml",
      ".prettierrc.js",
      ".prettierrc.mjs",
      ".prettierrc.cjs",
      "prettier.config.js",
      "prettier.config.mjs",
      "prettier.config.cjs",
      "prettier.config.ts",
    ],
  },
  { tool: "typescript", paths: ["tsconfig.json"] },
  {
    tool: "knip",
    paths: ["knip.json", "knip.jsonc", ".knip.json", ".knip.jsonc", "knip.ts", "knip.config.ts", "knip.js", "knip.config.js"],
  },
  { tool: "jscpd", paths: [".jscpd.json"] },
  { tool: "ruff", paths: ["ruff.toml", ".ruff.toml"] },
  { tool: "mypy", paths: ["mypy.ini", ".mypy.ini"] },
  { tool: "pyright", paths: ["pyrightconfig.json"] },
  { tool: "swiftlint", paths: [".swiftlint.yml"] },
  { tool: "swift-format", paths: [".swift-format"] },
  { tool: "golangci-lint", paths: [".golangci.yml", ".golangci.yaml", ".golangci.toml", ".golangci.json"] },
  { tool: "rustfmt", paths: ["rustfmt.toml", ".rustfmt.toml"] },
  { tool: "clippy", paths: ["clippy.toml", ".clippy.toml"] },
  {
    tool: "markdownlint",
    paths: [
      ".markdownlint.json",
      ".markdownlint.jsonc",
      ".markdownlint.yaml",
      ".markdownlint.yml",
      ".markdownlint-cli2.jsonc",
      ".markdownlint-cli2.yaml",
      ".markdownlint-cli2.cjs",
      ".markdownlint-cli2.mjs",
    ],
  },
  { tool: "gitleaks", paths: [".gitleaks.toml", ".gitleaksignore"] },
  { tool: "shellcheck", paths: [".shellcheckrc"] },
  { tool: "hadolint", paths: [".hadolint.yaml", ".hadolint.yml"] },
  { tool: "actionlint", paths: [".github/actionlint.yaml", ".github/actionlint.yml"] },
  { tool: "zizmor", paths: ["zizmor.yml", ".github/zizmor.yml"] },
  { tool: "ast-grep", paths: ["sgconfig.yml"] },
  {
    tool: "commitlint",
    paths: [
      "commitlint.config.js",
      "commitlint.config.cjs",
      "commitlint.config.mjs",
      "commitlint.config.ts",
      ".commitlintrc",
      ".commitlintrc.json",
      ".commitlintrc.yaml",
      ".commitlintrc.yml",
    ],
  },
];

/** pyproject.toml `[tool.<name>]` tables that hold a check config. */
const PYPROJECT_TOOLS = ["ruff", "mypy", "pyright"];

const LEFTHOOK_NAMES = ["lefthook", ".lefthook", ".config/lefthook", "lefthook-local", ".lefthook-local", ".config/lefthook-local"];
const LEFTHOOK_EXTENSIONS = ["yml", "yaml", "json", "jsonc", "toml"];

const HOOK_MANAGERS: { manager: string; paths: string[] }[] = [
  { manager: "lefthook", paths: LEFTHOOK_NAMES.flatMap((name) => LEFTHOOK_EXTENSIONS.map((ext) => `${name}.${ext}`)) },
  { manager: "husky", paths: [".husky"] },
  { manager: "pre-commit", paths: [".pre-commit-config.yaml", ".pre-commit-config.yml"] },
  { manager: "simple-git-hooks", paths: [".simple-git-hooks.json", ".simple-git-hooks.js", "simple-git-hooks.json"] },
];

const CI_FILES: { provider: string; paths: string[] }[] = [
  { provider: "gitlab", paths: [".gitlab-ci.yml"] },
  { provider: "circleci", paths: [".circleci/config.yml"] },
  { provider: "azure-pipelines", paths: ["azure-pipelines.yml"] },
  { provider: "bitbucket", paths: ["bitbucket-pipelines.yml"] },
  { provider: "woodpecker", paths: [".woodpecker.yml"] },
];

const CI_WORKFLOW_DIRS: { provider: string; dir: string }[] = [
  { provider: "github", dir: ".github/workflows" },
  { provider: "forgejo", dir: ".forgejo/workflows" },
  { provider: "gitea", dir: ".gitea/workflows" },
  { provider: "woodpecker", dir: ".woodpecker" },
];

const RULES_FILES = ["AGENTS.md", "CLAUDE.md", "GEMINI.md", ".cursorrules", ".github/copilot-instructions.md"];

const AGENT_TOOLS: { id: string; dir: string }[] = [
  { id: "claude-code", dir: ".claude" },
  { id: "cursor", dir: ".cursor" },
  { id: "opencode", dir: ".opencode" },
];

/** File extensions of the rule pack languages, as ast-grep maps them. */
const RULE_PACK_EXTENSIONS = new Set([
  "ts",
  "cts",
  "mts",
  "tsx",
  "js",
  "cjs",
  "mjs",
  "jsx",
  "py",
  "py3",
  "pyi",
  "bzl",
  "swift",
  "go",
  "rs",
  "md",
  "markdown",
]);

export class DetectError extends Error {
  constructor(
    readonly exitCode: number,
    message: string,
  ) {
    super(message);
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFile(path: string): boolean {
  return existsSync(path) && statSync(path).isFile();
}

function isDirectory(path: string): boolean {
  return existsSync(path) && statSync(path).isDirectory();
}

function parseArgs(argv: string[]): { root: string; tokeiJson: string | null } {
  let root: string | null = null;
  let tokeiJson: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === "--tokei-json") {
      const value = argv[i + 1];
      if (value === undefined || tokeiJson !== null) {
        throw new DetectError(EXIT_BAD_ARGUMENT, `detect: --tokei-json takes one file. ${USAGE}`);
      }
      tokeiJson = value;
      i++;
    } else if (arg.startsWith("-")) {
      throw new DetectError(EXIT_BAD_ARGUMENT, `detect: unknown option ${arg}. ${USAGE}`);
    } else if (root === null) {
      root = arg;
    } else {
      throw new DetectError(EXIT_BAD_ARGUMENT, `detect: more than one root. ${USAGE}`);
    }
  }
  if (root === null) {
    throw new DetectError(EXIT_BAD_ARGUMENT, `detect: no root given. ${USAGE}`);
  }
  if (!isDirectory(root)) {
    throw new DetectError(EXIT_BAD_ARGUMENT, `detect: ${root} is not a directory. ${USAGE}`);
  }
  if (tokeiJson !== null && !existsSync(tokeiJson)) {
    throw new DetectError(EXIT_BAD_ARGUMENT, `detect: ${tokeiJson} does not exist. ${USAGE}`);
  }
  return { root, tokeiJson };
}

function readTokeiOutput(root: string, tokeiJson: string | null): string {
  if (tokeiJson !== null) {
    try {
      return readFileSync(tokeiJson, "utf8");
    } catch (error) {
      throw new DetectError(EXIT_BAD_ARGUMENT, `detect: cannot read ${tokeiJson}: ${(error as Error).message}`);
    }
  }
  let result: ReturnType<typeof Bun.spawnSync>;
  try {
    result = Bun.spawnSync(["tokei", "--output", "json", root], { stdout: "pipe", stderr: "pipe" });
  } catch {
    throw new DetectError(EXIT_NO_TOKEI, TOKEI_MESSAGE);
  }
  if (result.exitCode !== 0) {
    throw new DetectError(EXIT_NO_TOKEI, TOKEI_MESSAGE);
  }
  return result.stdout.toString();
}

/** Parse tokei 15.0.0 JSON: a map of language name to stats, plus `Total`. */
export function parseTokei(text: string): Language[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new DetectError(EXIT_NO_TOKEI, TOKEI_MESSAGE);
  }
  if (!isPlainObject(parsed) || !isPlainObject(parsed.Total)) {
    throw new DetectError(EXIT_NO_TOKEI, TOKEI_MESSAGE);
  }
  const languages: Language[] = [];
  for (const [name, stats] of Object.entries(parsed)) {
    if (name === "Total") continue;
    if (!isPlainObject(stats) || typeof stats.code !== "number" || !Array.isArray(stats.reports)) {
      throw new DetectError(EXIT_NO_TOKEI, TOKEI_MESSAGE);
    }
    languages.push({ name, code: stats.code, files: stats.reports.length });
  }
  return languages.sort((a, b) => b.code - a.code || a.name.localeCompare(b.name));
}

/** A manifest that is missing or does not parse adds no scripts and no settings. */
function readJson(path: string): Record<string, unknown> | null {
  if (!isFile(path)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function readToml(path: string): Record<string, unknown> | null {
  if (!isFile(path)) return null;
  try {
    const parsed: unknown = Bun.TOML.parse(readFileSync(path, "utf8"));
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function packageManagerField(packageJson: Record<string, unknown> | null): string | null {
  const field = packageJson?.packageManager;
  if (typeof field !== "string") return null;
  const name = field.split("@")[0];
  return name ? name : null;
}

/**
 * The lockfile decides, in the order of LOCKFILES. With no lockfile, the
 * `packageManager` field of package.json, then the manifest's own tool.
 */
function choosePackageManager(
  lockfiles: string[],
  manifests: string[],
  packageJson: Record<string, unknown> | null,
): string | null {
  const byLockfile = LOCKFILES.find((entry) => lockfiles.includes(entry.path));
  if (byLockfile) return byLockfile.manager;
  const fromField = packageManagerField(packageJson);
  if (fromField) return fromField;
  if (manifests.includes("Cargo.toml")) return "cargo";
  if (manifests.includes("go.mod")) return "go";
  if (manifests.includes("Package.swift")) return "swiftpm";
  return null;
}

function rulePackFile(path: string): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 && RULE_PACK_EXTENSIONS.has(name.slice(dot + 1));
}

/** Tracked rule pack files that a `.ignore` file hides; empty outside a git repository. */
function ignoreHidden(root: string): string[] {
  let result: ReturnType<typeof Bun.spawnSync>;
  try {
    result = Bun.spawnSync(["git", "ls-files", "-z", "-c", "-i", "--exclude-per-directory=.ignore"], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
    });
  } catch {
    return [];
  }
  if (result.exitCode !== 0) return [];
  return result.stdout
    .toString()
    .split("\0")
    .filter((path) => path.length > 0 && rulePackFile(path))
    .sort();
}

function workflowFiles(root: string, dir: string): string[] {
  const full = join(root, dir);
  if (!isDirectory(full)) return [];
  return readdirSync(full)
    .filter((name) => /\.ya?ml$/.test(name) && isFile(join(full, name)))
    .sort()
    .map((name) => `${dir}/${name}`);
}

export function detect(root: string, tokeiText: string): DetectReport {
  const languages = parseTokei(tokeiText);
  const has = (path: string) => existsSync(join(root, path));
  const codeIn = (names: string[]) => languages.some((language) => names.includes(language.name) && language.code > 0);
  const filesIn = (names: string[]) => languages.some((language) => names.includes(language.name) && language.files > 0);

  const manifests = ECOSYSTEMS.flatMap((ecosystem) => ecosystem.manifests).filter((path) => isFile(join(root, path)));
  const lockfiles = LOCKFILES.map((entry) => entry.path).filter((path) => isFile(join(root, path)));
  const packageJson = readJson(join(root, "package.json"));
  const pyproject = readToml(join(root, "pyproject.toml"));

  const ecosystems = ECOSYSTEMS.filter(
    (ecosystem) => ecosystem.manifests.some((path) => manifests.includes(path)) || codeIn(ecosystem.languages),
  ).map((ecosystem) => ecosystem.id);

  const checkConfigs: CheckConfig[] = CHECK_CONFIG_FILES.flatMap((entry) =>
    entry.paths.filter((path) => isFile(join(root, path))).map((path) => ({ tool: entry.tool, path })),
  );
  const pyTools = isPlainObject(pyproject?.tool) ? (pyproject.tool as Record<string, unknown>) : {};
  for (const tool of PYPROJECT_TOOLS) {
    if (tool in pyTools) checkConfigs.push({ tool, path: "pyproject.toml" });
  }

  const scripts = new Set<string>();
  if (isPlainObject(packageJson?.scripts)) {
    for (const name of Object.keys(packageJson.scripts as Record<string, unknown>)) scripts.add(name);
  }
  const project = pyproject?.project;
  if (isPlainObject(project) && isPlainObject(project.scripts)) {
    for (const name of Object.keys(project.scripts)) scripts.add(name);
  }

  let hooks = { manager: "none", paths: [] as string[] };
  for (const entry of HOOK_MANAGERS) {
    const found = entry.paths.filter(has);
    if (found.length > 0) {
      hooks = { manager: entry.manager, paths: found };
      break;
    }
  }
  if (hooks.manager === "none" && packageJson && "simple-git-hooks" in packageJson) {
    hooks = { manager: "simple-git-hooks", paths: ["package.json"] };
  }

  const ci: CiEntry[] = [];
  for (const entry of CI_WORKFLOW_DIRS) {
    const paths = workflowFiles(root, entry.dir);
    if (paths.length > 0) ci.push({ provider: entry.provider, paths });
  }
  for (const entry of CI_FILES) {
    const paths = entry.paths.filter((path) => isFile(join(root, path)));
    if (paths.length === 0) continue;
    const existing = ci.find((item) => item.provider === entry.provider);
    if (existing) existing.paths.push(...paths);
    else ci.push({ provider: entry.provider, paths });
  }

  const crossCutting = CROSS_CUTTING_LANGUAGES.filter((entry) => filesIn(entry.languages)).map((entry) => entry.id);
  if (ci.length > 0) crossCutting.push("ci-files");

  const rulesFiles = RULES_FILES.filter((path) => isFile(join(root, path)));
  const cursorRules = join(root, ".cursor/rules");
  if (isDirectory(cursorRules)) {
    for (const name of readdirSync(cursorRules).sort()) {
      if (isFile(join(cursorRules, name))) rulesFiles.push(`.cursor/rules/${name}`);
    }
  }

  return {
    languages,
    ecosystems,
    crossCutting,
    manifests,
    lockfiles,
    packageManager: choosePackageManager(lockfiles, manifests, packageJson),
    checkConfigs,
    scripts: [...scripts],
    hooks,
    ci,
    rulesFiles,
    agentTools: AGENT_TOOLS.filter((entry) => isDirectory(join(root, entry.dir))).map((entry) => entry.id),
    ignoreHidden: ignoreHidden(root),
  };
}

export function main(argv: string[]): number {
  try {
    const { root, tokeiJson } = parseArgs(argv);
    const report = detect(root, readTokeiOutput(root, tokeiJson));
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return 0;
  } catch (error) {
    if (error instanceof DetectError) {
      process.stderr.write(`${error.message}\n`);
      return error.exitCode;
    }
    throw error;
  }
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)));
}
