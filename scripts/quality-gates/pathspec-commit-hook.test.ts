/**
 * What a pre-commit hook does to a pathspec commit, shown with git alone.
 *
 * `git commit --only -- <path>` writes the path to the real index, then runs
 * the hook on a temporary index and commits from that. A hook that rewrites
 * and stages the file changes the commit but not the real index, so the
 * index is stale afterwards. A hook that only reads leaves the index, the
 * worktree, and the refs as they were.
 *
 * Each case builds a disposable repository with its own hooks directory
 * outside the worktree, set through core.hooksPath. Every git call runs with
 * a clean environment, so a hook that runs these tests never reaches the
 * outer repository's index.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const FILE = "a.txt";
const BRANCH = "trunk";
const SUBJECT = "change a";

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root) rmSync(root, { recursive: true, force: true });
  }
});

type Fixture = {
  root: string;
  repo: string;
  git: (...args: string[]) => { exit: number; out: string };
};

function cleanEnv(home: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith("GIT_")) env[key] = value;
  }
  return {
    ...env,
    HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_AUTHOR_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.com",
    GIT_COMMITTER_NAME: "Fixture",
    GIT_COMMITTER_EMAIL: "fixture@example.com",
  };
}

function fixture(hookBody: string): Fixture {
  const root = mkdtempSync(join(tmpdir(), "pathspec-hook-"));
  roots.push(root);
  const repo = join(root, "repo");
  const hooks = join(root, "hooks");
  mkdirSync(repo);
  mkdirSync(hooks);
  const env = cleanEnv(root);
  const git = (...args: string[]) => {
    const p = Bun.spawnSync(["git", ...args], { cwd: repo, env, stdout: "pipe", stderr: "pipe" });
    return { exit: p.exitCode, out: p.stdout.toString() };
  };
  const must = (...args: string[]) => {
    const r = git(...args);
    expect(r.exit).toBe(0);
    return r;
  };
  must("init", "-q", "-b", BRANCH);
  must("config", "commit.gpgSign", "false");
  writeFileSync(join(repo, FILE), "one\n");
  must("add", "--", FILE);
  must("commit", "-q", "-m", "start");
  must("config", "core.hooksPath", hooks);
  const hook = join(hooks, "pre-commit");
  writeFileSync(hook, `#!/bin/sh\nset -e\n${hookBody}\n`);
  chmodSync(hook, 0o755);
  writeFileSync(join(repo, FILE), "two\n");
  return { root, repo, git };
}

function refs(f: Fixture): Map<string, string> {
  const out = f.git("for-each-ref", "--format=%(refname) %(objectname)").out;
  const map = new Map<string, string>();
  for (const line of out.split("\n").filter(Boolean)) {
    const [name, id] = line.split(" ");
    map.set(name, id);
  }
  map.set("HEAD", f.git("symbolic-ref", "HEAD").out.trim());
  return map;
}

function changedRefs(before: Map<string, string>, after: Map<string, string>): string[] {
  const names = new Set([...before.keys(), ...after.keys()]);
  return [...names].filter((name) => before.get(name) !== after.get(name)).sort();
}

function state(f: Fixture) {
  return {
    head: f.git("rev-parse", `HEAD:${FILE}`).out.trim(),
    index: f.git("rev-parse", `:${FILE}`).out.trim(),
    worktree: f.git("hash-object", "--no-filters", "--", FILE).out.trim(),
    bytes: readFileSync(join(f.repo, FILE), "utf8"),
    cachedQuiet: f.git("diff", "--cached", "--quiet").exit,
    status: f.git("status", "--porcelain").out,
  };
}

function commitOnly(f: Fixture) {
  return f.git("--literal-pathspecs", "commit", "--only", "-q", "-m", SUBJECT, "--", FILE);
}

function blob(f: Fixture, text: string): string {
  const path = join(f.root, "blob");
  writeFileSync(path, text);
  return f.git("hash-object", "--no-filters", "--", path).out.trim();
}

describe("pre-commit hook during a pathspec commit", () => {
  test("happy: a read-only hook leaves the index, the worktree, and the refs as they were", () => {
    const f = fixture(`cat ${FILE} > ../seen`);
    const before = refs(f);
    expect(commitOnly(f).exit).toBe(0);
    const after = refs(f);
    const s = state(f);

    expect(readFileSync(join(f.root, "seen"), "utf8")).toBe("two\n");
    expect(f.git("log", "-1", "--format=%s").out.trim()).toBe(SUBJECT);
    const two = blob(f, "two\n");
    expect(s.head).toBe(two);
    expect(s.index).toBe(two);
    expect(s.worktree).toBe(two);
    expect(s.bytes).toBe("two\n");
    expect(s.cachedQuiet).toBe(0);
    expect(s.status).toBe("");
    expect(changedRefs(before, after)).toEqual([`refs/heads/${BRANCH}`]);
  });

  test("failure: a hook that rewrites and stages the file leaves the index stale", () => {
    const f = fixture(`printf 'hooked\\n' > ${FILE}\ngit add -- ${FILE}`);
    const before = refs(f);
    expect(commitOnly(f).exit).toBe(0);
    const after = refs(f);
    const s = state(f);

    const hooked = blob(f, "hooked\n");
    const two = blob(f, "two\n");
    expect(s.head).toBe(hooked);
    expect(s.worktree).toBe(hooked);
    expect(s.bytes).toBe("hooked\n");
    expect(s.index).toBe(two);
    expect(s.cachedQuiet).toBe(1);
    expect(s.status).toBe(`MM ${FILE}\n`);
    expect(changedRefs(before, after)).toEqual([`refs/heads/${BRANCH}`]);
  });
});
