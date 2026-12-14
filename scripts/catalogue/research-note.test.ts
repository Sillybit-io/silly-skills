/**
 * Contract test for the research-note skill: its Output format holds the
 * ledger's five columns and both status words, and its Workflow holds the
 * refused-write rule, so a plan-writer never cites a note this run did not
 * write.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const repo = join(import.meta.dir, "..", "..");
const SKILL = join(repo, "skills", "workflow", "research-note", "SKILL.md");

const LEDGER_COLUMNS = ["Claim", "Link", "Read time", "Handle", "Status"] as const;
const STATUS_WORDS = ["verified", "unverified"] as const;
const REFUSED_WRITE_RULE = "When the write is refused or fails, reply with the `NOT WRITTEN` line and its reason. Leave any existing note at that path as it is, do not try another path, and name no note in the reply.";

/** The text of one `## <heading>` section, up to the next H2 outside a
 * fenced block. */
function section(text: string, heading: string): string {
  const lines = text.split(/\r?\n/);
  const start = lines.indexOf(`## ${heading}`);
  if (start === -1) return "";
  let fence = "";
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const marker = /^(`{3,})/.exec(line)?.[1];
    if (marker !== undefined) {
      if (fence === "") fence = marker;
      else if (marker === fence && line.trim() === fence) fence = "";
      continue;
    }
    if (fence === "" && line.startsWith("## ")) {
      end = i;
      break;
    }
  }
  return lines.slice(start + 1, end).join("\n");
}

/** Returns one line per missing part of the contract; empty when it holds. */
function contractDifferences(text: string): string[] {
  const differences: string[] = [];
  const output = section(text, "Output format");
  const header = output.split("\n").find((line) => line.startsWith("| # |")) ?? "";
  const cells = header
    .split("|")
    .map((cell) => cell.trim())
    .filter((cell) => cell !== "");
  for (const column of LEDGER_COLUMNS) {
    if (!cells.includes(column)) differences.push(`Output format: no ledger column ${column}`);
  }
  for (const word of STATUS_WORDS) {
    if (!new RegExp(`(^|[^a-z])${word}([^a-z]|$)`).test(output)) differences.push(`Output format: no status word ${word}`);
  }
  const workflow = section(text, "Workflow").replace(/\s+/g, " ");
  if (!workflow.includes(REFUSED_WRITE_RULE)) differences.push("Workflow: no refused-write rule");
  return differences;
}

describe("research-note: the ledger and the refused-write rule", () => {
  const text = readFileSync(SKILL, "utf8");

  test("the Output format holds the five ledger columns and both status words, and the Workflow the refused-write rule", () => {
    expect(contractDifferences(text)).toEqual([]);
  });

  test("a copy without the Read time column, the unverified word, or the refused-write rule is reported", () => {
    const noColumn = text.replace("| Read time |", "| Read |");
    expect(noColumn).not.toBe(text);
    expect(contractDifferences(noColumn)).toEqual(["Output format: no ledger column Read time"]);

    const output = section(text, "Output format");
    const noWord = text.replace(output, output.replaceAll("unverified", "unchecked"));
    expect(noWord).not.toBe(text);
    expect(contractDifferences(noWord)).toEqual(["Output format: no status word unverified"]);

    const noRule = text.replace("do not try another path, and name no note in the reply", "and name the note in the reply");
    expect(noRule).not.toBe(text);
    expect(contractDifferences(noRule)).toEqual(["Workflow: no refused-write rule"]);
  });
});
