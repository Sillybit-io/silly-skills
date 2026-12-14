#!/usr/bin/env bun
/**
 * cost-report — prints sessions, tokens, active minutes, and cost per role
 * from OpenCode's local session database. `--help` prints the arguments, the
 * output, and the exit codes.
 *
 * That database also holds credentials and message text. So the script opens
 * it read-only, its SQL names `session_v2` and `session_message` and no other
 * table, and it prints role names, model ids, variants, counts, and numbers
 * only: never a title, a directory, or message text. A message's times come
 * out through `json_extract`, so its content never reaches this process.
 */

import { Database } from "bun:sqlite";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";

export const USAGE = `Usage: cost-report [--db <path>] [--project <text>] [--role <prefix>]
                   [--since <date>] [--until <date>]
                   [--before <from>..<to> --after <from>..<to>]
                   [--parents] [--plans <dir>]

Reads OpenCode's session database read-only. The default is
opencode/opencode.db under $XDG_DATA_HOME, or else under ~/.local/share.
--project keeps the sessions whose project id equals the text or whose
directory contains it. --role keeps the roles that start with the prefix. A
date is YYYY-MM-DD, which counts the whole day, or an ISO time.

Prints one row per role, summed over its model lines, and one row per model
line under it: sessions, median and total tokens, total input, output (with
reasoning), cache read, and cache write, median active minutes, and median
and total cost. A row with fewer than five sessions says "not measured yet".
With --before and --after, each role row compares its medians across the two
windows, and a rise above 10% in median tokens or median cost is FAIL.
--parents adds one row per session that has children: the children, the
most that ran at once, wall-clock minutes, and their summed active minutes.
--plans adds review rounds, result rounds, spec bytes, todos, and waves per
plan directory.

Exit 0: printed. Exit 2: a bad argument, or a database that is missing or
unreadable; it prints one line.`;

type Window = { from: number; to: number; label: string };
type Args = { db: string; project: string | null; role: string | null; windows: Window[]; parents: boolean; plans: string | null };
type Session = { id: string; parent: string | null; role: string; line: string; cost: number; input: number; output: number; cacheRead: number; cacheWrite: number; created: number };
type Activity = { active: number; start: number | null; end: number | null };
type Stats = { sessions: number; tokensMedian: number; tokensTotal: number; input: number; output: number; cacheRead: number; cacheWrite: number; activeMedian: number; costMedian: number; costTotal: number };

const DAY = 86_400_000;
const MINUTE = 60_000;
/** The yardstick's sample floor: a median of fewer sessions is noise. */
const MIN_SESSIONS = 5;
/** A rise above this many percent in a role's median tokens or cost fails. */
const MAX_RISE = 10;
/** SQLite caps bound parameters per statement; ids go in chunks below that cap. */
const CHUNK = 500;
const NOT_MEASURED = "not measured yet";

/** An expected stop: one line and exit 2. */
class Stop extends Error {}

const SESSION_COLUMNS = `SELECT s.id AS id, s.parent_id AS parent, s.agent AS role,
  CASE WHEN json_valid(s.model) THEN json_extract(s.model, '$.providerID') END AS provider,
  CASE WHEN json_valid(s.model) THEN json_extract(s.model, '$.id') END AS model,
  CASE WHEN json_valid(s.model) THEN json_extract(s.model, '$.variant') END AS variant,
  s.cost AS cost, s.tokens_input AS input, s.tokens_output + s.tokens_reasoning AS output,
  s.tokens_cache_read AS cacheRead, s.tokens_cache_write AS cacheWrite, s.time_created AS created
FROM session_v2 s`;

const SELECTED_SQL = `${SESSION_COLUMNS}
WHERE (?1 IS NULL OR s.project_id = ?1 OR instr(s.directory, ?1) > 0)
  AND (?2 IS NULL OR substr(s.agent, 1, length(?2)) = ?2)
  AND s.time_created >= ?3 AND s.time_created < ?4
ORDER BY s.time_created, s.id`;

const childrenSql = (count: number): string => `${SESSION_COLUMNS}
WHERE s.parent_id IN (${Array(count).fill("?").join(", ")})
ORDER BY s.time_created, s.id`;

const activitySql = (count: number): string => `SELECT m.session_id AS id,
  SUM(json_extract(m.data, '$.time.completed') - json_extract(m.data, '$.time.created')) AS active,
  MIN(json_extract(m.data, '$.time.created')) AS start,
  MAX(json_extract(m.data, '$.time.completed')) AS end
FROM session_message m
WHERE m.type = 'assistant' AND m.session_id IN (${Array(count).fill("?").join(", ")}) AND json_valid(m.data)
GROUP BY m.session_id`;

type SessionRow = { id: string; parent: string | null; role: string | null; provider: unknown; model: unknown; variant: unknown; cost: number; input: number; output: number; cacheRead: number; cacheWrite: number; created: number };
type ActivityRow = { id: string; active: number | null; start: number | null; end: number | null };

function defaultDb(): string {
  const data = process.env.XDG_DATA_HOME || join(homedir(), ".local", "share");
  return join(data, "opencode", "opencode.db");
}

function parseDate(text: string, end: boolean, flag: string): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const day = Date.parse(`${text}T00:00:00Z`);
    if (Number.isFinite(day)) return end ? day + DAY : day;
  } else {
    const time = Date.parse(text);
    if (Number.isFinite(time)) return time;
  }
  throw new Stop(`${flag}: not a date: ${text}`);
}

function parseWindow(text: string, flag: string, name: string): Window {
  const parts = text.split("..");
  if (parts.length !== 2 || parts[0] === "" || parts[1] === "") throw new Stop(`${flag}: expected <from>..<to>, got ${text}`);
  const [from, to] = parts as [string, string];
  return { from: parseDate(from, false, flag), to: parseDate(to, true, flag), label: `${name} (${from} to ${to})` };
}

function parseArgs(argv: string[]): Args | "help" {
  const values = new Map<string, string>();
  let parents = false;
  const valued = ["--db", "--project", "--role", "--since", "--until", "--before", "--after", "--plans"];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === "--help" || arg === "-h") return "help";
    if (arg === "--parents") {
      parents = true;
      continue;
    }
    if (!valued.includes(arg)) throw new Stop(`unknown argument: ${arg}`);
    const value = argv[++i];
    if (value === undefined || value === "") throw new Stop(`${arg} needs a value`);
    if (values.has(arg)) throw new Stop(`${arg} given twice`);
    values.set(arg, value);
  }
  const before = values.get("--before");
  const after = values.get("--after");
  const since = values.get("--since");
  const until = values.get("--until");
  let windows: Window[];
  if (before !== undefined || after !== undefined) {
    if (before === undefined || after === undefined) throw new Stop("--before and --after go together");
    if (since !== undefined || until !== undefined) throw new Stop("--since and --until do not go with --before and --after");
    windows = [parseWindow(before, "--before", "before"), parseWindow(after, "--after", "after")];
  } else {
    const from = since === undefined ? 0 : parseDate(since, false, "--since");
    const to = until === undefined ? Number.MAX_SAFE_INTEGER : parseDate(until, true, "--until");
    if (to <= from) throw new Stop("--until is not after --since");
    windows = [{ from, to, label: `from ${since ?? "the first session"} to ${until ?? "now"}` }];
  }
  return { db: values.get("--db") ?? defaultDb(), project: values.get("--project") ?? null, role: values.get("--role") ?? null, windows, parents, plans: values.get("--plans") ?? null };
}

function open(path: string): Database {
  if (!existsSync(path)) throw new Stop(`no database at ${path}`);
  try {
    const db = new Database(path, { readonly: true });
    db.run("PRAGMA query_only = ON");
    return db;
  } catch (error) {
    throw new Stop(`cannot open the database at ${path}: ${firstLine(error)}`);
  }
}

function firstLine(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.split("\n")[0] ?? text;
}

function toSession(row: SessionRow): Session {
  const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
  const provider = text(row.provider);
  const model = text(row.model);
  const variant = text(row.variant);
  const id = model === null ? "(unknown model)" : provider === null ? model : `${provider}/${model}`;
  return {
    id: row.id,
    parent: row.parent,
    role: row.role ?? "(no role)",
    line: variant === null ? id : `${id}#${variant}`,
    cost: row.cost ?? 0,
    input: row.input ?? 0,
    output: row.output ?? 0,
    cacheRead: row.cacheRead ?? 0,
    cacheWrite: row.cacheWrite ?? 0,
    created: row.created,
  };
}

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
}

function readActivity(db: Database, ids: string[], into: Map<string, Activity>): void {
  const missing = [...new Set(ids)].filter((id) => !into.has(id));
  for (const part of chunks(missing)) {
    for (const row of db.query(activitySql(part.length)).all(...part) as ActivityRow[]) {
      into.set(row.id, { active: row.active ?? 0, start: row.start, end: row.end });
    }
  }
}

function readChildren(db: Database, parents: string[]): Session[] {
  const out: Session[] = [];
  for (const part of chunks(parents)) out.push(...(db.query(childrenSql(part.length)).all(...part) as SessionRow[]).map(toSession));
  return out;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);
const tokensOf = (s: Session): number => s.input + s.output + s.cacheRead + s.cacheWrite;

function stats(sessions: Session[], activity: Map<string, Activity>): Stats {
  return {
    sessions: sessions.length,
    tokensMedian: median(sessions.map(tokensOf)),
    tokensTotal: sum(sessions.map(tokensOf)),
    input: sum(sessions.map((s) => s.input)),
    output: sum(sessions.map((s) => s.output)),
    cacheRead: sum(sessions.map((s) => s.cacheRead)),
    cacheWrite: sum(sessions.map((s) => s.cacheWrite)),
    activeMedian: median(sessions.map((s) => activity.get(s.id)?.active ?? 0)) / MINUTE,
    costMedian: median(sessions.map((s) => s.cost)),
    costTotal: sum(sessions.map((s) => s.cost)),
  };
}

/** Role, then model line, each sorted by name. */
function group(sessions: Session[]): Map<string, Map<string, Session[]>> {
  const roles = new Map<string, Map<string, Session[]>>();
  for (const s of [...sessions].sort((a, b) => a.role.localeCompare(b.role) || a.line.localeCompare(b.line))) {
    const lines = roles.get(s.role) ?? new Map<string, Session[]>();
    roles.set(s.role, lines);
    lines.set(s.line, [...(lines.get(s.line) ?? []), s]);
  }
  return roles;
}

const int = (n: number): string => String(Math.round(n));
const dollars = (n: number): string => `$${n.toFixed(2)}`;
const minutes = (n: number): string => n.toFixed(1);
const percent = (n: number): string => `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;
const tableRow = (cells: string[]): string => `| ${cells.join(" | ")} |`;
const header = (cells: string[]): string[] => [tableRow(cells), tableRow(cells.map(() => "---"))];
const lineLabel = (line: string): string => `↳ ${line}`;

function singleTable(sessions: Session[], activity: Map<string, Activity>): string[] {
  const out = header(["Role or model line", "Sessions", "Share", "Median tokens", "Total tokens", "Input", "Output", "Cache read", "Cache write", "Median active min", "Median cost", "Total cost", "Note"]);
  const cells = (label: string, share: string, st: Stats): string[] => {
    const measured = st.sessions >= MIN_SESSIONS;
    const med = (text: string): string => (measured ? text : "-");
    return [label, int(st.sessions), share, med(int(st.tokensMedian)), int(st.tokensTotal), int(st.input), int(st.output), int(st.cacheRead), int(st.cacheWrite), med(minutes(st.activeMedian)), med(dollars(st.costMedian)), dollars(st.costTotal), measured ? "" : NOT_MEASURED];
  };
  for (const [role, lines] of group(sessions)) {
    const all = [...lines.values()].flat();
    out.push(tableRow(cells(role, "-", stats(all, activity))));
    for (const [line, rows] of lines) out.push(tableRow(cells(lineLabel(line), `${Math.round((100 * rows.length) / all.length)}%`, stats(rows, activity))));
  }
  return out;
}

/** The change in percent from `before` to `after`, or null when there is no base to compare with. */
function change(before: number, after: number): number | null {
  return before > 0 ? ((after - before) / before) * 100 : null;
}

function compareTable(before: Session[], after: Session[], activity: Map<string, Activity>): string[] {
  const out = header(["Role or model line", "Sessions", "Median tokens", "Tokens change", "Median cost", "Cost change", "Median active min", "Result"]);
  const beforeRoles = group(before);
  const afterRoles = group(after);
  const roles = [...new Set([...beforeRoles.keys(), ...afterRoles.keys()])].sort((a, b) => a.localeCompare(b));
  const cells = (label: string, a: Session[], b: Session[], verdict: boolean): string[] => {
    const sa = stats(a, activity);
    const sb = stats(b, activity);
    const measured = sa.sessions >= MIN_SESSIONS && sb.sessions >= MIN_SESSIONS;
    const pair = (x: Stats, y: Stats, show: (st: Stats) => string): string => `${x.sessions >= MIN_SESSIONS ? show(x) : "-"} → ${y.sessions >= MIN_SESSIONS ? show(y) : "-"}`;
    const tokens = measured ? change(sa.tokensMedian, sb.tokensMedian) : null;
    const cost = measured ? change(sa.costMedian, sb.costMedian) : null;
    const rise = [tokens, cost].some((c) => c !== null && c > MAX_RISE + 1e-9);
    const result = !measured ? NOT_MEASURED : verdict ? (rise ? "FAIL" : "pass") : "-";
    return [label, `${sa.sessions} → ${sb.sessions}`, pair(sa, sb, (st) => int(st.tokensMedian)), tokens === null ? "-" : percent(tokens), pair(sa, sb, (st) => dollars(st.costMedian)), cost === null ? "-" : percent(cost), pair(sa, sb, (st) => minutes(st.activeMedian)), result];
  };
  for (const role of roles) {
    const a = beforeRoles.get(role) ?? new Map<string, Session[]>();
    const b = afterRoles.get(role) ?? new Map<string, Session[]>();
    out.push(tableRow(cells(role, [...a.values()].flat(), [...b.values()].flat(), true)));
    const lines = [...new Set([...a.keys(), ...b.keys()])].sort((x, y) => x.localeCompare(y));
    for (const line of lines) out.push(tableRow(cells(lineLabel(line), a.get(line) ?? [], b.get(line) ?? [], false)));
  }
  return out;
}

/** The most intervals open at one time; an interval that ends when another starts does not overlap it. */
function mostAtOnce(intervals: [number, number][]): number {
  const events = intervals.flatMap(([start, end]): [number, number][] => [
    [start, 1],
    [end, -1],
  ]);
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let open = 0;
  let most = 0;
  for (const [, step] of events) {
    open += step;
    most = Math.max(most, open);
  }
  return most;
}

function parentsTable(db: Database, sessions: Session[], activity: Map<string, Activity>): string[] {
  const children = readChildren(
    db,
    sessions.map((s) => s.id),
  );
  readActivity(
    db,
    children.map((c) => c.id),
    activity,
  );
  const timed = (s: Session): [number, number] | null => {
    const a = activity.get(s.id);
    return a !== undefined && a.start !== null && a.end !== null && a.end >= a.start ? [a.start, a.end] : null;
  };
  const byParent = new Map<string, Session[]>();
  for (const child of children) if (child.parent !== null) byParent.set(child.parent, [...(byParent.get(child.parent) ?? []), child]);
  const out = header(["Parent role", "Started (UTC)", "Children", "Most at once", "Wall-clock min", "Children active min"]);
  let rows = 0;
  for (const parent of sessions) {
    const kids = byParent.get(parent.id);
    if (kids === undefined) continue;
    const intervals = kids.map(timed).filter((span): span is [number, number] => span !== null);
    const spans = [timed(parent), ...intervals].filter((span): span is [number, number] => span !== null);
    const wall = spans.length === 0 ? "-" : minutes((Math.max(...spans.map(([, end]) => end)) - Math.min(...spans.map(([start]) => start))) / MINUTE);
    const started = new Date(parent.created).toISOString().slice(0, 16).replace("T", " ");
    const active = sum(kids.map((k) => activity.get(k.id)?.active ?? 0)) / MINUTE;
    out.push(tableRow([parent.role, started, int(kids.length), int(mostAtOnce(intervals)), wall, minutes(active)]));
    rows++;
  }
  return rows === 0 ? ["No session in this window has children."] : out;
}

/** Lines outside fenced code blocks, so an example heading in a fence does not count. */
function proseLines(text: string): string[] {
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of text.split("\n")) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker !== undefined) {
      if (fence === null) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      continue;
    }
    if (fence === null) out.push(line);
  }
  return out;
}

function countLines(path: string, pattern: RegExp): number {
  if (!existsSync(path)) return 0;
  return proseLines(readFileSync(path, "utf8")).filter((line) => pattern.test(line)).length;
}

function plansTable(dir: string): string[] {
  const root = resolve(dir);
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new Stop(`--plans: no directory at ${dir}`);
  const isPlan = (path: string): boolean => existsSync(join(path, `${basename(path)}.md`));
  const plans = isPlan(root)
    ? [root]
    : readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && isPlan(join(root, entry.name)))
        .map((entry) => join(root, entry.name))
        .sort();
  if (plans.length === 0) return ["No plan directory found."];
  const out = header(["Plan", "Review rounds", "Result rounds", "Spec bytes", "Todos", "Waves"]);
  for (const path of plans) {
    const stem = basename(path);
    const spec = join(path, `${stem}.md`);
    const reviews = join(path, `${stem}.reviews.md`);
    out.push(tableRow([stem, int(countLines(reviews, /^### Round \d+\b/)), int(countLines(reviews, /^### Result round \d+\b/)), int(statSync(spec).size), int(countLines(spec, /^### T\d+\b/)), int(countLines(spec, /^- Wave \d+:/))]));
  }
  return out;
}

function report(args: Args): string {
  const db = open(args.db);
  try {
    const activity = new Map<string, Activity>();
    const windows = args.windows.map((w) => {
      const sessions = (db.query(SELECTED_SQL).all(args.project, args.role, w.from, w.to) as SessionRow[]).map(toSession);
      readActivity(
        db,
        sessions.map((s) => s.id),
        activity,
      );
      return { window: w, sessions };
    });
    const out = ["# Cost report", ""];
    const scope = [args.project === null ? "" : " of the given project", args.role === null ? "" : ` of roles starting with \`${args.role}\``].join("");
    const notes = "Tokens are input, output with reasoning, cache read, and cache write. Active minutes sum a session's assistant message times. A median of fewer than five sessions says `not measured yet`.";
    const [first, second] = windows;
    if (first === undefined) return "";
    if (second === undefined) {
      out.push(`Sessions${scope} created ${first.window.label}. ${notes}`, "");
      out.push(...(first.sessions.length === 0 ? ["No sessions match."] : singleTable(first.sessions, activity)));
    } else {
      out.push(`Sessions${scope}: ${first.window.label} against ${second.window.label}. ${notes} A role row fails when its median tokens or median cost rise above ${MAX_RISE}%.`, "");
      out.push(...(first.sessions.length + second.sessions.length === 0 ? ["No sessions match."] : compareTable(first.sessions, second.sessions, activity)));
    }
    if (args.parents) {
      for (const { window, sessions } of windows) out.push("", `## Parents, ${second === undefined ? "sessions" : window.label}`, "", ...parentsTable(db, sessions, activity));
    }
    if (args.plans !== null) out.push("", "## Plans", "", ...plansTable(args.plans));
    return `${out.join("\n")}\n`;
  } finally {
    db.close();
  }
}

export function main(argv: string[]): number {
  try {
    const args = parseArgs(argv);
    if (args === "help") {
      process.stdout.write(`${USAGE}\n`);
      return 0;
    }
    process.stdout.write(report(args));
    return 0;
  } catch (error) {
    process.stderr.write(`cost-report: ${firstLine(error)}\n`);
    return 2;
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
