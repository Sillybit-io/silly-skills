import { readFileSync } from "node:fs";
import { join } from "node:path";

const builder = join(import.meta.dir, "../../skills/planning/plan-builder");
export const skill = readFileSync(join(builder, "SKILL.md"), "utf8");
const reference = readFileSync(join(builder, "references/model-choice.md"), "utf8");
const parallel = readFileSync(join(builder, "references/parallel.md"), "utf8");

function table(section: string): [string, string][] {
  return reference
    .split(`## ${section}\n`)[1]
    .split("\n## ")[0]
    .split("\n")
    .filter((line) => line.startsWith("| ") && !line.startsWith("| ---"))
    .slice(1)
    .map((line) => {
      const [, condition, action] = line.split("|").map((cell) => cell.trim());
      return [condition, action];
    });
}

export type HostEvent = "started" | "denied" | "unsubmitted" | "timeout" | "lost" | "prompt-failed" | "unverified";

export function launchOutcome(event: HostEvent): string {
  const condition = event === "started" ? "Started, with trusted session identity" : event === "denied" || event === "unsubmitted" ? "Definitive pre-creation denial or known unsubmitted call" : "Timeout, lost reply, post-creation prompt error or unverified denial";
  const action = new Map(table("Prepared launch outcomes")).get(condition);
  if (!action) throw new Error(`Missing host condition: ${condition}`);
  return action;
}

export type Target = "serial" | "slot" | "primary";
type Site = "prepare" | "dispatch" | "recovery" | "retry" | "inline";
type Work = { todo: string; revision: string; attempt: number; target: Target };
type Choice = Work & { source: "owner" | "report" | "setup" | "prior-session"; route: string | null };
export type Context = Work & {
  site: Site;
  host: "opencode" | "other";
  lost?: boolean;
  routing?: boolean;
  ordinary?: boolean;
  refused?: boolean;
  choice?: Choice;
  picker?: string;
  primary?: string;
  catalogue: readonly string[];
};

const scopeMatches = (work: Work, choice: Work): boolean => work.todo === choice.todo && work.revision === choice.revision && work.attempt === choice.attempt && work.target === choice.target;

/** Evaluates shipped rules against synthetic chat and host metadata; no host API. */
export function choose(input: Context, text = skill): string {
  const current = input.choice;
  const scoped = current?.source === "owner" && scopeMatches(input, current);
  const route = scoped ? current.route : null;
  const exact = route !== null && input.catalogue.includes(route) && (input.target === "primary" ? Boolean(input.primary) : input.host === "opencode");
  const policy = table("Before new implementation work");
  const step = (number: number) => new RegExp(`^${number}\\. .*`, "m").exec(text)?.[0] ?? "";
  const resume = text.split("\n").find((line) => line.includes("Before starting any implementation below")) ?? "";
  const guard = {
    prepare: parallel.includes("Apply the [model choice guard]"),
    dispatch: resume.includes("[model choice guard]"),
    recovery: resume.includes("including recovery") && resume.includes("[model choice guard]"),
    retry: step(4).includes("apply the model choice guard again"),
    inline: step(7).includes("apply the model choice guard"),
  }[input.site];
  if (!guard) return "Use disclosed ordinary policy";

  const conditions = new Map<string, boolean>([
    ["Interrupted, compacted or unclear chat, with no current scoped choice", Boolean(input.lost && !scoped)],
    ["Missing, refused, untrusted or stale direction for a routed todo", Boolean(input.routing && !scoped)],
    ["Routed attempt or executor changed, or a requested route cannot be verified", Boolean(route && (!exact || input.refused))],
    ["Current exact choice for a new OpenCode child", Boolean(exact && input.target !== "primary")],
    ["Current exact choice for the primary session, picker not verified", Boolean(exact && input.target === "primary" && input.picker !== route)],
    ["Current exact choice for the primary session, picker verified", Boolean(exact && input.target === "primary" && input.picker === route)],
    ["Current ordinary direction, or an uninterrupted ordinary new build without a routing request", Boolean(input.primary && ((scoped && route === null) || (input.ordinary && !input.lost && !input.routing)))],
    ["Anything else", true],
  ]);
  for (const [condition, action] of policy) {
    if (!conditions.has(condition)) throw new Error(`Unknown routing condition: ${condition}`);
    if (conditions.get(condition)) return action;
  }
  throw new Error("No routing decision");
}
