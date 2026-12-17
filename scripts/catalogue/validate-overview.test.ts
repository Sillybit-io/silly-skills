/**
 * Tests for the extract-product-overview guide checker, {@link checkOverview}
 * and the command line around it.
 *
 * The fixtures below are written by hand, and every expected diagnostic is a
 * literal or is built from this file's own chapter list and the fixture's own
 * lines, never from the checker. The CLI tests copy the script alone into a
 * disposable skill folder, run it with Bun from there against a separate
 * disposable product root, and compare every byte of both trees before and
 * after. A canary word sits in every fixture and must never reach the output.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { copyFileSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkOverview } from "../../skills/docs/extract-product-overview/scripts/validate-overview.ts";

const SCRIPT = join(import.meta.dir, "..", "..", "skills", "docs", "extract-product-overview", "scripts", "validate-overview.ts");
const TARGET = "docs/product-overview.md";
const CANARY = "QZCANARY41";

/** The chapters of the 0.2.0 guide, in order, as the plan's Guide contract lists them. */
const CHAPTERS = ["The product in one sentence", "The problem", "Who it is for", "What people can do", "How the product is organized", "Process flow", "Product work graph", "Product principles", "Vocabulary", "Business model", "Where it stands today", "Open questions", "Sources"] as const;

/** Writes fences as ''' in the fixtures, so the template literals need no escaped backticks. */
const md = (text: string): string => text.replaceAll("'''", "```");

const FRONTMATTER = `---
created-date: "2026-12-17"
updated-date: "2026-12-17"
updated-by-model: "claude-opus-5-5"
version: "0.2.0"
---`;

const PROCESS_DIAGRAM = `'''mermaid
flowchart TD
  start["Borrower opens the reservation screen"] --> check{"Kit already on loan?"}
  check -->|"Yes"| blocked["Reservation blocked until the kit comes back"]
  check -->|"No"| reserved["Kit reserved"]
  reserved --> loan["Steward hands the kit over"]
  loan --> back["Steward checks the kit in"]
  blocked --> back
'''`;

const PROCESS_PROSE = `The flow starts when a borrower tries to reserve a kit. A borrower who still holds a kit is blocked and must bring it back first. ${CANARY}`;

const WORK_DIAGRAM = `'''mermaid
flowchart LR
  borrower["Borrower"] -->|"reservation"| queue["Steward queue"]
  steward["Steward"] -->|"kit"| borrower
  borrower -->|"returned kit"| steward
  steward -->|"availability"| members["Members"]
'''`;

const WORK_PROSE = "The borrower sends a reservation to the steward queue. The steward hands the kit over and takes it back, and every member then sees the kit as available.";

/** A complete draft of a made-up lending product, with two open questions and their pointers. */
const DRAFT = md(`${FRONTMATTER}

# Kitshelf ${CANARY}

## The product in one sentence

Kitshelf lets the members of one community workshop borrow shared tool kits, one kit at a time. ${CANARY}

## The problem

The workshop owns far fewer kits than members who want them, so a kit kept for weeks blocks everyone else.

## Who it is for

A borrower is a workshop member who needs a kit for a job. A steward is a volunteer who runs the desk where kits change hands.

## What people can do

A borrower reserves a kit, collects it from a steward, and brings it back.

1. The borrower opens the reservation screen and presses **Reserve this kit**.
2. A steward finds the kit in the **Ready for pickup** list and presses **Hand over**.
3. The borrower brings the kit back, and a steward presses **Check in**.

For example, a borrower who reserves the tile cutter on Monday collects it at the desk that evening.

### When a reservation is blocked

A borrower who already has a kit on loan sees "You already have a kit on loan. Return it before you reserve another."

## How the product is organized

Kitshelf has two screens: the reservation screen for borrowers and the pickup screen for stewards.

## Process flow

${PROCESS_DIAGRAM}

${PROCESS_PROSE}

## Product work graph

${WORK_DIAGRAM}

${WORK_PROSE}

## Product principles

Fair access comes first: one kit per borrower keeps the kits moving.

## Vocabulary

A kit is a set of tools lent as one item. Check in is the steward's step that ends a loan.

## Business model

Loans are free today. Whether that changes is not decided yet (open question 1).

## Where it stands today

Reservations, hand-over, and check-in work today. A borrower will be able to renew a loan once when nobody else is waiting (planned). How long a loan may last is not known (open question 2).

## Open questions

1. Will the workshop ever charge for a loan? — No document or screen mentions money. ${CANARY}
2. How long may a borrower keep a kit? — No screen gives a loan period.

## Sources

- What Kitshelf is for and why loans are limited: the product intent — stated
- How a loan moves: the reservation and pickup screens — observed
- That loans are free: the owner's answer — owner

Product documents:

- \`README.md\` — read
- \`docs/product/intent.md\` — read
`);

/** The same guide after cleanup: no Open questions, no pointers, no Product documents list; the caveats stay. */
const CLEAN = md(`---
created-date: "2026-12-17"
updated-date: "2026-12-18"
updated-by-model: "claude-opus-5-5"
version: "0.2.0"
---

# Kitshelf ${CANARY}

## The product in one sentence

Kitshelf lets the members of one community workshop borrow shared tool kits, one kit at a time. ${CANARY}

## The problem

The workshop owns far fewer kits than members who want them, so a kit kept for weeks blocks everyone else.

## Who it is for

A borrower is a workshop member who needs a kit for a job. A steward is a volunteer who runs the desk where kits change hands.

## What people can do

A borrower reserves a kit, collects it from a steward, and brings it back.

1. The borrower opens the reservation screen and presses **Reserve this kit**.
2. A steward finds the kit in the **Ready for pickup** list and presses **Hand over**.
3. The borrower brings the kit back, and a steward presses **Check in**.

## How the product is organized

Kitshelf has two screens: the reservation screen for borrowers and the pickup screen for stewards.

## Process flow

${PROCESS_DIAGRAM}

${PROCESS_PROSE}

## Product work graph

${WORK_DIAGRAM}

${WORK_PROSE}

## Product principles

Fair access comes first: one kit per borrower keeps the kits moving.

## Vocabulary

A kit is a set of tools lent as one item. Check in is the steward's step that ends a loan.

## Business model

Loans are free today. Whether that changes is not decided yet.

## Where it stands today

Reservations, hand-over, and check-in work today. How long a loan may last is not known.

## Sources

- What Kitshelf is for and why loans are limited: the product intent — stated
- How a loan moves: the reservation and pickup screens — observed
- That loans are free: the owner's answer — owner
`);

/** A draft whose discovery found no product document. */
const NO_DOCUMENTS = DRAFT.replace("- `README.md` — read\n- `docs/product/intent.md` — read", "- none found").replace("the product intent — stated", "the reservation screen's own copy — stated");

/** A one-person product: one member, one page, no colleague and no decision but the one the page shows. */
const SINGLE_ACTOR = md(`---
created-date: "2026-11-02"
updated-date: "2026-12-17"
updated-by-model: "gpt-6.3-astra"
version: "0.2.0"
---

# Slipcheck

## The product in one sentence

Slipcheck tells the members of one sailing club whether they can launch a boat from the club slipway now. ${CANARY}

## The problem

The slipway dries out at low tide, so a member who arrives at the wrong time cannot launch.

## Who it is for

A member of the sailing club who wants to take a boat out.

## What people can do

A member checks the slipway page before a trip.

1. The member opens the slipway page and reads today's launch window.

Outside the window, the page says "No launch now" and gives the time the next window opens.

## How the product is organized

Slipcheck is one page.

## Process flow

'''mermaid
flowchart TD
  open["Member opens the slipway page"] --> window{"Inside the launch window?"}
  window -->|"Yes"| launch["Member launches the boat"]
  window -->|"No"| wait["Page shows when the next window opens"]
'''

The member reads one answer and either launches or waits for the next window.

## Product work graph

'''mermaid
flowchart LR
  page["Slipway page"] -->|"launch window"| member["Member"]
  member -->|"launch or wait"| slipway["Slipway"]
'''

The page gives the member the launch window. The member alone decides to launch or to wait; nobody else takes part.

## Product principles

One answer, readable at a glance on the quay.

## Vocabulary

The launch window is the time when the slipway holds enough water to launch.

## Business model

The club runs the page for its members at no charge, as the owner confirmed.

## Where it stands today

The slipway page works today.

## Open questions

None.

## Sources

- Why the slipway is not always usable: the slipway page's own copy — stated
- The launch window and the No launch now message: the slipway page — observed

Product documents:

- \`README.md\` — not read
- withheld: a path that is not safe to name — read
`);

/** The same one-person guide after cleanup. */
const SINGLE_ACTOR_CLEAN = SINGLE_ACTOR.slice(0, SINGLE_ACTOR.indexOf("## Open questions")) + SINGLE_ACTOR.slice(SINGLE_ACTOR.indexOf("## Sources"), SINGLE_ACTOR.indexOf("\nProduct documents:") + 1);

/* ── helpers ───────────────────────────────────────────────────────────────── */

/** Replaces the one occurrence of `from`; throws unless it occurs exactly once, so no case edits nothing. */
function swap(text: string, from: string, to: string): string {
  const at = text.indexOf(from);
  if (at === -1 || text.lastIndexOf(from) !== at) throw new Error(`not exactly once: ${from.slice(0, 60)}`);
  return text.slice(0, at) + to + text.slice(at + from.length);
}

/** The 1-based line of the one line equal to `line`; throws unless there is exactly one. */
function lineOf(text: string, line: string): number {
  const lines = text.split("\n");
  const at = lines.indexOf(line);
  if (at === -1 || lines.lastIndexOf(line) !== at) throw new Error(`not exactly one line: ${line.slice(0, 60)}`);
  return at + 1;
}

/** The 1-based lines that contain `part`, in order. */
function linesWith(text: string, part: string): number[] {
  return text.split("\n").flatMap((line, i) => (line.includes(part) ? [i + 1] : []));
}

/** The [start, end) line indexes of chapter `title`: its heading up to the next H2. The fixtures hold no H2 inside a fence. */
function sectionOf(lines: string[], title: string): [number, number] {
  const start = lines.indexOf(`## ${title}`);
  if (start === -1) throw new Error(`no chapter ${title}`);
  const next = lines.findIndex((line, i) => i > start && line.startsWith("## "));
  return [start, next === -1 ? lines.length : next];
}

/* ── the CLI in disposable roots ───────────────────────────────────────────── */

const scratch = mkdtempSync(join(tmpdir(), "validate-overview-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** A copy of the skill that holds the checker alone, so any import of repository code would fail. */
const skillCopy = join(scratch, "skill");
mkdirSync(join(skillCopy, "scripts"), { recursive: true });
copyFileSync(SCRIPT, join(skillCopy, "scripts", "validate-overview.ts"));

let roots = 0;

/** A fresh product root, with `guide` at the target path when given. */
function productRoot(guide?: string | Buffer): string {
  roots++;
  const root = join(scratch, `product-${roots}`);
  mkdirSync(join(root, "docs"), { recursive: true });
  writeFileSync(join(root, "README.md"), `# Product ${CANARY}\n`);
  if (guide !== undefined) writeFileSync(join(root, TARGET), guide);
  return root;
}

type Run = { exit: number; stdout: string; stderr: string };

/** Runs the copied checker from the copied skill folder, the way the Structural gate gives the command. */
function run(args: string[]): Run {
  const result = Bun.spawnSync({ cmd: [process.execPath, "--no-env-file", "--no-install", "./scripts/validate-overview.ts", ...args], cwd: skillCopy, stdout: "pipe", stderr: "pipe" });
  return { exit: result.exitCode ?? -1, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

/** Every entry below `dir`: its type, and the bytes' hash of a file or the target of a link. */
function tree(dir: string): Record<string, string> {
  const entries: Record<string, string> = {};
  const walk = (path: string, name: string): void => {
    const info = lstatSync(path);
    if (info.isSymbolicLink()) entries[name] = `link ${readlinkSync(path)}`;
    else if (info.isDirectory()) {
      entries[name] = "folder";
      for (const child of readdirSync(path).sort()) walk(join(path, child), `${name}/${child}`);
    } else entries[name] = `file ${info.nlink} ${createHash("sha256").update(readFileSync(path)).digest("hex")}`;
  };
  walk(dir, ".");
  return entries;
}

/** Runs the checker on `root` and asserts that nothing under the scratch folder changed and no fixture text reached the output. */
function check(args: string[]): Run {
  const before = tree(scratch);
  const result = run(args);
  expect(tree(scratch)).toEqual(before);
  expect(result.stdout).not.toContain(CANARY);
  expect(result.stderr).not.toContain(CANARY);
  return result;
}

const USAGE_ERROR = "validate-overview: expected a phase, draft or clean, then --root <product-root>, and nothing else\nUsage: bun --no-env-file --no-install ./scripts/validate-overview.ts <draft|clean> --root <product-root>\n";

describe("validate-overview: saved copies", () => {
  const passes: readonly (readonly [string, string, "draft" | "clean"])[] = [
    ["a saved draft", DRAFT, "draft"],
    ["a saved clean guide", CLEAN, "clean"],
    ["a saved draft whose discovery found no product document", NO_DOCUMENTS, "draft"],
    ["a saved one-person draft", SINGLE_ACTOR, "draft"],
    ["a saved one-person clean guide", SINGLE_ACTOR_CLEAN, "clean"],
  ];

  for (const [name, guide, phase] of passes) {
    test(`happy: the copied script passes ${name} in the ${phase} phase and changes no byte`, () => {
      const root = productRoot(guide);
      expect(check([phase, "--root", root])).toEqual({ exit: 0, stdout: `validate-overview: ${phase}: pass (${TARGET})\n`, stderr: "" });
      expect(readFileSync(join(root, TARGET), "utf8")).toBe(guide);
    });
  }

  test("happy: a relative root resolves against the folder the checker runs from", () => {
    const root = productRoot(DRAFT);
    expect(check(["draft", "--root", `../${root.split("/").at(-1)}`])).toEqual({ exit: 0, stdout: `validate-overview: draft: pass (${TARGET})\n`, stderr: "" });
  });

  test("happy: the copied script imports nothing but Node built-ins", () => {
    const source = readFileSync(join(skillCopy, "scripts", "validate-overview.ts"), "utf8");
    const specifiers = [...source.matchAll(/^import\s[^;]*?from\s+"([^"]+)"/gm), ...source.matchAll(/\bimport\(\s*"([^"]+)"/g), ...source.matchAll(/\brequire\(\s*"([^"]+)"/g)].map((match) => match[1] ?? "");
    expect(specifiers.length).toBeGreaterThan(0);
    expect(specifiers.filter((specifier) => !specifier.startsWith("node:"))).toEqual([]);
  });
});

describe("validate-overview: unsafe or invalid targets and phases", () => {
  test("failure: a draft checked as a clean guide fails with exit 1 and a rule and line, not its text", () => {
    const root = productRoot(DRAFT);
    const line = lineOf(DRAFT, "## Open questions");
    expect(check(["clean", "--root", root])).toEqual({ exit: 1, stdout: `validate-overview: clean: fail (${TARGET}), 1 problem\n- line ${line}: phase: "Open questions" belongs to a draft; a clean guide omits it\n`, stderr: "" });
  });

  test("failure: a clean guide checked as a draft fails with exit 1", () => {
    const root = productRoot(CLEAN);
    expect(check(["draft", "--root", root])).toEqual({ exit: 1, stdout: `validate-overview: draft: fail (${TARGET}), 1 problem\n- chapters: missing chapter "Open questions"\n`, stderr: "" });
  });

  test("failure: a draft with no work graph fails with exit 1", () => {
    const guide = swap(DRAFT, `${md(WORK_DIAGRAM)}\n\n`, "");
    const root = productRoot(guide);
    const line = lineOf(guide, "## Product work graph");
    expect(check(["draft", "--root", root])).toEqual({ exit: 1, stdout: `validate-overview: draft: fail (${TARGET}), 1 problem\n- line ${line}: diagram: "Product work graph" has no Mermaid flowchart\n`, stderr: "" });
  });

  test("failure: a linked target is refused with exit 2", () => {
    const root = productRoot();
    const outside = productRoot(DRAFT);
    symlinkSync(join(outside, TARGET), join(root, TARGET));
    expect(check(["draft", "--root", root])).toEqual({ exit: 2, stdout: "", stderr: `validate-overview: draft: ${TARGET} is a link\n` });
  });

  test("failure: a target behind a linked docs folder is refused with exit 2", () => {
    const root = join(scratch, "linked-parent");
    mkdirSync(root);
    const outside = productRoot(DRAFT);
    symlinkSync(join(outside, "docs"), join(root, "docs"));
    expect(check(["draft", "--root", root])).toEqual({ exit: 2, stdout: "", stderr: "validate-overview: draft: the docs folder is a link\n" });
  });

  test("failure: a linked product root is refused with exit 2", () => {
    const outside = productRoot(DRAFT);
    const root = join(scratch, "linked-root");
    symlinkSync(outside, root);
    expect(check(["draft", "--root", root])).toEqual({ exit: 2, stdout: "", stderr: "validate-overview: draft: the product root is a link\n" });
  });

  test("failure: a hard-linked target is refused with exit 2", () => {
    const root = productRoot(DRAFT);
    linkSync(join(root, TARGET), join(scratch, `hard-link-${roots}.md`));
    expect(check(["draft", "--root", root])).toEqual({ exit: 2, stdout: "", stderr: `validate-overview: draft: ${TARGET} has more than one hard link\n` });
  });

  test("failure: a folder at the target path is refused with exit 2", () => {
    const root = productRoot();
    mkdirSync(join(root, TARGET));
    expect(check(["draft", "--root", root])).toEqual({ exit: 2, stdout: "", stderr: `validate-overview: draft: ${TARGET} is not a regular file\n` });
  });

  test("failure: a missing target is refused with exit 2", () => {
    const root = productRoot();
    expect(check(["clean", "--root", root])).toEqual({ exit: 2, stdout: "", stderr: `validate-overview: clean: ${TARGET} is missing or cannot be read\n` });
  });

  test("failure: a target that is not valid UTF-8 is refused with exit 2", () => {
    const root = productRoot(Buffer.concat([Buffer.from(DRAFT.slice(0, 200)), Buffer.from([0xc3, 0x28]), Buffer.from(CANARY)]));
    expect(check(["draft", "--root", root])).toEqual({ exit: 2, stdout: "", stderr: `validate-overview: draft: ${TARGET} is not valid UTF-8\n` });
  });

  const root = productRoot(DRAFT);
  const usage: readonly (readonly [string, string[]])[] = [
    ["an extra path", ["draft", "--root", root, join(scratch, "other.md")]],
    ["an extra flag", ["draft", "--root", root, "--fix"]],
    ["no root", ["draft"]],
    ["no phase", ["--root", root]],
    ["an unknown phase", ["review", "--root", root]],
    ["the root before the phase", ["--root", root, "draft"]],
    ["an empty root", ["draft", "--root", ""]],
    ["a file argument in place of the root flag", ["draft", join(root, TARGET)]],
  ];

  for (const [name, args] of usage) {
    test(`failure: ${name} is refused with exit 2 and the usage`, () => {
      expect(check(args)).toEqual({ exit: 2, stdout: "", stderr: USAGE_ERROR });
    });
  }
});

/* ── the text check ────────────────────────────────────────────────────────── */

describe("validate-overview: each chapter missing, duplicated, reordered, empty, or fenced", () => {
  const lines = DRAFT.split("\n");

  CHAPTERS.forEach((title, i) => {
    const [start, end] = sectionOf(lines, title);

    test(`failure: a draft without "${title}" is reported`, () => {
      const copy = [...lines.slice(0, start), ...lines.slice(end)].join("\n");
      expect(checkOverview(copy, "draft")).toEqual([`chapters: missing chapter "${title}"`]);
    });

    test(`failure: a draft with "${title}" twice is reported`, () => {
      const copy = [...lines.slice(0, end), `## ${title}`, "", "A repeated chapter.", "", ...lines.slice(end)].join("\n");
      expect(checkOverview(copy, "draft")).toEqual([`line ${end + 1}: chapters: "${title}" appears more than once`]);
    });

    test(`failure: a draft with "${title}" out of place is reported`, () => {
      const [a, b] = i < CHAPTERS.length - 1 ? [i, i + 1] : [i - 1, i];
      const [aStart, aEnd] = sectionOf(lines, CHAPTERS[a] ?? "");
      const [, bEnd] = sectionOf(lines, CHAPTERS[b] ?? "");
      const copy = [...lines.slice(0, aStart), ...lines.slice(aEnd, bEnd), ...lines.slice(aStart, aEnd), ...lines.slice(bEnd)].join("\n");
      const moved = CHAPTERS[a] ?? "";
      expect(checkOverview(copy, "draft")).toEqual([`line ${lineOf(copy, `## ${moved}`)}: chapters: "${moved}" is out of order`]);
    });

    test(`failure: a draft with an empty "${title}" is reported`, () => {
      const copy = [...lines.slice(0, start + 1), "", ...lines.slice(end)].join("\n");
      const heading = start + 1;
      const special: Record<string, string[]> = {
        "What people can do": [`line ${heading}: prose: "What people can do" holds no prose`, `line ${heading}: steps: "What people can do" has no numbered steps`],
        "Process flow": [`line ${heading}: prose: "Process flow" holds no prose`, `line ${heading}: diagram: "Process flow" has no Mermaid flowchart`],
        "Product work graph": [`line ${heading}: prose: "Product work graph" holds no prose`, `line ${heading}: diagram: "Product work graph" has no Mermaid flowchart`],
        "Open questions": [
          `line ${linesWith(copy, "(open question 1)")[0]}: pointer: a pointer to open question 1, which does not exist`,
          `line ${linesWith(copy, "(open question 2)")[0]}: pointer: a pointer to open question 2, which does not exist`,
          `line ${heading}: questions: Open questions holds neither None. nor a numbered question`,
        ],
        Sources: [`line ${heading}: sources: Sources has no source group`, `line ${heading}: inventory: a draft needs the Product documents list`],
      };
      const expected = Object.hasOwn(special, title) ? special[title] : [`line ${heading}: prose: "${title}" holds no prose`];
      expect(checkOverview(copy, "draft")).toEqual(expected);
    });

    test(`failure: a draft whose "${title}" sits inside a code block is reported`, () => {
      const copy = [...lines.slice(0, start), "````markdown", ...lines.slice(start, end), "````", "", ...lines.slice(end)].join("\n");
      const missing = `chapters: missing chapter "${title}"`;
      expect(checkOverview(copy, "draft")).toEqual(i === 0 ? [`line ${start + 1}: title: text between the title and the first chapter`, missing] : [missing]);
    });
  });

  const cleanLines = CLEAN.split("\n");
  for (const title of CHAPTERS.filter((each) => each !== "Open questions")) {
    test(`failure: a clean guide without "${title}" is reported`, () => {
      const [start, end] = sectionOf(cleanLines, title);
      expect(checkOverview([...cleanLines.slice(0, start), ...cleanLines.slice(end)].join("\n"), "clean")).toEqual([`chapters: missing chapter "${title}"`]);
    });
  }

  test("failure: a chapter heading that is not part of the guide is reported", () => {
    const copy = swap(DRAFT, "## Product principles\n", "## Pricing\n\nNo prices.\n\n## Product principles\n");
    expect(checkOverview(copy, "draft")).toEqual([`line ${lineOf(copy, "## Pricing")}: chapters: an H2 heading that is not a chapter of the guide`]);
  });

  test("failure: a chapter quoted instead of written is reported", () => {
    expect(checkOverview(swap(DRAFT, "## Vocabulary\n", "> ## Vocabulary\n"), "draft")).toEqual(['chapters: missing chapter "Vocabulary"']);
  });
});

describe("validate-overview: headings that only look like headings", () => {
  test("happy: headings inside code, comments, quotes, and indented lines are ignored", () => {
    const fakes = md("'''text\n## The problem\n# Kitshelf\n'''\n\n<!-- ## Product principles -->\n\n<!--\n## Vocabulary\n# Another title\n-->\n\n> ## Business model\n\n    ## Sources\n\n");
    expect(checkOverview(swap(DRAFT, "## Who it is for\n", `${fakes}## Who it is for\n`), "draft")).toEqual([]);
  });

  const screens = "Kitshelf has two screens: the reservation screen for borrowers and the pickup screen for stewards.\n";
  const cases: readonly (readonly [string, string, string, (copy: string) => string[]])[] = [
    ["an indented heading", "## Vocabulary\n", "  ## Vocabulary\n", (copy) => [`line ${lineOf(copy, "  ## Vocabulary")}: ambiguous: an indented heading or code fence`, 'chapters: missing chapter "Vocabulary"']],
    ["a setext underline", screens, `${screens}---\n`, (copy) => [`line ${lineOf(copy, screens.trim()) + 1}: ambiguous: a setext underline that turns the line above into a heading`]],
    ["a hash with no space", "Fair access comes first", "#Fair access comes first", (copy) => [`line ${linesWith(copy, "#Fair access")[0]}: ambiguous: a line that starts with # but is not a heading`]],
  ];

  for (const [name, from, to, expected] of cases) {
    test(`failure: ${name} is reported as ambiguous`, () => {
      const copy = swap(DRAFT, from, to);
      expect(checkOverview(copy, "draft")).toEqual(expected(copy));
    });
  }

  test("failure: a code block that is never closed is reported", () => {
    const copy = `${DRAFT}\n${md("'''text")}\nleft open\n`;
    const line = copy.split("\n").length - 2;
    expect(checkOverview(copy, "draft")).toEqual([`line ${line}: fence: a code block is never closed`, `line ${line}: sources: a line in the Product documents list that is not an entry`]);
  });

  test("failure: a comment that is never closed is reported", () => {
    const copy = `${DRAFT}\n<!-- left open\n`;
    expect(checkOverview(copy, "draft")).toEqual([`line ${copy.split("\n").length - 1}: comment: an HTML comment is never closed`]);
  });
});

describe("validate-overview: metadata and title", () => {
  const cases: readonly (readonly [string, string, string, string[]])[] = [
    ["a created date that is not a real date", 'created-date: "2026-12-17"', 'created-date: "2026-02-30"', ["line 2: metadata: created-date is not a real calendar date"]],
    ["an updated month that does not exist", 'updated-date: "2026-12-17"', 'updated-date: "2026-13-01"', ["line 3: metadata: updated-date is not a real calendar date"]],
    ["a date in another order", 'updated-date: "2026-12-17"', 'updated-date: "17-12-2026"', ["line 3: metadata: updated-date is not a real calendar date"]],
    ["a creation after the update", 'created-date: "2026-12-17"', 'created-date: "2026-12-18"', ["line 3: metadata: updated-date is before created-date"]],
    ["a placeholder model", 'updated-by-model: "claude-opus-5-5"', 'updated-by-model: "<model>"', ["line 4: metadata: updated-by-model is not a plausible model ID"]],
    ["an unknown model", 'updated-by-model: "claude-opus-5-5"', 'updated-by-model: "unknown"', ["line 4: metadata: updated-by-model is not a plausible model ID"]],
    ["a model alias", 'updated-by-model: "claude-opus-5-5"', 'updated-by-model: "opus"', ["line 4: metadata: updated-by-model is not a plausible model ID"]],
    ["a model with an effort", 'updated-by-model: "claude-opus-5-5"', 'updated-by-model: "claude-opus-5-5#high"', ["line 4: metadata: updated-by-model is not a plausible model ID"]],
    ["a latest alias", 'updated-by-model: "claude-opus-5-5"', 'updated-by-model: "claude-latest-5"', ["line 4: metadata: updated-by-model is not a plausible model ID"]],
    ["an earlier version", 'version: "0.2.0"', 'version: "0.1.0"', ['line 5: metadata: version is not "0.2.0"']],
    ["an unquoted value", 'version: "0.2.0"', "version: 0.2.0", ["line 5: metadata: not a key with one quoted value"]],
    ["keys in another order", 'created-date: "2026-12-17"\nupdated-date: "2026-12-17"', 'updated-date: "2026-12-17"\ncreated-date: "2026-12-17"', ["line 1: metadata: the keys are not created-date, updated-date, updated-by-model, version, in that order, once each"]],
    ["an extra key", 'version: "0.2.0"', 'version: "0.2.0"\nauthor: "someone"', ["line 1: metadata: the keys are not created-date, updated-date, updated-by-model, version, in that order, once each"]],
    ["a missing model", 'updated-by-model: "claude-opus-5-5"\n', "", ["line 1: metadata: the keys are not created-date, updated-date, updated-by-model, version, in that order, once each"]],
    ["no frontmatter", `${FRONTMATTER}\n\n`, "", ["line 1: metadata: the guide does not open with --- frontmatter"]],
    ["a frontmatter that never closes", 'version: "0.2.0"\n---\n', 'version: "0.2.0"\n', ["line 1: metadata: the frontmatter is never closed"]],
  ];

  for (const [name, from, to, problems] of cases) {
    test(`failure: ${name} is reported`, () => {
      expect(checkOverview(swap(DRAFT, from, to), "draft")).toEqual(problems);
    });
  }

  test("happy: a provider-qualified model and an older creation date pass", () => {
    expect(checkOverview(swap(swap(DRAFT, 'updated-by-model: "claude-opus-5-5"', 'updated-by-model: "anthropic/claude-opus-5-5"'), 'created-date: "2026-12-17"', 'created-date: "2024-02-29"'), "draft")).toEqual([]);
  });

  test("failure: a guide with no title is reported", () => {
    const copy = swap(DRAFT, `# Kitshelf ${CANARY}\n\n`, "");
    expect(checkOverview(copy, "draft")).toEqual([`line ${lineOf(copy, "## The product in one sentence")}: title: the first line after the frontmatter is not the product-name title`]);
  });

  test("failure: a second title and text before the first chapter are reported", () => {
    const copy = swap(swap(DRAFT, `# Kitshelf ${CANARY}\n`, `# Kitshelf ${CANARY}\n\nAn opening paragraph.\n`), "## Vocabulary\n", "# Vocabulary title\n\n## Vocabulary\n");
    expect(checkOverview(copy, "draft")).toEqual([`line ${lineOf(copy, "An opening paragraph.")}: title: text between the title and the first chapter`, `line ${lineOf(copy, "# Vocabulary title")}: title: a second H1 title`]);
  });
});

describe("validate-overview: open questions, pointers, and the tail", () => {
  const cases: readonly (readonly [string, string, string, string, "draft" | "clean", (copy: string) => string[]])[] = [
    ["a pointer to a question that does not exist", DRAFT, "(open question 2)", "(open question 3)", "draft", (copy) => [`line ${linesWith(copy, "(open question 3)")[0]}: pointer: a pointer to open question 3, which does not exist`]],
    ["a malformed pointer", DRAFT, "(open question 2)", "(open question two)", "draft", (copy) => [`line ${linesWith(copy, "(open question two)")[0]}: pointer: a malformed pointer to an open question`]],
    ["a pointer left in a clean guide", CLEAN, "not decided yet.", "not decided yet (open question 1).", "clean", (copy) => [`line ${linesWith(copy, "(open question 1)")[0]}: pointer: a pointer to an open question in a clean guide`]],
    [
      "a question with no reason",
      DRAFT,
      "2. How long may a borrower keep a kit? — No screen gives a loan period.",
      "2. How long may a borrower keep a kit?",
      "draft",
      (copy) => [`line ${linesWith(copy, "(open question 2)")[0]}: pointer: a pointer to open question 2, which does not exist`, `line ${lineOf(copy, "2. How long may a borrower keep a kit?")}: questions: not a numbered question with a reason`],
    ],
    [
      "questions numbered out of order",
      DRAFT,
      "2. How long may a borrower keep a kit?",
      "3. How long may a borrower keep a kit?",
      "draft",
      (copy) => [`line ${linesWith(copy, "(open question 2)")[0]}: pointer: a pointer to open question 2, which does not exist`, `line ${linesWith(copy, "3. How long may")[0]}: questions: the questions are not numbered 1, 2, 3 in order`],
    ],
    [
      "None. beside pointers",
      DRAFT,
      `1. Will the workshop ever charge for a loan? — No document or screen mentions money. ${CANARY}\n2. How long may a borrower keep a kit? — No screen gives a loan period.`,
      "None.",
      "draft",
      (copy) => [`line ${linesWith(copy, "(open question 1)")[0]}: pointer: a pointer to open question 1, which does not exist`, `line ${linesWith(copy, "(open question 2)")[0]}: pointer: a pointer to open question 2, which does not exist`],
    ],
    ["a draft that lost its Product documents list", DRAFT, "\nProduct documents:\n\n- `README.md` — read\n- `docs/product/intent.md` — read\n", "", "draft", (copy) => [`line ${lineOf(copy, "## Sources")}: inventory: a draft needs the Product documents list`]],
    ["a clean guide that kept its Product documents list", CLEAN, "the owner's answer — owner\n", "the owner's answer — owner\n\nProduct documents:\n\n- `README.md` — read\n", "clean", (copy) => [`line ${lineOf(copy, "Product documents:")}: phase: a clean guide omits the Product documents list`]],
    ["an empty Product documents list", DRAFT, "\n- `README.md` — read\n- `docs/product/intent.md` — read\n", "", "draft", (copy) => [`line ${lineOf(copy, "Product documents:")}: inventory: the Product documents list is empty`]],
    ["none found beside a document", DRAFT, "- `README.md` — read\n", "- `README.md` — read\n- none found\n", "draft", (copy) => [`line ${lineOf(copy, "- none found")}: inventory: none found beside a document`]],
    ["a document named twice", DRAFT, "- `docs/product/intent.md` — read\n", "- `docs/product/intent.md` — read\n- `README.md` — not read\n", "draft", (copy) => [`line ${lineOf(copy, "- `README.md` — not read")}: inventory: a document is listed twice`]],
    ["a path that names a person", DRAFT, "- `docs/product/intent.md` — read\n", `- \`docs/product/intent.md\` — read\n- \`home/${CANARY}@example.com/notes.md\` — not read\n`, "draft", (copy) => [`line ${linesWith(copy, "@example.com")[0]}: inventory: a path that is not safe to name`]],
    ["a source group with no kind of evidence", DRAFT, "the reservation and pickup screens — observed", "the reservation and pickup screens", "draft", (copy) => [`line ${linesWith(copy, "- How a loan moves")[0]}: sources: a line that is not a source group tagged stated, observed, or owner`]],
    ["prose inside Sources", CLEAN, "- That loans are free", "These sources were checked.\n- That loans are free", "clean", (copy) => [`line ${lineOf(copy, "These sources were checked.")}: sources: a line that is not a source group tagged stated, observed, or owner`]],
    ["an inferred source group", DRAFT, "the reservation and pickup screens — observed", "the reservation and pickup screens — inferred", "draft", (copy) => [`line ${linesWith(copy, "— inferred")[0]}: inference: an inference label; ask the owner instead`]],
    ["an inferred claim", CLEAN, "keeps the kits moving.", "keeps the kits moving (inferred).", "clean", (copy) => [`line ${linesWith(copy, "(inferred)")[0]}: inference: an inference label; ask the owner instead`]],
    ["a format 1 marker", DRAFT, "Fair access comes first", "Product overview · format 1 · 2026-12-17\n\nFair access comes first", "draft", (copy) => [`line ${lineOf(copy, "Product overview · format 1 · 2026-12-17")}: stale-marker: a marker of an earlier guide format`]],
    ["a 0.1.0 marker", CLEAN, "Fair access comes first", "Written by extract-product-overview on 2026-12-01.\n\nFair access comes first", "clean", (copy) => [`line ${lineOf(copy, "Written by extract-product-overview on 2026-12-01.")}: stale-marker: a marker of an earlier guide format`]],
    ["a 0.1.0 notes block", DRAFT, "Fair access comes first", "> Notes:\n>\n> - Fair access.\n\nFair access comes first", "draft", (copy) => [`line ${lineOf(copy, "> Notes:")}: stale-marker: a marker of an earlier guide format`]],
  ];

  for (const [name, base, from, to, phase, expected] of cases) {
    test(`failure: ${name} is reported`, () => {
      const copy = swap(base, from, to);
      expect(checkOverview(copy, phase)).toEqual(expected(copy));
    });
  }

  test("happy: one-person, no-document, and clean fixtures pass the text check", () => {
    expect(checkOverview(SINGLE_ACTOR, "draft")).toEqual([]);
    expect(checkOverview(SINGLE_ACTOR_CLEAN, "clean")).toEqual([]);
    expect(checkOverview(NO_DOCUMENTS, "draft")).toEqual([]);
    expect(checkOverview(DRAFT, "draft")).toEqual([]);
    expect(checkOverview(CLEAN, "clean")).toEqual([]);
    expect(checkOverview(DRAFT.replaceAll("\n", "\r\n"), "draft")).toEqual([]);
  });
});

describe("validate-overview: process flow and work graph", () => {
  const processFence = lineOf(DRAFT, "## Process flow") + 2;
  const workFence = lineOf(DRAFT, "## Product work graph") + 2;
  const cases: readonly (readonly [string, string, string, (copy: string) => string[]])[] = [
    ["a process flow with no explanation after it", `${md(PROCESS_DIAGRAM)}\n\n${PROCESS_PROSE}`, `${PROCESS_PROSE}\n\n${md(PROCESS_DIAGRAM)}`, (copy) => [`line ${lineOf(copy, "## Process flow") + 4}: explanation: no prose follows the diagram in "Process flow"`]],
    ["a work graph with no explanation after it", `\n\n${WORK_PROSE}`, "", () => [`line ${workFence - 2}: prose: "Product work graph" holds no prose`, `line ${workFence}: explanation: no prose follows the diagram in "Product work graph"`]],
    ["a work graph copied into the process flow", md(PROCESS_DIAGRAM), md(WORK_DIAGRAM), (copy) => [`line ${lineOf(copy, "## Product work graph") + 2}: copied-graph: the work graph repeats a Process flow diagram`]],
    ["an exchange with no label", 'steward["Steward"] -->|"kit"| borrower', 'steward["Steward"] --> borrower', (copy) => [`line ${lineOf(copy, '  steward["Steward"] --> borrower')}: exchange: an exchange in the work graph has no label`]],
    ["an undirected exchange", 'steward["Steward"] -->|"kit"| borrower', 'steward["Steward"] ---|"kit"| borrower', (copy) => [`line ${linesWith(copy, "---|")[0]}: exchange: an undirected link in the work graph`]],
    ["a process flow that is not a flowchart", "flowchart TD\n  start", "stateDiagram-v2\n  start", () => [`line ${processFence}: diagram: a Mermaid block in "Process flow" is not a flowchart`]],
    ["a work graph with no directed edge", md(WORK_DIAGRAM), md("'''mermaid\nflowchart LR\n  borrower[\"Borrower\"]\n  steward[\"Steward\"]\n'''"), () => [`line ${workFence}: diagram: a flowchart in "Product work graph" has no directed edge`]],
    ["a link in a diagram", '  steward -->|"availability"| members["Members"]', `  steward -->|"availability"| members["Members"]\n  click members "https://example.com/${CANARY}"`, (copy) => [`line ${linesWith(copy, "click members")[0]}: diagram-label: a diagram line holds a link, a command, or markup`]],
    ["markup in a label", 'check -->|"Yes"| blocked', 'check -->|"<b>Yes</b>"| blocked', (copy) => [`line ${linesWith(copy, "<b>Yes</b>")[0]}: diagram-label: a diagram line holds a link, a command, or markup`]],
  ];

  for (const [name, from, to, expected] of cases) {
    test(`failure: ${name} is reported`, () => {
      const copy = swap(DRAFT, from, to);
      expect(checkOverview(copy, "draft")).toEqual(expected(copy));
    });
  }

  test("happy: a work graph with text labels and a second explained process flow pass", () => {
    const labelled = swap(DRAFT, 'steward["Steward"] -->|"kit"| borrower', 'steward["Steward"] -- kit --> borrower');
    const second = swap(labelled, `${PROCESS_PROSE}\n`, `${PROCESS_PROSE}\n\n### Returning a kit\n\n${md("'''mermaid\nflowchart LR\n  back[\"Borrower brings the kit\"] --> desk[\"Steward checks it in\"]\n'''")}\n\nThe kit is available again once a steward checks it in.\n`);
    expect(checkOverview(second, "draft")).toEqual([]);
  });
});
