#!/usr/bin/env bun
/**
 * Repository entry point for the catalogue validator. The implementation
 * lives in scripts/catalogue/validate.ts. This file only forwards the
 * arguments, the exit status, and every export, so `bun run validate`, the
 * `./validate.ts` importers, and the installer's clone check, which looks for
 * this file beside scripts/agent-install.sh, keep working.
 *
 * Usage: bun scripts/validate.ts [rootDir]    # rootDir defaults to process.cwd()
 */

export * from "./catalogue/validate.ts";

import { main } from "./catalogue/validate.ts";

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)));
}
