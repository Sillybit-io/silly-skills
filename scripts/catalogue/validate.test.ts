/**
 * Tests for the catalogue validator and its public entry, which only forwards
 * to it. The CLI tests run that public entry; the real-repository tests read
 * the checkout two levels up.
 *
 * Every fixture is generated at test run time inside a fresh temp directory and
 * removed afterwards. Nothing is committed to the repository.
 *
 * Secret-shaped fixture strings are assembled from fragments on purpose, so this
 * test file never itself trips the FORBIDDEN_CONTENT scanner when the validator
 * walks the real working tree.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as entry from "../validate.ts";
import * as catalogue from "./validate.ts";
import { FOOTER, validate } from "./validate.ts";

const repoRoot = join(import.meta.dir, "..", "..");

const roots: string[] = [];

function newRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "silly-skills-test-"));
  roots.push(root);
  return root;
}

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

type ExamplesMode = "valid" | "missing" | "empty" | "whitespace" | "missing-section" | "out-of-order" | "fenced-sections";

type Overrides = {
  name?: string | null;
  description?: string | null;
  license?: string | null;
  version?: string | null;
  category?: string | null;
  footer?: "valid" | "missing" | "wrong";
  examples?: ExamplesMode;
  suggestedModel?: string;
  suggestedEffort?: string;
};

type AgentWrapperMode = "all-valid" | "missing-all" | "missing-one" | "wrong-name" | "no-model";

function sectionsBody(sections: string[]): string {
  return sections.flatMap((section) => [`## ${section}`, "", `Worked content for ${section}.`, ""]).join("\n");
}

function examplesFileFor(mode: Exclude<ExamplesMode, "missing">): string {
  switch (mode) {
    case "valid":
      return sectionsBody(["Prompt", "Without skill", "With skill"]);
    case "empty":
      return "";
    case "whitespace":
      return "   \n\n\t\n";
    case "missing-section":
      return sectionsBody(["Prompt", "Without skill"]);
    case "out-of-order":
      return sectionsBody(["Prompt", "With skill", "Without skill"]);
    case "fenced-sections":
      return ["## Prompt", "", "The two headings below sit inside a fence, so they do not count.", "", "```markdown", "## Without skill", "", "## With skill", "```", ""].join("\n");
  }
}

/**
 * Writes skills/<category>/<dirName>/SKILL.md plus its companion examples.md,
 * both valid unless overridden.
 */
function writeSkill(root: string, category: string, dirName: string, overrides: Overrides = {}): string {
  const rel = `skills/${category}/${dirName}/SKILL.md`;
  mkdirSync(join(root, "skills", category, dirName), { recursive: true });

  const name = overrides.name === undefined ? dirName : overrides.name;
  const description = overrides.description === undefined ? "Explains something useful. Use when the user says 'run the example'." : overrides.description;
  const license = overrides.license === undefined ? "CC-BY-ND-4.0" : overrides.license;
  const version = overrides.version === undefined ? "0.1.0" : overrides.version;
  const categoryValue = overrides.category === undefined ? category : overrides.category;

  const lines: string[] = ["---"];
  if (name !== null) lines.push(`name: ${name}`);
  if (description !== null) lines.push(`description: ${description}`);
  if (license !== null) lines.push(`license: ${license}`);
  if (version !== null || categoryValue !== null) {
    lines.push("metadata:");
    if (version !== null) lines.push(`  version: "${version}"`);
    if (categoryValue !== null) lines.push(`  category: ${categoryValue}`);
    if (overrides.suggestedModel !== undefined) {
      lines.push(`  suggested-model: ${overrides.suggestedModel}`);
    }
    if (overrides.suggestedEffort !== undefined) {
      lines.push(`  suggested-effort: ${overrides.suggestedEffort}`);
    }
  }
  lines.push("---", "", "## Purpose", "", "Do one thing well.", "");

  const footerMode = overrides.footer ?? "valid";
  if (footerMode === "valid") {
    lines.push(FOOTER, "");
  } else if (footerMode === "wrong") {
    lines.push(FOOTER.replace(/\.$/, ""), "");
  }

  writeFileSync(join(root, rel), lines.join("\n"), "utf8");

  const examplesMode = overrides.examples ?? "valid";
  if (examplesMode !== "missing") {
    writeFileSync(join(root, "skills", category, dirName, "examples.md"), examplesFileFor(examplesMode), "utf8");
  }

  return rel;
}

/**
 * Writes agents/<dirName>/{skill,claude-code.md,opencode.md,grok-build.md}.
 * "missing-all" writes none. "missing-one" omits grok-build.md. "wrong-name" gives
 * claude-code.md's `name` a value other than the persona folder. `skillName`
 * defaults to the persona folder; pass it to make a second persona for one skill.
 */
function writeAgentWrappers(root: string, _category: string, dirName: string, mode: AgentWrapperMode, skillName: string = dirName): void {
  if (mode === "missing-all") return;

  const agentsDir = join(root, "agents", dirName);
  mkdirSync(agentsDir, { recursive: true });
  writeFileSync(join(agentsDir, "skill"), `${skillName}\n`, "utf8");

  const claudeCodeName = mode === "wrong-name" ? "some-other-name" : dirName;
  const modelLine = mode === "no-model" ? "" : "model: opus\n";
  const openCodeModelLine = mode === "no-model" ? "" : "model: openai/gpt-6-astra\n";
  const cursorModelLine = mode === "no-model" ? "" : "model: gpt-6-astra[effort=max]\n";
  const body = `\nLoad the ${skillName} skill.\n`;

  writeFileSync(join(agentsDir, "claude-code.md"), `---\nname: ${claudeCodeName}\ndescription: Runs the ${skillName} skill.\n${modelLine}tools: Read, Skill\n---${body}`, "utf8");
  writeFileSync(join(agentsDir, "opencode.md"), ["---", `description: Runs the ${skillName} skill.`, "mode: subagent", openCodeModelLine.trimEnd(), "permissions:", "  - action: read", '    resource: "*"', "    effect: allow", "---", body].join("\n"), "utf8");
  if (mode !== "missing-one") {
    writeFileSync(join(agentsDir, "grok-build.md"), `---\nname: ${dirName}\ndescription: Runs the ${skillName} skill.\n${cursorModelLine}readonly: false\n---${body}`, "utf8");
  }
}

function codes(findings: { code: string }[]): string[] {
  return findings.map((finding) => finding.code);
}

describe("persona skill lists", () => {
  const file = "agents/researcher/skill";
  const list = "demand\nprotocol\nlayout\n";

  function fixture(hinted = true, mode: AgentWrapperMode = "all-valid") {
    const root = newRoot();
    writeSkill(root, "research", "demand");
    writeSkill(root, "research", "protocol", hinted ? { suggestedModel: "anthropic/claude-sonnet-5-5" } : {});
    writeSkill(root, "research", "layout");
    writeAgentWrappers(root, "research", "researcher", mode, "demand, protocol or layout");
    const path = join(root, file);
    writeFileSync(path, list);
    return { root, path };
  }

  test("LF, CRLF and optional final newline preserve one persona with a middle hint", () => {
    const { root, path } = fixture();
    for (const text of [list, list.trimEnd(), " demand \r\n\tprotocol\t\r\nlayout\r\n"]) {
      writeFileSync(path, text);
      expect(validate(root)).toMatchObject({ errors: [], skillCount: 3, agentCount: 1 });
    }
    writeAgentWrappers(root, "research", "specialist", "all-valid", "protocol");
    expect(validate(root)).toMatchObject({ errors: [], agentCount: 2 });
  });

  test("without hints no model is required; one middle hint requires all three pins", () => {
    const { root } = fixture(false, "no-model");
    expect(validate(root).errors).toEqual([]);
    writeSkill(root, "research", "protocol", { suggestedModel: "anthropic/claude-sonnet-5-5" });
    const errors = validate(root).errors;
    expect(errors.map((error) => error.file).sort()).toEqual(catalogue.AGENT_WRAPPERS.map((name) => `agents/researcher/${name}`).sort());
    for (const error of errors) expect(error.message).toMatch(/must set 'model'.*protocol/);
    writeAgentWrappers(root, "research", "researcher", "all-valid", "demand, protocol or layout");
    writeFileSync(join(root, file), list);
    expect(validate(root).errors).toEqual([]);
  });

  test("missing, empty, blank, duplicate and unknown entries report their line; repairs clear the findings", () => {
    const { root, path } = fixture();
    const cases = [
      [null, 1, "missing"],
      ["", 1, "empty"],
      [`\n${list}`, 1, "blank"],
      ["demand\r\n \t\r\nprotocol\r\nlayout", 2, "blank"],
      [`${list}\n`, 4, "blank"],
      [`${list} demand `, 4, "duplicate"],
      [`${list}missing`, 4, "not a skill directory"],
      [`${list}demand,layout`, 4, "not a skill directory"],
      [`${list}../layout`, 4, "not a skill directory"],
    ] as const;
    for (const [text, line, problem] of cases) {
      if (text === null) rmSync(path);
      else writeFileSync(path, text);
      const errors = validate(root).errors;
      expect(errors.filter((error) => error.file === file)).toEqual([{ code: "AGENT_WRAPPERS", file, line, message: expect.stringContaining(problem) }]);
      expect(errors.some((error) => error.file.endsWith("/protocol/SKILL.md"))).toBe(!text);
      writeFileSync(path, list);
      expect(validate(root).errors).toEqual([]);
    }
  });

  test("a later skill in frontmatter or a longer body token does not count, even with an invalid sibling", () => {
    const { root, path } = fixture();
    for (const name of catalogue.AGENT_WRAPPERS) {
      const rel = `agents/researcher/${name}`;
      const wrapper = join(root, rel);
      const original = readFileSync(wrapper, "utf8");
      for (const replacement of ["another", "layout-preview"]) {
        writeFileSync(path, `unknown\n${list}`);
        writeFileSync(wrapper, original.replace("Load the demand, protocol or layout", `Load the demand, protocol or ${replacement}`));
        const errors = validate(root).errors;
        expect(errors.map((error) => error.file).sort()).toEqual([file, rel].sort());
        expect(errors.find((error) => error.file === rel)?.message).toContain("body must name the skill 'layout'");
      }
      writeFileSync(wrapper, original);
      writeFileSync(path, list);
      expect(validate(root).errors).toEqual([]);
    }
  });
});

describe("validate", () => {
  test("a fully valid single skill passes with 0 errors", () => {
    const root = newRoot();
    writeSkill(root, "review", "pr-description");

    const result = validate(root);

    expect(result.errors).toEqual([]);
    expect(result.skillCount).toBe(1);
    expect(result.skillNames).toEqual(["pr-description"]);
  });

  test("frontmatter name that differs from the directory name fails with NAME_MISMATCH", () => {
    const root = newRoot();
    writeSkill(root, "review", "pr-description", { name: "wrong-name" });

    const result = validate(root);

    expect(codes(result.errors)).toContain("NAME_MISMATCH");
    const finding = result.errors.find((error) => error.code === "NAME_MISMATCH");
    expect(finding?.file).toBe("skills/review/pr-description/SKILL.md");
    expect(finding?.message).toContain("wrong-name");
    expect(finding?.line).toBeGreaterThan(0);
  });

  test("a name containing 'claude' fails with RESERVED_NAME", () => {
    const root = newRoot();
    writeSkill(root, "review", "claude-helper");

    const result = validate(root);

    const finding = result.errors.find((error) => error.code === "RESERVED_NAME");
    expect(finding).toBeDefined();
    expect(finding?.file).toBe("skills/review/claude-helper/SKILL.md");
    expect(finding?.message).toContain("claude");
    // The name is otherwise well-formed, so only the reserved word can fail it.
    expect(codes(result.errors)).not.toContain("NAME_MISMATCH");
  });

  test("a name containing 'anthropic' fails with RESERVED_NAME", () => {
    const root = newRoot();
    writeSkill(root, "workflow", "anthropic-tools");

    const result = validate(root);

    const finding = result.errors.find((error) => error.code === "RESERVED_NAME");
    expect(finding).toBeDefined();
    expect(finding?.file).toBe("skills/workflow/anthropic-tools/SKILL.md");
    expect(finding?.message).toContain("anthropic");
    expect(codes(result.errors)).not.toContain("NAME_MISMATCH");
  });

  test("a missing description field fails with FRONTMATTER", () => {
    const root = newRoot();
    writeSkill(root, "docs", "doc-cleanup", { description: null });

    const result = validate(root);

    const finding = result.errors.find((error) => error.code === "FRONTMATTER" && error.message.includes("description"));
    expect(finding).toBeDefined();
    expect(finding?.file).toBe("skills/docs/doc-cleanup/SKILL.md");
  });

  test("a missing footer fails with FOOTER", () => {
    const root = newRoot();
    writeSkill(root, "workflow", "skill-writer", { footer: "missing" });

    const result = validate(root);

    expect(codes(result.errors)).toContain("FOOTER");
  });

  test("a present but wrong footer fails with FOOTER, proving exact string matching", () => {
    const root = newRoot();
    writeSkill(root, "workflow", "skill-writer", { footer: "wrong" });

    const result = validate(root);

    const finding = result.errors.find((error) => error.code === "FOOTER");
    expect(finding).toBeDefined();
    // The wrong footer is the correct footer minus its trailing period, so a
    // substring or prefix check would have passed here.
    expect(FOOTER).toStartWith(FOOTER.replace(/\.$/, ""));
  });

  test("a skill with no examples.md at all fails with MISSING_EXAMPLES", () => {
    const root = newRoot();
    writeSkill(root, "review", "ai-review", { examples: "missing" });

    const result = validate(root);

    const finding = result.errors.find((error) => error.code === "MISSING_EXAMPLES");
    expect(finding).toBeDefined();
    expect(finding?.file).toBe("skills/review/ai-review/examples.md");
    expect(finding?.line).toBe(1);
  });

  test("a zero-byte examples.md fails with MISSING_EXAMPLES", () => {
    const root = newRoot();
    writeSkill(root, "docs", "doc-cleanup", { examples: "empty" });

    const result = validate(root);

    const finding = result.errors.find((error) => error.code === "MISSING_EXAMPLES");
    expect(finding).toBeDefined();
    expect(finding?.file).toBe("skills/docs/doc-cleanup/examples.md");
    expect(finding?.message).toContain("blank");
  });

  test("a whitespace-only examples.md fails with MISSING_EXAMPLES", () => {
    const root = newRoot();
    writeSkill(root, "workflow", "skill-writer", { examples: "whitespace" });

    const result = validate(root);

    const finding = result.errors.find((error) => error.code === "MISSING_EXAMPLES");
    expect(finding).toBeDefined();
    expect(finding?.file).toBe("skills/workflow/skill-writer/examples.md");
    expect(finding?.message).toContain("blank");
  });

  test("a real examples.md with all three sections in order passes with no MISSING_EXAMPLES", () => {
    const root = newRoot();
    writeSkill(root, "ai-health", "ai-audit", { examples: "valid" });

    const result = validate(root);

    expect(codes(result.errors)).not.toContain("MISSING_EXAMPLES");
    expect(result.errors).toEqual([]);
  });

  test("an examples.md missing one of the three required sections fails with MISSING_EXAMPLES", () => {
    const root = newRoot();
    writeSkill(root, "review", "pr-description", { examples: "missing-section" });

    const result = validate(root);

    const finding = result.errors.find((error) => error.code === "MISSING_EXAMPLES");
    expect(finding).toBeDefined();
    expect(finding?.file).toBe("skills/review/pr-description/examples.md");
    expect(finding?.message).toContain("three required sections");
  });

  test("an examples.md whose three sections are out of order fails with MISSING_EXAMPLES", () => {
    const root = newRoot();
    writeSkill(root, "review", "pr-description", { examples: "out-of-order" });

    const result = validate(root);

    const finding = result.errors.find((error) => error.code === "MISSING_EXAMPLES");
    expect(finding).toBeDefined();
    expect(finding?.message).toContain("in order");
  });

  test("required sections inside a fenced code block do not satisfy MISSING_EXAMPLES", () => {
    const root = newRoot();
    writeSkill(root, "docs", "doc-cleanup", { examples: "fenced-sections" });

    const result = validate(root);

    const finding = result.errors.find((error) => error.code === "MISSING_EXAMPLES");
    expect(finding).toBeDefined();
    expect(finding?.message).toContain("three required sections");
  });

  test("other headings around and between the three required sections are allowed", () => {
    const root = newRoot();
    writeSkill(root, "ai-health", "ai-audit");
    writeFileSync(join(root, "skills", "ai-health", "ai-audit", "examples.md"), sectionsBody(["Scenario: a real diff", "Prompt", "Setup", "Without skill", "Notes", "With skill", "Credits"]), "utf8");

    const result = validate(root);

    expect(codes(result.errors)).not.toContain("MISSING_EXAMPLES");
  });

  test("a non-SemVer metadata.version fails with VERSION", () => {
    const root = newRoot();
    writeSkill(root, "ai-health", "ai-audit", { version: "not-semver" });

    const result = validate(root);

    const finding = result.errors.find((error) => error.code === "VERSION");
    expect(finding).toBeDefined();
    expect(finding?.message).toContain("not-semver");
  });

  test("the same name in two categories fails with DUPLICATE_NAME for both skills", () => {
    const root = newRoot();
    writeSkill(root, "review", "shared-name");
    writeSkill(root, "docs", "shared-name", { category: "docs" });

    const result = validate(root);

    const duplicates = result.errors.filter((error) => error.code === "DUPLICATE_NAME");
    expect(duplicates).toHaveLength(2);
    expect(duplicates.map((finding) => finding.file).sort()).toEqual(["skills/docs/shared-name/SKILL.md", "skills/review/shared-name/SKILL.md"]);
  });

  test("a planted fake GitHub token anywhere in the tree fails with FORBIDDEN_CONTENT", () => {
    const root = newRoot();
    writeSkill(root, "workflow", "secret-and-privacy-sweep");
    const fakeToken = `ghp_${"x".repeat(36)}`;
    mkdirSync(join(root, "notes"), { recursive: true });
    writeFileSync(join(root, "notes", "scratch.md"), `token: ${fakeToken}\n`, "utf8");

    const result = validate(root);

    const finding = result.errors.find((error) => error.code === "FORBIDDEN_CONTENT");
    expect(finding).toBeDefined();
    expect(finding?.file).toBe("notes/scratch.md");
    expect(finding?.line).toBe(1);
  });

  test("a SKILL.md at the wrong depth fails with LAYOUT and is not counted", () => {
    const root = newRoot();
    mkdirSync(join(root, "skills", "ai-health"), { recursive: true });
    writeFileSync(join(root, "skills", "ai-health", "SKILL.md"), ["---", "name: ai-audit", "---", "", FOOTER, ""].join("\n"), "utf8");

    const result = validate(root);

    expect(codes(result.errors)).toContain("LAYOUT");
    expect(result.skillCount).toBe(0);
  });

  test("BADGE_COUNT is skipped as a warning while no skills exist", () => {
    const root = newRoot();
    writeFileSync(join(root, "README.md"), "![skills](https://img.shields.io/badge/skills-0-blue)\n", "utf8");

    const result = validate(root);

    expect(result.errors).toEqual([]);
    expect(codes(result.warnings)).toContain("BADGE_COUNT");
  });

  test("a badge whose count matches the discovered skills passes with 0 errors", () => {
    const root = newRoot();
    writeSkill(root, "review", "ai-review");
    writeFileSync(join(root, "README.md"), "![skills](https://img.shields.io/badge/skills-1-blue)\n", "utf8");

    const result = validate(root);

    expect(result.errors).toEqual([]);
    expect(codes(result.warnings)).not.toContain("BADGE_COUNT");
  });

  test("the skill-count badge appearing more than once fails with BADGE_COUNT", () => {
    const root = newRoot();
    writeSkill(root, "review", "ai-review");
    // Both occurrences report the correct count, so only the exactly-once rule
    // can catch this.
    writeFileSync(join(root, "README.md"), ["# silly-skills", "", "![skills](https://img.shields.io/badge/skills-1-blue)", "", "Some prose.", "", "![skills](https://img.shields.io/badge/skills-1-blue)", ""].join("\n"), "utf8");

    const result = validate(root);

    const badgeErrors = result.errors.filter((error) => error.code === "BADGE_COUNT");
    expect(badgeErrors).toHaveLength(2);
    expect(badgeErrors.map((finding) => finding.line)).toEqual([3, 7]);
    for (const finding of badgeErrors) {
      expect(finding.file).toBe("README.md");
      expect(finding.message).toContain("exactly once");
    }
  });

  test("a badge count that disagrees with the discovered skills fails with BADGE_COUNT", () => {
    const root = newRoot();
    writeSkill(root, "review", "ai-review");
    writeFileSync(join(root, "README.md"), "![skills](https://img.shields.io/badge/skills-9-blue)\n", "utf8");

    const result = validate(root);

    const finding = result.errors.find((error) => error.code === "BADGE_COUNT");
    expect(finding).toBeDefined();
    expect(finding?.message).toContain("badge reports 9 skills but 1 skills were discovered");
  });

  test("a missing skill-count badge fails with BADGE_COUNT once skills exist", () => {
    const root = newRoot();
    writeSkill(root, "review", "ai-review");
    writeFileSync(join(root, "README.md"), "# silly-skills\n\nNo badge here.\n", "utf8");

    const result = validate(root);

    const finding = result.errors.find((error) => error.code === "BADGE_COUNT");
    expect(finding).toBeDefined();
    expect(finding?.message).toContain("missing the canonical skill-count badge");
  });

  test("AGENT_BADGE_COUNT is skipped as a warning while no agent personas exist", () => {
    const root = newRoot();
    writeSkill(root, "review", "ai-review");
    writeFileSync(join(root, "README.md"), "![skills](https://img.shields.io/badge/skills-1-blue)\n", "utf8");

    const result = validate(root);

    expect(result.errors).toEqual([]);
    expect(codes(result.warnings)).toContain("AGENT_BADGE_COUNT");
  });

  test("an agent badge whose count matches the discovered personas passes with 0 errors", () => {
    const root = newRoot();
    writeSkill(root, "planning", "plan-review", {
      suggestedModel: "openai/gpt-6-astra",
      suggestedEffort: "max",
    });
    writeAgentWrappers(root, "planning", "plan-review", "all-valid");
    writeFileSync(join(root, "README.md"), ["![skills](https://img.shields.io/badge/skills-1-blue)", "![agents](https://img.shields.io/badge/agents-1-blue)"].join("\n"), "utf8");

    const result = validate(root);

    expect(result.errors).toEqual([]);
    expect(codes(result.warnings)).not.toContain("AGENT_BADGE_COUNT");
  });

  test("the agent-count badge appearing more than once fails with AGENT_BADGE_COUNT", () => {
    const root = newRoot();
    writeSkill(root, "planning", "plan-review", {
      suggestedModel: "openai/gpt-6-astra",
      suggestedEffort: "max",
    });
    writeAgentWrappers(root, "planning", "plan-review", "all-valid");
    writeFileSync(join(root, "README.md"), ["# silly-skills", "", "![skills](https://img.shields.io/badge/skills-1-blue)", "![agents](https://img.shields.io/badge/agents-1-blue)", "", "Some prose.", "", "![agents](https://img.shields.io/badge/agents-1-blue)", ""].join("\n"), "utf8");

    const result = validate(root);

    const badgeErrors = result.errors.filter((error) => error.code === "AGENT_BADGE_COUNT");
    expect(badgeErrors).toHaveLength(2);
    expect(badgeErrors.map((finding) => finding.line)).toEqual([4, 8]);
    for (const finding of badgeErrors) {
      expect(finding.file).toBe("README.md");
      expect(finding.message).toContain("exactly once");
    }
  });

  test("an agent badge count that disagrees with the discovered personas fails with AGENT_BADGE_COUNT", () => {
    const root = newRoot();
    writeSkill(root, "planning", "plan-review", {
      suggestedModel: "openai/gpt-6-astra",
      suggestedEffort: "max",
    });
    writeAgentWrappers(root, "planning", "plan-review", "all-valid");
    writeFileSync(join(root, "README.md"), ["![skills](https://img.shields.io/badge/skills-1-blue)", "![agents](https://img.shields.io/badge/agents-9-blue)"].join("\n"), "utf8");

    const result = validate(root);

    const finding = result.errors.find((error) => error.code === "AGENT_BADGE_COUNT");
    expect(finding).toBeDefined();
    expect(finding?.message).toContain("badge reports 9 agent personas but 1 were discovered");
  });

  test("a missing agent-count badge fails with AGENT_BADGE_COUNT once agent personas exist", () => {
    const root = newRoot();
    writeSkill(root, "planning", "plan-review", {
      suggestedModel: "openai/gpt-6-astra",
      suggestedEffort: "max",
    });
    writeAgentWrappers(root, "planning", "plan-review", "all-valid");
    writeFileSync(join(root, "README.md"), "# silly-skills\n\n![skills](https://img.shields.io/badge/skills-1-blue)\n", "utf8");

    const result = validate(root);

    const finding = result.errors.find((error) => error.code === "AGENT_BADGE_COUNT");
    expect(finding).toBeDefined();
    expect(finding?.message).toContain("missing the canonical agent-count badge");
  });

  test("gitignored files are not scanned for forbidden content", () => {
    const root = newRoot();
    writeFileSync(join(root, ".gitignore"), "ignored/\n", "utf8");
    mkdirSync(join(root, "ignored"), { recursive: true });
    writeFileSync(join(root, "ignored", "secret.md"), `token: ghp_${"x".repeat(36)}\n`, "utf8");

    const result = validate(root);

    expect(codes(result.errors)).not.toContain("FORBIDDEN_CONTENT");
  });

  test("a skill in the planning category with a valid model hint and all three wrappers passes", () => {
    const root = newRoot();
    writeSkill(root, "planning", "plan-review", {
      suggestedModel: "openai/gpt-6-astra",
      suggestedEffort: "max",
    });
    writeAgentWrappers(root, "planning", "plan-review", "all-valid");

    const result = validate(root);

    expect(result.errors).toEqual([]);
    expect(result.skillCount).toBe(1);
  });

  test("a skill in the engineering category passes LAYOUT", () => {
    const root = newRoot();
    writeSkill(root, "engineering", "ui-engineering");

    const result = validate(root);

    expect(codes(result.errors)).not.toContain("LAYOUT");
  });

  test("a malformed suggested-model fails with SUGGESTED_MODEL", () => {
    const root = newRoot();
    writeSkill(root, "planning", "plan-writer", { suggestedModel: "Claude Fable" });
    writeAgentWrappers(root, "planning", "plan-writer", "all-valid");

    const result = validate(root);

    const finding = result.errors.find((error) => error.code === "SUGGESTED_MODEL");
    expect(finding).toBeDefined();
    expect(finding?.message).toContain("provider/model");
  });

  test("an unrecognized suggested-effort fails with SUGGESTED_MODEL", () => {
    const root = newRoot();
    writeSkill(root, "planning", "plan-writer", {
      suggestedModel: "anthropic/claude-fable-5-1",
      suggestedEffort: "ultra",
    });
    writeAgentWrappers(root, "planning", "plan-writer", "all-valid");

    const result = validate(root);

    const finding = result.errors.find((error) => error.code === "SUGGESTED_MODEL");
    expect(finding).toBeDefined();
    expect(finding?.message).toContain("low | medium | high | xhigh | max");
  });

  test("suggested-effort without suggested-model fails with SUGGESTED_MODEL", () => {
    const root = newRoot();
    writeSkill(root, "planning", "plan-writer", { suggestedEffort: "max" });
    writeAgentWrappers(root, "planning", "plan-writer", "all-valid");

    const result = validate(root);

    const finding = result.errors.find((error) => error.code === "SUGGESTED_MODEL");
    expect(finding).toBeDefined();
    expect(finding?.message).toContain("suggested-model is missing");
  });

  test("a declared suggested-model with no persona sidecar fails with AGENT_WRAPPERS", () => {
    const root = newRoot();
    writeSkill(root, "planning", "plan-writer", {
      suggestedModel: "anthropic/claude-fable-5-1",
      suggestedEffort: "max",
    });

    const result = validate(root);

    const findings = result.errors.filter((error) => error.code === "AGENT_WRAPPERS");
    expect(findings).toHaveLength(1);
    expect(findings[0]?.file).toBe("skills/planning/plan-writer/SKILL.md");
    expect(findings[0]?.message).toContain("at least one");
  });

  test("two personas may name one skill that suggests a model", () => {
    const root = newRoot();
    writeSkill(root, "planning", "plan-writer", {
      suggestedModel: "anthropic/claude-fable-5-1",
      suggestedEffort: "max",
    });
    writeAgentWrappers(root, "planning", "plan-writer", "all-valid");
    writeAgentWrappers(root, "planning", "plan-writer-loop", "all-valid", "plan-writer");

    const result = validate(root);

    expect(result.agentCount).toBe(2);
    expect(codes(result.errors)).not.toContain("AGENT_WRAPPERS");
  });

  test("a partial agents/ directory reports only the missing wrapper", () => {
    const root = newRoot();
    writeSkill(root, "planning", "plan-writer", {
      suggestedModel: "anthropic/claude-fable-5-1",
      suggestedEffort: "max",
    });
    writeAgentWrappers(root, "planning", "plan-writer", "missing-one");

    const result = validate(root);

    const findings = result.errors.filter((error) => error.code === "AGENT_WRAPPERS");
    expect(findings).toHaveLength(1);
    expect(findings[0]?.file).toBe("agents/plan-writer/grok-build.md");
  });

  test("a wrapper whose name does not match the persona fails with AGENT_WRAPPERS", () => {
    const root = newRoot();
    writeSkill(root, "planning", "plan-writer", {
      suggestedModel: "anthropic/claude-fable-5-1",
      suggestedEffort: "max",
    });
    writeAgentWrappers(root, "planning", "plan-writer", "wrong-name");

    const result = validate(root);

    const finding = result.errors.find((error) => error.code === "AGENT_WRAPPERS" && error.file === "agents/plan-writer/claude-code.md");
    expect(finding).toBeDefined();
    expect(finding?.message).toContain("must equal the persona folder");
  });

  test("a persona may omit model when the skill sets no hint", () => {
    const root = newRoot();
    writeSkill(root, "review", "ai-review");
    writeAgentWrappers(root, "review", "ai-review", "no-model");

    const result = validate(root);

    expect(codes(result.errors)).not.toContain("AGENT_WRAPPERS");
  });

  test("a persona for a skill with a model hint must pin model", () => {
    const root = newRoot();
    writeSkill(root, "planning", "plan-writer", {
      suggestedModel: "anthropic/claude-fable-5-1",
      suggestedEffort: "max",
    });
    writeAgentWrappers(root, "planning", "plan-writer", "no-model");

    const result = validate(root);

    const findings = result.errors.filter((error) => error.code === "AGENT_WRAPPERS");
    expect(findings).toHaveLength(3);
    expect(findings.every((finding) => finding.message.includes("must set 'model'"))).toBe(true);
  });

  test("a skill with no model hint and no agents/ directory reports no AGENT_WRAPPERS finding", () => {
    const root = newRoot();
    writeSkill(root, "review", "ai-review");

    const result = validate(root);

    expect(codes(result.errors)).not.toContain("AGENT_WRAPPERS");
  });
});

describe("OpenCode permissions: the wildcard action", () => {
  /** A skill with no model hint and a persona whose opencode.md holds these rule lines. */
  function personaWithRules(rules: string[]): string {
    const root = newRoot();
    writeSkill(root, "review", "ai-review");
    writeAgentWrappers(root, "review", "ai-review", "no-model");
    writeFileSync(join(root, "agents", "ai-review", "opencode.md"), ["---", "description: Runs the ai-review skill.", "mode: subagent", "permissions:", ...rules, "---", "", "Load the ai-review skill.", ""].join("\n"), "utf8");
    return root;
  }

  const rule = (action: string, resource: string, effect: string): string[] => [`  - action: ${action}`, `    resource: ${resource}`, `    effect: ${effect}`];

  function wrapperErrors(root: string): string[] {
    return validate(root)
      .errors.filter((error) => error.code === "AGENT_WRAPPERS")
      .map((error) => `${error.file}:${error.line} ${error.message}`);
  }

  test('a first rule that denies the quoted "*" action on the quoted "*" resource passes', () => {
    const root = personaWithRules([...rule('"*"', '"*"', "deny"), ...rule("read", '"*"', "allow")]);

    expect(wrapperErrors(root)).toEqual([]);
    const fm = catalogue.parseFrontmatter(readFileSync(join(root, "agents", "ai-review", "opencode.md"), "utf8").split("\n"), {
      permissionList: true,
    });
    expect(fm.permissions.map((r) => `${r.action} ${r.resource} ${r.effect}`)).toEqual(["* * deny", "read * allow"]);
  });

  test("single quotes count as quoted", () => {
    expect(wrapperErrors(personaWithRules([...rule("'*'", "'*'", "deny"), ...rule("read", '"*"', "allow")]))).toEqual([]);
  });

  test('a quoted "*_*" may only ask and a quoted server pattern may only deny, each on the quoted "*" resource', () => {
    const errorsFor = (action: string, resource: string, effectName: string) => wrapperErrors(personaWithRules([...rule('"*"', '"*"', "deny"), ...rule(action, resource, effectName)])).length;
    expect(errorsFor('"*_*"', '"*"', "ask")).toBe(0);
    expect(errorsFor('"opencode_*"', '"*"', "deny")).toBe(0);
    for (const [action, resource, effectName] of [
      ['"*_*"', '"*"', "allow"],
      ['"*_*"', '"src/*"', "ask"],
      ["*_*", '"*"', "ask"],
      ['"coolify_*"', '"*"', "allow"],
      ['"coolify_*"', '"*"', "ask"],
    ]) {
      expect({ action, resource, effectName, count: errorsFor(action, resource, effectName) }).toEqual({ action, resource, effectName, count: 1 });
    }
  });

  const refused: [string, string[]][] = [
    ["a wildcard deny after another rule", [...rule("read", '"*"', "allow"), ...rule('"*"', '"*"', "deny")]],
    ["a wildcard allow as the first rule", [...rule('"*"', '"*"', "allow"), ...rule("read", '"*"', "allow")]],
    ["a wildcard ask as the first rule", [...rule('"*"', '"*"', "ask"), ...rule("read", '"*"', "allow")]],
    ["a wildcard deny on one resource", [...rule('"*"', '"src/*"', "deny"), ...rule("read", '"*"', "allow")]],
    ["an unquoted wildcard action", [...rule("*", '"*"', "deny"), ...rule("read", '"*"', "allow")]],
    ["an unquoted wildcard resource", [...rule('"*"', "*", "deny"), ...rule("read", '"*"', "allow")]],
    ["a pattern action", [...rule('"*"', '"*"', "deny"), ...rule('"read*"', '"*"', "allow")]],
  ];

  for (const [name, rules] of refused) {
    test(`${name} fails with AGENT_WRAPPERS`, () => {
      const errors = wrapperErrors(personaWithRules(rules));

      expect(errors).toHaveLength(1);
      expect(errors[0]).toStartWith("agents/ai-review/opencode.md:");
      expect(errors[0]).toMatch(/permissions action ('read\*' must be a lowercase word|"\*" is allowed only in the first rule)/);
    });
  }
});

describe("the real repository", () => {
  test("every shipped skill has an examples.md with the three required sections", () => {
    const result = validate(repoRoot);

    expect(result.skillCount).toBeGreaterThan(0);
    expect(result.errors.filter((error) => error.code === "MISSING_EXAMPLES")).toEqual([]);
  });

  test("the repository has 25 skills, 14 personas, and no model-hint or agent-wrapper errors", () => {
    const result = validate(repoRoot);

    expect(result.skillCount).toBe(25);
    expect(result.agentCount).toBe(14);
    expect(result.errors.filter((error) => error.code === "AGENT_WRAPPERS" || error.code === "SUGGESTED_MODEL")).toEqual([]);
  });
});

describe("validate CLI", () => {
  const script = join(import.meta.dir, "..", "validate.ts");

  test("the public entry forwards every export of the catalogue module and holds no logic of its own", () => {
    expect(Object.keys(entry).sort()).toEqual(Object.keys(catalogue).sort());
    for (const name of Object.keys(catalogue)) {
      expect({ name, same: (entry as Record<string, unknown>)[name] === (catalogue as Record<string, unknown>)[name] }).toEqual({ name, same: true });
    }
    // Outside its comments, the entry is the forwarding lines and nothing else.
    const code = readFileSync(script, "utf8")
      .replace(/\/\*\*[\s\S]*?\*\//, "")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#!"));
    expect(code).toEqual(['export * from "./catalogue/validate.ts";', 'import { main } from "./catalogue/validate.ts";', "if (import.meta.main) {", "process.exit(main(process.argv.slice(2)));", "}"]);
  });

  test("exits 0 and prints the skill count on a clean tree", () => {
    const root = newRoot();
    writeSkill(root, "review", "ai-review");

    const proc = Bun.spawnSync(["bun", script, root]);
    const stdout = new TextDecoder().decode(proc.stdout);

    expect(stdout).toContain("1 skills validated, 0 errors");
    expect(proc.exitCode).toBe(0);
  });

  test("exits 1 and prints ERROR[NAME_MISMATCH] on a bad tree", () => {
    const root = newRoot();
    writeSkill(root, "review", "ai-review", { name: "wrong-name" });

    const proc = Bun.spawnSync(["bun", script, root]);
    const stdout = new TextDecoder().decode(proc.stdout);

    expect(stdout).toContain("ERROR[NAME_MISMATCH]");
    expect(proc.exitCode).toBe(1);
  });
});
