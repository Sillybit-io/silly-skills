/**
 * Per-package authoring check for the planning skills and create-agent.
 *
 *   PLANNING_SKILLS=plan-writer,plan-review bun test planning-contract --test-name-pattern 'package structure'
 *
 * Each selected skill is copied with its persona into a disposable catalogue
 * whose README badge matches that catalogue, and the real validator runs
 * there. A package can pass before the repository's shared README badge and
 * skill-count test are updated, without hiding a real catalogue failure: the
 * full `bun run validate` still checks those.
 *
 * The `scout fan-out` tests check that plan-writer's Delegating discovery
 * paragraph caps parallel scouts at three and forbids a repeated search.
 *
 * The `suggested effort` test checks each planning skill's suggested effort
 * against its docs/personas.md row and its persona's OpenCode model variant.
 *
 * The two `reviewed replies` tests check that the approved replies of
 * plan-review and plan-loop tell the owner to start the build in a new session.
 *
 * The two `plan-writer` tests find the writer's step for a plan under build by
 * its bold label and check that it names what keeps a built todo as built.
 *
 * The two `plan-builder` tests find the coordinator's plan-change step the same
 * way and check that it names the writer, the reviewer, the block and amend
 * receipts, and the checkpoint.
 *
 * The `owner check example` test parses the worked example in plan-writer's
 * owner-checks reference and checks the check ids its pass receipt needs.
 *
 * The `fix-induced example` test copies the `Exact text:` of the fix-induced
 * example blocker in plan-review's evidence gate into a fixture todo, and
 * checks that the plan still validates without the QA part the fix removed.
 *
 * Two more `plan-builder` tests find the new-build step by its label and check
 * that it reaches the Branch section before the baseline, and check that each
 * reply block of a branch stop is found once in the skill and not in a copy
 * without it.
 *
 * The `slop flow` tests hold plan-builder's SKILL.md and receipts reference to
 * their byte budget, and check the slop reference, the todo child's scan, the
 * order of step 3, and the NEVER line on hooks, each against a broken copy.
 *
 * The `parallel waves` tests check that step 3 of plan-builder points to its
 * parallel reference ahead of recovery, and that the reference's slot child
 * task holds the `--slot` command and the override sentence.
 *
 * The `quality config` tests check that plan-result-review weighs a weakened
 * lint, hook, or CI check as blocking and names those files as strict, and
 * that step 5 of plan-writer names `quality-gates` when a project lacks them.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { CATEGORIES, FOOTER, parseFrontmatter, validate } from "./validate.ts";
import { parsePlan, requiredCheckIds, validatePlan } from "./validate-plan.ts";

const repo = join(import.meta.dir, "..");
const dirs: string[] = [];

afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

function locate(name: string): { category: string; dir: string } | null {
  for (const category of CATEGORIES) {
    const dir = join(repo, "skills", category, name);
    if (existsSync(join(dir, "SKILL.md"))) return { category, dir };
  }
  return null;
}

function defaultSelection(): string[] {
  const planning = readdirSync(join(repo, "skills/planning")).filter((n) => existsSync(join(repo, "skills/planning", n, "SKILL.md")));
  return [...planning.sort(), "create-agent"];
}

const selected = (process.env.PLANNING_SKILLS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const skills = selected.length > 0 ? selected : defaultSelection();

function personasFor(skill: string): string[] {
  const agents = join(repo, "agents");
  return readdirSync(agents).filter((p) => {
    const sidecar = join(agents, p, "skill");
    return existsSync(sidecar) && readFileSync(sidecar, "utf8").trim() === skill;
  });
}

function sections(body: string): string[] {
  const out: string[] = [];
  let fence = "";
  for (const line of body.split("\n")) {
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (f) {
      if (!fence) fence = f[1];
      else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = "";
      continue;
    }
    if (!fence && /^## /.test(line)) out.push(line.slice(3).trim());
  }
  return out;
}

describe("planning packages", () => {
  for (const skill of skills) {
    test(`${skill}: package structure passes the real validator in a disposable catalogue`, () => {
      const found = locate(skill);
      expect({ skill, found: found !== null }).toEqual({ skill, found: true });
      if (!found) return;
      const root = mkdtempSync(join(tmpdir(), "planning-contract-"));
      dirs.push(root);
      mkdirSync(join(root, "skills", found.category), { recursive: true });
      cpSync(found.dir, join(root, "skills", found.category, skill), { recursive: true });
      const personas = personasFor(skill);
      for (const persona of personas) cpSync(join(repo, "agents", persona), join(root, "agents", persona), { recursive: true });
      const agentBadge = personas.length > 0 ? `![Agents: ${personas.length}](https://img.shields.io/badge/agents-${personas.length}-blue)\n` : "";
      writeFileSync(join(root, "README.md"), `# Catalogue\n\n![Skills: 1](https://img.shields.io/badge/skills-1-blue)\n${agentBadge}`);

      const result = validate(root);
      expect(result.errors).toEqual([]);
      expect(result.skillCount).toBe(1);

      const text = readFileSync(join(found.dir, "SKILL.md"), "utf8");
      const end = text.indexOf("\n---", 3);
      const frontmatter = text.slice(0, end);
      const body = text.slice(end + 4);
      const description = /^description: (.*)$/m.exec(frontmatter)?.[1] ?? "";
      expect(description.length).toBeGreaterThan(0);
      expect(description.length).toBeLessThan(700);
      expect(body.split("\n").length).toBeLessThan(500);
      expect(sections(body)).toEqual(["Purpose", "When to use / when NOT to use", "Workflow", "Output format", "Guardrails", "QA checklist"]);
      expect(text.trimEnd().split("\n").at(-1)).toBe(FOOTER);
      const examples = sections(readFileSync(join(found.dir, "examples.md"), "utf8"));
      expect(examples.slice(0, 3)).toEqual(["Prompt", "Without skill", "With skill"]);
      if (/suggested-model:/.test(frontmatter)) expect(personas.length).toBe(1);
      for (const link of body.matchAll(/\]\((references\/[^)]+)\)/g)) {
        expect({ link: link[1], exists: existsSync(join(found.dir, link[1])) }).toEqual({ link: link[1], exists: true });
      }
    });
  }
});

/** Each planning SKILL.md body's size in UTF-8 bytes before the review-convergence build, plus its budget. */
const BODY_BYTE_CAPS: Record<string, number> = {
  "plan-review": 25377 + 1800, // budget: 1800 bytes
  "plan-writer": 39703 + 1500, // budget: 1500 bytes
  "plan-builder": 20611 + 1141, // budget: 1141 bytes
  "plan-loop": 9317 + 300, // budget: 300 bytes
  "plan-result-review": 14682 + 13, // budget: 13 bytes
  "plan-scout": 8284 + 0, // budget: none
};

/**
 * Returns what the `## Delegating discovery` section of a coverage reference
 * lacks: the scout cap or the no-repeat rule. An empty list means both are there.
 */
function scoutRuleGaps(coverage: string): string[] {
  const start = coverage.indexOf("## Delegating discovery");
  if (start < 0) return ["section"];
  const end = coverage.indexOf("\n## ", start + 1);
  const section = coverage.slice(start, end < 0 ? undefined : end);
  const gaps: string[] = [];
  if (!/at most three scouts run at once/.test(section)) gaps.push("cap");
  if (!/Never send a scout a search you already ran/.test(section)) gaps.push("no-repeat");
  return gaps;
}

describe("plan-writer: scout fan-out", () => {
  const coverage = readFileSync(join(repo, "skills/planning/plan-writer/references/coverage.md"), "utf8");

  test("the Delegating discovery paragraph names the cap and the no-repeat rule", () => {
    expect(scoutRuleGaps(coverage)).toEqual([]);
  });

  test("a copy without the cap or the no-repeat rule is reported", () => {
    const broken = coverage.replace("at most three scouts run at once", "scouts run at once").replace("Never send a scout a search you already ran", "Send a scout any search");
    expect(scoutRuleGaps(broken)).toEqual(["cap", "no-repeat"]);
  });
});

/** Each rule the `## A research note` section must hold, with the text that states it. */
const RESEARCH_NOTE_RULES: [string, RegExp][] = [
  ["no-note", /Without a note, the rest of this file applies as written/],
  ["verified-cited", /`verified` and its handle names the version the project uses\. Cite a matching row as an `external` citation with the ledger's link, read time, and quote/],
  ["no-second-fetch", /A matching row that no todo's Acceptance depends on needs no second fetch/],
  ["version-unverified", /handle names no version, such as `rolling <date>`, or a version other than the one the project uses, as `unverified`/],
  ["reopen", /Open a source again only for a claim that a todo's Acceptance depends on, and for every `unverified` row/],
  ["no-search-rerun", /Never rerun a search the note lists/],
  ["named", /Name the note under `## Research`/],
  ["code-citation", /A ledger row never stands in for a code citation/],
];

/** Returns the rules the `## A research note` section of an external-research reference lacks. */
function researchNoteGaps(reference: string): string[] {
  const start = reference.indexOf("## A research note");
  if (start < 0) return ["section"];
  const end = reference.indexOf("\n## ", start + 1);
  const section = reference.slice(start, end < 0 ? undefined : end);
  return RESEARCH_NOTE_RULES.filter(([, rule]) => !rule.test(section)).map(([id]) => id);
}

describe("plan-writer: research note", () => {
  const reference = readFileSync(join(repo, "skills/planning/plan-writer/references/external-research.md"), "utf8");

  test("the section holds every rule: a matching verified row needs no second fetch, and a row with a missing or other version is opened again", () => {
    expect(researchNoteGaps(reference)).toEqual([]);
  });

  test("a copy that refetches a matching row or trusts a row with a missing or other version is reported", () => {
    const broken = reference.replace("that no todo's Acceptance depends on needs no second fetch", "is fetched again").replace("names no version, such as `rolling <date>`, or a version other than the one the project uses, as `unverified`", "names any version as `verified`");
    expect(researchNoteGaps(broken)).toEqual(["no-second-fetch", "version-unverified"]);
    expect(researchNoteGaps(reference.replace("## A research note", "## Notes"))).toEqual(["section"]);
  });
});

/** Each rule the `## Sending research to plan-researcher` section must hold, with the text that states it. */
const RESEARCHER_LAUNCH_RULES: [string, RegExp][] = [
  ["when", /to one `plan-researcher` launch when the request asks for research on the web, or when the research step would open three or more sources/],
  ["after-answers", /One more launch follows the owner's answers only when they add a new point/],
  ["small-lookup", /A smaller lookup stays with the writer/],
  ["reply-note", /Use only the note whose path the child's reply names/],
  ["refused", /When the launch is refused or the child replies `NOT WRITTEN`, read the web as the rest of this file says/],
  ["no-foreign-note", /Never cite a note this run did not write, such as an older note in `docs\/plans\/research\/`\./],
];

/** Returns the rules the `## Sending research to plan-researcher` section of an external-research reference lacks. */
function researcherLaunchGaps(reference: string): string[] {
  const start = reference.indexOf("## Sending research to plan-researcher");
  if (start < 0) return ["section"];
  const end = reference.indexOf("\n## ", start + 1);
  const section = reference.slice(start, end < 0 ? undefined : end);
  return RESEARCHER_LAUNCH_RULES.filter(([, rule]) => !rule.test(section)).map(([id]) => id);
}

describe("plan-writer: sending research to plan-researcher", () => {
  const reference = readFileSync(join(repo, "skills/planning/plan-writer/references/external-research.md"), "utf8");

  test("the section holds every rule, before the research-note section", () => {
    expect(researcherLaunchGaps(reference)).toEqual([]);
    expect(reference.indexOf("## Sending research to plan-researcher")).toBeLessThan(reference.indexOf("## A research note"));
  });

  test("a copy without the refused-launch rule or the reply-note rule is reported", () => {
    const broken = reference.replace("When the launch is refused or the child replies `NOT WRITTEN`, read the web as the rest of this file says", "When the launch is refused, stop").replace("Use only the note whose path the child's reply names", "Use any note in the research folder");
    expect(researcherLaunchGaps(broken)).toEqual(["reply-note", "refused"]);
    expect(researcherLaunchGaps(reference.replace("## Sending research to plan-researcher", "## Researcher"))).toEqual(["section"]);
  });

  test("a copy that lets a refused launch cite an older note the request or the owner names is reported", () => {
    const broken = reference.replace("such as an older note in `docs/plans/research/`.", "such as an older note in `docs/plans/research/`, unless the request or the owner names it.");
    expect(broken).not.toBe(reference);
    expect(researcherLaunchGaps(broken)).toEqual(["no-foreign-note"]);
  });
});

describe("SKILL.md byte budget", () => {
  for (const [skill, cap] of Object.entries(BODY_BYTE_CAPS)) {
    test(`${skill}: SKILL.md body stays within its byte budget`, () => {
      const text = readFileSync(join(repo, "skills/planning", skill, "SKILL.md"), "utf8");
      const body = text.slice(text.indexOf("\n---", 3) + 4);
      const bytes = Buffer.byteLength(body, "utf8");
      expect({ skill, bytes, cap, withinCap: bytes <= cap }).toEqual({ skill, bytes, cap, withinCap: true });
    });
  }
});

/**
 * Compares each planning skill's `metadata.suggested-effort` with its row in
 * docs/personas.md's suggested-model table and with the `#<variant>` its
 * persona's OpenCode model carries. A skill without an effort has `none set`
 * in its row and no variant. Returns one line per difference.
 */
function effortDifferences(): string[] {
  const rows = new Map<string, string>();
  for (const line of readFileSync(join(repo, "docs/personas.md"), "utf8").split(/\r?\n/)) {
    const row = /^\| (plan-[a-z-]+) \| [^|]+ \| ([^|]+) \|$/.exec(line);
    if (row) rows.set(row[1], row[2].trim());
  }
  const differences: string[] = [];
  const planning = readdirSync(join(repo, "skills/planning")).filter((n) => existsSync(join(repo, "skills/planning", n, "SKILL.md")));
  for (const skill of planning.sort()) {
    const lines = readFileSync(join(repo, "skills/planning", skill, "SKILL.md"), "utf8").split(/\r?\n/);
    const effort = parseFrontmatter(lines).nested.metadata?.["suggested-effort"];
    const row = rows.get(skill);
    if (row === undefined) differences.push(`${skill}: no docs/personas.md row`);
    else if (row !== (effort ?? "none set")) differences.push(`${skill}: docs/personas.md says ${row}, not ${effort ?? "none set"}`);
    for (const persona of personasFor(skill)) {
      const path = join(repo, "agents", persona, "opencode.md");
      const model = parseFrontmatter(readFileSync(path, "utf8").split(/\r?\n/), { permissionList: true }).top.model ?? "";
      const variant = model.includes("#") ? model.slice(model.indexOf("#") + 1) : undefined;
      if (variant !== effort) differences.push(`${persona}: opencode.md variant is ${variant ?? "none"}, not ${effort ?? "none"}`);
    }
  }
  return differences;
}

test("suggested effort: each planning skill's effort matches its docs/personas.md row and its OpenCode model variant", () => {
  expect(effortDifferences()).toEqual([]);
});

/** The reply a skill gives when a plan is approved, by the verdict line it starts with. */
const REVIEWED_REPLIES = [
  { skill: "plan-review", verdict: "PLAN-REVIEW: OKAY" },
  { skill: "plan-loop", verdict: "PLAN-LOOP: REVIEWED" },
];

/** The top-level fenced blocks of a markdown text, each with its info string. */
function fencedBlocks(text: string): { info: string; lines: string[] }[] {
  const out: { info: string; lines: string[] }[] = [];
  let open: { fence: string; info: string; lines: string[] } | null = null;
  for (const line of text.split("\n")) {
    const f = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (!open) {
      if (f) open = { fence: f[1], info: f[2].trim(), lines: [] };
    } else if (f && f[1][0] === open.fence[0] && f[1].length >= open.fence.length && f[2].trim() === "") {
      out.push({ info: open.info, lines: open.lines });
      open = null;
    } else {
      open.lines.push(line);
    }
  }
  return out;
}

/** The `markdown` blocks of a text whose first line is the verdict. */
function replyBlocks(text: string, verdict: string): string[] {
  return fencedBlocks(text)
    .filter((b) => b.info === "markdown" && b.lines[0] === verdict)
    .map((b) => b.lines.join("\n"));
}

/** The one `markdown` block of the skill's SKILL.md whose first line is the verdict. */
function replyBlock(skill: string, verdict: string): string {
  const found = locate(skill);
  if (!found) throw new Error(`${skill}: no SKILL.md found`);
  const blocks = replyBlocks(readFileSync(join(found.dir, "SKILL.md"), "utf8"), verdict);
  if (blocks.length !== 1) throw new Error(`${skill}: ${blocks.length} markdown blocks start with ${verdict}, expected 1`);
  return blocks[0];
}

function reviewedReplies(): Map<string, string> {
  return new Map(REVIEWED_REPLIES.map(({ skill, verdict }) => [skill, replyBlock(skill, verdict)]));
}

/** The skills whose reply does not tell the owner to start the build in a new session. */
function missingNewSession(replies: Map<string, string>): string[] {
  return [...replies].filter(([, block]) => !block.includes("new session")).map(([skill]) => skill);
}

/** A copy of the block that ends before its last sentence. */
function withoutLastSentence(block: string): string {
  const text = block.trimEnd();
  const ends = [...text.matchAll(/[.!?]\s+(?=\S)/g)];
  const last = ends.at(-1);
  return last === undefined ? "" : text.slice(0, (last.index ?? 0) + 1);
}

test("reviewed replies: the OKAY reply of plan-review and the REVIEWED reply of plan-loop say to start the build in a new session", () => {
  expect(missingNewSession(reviewedReplies())).toEqual([]);
});

test("reviewed replies: the check reports a copy of each reply without its last sentence as a miss", () => {
  const replies = reviewedReplies();
  const cut = new Map([...replies].map(([skill, block]) => [skill, withoutLastSentence(block)]));
  for (const [skill, copy] of cut) {
    // The copy keeps the verdict line and the reply up to its last sentence.
    const whole = replies.get(skill) ?? "";
    expect({ skill, cut: copy.includes("\n") && whole.startsWith(copy) && copy.length < whole.length }).toEqual({ skill, cut: true });
  }
  expect(missingNewSession(cut)).toEqual(["plan-review", "plan-loop"]);
});

/** The worked example's todo in plan-writer's owner-checks reference: the one `markdown` block that starts with a todo heading. */
function ownerCheckExample(): string {
  const text = readFileSync(join(repo, "skills/planning/plan-writer/references/owner-checks.md"), "utf8");
  const blocks = fencedBlocks(text).filter((b) => b.info === "markdown" && /^### T\d+ — /.test(b.lines[0] ?? ""));
  if (blocks.length !== 1) throw new Error(`owner-checks.md: ${blocks.length} markdown blocks start with a todo heading, expected 1`);
  return blocks[0].lines.join("\n");
}

test("plan-writer: the owner check example's todo requires acceptance, qa:happy, and qa:owner", () => {
  const plan = parsePlan(["---", "title: Owner check example", "---", "", "# Owner check example", "", "## Todos", "", ownerCheckExample(), ""].join("\n"));
  expect(plan.todos.length).toBe(1);
  expect(requiredCheckIds(plan.todos[0], plan)).toEqual(["acceptance", "qa:happy", "qa:owner"]);
});

/** The `fix-induced` example blocker in plan-review's evidence gate: the one `markdown` block whose blocker is labelled `fix-induced`. */
function fixInducedExample(): string {
  const text = readFileSync(join(repo, "skills/planning/plan-review/references/evidence-gate.md"), "utf8");
  const blocks = fencedBlocks(text).filter((b) => b.info === "markdown" && /^\d+\. \*\*B\d+ — fix-induced — /.test(b.lines[0] ?? ""));
  if (blocks.length !== 1) throw new Error(`evidence-gate.md: ${blocks.length} markdown blocks hold a fix-induced blocker, expected 1`);
  return blocks[0].lines.join("\n");
}

/** The corrected field line an `Exact text:` carries, in a single- or double-backtick code span. */
function exactText(blocker: string): string {
  const m = /Exact text: (`+) (.+?) \1(?!`)/.exec(blocker) ?? /Exact text: (`)([^`]+)`/.exec(blocker);
  if (!m) throw new Error("the blocker has no Exact text");
  return m[2];
}

/** The writer's copy rule: the exact text replaces the line of the field it names in the todo's section. */
function copyExactText(plan: string, todo: string, exact: string): string {
  const field = /^- ([^:]+):/.exec(exact)?.[1];
  if (!field) throw new Error(`exact text names no field: ${exact}`);
  const lines = plan.split("\n");
  const start = lines.indexOf(`### ${todo} — Add the greeting`);
  const at = lines.findIndex((line, i) => i > start && line.startsWith(`- ${field}:`));
  if (start < 0 || at < 0) throw new Error(`${todo} has no ${field} line`);
  return [...lines.slice(0, at), exact, ...lines.slice(at + 1)].join("\n");
}

const GREET = ["export function greet(name: string): string {", '  if (name === "") throw new Error("name required");', "  return `hello ${name}`;", "}", ""].join("\n");

/** A fixture plan whose T1 holds the `interrupted` QA part the last fix added, the case the fix-induced example names. */
function greetingPlan(): string {
  return `---
title: Greeting
request: "Add a greeting."
source: chat
date: 2026-12-04
status: planned
tier: standard
intent: change
branch: feat/greeting
ui: no
review: optional
review_round: 1
---

<!-- markdownlint-disable-next-line MD025 -->
# Greeting

Files: [Evidence index](2026-12-04-greeting.evidence-index.md) · [Reviews](2026-12-04-greeting.reviews.md) · [Gate record](2026-12-04-greeting.gate-record.json) · [Build](2026-12-04-greeting.build.md)

## TL;DR

- Effort: S — one function.

## Scope

### IS / GAP ledger

| Gap | IS today (evidence) | GAP |
| --- | --- | --- |
| G1 | \`src/greet.ts:1-4\` — greet returns a fixed text | No name check |

### Risks

| Risk | What breaks | Mitigation | Carried by |
| --- | --- | --- | --- |
| R1 | Callers | Keep the signature | T1 |

### Must have

- MH1: An empty name is refused.

### Must NOT have

- MN1: No network access.

### Critical flows

None: a pure function.

### Baseline

Clean fixture.

## Research

No useful public source found.

## Questions

### Product

- Who it is for — answer: fixture users.

### Technical

- Where it lives — answer: src/greet.ts.

## Design

Diagram: omitted — a one-file change.

## Execution strategy

Finish T0, then each wave in order, then the final wave.

- T0 runs alone before wave 1.
- Wave 1: T1

## Todos

Every todo starts with \`- [ ] Open\`.

### T0 — Copy the plan into the project

- [ ] Open
- Do: keep the existing copy.
- Must not: copy twice.
- Closes gap: none.
- Depends on: none.
- References: this file.
- Acceptance: \`test -f docs/plans/2026-12-04-greeting/2026-12-04-greeting.md\` exits 0.
- QA scenario: happy — the file exists; failure — n/a.
- Strict: no.
- Commit: no.

### T1 — Add the greeting

- [ ] Open
- Do: refuse an empty name in greet.
- Must not: change the signature.
- Closes gap: G1.
- Depends on: T0.
- References: \`src/greet.ts:1-4\`.
- Acceptance: \`bun test src/greet.test.ts\` prints \`0 fail\`.
- QA scenario: happy — \`bun test src/greet.test.ts\` prints \`0 fail\`; failure — an empty name prints \`name required\`; interrupted — kill the run between the two writes, and the rerun finishes
- Strict: no.
- Commit: no.

## Final verification wave

### F1 — Plan compliance

- [ ] Open
- Do: compare with the plan.

### F2 — Code quality

- [ ] Open
- Do: run tests.

### F3 — Scenario QA

- [ ] Open
- Do: run scenarios.

### F4 — Scope fidelity

- [ ] Open
- Do: compare the diff.

## Success criteria

| Gap | Closed by | Proof |
| --- | --- | --- |
| G1 | T1 | tests |
`;
}

test("plan-review: the fix-induced example's exact text removes the QA part the last fix added", () => {
  const root = mkdtempSync(join(tmpdir(), "fix-induced-"));
  dirs.push(root);
  const stem = "2026-12-04-greeting";
  const plan = `docs/plans/${stem}/${stem}.md`;
  mkdirSync(join(root, "src"), { recursive: true });
  mkdirSync(join(root, "docs/plans", stem), { recursive: true });
  writeFileSync(join(root, "src/greet.ts"), GREET);
  const index = {
    schemaVersion: 2,
    citations: [
      { id: "C1", kind: "source", path: "src/greet.ts", startLine: 1, endLine: 4, sha256: createHash("sha256").update(GREET).digest("hex") },
      { id: "C2", kind: "self" },
    ],
    coverage: [{ id: "V1", paths: ["src/greet.ts"], citationIds: ["C1"], state: "inspected" }],
    frontier: [],
    flows: [],
    noRuntimeFlowReason: "a pure function",
    baseline: { revision: "fixture", dirty: [], checks: [{ command: "bun test", exit: 0, result: "fixture baseline" }] },
  };
  writeFileSync(join(root, "docs/plans", stem, `${stem}.evidence-index.md`), `# Evidence index: Greeting\n\n\`\`\`json\n${JSON.stringify(index, null, 2)}\n\`\`\`\n`);
  const before = greetingPlan();
  expect(requiredCheckIds(parsePlan(before).todos[1])).toEqual(["acceptance", "qa:happy", "qa:failure", "qa:interrupted"]);

  const after = copyExactText(before, "T1", exactText(fixInducedExample()));
  writeFileSync(join(root, plan), after);
  const result = validatePlan(plan, { root });
  expect(result.errors).toEqual([]);
  expect(result.exitCode).toBe(0);
  const todo = parsePlan(after).todos.find((t) => t.id === "T1");
  if (todo === undefined) throw new Error("the fixture plan has no todo T1 after the Exact text copy");
  expect(requiredCheckIds(todo)).toEqual(["acceptance", "qa:happy", "qa:failure"]);
});

/** A numbered Workflow step that a test finds by its bold label, with the step number and the names it must hold. */
type LabelledStep = { skill: string; number: number; label: string; names: string[] };

/** plan-writer's step for a change to a plan that is being built. */
const UNDER_BUILD_STEP: LabelledStep = {
  skill: "plan-writer",
  number: 23,
  label: "Change under build.",
  names: ["`References`", "`PASSED_TODO_CHANGED`", "`status: planned`"],
};

function skillText(skill: string): string {
  const found = locate(skill);
  if (!found) throw new Error(`${skill}: no SKILL.md found`);
  return readFileSync(join(found.dir, "SKILL.md"), "utf8");
}

/** The numbered steps of the `## Workflow` section. A step runs on over its indented lines. */
function workflowSteps(text: string): { number: number; text: string }[] {
  const steps: { number: number; text: string }[] = [];
  let inWorkflow = false;
  let current: { number: number; text: string } | null = null;
  for (const line of text.split("\n")) {
    if (/^## /.test(line)) {
      inWorkflow = line.slice(3).trim() === "Workflow";
      current = null;
      continue;
    }
    if (!inWorkflow) continue;
    const item = /^(\d+)\. (.*)$/.exec(line);
    if (item) {
      current = { number: Number(item[1]), text: item[2] };
      steps.push(current);
    } else if (current && /^\s+\S/.test(line)) {
      current.text += `\n${line.trim()}`;
    } else if (line.trim() !== "") {
      current = null;
    }
  }
  return steps;
}

/** What the text lacks of the step: the step itself, its number, and each name the step does not hold. */
function stepGaps(text: string, step: LabelledStep): string[] {
  const found = workflowSteps(text).find((s) => s.text.startsWith(`**${step.label}**`));
  if (!found) return [`no Workflow step starts with **${step.label}**`];
  const gaps = found.number === step.number ? [] : [`**${step.label}** is step ${found.number}, not ${step.number}`];
  return [...gaps, ...step.names.filter((name) => !found.text.includes(name)).map((name) => `step ${found.number} does not name ${name}`)];
}

/** A copy of the text without the numbered step that starts with the label. */
function withoutStep(text: string, label: string): string {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => /^\d+\. /.test(line) && line.replace(/^\d+\. /, "").startsWith(`**${label}**`));
  if (start < 0) return text;
  let end = start + 1;
  while (end < lines.length && /^\s+\S/.test(lines[end])) end++;
  return [...lines.slice(0, start), ...lines.slice(end)].join("\n");
}

test("plan-writer: the under-build step keeps done todos, ids, and boxes", () => {
  expect(stepGaps(skillText(UNDER_BUILD_STEP.skill), UNDER_BUILD_STEP)).toEqual([]);
});

test("plan-writer: a copy without the under-build step is reported", () => {
  const text = skillText(UNDER_BUILD_STEP.skill);
  const copy = withoutStep(text, UNDER_BUILD_STEP.label);
  // The copy drops that one step and keeps every other step.
  const numbers = (t: string) => workflowSteps(t).map((s) => s.number);
  expect(numbers(text)).toContain(UNDER_BUILD_STEP.number);
  expect(numbers(copy)).toEqual(numbers(text).filter((n) => n !== UNDER_BUILD_STEP.number));
  expect(stepGaps(copy, UNDER_BUILD_STEP)).toEqual([`no Workflow step starts with **${UNDER_BUILD_STEP.label}**`]);
});

/** plan-builder's step for a plan change that the owner asks for during a build. */
const PLAN_CHANGE_STEP: LabelledStep = {
  skill: "plan-builder",
  number: 10,
  label: "Plan change.",
  names: ["plan-writer", "plan-reviewer", "--event block", "--event amend", "CHECKPOINT"],
};

test("plan-builder: the plan-change step names the writer, the reviewer, the amend receipt, and the checkpoint", () => {
  expect(stepGaps(skillText(PLAN_CHANGE_STEP.skill), PLAN_CHANGE_STEP)).toEqual([]);
});

test("plan-builder: a copy without the plan-change step is reported", () => {
  const text = skillText(PLAN_CHANGE_STEP.skill);
  const copy = withoutStep(text, PLAN_CHANGE_STEP.label);
  // The copy drops that one step, with its indented parts, and keeps every other step.
  const numbers = (t: string) => workflowSteps(t).map((s) => s.number);
  expect(numbers(text)).toContain(PLAN_CHANGE_STEP.number);
  expect(numbers(copy)).toEqual(numbers(text).filter((n) => n !== PLAN_CHANGE_STEP.number));
  expect(stepGaps(copy, PLAN_CHANGE_STEP)).toEqual([`no Workflow step starts with **${PLAN_CHANGE_STEP.label}**`]);
});

/** plan-builder's step for a new build, which checks the branch before the baseline. */
const NEW_BUILD_STEP: LabelledStep = {
  skill: "plan-builder",
  number: 2,
  label: "New build",
  names: ["Branch section", "--todo T0"],
};

/** The verdict lines of plan-builder's two reply blocks for a stop of the branch rule. */
const BRANCH_REPLIES = ["PLAN-BUILD: BLOCKED (branch <branch>)", "PLAN-BUILD: CHECKPOINT (<next todo>; git switch -c <branch> exited <code>)"];

/** A copy of the text without the `markdown` block whose first line is the verdict. */
function withoutReplyBlock(text: string, verdict: string): string {
  const lines = text.split("\n");
  const start = lines.findIndex((line, i) => line === "```markdown" && lines[i + 1] === verdict);
  const end = start < 0 ? -1 : lines.indexOf("```", start + 1);
  if (end < 0) return text;
  return [...lines.slice(0, start), ...lines.slice(end + 1)].join("\n");
}

test("plan-builder: the new-build step checks the branch before the baseline", () => {
  const text = skillText(NEW_BUILD_STEP.skill);
  expect(stepGaps(text, NEW_BUILD_STEP)).toEqual([]);
  const step = workflowSteps(text).find((s) => s.text.startsWith(`**${NEW_BUILD_STEP.label}**`))?.text ?? "";
  const branch = step.indexOf("Branch section");
  // The step reaches the Branch section before the baseline and before it writes the build file.
  expect(step.indexOf("capture-build-state.ts")).toBeGreaterThan(branch);
  expect(step.indexOf("`<stem>.build.md`")).toBeGreaterThan(branch);
});

test("plan-builder: a copy without a branch reply block is reported", () => {
  const text = skillText("plan-builder");
  for (const verdict of BRANCH_REPLIES) {
    const copy = withoutReplyBlock(text, verdict);
    // The copy drops that one block and keeps every other fenced block.
    expect({ verdict, blocks: fencedBlocks(copy).length }).toEqual({ verdict, blocks: fencedBlocks(text).length - 1 });
    expect({ verdict, skill: replyBlocks(text, verdict).length, copy: replyBlocks(copy, verdict).length }).toEqual({ verdict, skill: 1, copy: 0 });
  }
});

/** The most bytes plan-builder's SKILL.md and references/receipts.md may hold together. */
const BUILDER_BYTE_BUDGET = 50713;

/** The size the slop reference stays under, in bytes. */
const SLOP_REFERENCE_CAP = 3072;

/** The two forms of skipping a hook that the NEVER list must forbid. */
const HOOK_SKIP_FORMS = ["--no-verify", "LEFTHOOK=0"];

const builderDir = join(repo, "skills/planning/plan-builder");

function builderFile(path: string): string {
  return readFileSync(join(builderDir, path), "utf8");
}

/** The excess over the byte budget of the skill and the receipts reference, in bytes. */
function budgetGaps(skill: string, receipts: string): string[] {
  const bytes = Buffer.byteLength(skill, "utf8") + Buffer.byteLength(receipts, "utf8");
  return bytes <= BUILDER_BYTE_BUDGET ? [] : [`SKILL.md and references/receipts.md are ${bytes - BUILDER_BYTE_BUDGET} bytes over ${BUILDER_BYTE_BUDGET}`];
}

/** What the todo child lacks: the scan by its installed path, and the rule on running checks twice. */
function todoChildGaps(text: string): string[] {
  const line = text.split("\n").find((l) => l.startsWith("- **Todo child.**"));
  if (line === undefined) return ["no Todo child line"];
  const gaps: string[] = [];
  if (!line.includes("`bun <this-skill-base>/scripts/slop-scan.ts <plan> --message <message> &&`")) gaps.push("the Todo child does not name the scan");
  if (!line.includes("even where a rule says not to run checks twice")) gaps.push("the Todo child does not hold the rule on running checks twice");
  return gaps;
}

/** Whether step 3 lists the bullet on a `blocked` receipt before the first bullet on `nextTodo`. */
function stepThreeGaps(text: string): string[] {
  const step = workflowSteps(text).find((s) => s.number === 3);
  if (!step) return ["no step 3"];
  const lines = step.text.split("\n");
  const blocked = lines.findIndex((l) => l.startsWith("- The last receipt is `blocked`"));
  const next = lines.findIndex((l) => l.startsWith("- `nextTodo`"));
  if (blocked < 0) return ["step 3 has no bullet on a `blocked` receipt"];
  return next >= 0 && blocked > next ? ["step 3 lists the `blocked` bullet after the first `nextTodo` bullet"] : [];
}

/** The hook skip forms that no NEVER line names. */
function hookSkipGaps(text: string): string[] {
  const never = text.split("\n").filter((l) => l.startsWith("- NEVER "));
  return HOOK_SKIP_FORMS.filter((form) => !never.some((l) => l.includes(`\`${form}\``))).map((form) => `the NEVER list does not name \`${form}\``);
}

/** The step 3 bullet that sends the wave keys to the parallel reference. */
const PARALLEL_POINTER = "- `receipt`, `kept`, `launched`, `ready`, or `parallel`: follow [references/parallel.md](references/parallel.md).";

/** Whether step 3 holds the parallel pointer ahead of its `recoveryRequired` bullet. */
function parallelPointerGaps(text: string): string[] {
  const step = workflowSteps(text).find((s) => s.number === 3);
  if (!step) return ["no step 3"];
  const lines = step.text.split("\n").map((l) => l.trim());
  const pointer = lines.indexOf(PARALLEL_POINTER);
  const recovery = lines.findIndex((l) => l.startsWith("- `recoveryRequired`"));
  if (pointer < 0) return ["step 3 has no pointer to references/parallel.md"];
  return recovery >= 0 && pointer > recovery ? ["step 3 lists the parallel pointer after the `recoveryRequired` bullet"] : [];
}

/** What the slot child's task text in the parallel reference lacks: the `--slot` command or the override sentence. */
function slotTaskGaps(reference: string): string[] {
  const start = reference.indexOf("## Slot child task");
  if (start < 0) return ["no Slot child task section"];
  const end = reference.indexOf("\n## ", start + 1);
  const block = /```text\n([\s\S]*?)```/.exec(reference.slice(start, end < 0 ? undefined : end))?.[1];
  if (block === undefined) return ["no task text"];
  const gaps: string[] = [];
  if (!block.includes("scripts/validate-plan.ts <plan> --todo T<n> --root <project> --slot <slot path>")) gaps.push("the task text has no --slot command");
  if (!block.includes("What that command prints overrides the ordinary child rules.")) gaps.push("the task text has no override sentence");
  return gaps;
}

/** What the `kept` section of the parallel reference lacks: no child, nothing run, and a CHECKPOINT that names the commit. */
function keptGaps(reference: string): string[] {
  const start = reference.indexOf("## `kept`");
  if (start < 0) return ["no kept section"];
  const end = reference.indexOf("\n## ", start + 1);
  const section = reference.slice(start, end < 0 ? undefined : end);
  const gaps: string[] = [];
  if (!section.includes("Launch no child and run nothing.")) gaps.push("the kept section does not say to launch no child and run nothing");
  if (!section.includes("`PLAN-BUILD: CHECKPOINT (T<n>; kept slot commit <sha> needs a recheck)`")) gaps.push("the kept section does not stop with a CHECKPOINT that names the commit");
  return gaps;
}

describe("plan-builder: parallel waves", () => {
  test("kept launches no child and stops with a CHECKPOINT that names the commit; a copy that launches a child is reported", () => {
    const reference = builderFile("references/parallel.md");
    expect(keptGaps(reference)).toEqual([]);
    expect(keptGaps(reference.replace("Launch no child and run nothing.", "Launch a todo child for `nextTodo`."))).toEqual(["the kept section does not say to launch no child and run nothing"]);
    expect(keptGaps(reference.replace("## `kept`", "## Kept"))).toEqual(["no kept section"]);
  });

  test("step 3 points to references/parallel.md ahead of recovery", () => {
    expect(parallelPointerGaps(builderFile("SKILL.md"))).toEqual([]);
  });

  test("a copy without the pointer, or with it below recovery, is reported", () => {
    const lines = builderFile("SKILL.md").split("\n");
    const pointer = lines.findIndex((l) => l.trim() === PARALLEL_POINTER);
    expect(pointer).toBeGreaterThan(-1);
    const without = [...lines.slice(0, pointer), ...lines.slice(pointer + 1)];
    expect(parallelPointerGaps(without.join("\n"))).toEqual(["step 3 has no pointer to references/parallel.md"]);
    const moved = [...without.slice(0, pointer + 1), lines[pointer], ...without.slice(pointer + 1)];
    expect(parallelPointerGaps(moved.join("\n"))).toEqual(["step 3 lists the parallel pointer after the `recoveryRequired` bullet"]);
  });

  test("the slot child's task text holds the --slot command and the override sentence", () => {
    const reference = builderFile("references/parallel.md");
    expect(slotTaskGaps(reference)).toEqual([]);
    const broken = reference.replace(" --slot <slot path>", "").replace("What that command prints overrides the ordinary child rules.", "Follow the ordinary child rules.");
    expect(slotTaskGaps(broken)).toEqual(["the task text has no --slot command", "the task text has no override sentence"]);
  });
});

/** The links of a reference that point at a file of its own folder. */
function ownFolderLinks(text: string, dir: string): string[] {
  return [...text.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)].map((m) => m[1]).filter((link) => !/^[a-z]+:/i.test(link) && dirname(resolve(dir, link)) === dir);
}

describe("plan-builder: slop flow", () => {
  test("SKILL.md and references/receipts.md stay within their byte budget", () => {
    expect(budgetGaps(builderFile("SKILL.md"), builderFile("references/receipts.md"))).toEqual([]);
  });

  test("the budget check reports the excess in bytes when 700 bytes are added to the skill", () => {
    const skill = builderFile("SKILL.md");
    const receipts = builderFile("references/receipts.md");
    const excess = Buffer.byteLength(skill, "utf8") + 700 + Buffer.byteLength(receipts, "utf8") - BUILDER_BYTE_BUDGET;
    expect(excess).toBeGreaterThan(0);
    expect(budgetGaps(skill + "x".repeat(700), receipts)).toEqual([`SKILL.md and references/receipts.md are ${excess} bytes over ${BUILDER_BYTE_BUDGET}`]);
  });

  test("references/slop.md is small, linked from SKILL.md, and names the four things of the judgment read", () => {
    const slop = builderFile("references/slop.md");
    expect(Buffer.byteLength(slop, "utf8")).toBeLessThan(SLOP_REFERENCE_CAP);
    expect(builderFile("SKILL.md")).toContain("[references/slop.md](references/slop.md)");
    for (const part of ["a defensive check that is abnormal for its area", "deep nesting", "a new function that repeats an existing one", "style that differs from its file"]) {
      expect({ part, found: slop.includes(part) }).toEqual({ part, found: true });
    }
  });

  test("the todo child names the scan and the rule on running checks twice", () => {
    expect(todoChildGaps(builderFile("SKILL.md"))).toEqual([]);
  });

  test("step 3 stops on a blocked receipt before it launches a todo", () => {
    expect(stepThreeGaps(builderFile("SKILL.md"))).toEqual([]);
  });

  test("a copy with the blocked bullet below the nextTodo bullets is reported", () => {
    const lines = builderFile("SKILL.md").split("\n");
    const blocked = lines.findIndex((l) => l.trim().startsWith("- The last receipt is `blocked`"));
    const gate = lines.findIndex((l) => l.trim().startsWith("- `nextTodo` is a final gate"));
    expect(blocked).toBeGreaterThan(-1);
    expect(gate).toBeGreaterThan(blocked);
    const moved = [...lines.slice(0, blocked), ...lines.slice(blocked + 1, gate + 1), lines[blocked], ...lines.slice(gate + 1)];
    expect(moved.length).toBe(lines.length);
    expect(stepThreeGaps(moved.join("\n"))).toEqual(["step 3 lists the `blocked` bullet after the first `nextTodo` bullet"]);
  });

  test("the NEVER list forbids both forms of skipping a hook", () => {
    expect(hookSkipGaps(builderFile("SKILL.md"))).toEqual([]);
  });

  test("a copy without the NEVER line on hooks reports both forms as missing", () => {
    const text = builderFile("SKILL.md");
    const copy = text
      .split("\n")
      .filter((l) => !l.startsWith("- NEVER skip a hook"))
      .join("\n");
    expect(copy.length).toBeLessThan(text.length);
    expect(hookSkipGaps(copy)).toEqual(HOOK_SKIP_FORMS.map((form) => `the NEVER list does not name \`${form}\``));
  });

  test("references/receipts.md links to no file of its own folder", () => {
    const dir = join(builderDir, "references");
    expect(ownFolderLinks(builderFile("references/receipts.md"), dir)).toEqual([]);
    // A link to a file beside it is found.
    expect(ownFolderLinks("See [slop](slop.md) and [contract](../../plan-review/references/validator-contract.md).", dir)).toEqual(["slop.md"]);
  });
});

/** The rows of the `## Weight` table in a differences reference, each with its weight. */
function weightRows(text: string): { difference: string; weight: string }[] {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === "## Weight");
  if (start < 0) return [];
  const rows: { difference: string; weight: string }[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^## /.test(line)) break;
    const row = /^\| (.+?) \| ([a-z]+) \|$/.exec(line);
    if (row) rows.push({ difference: row[1], weight: row[2] });
  }
  return rows;
}

/** What the plan-result-review and plan-writer texts lack of the rules on lint, hook, and CI configuration. */
function qualityConfigGaps(differences: string, resultReview: string, writer: string): string[] {
  const gaps: string[] = [];
  const row = weightRows(differences).find((r) => /lint/.test(r.difference) && /hook/.test(r.difference) && /CI/.test(r.difference));
  if (!row) gaps.push("the Weight table has no row for lint, hook, and CI configuration");
  else if (row.weight !== "blocking") gaps.push(`the lint, hook, and CI row is ${row.weight}, not blocking`);
  const five = workflowSteps(resultReview).find((s) => s.number === 5);
  if (!five?.text.includes("deploy, CI, lint, and hook files")) gaps.push("step 5 of plan-result-review does not name lint and hook files as strict");
  const baseline = workflowSteps(writer).find((s) => s.number === 5);
  if (!baseline?.text.includes("`quality-gates`")) gaps.push("step 5 of plan-writer does not name `quality-gates`");
  else if (!baseline.text.includes("run or install nothing")) gaps.push("step 5 of plan-writer does not say to run or install nothing");
  return gaps;
}

describe("quality config", () => {
  const differences = () => readFileSync(join(repo, "skills/planning/plan-result-review/references/differences.md"), "utf8");

  test("plan-result-review weighs a weakened lint, hook, or CI check as blocking, and plan-writer names quality-gates in its baseline", () => {
    expect(qualityConfigGaps(differences(), skillText("plan-result-review"), skillText("plan-writer"))).toEqual([]);
  });

  test("a copy without the Weight row, or with the row weighed as recorded, is reported", () => {
    const text = differences();
    const rows = weightRows(text).length;
    const without = text
      .split("\n")
      .filter((l) => !l.startsWith("| A check weakened in lint, hook, or CI configuration |"))
      .join("\n");
    // The copy drops that one row and keeps every other row.
    expect(weightRows(without).length).toBe(rows - 1);
    expect(qualityConfigGaps(without, skillText("plan-result-review"), skillText("plan-writer"))).toEqual(["the Weight table has no row for lint, hook, and CI configuration"]);
    const recorded = text.replace("| A check weakened in lint, hook, or CI configuration | blocking |", "| A check weakened in lint, hook, or CI configuration | recorded |");
    expect(qualityConfigGaps(recorded, skillText("plan-result-review"), skillText("plan-writer"))).toEqual(["the lint, hook, and CI row is recorded, not blocking"]);
  });

  test("copies without the strict files or without quality-gates are reported", () => {
    const review = skillText("plan-result-review").replace("deploy, CI, lint, and hook files", "deploy and CI files");
    const writer = skillText("plan-writer").replace(/ When the project has no lint command[^.]*\./, "");
    expect(qualityConfigGaps(differences(), review, writer)).toEqual(["step 5 of plan-result-review does not name lint and hook files as strict", "step 5 of plan-writer does not name `quality-gates`"]);
  });
});
