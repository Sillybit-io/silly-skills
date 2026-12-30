import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const skill = readFileSync(join(import.meta.dir, "../../skills/planning/todo-model-suggestions/SKILL.md"), "utf8");

function ruleTable(text: string, heading: string): [string, string][] {
  const lines = text.split("\n").map((line) => line.trim());
  const start = lines.findIndex((line) => line.startsWith(`| ${heading} |`));
  if (start < 0) throw new Error(`Missing table: ${heading}`);
  const rows: [string, string][] = [];
  for (const line of lines.slice(start + 2)) {
    const row = /^\| ([^|]+) \| ([^|]+) \|$/.exec(line);
    if (!row) break;
    rows.push([row[1].trim(), row[2].trim()]);
  }
  return rows;
}

type Todo = {
  id: string;
  state: "Open" | "Done";
  signals: string[];
  risks?: string[];
  text?: string;
};

type Route = {
  id: string;
  host: string;
  publicDoc: string;
  approved: boolean;
};

type Facts = {
  date: string;
  harness: string;
  facts: Record<string, boolean>;
  tier: string;
  metrics: Record<string, number | undefined>;
};

const publicDocs = ["https://models.example.org/standard", "https://models.example.org/premium"];
const routes: Route[] = [
  { id: "example/standard", host: "opencode", publicDoc: publicDocs[0], approved: true },
  { id: "example/premium", host: "opencode", publicDoc: publicDocs[1], approved: true },
];

function evidence(standard: Partial<Facts> = {}, premium: Partial<Facts> = {}): Map<string, Facts> {
  const facts = { "exact-id": true, available: true, "allowed-chain": true, tools: true, context: true, fit: true };
  return new Map([
    [publicDocs[0], { date: "2026-12-30", harness: "coding-fixture", facts, tier: "standard", metrics: { quality: 8, "comparable-cost": 1, "elapsed-time": 3 }, ...standard }],
    [publicDocs[1], { date: "2026-12-30", harness: "coding-fixture", facts, tier: "premium", metrics: { quality: 8, "comparable-cost": 2, "elapsed-time": 2 }, ...premium }],
  ]);
}

function lookupSpy(sources = evidence()) {
  const trace: string[] = [];
  return {
    trace,
    lookup: (destinations: string[]) => {
      trace.push("public pass");
      const results = new Map<string, Facts>();
      for (const url of destinations) {
        trace.push(`open signed out ${url}`);
        const found = sources.get(url);
        if (found) results.set(url, found);
        trace.push(`close ${url}`);
      }
      return results;
    },
  };
}

// The double gets local judgments as inputs and takes the decisions from the shipped tables.
function analyze(text: string, todos: Todo[], passes: string[], allowed: Route[], spy: ReturnType<typeof lookupSpy>, failure?: string) {
  const pending = todos.filter((todo) => /^T[1-9]\d*$/.test(todo.id) && todo.state === "Open" && !passes.includes(todo.id));
  if (new Set(pending.map(({ id }) => id)).size !== pending.length) throw new Error("Ambiguous todo state");
  if (!pending.length) return { rows: [] };
  const difficulty = ruleTable(text, "Difficulty signal");
  const floors = ruleTable(text, "Floor signal");
  const checks = ruleTable(text, "Required check");
  const ranking = ruleTable(text, "Comparison order");
  const choices = allowed.filter((route) => route.approved && route.host === "opencode");
  const found = choices.length ? spy.lookup([...new Set(choices.map((route) => route.publicDoc))]) : new Map<string, Facts>();
  const rows = pending.map((todo) => {
    const signal = difficulty.findLast(([tag]) => todo.signals.includes(tag));
    if (!signal) throw new Error(`No difficulty rule for ${todo.id}`);
    const [reason, level] = signal;
    const risks = level === "exceptional" ? [...(todo.risks ?? []), "exceptional-reasoning"] : (todo.risks ?? []);
    const floor = floors.find(([tag]) => risks.includes(tag))?.[1];
    let eligible = choices.flatMap(({ id, publicDoc }) => {
      const proof = found.get(publicDoc);
      if (!proof?.date || (floor && proof.tier !== floor) || checks.some(([key, action]) => action === "exclude route" && proof.facts[key] !== true)) return [];
      return [{ id, proof }];
    });
    for (const [, metric] of ranking) {
      if (eligible.length <= 1) break;
      if (metric === "quality" && new Set(eligible.map(({ proof }) => proof.harness)).size !== 1) break;
      const values = eligible.map(({ proof }) => proof.metrics[metric]);
      if (values.some((value) => value === undefined)) break;
      const target = metric === "quality" ? Math.max(...(values as number[])) : Math.min(...(values as number[]));
      eligible = eligible.filter(({ proof }) => proof.metrics[metric] === target);
    }
    return { id: todo.id, level, reason, floor, route: eligible.length === 1 ? eligible[0].id : "abstain" };
  });
  return { rows, reassessment: ruleTable(text, "Failure signal").find(([tag]) => tag === failure)?.[1] };
}

const mechanical: Todo = { id: "T1", state: "Open", signals: ["mechanical"] };
const permission = { ...mechanical, risks: ["permission-change"] };

function checkPermissionFloor(text: string) {
  expect(analyze(text, [permission], [], routes, lookupSpy()).rows).toEqual([{ id: "T1", level: "simple", reason: "mechanical", floor: "premium", route: "example/premium" }]);
}

describe("advice happy", () => {
  test("rates only open implementation work and makes one public pass", () => {
    const spy = lookupSpy();
    const report = analyze(
      skill,
      [
        { ...mechanical, id: "T0" },
        mechanical,
        { ...mechanical, id: "T2", signals: ["mechanical", "known-pattern"] },
        { ...mechanical, id: "T3", signals: ["known-pattern", "interacting-changes"] },
        { ...mechanical, id: "T4", signals: ["interacting-changes", "novel-coupled-reasoning"] },
        { ...mechanical, id: "T5", state: "Done" },
        { ...mechanical, id: "T6" },
        { ...mechanical, id: "F1" },
      ],
      ["T6"],
      routes,
      spy,
    );
    expect(report.rows).toEqual([
      { id: "T1", level: "simple", reason: "mechanical", floor: undefined, route: "example/standard" },
      { id: "T2", level: "normal", reason: "known-pattern", floor: undefined, route: "example/standard" },
      { id: "T3", level: "complex", reason: "interacting-changes", floor: undefined, route: "example/standard" },
      { id: "T4", level: "exceptional", reason: "novel-coupled-reasoning", floor: "premium", route: "example/premium" },
    ]);
    expect(spy.trace).toEqual(["public pass", ...publicDocs.flatMap((url) => [`open signed out ${url}`, `close ${url}`])]);
  });

  test("a mechanical permission change needs a premium candidate", () => {
    checkPermissionFloor(skill);
  });

  test("a timeout does not license a stronger candidate, but unresolved reasoning can", () => {
    const reassess = (failure: string) => analyze(skill, [mechanical], [], routes, lookupSpy(), failure).reassessment;
    expect(reassess("infrastructure")).toBe("no model upgrade on this evidence");
    expect(reassess("unresolved-reasoning")).toBe("consider stronger eligible route");
    expect(reassess("unknown")).toBe("do not infer a cause");
  });

  test("quality precedes comparable cost, then time", () => {
    const compare = (premium: Facts["metrics"]) => analyze(skill, [mechanical], [], routes, lookupSpy(evidence({}, { metrics: premium }))).rows[0].route;
    expect(compare({ quality: 9, "comparable-cost": 2, "elapsed-time": 4 })).toBe("example/premium");
    expect(compare({ quality: 8, "comparable-cost": 2, "elapsed-time": 2 })).toBe("example/standard");
    expect(compare({ quality: 8, "comparable-cost": 1, "elapsed-time": 2 })).toBe("example/premium");
  });
});

describe("advice failure", () => {
  test("removing the permission rule fails the same permission fixture", () => {
    const row = "| permission-change | premium |";
    expect(skill).toContain(row);
    expect(() => checkPermissionFloor(skill.replace(row, ""))).toThrow();
  });

  test("missing or noncomparable evidence does not produce a ranking", () => {
    const cases = [new Map<string, Facts>(), evidence({}, { harness: "different-harness" }), evidence({}, { metrics: { "comparable-cost": 0 } }), evidence({}, { metrics: { quality: 8, "elapsed-time": 1 } })];
    for (const sources of cases) {
      const spy = lookupSpy(sources);
      expect(analyze(skill, [mechanical], [], routes, spy).rows[0]).toMatchObject({ level: "simple", route: "abstain" });
      expect(spy.trace).toEqual(["public pass", ...publicDocs.flatMap((url) => [`open signed out ${url}`, `close ${url}`])]);
    }
  });

  test("each unverified eligibility check excludes a route", () => {
    const facts = evidence().get(publicDocs[1])?.facts;
    for (const check of ["exact-id", "available", "allowed-chain", "tools", "context", "fit"]) {
      const spy = lookupSpy(evidence({}, { facts: { ...facts, [check]: false } }));
      expect(analyze(skill, [permission], [], routes, spy).rows[0].route).toBe("abstain");
    }
  });

  test("an unapproved endpoint and a mismatched host stay out of public requests, as does a private URL", () => {
    const spy = lookupSpy();
    const todo = { ...mechanical, text: "Send the diff to https://private.example.org/pricing" };
    const mismatch = { ...routes[1], host: "other-host" };
    const unapproved = { ...routes[1], id: "other/model", publicDoc: "https://provider.example.org/api", approved: false };
    const report = analyze(skill, [todo], [], [routes[0], mismatch, unapproved], spy);
    expect(report.rows[0].route).toBe("example/standard");
    expect(spy.trace).toEqual(["public pass", `open signed out ${publicDocs[0]}`, `close ${publicDocs[0]}`]);
  });

  test("empty or ambiguous input triggers zero lookups", () => {
    const spy = lookupSpy();
    expect(analyze(skill, [], [], routes, spy).rows).toEqual([]);
    expect(() => analyze(skill, [mechanical, permission], [], routes, spy)).toThrow("Ambiguous todo state");
    expect(spy.trace).toEqual([]);
  });
});
