#!/usr/bin/env bun
/**
 * inventory-changes — lists every path whose HEAD, index, or working-tree
 * layer differs from a plan-builder baseline snapshot, with content diffs.
 *
 *   bun inventory-changes.ts <plan> [--root <project>] [--baseline <snapshot>] [--base <revision>] [--brief] [--json]
 *
 * --brief prints a short summary for a result reviewer instead of diffs: the
 * requirements, each todo with its strict areas, recorded checks, and commit,
 * and each changed path with the todo whose receipt interval changed it. A
 * plan with Behavior lines or slices also gets them, with their todos.
 *
 * Read-only. It uses the validator bundled with the plan-review skill, found
 * beside this skill (`../../plan-review/scripts/validate-plan.ts`), for
 * snapshot verification and the state inventory. With --base and no
 * snapshot, it lists committed and current changes but cannot tell the
 * owner's pre-build work from the build's: `ownerWorkCertifiable` is false.
 *
 * Exit codes: 0 — inventory complete; 1 — the baseline snapshot is corrupt or
 * the project state is unsupported; 2 — invalid arguments, a missing plan,
 * baseline, or plan-review dependency.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { ParsedPlan } from "../../plan-review/scripts/validate-plan.ts";

type Layer = { state: string; mode?: string; length?: number; sha256?: string; commit?: string | null; changes?: string };
type Row = { path: string; head: Layer; index: Layer; worktree: Layer };
type Snapshot = { dir: string; manifest: { paths: Row[]; includes?: string[] }; rows: Map<string, Row> };
/** Each late-included path with the receipt that first recorded it, its row there, and that snapshot's directory. */
type FirstRecorded = Map<string, { seq: unknown; row: Row; dir: string }>;

const VALIDATOR = resolve(dirname(import.meta.path), "../../plan-review/scripts/validate-plan.ts");

export const USAGE = `Usage: inventory-changes <plan> [--root <project>] [--baseline <snapshot>] [--base <revision>] [--brief] [--json]

Lists every path whose HEAD, index, or working-tree layer changed since the
build baseline recorded in the plan's build file, or since --baseline.
The plan's own directory is left out: it holds the plan and its records, not
implementation changes. When git ignores it, the report and --brief add
planIgnored: true.
With only --base, lists committed and current changes without owner-work
attribution. --brief prints requirements, todos with their recorded checks and
commits, and changed paths with the todo that changed them, without diffs, plus
the plan's Behavior lines and slices when it has them.
Read-only; needs the plan-review skill installed beside this one.`;

function git(root: string, args: string[]): { code: number; out: string } {
  const p = spawnSync("git", args, { cwd: root, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" }, encoding: "utf8", maxBuffer: 1 << 30 });
  return { code: p.status ?? 1, out: p.stdout ?? "" };
}

function same(a: Layer | undefined, b: Layer | undefined): boolean {
  const x = a ?? { state: "absent" };
  const y = b ?? { state: "absent" };
  return x.state === y.state && x.mode === y.mode && x.sha256 === y.sha256 && x.commit === y.commit && x.changes === y.changes;
}

function describe(l: Layer): string {
  if (l.state === "file" || l.state === "symlink") return `${l.state} ${l.mode} ${l.length}B ${String(l.sha256).slice(0, 12)}`;
  if (l.state === "commit") return l.commit ? `commit ${l.mode} ${l.commit.slice(0, 12)}${l.changes ? ` with uncommitted changes ${l.changes.slice(0, 12)}` : ""}` : `commit ${l.mode} not checked out`;
  return l.state;
}

/** The commit a submodule layer names, or null. */
const commitOf = (l: Layer | undefined): string | null => (l?.state === "commit" ? (l.commit ?? null) : null);

function submoduleFlag(s: { before: string | null; after: string | null; uncommittedChanges: boolean }): string {
  return `submodule ${s.before?.slice(0, 12) ?? "none"} → ${s.after?.slice(0, 12) ?? "none"}${s.uncommittedChanges ? " with uncommitted changes" : ""}`;
}

function isText(buf: Buffer): boolean {
  return !buf.subarray(0, 8192).includes(0);
}

function unifiedDiff(before: string, after: string, path: string): string {
  const a = before.split("\n");
  const b = after.split("\n");
  // Longest-common-subsequence diff; fixture-sized files only need a simple one.
  const n = a.length;
  const m = b.length;
  if (n * m > 4_000_000) return `(diff omitted: ${n} and ${m} lines)`;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [`--- baseline/${path}`, `+++ current/${path}`];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      i++;
      j++;
    } else if (j < m && (i === n || dp[i][j + 1] >= dp[i + 1][j])) out.push(`+${j + 1}: ${b[j++]}`);
    else out.push(`-${i + 1}: ${a[i++]}`);
  }
  return out.join("\n");
}

export function main(argv: string[], write: (s: string) => void = (s) => console.log(s)): number {
  let plan: string | null = null;
  let root = process.cwd();
  let baselineArg: string | null = null;
  let base: string | null = null;
  let json = false;
  let brief = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") {
      write(USAGE);
      return 0;
    }
    if (a === "--root") root = argv[++i];
    else if (a === "--baseline") baselineArg = argv[++i];
    else if (a === "--base") base = argv[++i];
    else if (a === "--json") json = true;
    else if (a === "--brief") brief = true;
    else if (a.startsWith("-") || plan) {
      write(`error: unexpected argument '${a}'\n${USAGE}`);
      return 2;
    } else plan = a;
  }
  if (!plan || !root) {
    write(`error: a plan path is required\n${USAGE}`);
    return 2;
  }
  root = resolve(root);
  if (!existsSync(VALIDATOR)) {
    write(`error: the plan-review skill is not installed beside this skill (expected ${VALIDATOR})`);
    return 2;
  }
  const planAbs = resolve(root, plan);
  if (!existsSync(planAbs)) {
    write(`error: cannot read plan ${plan}`);
    return 2;
  }
  const v = require(VALIDATOR);
  const planRel = planAbs.slice(root.length + 1);
  const files = v.planFiles(planRel);
  const buildAbs = resolve(root, files.build);
  const record = v.buildRecord(existsSync(buildAbs) ? readFileSync(buildAbs, "utf8") : null);
  const recordValue = record && !("error" in record) ? (record.value as Record<string, unknown>) : null;
  const inGit = v.isGitRoot(root);
  // A plan-review validator older than 2.2.0 has no planIgnored export; the plan then counts as not ignored.
  const planIgnored = typeof v.planIgnored === "function" && v.planIgnored(root, planRel) === true;

  const report: Record<string, unknown> = { schemaVersion: 1, plan: planRel, planDir: files.dir, ...(planIgnored ? { planIgnored: true } : {}), root: ".", baseline: null, ownerWorkCertifiable: false };
  let baselineManifest: { paths: Row[]; baseRevision: string | null; headRevision: string | null; includes?: string[] } | null = null;
  let baselineDir = "";
  const snapshotRef = baselineArg ?? (recordValue?.baseline as Record<string, string> | undefined)?.snapshot ?? null;
  if (snapshotRef) {
    baselineDir = v.resolveSnapshot(root, snapshotRef, inGit);
    try {
      const verified = v.verifySnapshot(baselineDir);
      const expected = (recordValue?.baseline as Record<string, string> | undefined)?.manifestSha256;
      if (!baselineArg && expected && verified.manifestSha256 !== expected) {
        write(`error: baseline manifest ${snapshotRef} does not match the build record's digest`);
        return 1;
      }
      baselineManifest = verified.manifest;
      report.baseline = { snapshot: snapshotRef, manifestSha256: verified.manifestSha256, baseRevision: verified.manifest.baseRevision };
      report.ownerWorkCertifiable = true;
    } catch (error) {
      const message = (error as Error).message;
      const missing = /missing/.test(message) && !/object/.test(message);
      write(`${missing ? "error" : "error: corrupt baseline"}: ${message}. Owner-work preservation cannot be certified; the result review is INCOMPLETE until the snapshot is restored.`);
      return missing ? 2 : 1;
    }
  } else if (!base) {
    write("error: no build record baseline and no --base; pass an explicit comparison base rather than guessing");
    return 2;
  }
  const baseRevision = base ?? baselineManifest?.baseRevision ?? null;
  report.baseRevision = baseRevision;

  // Receipt snapshots add paths that later appeared and disappeared.
  const carry = new Set<string>(baselineManifest?.paths.map((r) => r.path) ?? []);
  const includes = new Set<string>(baselineManifest?.includes ?? []);
  const manifests = new Map<string, Snapshot | null>();
  const snapshotOf = (ref: Record<string, string> | null | undefined): Snapshot | null => {
    if (!ref?.snapshot) return null;
    if (!manifests.has(ref.snapshot)) {
      try {
        const dir = v.resolveSnapshot(root, ref.snapshot, inGit);
        const manifest = v.verifySnapshot(dir).manifest as Snapshot["manifest"];
        manifests.set(ref.snapshot, { dir, manifest, rows: new Map(manifest.paths.map((row) => [row.path, row])) });
      } catch {
        // A receipt snapshot that cannot be read only narrows the carried path set.
        manifests.set(ref.snapshot, null);
      }
    }
    return manifests.get(ref.snapshot) ?? null;
  };
  const manifestOf = (ref: Record<string, string> | null | undefined): Map<string, Row> | null => snapshotOf(ref)?.rows ?? null;
  const receipts = (recordValue?.receipts as Record<string, unknown>[] | undefined) ?? [];
  for (const r of receipts) {
    for (const side of ["before", "after"]) {
      for (const path of manifestOf(r[side] as Record<string, string> | null)?.keys() ?? []) carry.add(path);
    }
  }
  // A path a receipt snapshot takes in late, under an include the snapshot before lacked, keeps its first recorded row.
  // A plan-review validator older than 5.1.0 has no lateIncluded export; such a path then counts as new.
  const firstRecorded: FirstRecorded = new Map();
  if (typeof v.lateIncluded === "function") {
    for (const r of receipts) {
      const before = snapshotOf(r.before as Record<string, string> | null);
      const after = snapshotOf(r.after as Record<string, string> | null);
      if (!before || !after) continue;
      for (const path of v.lateIncluded(before.manifest, after.manifest) as Set<string>) {
        const row = after.rows.get(path);
        if (row && !firstRecorded.has(path)) firstRecorded.set(path, { seq: r.seq, row, dir: after.dir });
      }
    }
  }
  let current: { body: { headRevision: string | null; paths: Row[] }; blobs: Map<string, Buffer> };
  try {
    current = v.inventoryState(root, { carry: [...carry], include: [...includes] });
  } catch (error) {
    write(`error: ${(error as Error).message}`);
    return 1;
  }
  report.headRevision = current.body.headRevision;

  const baseRows = new Map((baselineManifest?.paths ?? []).map((r) => [r.path, r]));
  const changes: Record<string, unknown>[] = [];
  for (const row of current.body.paths as Row[]) {
    if (row.path === planRel || (files.dir !== "" && row.path.startsWith(`${files.dir}/`))) continue;
    // A path with no baseline row that a receipt took in late is compared with its first recorded row.
    const first = baselineManifest && !baseRows.has(row.path) ? firstRecorded.get(row.path) : undefined;
    const b = baseRows.get(row.path) ?? first?.row;
    const fromDir = first?.dir ?? baselineDir;
    const readBase = (sha: string | undefined): Buffer | null => (sha && fromDir ? v.readSnapshotBlob(fromDir, sha) : null);
    // With a baseline, a layer changed when it differs from the baseline's layer.
    // In revision-only mode, only uncommitted index and working-tree changes
    // relative to HEAD can be seen here; committed ones are in `commits`.
    const layers = baselineManifest ? (["head", "index", "worktree"] as const).filter((l) => !same(b?.[l], row[l])) : (["index", "worktree"] as const).filter((l) => !same(row.head, row[l]));
    if (layers.length === 0) continue;
    const ownerAtBaseline = b ? !same(b.head, b.index) || !same(b.index, b.worktree) : false;
    const entry: Record<string, unknown> = {
      path: row.path,
      changedLayers: layers,
      baseline: b ? { head: describe(b.head), index: describe(b.index), worktree: describe(b.worktree) } : null,
      current: { head: describe(row.head), index: describe(row.index), worktree: describe(row.worktree) },
      ownerWorkAtBaseline: ownerAtBaseline,
      ownerWorkPreserved: ownerAtBaseline ? same(b?.index, row.index) && same(b?.worktree, row.worktree) : null,
      restoredToHead: b ? ownerAtBaseline && row.head.state !== "absent" && same(row.index, row.head) && same(row.worktree, row.head) : false,
      removed: b ? b.worktree.state !== "absent" && row.worktree.state === "absent" : false,
      ...(first ? { firstRecorded: first.seq } : {}),
    };
    const before = b?.worktree.state === "file" ? readBase(b.worktree.sha256) : null;
    const after = row.worktree.state === "file" ? (current.blobs.get(row.worktree.sha256 as string) ?? null) : null;
    // A snapshot records a submodule by commit, without its files: git -C <path> diff <before> shows what changed inside.
    if ([b?.head, b?.index, b?.worktree, row.head, row.index, row.worktree].some((l) => l?.state === "commit")) {
      entry.submodule = {
        before: commitOf(b?.worktree) ?? commitOf(b?.head),
        after: commitOf(row.worktree) ?? commitOf(row.head),
        uncommittedChanges: row.worktree.state === "commit" && row.worktree.changes !== undefined,
      };
    } else if (b?.worktree.state === "symlink" || row.worktree.state === "symlink") {
      entry.symlink = {
        before: b?.worktree.state === "symlink" ? readBase(b.worktree.sha256)?.toString() : null,
        after: row.worktree.state === "symlink" ? current.blobs.get(row.worktree.sha256 as string)?.toString() : null,
      };
    } else if (b?.worktree.mode && row.worktree.mode && b.worktree.mode !== row.worktree.mode && b.worktree.sha256 === row.worktree.sha256) {
      entry.modeOnly = `${b.worktree.mode} → ${row.worktree.mode}`;
    } else if ((before && !isText(before)) || (after && !isText(after))) {
      entry.binary = true;
    } else if (layers.includes("worktree") || !b) {
      entry.diff = unifiedDiff(before?.toString("utf8") ?? "", after?.toString("utf8") ?? "", row.path);
    }
    changes.push(entry);
  }
  report.changes = changes;

  if (inGit && baseRevision) {
    const log = git(root, ["log", "--format=%H %s", `${baseRevision}..HEAD`]);
    report.commits = log.out
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [sha, ...subject] = line.split(" ");
        const files = git(root, ["diff-tree", "--no-commit-id", "--name-status", "-r", "-M", sha]).out.trim().split("\n").filter(Boolean);
        return { sha, subject: subject.join(" "), files };
      });
    const z = (args: string[]) => git(root, args).out.split("\0").filter(Boolean);
    report.gitInventory = {
      committed: z(["diff", "--name-status", "-z", "-M", baseRevision, "HEAD"]),
      staged: z(["diff", "--cached", "--name-status", "-z", "-M"]),
      unstaged: z(["diff", "--name-status", "-z"]),
      untracked: z(["ls-files", "--others", "--exclude-standard", "-z"]),
    };
  }
  report.receipts = ((recordValue?.receipts as Record<string, unknown>[] | undefined) ?? []).map((r) => ({
    seq: r.seq,
    todo: r.todo,
    event: r.event,
    state: r.state,
    commit: r.commit,
  }));

  if (brief) {
    const out = resultBrief(v.parsePlan(readFileSync(planAbs, "utf8")), report, receipts, manifestOf, firstRecorded);
    write(json ? JSON.stringify(out.json, null, 2) : out.text);
    return 0;
  }
  if (json) write(JSON.stringify(report, null, 2));
  else {
    write(`plan ${planRel} (plan directory ${files.dir}/ not listed); baseline ${report.baseline ? (report.baseline as Record<string, string>).snapshot : "none (revision-only)"}; base ${baseRevision ?? "none"}; HEAD ${report.headRevision ?? "none"}`);
    write(`owner work certifiable: ${report.ownerWorkCertifiable}`);
    write(`${changes.length} changed paths:`);
    for (const c of changes) {
      const flags = [
        (c.changedLayers as string[]).join("+") || "new",
        c.ownerWorkAtBaseline ? (c.ownerWorkPreserved ? "owner work preserved" : "OWNER WORK CHANGED") : "",
        c.restoredToHead ? "restored to HEAD" : "",
        c.removed ? "removed from the working tree" : "",
        c.firstRecorded !== undefined ? `first recorded in receipt ${c.firstRecorded}` : "",
        c.binary ? "binary" : "",
        c.modeOnly ? `mode ${c.modeOnly}` : "",
        c.symlink ? `symlink ${(c.symlink as Record<string, string>).before} → ${(c.symlink as Record<string, string>).after}` : "",
        c.submodule ? submoduleFlag(c.submodule as { before: string | null; after: string | null; uncommittedChanges: boolean }) : "",
      ].filter(Boolean);
      write(`- ${c.path}: ${flags.join("; ")}`);
      write(`    baseline: ${c.baseline ? JSON.stringify(c.baseline) : "not in baseline"}`);
      write(`    current:  ${JSON.stringify(c.current)}`);
      if (c.diff)
        write(
          String(c.diff)
            .split("\n")
            .map((l) => `    ${l}`)
            .join("\n"),
        );
    }
    for (const c of (report.commits as Record<string, unknown>[] | undefined) ?? []) write(`commit ${String(c.sha).slice(0, 12)} ${c.subject}: ${(c.files as string[]).join(", ")}`);
  }
  return 0;
}

type Brief = { json: Record<string, unknown>; text: string };

/**
 * The navigation summary a result reviewer reads first: requirements, todos
 * with their recorded checks and commits, and each changed path attributed to
 * the todo whose receipt interval changed it. A plan with Behavior lines gets
 * each line with the todos that serve it, and a plan with slices gets each
 * slice with its branch and todos. A plan directory that git ignores gets one
 * line that says so. The commits that no pass, fix, or amend receipt names
 * come last. It is not a verdict.
 */
function resultBrief(plan: ParsedPlan, report: Record<string, unknown>, receipts: Record<string, unknown>[], manifestOf: (ref: Record<string, string> | null | undefined) => Map<string, Row> | null, firstRecorded: FirstRecorded): Brief {
  const lineOf = (n: number) => plan.lines[n - 1].text;
  const changedBy = new Map<string, Set<string>>();
  for (const r of receipts) {
    const before = manifestOf(r.before as Record<string, string>);
    const after = manifestOf(r.after as Record<string, string>);
    if (!before || !after) continue;
    for (const path of new Set([...before.keys(), ...after.keys()])) {
      // The receipt that first records a late-included path took it in; it did not change it.
      if (firstRecorded.get(path)?.seq === r.seq) continue;
      const a = before.get(path);
      const b = after.get(path);
      if ((["head", "index", "worktree"] as const).some((l) => !same(a?.[l], b?.[l]))) {
        if (!changedBy.has(path)) changedBy.set(path, new Set());
        changedBy.get(path)?.add(String(r.todo));
      }
    }
  }
  const commits = new Map(((report.commits as Record<string, unknown>[] | undefined) ?? []).map((c) => [String(c.sha), c]));
  const named = new Set<string>();
  const todos = plan.todos.map((t) => {
    const own = receipts.filter((r) => r.todo === t.id);
    const pass = [...own].reverse().find((r) => r.event === "pass");
    const sha = pass && typeof pass.commit === "object" && pass.commit ? String((pass.commit as Record<string, unknown>).sha ?? "") : "";
    if (sha) named.add(sha);
    return {
      id: t.id,
      title: t.title,
      box: t.box,
      strict: t.strict,
      events: own.map((r) => r.event),
      checks: ((pass?.checks as Record<string, unknown>[] | undefined) ?? []).map((c) => ({ id: c.id, exit: c.exit, passed: c.passed !== false })),
      commit: sha ? { sha, files: (commits.get(sha)?.files as string[] | undefined) ?? [] } : null,
    };
  });
  const fixes = receipts
    .filter((r) => r.event === "fix")
    .map((r) => {
      const sha = typeof r.commit === "object" && r.commit ? String((r.commit as Record<string, unknown>).sha ?? "") : "";
      if (sha) named.add(sha);
      return { gate: r.todo, seq: r.seq, commit: sha || null };
    });
  // An amend receipt names the plan-only commit of a plan change, `docs(plans): amend <slug> plan`.
  for (const r of receipts) {
    const sha = r.event === "amend" && typeof r.commit === "object" && r.commit ? String((r.commit as Record<string, unknown>).sha ?? "") : "";
    if (sha) named.add(sha);
  }
  const changes = ((report.changes as Record<string, unknown>[] | undefined) ?? []).map((c) => ({
    path: c.path,
    layers: c.changedLayers,
    todos: [...(changedBy.get(String(c.path)) ?? [])],
    ownerWorkChanged: c.ownerWorkAtBaseline === true && c.ownerWorkPreserved === false,
    removed: c.removed === true,
  }));
  const unnamedCommits = [...commits.values()].filter((c) => !named.has(String(c.sha))).map((c) => ({ sha: c.sha, subject: c.subject }));
  // `?? []` keeps the brief working beside a plan-review validator that parses neither part.
  const behavior = (plan.behavior ?? []).map((b) => ({
    id: b.id,
    text: b.text,
    todos: plan.todos.filter((todo) => (todo.serves ?? []).includes(b.id)).map((todo) => todo.id),
  }));
  const slices = (plan.slices ?? []).map((s) => ({ id: s.id, name: s.name, branch: s.branch, todos: s.todos }));
  // Only a plan with Behavior lines or slices, or one whose directory git ignores, gets these keys, so the brief of any other plan stays as it was.
  const json = {
    plan: report.plan,
    baseline: report.baseline,
    headRevision: report.headRevision,
    ownerWorkCertifiable: report.ownerWorkCertifiable,
    ...(report.planIgnored === true ? { planIgnored: true } : {}),
    requirements: [...plan.mustHave, ...plan.mustNotHave].map((m) => lineOf(m.line)),
    ...(behavior.length > 0 ? { behavior } : {}),
    todos,
    ...(slices.length > 0 ? { slices } : {}),
    fixes,
    changes,
    unnamedCommits,
  };
  const t: string[] = [`# Result brief: ${plan.frontmatter.title ?? report.plan}`, ""];
  const base = report.baseline as Record<string, string> | null;
  t.push(`Baseline: ${base ? base.snapshot : "none (revision-only)"}. HEAD: ${report.headRevision ?? "none"}. Owner work certifiable: ${report.ownerWorkCertifiable}.`);
  if (report.planIgnored === true) t.push("Plan directory: ignored by git; no commit holds it.");
  t.push("");
  t.push("## Requirements", "", ...json.requirements, "");
  if (behavior.length > 0) t.push("## Behavior", "", ...behavior.map((b) => `- ${b.id} served by ${b.todos.join(", ") || "no todo"}: ${b.text}`), "");
  t.push("## Todos", "");
  for (const todo of todos) {
    const checks = todo.checks.map((c) => `${c.id} ${c.passed && c.exit === 0 ? "passed" : `exit ${c.exit}`}`).join(", ") || "none recorded";
    const commit = todo.commit ? `${todo.commit.sha.slice(0, 12)} (${todo.commit.files.join(", ") || "no files"})` : "none";
    t.push(`- ${todo.id} — ${todo.title} [${todo.box ?? "no box"}]; strict: ${todo.strict.join(", ") || "no"}; receipts: ${todo.events.join(", ") || "none"}; checks: ${checks}; commit: ${commit}`);
  }
  if (slices.length > 0) t.push("", "## Slices", "", ...slices.map((s) => `- ${s.id} — ${s.name}${s.branch ? `; branch: ${s.branch}` : ""}; todos: ${s.todos.join(", ") || "none"}`));
  if (fixes.length > 0) t.push("", "## Fix receipts", "", ...fixes.map((f) => `- ${f.gate} seq ${f.seq}; commit: ${f.commit ?? "none"}`));
  t.push("", "## Changed paths", "");
  for (const c of changes) {
    const flags = [c.todos.length > 0 ? `by ${c.todos.join(", ")}` : "unattributed", c.ownerWorkChanged ? "OWNER WORK CHANGED" : "", c.removed ? "removed" : ""].filter(Boolean);
    t.push(`- ${c.path} (${(c.layers as string[]).join("+")}): ${flags.join("; ")}`);
  }
  if (changes.length === 0) t.push("none");
  if (unnamedCommits.length > 0) t.push("", "## Commits no receipt names", "", ...unnamedCommits.map((c) => `- ${String(c.sha).slice(0, 12)} ${c.subject}`));
  return { json, text: t.join("\n") };
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)));
}
