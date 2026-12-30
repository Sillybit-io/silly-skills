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
  listed?: boolean;
  tools?: boolean;
};

type Facts = {
  date: string;
  harness: string;
  facts: Record<string, boolean | undefined>;
  tier: string;
  metrics: Record<string, number | undefined>;
};

const publicDocs = ["https://models.example.org/standard", "https://models.example.org/premium"];
const routes: Route[] = [
  { id: "example/standard", host: "opencode", publicDoc: publicDocs[0], approved: true, listed: true, tools: true },
  { id: "example/premium", host: "opencode", publicDoc: publicDocs[1], approved: true, listed: true, tools: true },
];

function evidence(standard: Partial<Facts> = {}, premium: Partial<Facts> = {}): Map<string, Facts> {
  const facts = { "allowed-chain": true, context: true, fallback: true, "data-handling": true, fit: true };
  return new Map([
    [publicDocs[0], { date: "2026-12-30", harness: "coding-fixture", facts, tier: "general", metrics: { quality: 8, "comparable-cost": 1, "elapsed-time": 3 }, ...standard }],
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

type Candidate = {
  id: string;
  proof?: Facts;
  notes: string[];
};

const tiers = ["budget", "general", "premium"];
const metric = (candidate: Candidate, name: string) => candidate.proof?.metrics[name];

function narrow(candidates: Candidate[], score: (candidate: Candidate) => number | undefined, strongest: boolean) {
  const values = candidates.map(score);
  if (!values.every((value) => value !== undefined)) return candidates;
  const target = strongest ? Math.max(...values) : Math.min(...values);
  return candidates.filter((candidate) => score(candidate) === target);
}

function matchedQuality(candidates: Candidate[]) {
  const harness = candidates[0]?.proof?.harness;
  return Boolean(harness && candidates.every(({ proof }) => proof?.harness === harness && proof.metrics.quality !== undefined));
}

function strengthMetric(candidates: Candidate[], basis: string) {
  if (basis === "matched quality" && matchedQuality(candidates)) return (candidate: Candidate) => metric(candidate, "quality");
  if (basis === "dated provider positioning") {
    return (candidate: Candidate) => {
      const rank = tiers.indexOf(candidate.proof?.tier ?? "");
      return rank < 0 ? undefined : rank;
    };
  }
  if (basis === "comparable list price") return (candidate: Candidate) => metric(candidate, "list-price");
  return () => undefined;
}

function costMetric(candidates: Candidate[]) {
  return candidates.every((candidate) => metric(candidate, "comparable-cost") !== undefined) ? "comparable-cost" : "list-price";
}

function choose(candidates: Candidate[], preference: string | undefined, ranking: string[]) {
  const premium = candidates.filter(({ proof }) => proof?.tier === "premium");
  const general = candidates.filter(({ proof }) => proof?.tier === "general");
  let ordered = candidates;
  let basis = candidates.length === 1 ? "only surviving route" : "exact ID tie-break";
  if (preference === "cheapest adequate" || (preference === "general tier or stronger" && general.length)) {
    if (preference === "general tier or stronger" && general.length < ordered.length) {
      ordered = general;
      basis = "dated provider positioning";
    }
    for (const step of [costMetric(ordered), "elapsed-time"]) {
      const narrowed = narrow(ordered, (candidate) => metric(candidate, step), false);
      if (narrowed.length < ordered.length) basis = step;
      ordered = narrowed;
    }
  } else {
    if (preference === "strongest premium or strongest available" && premium.length) ordered = premium;
    if (ordered.length < candidates.length) basis = "dated provider positioning";
    for (const step of ranking) {
      const narrowed = narrow(ordered, strengthMetric(ordered, step), true);
      if (narrowed.length < ordered.length) basis = step;
      ordered = narrowed;
    }
  }
  const choice = ordered.toSorted((left, right) => left.id.localeCompare(right.id))[0];
  return { choice, basis, unmetFloor: preference === "strongest premium or strongest available" && !premium.length };
}

function hostFacts(route: Route) {
  return { "allowed-model": route.approved, available: route.listed, tools: route.tools };
}

// The double gets local judgments as inputs and takes the decisions from the shipped tables.
function analyze(text: string, todos: Todo[], passes: string[], allowed: Route[], spy: ReturnType<typeof lookupSpy>, failure?: string) {
  const pending = todos.filter((todo) => /^T[1-9]\d*$/.test(todo.id) && todo.state === "Open" && !passes.includes(todo.id));
  if (new Set(pending.map(({ id }) => id)).size !== pending.length) throw new Error("Ambiguous todo state");
  if (!pending.length) return { rows: [] };
  const difficulty = ruleTable(text, "Difficulty signal");
  const floors = ruleTable(text, "Floor signal");
  const checks = ruleTable(text, "Required check");
  const ranking = ruleTable(text, "Strength evidence order").map(([, basis]) => basis);
  const targets = new Map(ruleTable(text, "Choice target"));
  const choices = allowed.filter((route) => route.host === "opencode");
  const publicChoices = choices.filter((route) => {
    const facts: Facts["facts"] = hostFacts(route);
    return !checks.some(([key, action]) => action === "require confirmation" && key in facts && facts[key] !== true);
  });
  const found = publicChoices.length ? spy.lookup([...new Set(publicChoices.map((route) => route.publicDoc))]) : new Map<string, Facts>();
  const rows = pending.map((todo) => {
    const signal = difficulty.findLast(([tag]) => todo.signals.includes(tag));
    if (!signal) throw new Error(`No difficulty rule for ${todo.id}`);
    const [reason, level] = signal;
    const risks = level === "exceptional" ? [...(todo.risks ?? []), "exceptional-reasoning"] : (todo.risks ?? []);
    const floor = floors.find(([tag]) => risks.includes(tag))?.[1];
    const excluded: { route: string; fact: string }[] = [];
    const eligible = choices.flatMap((route) => {
      const proof = found.get(route.publicDoc);
      const facts: Facts["facts"] = { ...(proof?.date ? proof.facts : {}), ...hostFacts(route) };
      const failed = checks.find(([key, action]) => (action === "require confirmation" && facts[key] !== true) || (action === "exclude if known bad" && facts[key] === false));
      if (failed) {
        excluded.push({ route: route.id, fact: failed[0] });
        return [];
      }
      const notes = checks.filter(([key, action]) => !["quality", "cost", "timing"].includes(key) && action !== "require confirmation" && facts[key] === undefined).map(([key]) => `${key} not verified`);
      return [{ id: route.id, proof: proof?.date ? proof : undefined, notes }];
    });
    const { choice, basis, unmetFloor } = choose(eligible, targets.get(floor ? "premium floor" : level), ranking);
    const notes = choice?.notes ?? [];
    const cost = costMetric(eligible);
    const comparisons = {
      quality: matchedQuality(eligible),
      cost: eligible.every((candidate) => metric(candidate, cost) !== undefined),
      timing: eligible.every((candidate) => metric(candidate, "elapsed-time") !== undefined),
    };
    for (const [key, verified] of Object.entries(comparisons)) if (!verified && checks.some(([fact]) => fact === key)) notes.push(`${key} not verified`);
    if (unmetFloor && choice) notes.push("premium floor not met by available evidence");
    const blocked = excluded[0];
    const unblock = blocked ? `${blocked.route}: resolve ${blocked.fact}` : "supply an allowed host-listed ID with tools";
    return { id: todo.id, level, reason, floor, route: choice?.id ?? "abstain", choiceReason: choice ? basis : unblock, notes, excluded };
  });
  return { rows, reassessment: ruleTable(text, "Failure signal").find(([tag]) => tag === failure)?.[1] };
}

const mechanical: Todo = { id: "T1", state: "Open", signals: ["mechanical"] };
const permission = { ...mechanical, risks: ["permission-change"] };

test("the reported OpenCode shortlist yields advice for all four todos", () => {
  // Exact IDs from the run; tiers and prices below are synthetic test inputs.
  const shortlist = [
    ["anthropic/claude-haiku-5-5", "budget", 1],
    ["openai/gpt-6.2-sol#high", "general", 2],
    ["openai/gpt-6.3-astra#high", "premium", 6],
    ["anthropic/claude-fable-5-2#high", "premium", 5],
    ["anthropic/claude-sonnet-5-6#high", "general", 3],
    ["anthropic/claude-opus-5-6#high", "premium", 5],
  ] as const;
  const allowed = shortlist.map(([id], index) => ({
    id,
    host: "opencode",
    approved: true,
    listed: true,
    tools: true,
    publicDoc: `https://models.example.org/fixture-${index}`,
  }));
  const sources = new Map(
    shortlist.map(([, tier, price], index): [string, Facts] => [
      allowed[index].publicDoc,
      {
        date: "2026-12-30",
        harness: "",
        facts: {},
        tier,
        metrics: { "list-price": price },
      },
    ]),
  );
  const todos: Todo[] = [
    { ...mechanical, id: "T2" },
    { ...permission, id: "T3" },
    { ...mechanical, id: "T4", signals: ["known-pattern"] },
    { ...mechanical, id: "T5", signals: ["interacting-changes"] },
  ];
  const rows = analyze(skill, todos, [], allowed, lookupSpy(sources)).rows;
  expect(rows.map(({ level, floor }) => [level, floor])).toEqual([
    ["simple", undefined],
    ["simple", "premium"],
    ["normal", undefined],
    ["complex", undefined],
  ]);
  expect(rows.map(({ route }) => route)).toEqual([allowed[0].id, allowed[2].id, allowed[1].id, allowed[2].id]);
  const listedPrice = new Map(shortlist.map(([id, , price]): [string, number] => [id, price]));
  const simplePrice = listedPrice.get(rows[0].route);
  const floorPrice = listedPrice.get(rows[1].route);
  if (simplePrice === undefined || floorPrice === undefined) throw new Error("Missing fixture price for a suggested route");
  expect(simplePrice).toBeLessThan(floorPrice);
  expect(rows.every(({ choiceReason }) => choiceReason.length > 0)).toBe(true);
  for (const { notes } of rows) {
    expect(notes).toEqual(["allowed-chain not verified", "context not verified", "fallback not verified", "data-handling not verified", "fit not verified", "quality not verified", "timing not verified"]);
  }
  const oldGate = skill.replace("| allowed-chain | exclude if known bad |", "| allowed-chain | require confirmation |");
  expect(analyze(oldGate, todos, [], allowed, lookupSpy(sources)).rows.map(({ route }) => route)).toEqual(Array(4).fill("abstain"));
});

function checkPermissionFloor(text: string) {
  expect(analyze(text, [permission], [], routes, lookupSpy()).rows).toMatchObject([{ id: "T1", level: "simple", reason: "mechanical", floor: "premium", route: "example/premium" }]);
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
    expect(report.rows).toMatchObject([
      { id: "T1", level: "simple", reason: "mechanical", floor: undefined, route: "example/standard" },
      { id: "T2", level: "normal", reason: "known-pattern", floor: undefined, route: "example/standard" },
      { id: "T3", level: "complex", reason: "interacting-changes", floor: undefined, route: "example/premium" },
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

  test("simple work uses comparable cost, then time, without paying for unused strength", () => {
    const compare = (premium: Facts["metrics"]) => analyze(skill, [mechanical], [], routes, lookupSpy(evidence({}, { metrics: premium }))).rows[0].route;
    expect(compare({ quality: 9, "comparable-cost": 2, "elapsed-time": 4 })).toBe("example/standard");
    expect(compare({ quality: 8, "comparable-cost": 2, "elapsed-time": 2 })).toBe("example/standard");
    expect(compare({ quality: 8, "comparable-cost": 1, "elapsed-time": 2 })).toBe("example/premium");
  });

  test("complex work uses matched quality ahead of provider positioning", () => {
    const todo = { ...mechanical, signals: ["interacting-changes"] };
    const standard = { quality: 9, "comparable-cost": 1 };
    const [row] = analyze(skill, [todo], [], routes, lookupSpy(evidence({ metrics: standard }))).rows;
    expect(row).toMatchObject({ route: "example/standard", choiceReason: "matched quality" });
  });
});

describe("advice failure", () => {
  test("removing the permission rule fails the same permission fixture", () => {
    const row = "| permission-change | premium |";
    expect(skill).toContain(row);
    expect(() => checkPermissionFloor(skill.replace(row, ""))).toThrow();
  });

  test("missing or noncomparable evidence yields advice with notes, not an invented ranking", () => {
    const cases = [
      { sources: new Map<string, Facts>(), route: "example/premium", basis: "exact ID tie-break", note: "quality not verified" },
      { sources: evidence({}, { harness: "different-harness" }), route: "example/standard", basis: "comparable-cost", note: "quality not verified" },
      { sources: evidence({}, { metrics: { "comparable-cost": 0 } }), route: "example/premium", basis: "comparable-cost", note: "timing not verified" },
      { sources: evidence({}, { metrics: { quality: 8, "elapsed-time": 1 } }), route: "example/premium", basis: "elapsed-time", note: "cost not verified" },
    ];
    for (const { sources, route, basis, note } of cases) {
      const spy = lookupSpy(sources);
      expect(analyze(skill, [mechanical], [], routes, spy).rows[0]).toMatchObject({ level: "simple", route, choiceReason: basis, notes: expect.arrayContaining([note]) });
      expect(spy.trace).toEqual(["public pass", ...publicDocs.flatMap((url) => [`open signed out ${url}`, `close ${url}`])]);
    }
  });

  test.each(["fallback", "data-handling", "fit", "quality", "cost", "timing"])("known bad %s is excluded before ranking, but unknown stays advisory", (key) => {
    const metrics = {
      quality: key === "quality" ? undefined : 8,
      "comparable-cost": key === "cost" ? undefined : 2,
      "elapsed-time": key === "timing" ? undefined : 2,
    };
    const regular = { tier: "premium", facts: { [key]: true }, metrics };
    const assess = (value: boolean | undefined) => {
      const sources = evidence(regular, { facts: { [key]: value }, metrics });
      return analyze(skill, [permission], [], routes, lookupSpy(sources)).rows[0];
    };
    expect(assess(false)).toMatchObject({
      floor: "premium",
      route: "example/standard",
      choiceReason: "only surviving route",
      excluded: [{ route: "example/premium", fact: key }],
    });
    expect(assess(undefined)).toMatchObject({
      floor: "premium",
      route: "example/premium",
      choiceReason: "exact ID tie-break",
      excluded: [],
      notes: expect.arrayContaining([`${key} not verified`]),
    });
  });

  test("each exclusion rejects a bad route even under the floor, and deleting the rule fails that case", () => {
    const cases = [
      ["allowed-model", { approved: false }, {}],
      ["available", { listed: false }, {}],
      ["tools", { tools: false }, {}],
      ["allowed-chain", {}, { "allowed-chain": false }],
      ["context", {}, { context: false }],
    ] as const;
    for (const [key, overrides, facts] of cases) {
      const premium = { ...routes[1], ...overrides };
      const sources = evidence({}, { facts });
      const check = (text: string) => {
        expect(analyze(text, [permission], [], [routes[0], premium], lookupSpy(sources)).rows[0]).toMatchObject({
          route: "example/standard",
          notes: expect.arrayContaining(["premium floor not met by available evidence"]),
          excluded: [{ route: premium.id, fact: key }],
        });
      };
      check(skill);
      expect(() => check(skill.replace(new RegExp(`^ *\\| ${key} \\| .+\\n`, "m"), ""))).toThrow();
    }
  });

  test("abstains only when there is no survivor and names an unblock", () => {
    const [blocked] = analyze(skill, [mechanical], [], [{ ...routes[0], tools: undefined }], lookupSpy()).rows;
    expect(blocked).toMatchObject({ route: "abstain", choiceReason: "example/standard: resolve tools" });
    const [empty] = analyze(skill, [mechanical], [], [], lookupSpy()).rows;
    expect(empty).toMatchObject({ route: "abstain", choiceReason: "supply an allowed host-listed ID with tools" });
  });

  test("price alone suggests a route but cannot meet a premium floor", () => {
    const sources = evidence({ tier: "", metrics: { "list-price": 1 } }, { tier: "", metrics: { "list-price": 2 } });
    const [row] = analyze(skill, [permission], [], routes, lookupSpy(sources)).rows;
    expect(row).toMatchObject({ route: "example/premium", choiceReason: "comparable list price", notes: expect.arrayContaining(["premium floor not met by available evidence"]) });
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
