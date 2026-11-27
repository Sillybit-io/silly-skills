/**
 * How OpenCode V2 decides one permission check, for the agent tests. Source:
 * the permissions page of OpenCode's docs at commit 449c128
 * (services/site/src/docs/content/permissions.mdx).
 *
 * - Every agent starts with an ordered base policy. Global rules follow it,
 *   and the agent's own rules come last.
 * - The rules are read in order, and the last rule that matches wins.
 * - A rule matches when its action pattern matches the whole action and its
 *   resource pattern matches the whole resource. In both, `*` is any run of
 *   characters, `/` included, `?` is one character, and every other character
 *   stands for itself. A `shell` pattern ending in ` *` also matches the
 *   command without arguments.
 * - When no rule matches, the answer is `ask`. The base policy's first rule
 *   matches everything, so that happens only for a list read without it.
 */

/** One rule of an OpenCode `permissions` list. The parser's rules also carry a line number. */
export type Rule = { action: string; resource: string; effect: string };

/** The base policy every OpenCode agent starts with, custom agents included. */
export const OPENCODE_BASE_POLICY: readonly Rule[] = [
  { action: "*", resource: "*", effect: "allow" },
  { action: "read", resource: "*.env", effect: "ask" },
  { action: "read", resource: "*.env.*", effect: "ask" },
  { action: "read", resource: "*.env.example", effect: "allow" },
];

/** True when the pattern matches the whole value. */
export function patternMatches(pattern: string, value: string): boolean {
  const source = [...pattern]
    .map((ch) => (ch === "*" ? ".*" : ch === "?" ? "." : ch.replace(/[.+^${}()|[\]\\]/g, "\\$&")))
    .join("");
  return new RegExp(`^${source}$`, "s").test(value);
}

/** True when the rule applies to this action and resource. */
export function ruleMatches(rule: Rule, action: string, resource: string): boolean {
  if (!patternMatches(rule.action, action)) return false;
  if (patternMatches(rule.resource, resource)) return true;
  return action === "shell" && rule.resource.endsWith(" *") && patternMatches(rule.resource.slice(0, -2), resource);
}

/** The last rule of the list that applies, or undefined. */
export function lastMatch(rules: readonly Rule[], action: string, resource: string): Rule | undefined {
  let found: Rule | undefined;
  for (const rule of rules) {
    if (ruleMatches(rule, action, resource)) found = rule;
  }
  return found;
}

/**
 * The effect an agent with these rules gets for one action on one resource:
 * the base policy first, then `earlier`, such as a global grant, then the
 * agent's own rules, in order, with the last match winning.
 */
export function effect(rules: readonly Rule[], action: string, resource: string, earlier: readonly Rule[] = []): string {
  return lastMatch([...OPENCODE_BASE_POLICY, ...earlier, ...rules], action, resource)?.effect ?? "ask";
}
