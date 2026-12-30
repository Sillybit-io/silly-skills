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
 * The `research note`, `sending research to plan-researcher`, and `worked
 * research traces` tests check plan-writer's external-research reference: each
 * rule by its text, each against a broken copy, and each shipped trace parsed
 * into launches, allowances, loads, accepts, rejects, and direct lookups. The
 * `cedar fixture` tests replay those traces in a disposable workspace, so the
 * notes, the names, and the directories can be checked on disk. The `three
 * wrappers` tests check that every plan-writer wrapper holds the same research
 * sentence and no single-launch rule.
 *
 * The `plan-review: delegated research` tests check the same rules in
 * plan-review's writer contract for the reviewer: Checks A and F share one
 * list, a note is only a lead, the reviewer writes no note, and nothing needs
 * plan-writer. Its worked traces go through the same parser and fixture, with
 * the reviewer's own checks: a source check after each accepted note, no
 * judgment in a question, and no OKAY over an unverified required source.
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
 *
 * The `plan-result-review: later rounds` tests check that plan-result-review
 * gives its rules for a round after the second, and that a copy whose steps 3
 * and 10 name round 2 only is reported and makes the coordinator double refuse
 * round 3.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { skillText as builderText, laterRoundGaps, runFixRequest, summary } from "./owner-requests/coordinator-double.ts";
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
    return (
      existsSync(sidecar) &&
      readFileSync(sidecar, "utf8")
        .split(/\r?\n/)
        .some((line) => line.trim() === skill)
    );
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
      for (const persona of personas) {
        const copy = join(root, "agents", persona);
        cpSync(join(repo, "agents", persona), copy, { recursive: true });
        // This fixture contains just the selected skill, not the other specialties.
        if (persona === "plan-researcher") writeFileSync(join(copy, "skill"), `${skill}\n`);
      }
      const agentBadge = personas.length > 0 ? `![Agents: ${personas.length}](https://img.shields.io/badge/agents-${personas.length}-blue)\n` : "";
      writeFileSync(join(root, "README.md"), `# Catalogue\n\n![Skills: 1](https://img.shields.io/badge/skills-1-blue)\n${agentBadge}`);

      const result = validate(root);
      expect(result.errors).toEqual([]);
      expect(result.skillCount).toBe(1);
      expect(result.agentCount).toBe(personas.length);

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
  "plan-writer": 39703 + 2458, // budget: 2458 bytes, the measured size after the size and memory rules
  "plan-builder": 20611 + 8633, // budget: 8633 bytes, the measured size after the pull request path
  "plan-loop": 9317 + 300, // budget: 300 bytes
  "plan-result-review": 14682 + 158, // budget: 158 bytes, the measured size after the later-round rules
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
  ["accepted-notes", /and for each note you accepted from a child/],
  ["verified-cited", /`verified` and its handle names the version the project uses\. Cite a matching row as an `external` citation with the ledger's link, read time, and quote/],
  ["no-second-fetch", /A matching row that no todo's Acceptance depends on needs no second fetch/],
  ["version-unverified", /handle names no version, such as `rolling <date>`, or a version other than the one the project uses, as `unverified`/],
  ["reopen", /Open a source again only for a row the plan relies on: when a todo's Acceptance depends on its claim, or when the row is `unverified`/],
  ["no-search-rerun", /Never rerun a search the note lists/],
  ["named", /Name the note under `## Research`/],
  ["code-citation", /A ledger row never stands in for a code citation/],
];

/** The text of one `## ` section of a markdown file, up to the next `## ` heading. */
function sectionOf(text: string, heading: string): string | null {
  const start = text.indexOf(`## ${heading}`);
  if (start < 0) return null;
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start, end < 0 ? undefined : end);
}

/** Returns the rules the `## A research note` section of an external-research reference lacks. */
function researchNoteGaps(reference: string): string[] {
  const section = sectionOf(reference, "A research note");
  if (section === null) return ["section"];
  return RESEARCH_NOTE_RULES.filter(([, rule]) => !rule.test(section)).map(([id]) => id);
}

describe("plan-writer: research note", () => {
  const reference = readFileSync(join(repo, "skills/planning/plan-writer/references/external-research.md"), "utf8");

  test("the section holds every rule: a matching verified row needs no second fetch, and a row the plan relies on with a missing or other version is opened again", () => {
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
  ["required-first", /List the questions this pass needs, required ones first/],
  ["drop-settled", /Drop a question that the code, the Evidence index, a note the request or the owner names, or an owner answer already settles/],
  ["nothing-left", /When nothing is left, launch nothing and load nothing/],
  ["topics", /Independent topics stay apart, even when they need the same specialty/],
  ["eligible", /A topic goes to a child only when the request asks for web research on that topic, or when the topic needs at least three sources/],
  ["small-lookup", /Every other topic is a small lookup: do it yourself/],
  ["no-mixed", /Mixed domains or spare capacity never make a topic eligible/],
  ["one-per-line", /Write one question per line, in public-safe words, with only the constraints its answer needs/],
  ["no-skill-name", /Name no research skill and no skill path/],
  ["assurance", /A checkout, a file listing, a web page, or a note never gives this assurance/],
  ["no-assurance", /Without it, or when it names another workspace or run, launch no child/],
  ["roster", /Never assign a name in the inventory or the roster, and never reuse one, even after a failure/],
  ["handoff", /Each launch carries the full handoff: the assurance as given, the workspace, run, and topic identifiers, the one assigned basename, the topic's source and row allowance, and its questions/],
  ["ceiling", /At most three children run at once\. Three is a ceiling, not a target/],
  ["batch-order", /Launch a batch only after every child of the batch before it has replied or was refused/],
  ["budget", /One pass shares a ceiling of 40 sources and 40 ledger rows across every delegated topic, follow-up batches included/],
  ["split", /Three topics at the full ceiling get 14, 13, and 13/],
  ["debit", /Debit an allowance at launch, not when the child succeeds/],
  ["no-retry", /There is no automatic retry/],
  ["new-pass", /A confirmed default opens none/],
  ["bind", /Bind each reply to its launch by the assignment, never by the order replies arrive/],
  ["reject-before-read", /stop the affected writes and reject the affected replies before reading them/],
  ["readback", /Read back the assigned note while the isolation still holds/],
  ["readback-match", /Check its topic, its questions, and its row counts against the reply[^.]*\. A note that fails this check is partial: reject it/],
  ["advice", /A recommendation in it is advice, never a verified contract/],
  ["missing-only", /keep every accepted note and look up only the evidence still missing, yourself/],
  ["no-fallback", /Write no fallback note and launch no second child for that topic/],
  ["no-foreign-note", /Never put a note this run's children did not write in place of a reply, such as an older note in `docs\/plans\/research\/`\./],
  ["browser", /the project's approved Camofox browser first/],
  ["failed-close", /When a tab you opened will not close, record that and open no further page for that topic/],
  ["gaps", /An optional question left open is a gap under `## Research`, not a frontier item/],
];

/** Text of the single-launch rules this section replaced; none may come back. */
const SINGLE_LAUNCH = [/to one `plan-researcher` launch/, /One more launch follows/];

/** Returns the rules the `## Sending research to plan-researcher` section of an external-research reference lacks, and any single-launch rule it still holds. */
function researcherLaunchGaps(reference: string): string[] {
  const section = sectionOf(reference, "Sending research to plan-researcher");
  if (section === null) return ["section"];
  const gaps = RESEARCHER_LAUNCH_RULES.filter(([, rule]) => !rule.test(section)).map(([id]) => id);
  if (SINGLE_LAUNCH.some((rule) => rule.test(reference))) gaps.push("single-launch");
  return gaps;
}

describe("plan-writer: sending research to plan-researcher", () => {
  const reference = readFileSync(join(repo, "skills/planning/plan-writer/references/external-research.md"), "utf8");

  test("the section holds every rule, before the research-note section, and no single-launch rule is left", () => {
    expect(researcherLaunchGaps(reference)).toEqual([]);
    expect(reference.indexOf("## Sending research to plan-researcher")).toBeLessThan(reference.indexOf("## A research note"));
  });

  test("a copy that delegates every topic unconditionally, or by mixed domains, is reported", () => {
    const broken = reference
      .replace("A topic goes to a child only when the request asks for web research on that topic, or when the topic needs at least three sources.", "Send every topic to a child.")
      .replace("Mixed domains or spare capacity never make a topic eligible.", "A topic that mixes domains always goes to a child.");
    expect(broken).not.toBe(reference);
    expect(researcherLaunchGaps(broken)).toEqual(["eligible", "no-mixed"]);
  });

  test("a copy that brings back one launch, retries a failed topic, or reads the whole web again after a failure is reported", () => {
    const broken = reference
      .replace("A new pass opens only", "One more launch follows the owner's answers. A new pass opens only")
      .replace("There is no automatic retry", "A failed topic is retried")
      .replace("keep every accepted note and look up only the evidence still missing, yourself", "read the web again for every topic");
    expect(researcherLaunchGaps(broken)).toEqual(["no-retry", "missing-only", "single-launch"]);
    expect(researcherLaunchGaps(reference.replace("## Sending research to plan-researcher", "## Researcher"))).toEqual(["section"]);
  });

  test("a copy that lets a reply stand in for an older note the request or the owner names is reported", () => {
    const broken = reference.replace("such as an older note in `docs/plans/research/`.", "such as an older note in `docs/plans/research/`, unless the request or the owner names it.");
    expect(broken).not.toBe(reference);
    expect(researcherLaunchGaps(broken)).toEqual(["no-foreign-note"]);
  });
});

/** The research skills a researcher child may load. */
const RESEARCH_SKILLS = ["idea-research", "technical-research", "ui-ux-research"] as const;

test("the researcher is discoverable by each specialty, not a partial name", () => {
  for (const skill of RESEARCH_SKILLS) expect(personasFor(skill)).toEqual(["plan-researcher"]);
  expect(personasFor("research")).not.toContain("plan-researcher");
});

type TraceLaunch = { topic: number; batch: number; handoff: boolean; workspace: string; run: string; name: string; sources: number; rows: number; question: string };
type TraceEvent =
  | { kind: "assurance"; complete: boolean; workspace: string; run: string; inventory: string }
  | { kind: "no-assurance" }
  | { kind: "launch"; launch: TraceLaunch }
  | { kind: "refused"; topic: number }
  | { kind: "child"; topic: number; loads: string[]; path: string | null; reply: ReplyCounts | null; noteRows: number | null }
  | { kind: "accept"; topic: number; path: string }
  | { kind: "reject"; topic: number; readback: { found: number; named: number } | null }
  | { kind: "close-failed"; topic: number }
  | { kind: "direct"; target: string }
  | { kind: "drop"; target: string }
  | { kind: "frontier" }
  | { kind: "open" }
  | { kind: "isolation-lost" }
  | { kind: "stop" }
  | { kind: "list"; topics: number }
  | { kind: "confirmed" }
  | { kind: "names-notes" }
  | { kind: "never-cites"; path: string }
  | { kind: "verify"; topic: number }
  | { kind: "unverified" }
  | { kind: "verdict"; verdict: string }
  | { kind: "caller-write"; path: string }
  | { kind: "other"; line: string };
/** The counts a `WRITTEN` reply names: its rows, and how many are verified and unverified. */
type ReplyCounts = { rows: number; verified: number; unverified: number };
/** One worked trace: its id, its events, and the callers its lines name, `writer` or `reviewer`. */
type Trace = { id: string; events: TraceEvent[]; callers: string[] };

const ASSURANCE = /^operator: assurance workspace (\S+), run (\S+), dir docs\/plans\/research\/, inventory (\S+), link-free, regular text only, sole assigner (?:writer|reviewer)$/;

/** Each action a trace line may name: its pattern and the event it reads as. */
const TRACE_ACTIONS: readonly (readonly [RegExp, (m: RegExpExecArray) => TraceEvent])[] = [
  [
    /^operator: assurance(.*)$/,
    (m) => {
      const full = ASSURANCE.exec(`operator: assurance${m[1]}`);
      return { kind: "assurance", complete: full !== null, workspace: full?.[1] ?? "", run: full?.[2] ?? "", inventory: full?.[3] ?? "" };
    },
  ],
  [/^operator: no assurance/, () => ({ kind: "no-assurance" })],
  [/^operator: a link replaces/, () => ({ kind: "isolation-lost" })],
  [
    /^(?:writer|reviewer): launch topic (\d+), batch (\d+), (.*): "([^"]+)"$/,
    (m) => {
      const fields = m[3] as string;
      const field = (re: RegExp) => re.exec(fields)?.[1] ?? "";
      return {
        kind: "launch",
        launch: { topic: Number(m[1]), batch: Number(m[2]), handoff: fields.includes("assurance as given"), workspace: field(/workspace (\S+?),/), run: field(/run (\S+?),/), name: field(/name (\S+?),/), sources: Number(field(/(\d+) sources/) || 0), rows: Number(field(/(\d+) rows/) || 0), question: m[4] as string },
      };
    },
  ],
  [/^host: refuses topic (\d+)$/, (m) => ({ kind: "refused", topic: Number(m[1]) })],
  [
    /^child (\d+): loads ([a-z, -]+); replies (.*)$/,
    (m) => {
      const reply = m[3] as string;
      const counts = /^WRITTEN \S+ \((\d+) rows; (\d+) verified, (\d+) unverified\)(?:; the note holds (\d+) rows)?$/.exec(reply);
      return {
        kind: "child",
        topic: Number(m[1]),
        loads: m[2] === "nothing" ? [] : (m[2] as string).split(/,\s*/),
        path: /^WRITTEN (\S+)/.exec(reply)?.[1] ?? null,
        reply: counts ? { rows: Number(counts[1]), verified: Number(counts[2]), unverified: Number(counts[3]) } : null,
        noteRows: counts?.[4] === undefined ? null : Number(counts[4]),
      };
    },
  ],
  [/^(?:writer|reviewer): accept topic (\d+) (\S+)$/, (m) => ({ kind: "accept", topic: Number(m[1]), path: m[2] as string })],
  [
    /^(?:writer|reviewer): reject topic (\d+) — (.*)$/,
    (m) => {
      const counts = /^the readback counts (\d+) rows, not the (\d+) the reply names$/.exec(m[2] as string);
      return { kind: "reject", topic: Number(m[1]), readback: counts ? { found: Number(counts[1]), named: Number(counts[2]) } : null };
    },
  ],
  [/^(?:writer|reviewer): close fails for topic (\d+) — recorded; no further page for topic \1$/, (m) => ({ kind: "close-failed", topic: Number(m[1]) })],
  [/^(?:writer|reviewer): direct (topic \d+|"[^"]+") — /, (m) => ({ kind: "direct", target: m[1] as string })],
  [/^(?:writer|reviewer): drop (topic \d+|"[^"]+") — /, (m) => ({ kind: "drop", target: m[1] as string })],
  [/^(?:writer|reviewer): frontier "/, () => ({ kind: "frontier" })],
  [/^(?:writer|reviewer): open "/, () => ({ kind: "open" })],
  [/^(?:writer|reviewer): stop — /, () => ({ kind: "stop" })],
  [/^(?:writer|reviewer): list (\d+) topics?, /, (m) => ({ kind: "list", topics: Number(m[1]) })],
  [/^owner: confirms the recorded default$/, () => ({ kind: "confirmed" })],
  [/^(?:writer|reviewer): research names the \w+ notes? beside their sources$/, () => ({ kind: "names-notes" })],
  [/^(?:writer|reviewer): never cites (\S+) in place of topic \d+$/, (m) => ({ kind: "never-cites", path: m[1] as string })],
  [/^reviewer: verify topic (\d+) — /, (m) => ({ kind: "verify", topic: Number(m[1]) })],
  [/^reviewer: unverified "/, () => ({ kind: "unverified" })],
  [/^reviewer: note "[^"]+" — optional/, () => ({ kind: "open" })],
  [/^reviewer: verdict (OKAY|REJECT|INCOMPLETE) — /, (m) => ({ kind: "verdict", verdict: m[1] as string })],
  [/^(?:writer|reviewer): write (\S+)$/, (m) => ({ kind: "caller-write", path: m[1] as string })],
];

/** Reads one action line of a worked trace, without its number. */
function traceEvent(action: string): TraceEvent {
  for (const [pattern, read] of TRACE_ACTIONS) {
    const m = pattern.exec(action);
    if (m) return read(m);
  }
  return { kind: "other", line: action };
}

/** Parses every fenced block of the `Worked traces` section into a trace. */
function tracesOf(reference: string): Trace[] {
  const section = sectionOf(reference, "Worked traces") ?? "";
  return fencedBlocks(section).map((block) => {
    const actions = block.lines.slice(1).map((line) => line.replace(/^\d+\. /, ""));
    const callers = [...new Set(actions.flatMap((action) => /^(writer|reviewer): /.exec(action)?.[1] ?? []))];
    return { id: (block.lines[0] ?? "").split(" — ")[0] as string, events: actions.map(traceEvent), callers };
  });
}

const NOTE_DIR = "docs/plans/research/";

/**
 * Checks one trace against the reference's rules: launches only under a
 * complete assurance for the same workspace and run, the full handoff on every
 * launch, at most three per batch, a shared 40/40 budget with positive
 * allowances, unique names that hold the run, one research skill per child,
 * no second launch of a topic, a batch only after every child of the batches
 * before it replied or was refused, a reply with its row counts within its
 * allowance, a child with no usable skill that only refuses, an accept only
 * for the assigned path while the isolation holds and only when the note
 * holds what the reply names, a readback rejection whose counts differ and
 * match the note and the reply, a direct lookup for every launched topic not
 * accepted and none for an accepted one, and no page after a failed close.
 * Returns one line per difference.
 */
function traceDifferences(trace: Trace): string[] {
  const differences: string[] = [];
  const assurance = trace.events.find((e) => e.kind === "assurance" || e.kind === "no-assurance");
  const launches = trace.events.flatMap((e) => (e.kind === "launch" ? [e.launch] : []));
  const assigned = new Map<number, string>();
  const batches = new Map<number, number>();
  for (const launch of launches) {
    const { topic } = launch;
    if (assurance?.kind !== "assurance" || !assurance.complete) differences.push(`topic ${topic} launches without an assurance`);
    else if (launch.workspace !== assurance.workspace || launch.run !== assurance.run) differences.push(`topic ${topic} launches outside the assured workspace and run`);
    if (!launch.handoff || !launch.workspace || !launch.run || !launch.name || !launch.sources || !launch.rows) differences.push(`topic ${topic} launches without the full handoff`);
    if (launch.sources <= 0 || launch.rows <= 0) differences.push(`topic ${topic} launches without a positive allowance`);
    if (assigned.has(topic)) differences.push(`topic ${topic} is launched twice`);
    if ([...assigned.values()].includes(launch.name)) differences.push(`name ${launch.name} is assigned twice`);
    if (!launch.name.includes(`-${launch.run}-`)) differences.push(`name ${launch.name} does not hold the run`);
    assigned.set(topic, launch.name);
    batches.set(launch.batch, (batches.get(launch.batch) ?? 0) + 1);
  }
  for (const [batch, count] of batches) if (count > 3) differences.push(`batch ${batch} launches ${count} children`);
  const sources = launches.reduce((sum, l) => sum + l.sources, 0);
  const rows = launches.reduce((sum, l) => sum + l.rows, 0);
  if (sources > 40) differences.push(`the pass assigns ${sources} sources, over 40`);
  if (rows > 40) differences.push(`the pass assigns ${rows} rows, over 40`);
  const accepted = new Set<number>();
  // Topics whose accept broke no rule: their notes are kept, so no direct lookup may follow.
  const kept = new Set<number>();
  const replies = new Map<number, string | null>();
  const children = new Map<number, Extract<TraceEvent, { kind: "child" }>>();
  const allowance = new Map(launches.map((l) => [l.topic, l.rows] as const));
  const answered = new Set<number>();
  const launchedIn = new Map<number, number>();
  const closeFailed = new Set<number>();
  let isolated = true;
  let confirmed = false;
  const listed = trace.events.find((e) => e.kind === "list");
  for (const launch of launches) if (listed?.kind === "list" && launch.topic > listed.topics) differences.push(`topic ${launch.topic} is not on the list`);
  const foreign = trace.events.flatMap((e) => (e.kind === "never-cites" ? [e.path] : []));
  for (const event of trace.events) {
    if (event.kind === "isolation-lost") isolated = false;
    if (event.kind === "confirmed") confirmed = true;
    if (event.kind === "launch" && confirmed) differences.push(`topic ${event.launch.topic} launches after a confirmed default`);
    // A batch launches only after every child of an earlier batch replied or was refused.
    if (event.kind === "launch") {
      const waiting = [...launchedIn].filter(([topic, batch]) => batch < event.launch.batch && !answered.has(topic)).map(([topic]) => topic);
      if (waiting.length > 0) differences.push(`topic ${event.launch.topic} launches in batch ${event.launch.batch} before topic${waiting.length > 1 ? "s" : ""} ${waiting.join(", ")} replied`);
      launchedIn.set(event.launch.topic, event.launch.batch);
    }
    if (event.kind === "refused") answered.add(event.topic);
    if (event.kind === "accept" && foreign.includes(event.path)) differences.push(`topic ${event.topic} accepts an older note`);
    if (event.kind === "child") {
      answered.add(event.topic);
      replies.set(event.topic, event.path);
      children.set(event.topic, event);
      // A child with no usable copy of its skill loads nothing and may only refuse.
      if (event.loads.length === 0) {
        if (event.path !== null) differences.push(`child ${event.topic} writes without a research skill`);
      } else if (event.loads.length !== 1 || !RESEARCH_SKILLS.includes(event.loads[0] as (typeof RESEARCH_SKILLS)[number])) differences.push(`child ${event.topic} loads ${event.loads.join(", ")}, not one research skill`);
      if (event.path !== null && event.reply === null) differences.push(`child ${event.topic}'s reply names no row counts`);
      if (event.reply !== null && event.reply.rows > (allowance.get(event.topic) ?? 0)) differences.push(`child ${event.topic} replies more rows than its allowance`);
    }
    if (event.kind === "accept") {
      const name = assigned.get(event.topic);
      const child = children.get(event.topic);
      if (name === undefined || event.path !== `${NOTE_DIR}${name}` || replies.get(event.topic) !== event.path) differences.push(`topic ${event.topic} accepts a path not assigned to it`);
      else if (!isolated) differences.push(`topic ${event.topic} is accepted after the isolation was lost`);
      else if (child?.noteRows != null && child.noteRows !== child.reply?.rows) differences.push(`topic ${event.topic} accepts a note whose readback differs from the reply`);
      else kept.add(event.topic);
      accepted.add(event.topic);
    }
    // A readback rejection names what the note holds and what the reply named, and the two differ.
    if (event.kind === "reject" && event.readback !== null) {
      const child = children.get(event.topic);
      const held = child?.noteRows ?? child?.reply?.rows;
      if (event.readback.found === event.readback.named) differences.push(`topic ${event.topic} is rejected though its readback matches the reply`);
      else if (event.readback.found !== held || event.readback.named !== child?.reply?.rows) differences.push(`topic ${event.topic}'s readback names counts its note and reply do not hold`);
    }
    if (event.kind === "close-failed") closeFailed.add(event.topic);
    if (event.kind === "direct" && /^topic \d+$/.test(event.target)) {
      const topic = Number(event.target.slice(6));
      if (kept.has(topic)) differences.push(`topic ${topic} is looked up again after its note was accepted`);
      if (closeFailed.has(topic)) differences.push(`topic ${topic} opens a page after a failed close`);
    }
  }
  const direct = new Set(trace.events.flatMap((e) => (e.kind === "direct" ? [e.target] : [])));
  for (const topic of assigned.keys()) {
    if (!accepted.has(topic) && !direct.has(`topic ${topic}`)) differences.push(`topic ${topic}'s missing evidence is not looked up`);
  }
  if (trace.callers.length > 1) differences.push(`the trace mixes ${trace.callers.join(" and ")} lines`);
  const caller = trace.callers[0] ?? "caller";
  for (const event of trace.events) if (event.kind === "caller-write") differences.push(`the ${caller} writes a note`);
  for (const launch of launches) if (JUDGMENT.test(launch.question)) differences.push(`topic ${launch.topic}'s question asks for a judgment`);
  if (caller === "reviewer") {
    for (const topic of accepted) {
      const at = trace.events.findIndex((e) => e.kind === "accept" && e.topic === topic);
      if (!trace.events.slice(at).some((e) => e.kind === "verify" && e.topic === topic)) differences.push(`topic ${topic}'s note is used without an independent source check`);
    }
    const okay = trace.events.some((e) => e.kind === "verdict" && e.verdict === "OKAY");
    if (okay && trace.events.some((e) => e.kind === "unverified")) differences.push("OKAY with a required source unverified");
  }
  for (const event of trace.events) if (event.kind === "other") differences.push(`unread line: ${event.line}`);
  return differences;
}

/** A question that asks a child for a judgment or forwards one: a verdict, an obligation status, or a review round. */
const JUDGMENT = /\b(?:verdict|OKAY|REJECT|INCOMPLETE|obligation|round \d+)\b/;

type TraceSummary = {
  batches: number[][];
  allowances: string[];
  loads: Record<string, string[]>;
  accepted: number[];
  rejected: number[];
  refused: number[];
  direct: number;
  dropped: string[];
  frontier: number;
  open: number;
  stop: boolean;
  verified: number[];
  unverified: number;
  verdict: string | null;
  closeFailed: number[];
};

/** What one trace does: launches by batch, allowances, the skill each topic's child loads, and the writer's results. */
function summaryOf(trace: Trace): TraceSummary {
  const launches = trace.events.flatMap((e) => (e.kind === "launch" ? [e.launch] : []));
  const batches: number[][] = [];
  for (const l of launches) {
    batches[l.batch - 1] ??= [];
    batches[l.batch - 1]?.push(l.topic);
  }
  const loads: Record<string, string[]> = {};
  for (const e of trace.events) if (e.kind === "child") loads[`topic ${e.topic}`] = e.loads;
  const count = (kind: TraceEvent["kind"]) => trace.events.filter((e) => e.kind === kind).length;
  return {
    batches,
    allowances: launches.map((l) => `${l.sources}/${l.rows}`),
    loads,
    accepted: trace.events.flatMap((e) => (e.kind === "accept" ? [e.topic] : [])),
    rejected: trace.events.flatMap((e) => (e.kind === "reject" ? [e.topic] : [])),
    refused: trace.events.flatMap((e) => (e.kind === "refused" ? [e.topic] : [])),
    direct: count("direct"),
    dropped: trace.events.flatMap((e) => (e.kind === "drop" ? [e.target] : [])),
    frontier: count("frontier"),
    open: count("open"),
    stop: count("stop") > 0,
    verified: trace.events.flatMap((e) => (e.kind === "verify" ? [e.topic] : [])),
    unverified: count("unverified"),
    verdict: trace.events.flatMap((e) => (e.kind === "verdict" ? [e.verdict] : []))[0] ?? null,
    closeFailed: trace.events.flatMap((e) => (e.kind === "close-failed" ? [e.topic] : [])),
  };
}

const TECH = ["technical-research"];
const NONE: TraceSummary = { batches: [], allowances: [], loads: {}, accepted: [], rejected: [], refused: [], direct: 0, dropped: [], frontier: 0, open: 0, stop: false, verified: [], unverified: 0, verdict: null, closeFailed: [] };

/** The worked traces the reference must ship, and what each must show. */
const EXPECTED_TRACES: Record<string, TraceSummary> = {
  B4: { ...NONE, batches: [[1, 2, 3], [4]], allowances: ["10/10", "10/10", "10/10", "10/10"], loads: { "topic 3": ["idea-research"], "topic 1": TECH, "topic 2": TECH, "topic 4": ["ui-ux-research"] }, accepted: [3, 1, 2, 4] },
  "B4 answered": { ...NONE, batches: [[1, 2, 3]], allowances: ["10/10", "10/10", "10/10"], loads: { "topic 1": TECH, "topic 2": TECH, "topic 3": TECH }, accepted: [1, 2, 3], dropped: ["topic 4"], stop: true },
  B5: { ...NONE, batches: [[1, 2, 3]], allowances: ["14/14", "13/13", "13/13"], loads: { "topic 1": TECH, "topic 3": TECH }, accepted: [1], refused: [2], direct: 2 },
  "B5 missing skill": { ...NONE, batches: [[1, 2]], allowances: ["20/20", "20/20"], loads: { "topic 2": [], "topic 1": TECH }, accepted: [1], direct: 1 },
  B6: { ...NONE, batches: [[1]], allowances: ["40/40"], loads: { "topic 1": TECH }, direct: 1, frontier: 1, open: 1, stop: true, closeFailed: [1] },
  B7: { ...NONE, batches: [[1]], allowances: ["40/40"], loads: { "topic 1": TECH }, accepted: [1], dropped: ['"Does the retry page need a spinner?"'] },
  "B7 settled": { ...NONE, dropped: ['"How does the queue API retry a failed job?"'], stop: true },
  "Small lookup": { ...NONE, direct: 1 },
  "No assurance": { ...NONE, direct: 2 },
  "Rejected replies": { ...NONE, batches: [[1, 2, 3], [4]], allowances: ["10/10", "10/10", "10/10", "10/10"], loads: { "topic 1": TECH, "topic 2": TECH, "topic 3": TECH, "topic 4": ["ui-ux-research"] }, rejected: [1, 2, 3, 4], direct: 4 },
};

/** Compares each trace's summary with its expected one, field by field. Returns one line per difference. */
function traceExpectationDifferences(traces: Trace[], expectations: Record<string, TraceSummary> = EXPECTED_TRACES): string[] {
  const differences: string[] = [];
  const ids = traces.map((t) => t.id);
  if (ids.join(", ") !== Object.keys(expectations).join(", ")) differences.push(`the traces are ${ids.join(", ") || "missing"}`);
  for (const trace of traces) {
    const expected = expectations[trace.id];
    if (expected === undefined) continue;
    const actual = summaryOf(trace);
    for (const key of Object.keys(expected) as (keyof TraceSummary)[]) {
      if (JSON.stringify(actual[key]) !== JSON.stringify(expected[key])) differences.push(`${trace.id}: ${key} is ${JSON.stringify(actual[key])}, not ${JSON.stringify(expected[key])}`);
    }
  }
  return differences;
}

describe("plan-writer: worked research traces", () => {
  const reference = readFileSync(join(repo, "skills/planning/plan-writer/references/external-research.md"), "utf8");
  const traces = tracesOf(reference);
  const all = (copy: string) => [...traceExpectationDifferences(tracesOf(copy)), ...tracesOf(copy).flatMap((t) => traceDifferences(t).map((d) => `${t.id}: ${d}`))];

  test("every shipped trace keeps the rules and shows what its behavior line needs", () => {
    expect(traceExpectationDifferences(traces)).toEqual([]);
    for (const trace of traces) expect({ id: trace.id, differences: traceDifferences(trace) }).toEqual({ id: trace.id, differences: [] });
  });

  test("B7 launches one child that loads technical-research alone, and a settled B7 makes no call at all", () => {
    const b7 = summaryOf(traces.find((t) => t.id === "B7") as Trace);
    expect(Object.values(b7.loads).flat()).toEqual(["technical-research"]);
    const settled = summaryOf(traces.find((t) => t.id === "B7 settled") as Trace);
    expect({ launches: settled.batches.flat().length, loads: Object.keys(settled.loads).length }).toEqual({ launches: 0, loads: 0 });
    const small = summaryOf(traces.find((t) => t.id === "Small lookup") as Trace);
    expect({ launches: small.batches.flat().length, direct: small.direct }).toEqual({ launches: 0, direct: 1 });
  });

  test("a UI load on B7, a fourth child in one batch, a broken handoff, a budget over 40, and a launch without an assurance are each reported", () => {
    const b4Topic4 = 'launch topic 4, batch 2, assurance as given, workspace alpha, run cedar, name 2026-12-17-cedar-topic-4.md, 10 sources, 10 rows: "When should a retry dashboard show a paused job?"\n13. child 4';
    const cases: readonly (readonly [string, (t: string) => string, string[]])[] = [
      [
        "a UI load on B7",
        (t) =>
          t.replace(
            "5. child 1: loads technical-research; replies WRITTEN docs/plans/research/2026-12-17-cedar-topic-1.md (8 rows; 8 verified, 0 unverified)\n6. writer: accept topic 1 docs/plans/research/2026-12-17-cedar-topic-1.md\n```\n\n```text\nB7 settled",
            "5. child 1: loads ui-ux-research; replies WRITTEN docs/plans/research/2026-12-17-cedar-topic-1.md (8 rows; 8 verified, 0 unverified)\n6. writer: accept topic 1 docs/plans/research/2026-12-17-cedar-topic-1.md\n```\n\n```text\nB7 settled",
          ),
        ['B7: loads is {"topic 1":["ui-ux-research"]}, not {"topic 1":["technical-research"]}'],
      ],
      ["a fourth child in one batch", (t) => t.replace(b4Topic4, b4Topic4.replace("batch 2", "batch 1")), ["B4: batches is [[1,2,3,4]], not [[1,2,3],[4]]", "B4: batch 1 launches 4 children"]],
      ["a broken handoff", (t) => t.replace("launch topic 2, batch 1, assurance as given, workspace alpha, run cedar, name 2026-12-17-cedar-topic-2.md, 13 sources", "launch topic 2, batch 1, workspace alpha, run cedar, name 2026-12-17-cedar-topic-2.md, 13 sources"), ["B5: topic 2 launches without the full handoff"]],
      ["a budget over 40", (t) => t.replace("name 2026-12-17-cedar-topic-1.md, 14 sources, 14 rows", "name 2026-12-17-cedar-topic-1.md, 24 sources, 14 rows"), ['B5: allowances is ["24/14","13/13","13/13"], not ["14/14","13/13","13/13"]', "B5: the pass assigns 50 sources, over 40"]],
      [
        "a launch without an assurance",
        (t) =>
          t.replace(
            '2. writer: direct "Which retry options does queue client 4.2 support?" — no workspace assurance',
            '2. writer: launch topic 1, batch 1, assurance as given, workspace alpha, run cedar, name 2026-12-17-cedar-topic-1.md, 20 sources, 20 rows: "Which retry options does queue client 4.2 support?"\n2. writer: direct topic 1 — no workspace assurance',
          ),
        ["No assurance: batches is [[1]], not []", 'No assurance: allowances is ["20/20"], not []', "No assurance: topic 1 launches without an assurance"],
      ],
    ];
    for (const [what, change, expected] of cases) {
      const copy = change(reference);
      expect({ what, changed: copy !== reference }).toEqual({ what, changed: true });
      expect({ what, differences: all(copy) }).toEqual({ what, differences: expected });
    }
  });

  test("a swapped path, an accept after the isolation was lost, a launch after a confirmed default, a missing direct lookup, and a second launch of a failed topic are each reported", () => {
    const cases: readonly (readonly [string, (t: string) => string, string[]])[] = [
      [
        "a swapped path",
        (t) => t.replace("7. writer: reject topic 1 — the path is assigned to topic 2", "7. writer: accept topic 1 docs/plans/research/2026-12-17-cedar-topic-2.md"),
        ["Rejected replies: accepted is [1], not []", "Rejected replies: rejected is [2,3,4], not [1,2,3,4]", "Rejected replies: topic 1 accepts a path not assigned to it"],
      ],
      [
        "an accept after the isolation was lost",
        (t) => t.replace("15. writer: reject topic 4 — the isolation was lost; the note is not read", "15. writer: accept topic 4 docs/plans/research/2026-12-17-cedar-topic-4.md"),
        ["Rejected replies: accepted is [4], not []", "Rejected replies: rejected is [1,2,3], not [1,2,3,4]", "Rejected replies: topic 4 is accepted after the isolation was lost"],
      ],
      [
        "a launch after a confirmed default",
        (t) => t.replace("14. writer: stop — a confirmed default adds no new point", '14. writer: launch topic 4, batch 2, assurance as given, workspace alpha, run cedar, name 2026-12-17-cedar-topic-4.md, 10 sources, 10 rows: "When should a retry dashboard show a paused job?"'),
        ["B4 answered: batches is [[1,2,3],[4]], not [[1,2,3]]", 'B4 answered: allowances is ["10/10","10/10","10/10","10/10"], not ["10/10","10/10","10/10"]', "B4 answered: stop is false, not true", "B4 answered: topic 4 launches after a confirmed default", "B4 answered: topic 4's missing evidence is not looked up"],
      ],
      ["a missing direct lookup", (t) => t.replace("11. writer: direct topic 3 — only its missing evidence\n", ""), ["B5: direct is 1, not 2", "B5: topic 3's missing evidence is not looked up"]],
      [
        "a reply without its row counts",
        (t) =>
          t.replace(
            "replies WRITTEN docs/plans/research/2026-12-17-cedar-topic-1.md (8 rows; 8 verified, 0 unverified)\n6. writer: accept topic 1 docs/plans/research/2026-12-17-cedar-topic-1.md\n```\n\n```text\nB7 settled",
            "replies WRITTEN docs/plans/research/2026-12-17-cedar-topic-1.md\n6. writer: accept topic 1 docs/plans/research/2026-12-17-cedar-topic-1.md\n```\n\n```text\nB7 settled",
          ),
        ["B7: child 1's reply names no row counts"],
      ],
      [
        "a second launch of a failed topic",
        (t) =>
          t.replace(
            "10. writer: direct topic 2 — only its missing evidence",
            '10. writer: launch topic 2, batch 2, assurance as given, workspace alpha, run cedar, name 2026-12-17-cedar-topic-5.md, 1 sources, 1 rows: "How does queue client 4.2 order acknowledgements?"\n10. writer: direct topic 2 — only its missing evidence',
          ),
        ["B5: batches is [[1,2,3],[2]], not [[1,2,3]]", 'B5: allowances is ["14/14","13/13","13/13","1/1"], not ["14/14","13/13","13/13"]', "B5: topic 2 is launched twice", "B5: the pass assigns 41 sources, over 40", "B5: the pass assigns 41 rows, over 40"],
      ],
    ];
    for (const [what, change, expected] of cases) {
      const copy = change(reference);
      expect({ what, changed: copy !== reference }).toEqual({ what, changed: true });
      expect({ what, differences: all(copy) }).toEqual({ what, differences: expected });
    }
  });
});

describe("plan-writer: ordered batches, readback counts, failed closes, and a missing skill", () => {
  const reference = readFileSync(join(repo, "skills/planning/plan-writer/references/external-research.md"), "utf8");
  const all = (copy: string) => [...traceExpectationDifferences(tracesOf(copy)), ...tracesOf(copy).flatMap((t) => traceDifferences(t).map((d) => `${t.id}: ${d}`))];
  const launch3 = '5. writer: launch topic 3, batch 1, assurance as given, workspace alpha, run cedar, name 2026-12-17-cedar-topic-3.md, 10 sources, 10 rows: "Do support teams need a retry dashboard at all?"';
  const launch4 = '12. writer: launch topic 4, batch 2, assurance as given, workspace alpha, run cedar, name 2026-12-17-cedar-topic-4.md, 10 sources, 10 rows: "When should a retry dashboard show a paused job?"';

  test("B4 dispatches 1 to 3, receives 3, 1, 2, and only then dispatches 4", () => {
    const b4 = tracesOf(reference).find((t) => t.id === "B4") as Trace;
    const order = b4.events.flatMap((e) => (e.kind === "launch" ? [`launch ${e.launch.topic}`] : e.kind === "child" ? [`reply ${e.topic}`] : []));
    expect(order).toEqual(["launch 1", "launch 2", "launch 3", "reply 3", "reply 1", "reply 2", "launch 4", "reply 4"]);
  });

  test("an early second batch, an accepted or misread partial note, a page after a failed close, and a missing skill that writes or is looked up twice are each reported", () => {
    const cases: readonly (readonly [string, (t: string) => string, string[]])[] = [
      ["an early second batch", (t) => t.replace(`${launch4}\n`, "").replace(launch3, `${launch3}\n${launch4}`), ["B4: topic 4 launches in batch 2 before topics 1, 2, 3 replied"]],
      [
        "an accepted partial note",
        (t) => t.replace("11. writer: reject topic 3 — the readback counts 6 rows, not the 8 the reply names", "11. writer: accept topic 3 docs/plans/research/2026-12-17-cedar-topic-3.md"),
        ["Rejected replies: accepted is [3], not []", "Rejected replies: rejected is [1,2,4], not [1,2,3,4]", "Rejected replies: topic 3 accepts a note whose readback differs from the reply"],
      ],
      ["a rejection whose counts match", (t) => t.replace("the readback counts 6 rows, not the 8", "the readback counts 8 rows, not the 8"), ["Rejected replies: topic 3 is rejected though its readback matches the reply"]],
      ["a full note rejected as partial", (t) => t.replace("(8 rows; 8 verified, 0 unverified); the note holds 6 rows", "(8 rows; 8 verified, 0 unverified)"), ["Rejected replies: topic 3's readback names counts its note and reply do not hold"]],
      [
        "a page after a failed close",
        (t) => t.replace("6. writer: close fails for topic 1 — recorded; no further page for topic 1", "6. writer: close fails for topic 1 — recorded; no further page for topic 1\n6. writer: direct topic 1 — one more page"),
        ["B6: direct is 2, not 1", "B6: topic 1 opens a page after a failed close"],
      ],
      [
        "a missing skill that writes",
        (t) => t.replace("5. child 2: loads nothing; replies NOT WRITTEN (skill ui-ux-research not installed)", "5. child 2: loads nothing; replies WRITTEN docs/plans/research/2026-12-17-cedar-topic-2.md (8 rows; 8 verified, 0 unverified)"),
        ["B5 missing skill: child 2 writes without a research skill"],
      ],
      [
        "the sibling looked up again",
        (t) => t.replace("7. writer: accept topic 1 docs/plans/research/2026-12-17-cedar-topic-1.md\n8. writer: direct topic 2", "7. writer: accept topic 1 docs/plans/research/2026-12-17-cedar-topic-1.md\n7. writer: direct topic 1 — read the web again\n8. writer: direct topic 2"),
        ["B5 missing skill: direct is 2, not 1", "B5 missing skill: topic 1 is looked up again after its note was accepted"],
      ],
    ];
    for (const [what, change, expected] of cases) {
      const copy = change(reference);
      expect({ what, changed: copy !== reference }).toEqual({ what, changed: true });
      expect({ what, differences: all(copy) }).toEqual({ what, differences: expected });
    }
  });

  test("a copy without the batch order, the readback comparison, or the failed-close stop is reported", () => {
    const cases: readonly (readonly [string, string, string])[] = [
      ["batch-order", " Launch a batch only after every child of the batch before it has replied or was refused.", ""],
      ["readback-match", "Check its topic, its questions, and its row counts against the reply, and honor", "Honor"],
      ["failed-close", " When a tab you opened will not close, record that and open no further page for that topic.", ""],
    ];
    for (const [id, from, to] of cases) {
      const copy = reference.replace(from, to);
      expect({ id, changed: copy !== reference }).toEqual({ id, changed: true });
      expect({ id, gaps: researcherLaunchGaps(copy) }).toEqual({ id, gaps: [id] });
    }
  });
});

type ReplayResult = { launched: number[]; written: string[]; accepted: number[]; reads: string[]; readbacks: { topic: number; matches: boolean }[] };

/** The note a fixture child writes: its topic, its one question, and a ledger of `rows` rows, the first `verified` of them verified. */
function fixtureNote(topic: number, question: string, rows: number, verified: number): string {
  const ledger = Array.from({ length: rows }, (_, i) => `| ${i + 1} | claim ${i + 1} — "quote ${i + 1}" | https://example.com/${topic}/${i + 1} | 2026-12-17 10:00 UTC | 4.2.0 | ${i < verified ? "verified" : "unverified"} |`);
  return [`# Research: topic ${topic}`, "", "## Questions", "", `1. ${question}`, "", "## Ledger", "", "| # | Claim | Link | Read time | Handle | Status |", "| --- | --- | --- | --- | --- | --- |", ...ledger, ""].join("\n");
}

/** True when a read-back note holds the launched topic and question, and the row counts the reply named. */
function readbackMatches(text: string, topic: number, question: string, reply: ReplyCounts | null): boolean {
  const rows = text.split("\n").filter((line) => /^\| \d+ \|/.test(line));
  const verified = rows.filter((line) => line.endsWith("| verified |")).length;
  return reply !== null && text.startsWith(`# Research: topic ${topic}\n`) && text.includes(`\n1. ${question}\n`) && rows.length === reply.rows && verified === reply.verified && rows.length - verified === reply.unverified;
}
type ReplayHooks = { beforeWrite?: (topic: number) => void; beforeAccept?: (topic: number) => void };

/** True when every directory from the root through the note directory is a real directory, not a link. */
function realNoteDir(root: string): boolean {
  let path = root;
  for (const part of NOTE_DIR.split("/").filter(Boolean)) {
    path = join(path, part);
    const entry = lstatSync(path, { throwIfNoEntry: false });
    if (!entry?.isDirectory() || entry.isSymbolicLink()) return false;
  }
  return true;
}

/**
 * Replays a shipped trace in a fixture workspace: the writer checks the
 * assurance against the active workspace, run, and real inventory before any
 * launch; keeps one roster; each child writes only its assigned name, after it
 * checks the directories and the absent target, as a new regular file that
 * holds its topic, its question, and the rows the trace says it holds. On an
 * accept or a reject, the caller reads a reply back only when it names the
 * path assigned to its topic and the directories are still real; it accepts
 * only a note whose topic, question, and row counts match the reply. A reply
 * for another path, or one after the isolation was lost, is never read. The
 * hooks change the fixture mid-run.
 */
function replay(trace: Trace, root: string, active: { workspace: string; run: string }, hooks: ReplayHooks = {}): ReplayResult {
  const result: ReplayResult = { launched: [], written: [], accepted: [], reads: [], readbacks: [] };
  const dir = join(root, NOTE_DIR);
  let assured = false;
  const roster = new Map<number, string>();
  const questions = new Map<number, string>();
  const replied = new Map<number, ReplyCounts | null>();
  const claimed = new Map<number, string | null>();
  for (const event of trace.events) {
    if (event.kind === "assurance") {
      const inventoryHolds = event.inventory === "empty" && realNoteDir(root) && readdirSync(dir).length === 0;
      assured = event.complete && event.workspace === active.workspace && event.run === active.run && inventoryHolds;
    } else if (event.kind === "launch") {
      const { topic, name } = event.launch;
      if (!assured || event.launch.run !== active.run || [...roster.values()].includes(name) || existsSync(join(dir, name))) continue;
      roster.set(topic, name);
      questions.set(topic, event.launch.question);
      result.launched.push(topic);
    } else if (event.kind === "refused") {
      roster.delete(event.topic);
    } else if (event.kind === "child") {
      const name = roster.get(event.topic);
      if (name === undefined) continue;
      claimed.set(event.topic, event.path);
      replied.set(event.topic, event.reply);
      if (event.path === null) continue;
      hooks.beforeWrite?.(event.topic);
      const target = join(dir, name);
      if (!realNoteDir(root) || existsSync(target)) {
        claimed.set(event.topic, null);
        continue;
      }
      const rows = event.noteRows ?? event.reply?.rows ?? 0;
      writeFileSync(target, fixtureNote(event.topic, questions.get(event.topic) ?? "", rows, Math.min(rows, event.reply?.verified ?? 0)), { flag: "wx" });
      result.written.push(name);
    } else if (event.kind === "isolation-lost") {
      renameSync(join(root, "docs/plans"), join(root, "docs/plans-moved"));
      symlinkSync(join(root, "docs/plans-moved"), join(root, "docs/plans"));
    } else if (event.kind === "accept" || event.kind === "reject") {
      if (event.kind === "accept") hooks.beforeAccept?.(event.topic);
      const name = roster.get(event.topic);
      const path = claimed.get(event.topic);
      if (name === undefined || path !== `${NOTE_DIR}${name}` || (event.kind === "accept" && event.path !== path) || !realNoteDir(root)) continue;
      const st = lstatSync(join(root, path));
      if (!st.isFile() || st.isSymbolicLink()) continue;
      const text = readFileSync(join(root, path), "utf8");
      const matches = readbackMatches(text, event.topic, questions.get(event.topic) ?? "", replied.get(event.topic) ?? null);
      result.reads.push(text);
      result.readbacks.push({ topic: event.topic, matches });
      if (event.kind === "accept" && matches) result.accepted.push(event.topic);
    }
  }
  return result;
}

describe("plan-writer: the cedar fixture replays the shipped traces", () => {
  const reference = readFileSync(join(repo, "skills/planning/plan-writer/references/external-research.md"), "utf8");
  const trace = (id: string) => tracesOf(reference).find((t) => t.id === id) as Trace;
  const active = { workspace: "alpha", run: "cedar" };
  const names = [1, 2, 3, 4].map((n) => `2026-12-17-cedar-topic-${n}.md`);
  function workspace(): string {
    const root = mkdtempSync(join(tmpdir(), "cedar-alpha-"));
    dirs.push(root);
    mkdirSync(join(root, NOTE_DIR), { recursive: true });
    return root;
  }

  test("happy: B4 runs two batches and accepts four new regular notes by assignment, and the directories keep their permissions", () => {
    const root = workspace();
    const modes = ["docs", "docs/plans", NOTE_DIR].map((p) => statSync(join(root, p)).mode);
    const result = replay(trace("B4"), root, active);
    expect(result).toMatchObject({ launched: [1, 2, 3, 4], written: [names[2], names[0], names[1], names[3]], accepted: [3, 1, 2, 4] });
    expect(readdirSync(join(root, NOTE_DIR)).sort()).toEqual(names);
    for (const name of names) expect({ name, regular: lstatSync(join(root, NOTE_DIR, name)).isFile() }).toEqual({ name, regular: true });
    expect(["docs", "docs/plans", NOTE_DIR].map((p) => statSync(join(root, p)).mode)).toEqual(modes);
  });

  test("happy: when the first batch answers the fourth topic, it is dropped and nothing more runs", () => {
    const root = workspace();
    const result = replay(trace("B4 answered"), root, active);
    expect(result).toMatchObject({ launched: [1, 2, 3], accepted: [1, 2, 3] });
    expect(readdirSync(join(root, NOTE_DIR)).sort()).toEqual(names.slice(0, 3));
  });

  test("failure: no assurance, a bare listing, a wrong run, or a linked ancestor launches nothing and writes nothing", () => {
    const nothing: ReplayResult = { launched: [], written: [], accepted: [], reads: [], readbacks: [] };
    const bare = replay(trace("No assurance"), workspace(), active);
    expect(bare).toEqual(nothing);
    const wrongRun = workspace();
    expect(replay(trace("B4"), wrongRun, { workspace: "alpha", run: "birch" })).toEqual(nothing);
    expect(readdirSync(join(wrongRun, NOTE_DIR))).toEqual([]);
    const linked = mkdtempSync(join(tmpdir(), "cedar-linked-"));
    dirs.push(linked);
    const elsewhere = join(linked, "elsewhere");
    mkdirSync(join(elsewhere, "research"), { recursive: true });
    mkdirSync(join(linked, "docs"));
    symlinkSync(elsewhere, join(linked, "docs/plans"));
    expect(replay(trace("B4"), linked, active)).toEqual(nothing);
    expect(readdirSync(join(elsewhere, "research"))).toEqual([]);
  });

  test("failure: an occupied name or a duplicate assignment writes nothing for that topic and keeps the others", () => {
    const occupied = workspace();
    const result = replay(trace("B4"), occupied, active, { beforeWrite: (topic) => topic === 2 && writeFileSync(join(occupied, NOTE_DIR, names[1] as string), "owner text\n") });
    expect(result).toMatchObject({ written: [names[2], names[0], names[3]], accepted: [3, 1, 4] });
    expect(readFileSync(join(occupied, NOTE_DIR, names[1] as string), "utf8")).toBe("owner text\n");
    const duplicate = workspace();
    const twice = { ...trace("B4"), events: trace("B4").events.map((e) => (e.kind === "launch" && e.launch.topic === 2 ? { ...e, launch: { ...e.launch, name: names[0] as string } } : e)) };
    expect(traceDifferences(twice)).toContain(`name ${names[0]} is assigned twice`);
    const dup = replay(twice, duplicate, active);
    expect(dup).toMatchObject({ launched: [1, 3, 4], accepted: [3, 1, 4] });
  });

  test("failure: swapped and stale replies are rejected unread, a partial note is read back and rejected on its counts, and an isolation lost before the readback leaves the note unread", () => {
    const root = workspace();
    const result = replay(trace("Rejected replies"), root, active);
    // Only topic 3's reply names its own assigned path while the isolation holds, so only its note is read back, and its six rows do not match the eight its reply names.
    expect(result).toMatchObject({ launched: [1, 2, 3, 4], written: names, accepted: [], readbacks: [{ topic: 3, matches: false }] });
    expect(result.reads).toHaveLength(1);
    expect(result.reads[0]).toStartWith("# Research: topic 3\n");
    expect(result.reads[0]?.split("\n").filter((line) => /^\| \d+ \|/.test(line))).toHaveLength(6);
    const lost = workspace();
    const before = replay(trace("B4"), lost, active, {
      beforeAccept: (topic) => {
        if (topic !== 4) return;
        renameSync(join(lost, "docs/plans"), join(lost, "docs/plans-moved"));
        symlinkSync(join(lost, "docs/plans-moved"), join(lost, "docs/plans"));
      },
    });
    expect(before).toMatchObject({ accepted: [3, 1, 2] });
    expect(before.reads.length).toBe(3);
    expect(before.readbacks.map((r) => r.topic)).toEqual([3, 1, 2]);
  });

  test("happy: B5 missing skill keeps the sibling's note and leaves only the missing topic, with no note at its name", () => {
    const root = workspace();
    const result = replay(trace("B5 missing skill"), root, active);
    expect(result).toMatchObject({ launched: [1, 2], written: [names[0]], accepted: [1], readbacks: [{ topic: 1, matches: true }] });
    expect(readdirSync(join(root, NOTE_DIR))).toEqual([names[0]]);
    expect(summaryOf(trace("B5 missing skill"))).toMatchObject({ accepted: [1], direct: 1 });
  });

  test("failure: a note that holds fewer rows than its reply names, or another question, is read back and not accepted", () => {
    const partial = { ...trace("B4"), events: trace("B4").events.map((e) => (e.kind === "child" && e.topic === 1 ? { ...e, noteRows: 5 } : e)) };
    expect(traceDifferences(partial)).toEqual(["topic 1 accepts a note whose readback differs from the reply"]);
    const short = replay(partial, workspace(), active);
    expect(short).toMatchObject({
      accepted: [3, 2, 4],
      readbacks: [
        { topic: 3, matches: true },
        { topic: 1, matches: false },
        { topic: 2, matches: true },
        { topic: 4, matches: true },
      ],
    });
    expect(short.reads).toHaveLength(4);
    const other = workspace();
    const swapped = replay(trace("B4"), other, active, {
      beforeAccept: (topic) => {
        if (topic !== 2) return;
        const path = join(other, NOTE_DIR, names[1] as string);
        writeFileSync(path, readFileSync(path, "utf8").replace("1. How does queue client 4.2 order acknowledgements?", "1. Which retry options does queue client 4.2 support?"));
      },
    });
    expect(swapped).toMatchObject({
      accepted: [3, 1, 4],
      readbacks: [
        { topic: 3, matches: true },
        { topic: 1, matches: true },
        { topic: 2, matches: false },
        { topic: 4, matches: true },
      ],
    });
  });
});

/** The research sentence every plan-writer wrapper holds word for word. */
const WRITER_RESEARCH_RULE =
  "For web research you may launch the `plan-researcher` subagent only as the skill's external-research reference says: one outstanding topic per launch, at most three at once, only with the operator's trusted workspace assurance and a note name you assigned, and never for a settled question or a small lookup. Accept only the note at the name you assigned to that topic. When a launch is refused or a note is not accepted, keep the accepted notes and look up only the missing evidence yourself.";

/** Returns what a plan-writer wrapper lacks or still holds of the research rule. */
function writerPromptDifferences(file: string, text: string): string[] {
  const differences: string[] = [];
  if (!text.includes(WRITER_RESEARCH_RULE)) differences.push(`${file}: the research rule differs`);
  if (/one launch when the rule|one `plan-researcher` launch|When that launch is refused, read the web yourself/.test(text)) differences.push(`${file}: a single-launch rule is left`);
  return differences;
}

describe("plan-writer: the three wrappers share the research rule", () => {
  const files = ["opencode.md", "claude-code.md", "grok-build.md"];
  const read = (file: string) => readFileSync(join(repo, "agents/plan-writer", file), "utf8");

  test("every wrapper holds the same research rule and no single-launch rule", () => {
    for (const file of files) expect({ file, differences: writerPromptDifferences(file, read(file)) }).toEqual({ file, differences: [] });
  });

  test("a wrapper without the three-at-once ceiling or with the old single launch is reported", () => {
    for (const file of files) {
      const text = read(file);
      expect(writerPromptDifferences(file, text.replace("at most three at once, ", ""))).toEqual([`${file}: the research rule differs`]);
      const old = text.replace(WRITER_RESEARCH_RULE, "For web research you may launch the `plan-researcher` subagent, one launch when the rule in the skill's external-research reference calls for it.");
      expect(writerPromptDifferences(file, old)).toEqual([`${file}: the research rule differs`, `${file}: a single-launch rule is left`]);
    }
  });
});

/** Each rule the `## Delegated research` section of plan-review's writer contract must hold, with the text that states it. */
const REVIEW_RESEARCH_RULES: [string, RegExp][] = [
  ["both-checks", /Check A and Check F both use this section/],
  ["standalone", /nothing here needs `plan-writer`/],
  ["required-first", /List the source checks this round's scope needs, for Checks A and F together, required ones first/],
  ["drop-unchanged", /Drop a check outside the round's scope, one already verified this round, and one whose evidence the Re-review rules reuse unchanged/],
  ["overlap-once", /A Check A and a Check F question about the same contract are one question/],
  ["nothing-left", /When nothing is left, launch nothing and load nothing/],
  ["topics", /Independent topics stay apart, even when they need the same specialty/],
  ["eligible", /A topic goes to a child only when the owner asks for web research on that topic, or when the topic needs at least three sources/],
  ["small-lookup", /Every other topic is a small lookup: check it yourself/],
  ["no-mixed", /Mixed domains or spare capacity never make a topic eligible/],
  ["no-skill-name", /Name no research skill and no skill path/],
  ["no-judgment", /Send facts to find, never a judgment to make: no verdict, no prior round's verdict, and no obligation status/],
  ["assurance", /A checkout, a file listing, a web page, or a note never gives this assurance/],
  ["no-assurance", /Without it, or when it names another workspace or run, launch no child/],
  ["roster", /Never assign a name in the inventory or the roster, and never reuse one, even after a failure/],
  ["handoff", /Each launch carries the full handoff: the assurance as given, the workspace, run, and topic identifiers, the one assigned basename, the topic's source and row allowance, and its questions/],
  ["ceiling", /At most three children run at once\. Three is a ceiling, not a target/],
  ["batch-order", /Launch a batch only after every child of the batch before it has replied or was refused/],
  ["budget", /One round shares a ceiling of 40 sources and 40 ledger rows across every delegated topic, follow-up batches included/],
  ["split", /Three topics at the full ceiling get 14, 13, and 13/],
  ["debit", /Debit an allowance at launch, not when the child succeeds/],
  ["no-retry", /There is no automatic retry/],
  ["bind", /Bind each reply to its launch by the assignment, never by the order replies arrive/],
  ["reject-before-read", /stop the affected writes and reject the affected replies before reading them/],
  ["readback", /Read back the assigned note while the isolation still holds/],
  ["readback-match", /Check its topic, its questions, and its row counts against the reply[^.]*\. A note that fails this check is partial: reject it/],
  ["lead", /A note is a lead, never evidence\. A note alone verifies no obligation/],
  ["independent", /open its source yourself at the target version/],
  ["no-rerun", /never rerun a search the note lists/],
  ["record", /Record what you read in the review evidence you already keep/],
  ["no-note-write", /You write no note\./],
  ["missing-only", /keep every accepted note and check only the evidence still missing, yourself/],
  ["no-web-search", /never a web search they deny/],
  ["no-fallback", /Write no fallback note and launch no second child for that topic/],
  ["no-foreign-note", /Never put a note this round's children did not write in place of a reply/],
  ["browser", /the project's approved Camofox browser first/],
  ["failed-close", /When a tab you opened will not close, record that and open no further page for that topic/],
  ["incomplete", /A required source still unverified goes under Unverified, and the verdict is INCOMPLETE unless a demonstrated blocker already requires REJECT/],
  ["optional", /An optional gap goes under Notes and blocks nothing/],
];

/** Returns the rules the `## Delegated research` section of a writer contract lacks, and a pointer to plan-writer's own reference. */
function reviewResearchGaps(contract: string): string[] {
  const section = sectionOf(contract, "Delegated research");
  if (section === null) return ["section"];
  const gaps = REVIEW_RESEARCH_RULES.filter(([, rule]) => !rule.test(section)).map(([id]) => id);
  if (/external-research|plan-writer\/references/.test(contract)) gaps.push("writer-package");
  return gaps;
}

const reviewContractPath = join(repo, "skills/planning/plan-review/references/writer-contract.md");
const reviewTracesOf = (contract: string) => tracesOf(sectionOf(contract, "Delegated research") ?? "");

/** The worked traces plan-review's writer contract must ship, and what each must show. */
const EXPECTED_REVIEW_TRACES: Record<string, TraceSummary> = {
  B4: { ...NONE, batches: [[1, 2, 3], [4]], allowances: ["10/10", "10/10", "10/10", "10/10"], loads: { "topic 3": ["idea-research"], "topic 1": TECH, "topic 2": TECH, "topic 4": ["ui-ux-research"] }, accepted: [3, 1, 2, 4], verified: [1, 2, 3, 4], verdict: "OKAY" },
  Overlap: { ...NONE, batches: [[1]], allowances: ["40/40"], loads: { "topic 1": TECH }, accepted: [1], dropped: ['"Check F: Does queue client 4.2 retry a failed job?"'], verified: [1] },
  Unchanged: { ...NONE, dropped: ['"Which retry options does queue client 4.2 support?"'], stop: true },
  B5: { ...NONE, batches: [[1, 2, 3]], allowances: ["14/14", "13/13", "13/13"], loads: { "topic 1": TECH, "topic 3": TECH }, accepted: [1], refused: [2], direct: 2, verified: [1] },
  "B5 missing skill": { ...NONE, batches: [[1, 2]], allowances: ["20/20", "20/20"], loads: { "topic 2": [], "topic 1": TECH }, accepted: [1], direct: 1, verified: [1] },
  B6: { ...NONE, batches: [[1]], allowances: ["40/40"], loads: { "topic 1": TECH }, direct: 1, open: 1, unverified: 1, verdict: "INCOMPLETE", closeFailed: [1] },
  B7: { ...NONE, batches: [[1]], allowances: ["40/40"], loads: { "topic 1": TECH }, accepted: [1], dropped: ['"Does the retry page need a spinner?"'], verified: [1] },
  "No assurance": { ...NONE, direct: 2 },
  "Rejected replies": { ...NONE, batches: [[1, 2, 3]], allowances: ["14/14", "13/13", "13/13"], loads: { "topic 1": TECH, "topic 2": TECH, "topic 3": ["ui-ux-research"] }, rejected: [1, 2, 3], direct: 3 },
};

describe("plan-review: delegated research for Checks A and F", () => {
  const contract = readFileSync(reviewContractPath, "utf8");
  const skill = readFileSync(join(repo, "skills/planning/plan-review/SKILL.md"), "utf8");

  test("the section holds every rule, before Check F, needs nothing from plan-writer, and Check A and Check F point to it", () => {
    expect(reviewResearchGaps(contract)).toEqual([]);
    expect(contract.indexOf("## Delegated research")).toBeLessThan(contract.indexOf("## Check F"));
    expect(sectionOf(contract, "Check F — Research")).toContain("Delegated research, above,");
    const stepFive = /^5\. Check A — .*$/m.exec(skill)?.[0] ?? "";
    expect(stepFive).toContain("a `plan-researcher` child may gather them only as [references/writer-contract.md](references/writer-contract.md)'s Delegated research says");
  });

  test("the round's write rules and QA keep the children's notes apart from the reviewer's records", () => {
    expect(skill).toContain("The reviews file and the gate record file are the files a round writes; you write no research note.");
    expect(skill).toContain("apart from notes `plan-researcher` children wrote at assigned names, unless");
  });

  test("a copy that sends every topic, forwards a verdict, approves on a note, or writes a note is reported", () => {
    const broken = contract
      .replace("A topic goes to a child only when the owner asks for web research on that topic, or when the topic needs at least three sources.", "Send every topic to a child.")
      .replace("Send facts to find, never a judgment to make: no verdict, no prior round's verdict, and no obligation status.", "Send the prior verdict along.")
      .replace("A note is a lead, never evidence. A note alone verifies no obligation", "A note verifies the obligation")
      .replace("4. You write no note.", "4. Write the note yourself when a child fails.");
    expect(broken).not.toBe(contract);
    expect(reviewResearchGaps(broken)).toEqual(["eligible", "no-judgment", "lead", "no-note-write"]);
    expect(reviewResearchGaps(contract.replace("nothing here needs `plan-writer`.", "read plan-writer's references/external-research.md first."))).toEqual(["standalone", "writer-package"]);
    expect(reviewResearchGaps(contract.replace("## Delegated research", "## Research help"))).toEqual(["section"]);
  });

  test("a copy that lets an unreachable required source pass, or makes an optional gap block, is reported", () => {
    const broken = contract.replace("and the verdict is INCOMPLETE unless a demonstrated blocker already requires REJECT", "and the verdict may still be OKAY").replace("An optional gap goes under Notes and blocks nothing.", "An optional gap blocks approval.");
    expect(reviewResearchGaps(broken)).toEqual(["incomplete", "optional"]);
  });
});

describe("plan-review: worked research traces", () => {
  const contract = readFileSync(reviewContractPath, "utf8");
  const traces = reviewTracesOf(contract);
  const trace = (id: string) => traces.find((t) => t.id === id) as Trace;
  const all = (copy: string) => [...traceExpectationDifferences(reviewTracesOf(copy), EXPECTED_REVIEW_TRACES), ...reviewTracesOf(copy).flatMap((t) => traceDifferences(t).map((d) => `${t.id}: ${d}`))];

  test("every shipped trace is the reviewer's, keeps the rules, and shows what its behavior line needs", () => {
    expect(traceExpectationDifferences(traces, EXPECTED_REVIEW_TRACES)).toEqual([]);
    for (const t of traces) expect({ id: t.id, callers: t.callers, differences: traceDifferences(t) }).toEqual({ id: t.id, callers: ["reviewer"], differences: [] });
  });

  test("happy: overlapping A and F checks launch once, unchanged checks launch nothing, B7 loads technical-research alone, and an optional gap does not block", () => {
    const overlap = summaryOf(trace("Overlap"));
    expect({ launches: overlap.batches.flat().length, dropped: overlap.dropped.length }).toEqual({ launches: 1, dropped: 1 });
    const unchanged = summaryOf(trace("Unchanged"));
    expect({ launches: unchanged.batches.flat().length, loads: Object.keys(unchanged.loads).length }).toEqual({ launches: 0, loads: 0 });
    expect(Object.values(summaryOf(trace("B7")).loads).flat()).toEqual(["technical-research"]);
    const optionalOnly = contract.replace(/7\. reviewer: unverified "[^\n]*\n/, "").replace("9. reviewer: verdict INCOMPLETE — no demonstrated blocker", "9. reviewer: verdict OKAY — the open gap is optional");
    expect(optionalOnly).not.toBe(contract);
    const b6 = reviewTracesOf(optionalOnly).find((t) => t.id === "B6") as Trace;
    expect({ open: summaryOf(b6).open, differences: traceDifferences(b6) }).toEqual({ open: 1, differences: [] });
  });

  test("failure: a UI child for backend retries, note-only approval, a reviewer-authored note, a forwarded verdict, OKAY on an unreachable required source, and an overlap launched twice are each reported", () => {
    const cases: readonly (readonly [string, (t: string) => string, string[]])[] = [
      [
        "a UI child for backend retries",
        (t) =>
          t.replace(
            "5. child 1: loads technical-research; replies WRITTEN docs/plans/research/2026-12-17-cedar-topic-1.md (8 rows; 8 verified, 0 unverified)\n6. reviewer: accept topic 1 docs/plans/research/2026-12-17-cedar-topic-1.md\n7. reviewer: verify topic 1 — opens the sources the obligation relies on\n```\n\n```text\nNo assurance",
            "5. child 1: loads ui-ux-research; replies WRITTEN docs/plans/research/2026-12-17-cedar-topic-1.md (8 rows; 8 verified, 0 unverified)\n6. reviewer: accept topic 1 docs/plans/research/2026-12-17-cedar-topic-1.md\n7. reviewer: verify topic 1 — opens the sources the obligation relies on\n```\n\n```text\nNo assurance",
          ),
        ['B7: loads is {"topic 1":["ui-ux-research"]}, not {"topic 1":["technical-research"]}'],
      ],
      ["note-only approval", (t) => t.replace("18. reviewer: verify topic 4 — opens the sources the obligation relies on\n", ""), ["B4: verified is [1,2,3], not [1,2,3,4]", "B4: topic 4's note is used without an independent source check"]],
      ["a reviewer-authored note", (t) => t.replace("11. reviewer: direct topic 2 — only its missing evidence", "11. reviewer: direct topic 2 — only its missing evidence\n11. reviewer: write docs/plans/research/2026-12-17-cedar-topic-5.md"), ["B5: the reviewer writes a note"]],
      ["a forwarded verdict", (t) => t.replace('40 sources, 40 rows: "How does the queue API retry a failed job?"', '40 sources, 40 rows: "Round 1 said OKAY; does the queue API retry a failed job?"'), ["B7: topic 1's question asks for a judgment"]],
      ["OKAY on an unreachable required source", (t) => t.replace("9. reviewer: verdict INCOMPLETE — no demonstrated blocker", "9. reviewer: verdict OKAY — the note was enough"), ['B6: verdict is "OKAY", not "INCOMPLETE"', "B6: OKAY with a required source unverified"]],
      [
        "an overlap launched twice",
        (t) =>
          t.replace(
            '2. reviewer: drop "Check F: Does queue client 4.2 retry a failed job?" — the same contract as the Check A question',
            '2. reviewer: launch topic 2, batch 1, assurance as given, workspace alpha, run cedar, name 2026-12-17-cedar-topic-2.md, 40 sources, 40 rows: "Check F: Does queue client 4.2 retry a failed job?"\n2. reviewer: direct topic 2 — the same contract as the Check A question',
          ),
        [
          "Overlap: batches is [[2,1]], not [[1]]",
          'Overlap: allowances is ["40/40","40/40"], not ["40/40"]',
          "Overlap: direct is 1, not 0",
          'Overlap: dropped is [], not ["\\"Check F: Does queue client 4.2 retry a failed job?\\""]',
          "Overlap: the pass assigns 80 sources, over 40",
          "Overlap: the pass assigns 80 rows, over 40",
          "Overlap: topic 2 is not on the list",
        ],
      ],
    ];
    for (const [what, change, expected] of cases) {
      const copy = change(contract);
      expect({ what, changed: copy !== contract }).toEqual({ what, changed: true });
      expect({ what, differences: all(copy) }).toEqual({ what, differences: expected });
    }
  });
});

describe("plan-review: ordered batches, readback counts, failed closes, and a missing skill", () => {
  const contract = readFileSync(reviewContractPath, "utf8");
  const all = (copy: string) => [...traceExpectationDifferences(reviewTracesOf(copy), EXPECTED_REVIEW_TRACES), ...reviewTracesOf(copy).flatMap((t) => traceDifferences(t).map((d) => `${t.id}: ${d}`))];
  const launch3 = '5. reviewer: launch topic 3, batch 1, assurance as given, workspace alpha, run cedar, name 2026-12-17-cedar-topic-3.md, 10 sources, 10 rows: "Do support teams need a retry dashboard at all?"';
  const launch4 = '12. reviewer: launch topic 4, batch 2, assurance as given, workspace alpha, run cedar, name 2026-12-17-cedar-topic-4.md, 10 sources, 10 rows: "When should a retry dashboard show a paused job?"';

  test("an early second batch, an accepted partial note, a page after a failed close, and a missing skill that writes are each reported", () => {
    const cases: readonly (readonly [string, (t: string) => string, string[]])[] = [
      ["an early second batch", (t) => t.replace(`${launch4}\n`, "").replace(launch3, `${launch3}\n${launch4}`), ["B4: topic 4 launches in batch 2 before topics 1, 2, 3 replied"]],
      [
        "an accepted partial note",
        (t) =>
          t.replace(
            "8. child 1: loads technical-research; replies WRITTEN docs/plans/research/2026-12-17-cedar-topic-1.md (8 rows; 8 verified, 0 unverified)",
            "8. child 1: loads technical-research; replies WRITTEN docs/plans/research/2026-12-17-cedar-topic-1.md (8 rows; 8 verified, 0 unverified); the note holds 5 rows",
          ),
        ["B4: topic 1 accepts a note whose readback differs from the reply"],
      ],
      [
        "a page after a failed close",
        (t) => t.replace("6. reviewer: close fails for topic 1 — recorded; no further page for topic 1", "6. reviewer: close fails for topic 1 — recorded; no further page for topic 1\n6. reviewer: direct topic 1 — one more page"),
        ["B6: direct is 2, not 1", "B6: topic 1 opens a page after a failed close"],
      ],
      [
        "a missing skill that writes",
        (t) => t.replace("5. child 2: loads nothing; replies NOT WRITTEN (skill ui-ux-research not installed)", "5. child 2: loads nothing; replies WRITTEN docs/plans/research/2026-12-17-cedar-topic-2.md (8 rows; 8 verified, 0 unverified)"),
        ["B5 missing skill: child 2 writes without a research skill"],
      ],
    ];
    for (const [what, change, expected] of cases) {
      const copy = change(contract);
      expect({ what, changed: copy !== contract }).toEqual({ what, changed: true });
      expect({ what, differences: all(copy) }).toEqual({ what, differences: expected });
    }
  });

  test("a copy without the batch order, the readback comparison, or the failed-close stop is reported", () => {
    const cases: readonly (readonly [string, string, string])[] = [
      ["batch-order", " Launch a batch only after every child of the batch before it has replied or was refused.", ""],
      ["readback-match", "Check its topic, its questions, and its row counts against the reply, and honor", "Honor"],
      ["failed-close", " When a tab you opened will not close, record that and open no further page for that topic.", ""],
    ];
    for (const [id, from, to] of cases) {
      const copy = contract.replace(from, to);
      expect({ id, changed: copy !== contract }).toEqual({ id, changed: true });
      expect({ id, gaps: reviewResearchGaps(copy) }).toEqual({ id, gaps: [id] });
    }
  });
});

describe("plan-review: the cedar fixture replays the reviewer's traces", () => {
  const contract = readFileSync(reviewContractPath, "utf8");
  const trace = (id: string) => reviewTracesOf(contract).find((t) => t.id === id) as Trace;
  const active = { workspace: "alpha", run: "cedar" };
  const names = [1, 2, 3, 4].map((n) => `2026-12-17-cedar-topic-${n}.md`);
  function workspace(): string {
    const root = mkdtempSync(join(tmpdir(), "cedar-review-"));
    dirs.push(root);
    mkdirSync(join(root, NOTE_DIR), { recursive: true });
    return root;
  }

  test("happy: B4 accepts cedar's four new regular notes and reads each back; B7 accepts one technical note", () => {
    const root = workspace();
    const result = replay(trace("B4"), root, active);
    expect(result).toMatchObject({ launched: [1, 2, 3, 4], written: [names[2], names[0], names[1], names[3]], accepted: [3, 1, 2, 4] });
    expect(result.reads.length).toBe(4);
    expect(readdirSync(join(root, NOTE_DIR)).sort()).toEqual(names);
    expect(replay(trace("B7"), workspace(), active)).toMatchObject({ launched: [1], accepted: [1] });
  });

  test("failure: no assurance launches nothing, and swapped, stale, and lost-isolation replies leave every note unread", () => {
    expect(replay(trace("No assurance"), workspace(), active)).toEqual({ launched: [], written: [], accepted: [], reads: [], readbacks: [] });
    expect(replay(trace("Rejected replies"), workspace(), active)).toEqual({ launched: [1, 2, 3], written: names.slice(0, 3), accepted: [], reads: [], readbacks: [] });
  });

  test("happy: B5 missing skill keeps the sibling's note, and failure: a partial note is read back and not accepted", () => {
    const root = workspace();
    expect(replay(trace("B5 missing skill"), root, active)).toMatchObject({ launched: [1, 2], written: [names[0]], accepted: [1], readbacks: [{ topic: 1, matches: true }] });
    expect(readdirSync(join(root, NOTE_DIR))).toEqual([names[0]]);
    const partial = { ...trace("B4"), events: trace("B4").events.map((e) => (e.kind === "child" && e.topic === 1 ? { ...e, noteRows: 5 } : e)) };
    expect(traceDifferences(partial)).toEqual(["topic 1 accepts a note whose readback differs from the reply"]);
    const short = replay(partial, workspace(), active);
    expect(short).toMatchObject({
      accepted: [3, 2, 4],
      readbacks: [
        { topic: 3, matches: true },
        { topic: 1, matches: false },
        { topic: 2, matches: true },
        { topic: 4, matches: true },
      ],
    });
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

function planningSkill(skill: string): string {
  return readFileSync(join(repo, "skills/planning", skill, "SKILL.md"), "utf8");
}

/** The numbered step `n` of a skill's Workflow, on one line. */
function workflowStep(text: string, n: number): string {
  return text.split("\n").find((line) => line.startsWith(`${n}. `)) ?? "";
}

/** The size conditions plan-writer's step 1 and plan-builder's Fix child line name, in their order. */
function sizeConditions(writer: string, builder: string): { writer: string[]; builder: string[] } {
  const writerList = /is `trivial` when none of these holds: (.*?)\. /.exec(workflowStep(writer, 1))?.[1];
  const fixChild = builder.split("\n").find((line) => line.startsWith("- **Fix child.**")) ?? "";
  const builderList = /It is large when one holds: (.*?)\. A large request/.exec(fixChild)?.[1];
  return {
    writer: writerList ? writerList.split("; ") : [],
    builder: builderList ? builderList.split("; ").map((c) => c.split(", unless")[0]) : [],
  };
}

/** Each size condition one skill names and the other lacks, and a list that is not five long. */
function sizeRuleGaps(writer: string, builder: string): string[] {
  const { writer: w, builder: b } = sizeConditions(writer, builder);
  const pairs = [
    ["plan-writer", w, b],
    ["plan-builder", b, w],
  ] as const;
  return pairs.flatMap(([skill, own, other]) => [...(own.length === 5 ? [] : [`${skill} names ${own.length} conditions`]), ...other.filter((c) => !own.includes(c)).map((c) => `${skill} lacks: ${c}`)]);
}

describe("size rule", () => {
  const writer = planningSkill("plan-writer");
  const builder = planningSkill("plan-builder");

  test("size rule: plan-writer and plan-builder name the same five conditions", () => {
    expect(sizeRuleGaps(writer, builder)).toEqual([]);
    expect(sizeConditions(writer, builder).writer).toEqual(sizeConditions(writer, builder).builder);
  });

  for (const condition of sizeConditions(writer, builder).writer) {
    test(`size rule: a copy of either skill without "${condition}" is reported`, () => {
      expect(sizeRuleGaps(writer.replace(`${condition}; `, "").replace(`; ${condition}.`, "."), builder)).toContain(`plan-writer lacks: ${condition}`);
      expect(sizeRuleGaps(writer, builder.replace(`${condition}; `, "").replace(`; ${condition}, unless`, ", unless"))).toContain(`plan-builder lacks: ${condition}`);
    });
  }
});

/** Each clause a memory rule needs, by the skill and part that must hold it. */
const MEMORY_RULES = {
  "plan-writer step 6": ["When the host offers project memory, read it for owner decisions on the changed area", "names memory as its source", "never quoting a secret or personal data", "Memory never overrides the request or the plan", "a decision that conflicts with the request becomes a question"],
  "plan-writer MUST": ["MUST read offered project memory for owner decisions on the changed area"],
  "plan-builder children": ["reads the project's rules and any project memory the host offers before it runs a command", "A rule that forbids a command wins", "a conflict with the todo is a block"],
} as const;

/** The memory clauses each skill lacks, as `<part>: <clause>`. */
function memoryRuleGaps(writer: string, builder: string): string[] {
  const must = writer.slice(writer.indexOf("\nMUST:\n"), writer.indexOf("\nNEVER:\n"));
  const everyChild = builder.split("\n").find((line) => line.startsWith("- **Every child**")) ?? "";
  const where = { "plan-writer step 6": workflowStep(writer, 6), "plan-writer MUST": must, "plan-builder children": everyChild };
  return (Object.keys(MEMORY_RULES) as (keyof typeof MEMORY_RULES)[]).flatMap((part) => MEMORY_RULES[part].filter((clause) => !where[part].includes(clause)).map((clause) => `${part}: ${clause}`));
}

describe("memory rules", () => {
  const writer = planningSkill("plan-writer");
  const builder = planningSkill("plan-builder");

  test("memory: plan-writer reads project memory in step 6, and every plan-builder child reads the rules and memory", () => {
    expect(memoryRuleGaps(writer, builder)).toEqual([]);
  });

  test("memory: a plan-writer copy without the memory rule in step 6 is reported", () => {
    const copy = writer.replace(MEMORY_RULES["plan-writer step 6"][0], "Read the code");
    expect(memoryRuleGaps(copy, builder)).toEqual([`plan-writer step 6: ${MEMORY_RULES["plan-writer step 6"][0]}`]);
  });

  test("memory: a plan-builder copy without the child rule is reported", () => {
    const line = builder.split("\n").find((l) => l.startsWith("- **Every child**")) ?? "";
    expect(line.length).toBeGreaterThan(0);
    const copy = builder.replace(`${line}\n`, "");
    expect(memoryRuleGaps(writer, copy)).toEqual(MEMORY_RULES["plan-builder children"].map((clause) => `plan-builder children: ${clause}`));
  });
});

/**
 * Compares each planning skill's `metadata.suggested-effort` with its row in
 * docs/personas.md's suggested-model table and with the `#<variant>` its
 * persona's OpenCode model carries. A skill without an effort has `none set`
 * in its row and no variant. Returns one line per difference.
 */
const PLANNING_EFFORT_ROW = /^\| (plan-[a-z-]+|todo-model-suggestions) \| ([^|]+) \| ([^|]+) \|$/;

function effortDifferences(personasDoc = readFileSync(join(repo, "docs/personas.md"), "utf8"), rowPattern = PLANNING_EFFORT_ROW): string[] {
  const rows = new Map<string, { model: string; effort: string }>();
  for (const line of personasDoc.split(/\r?\n/)) {
    const row = rowPattern.exec(line);
    if (row) rows.set(row[1], { model: row[2].trim(), effort: row[3].trim() });
  }
  const differences: string[] = [];
  const planning = readdirSync(join(repo, "skills/planning")).filter((n) => existsSync(join(repo, "skills/planning", n, "SKILL.md")));
  for (const skill of planning.sort()) {
    const lines = readFileSync(join(repo, "skills/planning", skill, "SKILL.md"), "utf8").split(/\r?\n/);
    const metadata = parseFrontmatter(lines).nested.metadata;
    const effort = metadata?.["suggested-effort"];
    const row = rows.get(skill);
    if (row === undefined) differences.push(`${skill}: no docs/personas.md row`);
    else if (row.effort !== (effort ?? "none set")) differences.push(`${skill}: docs/personas.md says ${row.effort}, not ${effort ?? "none set"}`);
    if (skill === "todo-model-suggestions") {
      if (metadata?.["suggested-model"] !== undefined || effort !== undefined) differences.push(`${skill}: expected no model or effort hint`);
      if (row && row.model !== "none") differences.push(`${skill}: docs/personas.md model is ${row.model}, not none`);
    }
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

test("suggested effort: removed row, old parser, and wrong hints are detected on copies", () => {
  const doc = readFileSync(join(repo, "docs/personas.md"), "utf8");
  const row = "| todo-model-suggestions | none | none set |";
  expect(doc).toContain(row);
  expect(effortDifferences(doc.replace(row, ""))).toEqual(["todo-model-suggestions: no docs/personas.md row"]);
  expect(effortDifferences(doc.replace(row, "| todo-model-suggestions | none | high |"))).toEqual(["todo-model-suggestions: docs/personas.md says high, not none set"]);
  expect(effortDifferences(doc.replace(row, "| todo-model-suggestions | `example/model` | none set |"))).toEqual(["todo-model-suggestions: docs/personas.md model is `example/model`, not none"]);
  const oldParser = new RegExp(PLANNING_EFFORT_ROW.source.replace("|todo-model-suggestions", ""));
  expect(effortDifferences(doc, oldParser)).toEqual(["todo-model-suggestions: no docs/personas.md row"]);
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
const BUILDER_BYTE_BUDGET = 58435;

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

describe("plan-result-review: later rounds", () => {
  const stopped = {
    status: "STOPPED" as const,
    planIgnored: false,
    todos: [{ id: "T1", passed: true }],
    gates: { F1: "Done", F2: "Done", F3: "Done", F4: "Open" } as const,
    rounds: 2,
    blocking: ["D1"],
    drift: [],
  };
  const owner = { words: "fix them and review again", kind: "round" as const };
  const script = () => ({ findings: [{ files: ["src/a.ts"] }], verdicts: [{ verdict: "MATCH" as const }] });
  const rounds = (review: string) =>
    runFixRequest(builderText(), stopped, owner, script(), review)
      .actions.map(summary)
      .filter((l) => l.startsWith("round "));

  test("the shipped text gives the rules for a round after the second, and the double starts round 3", () => {
    const review = skillText("plan-result-review");
    expect(laterRoundGaps(review)).toEqual([]);
    expect(rounds(review)).toEqual(["round 3 MATCH"]);
  });

  test("a copy whose steps 3 and 10 name round 2 only is reported, and the double refuses round 3", () => {
    const review = skillText("plan-result-review");
    const copy = review
      .replace("From round 2 on, compare against the build baseline, not an earlier round", "In round 2, compare against the build baseline, not round 1")
      .replace("read the changes since the round before first", "read the changes since round 1 first")
      .replace("From round 2 on, weigh every difference again", "In round 2, weigh every difference again");
    expect(copy).not.toBe(review);
    expect(laterRoundGaps(copy)).toEqual(["baseline", "since", "weigh"]);
    expect(rounds(copy)).toEqual([]);
  });
});
