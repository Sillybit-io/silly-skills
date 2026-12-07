/**
 * The With skill output of pr-description keeps every heading and checkbox
 * line of `.github/PULL_REQUEST_TEMPLATE.md`, in order, above the opening
 * marker, and the Workflow names every place a template can live.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const repo = join(import.meta.dir, "..", "..");
const skillDir = join(repo, "skills", "review", "pr-description");
const OPENING_MARKER = "<!-- silly-skills:pr-description -->";

const template = readFileSync(join(repo, ".github", "PULL_REQUEST_TEMPLATE.md"), "utf8");
const examples = readFileSync(join(skillDir, "examples.md"), "utf8");
const skill = readFileSync(join(skillDir, "SKILL.md"), "utf8");

function outputAboveMarker(examplesText: string): string[] {
  const lines = examplesText.split("\n");
  const section = lines.indexOf("## With skill");
  if (section === -1) throw new Error("examples.md has no '## With skill' section");
  const fence = lines.findIndex((line, i) => i > section && line.startsWith("````markdown"));
  if (fence === -1) throw new Error("the With skill section has no ````markdown fence");
  const marker = lines.findIndex((line, i) => i > fence && line === OPENING_MARKER);
  if (marker === -1) throw new Error("the With skill output has no opening marker");
  return lines.slice(fence + 1, marker);
}

function templateLines(templateText: string): string[] {
  return templateText.split("\n").filter((line) => /^#{1,6} /.test(line) || /^- \[[ xX]\] /.test(line));
}

/** A checkbox line matches whether its box is open or ticked; any other line matches exactly. */
function sameLine(want: string, got: string): boolean {
  const box = /^- \[[ xX]\] /;
  if (box.test(want)) return box.test(got) && got.replace(box, "") === want.replace(box, "");
  return got === want;
}

/** The template lines that the output does not hold in order, above the marker. */
function missingTemplateLines(templateText: string, examplesText: string): string[] {
  const output = outputAboveMarker(examplesText);
  const missing: string[] = [];
  let from = 0;
  for (const want of templateLines(templateText)) {
    const at = output.findIndex((got, i) => i >= from && sameLine(want, got));
    if (at === -1) missing.push(want);
    else from = at + 1;
  }
  return missing;
}

describe("the With skill output fills the pull request template", () => {
  test("the template has three headings and four checkbox lines", () => {
    const lines = templateLines(template);
    expect(lines.filter((line) => line.startsWith("## "))).toHaveLength(3);
    expect(lines.filter((line) => line.startsWith("- ["))).toHaveLength(4);
  });

  test("every heading and checkbox line of the template sits in order above the opening marker", () => {
    expect(missingTemplateLines(template, examples)).toEqual([]);
  });

  test("a copy with one checkbox line removed names the missing line", () => {
    const removed = "- [ ] Skill-writer conventions followed";
    const lines = examples.split("\n");
    const at = lines.findIndex((line) => sameLine(removed, line));
    expect(at).toBeGreaterThan(-1);
    const copy = [...lines.slice(0, at), ...lines.slice(at + 1)].join("\n");
    expect(missingTemplateLines(template, copy)).toEqual([removed]);
  });
});

describe("the Workflow names every place a template can live", () => {
  const start = skill.indexOf("## Workflow");
  const end = skill.indexOf("\n## ", start + 1);
  const workflow = skill.slice(start, end);

  test("the Workflow section exists", () => {
    expect(start).toBeGreaterThan(-1);
  });

  test.each([
    ["the .github folder", "`.github/`"],
    ["the repository root", "repository root"],
    ["the docs folder", "`docs/`"],
    ["the template folder", "`PULL_REQUEST_TEMPLATE/`"],
    ["the GitLab file", "`.gitlab/merge_request_templates/Default.md`"],
  ])("it names %s", (_place, text) => {
    expect(workflow).toContain(text);
  });
});
