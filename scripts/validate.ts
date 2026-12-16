#!/usr/bin/env bun
/**
 * Repository entry point for the catalogue validator. It forwards to the
 * catalogue validate module it re-exports: the arguments, the exit status, and
 * every export, so `bun run validate`, the modules that import this entry, and
 * the installer's clone check, which looks for this file beside
 * scripts/agent-install.sh, keep working.
 *
 * Usage: bun run validate [rootDir]    # rootDir defaults to process.cwd()
 */

export * from "./catalogue/validate.ts";

import { main } from "./catalogue/validate.ts";

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)));
}
