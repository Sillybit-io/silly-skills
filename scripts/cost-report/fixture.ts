#!/usr/bin/env bun
/**
 * A fixture OpenCode session database for cost-report.ts. It holds only the
 * two tables the report reads, with the columns of OpenCode's own schema, and
 * every session carries a title, a directory, and message text the report
 * must never print.
 *
 * Usage: bun scripts/cost-report/fixture.ts <new database path>
 * It refuses a path that exists, so it never writes over a real database.
 */

import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";

export type FixtureSession = {
  id: string;
  role: string | null;
  created: number;
  parent?: string;
  project?: string;
  provider?: string;
  model?: string;
  variant?: string;
  cost?: number;
  input?: number;
  output?: number;
  reasoning?: number;
  cacheRead?: number;
  cacheWrite?: number;
  /** Assistant messages as [created, completed] times. */
  messages?: [number, number][];
};

/** Text that sits in the fixture and must never reach the report. */
export const PRIVATE = { title: "Fixture title PRIVATE-TITLE-7f3a", directory: "/srv/fixture/PRIVATE-DIR-7f3a", text: "PRIVATE-MESSAGE-TEXT-7f3a" };

export const MINUTE = 60_000;
export const NOV = Date.UTC(2026, 10, 2, 9, 0);
export const DEC = Date.UTC(2026, 11, 2, 9, 0);

const SCHEMA = [
  `CREATE TABLE session_v2 (
    id text PRIMARY KEY, project_id text NOT NULL, workspace_id text, parent_id text, fork_session_id text, fork_boundary text,
    slug text NOT NULL, directory text NOT NULL, path text, title text, version text NOT NULL, share_url text,
    summary_additions integer, summary_deletions integer, summary_files integer, summary_diffs text, metadata text,
    cost real DEFAULT 0 NOT NULL, tokens_input integer DEFAULT 0 NOT NULL, tokens_output integer DEFAULT 0 NOT NULL,
    tokens_reasoning integer DEFAULT 0 NOT NULL, tokens_cache_read integer DEFAULT 0 NOT NULL, tokens_cache_write integer DEFAULT 0 NOT NULL,
    revert text, permission text, agent text, model text, time_created integer NOT NULL, time_updated integer NOT NULL,
    time_idle integer, time_viewed integer, idle_outcome text, time_compacting integer, time_archived integer, time_suspended integer,
    resume_attempts integer DEFAULT 0 NOT NULL, time_busy integer)`,
  `CREATE TABLE session_message (
    id text PRIMARY KEY, session_id text NOT NULL, type text NOT NULL, seq integer NOT NULL,
    time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL)`,
];

export function writeDatabase(path: string, sessions: FixtureSession[]): void {
  if (existsSync(path)) throw new Error(`refusing to write over ${path}`);
  const db = new Database(path, { create: true });
  try {
    for (const sql of SCHEMA) db.run(sql);
    const addSession = db.prepare(
      `INSERT INTO session_v2 (id, project_id, parent_id, slug, directory, title, version, cost, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, agent, model, time_created, time_updated)
       VALUES (?, ?, ?, ?, ?, ?, '2.5.1', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const addMessage = db.prepare("INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, ?, ?)");
    for (const s of sessions) {
      const model = s.model === undefined ? null : JSON.stringify({ id: s.model, providerID: s.provider ?? "anthropic", ...(s.variant === undefined ? {} : { variant: s.variant }) });
      addSession.run(s.id, s.project ?? "prj_fixture", s.parent ?? null, `slug-${s.id}`, PRIVATE.directory, PRIVATE.title, s.cost ?? 0, s.input ?? 0, s.output ?? 0, s.reasoning ?? 0, s.cacheRead ?? 0, s.cacheWrite ?? 0, s.role, model, s.created, s.created);
      let seq = 0;
      addMessage.run(`${s.id}-u`, s.id, "user", seq++, s.created, s.created, JSON.stringify({ content: [{ type: "text", text: PRIVATE.text }] }));
      for (const [created, completed] of s.messages ?? []) {
        const data = { time: { created, completed }, agent: s.role, content: [{ type: "text", text: PRIVATE.text }], cost: 0, tokens: { input: 0, output: 0 } };
        addMessage.run(`${s.id}-a${seq}`, s.id, "assistant", seq++, created, completed, JSON.stringify(data));
      }
    }
  } finally {
    db.close();
  }
}

/** `count` sessions of one role and model line, an hour apart from `start`. */
export function series(prefix: string, role: string, start: number, count: number, fields: (i: number, created: number) => Partial<FixtureSession>): FixtureSession[] {
  return Array.from({ length: count }, (_, k) => {
    const created = start + k * 60 * MINUTE;
    return { id: `${prefix}${k + 1}`, role, created, ...fields(k + 1, created) };
  });
}

/** The sessions the tests and the planning guide's example read; the tests name what each role holds. */
export function standardSessions(): FixtureSession[] {
  const writer = series("w", "plan-writer", DEC, 5, (i, created) => ({ model: "claude-fable-5-2", variant: "high", input: 100 * i, output: 10 * i, reasoning: 5 * i, cacheRead: 1000 * i, cost: 0.1 * i, messages: [[created, created + i * MINUTE]] }));
  const flat =
    (cost: number, variant: string, model = "claude-sonnet-5-5") =>
    () => ({ model, variant, input: 1000, cost });
  const parentStart = Date.UTC(2026, 11, 12, 9, 55);
  const at = (h: number, m: number): number => Date.UTC(2026, 11, 12, h, m);
  return [
    ...writer,
    ...series("r", "plan-reviewer", DEC, 2, () => ({ provider: "openai", model: "gpt-6.3-astra", variant: "high", input: 500, cost: 0.5 })),
    ...series("b", "build", DEC, 3, () => ({ model: "claude-opus-5-5", variant: "high", input: 700, cost: 0.7 })),
    ...series("sa", "plan-scout", NOV, 5, flat(1.0, "xhigh")),
    ...series("sb", "plan-scout", DEC, 5, flat(1.0, "high")),
    ...series("la", "plan-loop", NOV, 5, flat(1.0, "high", "claude-opus-5-5")),
    ...series("lb", "plan-loop", DEC, 5, flat(1.2, "high", "claude-opus-5-5")),
    ...series("ra", "plan-result-reviewer", NOV, 5, flat(1.0, "high", "gpt-6.3-astra")),
    ...series("rb", "plan-result-reviewer", DEC, 5, flat(1.1, "high", "gpt-6.3-astra")),
    { id: "p1", role: "plan-builder", created: parentStart, model: "claude-opus-5-5", variant: "high", input: 900, cost: 0.9, messages: [[parentStart, at(11, 10)]] },
    { id: "c1", parent: "p1", role: "plan-builder", created: at(10, 0), model: "claude-opus-5-5", variant: "high", input: 100, cost: 0.1, messages: [[at(10, 0), at(10, 30)]] },
    { id: "c2", parent: "p1", role: "plan-builder", created: at(10, 10), model: "claude-opus-5-5", variant: "high", input: 100, cost: 0.1, messages: [[at(10, 10), at(10, 20)]] },
    { id: "c3", parent: "p1", role: "plan-builder", created: at(11, 0), model: "claude-opus-5-5", variant: "high", input: 100, cost: 0.1, messages: [[at(11, 0), at(11, 5)]] },
    { id: "o1", role: "other-role", project: "prj_other", created: DEC, model: "claude-haiku-5-5", input: 10, cost: 0.01 },
  ];
}

if (import.meta.main) {
  const path = process.argv[2];
  if (path === undefined) {
    process.stderr.write("Usage: bun scripts/cost-report/fixture.ts <new database path>\n");
    process.exit(2);
  }
  writeDatabase(path, standardSessions());
}
