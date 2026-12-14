/**
 * Contract test for ai-audit's opt-in effort audit: step 2 and step 7 each
 * hold their opt-in sentence, the guardrail on judging models holds its
 * effort exception, and the reference file they point to exists. Without the
 * request, an audit fetches and judges as before.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const repo = join(import.meta.dir, "..", "..");
const BASE = join(repo, "skills", "ai-health", "ai-audit");
const SKILL = join(BASE, "SKILL.md");
const REFERENCE = join(BASE, "references", "effort-audit.md");

const STEP_2_OPT_IN =
  "(d) Effort audit, opt-in: only when the request asks for an effort or model-choice audit, read [references/effort-audit.md](references/effort-audit.md). For each pinned model line, fetch the vendor's effort guidance and one independent benchmark page, optionally run the cost report with `--plans`, and record all of it in the Sources block. Without that request, skip (d) and fetch nothing more.";
const STEP_7_OPT_IN =
  "(e) Effort, opt-in: only when step 2 ran part (d), judge whether the pinned effort is above what those sources support, as [references/effort-audit.md](references/effort-audit.md) says. A finding is `minor` unless a vendor page calls the level unsupported. Without that request, judge as above and nothing more.";
const GUARDRAIL = "- NEVER judge a model from memory. Judge it only from the catalogue and vendor pages fetched in this run. For the effort judgment only, the effort guidance and benchmark pages fetched in step 2 (d) and the cost report's rows count as evidence too.";
const NO_DIRECT_READ = "- NEVER read a plan file or session data directly. An effort audit sees them only through the cost report's rows.";

/** The text of one numbered workflow step, up to the next numbered step. */
function step(text: string, n: number): string {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith(`${n}. `));
  if (start === -1) return "";
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^(\d+\. |#)/.test(lines[i] ?? "")) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join("\n");
}

/** Returns one line per missing part of the contract; empty when it holds. */
function contractDifferences(text: string): string[] {
  const differences: string[] = [];
  if (!step(text, 2).includes(STEP_2_OPT_IN)) differences.push("step 2: no opt-in effort sentence");
  if (!step(text, 7).includes(STEP_7_OPT_IN)) differences.push("step 7: no opt-in effort sentence");
  const lines = text.split(/\r?\n/);
  if (!lines.includes(GUARDRAIL)) differences.push("Guardrails: no effort exception on judging models");
  if (!lines.includes(NO_DIRECT_READ)) differences.push("Guardrails: no rule against reading plans or session data directly");
  return differences;
}

describe("ai-audit effort audit contract", () => {
  const text = readFileSync(SKILL, "utf8");

  test("SKILL.md holds both opt-in sentences and the guardrail's effort exception", () => {
    expect(contractDifferences(text)).toEqual([]);
  });

  test("the reference both steps point to exists", () => {
    expect(existsSync(REFERENCE)).toBe(true);
  });

  test("a copy without the step 2 sentence is reported", () => {
    expect(contractDifferences(text.replace(STEP_2_OPT_IN, ""))).toEqual(["step 2: no opt-in effort sentence"]);
  });

  test("a copy with the step 7 sentence moved into step 2 is reported", () => {
    const moved = text.replace(`\n   - ${STEP_7_OPT_IN}`, "").replace(STEP_2_OPT_IN, `${STEP_2_OPT_IN} ${STEP_7_OPT_IN}`);
    expect(contractDifferences(moved)).toEqual(["step 7: no opt-in effort sentence"]);
  });

  test("a copy whose guardrail drops the effort exception is reported", () => {
    const narrowed = text.replace(GUARDRAIL, "- NEVER judge a model from memory. Judge it only from the catalogue and vendor pages fetched in this run.");
    expect(contractDifferences(narrowed)).toEqual(["Guardrails: no effort exception on judging models"]);
  });

  test("the reference pins no price or benchmark figure", () => {
    const reference = readFileSync(REFERENCE, "utf8");
    expect(reference).not.toMatch(/\$\s?\d/);
    expect(reference).not.toMatch(/\d+(\.\d+)?\s?%/);
  });
});
