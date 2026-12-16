#!/usr/bin/env bun
/**
 * Repository entry point for the plan validator. It forwards to the plan-review
 * skill's validate-plan module, which it re-exports. The implementation ships
 * inside that skill so an installed copy works without this repository.
 *
 * Usage: bun run validate-plan <plan> [--review [--resume]] [--root <project>] [--json]
 */

export * from "../skills/planning/plan-review/scripts/validate-plan.ts";

import { main } from "../skills/planning/plan-review/scripts/validate-plan.ts";

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)));
}
