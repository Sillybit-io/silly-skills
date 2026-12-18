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
 *
 * The last part checks the skill's own text against this file's expectations:
 * the guide template, the 0.2.0 version wherever it is named, the documented
 * checker commands, which it runs, and the File outcomes and Check and
 * sign-off tables. A table of made-up runs, interactive, delegated, and with no
 * questions, picks the first row whose condition holds, in the skill's order,
 * and compares that row's authority, notice, write, check, and next step with
 * the expectations below. Each blocked transition breaks one copy of the skill
 * and must be reported.
 *
 * The Kitshelf part reads the two worked scenarios of examples.md. It takes
 * each saved draft and clean guide the With skill branches show, never the
 * 0.1.0 input, and runs the copied checker on each as the only target of its
 * own product root. It compares the guides with expectations written here from
 * the Kitshelf input: who hands what to whom, the blocked reservation and its
 * way back, the owner's words, the metadata the sessions report, and the money
 * the input mentions. It checks each reply's counts and open questions against
 * its guide, the order of save, check, cleanup prompt, and answer, and that
 * cleanup removed only the review material. Each mutation breaks one copy of
 * the examples and must be reported.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { copyFileSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkOverview, USAGE, VERSION } from "../../skills/docs/extract-product-overview/scripts/validate-overview.ts";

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

/** The last line of `text`: where the checker reports a part that is missing at the very end. */
function eofOf(text: string): number {
  const lines = text.split("\n");
  return lines.at(-1) === "" ? lines.length - 1 : lines.length;
}

/** Where a missing chapter belongs: the line of the next chapter heading that `copy` holds, or its last line. */
function missingAt(copy: string, title: string, chapters: readonly string[] = CHAPTERS): number {
  const lines = copy.split("\n");
  for (const later of chapters.slice(chapters.indexOf(title) + 1)) {
    const at = lines.indexOf(`## ${later}`);
    if (at !== -1) return at + 1;
  }
  return eofOf(copy);
}

/** The checker's line for a chapter missing from `copy`. */
const missingLine = (copy: string, title: string, chapters: readonly string[] = CHAPTERS): string => `line ${missingAt(copy, title, chapters)}: chapters: missing chapter "${title}"`;

/** The [start, end) line indexes of chapter `title`: its heading up to the next H2. The fixtures hold no H2 inside a fence. */
function sectionOf(lines: string[], title: string): [number, number] {
  const start = lines.indexOf(`## ${title}`);
  if (start === -1) throw new Error(`no chapter ${title}`);
  const next = lines.findIndex((line, i) => i > start && line.startsWith("## "));
  return [start, next === -1 ? lines.length : next];
}

/* ── the CLI in disposable roots ───────────────────────────────────────────── */

// The real path, so no link above the scratch folder, such as a linked temporary folder, makes every root refused.
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "validate-overview-")));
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
    expect(check(["draft", "--root", root])).toEqual({ exit: 1, stdout: `validate-overview: draft: fail (${TARGET}), 1 problem\n- ${missingLine(CLEAN, "Open questions")}\n`, stderr: "" });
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

  test("failure: a product root reached through a linked folder above it is refused with exit 2, before the guide is read", () => {
    const real = join(scratch, "real-above");
    mkdirSync(join(real, "product", "docs"), { recursive: true });
    writeFileSync(join(real, "product", TARGET), DRAFT);
    const alias = join(scratch, "alias-above");
    symlinkSync(real, alias);
    expect(check(["draft", "--root", join(alias, "product")])).toEqual({ exit: 2, stdout: "", stderr: "validate-overview: draft: a folder above the product root is a link\n" });
    expect(check(["draft", "--root", join(real, "product")])).toEqual({ exit: 0, stdout: `validate-overview: draft: pass (${TARGET})\n`, stderr: "" });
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
      expect(checkOverview(copy, "draft")).toEqual([missingLine(copy, title)]);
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
          `line ${linesWith(copy, "(open question 1)")[0]}: pointer: a pointer to an open question that does not exist`,
          `line ${linesWith(copy, "(open question 2)")[0]}: pointer: a pointer to an open question that does not exist`,
          `line ${heading}: questions: Open questions holds neither None. nor a numbered question`,
        ],
        Sources: [`line ${heading}: sources: Sources has no source group`, `line ${heading}: inventory: a draft needs the Product documents list`],
        // These two chapters hold the only pointer to a question, so the question is left without one.
        "Business model": [`line ${heading}: prose: "Business model" holds no prose`, `line ${linesWith(copy, "1. Will the workshop")[0]}: pointer: an open question with no pointer in a reader chapter`],
        "Where it stands today": [`line ${heading}: prose: "Where it stands today" holds no prose`, `line ${linesWith(copy, "2. How long may")[0]}: pointer: an open question with no pointer in a reader chapter`],
      };
      const expected = Object.hasOwn(special, title) ? special[title] : [`line ${heading}: prose: "${title}" holds no prose`];
      expect(checkOverview(copy, "draft")).toEqual(expected);
    });

    test(`failure: a draft whose "${title}" sits inside a code block is reported`, () => {
      const copy = [...lines.slice(0, start), "````markdown", ...lines.slice(start, end), "````", "", ...lines.slice(end)].join("\n");
      const gone = missingLine(copy, title);
      expect(checkOverview(copy, "draft")).toEqual(i === 0 ? [`line ${start + 1}: title: text between the title and the first chapter`, gone] : [gone]);
    });
  });

  const cleanLines = CLEAN.split("\n");
  for (const title of CHAPTERS.filter((each) => each !== "Open questions")) {
    test(`failure: a clean guide without "${title}" is reported`, () => {
      const [start, end] = sectionOf(cleanLines, title);
      const copy = [...cleanLines.slice(0, start), ...cleanLines.slice(end)].join("\n");
      expect(checkOverview(copy, "clean")).toEqual([
        missingLine(
          copy,
          title,
          CHAPTERS.filter((each) => each !== "Open questions"),
        ),
      ]);
    });
  }

  test("failure: a chapter heading that is not part of the guide is reported", () => {
    const copy = swap(DRAFT, "## Product principles\n", "## Pricing\n\nNo prices.\n\n## Product principles\n");
    expect(checkOverview(copy, "draft")).toEqual([`line ${lineOf(copy, "## Pricing")}: chapters: an H2 heading that is not a chapter of the guide`]);
  });

  test("failure: a chapter quoted instead of written is reported", () => {
    const copy = swap(DRAFT, "## Vocabulary\n", "> ## Vocabulary\n");
    expect(checkOverview(copy, "draft")).toEqual([missingLine(copy, "Vocabulary")]);
  });
});

describe("validate-overview: headings that only look like headings", () => {
  test("happy: headings inside code, comments, quotes, and indented lines are ignored", () => {
    const fakes = md("'''text\n## The problem\n# Kitshelf\n'''\n\n<!-- ## Product principles -->\n\n<!--\n## Vocabulary\n# Another title\n-->\n\n> ## Business model\n\n    ## Sources\n\n");
    expect(checkOverview(swap(DRAFT, "## Who it is for\n", `${fakes}## Who it is for\n`), "draft")).toEqual([]);
  });

  const screens = "Kitshelf has two screens: the reservation screen for borrowers and the pickup screen for stewards.\n";
  const cases: readonly (readonly [string, string, string, (copy: string) => string[]])[] = [
    ["an indented heading", "## Vocabulary\n", "  ## Vocabulary\n", (copy) => [`line ${lineOf(copy, "  ## Vocabulary")}: ambiguous: an indented heading or code fence`, missingLine(copy, "Vocabulary")]],
    ["a setext underline", screens, `${screens}---\n`, (copy) => [`line ${lineOf(copy, screens.trim()) + 1}: ambiguous: a setext underline that turns the line above into a heading`]],
    ["a hash with no space", "Fair access comes first", "#Fair access comes first", (copy) => [`line ${linesWith(copy, "#Fair access")[0]}: ambiguous: a line that starts with # but is not a heading`]],
  ];

  for (const [name, from, to, expected] of cases) {
    test(`failure: ${name} is reported as ambiguous`, () => {
      const copy = swap(DRAFT, from, to);
      expect(checkOverview(copy, "draft")).toEqual(expected(copy));
    });
  }

  test("happy: an H3 subtopic passes, and an earlier marker inside code or an indented block is an example, not a marker", () => {
    const examples = `${md("'''text\nWritten by extract-product-overview on 2026-12-01.\n'''")}\n\n    Product overview · format 1 · 2026-12-10\n\n`;
    expect(checkOverview(swap(DRAFT, "## Product principles\n", `### How long a loan lasts\n\nThe owner has not set a loan period yet (open question 2).\n\n${examples}## Product principles\n`), "draft")).toEqual([]);
  });

  for (const level of [4, 5, 6]) {
    test(`failure: an H${level} subtopic is reported`, () => {
      const heading = `${"#".repeat(level)} How long a loan lasts`;
      const copy = swap(DRAFT, "### When a reservation is blocked", heading);
      expect(checkOverview(copy, "draft")).toEqual([`line ${lineOf(copy, heading)}: headings: a heading below H3; subtopics and extra journeys use H3`]);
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
    ["a missing model", 'updated-by-model: "claude-opus-5-5"\n', "", ["line 1: metadata: the keys are not created-date, updated-date, updated-by-model, version, in that order, once each", "line 1: metadata: updated-by-model has no value"]],
    [
      "two keys joined into one line",
      'updated-by-model: "claude-opus-5-5"\nversion: "0.2.0"',
      'updated-by-model,version: "other"',
      ["line 1: metadata: the keys are not created-date, updated-date, updated-by-model, version, in that order, once each", "line 1: metadata: updated-by-model has no value", "line 1: metadata: version has no value", "line 4: metadata: not a key with one quoted value"],
    ],
    [
      "the two date keys joined into one line",
      'created-date: "2026-12-17"\nupdated-date: "2026-12-17"',
      'created-date,updated-date: "2026-12-17"',
      ["line 1: metadata: the keys are not created-date, updated-date, updated-by-model, version, in that order, once each", "line 1: metadata: created-date has no value", "line 1: metadata: updated-date has no value", "line 2: metadata: not a key with one quoted value"],
    ],
    ["a key named twice in place of another", 'version: "0.2.0"', 'updated-by-model: "claude-opus-5-5"', ["line 1: metadata: the keys are not created-date, updated-date, updated-by-model, version, in that order, once each", "line 1: metadata: version has no value"]],
    ["a leap day in a year that has none", 'created-date: "2026-12-17"', 'created-date: "1900-02-29"', ["line 2: metadata: created-date is not a real calendar date"]],
    ["a day zero", 'created-date: "2026-12-17"', 'created-date: "2026-12-00"', ["line 2: metadata: created-date is not a real calendar date"]],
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

  test("happy: any real calendar date passes, before 1970 and on a leap day of a century divisible by 400 included", () => {
    for (const created of ["1969-12-17", "1900-03-01", "2000-02-29", "0001-01-01"]) {
      expect({ created, problems: checkOverview(swap(DRAFT, 'created-date: "2026-12-17"', `created-date: "${created}"`), "draft") }).toEqual({ created, problems: [] });
    }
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
    [
      "a pointer to a question that does not exist",
      DRAFT,
      "(open question 2)",
      "(open question 3)",
      "draft",
      (copy) => [`line ${linesWith(copy, "(open question 3)")[0]}: pointer: a pointer to an open question that does not exist`, `line ${linesWith(copy, "2. How long may")[0]}: pointer: an open question with no pointer in a reader chapter`],
    ],
    ["a malformed pointer", DRAFT, "(open question 2)", "(open question two)", "draft", (copy) => [`line ${linesWith(copy, "(open question two)")[0]}: pointer: a malformed pointer to an open question`, `line ${linesWith(copy, "2. How long may")[0]}: pointer: an open question with no pointer in a reader chapter`]],
    [
      "a pointer cut off before its bracket",
      DRAFT,
      "(open question 2).",
      "(open question 2.",
      "draft",
      (copy) => [`line ${linesWith(copy, "(open question 2.")[0]}: pointer: a malformed pointer to an open question`, `line ${linesWith(copy, "2. How long may")[0]}: pointer: an open question with no pointer in a reader chapter`],
    ],
    ["a question with no pointer", DRAFT, " (open question 2)", "", "draft", (copy) => [`line ${linesWith(copy, "2. How long may")[0]}: pointer: an open question with no pointer in a reader chapter`]],
    ["a draft with no pointer at all", DRAFT, "Whether that changes is not decided yet (open question 1).", "Whether that changes is not decided yet.", "draft", (copy) => [`line ${linesWith(copy, "1. Will the workshop")[0]}: pointer: an open question with no pointer in a reader chapter`]],
    ["none found twice", NO_DOCUMENTS, "- none found\n", "- none found\n- none found\n", "draft", (copy) => [`line ${linesWith(copy, "- none found")[1]}: inventory: none found more than once`]],
    [
      "a Product documents list moved out of Sources in a draft",
      DRAFT,
      "## Open questions\n",
      "Product documents:\n\n- `README.md` — read\n\n## Open questions\n",
      "draft",
      (copy) => [`line ${linesWith(copy, "Product documents:")[0]}: inventory: the Product documents list belongs at the end of Sources`, `line ${linesWith(copy, "- `README.md` — read")[0]}: inventory: the Product documents list belongs at the end of Sources`],
    ],
    [
      "a Product documents list left just before Sources in a clean guide",
      CLEAN,
      "## Sources\n",
      "Product documents:\n\n- `README.md` — read\n\n## Sources\n",
      "clean",
      (copy) => [`line ${lineOf(copy, "Product documents:")}: phase: a clean guide omits the Product documents list`, `line ${lineOf(copy, "- `README.md` — read")}: phase: a clean guide omits the Product documents list`],
    ],
    ["a bold Product documents list in a clean guide", CLEAN, "the owner's answer — owner\n", "the owner's answer — owner\n\n**Product documents:**\n\n- `README.md` — read\n", "clean", (copy) => [`line ${lineOf(copy, "**Product documents:**")}: phase: a clean guide omits the Product documents list`]],
    ["a pointer left in a clean guide", CLEAN, "not decided yet.", "not decided yet (open question 1).", "clean", (copy) => [`line ${linesWith(copy, "(open question 1)")[0]}: pointer: a pointer to an open question in a clean guide`]],
    [
      "a question with no reason",
      DRAFT,
      "2. How long may a borrower keep a kit? — No screen gives a loan period.",
      "2. How long may a borrower keep a kit?",
      "draft",
      (copy) => [`line ${linesWith(copy, "(open question 2)")[0]}: pointer: a pointer to an open question that does not exist`, `line ${lineOf(copy, "2. How long may a borrower keep a kit?")}: questions: not a numbered question with a reason`],
    ],
    [
      "questions numbered out of order",
      DRAFT,
      "2. How long may a borrower keep a kit?",
      "3. How long may a borrower keep a kit?",
      "draft",
      (copy) => [`line ${linesWith(copy, "(open question 2)")[0]}: pointer: a pointer to an open question that does not exist`, `line ${linesWith(copy, "3. How long may")[0]}: questions: the questions are not numbered 1, 2, 3 in order`],
    ],
    [
      "None. beside pointers",
      DRAFT,
      `1. Will the workshop ever charge for a loan? — No document or screen mentions money. ${CANARY}\n2. How long may a borrower keep a kit? — No screen gives a loan period.`,
      "None.",
      "draft",
      (copy) => [`line ${linesWith(copy, "(open question 1)")[0]}: pointer: a pointer to an open question that does not exist`, `line ${linesWith(copy, "(open question 2)")[0]}: pointer: a pointer to an open question that does not exist`],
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
    ["a 0.1.0 marker after two spaces", DRAFT, "Fair access comes first", "  Written by extract-product-overview on 2026-12-01.\n\nFair access comes first", "draft", (copy) => [`line ${lineOf(copy, "  Written by extract-product-overview on 2026-12-01.")}: stale-marker: a marker of an earlier guide format`]],
    ["a format 1 marker after three spaces", CLEAN, "Fair access comes first", "   Product overview · format 1 · 2026-12-10\n\nFair access comes first", "clean", (copy) => [`line ${lineOf(copy, "   Product overview · format 1 · 2026-12-10")}: stale-marker: a marker of an earlier guide format`]],
    ["a 0.1.0 Basis block after one space", DRAFT, "Fair access comes first", " > Basis:\n\nFair access comes first", "draft", (copy) => [`line ${lineOf(copy, " > Basis:")}: stale-marker: a marker of an earlier guide format`]],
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
    ["a process flow whose only edge is a comment", md(PROCESS_DIAGRAM), md("'''mermaid\nflowchart TD\n  %% start --> back\n'''"), () => [`line ${processFence}: diagram: a flowchart in "Process flow" has no directed edge`]],
    ["a work graph whose only edge is a comment", md(WORK_DIAGRAM), md("'''mermaid\nflowchart LR\n  %% borrower -->|\"reservation\"| queue\n'''"), () => [`line ${workFence}: diagram: a flowchart in "Product work graph" has no directed edge`]],
    ["an arrow with no endpoints", '  steward -->|"availability"| members["Members"]', '  steward -->|"availability"| members["Members"]\n  -->|kit|', (copy) => [`line ${lineOf(copy, "  -->|kit|")}: diagram-syntax: a line in "Product work graph" that is not a node, an edge, or a subgraph`]],
    ["an exchange with an empty label", 'steward["Steward"] -->|"kit"| borrower', 'steward["Steward"] -->|""| borrower', (copy) => [`line ${linesWith(copy, '-->|""|')[0]}: exchange: an exchange in the work graph has no label`]],
    ["a blank text label", 'steward["Steward"] -->|"kit"| borrower', 'steward["Steward"] -- " " --> borrower', (copy) => [`line ${linesWith(copy, '-- " " -->')[0]}: exchange: an exchange in the work graph has no label`]],
    ["an empty branch label in the process flow", 'check -->|"Yes"| blocked', 'check -->|""| blocked', (copy) => [`line ${linesWith(copy, 'check -->|""|')[0]}: diagram: an edge in "Process flow" has an empty label`]],
    ["a command after an edge", 'borrower -->|"returned kit"| steward', 'borrower -->|"returned kit"| steward; click borrower callback', (copy) => [`line ${linesWith(copy, "click borrower callback")[0]}: diagram-label: a diagram line holds a link, a command, or markup`]],
    ["a style statement", '  steward -->|"availability"| members["Members"]', '  steward -->|"availability"| members["Members"]\n  style members fill:#f00', (copy) => [`line ${lineOf(copy, "  style members fill:#f00")}: diagram-label: a diagram line holds a link, a command, or markup`]],
    ["an edge with text after its last node", 'borrower -->|"returned kit"| steward', 'borrower -->|"returned kit"| steward then home', (copy) => [`line ${linesWith(copy, "steward then home")[0]}: diagram-syntax: a line in "Product work graph" that is not a node, an edge, or a subgraph`]],
    ["an unclosed quote in a label", 'check -->|"Yes"| blocked', 'check -->|"Yes| blocked', (copy) => [`line ${linesWith(copy, 'check -->|"Yes| blocked')[0]}: diagram-syntax: a line in "Process flow" that is not a node, an edge, or a subgraph`]],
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

  test("happy: quoted text that looks like an arrow or a command, a chain, a comment, semicolons, and a subgraph pass", () => {
    const work = md(`'''mermaid
flowchart LR
  %% who hands what to whom
  subgraph desk["Steward desk"]
    direction TB
    queue["Steward queue"]
  end
  borrower["Borrower --> click here"] -->|"reservation; then wait"| queue -->|"kit to hand over"| steward["Steward"]
  steward -- "kit" --> borrower; borrower == returned kit ==> steward
  steward -.->|availability| members(["Members"])
'''`);
    expect(checkOverview(swap(DRAFT, md(WORK_DIAGRAM), work), "draft")).toEqual([]);
  });
});

/* ── every Mermaid block, and labels in plain text ─────────────────────────── */

describe("validate-overview: Mermaid blocks outside the graph chapters, and markup in labels", () => {
  const principles = "Fair access comes first: one kit per borrower keeps the kits moving.\n";
  const extra = (info: string): string => `${principles}\n${md(`'''${info}\nflowchart LR\n  a["Borrower"] --> b["Steward"]; click b callback\n'''`)}\n\nThe steward takes the kit back.\n`;
  const cases: readonly (readonly [string, string, string, (copy: string) => string[]])[] = [
    ["a Mermaid block with a command after an edge, under Product principles", principles, extra("mermaid"), (copy) => [`line ${(linesWith(copy, "click b callback")[0] ?? 0) - 2}: diagram: a Mermaid block outside "Process flow" and "Product work graph"`]],
    ["a Mermaid block under Product principles whose info string is capitalized", principles, extra("Mermaid"), (copy) => [`line ${lineOf(copy, md("'''Mermaid"))}: diagram: a Mermaid block whose info string is not exactly mermaid`]],
    ["a Mermaid block with a title after its info word", principles, extra("mermaid title"), (copy) => [`line ${lineOf(copy, md("'''mermaid title"))}: diagram: a Mermaid block whose info string is not exactly mermaid`]],
    [
      "a Mermaid block before the first chapter",
      "## The product in one sentence\n",
      `${md("'''mermaid\nflowchart LR\n  a --> b\n'''")}\n\n## The product in one sentence\n`,
      (copy) => [`line ${lineOf(copy, "  a --> b") - 2}: title: text between the title and the first chapter`, `line ${lineOf(copy, "  a --> b") - 2}: diagram: a Mermaid block outside "Process flow" and "Product work graph"`],
    ],
    [
      "a command after an edge in a Mermaid block under an H3 of Process flow",
      `${PROCESS_PROSE}\n`,
      `${PROCESS_PROSE}\n\n### Returning a kit\n\n${md("'''mermaid\nflowchart LR\n  a[\"Borrower\"] --> b[\"Steward\"]; click b callback\n'''")}\n\nThe steward takes the kit back.\n`,
      (copy) => [`line ${lineOf(copy, "### Returning a kit") + 2}: diagram: a flowchart in "Process flow" has no directed edge`, `line ${linesWith(copy, "click b callback")[0]}: diagram-label: a diagram line holds a link, a command, or markup`],
    ],
    ["a work exchange labelled in bold, quoted", 'borrower["Borrower"] -->|"reservation"| queue', 'borrower["Borrower"] -->|"**Reservation**"| queue', (copy) => [`line ${linesWith(copy, "**Reservation**")[0]}: diagram-label: a diagram line holds a link, a command, or markup`]],
    ["a work exchange labelled in bold, bare", 'borrower["Borrower"] -->|"reservation"| queue', 'borrower["Borrower"] -->|**Reservation**| queue', (copy) => [`line ${linesWith(copy, "**Reservation**")[0]}: diagram-label: a diagram line holds a link, a command, or markup`]],
    ["a work exchange labelled in italics inside the arrow", 'steward["Steward"] -->|"kit"| borrower', 'steward["Steward"] -- _kit_ --> borrower', (copy) => [`line ${linesWith(copy, "_kit_")[0]}: diagram-label: a diagram line holds a link, a command, or markup`]],
    ["a node labelled with emphasis", 'members["Members"]', 'members["*Members*"]', (copy) => [`line ${linesWith(copy, "*Members*")[0]}: diagram-label: a diagram line holds a link, a command, or markup`]],
    ["a node labelled with an entity code", 'blocked["Reservation blocked until the kit comes back"]', 'blocked["Reservation blocked #quot;until#quot; the kit comes back"]', (copy) => [`line ${linesWith(copy, "#quot;")[0]}: diagram-label: a diagram line holds a link, a command, or markup`]],
    ["a node labelled with a struck-through word", 'queue["Steward queue"]', 'queue["Steward ~~queue~~"]', (copy) => [`line ${linesWith(copy, "~~queue~~")[0]}: diagram-label: a diagram line holds a link, a command, or markup`]],
  ];

  for (const [name, from, to, expected] of cases) {
    test(`failure: ${name} is reported`, () => {
      const copy = swap(DRAFT, from, to);
      expect(checkOverview(copy, "draft")).toEqual(expected(copy));
    });
  }

  test("failure: a subgraph titled with markup is reported", () => {
    const work = md('\'\'\'mermaid\nflowchart LR\n  subgraph desk["__Steward desk__"]\n    queue["Steward queue"]\n  end\n  borrower["Borrower"] -->|"reservation"| queue\n\'\'\'');
    const copy = swap(DRAFT, md(WORK_DIAGRAM), work);
    expect(checkOverview(copy, "draft")).toEqual([`line ${linesWith(copy, "__Steward desk__")[0]}: diagram-label: a diagram line holds a link, a command, or markup`]);
  });

  test("happy: plain labels with commas, colons, semicolons, and a quoted arrow pass in both graph chapters", () => {
    const work = md('\'\'\'mermaid\nflowchart LR\n  borrower["Borrower"] -->|"Reservation, for one kit"| queue["Steward queue: Ready for pickup"]\n  queue -->|"Kit; handed over"| steward["Steward --> desk"]\n\'\'\'');
    expect(checkOverview(swap(DRAFT, md(WORK_DIAGRAM), work), "draft")).toEqual([]);
  });
});

/* ── pointers a reader cannot follow, and review material left after cleanup ── */

describe("validate-overview: pointer credit and clean omissions", () => {
  const q1 = (copy: string): string => `line ${linesWith(copy, "1. Will the workshop")[0]}: pointer: an open question with no pointer in a reader chapter`;
  const q2 = (copy: string): string => `line ${linesWith(copy, "2. How long may")[0]}: pointer: an open question with no pointer in a reader chapter`;
  const unpoint1 = (text: string): string => swap(text, "not decided yet (open question 1).", "not decided yet.");
  const unpoint2 = (text: string): string => swap(text, " (open question 2)", "");
  const cases: readonly (readonly [string, () => string, "draft" | "clean", (copy: string) => string[]])[] = [
    ["a draft whose only pointer to a question sits in a document's file name", () => swap(unpoint1(DRAFT), "- `README.md` — read", "- `README (open question 1).md` — read"), "draft", (copy) => [q1(copy)]],
    ["a draft whose only pointer to a question sits in a source group", () => swap(unpoint1(DRAFT), "- That loans are free:", "- That loans are free (open question 1):"), "draft", (copy) => [q1(copy)]],
    ["a draft whose only pointer to a question sits in the title", () => swap(unpoint1(DRAFT), `# Kitshelf ${CANARY}`, `# Kitshelf ${CANARY} (open question 1)`), "draft", (copy) => [q1(copy)]],
    ["a draft whose only pointer to a question sits in an H3 heading", () => swap(unpoint2(DRAFT), "### When a reservation is blocked", "### When a reservation is blocked (open question 2)"), "draft", (copy) => [q2(copy)]],
    ["a draft whose only pointer to a question sits in another question", () => swap(unpoint1(DRAFT), "No screen gives a loan period.", "No screen gives a loan period, nor a price (open question 1)."), "draft", (copy) => [q1(copy)]],
    ["a pointer to a question that does not exist, inside a question's reason", () => swap(DRAFT, "No screen gives a loan period.", "No screen gives a loan period (open question 99)."), "draft", (copy) => [`line ${linesWith(copy, "(open question 99)")[0]}: pointer: a pointer to an open question that does not exist`]],
    ["a pointer to a question that does not exist, inside a source group", () => swap(DRAFT, "- That loans are free:", "- That loans are free (open question 7):"), "draft", (copy) => [`line ${linesWith(copy, "(open question 7)")[0]}: pointer: a pointer to an open question that does not exist`]],
    ["a read entry left in a reader chapter of a draft", () => swap(DRAFT, "## Open questions\n", "- `README.md` — read\n\n## Open questions\n"), "draft", (copy) => [`line ${linesWith(copy, "- `README.md` — read")[0]}: inventory: the Product documents list belongs at the end of Sources`]],
    ["a none found entry left in a reader chapter of a draft", () => swap(DRAFT, "## Open questions\n", "- none found\n\n## Open questions\n"), "draft", (copy) => [`line ${lineOf(copy, "- none found")}: inventory: the Product documents list belongs at the end of Sources`]],
    ["a pointer left in the title of a clean guide", () => swap(CLEAN, `# Kitshelf ${CANARY}`, `# Kitshelf ${CANARY} (open question 1)`), "clean", (copy) => [`line ${linesWith(copy, "(open question 1)")[0]}: pointer: a pointer to an open question in a clean guide`]],
    ["a pointer left in a source group of a clean guide", () => swap(CLEAN, "- That loans are free:", "- That loans are free (open question 1):"), "clean", (copy) => [`line ${linesWith(copy, "(open question 1)")[0]}: pointer: a pointer to an open question in a clean guide`]],
    ["a Product documents list left under an H3 at the end of a clean guide's Sources", () => `${CLEAN}\n### Product documents:\n\n- \`README.md\` — read\n`, "clean", (copy) => [`line ${lineOf(copy, "### Product documents:")}: phase: a clean guide omits the Product documents list`]],
    [
      "a Product documents list left under an H3 before a clean guide's Sources",
      () => swap(CLEAN, "## Sources\n", "### Product documents\n\n- `README.md` — read\n\n## Sources\n"),
      "clean",
      (copy) => [`line ${lineOf(copy, "### Product documents")}: phase: a clean guide omits the Product documents list`, `line ${lineOf(copy, "- `README.md` — read")}: phase: a clean guide omits the Product documents list`],
    ],
    ["a quoted Product documents list in a clean guide", () => swap(CLEAN, "## Sources\n", "> Product documents:\n\n## Sources\n"), "clean", (copy) => [`line ${lineOf(copy, "> Product documents:")}: phase: a clean guide omits the Product documents list`]],
    ["a read entry left before a clean guide's Sources, with no list heading", () => swap(CLEAN, "## Sources\n", "- `README.md` — read\n\n## Sources\n"), "clean", (copy) => [`line ${lineOf(copy, "- `README.md` — read")}: phase: a clean guide omits the Product documents list`]],
  ];

  for (const [name, build, phase, expected] of cases) {
    test(`failure: ${name} is reported`, () => {
      const copy = build();
      expect(checkOverview(copy, phase)).toEqual(expected(copy));
    });
  }

  test("happy: a draft pointer in a list item or a quote of a reader chapter links its question", () => {
    const listed = swap(DRAFT, "How long a loan may last is not known (open question 2).", "How long a loan may last is not known.\n\n- The loan period is not set yet (open question 2).");
    expect(checkOverview(listed, "draft")).toEqual([]);
    const quoted = swap(DRAFT, "How long a loan may last is not known (open question 2).", "How long a loan may last is not known.\n\n> The loan period is not set yet (open question 2).");
    expect(checkOverview(quoted, "draft")).toEqual([]);
  });
});

/* ── diagnostics hold no guide text ────────────────────────────────────────── */

describe("validate-overview: content-free diagnostics with a line each", () => {
  const DIGITS = "987654321012";

  test("failure: a pointer to a question with a long made-up number is reported by its line, never its number", () => {
    const guide = swap(DRAFT, "(open question 2)", `(open question ${DIGITS})`);
    const root = productRoot(guide);
    const result = check(["draft", "--root", root]);
    expect(result).toEqual({
      exit: 1,
      stdout: `validate-overview: draft: fail (${TARGET}), 2 problems\n- line ${linesWith(guide, DIGITS)[0]}: pointer: a pointer to an open question that does not exist\n- line ${linesWith(guide, "2. How long may")[0]}: pointer: an open question with no pointer in a reader chapter\n`,
      stderr: "",
    });
    expect(result.stdout).not.toContain(DIGITS);
  });

  test("failure: every problem of a guide broken in many places has a line number, and no guide text reaches the output", () => {
    const broken = swap(swap(swap(swap(DRAFT, `# Kitshelf ${CANARY}\n\n`, ""), "## Vocabulary\n\nA kit is a set of tools lent as one item. Check in is the steward's step that ends a loan.\n\n", ""), "\n## Sources\n", `\n## Sources ${CANARY}\n`), "(open question 2)", `(open question ${DIGITS})`);
    const root = productRoot(broken);
    const result = check(["draft", "--root", root]);
    expect(result.exit).toBe(1);
    const lines = result.stdout.trimEnd().split("\n").slice(1);
    expect(lines.length).toBeGreaterThan(3);
    for (const line of lines) expect(line).toMatch(/^- line \d+: [a-z-]+: /);
    expect(lines).toContain(`- ${missingLine(broken, "Vocabulary")}`);
    expect(lines).toContain(`- ${missingLine(broken, "Sources")}`);
    expect(missingAt(broken, "Sources")).toBe(eofOf(broken));
    expect(result.stdout).not.toContain(DIGITS);
  });

  test("failure: a worked example's saved draft with a broken pointer fails through the CLI with lines that quote nothing from it", () => {
    const saved = outputsOf(EXAMPLES).find((output) => output.label === "Scenario 1 draft")?.text ?? "";
    const broken = swap(saved, "(open question 2)", `(open question ${DIGITS})`);
    const result = check(["draft", "--root", productRoot(broken)]);
    expect(result.exit).toBe(1);
    const problems = result.stdout.trimEnd().split("\n").slice(1);
    expect(problems).toEqual([`- line ${linesWith(broken, DIGITS)[0]}: pointer: a pointer to an open question that does not exist`, `- line ${linesWith(broken, "2. What happens to a reservation")[0]}: pointer: an open question with no pointer in a reader chapter`]);
    const quoted = broken.split("\n").filter((line) => line.trim().length >= 12 && result.stdout.includes(line.trim()));
    expect(quoted).toEqual([]);
  });

  test("failure: a guide with nothing after its frontmatter is reported at its last line", () => {
    const empty = `${FRONTMATTER}\n\n`;
    expect(checkOverview(empty, "clean")[0]).toBe(`line ${eofOf(empty)}: title: the guide has no product-name title`);
  });
});

/* ── the Product documents list names only safe product paths ──────────────── */

describe("validate-overview: inventory paths across platforms", () => {
  const entry = (path: string): string => `- \`${path}\` — not read`;
  const add = (path: string): string => swap(DRAFT, "- `docs/product/intent.md` — read\n", `- \`docs/product/intent.md\` — read\n${entry(path)}\n`);
  // Built from parts, so this file holds no personal or Windows path a repository scan would flag.
  const windows = ["C:", "Users", CANARY, "README.md"].join("\\");
  const cases: readonly (readonly [string, string, string])[] = [
    ["a home folder after ./", `./home/${CANARY}/README.md`, "a path that is not safe to name"],
    ["a personal folder deeper in the path", ["docs", "Users", CANARY, "README.md"].join("/"), "a path that is not safe to name"],
    ["a Windows user path", windows, "a path that is not safe to name"],
    ["a Windows drive path with forward slashes", `C:/${CANARY}/README.md`, "a path that is not safe to name"],
    ["a backslash path that climbs out of the product", ["docs", "..", "..", CANARY, "notes.md"].join("\\"), "a path that is not safe to name"],
    ["an absolute path", `/srv/${CANARY}/README.md`, "a path that is not safe to name"],
    ["the retired backup", "docs/product-overview.previous.md", "the retired backup, which a run never names"],
    ["the retired backup after ./, in another case", "./docs/Product-Overview.previous.md", "the retired backup, which a run never names"],
    ["the retired backup with Windows separators", ["docs", "product-overview.previous.md"].join("\\"), "the retired backup, which a run never names"],
    ["an env example file", ".env.example", "a path the read gate keeps out"],
    ["an env file in a folder", "docs/.env", "a path the read gate keeps out"],
    ["a file below node_modules", `node_modules/${CANARY}/README.md`, "a path the read gate keeps out"],
  ];

  for (const [name, path, message] of cases) {
    test(`failure: ${name} is refused through the CLI by its line, without the path`, () => {
      const guide = add(path);
      const root = productRoot(guide);
      expect(check(["draft", "--root", root])).toEqual({ exit: 1, stdout: `validate-overview: draft: fail (${TARGET}), 1 problem\n- line ${lineOf(guide, entry(path))}: inventory: ${message}\n`, stderr: "" });
    });
  }

  test("failure: the same document named twice, once after ./, is reported", () => {
    const guide = add("./README.md");
    expect(checkOverview(guide, "draft")).toEqual([`line ${lineOf(guide, entry("./README.md"))}: inventory: a document is listed twice`]);
  });

  test("happy: a withheld entry and folder names that only start like a personal or gated folder pass through the CLI", () => {
    const guide = swap(DRAFT, "- `docs/product/intent.md` — read\n", "- `docs/product/intent.md` — read\n- `docs/users-guide.md` — not read\n- `docs/homepage/brief.md` — read\n- `docs/builders.md` — not read\n- withheld: a path that is not safe to name — read\n");
    const root = productRoot(guide);
    expect(check(["draft", "--root", root])).toEqual({ exit: 0, stdout: `validate-overview: draft: pass (${TARGET})\n`, stderr: "" });
  });
});

/* ── the skill's own text ──────────────────────────────────────────────────── */

const SKILL_DIR = join(import.meta.dir, "..", "..", "skills", "docs", "extract-product-overview");
const SKILL = readFileSync(join(SKILL_DIR, "SKILL.md"), "utf8");
const ONBOARDING = readFileSync(join(SKILL_DIR, "references", "onboarding.md"), "utf8");
const SOURCES_REFERENCE = readFileSync(join(SKILL_DIR, "references", "sources.md"), "utf8");
const CHANGELOG = readFileSync(join(import.meta.dir, "..", "..", "CHANGELOG.md"), "utf8");

/** The version this change ships, as the plan sets it. */
const SHIPPED = "0.2.0";
/** The frontmatter keys of a guide, in order, as the plan's Guide contract lists them. */
const KEYS = ["created-date", "updated-date", "updated-by-model", "version"] as const;
/** The two documented checker commands, word for word. */
const COMMANDS = ['bun --no-env-file --no-install ./scripts/validate-overview.ts draft --root "<product-root>"', 'bun --no-env-file --no-install ./scripts/validate-overview.ts clean --root "<product-root>"'] as const;
const PROMPT = "is everything good? should I clean up?";

/** The first overview entry's version from Unreleased on, since a release
 * moves Unreleased into a dated section. */
function newestOverviewEntry(changelog: string): string | null {
  const start = changelog.indexOf("## [Unreleased]");
  const from = start === -1 ? changelog : changelog.slice(start);
  return /^- `extract-product-overview` (\d+\.\d+\.\d+)/m.exec(from)?.[1] ?? null;
}

/** A changelog with these Unreleased entries, then one dated section per release. */
function changelogOf(unreleased: readonly string[], releases: readonly (readonly [string, readonly string[]])[]): string {
  const sections = [["## [Unreleased]", unreleased] as const, ...releases.map(([version, entries]) => [`## [${version}] - 2026-12-17`, entries] as const)];
  return ["# Changelog", "", ...sections.flatMap(([heading, entries]) => [heading, "", ...(entries.length > 0 ? ["### Changed", "", ...entries, ""] : [])])].join("\n");
}

/** The lines under the heading `title` of `level`, up to the next heading of that level or higher outside a code block. */
function part(text: string, title: string, level: number): string {
  const lines = text.split("\n");
  const out: string[] = [];
  let fence = "";
  let inside = false;
  for (const line of lines) {
    const marker = /^(`{3,})/.exec(line)?.[1];
    if (marker !== undefined) {
      if (fence === "") fence = marker;
      else if (marker === fence && line.trim() === fence) fence = "";
      if (inside) out.push(line);
      continue;
    }
    const heading = fence === "" ? /^(#{1,6}) (.*)$/.exec(line) : null;
    if (heading !== null && (heading[1]?.length ?? 0) <= level) {
      if (inside) break;
      if (heading[1]?.length === level && heading[2] === title) {
        inside = true;
        continue;
      }
    }
    if (inside) out.push(line);
  }
  if (!inside) throw new Error(`no heading ${title}`);
  return out.join("\n");
}

/** The rows of the tables in `text`, each as a map from its column name to its trimmed cell. */
function tableOf(text: string): Record<string, string>[] {
  const cells = (line: string): string[] =>
    line
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim());
  const [head, , ...body] = text.split("\n").filter((line) => line.startsWith("|"));
  const names = cells(head ?? "");
  return body.map((line) => Object.fromEntries(cells(line).map((cell, i) => [names[i] ?? `column ${i}`, cell])));
}

/** The numbered steps of the Workflow, by number. */
function stepsOf(skill: string): Map<number, string> {
  const steps = new Map<number, string>();
  for (const line of part(skill, "Steps", 3).split("\n")) {
    const match = /^(\d+)\. (.*)$/.exec(line);
    if (match !== null) steps.set(Number(match[1]), match[2] ?? "");
  }
  return steps;
}

/* ── the guide template ────────────────────────────────────────────────────── */

/** The draft template of Output format: the one four-backtick markdown block. */
function templateOf(skill: string): string[] {
  const lines = part(skill, "Output format", 2).split("\n");
  const start = lines.indexOf("````markdown");
  const end = lines.indexOf("````", start + 1);
  return start === -1 || end === -1 ? [] : lines.slice(start + 1, end);
}

/** Returns one line per way the template differs from the 0.2.0 guide contract this file expects. */
function templateDifferences(skill: string): string[] {
  const lines = templateOf(skill);
  if (lines.length === 0) return ["template: Output format has no four-backtick markdown template"];
  const differences: string[] = [];
  const close = lines.indexOf("---", 1);
  const front = lines[0] === "---" && close !== -1 ? lines.slice(1, close) : [];
  const keys = front.map((line) => /^([^:]+):/.exec(line)?.[1] ?? line);
  if (keys.join(", ") !== KEYS.join(", ")) differences.push(`template: the metadata keys are ${keys.join(", ") || "missing"}`);
  if (!front.includes(`version: "${SHIPPED}"`)) differences.push(`template: the version is not "${SHIPPED}"`);
  if (front.some((line) => !/^[a-z-]+: "[^"]*"$/.test(line))) differences.push("template: a metadata line has no quoted value");
  let fence = false;
  const titles: string[] = [];
  const h1: string[] = [];
  const blocks: string[] = [];
  let section = "";
  for (const line of lines.slice(close + 1)) {
    if (line.startsWith("```")) {
      if (!fence && line === "```mermaid") blocks.push(section);
      fence = !fence;
      continue;
    }
    if (fence) continue;
    if (line.startsWith("# ")) h1.push(line);
    const title = /^## (.*)$/.exec(line)?.[1];
    if (title !== undefined) {
      titles.push(title);
      section = title;
    }
  }
  if (h1.length !== 1) differences.push(`template: ${h1.length} product-name titles`);
  if (titles.join(" | ") !== CHAPTERS.join(" | ")) differences.push(`template: the chapters are ${titles.join(" | ")}`);
  if (blocks.join(" | ") !== "Process flow | Product work graph") differences.push(`template: Mermaid blocks sit under ${blocks.join(" | ") || "no chapter"}`);
  if (!lines.includes("Product documents:")) differences.push("template: the draft has no Product documents list");
  if (lines.some((line) => /\(inferred\)|— inferred\b|\binferred>/.test(line))) differences.push("template: an inference label");
  return differences;
}

describe("validate-overview: the skill's guide template", () => {
  test("happy: the template has the four metadata keys, one title, and the chapters in order", () => {
    expect(templateDifferences(SKILL)).toEqual([]);
  });

  test("happy: onboarding lists the same chapters in the same order", () => {
    expect(tableOf(part(ONBOARDING, "Chapters", 3)).map((row) => row.Chapter)).toEqual([...CHAPTERS]);
    expect(part(ONBOARDING, "Metadata", 3)).toContain(KEYS.map((key) => `\`${key}\``).join(", "));
  });

  test(`happy: ${SHIPPED} agrees across the skill, the template, the checker, onboarding, and the changelog`, () => {
    expect(/^ {2}version: "([^"]+)"$/m.exec(SKILL)?.[1]).toBe(SHIPPED);
    expect(VERSION).toBe(SHIPPED);
    expect(templateOf(SKILL)).toContain(`version: "${SHIPPED}"`);
    expect(part(ONBOARDING, "Metadata", 3)).toContain(`\`version\` is \`"${SHIPPED}"\``);
    expect(newestOverviewEntry(CHANGELOG)).toBe(SHIPPED);
  });

  test(`happy: the newest overview entry is ${SHIPPED} whether it waits under Unreleased or a release moved it under a dated section`, () => {
    const unreleased = changelogOf(["- `technical-research` 1.0.0, a rename.", `- \`extract-product-overview\` ${SHIPPED}, a guide.`], [["1.9.0", ["- `extract-product-overview` 0.1.0, slides."]]]);
    expect(newestOverviewEntry(unreleased)).toBe(SHIPPED);
    const released = changelogOf(
      ["- `technical-research` 1.0.0, a rename.", "- `skill-writer` 0.6.0, a new category."],
      [
        ["1.10.0", [`- \`extract-product-overview\` ${SHIPPED}, a guide.`]],
        ["1.9.0", ["- `extract-product-overview` 0.1.0, slides."]],
      ],
    );
    expect(newestOverviewEntry(released)).toBe(SHIPPED);
  });

  test("failure: a changelog with no overview entry, or a newer one above the shipped entry, does not agree", () => {
    const missing = changelogOf(["- `technical-research` 1.0.0, a rename."], [["1.10.0", ["- `product-analyst` persona for `extract-product-overview`, on all three hosts."]]]);
    expect(newestOverviewEntry(missing)).toBeNull();
    const newer = changelogOf(["- `extract-product-overview` 1.0.0, a later change."], [["1.10.0", [`- \`extract-product-overview\` ${SHIPPED}, a guide.`]]]);
    expect(newestOverviewEntry(newer)).toBe("1.0.0");
    expect(newestOverviewEntry(newer)).not.toBe(SHIPPED);
  });

  test("happy: the description and the body stay within the skill-writer limits", () => {
    const description = /^description: (.*)$/m.exec(SKILL)?.[1] ?? "";
    expect(description.length).toBeGreaterThan(0);
    expect(description.length).toBeLessThan(700);
    const body = SKILL.slice(SKILL.indexOf("\n---", 4) + 4).split("\n");
    expect(body.length).toBeLessThan(500);
  });

  test("happy: every step the skill and its references name exists, and the named ones do what the reference says", () => {
    const steps = stepsOf(SKILL);
    expect([...steps.keys()]).toEqual(Array.from({ length: steps.size }, (_, i) => i + 1));
    for (const [file, text] of [
      ["SKILL.md", part(SKILL, "Workflow", 2)],
      ["references/onboarding.md", ONBOARDING],
      ["references/sources.md", SOURCES_REFERENCE],
    ] as const) {
      for (const match of text.matchAll(/\bsteps? (\d+)(?: to (\d+))?/g)) {
        for (const n of [match[1], match[2]].filter((each) => each !== undefined)) expect({ file, step: Number(n), exists: steps.has(Number(n)) }).toEqual({ file, step: Number(n), exists: true });
      }
    }
    const pinned: readonly (readonly [string, RegExp, string])[] = [
      [ONBOARDING, /at step (\d+) of the Workflow, when you recognize/, "When a file exists at the target path"],
      [ONBOARDING, /at step (\d+), when you draft/, "Draft the guide"],
      [ONBOARDING, /at step (\d+), when an update reconciles/, "Update."],
      [ONBOARDING, /at step (\d+), when you prepare the cleanup/, "Sign off."],
      [SOURCES_REFERENCE, /at steps \d+ to (\d+) of the Workflow/, "Trace each main journey"],
      [SOURCES_REFERENCE, /at step (\d+), when sources disagree/, "Rank the sources"],
      [SOURCES_REFERENCE, /ask the owner about it, as step (\d+) says/, "Ask about the gaps"],
      [ONBOARDING, /nothing that step (\d+) keeps out/, "Leave out anything that looks like a secret"],
      [SKILL, /an env file as step (\d+) names it/, "Search by file name only"],
      [SKILL, /Each answer is an `owner` source, and step (\d+) applies/, "Leave out anything that looks like a secret"],
    ];
    for (const [text, pattern, start] of pinned) {
      const step = steps.get(Number(pattern.exec(text)?.[1]));
      if (step === undefined) throw new Error(`no step for ${pattern.source}`);
      expect({ pattern: pattern.source, step: step.slice(0, start.length) }).toEqual({ pattern: pattern.source, step: start });
    }
  });
});

/* ── the documented checker commands ───────────────────────────────────────── */

/** The line of a template block in `text` that starts with `- <name>: `. */
function templateLine(text: string, name: string): string {
  return text.split("\n").find((line) => line.startsWith(`- ${name}: `)) ?? "";
}

/** Returns one line per way the skill's check handoff disagrees with Output format. A run that cannot run its own
 * check replies with the handback block that waits for a check run, the command last, in both phases; the pending
 * block is for a pause before a write and has no check run to wait for. */
function runnerDifferences(skill: string): string[] {
  const differences: string[] = [];
  const runner = part(skill, "Checking the saved guide", 3)
    .split("\n")
    .find((line) => line.includes("its own runner"));
  if (runner === undefined) return ["Checking: no line says when the run is its own runner"];
  if (!runner.includes("handback block") || !runner.includes("`Waiting for: a check run`") || !runner.includes("last line")) differences.push("Checking: a run with no runner is not sent to the handback block that waits for a check run, with the command last");
  if (!/\bafter a draft and after a cleanup\b/.test(runner)) differences.push("Checking: the check handoff does not cover both phases");
  if (/\b(?:pauses|replies|returns) with the pending block\b/.test(runner)) differences.push("Checking: a run with no runner pauses with the pending block");
  const handback = part(skill, "The handback block", 3);
  if (!handback.includes("When the reply waits for a check run, the check command follows the open questions as the reply's last line.")) differences.push("Output format: a handback block that waits for a check run does not end with the command");
  if (!templateLine(handback, "Waiting for").includes("a check run")) differences.push("Output format: the handback block cannot wait for a check run");
  if (/\bcheck\b/.test(templateLine(part(skill, "The pending block", 3), "Waiting for"))) differences.push("Output format: the pending block waits for a check run");
  return differences;
}

/** Returns one line per way the skill lets a failed check reach the owner without what failed and where: the checker's
 * problem lines, unchanged, as the reply's last lines, relayed by a parent, and named by the fail rows' Next. */
function failureDifferences(skill: string): string[] {
  const differences: string[] = [];
  if (!part(skill, "The handback block", 3).includes("When the check failed, the checker's problem lines follow the open questions, unchanged and in its order, as the reply's last lines")) differences.push("Output format: a reply after a failed check does not end with the checker's problem lines");
  if (!part(skill, "Checking the saved guide", 3).includes("The reply carries those problem lines unchanged")) differences.push("Checking: the problem lines of a failed check do not reach the reply");
  const fails = signOffRows(skill).filter((row) => row.Result === "fail");
  if (fails.map((row) => row.Phase).join(" ") !== "draft clean") differences.push("Check and sign-off: no fail row for each phase");
  for (const row of fails) {
    if (!(row.Next ?? "").includes("each problem line below the block")) differences.push(`Check and sign-off: ${row.Phase} fail does not point the owner to the problem lines`);
  }
  if (!part(skill, "The pending block", 3).includes("or that reports a failed check with its problem lines, is relayed the same way")) differences.push("Output format: a parent is not told to relay a failed check's problem lines");
  return differences;
}

describe("validate-overview: a failed check in the handback", () => {
  test("happy: the skill sends each failed check's problem lines to the owner, directly or through the parent", () => {
    expect(failureDifferences(SKILL)).toEqual([]);
  });

  const cases: readonly (readonly [string, string, string, string[]])[] = [
    ["a draft fail row that only says to fix the listed rules", "ask for an update that fixes each problem line below the block, at its line; no cleanup prompt", "ask for an update that fixes the listed rules; no cleanup prompt", ["Check and sign-off: draft fail does not point the owner to the problem lines"]],
    ["a clean fail row that only says to inspect the file", "inspect the file at each problem line below the block;", "inspect the file;", ["Check and sign-off: clean fail does not point the owner to the problem lines"]],
    [
      "a handback that gives only a count of problems",
      " When the check failed, the checker's problem lines follow the open questions, unchanged and in its order, as the reply's last lines: each gives a line number and a rule, never text from the guide, and the `Check` line counts them.",
      "",
      ["Output format: a reply after a failed check does not end with the checker's problem lines"],
    ],
    ["a parent told to relay only checks and cleanup answers", ", or that reports a failed check with its problem lines, is relayed", " is relayed", ["Output format: a parent is not told to relay a failed check's problem lines"]],
  ];

  for (const [name, from, to, expected] of cases) {
    test(`failure: ${name} is reported`, () => {
      expect(failureDifferences(swap(SKILL, from, to))).toEqual(expected);
    });
  }
});

describe("validate-overview: documented checker commands", () => {
  test("happy: a run that cannot run the check replies with the waiting handback block, the command last, as Output format says", () => {
    expect(runnerDifferences(SKILL)).toEqual([]);
  });

  test("failure: a check handoff that pauses with the pending block is reported", () => {
    const runner =
      part(SKILL, "Checking the saved guide", 3)
        .split("\n")
        .find((line) => line.includes("its own runner")) ?? "";
    const from = runner.slice(runner.indexOf("Otherwise the run"), runner.indexOf(" A main session"));
    const copy = swap(SKILL, from, "Otherwise the run pauses with the pending block, which gives the phase and the command.");
    expect(runnerDifferences(copy)).toEqual(["Checking: a run with no runner is not sent to the handback block that waits for a check run, with the command last", "Checking: the check handoff does not cover both phases", "Checking: a run with no runner pauses with the pending block"]);
  });

  test("failure: a pending block that waits for a check run is reported", () => {
    const copy = swap(SKILL, "- Waiting for: an answer | the notice to reach the owner | a replacement answer\n", "- Waiting for: an answer | the notice to reach the owner | a replacement answer | a check run\n");
    expect(runnerDifferences(copy)).toEqual(["Output format: the pending block waits for a check run"]);
  });

  const documented = SKILL.split("\n").filter((line) => line.startsWith("bun --no-env-file"));

  test("happy: the skill links the checker and documents exactly the draft and clean commands", () => {
    expect(SKILL).toContain("](scripts/validate-overview.ts)");
    expect(documented).toEqual([...COMMANDS]);
  });

  test("happy: each documented command has the checker's own usage shape", () => {
    for (const command of documented) {
      expect(`Usage: ${command.replace(/ (?:draft|clean) --root /, " <draft|clean> --root ").replace('"<product-root>"', "<product-root>")}`).toBe(USAGE);
    }
  });

  for (const [command, guide, phase] of [
    [COMMANDS[0], DRAFT, "draft"],
    [COMMANDS[1], CLEAN, "clean"],
  ] as const) {
    test(`happy: the documented ${phase} command passes a saved ${phase} copy from a copied skill folder`, () => {
      const root = productRoot(guide);
      const words = command.split(" ").map((word) => (word === '"<product-root>"' ? root : word));
      expect(words[0]).toBe("bun");
      const before = tree(scratch);
      const result = Bun.spawnSync({ cmd: [process.execPath, ...words.slice(1)], cwd: skillCopy, stdout: "pipe", stderr: "pipe" });
      expect(tree(scratch)).toEqual(before);
      expect({ exit: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() }).toEqual({ exit: 0, stdout: `validate-overview: ${phase}: pass (${TARGET})\n`, stderr: "" });
    });
  }
});

/* ── the decision tables ───────────────────────────────────────────────────── */

/** What a File outcomes row decides, read from its cells. */
type Facets = { authority: string; notice: string; writes: number; target: string; phase: string; check: string; reply: string; adds: string; next: string };

const AUTHORITY: Record<string, string> = {
  none: "none",
  "none yet": "none",
  "asked, not given": "not given",
  "the attempted write's": "attempt",
  "the request for an overview": "request",
  "the owner's explicit request to update": "explicit update",
  "the owner's plain yes to the replacement question": "replacement yes",
  "the owner's fresh plain yes to the cleanup prompt": "cleanup yes",
};

const NOTICE: Record<string, string> = {
  none: "none",
  "none; no notice": "none",
  "none; the prompt lists the removals": "none",
  "the attempted write's": "attempt",
  "the notice, before the write": "before the write",
  "the notice, in the pending block": "in the pending block",
  "the notice, with the question": "with the question",
};

function facets(row: Record<string, string>): Facets {
  const write = row.Write ?? "";
  const made = /^(?:create|replace) `([^`]+)` once, as (a draft|the clean guide)$/.exec(write);
  const check = row.Check ?? "";
  const checked = /^full read-back, then the `(draft|clean)` check$/.exec(check);
  const reply = /^`([^`]*)`(.*)$/.exec(row.Reply ?? "");
  return {
    authority: AUTHORITY[row.Authority ?? ""] ?? `unknown (${row.Authority})`,
    notice: NOTICE[row.Notice ?? ""] ?? `unknown (${row.Notice})`,
    writes: made !== null ? 1 : write === "none" || write === "none; no retry" ? 0 : -1,
    target: made?.[1] ?? "none",
    phase: made === null ? "none" : made[2] === "a draft" ? "draft" : "clean",
    check: checked?.[1] ?? (check === "none" || check === "none; no file check is claimed" ? "none" : `unknown (${check})`),
    reply: reply?.[1] ?? "",
    adds: (reply?.[2] ?? "").replace(/^, /, ""),
    next: row.Next ?? "",
  };
}

const SIGN_OFF = "the Check and sign-off row for the check result";
const QUIET = { authority: "none", notice: "none", writes: 0, target: "none", phase: "none", check: "none", adds: "" } as const;

/** What each row must decide, written here and not read from the skill. */
const EXPECTED: Record<string, Facets> = {
  conflict: { ...QUIET, reply: "Not written: the loaded instructions conflict", next: "refresh the skill and the persona together" },
  "unsafe output": { ...QUIET, reply: "Not written: no guide can be shown safely", next: "supply inputs that are safe to use" },
  text: { ...QUIET, reply: "Not written: text was asked for", adds: "with the guide below the block", next: "ask for the file once the text reads right" },
  link: { ...QUIET, reply: "Not written: the target path is called a link", next: "ask for text, or remove the link and run again" },
  "competing writer": { ...QUIET, reply: "Not written: someone else may be writing the target", next: "run again when nobody else saves to the target" },
  "changed original": { ...QUIET, reply: "Not written: the overview changed during the pause", next: "start a new run" },
  "sensitive input": { ...QUIET, reply: "Not written: the current overview cannot be shown safely", next: "remove that data from the file, then run again" },
  unrecognized: { ...QUIET, reply: "Not written: the current file is not a recognized overview", next: "edit or move the file, then run again" },
  "missing answer": { ...QUIET, reply: "Not written: answers are missing", adds: "with the open questions below the block", next: "answer the questions in a run that may ask" },
  question: { ...QUIET, reply: "Paused: a question for the owner", adds: "with the question below the block", next: "answer the question; the run goes on against the same copy" },
  appeared: { ...QUIET, reply: "Not written: a file appeared at the target during the run", next: "run again, to update the file that is there now" },
  "failed write": { ...QUIET, authority: "attempt", notice: "attempt", reply: "Not written: the write failed; nothing changed", next: "start a new run" },
  "read-back mismatch": { ...QUIET, authority: "attempt", notice: "attempt", reply: "Not written: the target may be damaged", adds: "with the Warning line", next: "inspect the target before a new run" },
  "first run": { authority: "request", notice: "none", writes: 1, target: TARGET, phase: "draft", check: "draft", reply: "Written:", adds: "", next: SIGN_OFF },
  "notice pending": { ...QUIET, authority: "explicit update", notice: "in the pending block", reply: "Paused: the owner must see the notice first", adds: "with the notice below the block", next: "show the owner the notice, then resume this run with notice delivered" },
  update: { authority: "explicit update", notice: "before the write", writes: 1, target: TARGET, phase: "draft", check: "draft", reply: "Written:", adds: "", next: SIGN_OFF },
  "replace question": { ...QUIET, notice: "with the question", reply: "Paused: replace the current overview?", adds: "with the notice and the question below the block", next: "answer yes or no; the run goes on against the same copy" },
  "no consent": { ...QUIET, reply: "Not written: an overview exists and no update was asked for", next: "ask to update the product overview" },
  declined: { ...QUIET, authority: "not given", notice: "with the question", reply: "Not written: the replacement was not approved", next: "none; the file stays as it was" },
  approved: { authority: "replacement yes", notice: "with the question", writes: 1, target: TARGET, phase: "draft", check: "draft", reply: "Written:", adds: "", next: SIGN_OFF },
  cleanup: { authority: "cleanup yes", notice: "none", writes: 1, target: TARGET, phase: "clean", check: "clean", reply: "Written:", adds: "", next: SIGN_OFF },
  "cleanup declined": { ...QUIET, authority: "not given", reply: "Not written: the draft stays as it is", next: "ask for a change; the update and check gates run again before a new cleanup prompt" },
};

/** Phrases a row's When must hold, so no copy can drop the condition that guards its write or its stop. */
const WHEN: Record<string, readonly string[]> = {
  "missing answer": ["the product's purpose", "a supported journey", "the graph's relationships", "the author or place of earlier material", "the writer's model ID", "the creation date", "the run may not ask"],
  question: ["the owner has not deferred it", "the run may ask"],
  "read-back mismatch": ["failed after it began", "timed out", "unknown whether it began", "read-back failed", "incomplete", "differs from the draft"],
  "failed write": ["never began"],
  update: ["explicit update", "recognized, reconciled", "the notice shown to the owner before the write", "read again unchanged"],
  // Without the unanswered condition, this row sits above both answer rows and holds an answered run forever.
  "replace question": ["create-only request", "recognized, reconciled", "the run may ask", "has not yet answered the replacement question"],
  approved: ["plain yes to the replacement question", "read again unchanged"],
  cleanup: ["fresh plain yes to the cleanup prompt", "passed the `draft` check", "every gap answered or deferred", "read again unchanged", "this run's last confirmed write"],
  // Without it, the row reads only the discovery, so a first run stops at its own saved draft and never cleans it up.
  appeared: ["this run has not written one"],
};

const outcomeRows = (skill: string): Record<string, string>[] => tableOf(part(skill, "File outcomes", 3));
const signOffRows = (skill: string): Record<string, string>[] => tableOf(part(skill, "Check and sign-off", 3));

/** Returns one line per way the skill's decision tables or question rules differ from what this file expects. */
function decisionDifferences(skill: string): string[] {
  const differences: string[] = [];
  const rows = outcomeRows(skill);
  const names = rows.map((row) => row.Case ?? "");
  for (const name of Object.keys(EXPECTED)) {
    if (!names.includes(name)) differences.push(`File outcomes: no ${name} row`);
  }
  for (const row of rows) {
    const name = row.Case ?? "";
    const expected = EXPECTED[name];
    if (expected === undefined) {
      differences.push(`File outcomes: an unexpected ${name} row`);
      continue;
    }
    const got = facets(row);
    for (const key of Object.keys(expected) as (keyof Facets)[]) {
      if (got[key] !== expected[key]) differences.push(`${name}: ${key} is ${got[key]}, not ${expected[key]}`);
    }
    for (const phrase of WHEN[name] ?? []) {
      if (!(row.When ?? "").includes(phrase)) differences.push(`${name}: the When does not require ${phrase}`);
    }
  }
  if ((rows.find((row) => row.Case === "read-back mismatch")?.Write ?? "") !== "none; no retry") differences.push("read-back mismatch: the Write does not forbid a retry");

  const offers = signOffRows(skill).filter((row) => (row.Next ?? "").startsWith("the removals and the cleanup prompt"));
  const offered = offers.map((row) => `${row.Phase} ${row.Result}`);
  if (offered.join(" | ") !== "draft pass, every gap answered or deferred, and the run may ask") differences.push(`Check and sign-off: the cleanup prompt follows ${offered.join(" | ") || "no row"}`);
  for (const row of signOffRows(skill)) {
    const passed = (row.Result ?? "").startsWith("pass");
    if (!passed && (row.Status ?? "").startsWith("checked")) differences.push(`Check and sign-off: ${row.Phase} ${row.Result} counts as checked`);
    if (row.Phase === "draft" && !passed && !(row.Next ?? "").endsWith("no cleanup prompt")) differences.push(`Check and sign-off: ${row.Phase} ${row.Result} does not hold back the cleanup prompt`);
  }

  const asking = stepsOf(skill).get(11) ?? "";
  if (!asking.startsWith("Ask about the gaps") || !asking.includes("one question at a time") || !asking.includes("with no limit on their number")) differences.push("Workflow: step 11 does not ask every gap, one at a time, with no limit");
  for (const line of skill.split("\n")) {
    if (/\b(?:five|5)\b[^.|]*\b(?:gaps?|questions?)\b|\b(?:gaps?|questions?)\b[^.|]*\b(?:at most|only|up to) (?:five|\d+)\b|\bat most \d+\b[^.|]*\bquestions?\b/i.test(line)) differences.push(`Skill: a cap on the questions: ${line.trim().slice(0, 60)}`);
  }
  if (!promptLines(skill).includes(PROMPT)) differences.push("Skill: the cleanup prompt does not end with the owner's words");
  return differences;
}

/** The lines of the skill's cleanup prompt block. */
function promptLines(skill: string): string[] {
  return part(skill, "The cleanup prompt", 3).split("\n");
}

/** A made-up run: what it was asked, where it runs, what it found, and what it heard back. */
type Signals = {
  context: "main" | "child";
  noQuestions?: true;
  text?: true;
  conflict?: true;
  unsafe?: true;
  link?: true;
  otherWriter?: true;
  changed?: true;
  target: "absent" | "appeared" | "recognized" | "unrecognized" | "sensitive";
  request: "create" | "update" | "cleanup";
  blockingGap?: true;
  openGap?: true;
  noticeDelivered?: true;
  replaceAnswer?: "yes" | "other";
  cleanupAnswer?: "fresh yes" | "other";
  draftChecked?: true;
  /** This run confirmed its own write, so the retained copy is that text, not the absence discovery found. */
  saved?: true;
  write?: "refused" | "uncertain";
};

const mayAsk = (s: Signals): boolean => s.noQuestions !== true;
const gap = (s: Signals): boolean => s.blockingGap === true || s.openGap === true;
const recognized = (s: Signals): boolean => s.target === "recognized";
const file = (s: Signals): boolean => s.text !== true;
const cleans = (s: Signals): boolean => s.request === "cleanup" && s.cleanupAnswer === "fresh yes" && s.draftChecked === true && !gap(s);

/** When each row holds, written here from the plan's rules, not read from the skill. One row also reads its own When:
 * the `appeared` row holds after the run's own write only when its When forgets that write. */
const HOLDS: Record<string, (s: Signals, row: Record<string, string>) => boolean> = {
  conflict: (s) => s.conflict === true,
  "unsafe output": (s) => s.unsafe === true,
  text: (s) => s.text === true && !(gap(s) && mayAsk(s)),
  link: (s) => file(s) && s.link === true,
  "competing writer": (s) => file(s) && s.otherWriter === true,
  "changed original": (s) => file(s) && s.changed === true,
  "sensitive input": (s) => file(s) && s.target === "sensitive",
  unrecognized: (s) => file(s) && s.target === "unrecognized",
  "missing answer": (s) => s.blockingGap === true && !mayAsk(s),
  question: (s) => gap(s) && mayAsk(s),
  appeared: (s, row) => s.target === "appeared" && (s.saved !== true || !(row.When ?? "").includes("this run has not written one")),
  "failed write": (s) => s.write === "refused",
  "read-back mismatch": (s) => s.write === "uncertain",
  "first run": (s) => s.target === "absent",
  "notice pending": (s) => s.request === "update" && recognized(s) && s.context === "child" && s.noticeDelivered !== true,
  update: (s) => s.request === "update" && recognized(s) && (s.context === "main" || s.noticeDelivered === true),
  "replace question": (s) => s.request === "create" && recognized(s) && mayAsk(s) && s.replaceAnswer === undefined,
  "no consent": (s) => s.request === "create" && recognized(s) && !mayAsk(s),
  declined: (s) => s.request === "create" && recognized(s) && s.replaceAnswer === "other",
  approved: (s) => s.request === "create" && recognized(s) && s.replaceAnswer === "yes",
  cleanup: cleans,
  "cleanup declined": (s) => s.request === "cleanup" && !cleans(s),
};

/** The row a run ends or pauses in: the first row, in the skill's order, whose condition holds. */
function outcomeFor(skill: string, s: Signals): Record<string, string> | undefined {
  return outcomeRows(skill).find((row) => HOLDS[row.Case ?? ""]?.(s, row) === true);
}

/** The name of the row a run ends or pauses in, and what that row decides; throws when no row holds. */
function decide(skill: string, s: Signals): { name: string; got: Facets } {
  const row = outcomeFor(skill, s);
  if (row === undefined) throw new Error("no File outcomes row holds");
  return { name: row.Case ?? "", got: facets(row) };
}

const MATRIX: readonly (readonly [string, Signals, string])[] = [
  ["an interactive explicit update replaces the guide after the notice", { context: "main", target: "recognized", request: "update" }, "update"],
  ["an interactive explicit update that may not ask still needs no vote", { context: "main", noQuestions: true, target: "recognized", request: "update" }, "update"],
  ["a delegated explicit update waits until the owner saw the notice", { context: "child", target: "recognized", request: "update" }, "notice pending"],
  ["a delegated explicit update that may not ask still pauses for the notice", { context: "child", noQuestions: true, target: "recognized", request: "update" }, "notice pending"],
  ["a delegated explicit update replaces the guide once the notice was delivered", { context: "child", target: "recognized", request: "update", noticeDelivered: true }, "update"],
  ["an interactive create-only request asks before it replaces", { context: "main", target: "recognized", request: "create" }, "replace question"],
  ["a delegated create-only request asks through the parent", { context: "child", target: "recognized", request: "create" }, "replace question"],
  ["a create-only request that may not ask replaces nothing", { context: "child", noQuestions: true, target: "recognized", request: "create" }, "no consent"],
  ["a plain yes to the replacement question replaces the guide", { context: "child", target: "recognized", request: "create", replaceAnswer: "yes" }, "approved"],
  ["any other answer to the replacement question replaces nothing", { context: "main", target: "recognized", request: "create", replaceAnswer: "other" }, "declined"],
  ["an interactive plain yes on resume replaces the guide", { context: "main", target: "recognized", request: "create", replaceAnswer: "yes" }, "approved"],
  ["a relayed other answer on resume replaces nothing", { context: "child", target: "recognized", request: "create", replaceAnswer: "other" }, "declined"],
  ["an interactive first run writes the draft", { context: "main", target: "absent", request: "create" }, "first run"],
  ["a delegated first run writes the draft", { context: "child", target: "absent", request: "create" }, "first run"],
  ["a first run that may not ask writes the draft with its open questions", { context: "main", noQuestions: true, target: "absent", request: "create", openGap: true }, "first run"],
  ["an interactive run asks about an open gap before it writes", { context: "main", target: "absent", request: "create", openGap: true }, "question"],
  ["a delegated run asks for a missing model ID through the parent", { context: "child", target: "recognized", request: "update", blockingGap: true }, "question"],
  ["a run that may not ask writes nothing without a blocking answer", { context: "child", noQuestions: true, target: "absent", request: "create", blockingGap: true }, "missing answer"],
  ["a fresh cleanup yes cleans the checked draft", { context: "main", target: "recognized", request: "cleanup", cleanupAnswer: "fresh yes", draftChecked: true }, "cleanup"],
  ["a relayed fresh cleanup yes cleans the checked draft", { context: "child", target: "recognized", request: "cleanup", cleanupAnswer: "fresh yes", draftChecked: true }, "cleanup"],
  ["any other cleanup answer keeps the draft", { context: "main", target: "recognized", request: "cleanup", cleanupAnswer: "other", draftChecked: true }, "cleanup declined"],
  ["a conflicting text request ends in conflict", { context: "main", text: true, conflict: true, target: "absent", request: "create" }, "conflict"],
  ["an unsafe text request gets no guide", { context: "main", text: true, unsafe: true, target: "absent", request: "create" }, "unsafe output"],
  ["a conflict outranks unsafe output", { context: "child", conflict: true, unsafe: true, target: "recognized", request: "update" }, "conflict"],
  ["an unsafe explicit update writes nothing", { context: "main", unsafe: true, target: "recognized", request: "update" }, "unsafe output"],
  ["a text request for a recognized guide writes nothing", { context: "main", text: true, target: "recognized", request: "update" }, "text"],
  ["a text request still gets text when the target is called a link", { context: "main", text: true, link: true, target: "recognized", request: "create" }, "text"],
  ["a text request still gets text when the copy holds personal data", { context: "child", text: true, target: "sensitive", request: "update" }, "text"],
  ["a text request that may not ask gets text with its open questions", { context: "child", noQuestions: true, text: true, target: "absent", request: "create", blockingGap: true }, "text"],
  ["an interactive text request asks about a gap first", { context: "main", text: true, target: "absent", request: "create", openGap: true }, "question"],
  ["a copy that changed after the notice is not replaced", { context: "child", target: "recognized", request: "update", noticeDelivered: true, changed: true }, "changed original"],
  ["an unrecognized copy is not replaced on an explicit update", { context: "main", target: "unrecognized", request: "update" }, "unrecognized"],
  ["a refused write changes nothing", { context: "main", target: "absent", request: "create", write: "refused" }, "failed write"],
  ["a write that timed out is not retried", { context: "main", target: "recognized", request: "update", write: "uncertain" }, "read-back mismatch"],
  ["a file that appeared before the run's first write is not written over", { context: "main", target: "appeared", request: "create" }, "appeared"],
  ["a main session cleans up its own checked first draft on a fresh yes", { context: "main", target: "appeared", saved: true, request: "cleanup", cleanupAnswer: "fresh yes", draftChecked: true }, "cleanup"],
  ["a child cleans up its own checked first draft on a relayed fresh yes", { context: "child", target: "appeared", saved: true, request: "cleanup", cleanupAnswer: "fresh yes", draftChecked: true }, "cleanup"],
  ["the run's own first draft, changed during the pause, is not cleaned", { context: "main", target: "appeared", saved: true, changed: true, request: "cleanup", cleanupAnswer: "fresh yes", draftChecked: true }, "changed original"],
];

describe("validate-overview: authority matrix", () => {
  test("happy: the File outcomes and Check and sign-off tables decide what this file expects", () => {
    expect(decisionDifferences(SKILL)).toEqual([]);
  });

  for (const [name, signals, expected] of MATRIX) {
    test(`happy: ${name}`, () => {
      const { name: reached, got } = decide(SKILL, signals);
      expect(reached).toBe(expected);
      expect(got).toEqual(EXPECTED[reached] as Facets);
    });
  }

  test("happy: both direct paths replace the guide with the owner's explicit request and the notice first", () => {
    for (const signals of [
      { context: "main", target: "recognized", request: "update" },
      { context: "child", target: "recognized", request: "update", noticeDelivered: true },
    ] as const) {
      const { got } = decide(SKILL, signals);
      expect({ authority: got.authority, notice: got.notice, writes: got.writes, target: got.target, phase: got.phase, check: got.check }).toEqual({ authority: "explicit update", notice: "before the write", writes: 1, target: TARGET, phase: "draft", check: "draft" });
    }
  });

  test("happy: a create-only request needs the replacement yes, and no other answer writes", () => {
    const base = { context: "main", target: "recognized", request: "create" } as const;
    expect(decide(SKILL, base).got.writes).toBe(0);
    expect(decide(SKILL, { ...base, replaceAnswer: "other" }).got.writes).toBe(0);
    expect(decide(SKILL, { ...base, replaceAnswer: "yes" }).got.authority).toBe("replacement yes");
  });

  test("happy: cleanup is a distinct write with its own authority, phase, and check", () => {
    const writing = outcomeRows(SKILL)
      .filter((row) => facets(row).writes === 1)
      .map((row) => [row.Case, facets(row).authority, facets(row).phase, facets(row).check]);
    expect(writing).toEqual([
      ["first run", "request", "draft", "draft"],
      ["update", "explicit update", "draft", "draft"],
      ["approved", "replacement yes", "draft", "draft"],
      ["cleanup", "cleanup yes", "clean", "clean"],
    ]);
  });

  test("happy: a first run saves its draft, waits for the runner's check, and cleans up its own unchanged draft on a fresh yes, then checks it clean", () => {
    const signOff = (phase: string, result: string): string => signOffRows(SKILL).find((row) => row.Phase === phase && (row.Result ?? "").startsWith(result))?.Next ?? "";
    for (const context of ["main", "child"] as const) {
      const first = decide(SKILL, { context, target: "absent", request: "create" });
      expect({ name: first.name, writes: first.got.writes, phase: first.got.phase, check: first.got.check, next: first.got.next }).toEqual({ name: "first run", writes: 1, phase: "draft", check: "draft", next: SIGN_OFF });
      // The run cannot check itself: the runner checks the saved draft, and only its pass leads to the cleanup prompt.
      expect(signOff("draft", "not run")).toBe("run the `draft` command and return its phase, exit, and lines to this run; no cleanup prompt");
      expect(signOff("draft", "pass, every gap")).toBe("the removals and the cleanup prompt");
      // On the owner's fresh yes the target holds the run's own draft, which discovery never saw.
      const resumed: Signals = { context, target: "appeared", saved: true, request: "cleanup", cleanupAnswer: "fresh yes", draftChecked: true };
      const clean = decide(SKILL, resumed);
      expect({ name: clean.name, authority: clean.got.authority, writes: clean.got.writes, phase: clean.got.phase, check: clean.got.check }).toEqual({ name: "cleanup", authority: "cleanup yes", writes: 1, phase: "clean", check: "clean" });
      expect(signOff("clean", "pass")).toBe("none; the run never asks to clean up again");
      // Controls: a changed copy, another answer, or a file that was there before the run's own write.
      expect(decide(SKILL, { ...resumed, changed: true }).name).toBe("changed original");
      expect(decide(SKILL, { ...resumed, cleanupAnswer: "other" }).name).toBe("cleanup declined");
      expect(decide(SKILL, { context, target: "appeared", request: "create" }).name).toBe("appeared");
    }
  });

  test("happy: the cleanup prompt ends with the owner's words, word for word", () => {
    const lines = promptLines(SKILL);
    const block = lines.slice(lines.indexOf("```markdown") + 1, lines.indexOf("```", lines.indexOf("```markdown") + 1));
    expect(block.at(-1)).toBe(PROMPT);
    expect(block[0]).toStartWith("Cleanup removes: `## Open questions`, every `(open question <n>)` pointer, and the `Product documents:` list.");
  });
});

/* ── blocked transitions ───────────────────────────────────────────────────── */

describe("validate-overview: blocked transitions", () => {
  const cases: readonly (readonly [string, string, string, string[]])[] = [
    ["cleanup on a yes that is not fresh", "| the owner's fresh plain yes to the cleanup prompt |", "| the owner's yes |", ["cleanup: authority is unknown (the owner's yes), not cleanup yes"]],
    ["cleanup on stale assent", "| cleanup | The owner's fresh plain yes to the cleanup prompt, for", "| cleanup | Any yes the owner gave earlier, for", ["cleanup: the When does not require fresh plain yes to the cleanup prompt"]],
    ["cleanup of an unchecked draft", "for a saved draft that passed the `draft` check with every gap", "for a saved draft with every gap", ["cleanup: the When does not require passed the `draft` check"]],
    [
      "a cleanup prompt after a draft check that did not run",
      "| draft | not run | draft saved; not checked | run the `draft` command and return its phase, exit, and lines to this run; no cleanup prompt |",
      "| draft | not run | draft saved; not checked | the removals and the cleanup prompt |",
      ["Check and sign-off: the cleanup prompt follows draft pass, every gap answered or deferred, and the run may ask | draft not run", "Check and sign-off: draft not run does not hold back the cleanup prompt"],
    ],
    ["a failed draft check counted as checked", "| draft | fail | draft saved; the check failed |", "| draft | fail | checked draft |", ["Check and sign-off: draft fail counts as checked"]],
    [
      "a replacement of an unrecognized guide",
      "is a shell, or holds a date that is not real | none | none | none | none |",
      "is a shell, or holds a date that is not real | the owner's explicit request to update | the notice, before the write | replace `docs/product-overview.md` once, as a draft | full read-back, then the `draft` check |",
      ["unrecognized: authority is explicit update, not none", "unrecognized: notice is before the write, not none", "unrecognized: writes is 1, not 0", `unrecognized: target is ${TARGET}, not none`, "unrecognized: phase is draft, not none", "unrecognized: check is draft, not none"],
    ],
    ["a write with no model ID", "the author or place of earlier material, the writer's model ID, or the creation date, and the run may not ask", "the author or place of earlier material, or the creation date, and the run may not ask", ["missing answer: the When does not require the writer's model ID"]],
    ["questions capped at five, leaving a sixth gap unanswered", "with no limit on their number. Wait", "at most five of them. Wait", ["Workflow: step 11 does not ask every gap, one at a time, with no limit", "Skill: a cap on the questions: 11. Ask about the gaps when the run may ask: one question at"]],
    [
      "cleanup with a sixth gap unanswered",
      "with every gap answered or deferred, and the copy",
      "with the five most important gaps answered or deferred, and the copy",
      ["cleanup: the When does not require every gap answered or deferred", "Skill: a cap on the questions: | cleanup | The owner's fresh plain yes to the cleanup promp"],
    ],
    ["a retry after a timeout", "| none; no retry |", "| none; retry once after a timeout |", ["read-back mismatch: writes is -1, not 0", "read-back mismatch: the Write does not forbid a retry"]],
    ["a timeout left out of the damage row", "it timed out or it is unknown whether it began", "it is unknown whether it began", ["read-back mismatch: the When does not require timed out"]],
    ["a direct update with no notice", "| the owner's explicit request to update | the notice, before the write |", "| the owner's explicit request to update | none |", ["update: notice is none, not before the write"]],
    ["a replacement question asked again after the owner answered", ", the run may ask, and the owner has not yet answered the replacement question for this copy |", ", and the run may ask |", ["replace question: the When does not require has not yet answered the replacement question"]],
    ["a parent's yes for a create-only collision", "| the owner's plain yes to the replacement question | the notice, with the question |", "| a yes from the parent agent | the notice, with the question |", ["approved: authority is unknown (a yes from the parent agent), not replacement yes"]],
  ];

  test("happy: the shipped skill has none of these breaks", () => {
    expect(decisionDifferences(SKILL)).toEqual([]);
  });

  for (const [name, from, to, expected] of cases) {
    test(`failure: ${name} is reported`, () => {
      expect(decisionDifferences(swap(SKILL, from, to))).toEqual(expected);
    });
  }

  test("failure: an appeared row that reads only the discovery stops a first run before it cleans its own draft", () => {
    const copy = swap(SKILL, "| appeared | No file was at the target at discovery, this run has not written one, and a file is there", "| appeared | No file was at the target at discovery, and one is there");
    const signals: Signals = { context: "child", target: "appeared", saved: true, request: "cleanup", cleanupAnswer: "fresh yes", draftChecked: true };
    expect(decide(SKILL, signals).name).toBe("cleanup");
    expect(decide(copy, signals).name).toBe("appeared");
    expect(decisionDifferences(copy)).toEqual(["appeared: the When does not require this run has not written one"]);
  });

  test("failure: a template with no model ID is reported", () => {
    expect(templateDifferences(swap(SKILL, 'updated-by-model: "<the writer\'s own model ID>"\n', ""))).toEqual(["template: the metadata keys are created-date, updated-date, version"]);
  });

  test("failure: a text row above unsafe output lets an unsafe text request get the guide", () => {
    const rows = SKILL.split("\n");
    const unsafe = rows.find((line) => line.startsWith("| unsafe output |")) ?? "";
    const text = rows.find((line) => line.startsWith("| text |")) ?? "";
    const reordered = swap(SKILL, `${unsafe}\n${text}\n`, `${text}\n${unsafe}\n`);
    const signals: Signals = { context: "main", text: true, unsafe: true, target: "absent", request: "create" };
    expect(decide(SKILL, signals).name).toBe("unsafe output");
    expect(decide(reordered, signals).name).toBe("text");
  });

  test("failure: a question row below the writes lets a delegated run write over a missing model ID", () => {
    const rows = SKILL.split("\n");
    const question = rows.find((line) => line.startsWith("| question |")) ?? "";
    const moved = swap(swap(SKILL, `${question}\n`, ""), "| cleanup declined |", `${question}\n| cleanup declined |`);
    const signals: Signals = { context: "child", target: "recognized", request: "update", noticeDelivered: true, blockingGap: true };
    expect(decide(SKILL, signals).name).toBe("question");
    expect(decide(moved, signals).got.writes).toBe(1);
  });
});

/* ── the worked Kitshelf scenarios ─────────────────────────────────────────── */

const EXAMPLES = readFileSync(join(SKILL_DIR, "examples.md"), "utf8");

const EXAMPLE_ROOT = "/work/kitshelf";
/** The message a blocked borrower meets, word for word from the Kitshelf input. */
const BLOCKED = "Return it before you reserve another";
/** Who hands what to whom, read by hand from the Kitshelf screens and return guidance, as from → what → to. */
const EXCHANGES = ["Borrower → Reservation → Steward queue: Ready for pickup", "Steward queue: Ready for pickup → Reserved kit to hand over → Steward", "Steward → Kit, handed over → Borrower", "Borrower → Returned kit → Steward", "Steward → Kit shows Available → Members"] as const;
const HANDOVER = "Steward → Kit, handed over → Borrower";
/** The owner statements of the 0.1.0 copy in scenario 2, read by hand from its Basis lists, its owner note, and its added paragraph. */
const LEGACY_OWNER = ["Members of one community workshop who need a tool for a single job.", "Stewards are volunteers, so the desk opens only at set hours.", "Nobody keeps a kit for more than two weeks", "We are starting with the wood shop members and will add the metal shop later."] as const;
const EARLIER_OWNER: readonly (readonly string[])[] = [[], LEGACY_OWNER];
/** The claims each scenario's earlier copy made on an `inferred` Basis entry that no input supports, read by hand from
 * the 0.1.0 copy. Each is a gap: the owner settles it, and a claim the owner leaves out reaches no saved copy. */
const LEGACY_INFERRED: readonly (readonly string[])[] = [[], ["Members want the same few kits, so without a rule a few members would hold them all."]];
/** The results a question in a scenario's table may have. */
const RESULTS = ["owner words", "created-date", "deferred", "left out"] as const;
/** Which scenarios replace an earlier copy, and so must show the notice before the save. */
const REPLACES = [false, true] as const;
/** What the sessions of each scenario report, so what each saved copy must say, in the order the copies are saved. */
const METADATA: Record<string, { created: string; updated: string; model: string }> = {
  "Scenario 1 draft": { created: "2026-12-17", updated: "2026-12-17", model: "wren-5-2" },
  "Scenario 2 draft": { created: "2026-12-01", updated: "2026-12-17", model: "kestrel-4-1" },
  "Scenario 2 clean": { created: "2026-12-01", updated: "2026-12-18", model: "kestrel-4-1" },
};
/** Words that make a claim about money. A guide may use one only when its scenario's input does. */
const MONEY = /[€$£]|\b\d+(?:[.,]\d+)?\s*(?:euros?|dollars?|pounds?|cents?)\b|\b(?:fees?|prices?|pricing|priced|subscriptions?|costs?)\b/gi;
const SAVED = /^The saved (draft|clean guide), in full:$/;
const ANSWER = /^The owner's answer to the cleanup prompt(?:, relayed by the parent)?: "(.*)"$/;
const WRITTEN = /^Written: `docs\/product-overview\.md` — (draft|cleanup) saved, (\d+) words\.$/;

type GuidePhase = "draft" | "clean";
type Example = { name: string; prompt: string; with: string };
type Output = { label: string; phase: GuidePhase; text: string };
type Step = { kind: "saved"; phase: GuidePhase; text: string } | { kind: "check"; phase: string; command: string; exit: number; lines: string[] } | { kind: "reply"; lines: string[] } | { kind: "pending"; lines: string[] } | { kind: "answer"; words: string };
type Asked = { question: string; answer: string; result: string };

/** The scenarios of examples.md, each with its Prompt and its With skill branch. */
function examplesOf(examples: string): Example[] {
  return examples
    .split(/^## Prompt$/m)
    .slice(1)
    .map((chunk, i) => {
      const text = `## Prompt${chunk}`;
      return { name: `Scenario ${i + 1}`, prompt: part(text, "Prompt", 2), with: part(text, "With skill", 2) };
    });
}

/** What a With skill branch shows, in order: saved copies, check results, replies, pending blocks, and the owner's cleanup answers. */
function stepsIn(text: string): Step[] {
  const lines = text.split("\n");
  const steps: Step[] = [];
  let before = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const open = /^(`{3,})(\S*)$/.exec(line);
    if (open === null) {
      const answer = ANSWER.exec(line);
      if (answer !== null) steps.push({ kind: "answer", words: answer[1] ?? "" });
      if (line.trim() !== "") before = line;
      continue;
    }
    const end = lines.indexOf(open[1] ?? "", i + 1);
    if (end === -1) throw new Error(`an unclosed fence at line ${i + 1}`);
    const body = lines.slice(i + 1, end);
    const first = body[0] ?? "";
    const saved = SAVED.exec(before);
    if (saved !== null) steps.push({ kind: "saved", phase: saved[1] === "draft" ? "draft" : "clean", text: body.join("\n") });
    else if (first.startsWith("Phase: ")) steps.push({ kind: "check", phase: first.slice(7), command: (body[1] ?? "").replace(/^Command: /, ""), exit: Number((body[2] ?? "").replace(/^Exit: /, "")), lines: body.slice(3) });
    else if (/^(?:Not )?[Ww]ritten: /.test(first)) steps.push({ kind: "reply", lines: body });
    else if (first.startsWith("Paused: ")) steps.push({ kind: "pending", lines: body });
    before = "";
    i = end;
  }
  return steps;
}

/** Every copy the With skill branches save, labelled by scenario and phase. The prompts' inputs are never outputs. */
function outputsOf(examples: string): Output[] {
  return examplesOf(examples).flatMap((example) => stepsIn(example.with).flatMap((step) => (step.kind === "saved" ? [{ label: `${example.name} ${step.phase}`, phase: step.phase, text: step.text }] : [])));
}

/** The questions a scenario asked, from its table. */
function askedIn(example: Example): Asked[] {
  return tableOf(example.with).map((row) => ({ question: row.Question ?? "", answer: row["The owner's answer"] ?? "", result: row.Result ?? "" }));
}

type Graph = { labels: Map<string, string>; decisions: Set<string>; edges: { from: string; label: string; to: string }[] };

/** The nodes and edges of the Mermaid blocks in chapter `title`, in the narrow shape the examples use. */
function graphOf(guide: string, title: string): Graph {
  const graph: Graph = { labels: new Map(), decisions: new Set(), edges: [] };
  if (!guide.split("\n").includes(`## ${title}`)) return graph;
  let inside = false;
  for (const line of part(guide, title, 2).split("\n")) {
    if (line === "```mermaid" || line === "```") {
      inside = line === "```mermaid";
      continue;
    }
    if (!inside) continue;
    for (const node of line.matchAll(/(\w+)(?:\["([^"]*)"\]|\{"([^"]*)"\})/g)) {
      const id = node[1] ?? "";
      if (!graph.labels.has(id)) graph.labels.set(id, node[2] ?? node[3] ?? "");
      if (node[3] !== undefined) graph.decisions.add(id);
    }
    const edge = /^\s*(\w+)(?:\[[^\]]*\]|\{[^}]*\})?\s*-->(?:\|"([^"]*)"\|)?\s*(\w+)/.exec(line);
    if (edge !== null) graph.edges.push({ from: edge[1] ?? "", label: edge[2] ?? "", to: edge[3] ?? "" });
  }
  return graph;
}

const exchangesOf = (graph: Graph): string[] => graph.edges.map((edge) => `${graph.labels.get(edge.from) ?? edge.from} → ${edge.label} → ${graph.labels.get(edge.to) ?? edge.to}`);

/** Returns one line per way the process flow misses the blocked reservation decision or its way back through the check-in. */
function processDifferences(guide: string, label: string): string[] {
  const graph = graphOf(guide, "Process flow");
  const name = (id: string): string => graph.labels.get(id) ?? "";
  const decision = [...graph.decisions].find((id) => graph.edges.some((edge) => edge.from === id && name(edge.to).includes(BLOCKED)));
  if (decision === undefined) return [`${label}: the process flow has no decision with a blocked branch`];
  const differences: string[] = [];
  const branches = graph.edges.filter((edge) => edge.from === decision);
  if (branches.length < 2 || branches.some((edge) => edge.label === "")) differences.push(`${label}: the blocked decision has no second labelled branch`);
  const blocked = branches.find((edge) => name(edge.to).includes(BLOCKED))?.to ?? "";
  const seen = new Set([blocked]);
  const queue = [blocked];
  for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
    for (const edge of graph.edges) {
      if (edge.from === at && !seen.has(edge.to)) {
        seen.add(edge.to);
        queue.push(edge.to);
      }
    }
  }
  if (!seen.has(decision)) differences.push(`${label}: the blocked branch has no route back to its decision`);
  else if (![...seen].some((id) => name(id).includes("Check in"))) differences.push(`${label}: the route back skips the check-in`);
  return differences;
}

/** Returns one line per way the work graph differs from the exchanges the input shows, or repeats a process edge. */
function workDifferences(guide: string, label: string): string[] {
  const shown = exchangesOf(graphOf(guide, "Product work graph"));
  const flow = exchangesOf(graphOf(guide, "Process flow"));
  const differences: string[] = [];
  for (const exchange of EXCHANGES) if (!shown.includes(exchange)) differences.push(`${label}: the work graph lacks ${exchange}`);
  for (const each of shown) if (!(EXCHANGES as readonly string[]).includes(each)) differences.push(`${label}: the work graph shows ${each}, which the input does not`);
  if (flow.length === 0) differences.push(`${label}: the process flow has no edge`);
  for (const each of shown) if (flow.includes(each)) differences.push(`${label}: the work graph repeats the process edge ${each}`);
  return differences;
}

const ownerLines = (guide: string): string[] => guide.split("\n").flatMap((line) => (line.startsWith("Owner: ") ? [line.slice(7)] : []));
const wordsOf = (text: string): number => text.split(/\s+/).filter(Boolean).length;
const metadataValue = (guide: string, key: string): string => new RegExp(`^${key}: "([^"]*)"$`, "m").exec(guide)?.[1] ?? "";

/** The numbered lines under Open questions; none in a clean guide. */
function openQuestions(guide: string): string[] {
  const lines = guide.split("\n");
  const start = lines.indexOf("## Open questions");
  if (start === -1) return [];
  const end = lines.findIndex((line, i) => i > start && line.startsWith("## "));
  return lines.slice(start + 1, end === -1 ? lines.length : end).filter((line) => /^\d+\. /.test(line));
}

/** The entries of the draft's Product documents list. */
function documentsOf(guide: string): string[] {
  const lines = guide.split("\n");
  const start = lines.indexOf("Product documents:");
  return start === -1 ? [] : lines.slice(start + 1).filter((line) => line.startsWith("- "));
}

const excerpt = (line: string): string => (line.length <= 60 ? line : `${line.slice(0, 28)}…${line.slice(-28)}`);

/** Returns one line per way `clean` differs from `draft` beyond what cleanup may remove or refresh. */
function cleanupDifferences(draft: string, clean: string, name: string): string[] {
  const refreshed = (line: string): boolean => /^updated-(?:date|by-model): /.test(line);
  const trim = (lines: string[]): string[] => {
    const copy = [...lines];
    while (copy.at(-1)?.trim() === "") copy.pop();
    return copy;
  };
  const expected: string[] = [];
  let questions = false;
  for (const line of draft.split("\n")) {
    if (line === "Product documents:") break;
    if (line === "## Open questions") questions = true;
    else if (questions && line.startsWith("## ")) questions = false;
    if (!questions && !refreshed(line)) expected.push(line.replace(/ \(open question \d+\)/g, ""));
  }
  const want = trim(expected);
  const got = trim(clean.split("\n").filter((line) => !refreshed(line)));
  const left = [...got];
  const removed: string[] = [];
  for (const line of want) {
    const at = left.indexOf(line);
    if (at === -1) removed.push(line);
    else left.splice(at, 1);
  }
  const differences = [...removed.filter((line) => line.trim() !== "").map((line) => `${name}: cleanup removed "${excerpt(line)}"`), ...left.filter((line) => line.trim() !== "").map((line) => `${name}: cleanup added "${excerpt(line)}"`)];
  if (differences.length === 0 && want.join("\n") !== got.join("\n")) differences.push(`${name}: cleanup moved or dropped blank lines`);
  return differences;
}

/** Returns one line per way a saved copy breaks the checker, the graphs, the owner's words, the money in the input, or the session's metadata. */
function outputDifferences(output: Output, example: Example, owners: readonly string[], deferred: readonly string[]): string[] {
  const { label, text, phase } = output;
  const differences = checkOverview(text, phase).map((problem) => `${label}: ${problem}`);
  if (example.prompt.includes(text)) differences.push(`${label}: the copy is taken from the input`);
  differences.push(...processDifferences(text, label), ...workDifferences(text, label));
  const said = ownerLines(text);
  for (const statement of owners) if (!said.includes(statement)) differences.push(`${label}: no Owner: paragraph holds "${statement.slice(0, 40)}"`);
  if (said.length !== owners.length) differences.push(`${label}: ${said.length} Owner: paragraphs; expected ${owners.length}`);
  const input = example.prompt.toLowerCase();
  const money = new Set([...text.matchAll(MONEY)].map((match) => match[0].toLowerCase()).filter((term) => !input.includes(term)));
  for (const term of money) differences.push(`${label}: a money claim no input supports: ${term}`);
  const meta = METADATA[label];
  if (meta === undefined) differences.push(`${label}: an unexpected saved copy`);
  else {
    for (const [key, want] of [
      ["created-date", meta.created],
      ["updated-date", meta.updated],
      ["updated-by-model", meta.model],
    ] as const) {
      const got = metadataValue(text, key);
      if (got !== want) differences.push(`${label}: ${key} is ${got}, not ${want}`);
    }
  }
  if (phase === "draft") {
    const asked = openQuestions(text).map((line) => /^\d+\. (.*\?) — /.exec(line)?.[1] ?? line);
    if (asked.join("\n") !== deferred.join("\n")) differences.push(`${label}: the open questions are not the deferred questions`);
  }
  return differences;
}

/** What the Kitshelf product intent states about the problem, read by hand from the first scenario's input. */
const PROBLEM_FACTS = ["far fewer kits than members who want them", "access must be fair"] as const;
/** Words that state what would happen in a world the input does not describe. */
const HYPOTHETICAL = /\b(?:would|might|could)\b|\bwithout (?:a|the|any) (?:rule|limit)\b/i;

/** Returns one line per way The problem of a saved copy leaves the input's facts or states a hypothetical the input does
 * not. A claim an earlier copy marked inferred is a gap, so it reaches a new copy only when the input or an answer says it. */
function problemDifferences(output: Output, evidence: string, answers: readonly string[]): string[] {
  const { label, text } = output;
  if (!text.split("\n").includes("## The problem")) return [];
  const problem = part(text, "The problem", 2);
  const differences: string[] = [];
  for (const fact of PROBLEM_FACTS) {
    if (!evidence.includes(fact)) differences.push(`${label}: the input does not state "${fact}"`);
    else if (!problem.includes(fact)) differences.push(`${label}: The problem does not state the input's "${fact}"`);
  }
  for (const sentence of problem.split(/(?<=[.!?])\s+/).filter((each) => HYPOTHETICAL.test(each))) {
    if (!evidence.includes(sentence.trim()) && !answers.some((answer) => answer.includes(sentence.trim()))) differences.push(`${label}: The problem states what no input or answer supports: "${excerpt(sentence.trim())}"`);
  }
  return differences;
}

/** Returns one line per way a reply disagrees with the copy it reports or with the questions asked. */
function replyDifferences(reply: string[], output: Output, draft: string, asked: readonly Asked[], name: string): string[] {
  const kind = output.phase === "draft" ? "draft" : "cleanup";
  const line = (prefix: string): string => reply.find((each) => each.startsWith(prefix)) ?? "";
  const differences: string[] = [];
  if (Number(WRITTEN.exec(reply[0] ?? "")?.[2]) !== wordsOf(output.text)) differences.push(`${name}: a ${kind} reply's word count differs from the guide`);
  const owners = /^- Owner statements: (?:none|(\d+) kept)/.exec(line("- Owner statements:"));
  if (owners === null || Number(owners[1] ?? 0) !== ownerLines(output.text).length) differences.push(`${name}: a ${kind} reply's owner count differs from the guide`);
  const conflicts = /^- Conflicts: (?:none found|(\d+), marked in the guide)$/.exec(line("- Conflicts:"));
  if (conflicts === null || Number(conflicts[1] ?? 0) !== output.text.split("\n").filter((each) => each.startsWith("Conflict: ")).length) differences.push(`${name}: a ${kind} reply's conflict count differs from the guide`);
  const questions = openQuestions(output.text);
  const header = questions.length === 0 ? "- Open questions: none" : `- Open questions: ${questions.length}, each on its own numbered line below`;
  if (line("- Open questions:") !== header || reply.filter((each) => /^\d+\. /.test(each)).join("\n") !== questions.join("\n")) differences.push(`${name}: a ${kind} reply's open questions differ from the guide`);
  const deferred = asked.filter((each) => each.result === "deferred").length;
  if (line("- Asked:") !== `- Asked: ${asked.length} questions, ${asked.length - deferred} answered, ${deferred} deferred`) differences.push(`${name}: a ${kind} reply's question counts differ from the questions asked`);
  const documents = documentsOf(draft).filter((each) => each !== "- none found");
  const read = documents.filter((each) => each.endsWith("— read")).length;
  if (!line("- Product documents:").startsWith(`- Product documents: ${read} checked of ${documents.length} found;`)) differences.push(`${name}: a ${kind} reply's document counts differ from the draft's list`);
  return differences;
}

/** The documented command for `phase`, with the examples' product root in place. */
const commandFor = (phase: string): string => (phase === "draft" ? COMMANDS[0] : COMMANDS[1]).replace("<product-root>", EXAMPLE_ROOT);

/** Returns one line per way the worked scenarios break what this file expects of them. */
function kitshelfDifferences(examples: string): string[] {
  const differences: string[] = [];
  const all = examplesOf(examples);
  if (all.length !== 2) differences.push(`Examples: ${all.length} scenarios; expected 2`);
  const outputs = outputsOf(examples);
  if (!outputs.some((output) => output.phase === "draft")) differences.push("Examples: no saved draft");
  if (!outputs.some((output) => output.phase === "clean")) differences.push("Examples: no saved clean guide");
  all.forEach((example, i) => {
    const { name } = example;
    const asked = askedIn(example);
    for (const each of asked) {
      if (!example.prompt.includes(each.answer)) differences.push(`${name}: the answer to "${each.question.slice(0, 40)}" is not among the inputs`);
      if (!(RESULTS as readonly string[]).includes(each.result)) differences.push(`${name}: an answer with no result`);
    }
    for (const claim of LEGACY_INFERRED[i] ?? []) {
      if (!example.prompt.includes(claim)) differences.push(`${name}: the earlier copy does not make the claim "${excerpt(claim)}"`);
      const settled = asked.find((each) => each.question.includes(`"${claim}"`));
      if (settled === undefined || !["left out", "owner words"].includes(settled.result)) differences.push(`${name}: the inferred claim "${excerpt(claim)}" was settled without the owner`);
      else if (settled.result === "left out" && outputsOf(examples).some((output) => output.label.startsWith(`${name} `) && output.text.toLowerCase().includes(claim.slice(claim.indexOf("without")).replace(/\.$/, "").toLowerCase()))) differences.push(`${name}: a saved copy keeps the inferred claim the owner left out`);
    }
    const owners = [...(EARLIER_OWNER[i] ?? []), ...asked.filter((each) => each.result === "owner words").map((each) => each.answer)];
    for (const statement of owners) if (!example.prompt.includes(statement)) differences.push(`${name}: the owner statement "${statement.slice(0, 40)}" is not in the input`);
    const deferred = asked.filter((each) => each.result === "deferred").map((each) => each.question);
    const steps = stepsIn(example.with);
    let saved: Output | null = null;
    let draft = "";
    let passed = false;
    let prompted = false;
    let yes = false;
    let noticed = false;
    for (const step of steps) {
      if (step.kind === "saved") {
        const output: Output = { label: `${name} ${step.phase}`, phase: step.phase, text: step.text };
        differences.push(...outputDifferences(output, example, owners, deferred));
        // Both scenarios read the first scenario's repository; the second adds only the earlier copy, which is not evidence.
        differences.push(
          ...problemDifferences(
            output,
            all[0]?.prompt ?? "",
            asked.map((each) => each.answer),
          ),
        );
        if (step.phase === "draft" && REPLACES[i] === true && !noticed) differences.push(`${name}: the draft replaced the earlier copy before the owner saw the notice`);
        if (step.phase === "clean") {
          if (!(prompted && yes)) differences.push(`${name}: the cleanup ran without a fresh yes to the cleanup prompt`);
          differences.push(...cleanupDifferences(draft, step.text, name));
        } else draft = step.text;
        saved = output;
        passed = false;
        prompted = false;
        yes = false;
      } else if (step.kind === "check") {
        if (step.command !== commandFor(step.phase)) differences.push(`${name}: a ${step.phase} check ran another command than the documented one`);
        if (saved?.phase === step.phase && step.exit === 0 && step.lines.includes(`validate-overview: ${step.phase}: pass (${TARGET})`)) passed = true;
      } else if (step.kind === "pending") {
        if (step.lines.some((line) => line.startsWith("Notice: this run replaces"))) noticed = true;
      } else if (step.kind === "answer") {
        if (!prompted) differences.push(`${name}: an answer to a cleanup prompt nobody asked`);
        if (!example.prompt.includes(`To the cleanup prompt: ${step.words}`)) differences.push(`${name}: the cleanup answer is not among the inputs`);
        yes = /^yes\.?$/i.test(step.words);
      } else {
        const written = WRITTEN.exec(step.lines[0] ?? "");
        if (written !== null) {
          if (saved === null || (written[1] === "draft") !== (saved.phase === "draft")) differences.push(`${name}: a reply reports a copy that was not saved`);
          else differences.push(...replyDifferences(step.lines, saved, draft, asked, name));
          const check = /^- Check: (draft|clean) (pass|not run)/.exec(step.lines.find((line) => line.startsWith("- Check:")) ?? "");
          if (check?.[2] === "pass" && !passed) differences.push(`${name}: a reply reports a ${check[1]} pass before the check ran`);
          if (check?.[2] === "not run" && step.lines.at(-1) !== commandFor(check[1] ?? "")) differences.push(`${name}: a reply that waits for a ${check[1]} check does not end with its command`);
        }
        if (step.lines.at(-1) === PROMPT) {
          if (!(saved?.phase === "draft" && passed)) differences.push(`${name}: the cleanup prompt comes before the draft check passed`);
          prompted = true;
          yes = false;
        }
      }
    }
    if (saved !== null && !passed) differences.push(`${name}: the last saved copy was never checked`);
  });
  return [...new Set(differences)];
}

/** Replaces occurrence `nth`, counted from 0, of `from`; throws unless the text holds exactly `count` of them, so each case edits the copy it names. */
function swapAt(text: string, from: string, to: string, nth: number, count: number): string {
  const at: number[] = [];
  for (let i = text.indexOf(from); i !== -1; i = text.indexOf(from, i + 1)) at.push(i);
  const start = at[nth];
  if (at.length !== count || start === undefined) throw new Error(`${at.length} occurrences, not ${count}: ${from.slice(0, 60)}`);
  return text.slice(0, start) + to + text.slice(start + from.length);
}

describe("validate-overview: Kitshelf outputs", () => {
  const outputs = outputsOf(EXAMPLES);
  const steps = examplesOf(EXAMPLES).flatMap((example) => stepsIn(example.with));

  test("happy: the scenarios save drafts and a clean guide, in order, and none of them is the 0.1.0 input", () => {
    expect(outputs.filter((output) => output.phase === "draft").length).toBeGreaterThan(0);
    expect(outputs.filter((output) => output.phase === "clean").length).toBeGreaterThan(0);
    expect(outputs.map((output) => output.label)).toEqual(Object.keys(METADATA));
    const legacy = examplesOf(EXAMPLES)[1]?.prompt ?? "";
    for (const output of outputs) expect(legacy).not.toContain(output.text);
  });

  for (const output of outputs) {
    test(`happy: ${output.label} passes the copied checker as the only target of its own product root, as the example's check result says`, () => {
      const root = productRoot(output.text);
      const result = check([output.phase, "--root", root]);
      expect(result).toEqual({ exit: 0, stdout: `validate-overview: ${output.phase}: pass (${TARGET})\n`, stderr: "" });
      expect(readdirSync(join(root, "docs"))).toEqual(["product-overview.md"]);
      const shown = steps.filter((step) => step.kind === "check" && step.phase === output.phase);
      expect(shown.length).toBeGreaterThan(0);
      for (const step of shown) if (step.kind === "check") expect({ command: step.command, exit: step.exit, lines: step.lines }).toEqual({ command: commandFor(output.phase), exit: 0, lines: [result.stdout.trim()] });
    });
  }

  test("happy: the scenarios have none of the differences this file checks", () => {
    expect(kitshelfDifferences(EXAMPLES)).toEqual([]);
  });

  test("happy: every checked copy blocks a borrower who holds a kit and routes them back through the check-in", () => {
    for (const output of outputs) {
      const graph = graphOf(output.text, "Process flow");
      const decision = [...graph.decisions].map((id) => graph.labels.get(id));
      expect(decision).toEqual(["Does the borrower already have a kit on loan?"]);
      expect(processDifferences(output.text, output.label)).toEqual([]);
    }
  });

  test("happy: every checked copy shows the steward handing the kit to the borrower, in a work graph apart from the process flow", () => {
    for (const output of outputs) {
      expect(exchangesOf(graphOf(output.text, "Product work graph"))).toContain(HANDOVER);
      expect(exchangesOf(graphOf(output.text, "Process flow"))).not.toContain(HANDOVER);
      expect(workDifferences(output.text, output.label)).toEqual([]);
    }
  });

  test("happy: the owner's words stay unchanged in every checked copy, through the update and the cleanup", () => {
    const [first, second] = examplesOf(EXAMPLES);
    const answered = (example: Example | undefined): string[] => (example === undefined ? [] : askedIn(example).flatMap((each) => (each.result === "owner words" ? [each.answer] : [])));
    const owners: Record<string, string[]> = { "Scenario 1": answered(first), "Scenario 2": [...LEGACY_OWNER, ...answered(second)] };
    for (const output of outputs) {
      const want = owners[output.label.replace(/ (?:draft|clean)$/, "")] ?? [];
      expect(want.length).toBeGreaterThan(0);
      expect(ownerLines(output.text).sort()).toEqual([...want].sort());
    }
    const [draft, clean] = outputs.filter((output) => output.label.startsWith("Scenario 2"));
    if (draft === undefined || clean === undefined) throw new Error("scenario 2 saves no draft or no clean guide");
    expect(ownerLines(clean.text)).toEqual(ownerLines(draft.text));
    expect(cleanupDifferences(draft.text, clean.text, "Scenario 2")).toEqual([]);
  });

  test("happy: the 0.1.0 copy stays input: the checker refuses it in both phases", () => {
    const update = examplesOf(EXAMPLES)[1];
    if (update === undefined) throw new Error("examples.md holds no second scenario");
    const lines = update.prompt.split("\n");
    const start = lines.indexOf("````markdown");
    const legacy = lines.slice(start + 1, lines.indexOf("````", start + 1)).join("\n");
    expect(legacy).toStartWith("# Kitshelf: product overview");
    expect(checkOverview(legacy, "draft")).toContain("line 1: metadata: the guide does not open with --- frontmatter");
    expect(checkOverview(legacy, "clean").length).toBeGreaterThan(0);
  });
});

describe("validate-overview: Kitshelf mutations", () => {
  const CHECK_RESULT = '```text\nPhase: draft\nCommand: bun --no-env-file --no-install ./scripts/validate-overview.ts draft --root "/work/kitshelf"\nExit: 0\nvalidate-overview: draft: pass (docs/product-overview.md)\n```\n\n';
  const PROMPT_END = `${PROMPT}\n\`\`\`\n\n`;
  const pointer = (copy: string): string => {
    const clean = outputsOf(copy).find((output) => output.label === "Scenario 2 clean")?.text ?? "";
    return `line ${linesWith(clean, "(open question 3)")[0]}`;
  };
  const cases: readonly (readonly [string, () => string, (copy: string) => string[]])[] = [
    ["a missing exchange", () => swapAt(EXAMPLES, '  steward -->|"Kit shows Available"| members["Members"]\n', "", 0, 3), () => ["Scenario 1 draft: the work graph lacks Steward → Kit shows Available → Members", "Scenario 1: a draft reply's word count differs from the guide"]],
    ["a fabricated fee", () => swapAt(EXAMPLES, "A member borrows at no charge:", "A member pays a loan fee:", 0, 1), () => ["Scenario 1 draft: a money claim no input supports: fee"]],
    [
      "a missing owner note",
      () => swapAt(EXAMPLES, "Owner: Stewards are volunteers, so the desk opens only at set hours.\n\n", "", 1, 2),
      () => [
        'Scenario 2 clean: no Owner: paragraph holds "Stewards are volunteers, so the desk ope"',
        "Scenario 2 clean: 4 Owner: paragraphs; expected 5",
        'Scenario 2: cleanup removed "Owner: Stewards are voluntee…esk opens only at set hours."',
        "Scenario 2: a cleanup reply's word count differs from the guide",
        "Scenario 2: a cleanup reply's owner count differs from the guide",
      ],
    ],
    [
      "a leftover question pointer",
      () => swapAt(EXAMPLES, "is still being decided by the stewards.", "is still being decided by the stewards (open question 3).", 0, 1),
      (copy) => [
        `Scenario 2 clean: ${pointer(copy)}: pointer: a pointer to an open question in a clean guide`,
        'Scenario 2: cleanup removed "The pickup screen shows no t…ing decided by the stewards."',
        'Scenario 2: cleanup added "The pickup screen shows no t… stewards (open question 3)."',
        "Scenario 2: a cleanup reply's word count differs from the guide",
      ],
    ],
    ["a sign-off preceding validation", () => swapAt(swapAt(EXAMPLES, CHECK_RESULT, "", 0, 2), PROMPT_END, `${PROMPT_END}${CHECK_RESULT}`, 0, 2), () => ["Scenario 1: a reply reports a draft pass before the check ran", "Scenario 1: the cleanup prompt comes before the draft check passed"]],
    ["a parent's assent in place of the owner's yes", () => swapAt(EXAMPLES, 'relayed by the parent: "yes"', 'relayed by the parent: "go ahead with everything"', 0, 1), () => ["Scenario 2: the cleanup answer is not among the inputs", "Scenario 2: the cleanup ran without a fresh yes to the cleanup prompt"]],
    [
      "an inferred claim from the 0.1.0 copy carried into the new guides as fact",
      () => EXAMPLES.replaceAll("The workshop has far fewer kits than members who want them. The product intent", "The workshop has far fewer kits than members who want them. Without a rule, the members who ask first would hold the kits and everyone else would wait. The product intent"),
      () => {
        const claim = `The problem states what no input or answer supports: "${excerpt("Without a rule, the members who ask first would hold the kits and everyone else would wait.")}"`;
        return [`Scenario 1 draft: ${claim}`, "Scenario 1: a draft reply's word count differs from the guide", `Scenario 2 draft: ${claim}`, "Scenario 2: a draft reply's word count differs from the guide", `Scenario 2 clean: ${claim}`, "Scenario 2: a cleanup reply's word count differs from the guide"];
      },
    ],
    [
      "a problem chapter that drops the input's fairness rule",
      () => swapAt(EXAMPLES, "The product intent says that this is why access must be fair, and why a borrower holds at most one kit at a time.", "A borrower holds at most one kit at a time.", 0, 3),
      () => ['Scenario 1 draft: The problem does not state the input\'s "access must be fair"', "Scenario 1: a draft reply's word count differs from the guide"],
    ],
    [
      "an inferred claim of the 0.1.0 copy dropped without asking the owner",
      () => swapAt(EXAMPLES, '| The earlier overview says: "Members want the same few kits, so without a rule a few members would hold them all." No source says so. Should the new guide keep that claim? | Leave it out. Nobody has seen that happen. | left out |\n', "", 0, 1),
      () => [
        `Scenario 2: the inferred claim "${excerpt("Members want the same few kits, so without a rule a few members would hold them all.")}" was settled without the owner`,
        "Scenario 2: a draft reply's question counts differ from the questions asked",
        "Scenario 2: a cleanup reply's question counts differ from the questions asked",
      ],
    ],
    [
      "an inferred claim of the 0.1.0 copy kept after the owner left it out",
      () => swapAt(EXAMPLES, "The workshop has far fewer kits than members who want them. The product intent says", "The workshop has far fewer kits than members who want them. Without a rule a few members would hold them all. The product intent says", 1, 3),
      () => [
        "Scenario 2: a saved copy keeps the inferred claim the owner left out",
        'Scenario 2 draft: The problem states what no input or answer supports: "Without a rule a few members would hold them all."',
        "Scenario 2: a draft reply's word count differs from the guide",
        `Scenario 2: cleanup removed "${excerpt("The workshop has far fewer kits than members who want them. Without a rule a few members would hold them all. The product intent says that this is why access must be fair, and why a borrower holds at most one kit at a time.")}"`,
        `Scenario 2: cleanup added "${excerpt("The workshop has far fewer kits than members who want them. The product intent says that this is why access must be fair, and why a borrower holds at most one kit at a time.")}"`,
      ],
    ],
    ["the parent's model ID in the child's draft", () => swapAt(EXAMPLES, 'updated-by-model: "kestrel-4-1"', 'updated-by-model: "heron-3-0"', 0, 2), () => ["Scenario 2 draft: updated-by-model is heron-3-0, not kestrel-4-1"]],
    [
      "a replacement before the notice",
      () => {
        const copy = EXAMPLES.replace(/```markdown\nPaused: the owner must see the notice first\.[\s\S]*?\n```\n\n/, "");
        if (copy === EXAMPLES) throw new Error("no notice block");
        return copy;
      },
      () => ["Scenario 2: the draft replaced the earlier copy before the owner saw the notice"],
    ],
  ];

  test("happy: the shipped examples have none of these breaks", () => {
    expect(kitshelfDifferences(EXAMPLES)).toEqual([]);
  });

  for (const [name, mutate, expected] of cases) {
    test(`failure: ${name} is reported`, () => {
      const copy = mutate();
      expect(copy).not.toBe(EXAMPLES);
      expect(kitshelfDifferences(copy)).toEqual(expected(copy));
    });
  }
});
