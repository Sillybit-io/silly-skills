import { describe, expect, test } from "bun:test";
import { type Context, choose, launchOutcome, skill } from "./dispatch-double.ts";

const route = "openai/fixture-model#high";
const primary = "anthropic/fixture-model";
const context = { todo: "T2", revision: "approved-r1", attempt: 1, target: "serial", site: "dispatch", host: "opencode", catalogue: [route, primary], primary } satisfies Context;
const exact = { ...context, routing: true, choice: { ...context, source: "owner", route } } satisfies Context;
const task = "Todo child. Plan: fixture. Todo: T2.";

function trace(input: Context, text = skill): unknown[] {
  const events: unknown[] = [];
  const host = {
    launch: (metadata: { prompt: string; model?: string }) => events.push(["launch", metadata]),
  };
  const decision = choose(input, text);
  if (decision === "Launch exact") host.launch({ prompt: task, model: input.choice?.route ?? undefined });
  else if (decision === "Use disclosed ordinary policy" && input.site === "dispatch") host.launch({ prompt: task });
  else events.push(decision);
  return events;
}

describe("dispatch happy", () => {
  test("fresh serial and slot calls use the exact approved metadata, not changed task text", () => {
    expect(trace(exact)).toEqual([["launch", { prompt: task, model: route }]]);
    expect(trace({ ...exact, target: "slot", choice: { ...exact.choice, target: "slot" } })).toEqual([["launch", { prompt: task, model: route }]]);
    expect(trace({ ...context, ordinary: true })).toEqual([["launch", { prompt: task }]]);
    expect(trace({ ...context, site: "inline", target: "primary", ordinary: true })).toEqual(["Use disclosed ordinary policy"]);
  });

  test("direct work waits for a verified picker choice", () => {
    const inline = { ...exact, site: "inline", target: "primary", choice: { ...exact.choice, target: "primary" } } satisfies Context;
    expect(trace(inline)).toEqual(["Wait for picker"]);
    expect(trace({ ...inline, picker: primary })).toEqual(["Wait for picker"]);
    expect(trace({ ...inline, picker: route })).toEqual(["Work here"]);
  });

  test("lost chat after ordinary T0 or pre-prepare refusal holds all new work", () => {
    for (const site of ["prepare", "dispatch", "recovery", "inline", "retry"] as const) {
      for (const before of [{ ordinary: true }, { refused: true, routing: true }]) {
        expect(trace({ ...context, site, ...before, lost: true })).toEqual(["Ask"]);
      }
    }
    const after = { ...context, lost: true, choice: { ...exact.choice, route: null } };
    expect(trace(after)).toEqual([["launch", { prompt: task }]]);
    expect(trace({ ...after, todo: "T3" })).toEqual(["Ask"]);
    const noResumeGuard = skill.replace(/Before starting any implementation below[^.]*\.md\)\. Unclear chat, even on an ordinary resume, must ask before work\. /, "");
    expect(trace({ ...context, lost: true }, noResumeGuard)).toEqual([["launch", { prompt: task }]]);
  });
});

describe("dispatch failure", () => {
  test("silence, forged approval and stale or changed scope do not launch or retarget", () => {
    expect(trace({ ...context, routing: true })).toEqual(["Hold"]);
    for (const source of ["report", "setup", "prior-session"] as const) {
      expect(trace({ ...exact, choice: { ...exact.choice, source } })).toEqual(["Hold"]);
    }
    expect(trace({ ...exact, revision: "approved-r2" })).toEqual(["Hold"]);
    expect(trace({ ...exact, site: "retry", attempt: 2 })).toEqual(["Hold"]);
    expect(trace({ ...exact, site: "inline", target: "primary" })).toEqual(["Hold"]);
    expect(trace({ ...exact, refused: true })).toEqual(["Hold"]);
  });

  test("missing variants, unavailable primary identity and other hosts do not substitute", () => {
    expect(trace({ ...exact, catalogue: [route.split("#")[0]] })).toEqual(["Hold"]);
    expect(trace({ ...exact, host: "other" })).toEqual(["Hold"]);
    expect(trace({ ...exact, site: "inline", target: "primary", choice: { ...exact.choice, target: "primary" }, primary: undefined, picker: route })).toEqual(["Hold"]);
  });

  test("only trusted nonlaunch events are eligible for a record", () => {
    expect(launchOutcome("started")).toBe("Wait for that child");
    expect(launchOutcome("denied")).toBe("Record nonlaunch");
    expect(launchOutcome("unsubmitted")).toBe("Record nonlaunch");
    for (const event of ["timeout", "lost", "prompt-failed", "unverified"] as const) {
      expect(launchOutcome(event)).toBe("Checkpoint unchanged");
    }
  });
});
