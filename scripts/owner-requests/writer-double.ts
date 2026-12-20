/**
 * A writer double for step 1 of plan-writer: how it sizes a fix request. It
 * judges only which conditions hold and which files the fix needs; the
 * conditions, the consent rule with plan-builder's handoff sentence, and the
 * `trivial: <reason>` reply all come from the skill texts.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fill, handoffSentence, span, workflowSteps } from "./coordinator-double.ts";

export const WRITER_PATH = join(import.meta.dir, "..", "..", "skills/planning/plan-writer/SKILL.md");

export function writerText(): string {
  return readFileSync(WRITER_PATH, "utf8");
}

export const WRITER_LICENSES = {
  size: "A request to fix existing behavior is `trivial` when none of these holds: ",
  consent: "A request that carries the sentence ",
} as const;

/** The size conditions of step 1, in its order; empty without the size rule. */
export function writerConditions(writer: string): string[] {
  const step = workflowSteps(writer).get(1) ?? "";
  const start = step.indexOf(WRITER_LICENSES.size);
  if (start < 0) return [];
  const rest = step.slice(start + WRITER_LICENSES.size.length);
  return rest.slice(0, rest.indexOf(". ")).split("; ");
}

export type FixRequest = { files: string[]; conditions?: string[]; sentence?: string };

export type Sizing = { tier: "trivial" | "standard"; reply: string | null };

/** Sizes one fix request by step 1 of `writer`; `builder` supplies the handoff sentence. */
export function sizeFix(writer: string, builder: string, request: FixRequest): Sizing {
  const step = workflowSteps(writer).get(1) ?? "";
  const sentence = handoffSentence(builder);
  const consented = sentence !== null && request.sentence === sentence && step.includes(`${WRITER_LICENSES.consent}"${sentence}" is planned whatever its size`);
  if (consented) return { tier: "standard", reply: null };
  const conditions = writerConditions(writer);
  if (conditions.length === 0) return { tier: "standard", reply: null };
  const held = (request.conditions ?? []).filter((c) => conditions.includes(c));
  const count = conditions.find((c) => c.startsWith("more than five files outside tests and docs"));
  const outside = request.files.filter((f) => !/(^|\/)(tests?|docs)\/|\.test\.|\.md$/.test(f));
  if (count !== undefined && outside.length > 5) held.push(count);
  if (held.length > 0) return { tier: "standard", reply: null };
  const template = span(step, "trivial: ");
  const reason = `a fix that meets no size condition, ${outside.length} file${outside.length === 1 ? "" : "s"}`;
  return { tier: "trivial", reply: template ? fill(template, { reason }) : null };
}
