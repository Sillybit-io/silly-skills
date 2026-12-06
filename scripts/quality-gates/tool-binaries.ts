/**
 * Find the pinned ast-grep and lefthook binaries under node_modules.
 *
 * Both packages ship a Node shim as their `bin` entry, and an install script
 * that this repository never runs. The tests call the platform package's own
 * binary instead, so this module never returns a shim or the `sg` binary.
 * Bun built-ins only.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The repository root: this file lives in scripts/quality-gates/. */
export const REPO_ROOT = join(import.meta.dir, "..", "..");

export type Libc = "gnu" | "musl";

/** The libc of the running Linux host: glibc unless the host shows musl. */
export function hostLibc(): Libc {
  const report = process.report?.getReport?.() as
    | { header?: { glibcVersionRuntime?: string } }
    | undefined;
  if (typeof report?.header?.glibcVersionRuntime === "string") {
    return "gnu";
  }
  try {
    if (readFileSync("/usr/bin/ldd", "utf8").includes("musl")) {
      return "musl";
    }
  } catch {
    // No readable ldd: the ELF interpreter of the running binary decides.
  }
  try {
    const head = readFileSync(process.execPath).subarray(0, 4096).toString("latin1");
    if (head.includes("ld-musl-")) {
      return "musl";
    }
  } catch {
    // Unreadable executable: fall through to glibc.
  }
  return "gnu";
}

/** The ast-grep platform package for a platform, or null when none exists. */
export function astGrepPackage(platform: string, arch: string, libc: Libc): string | null {
  switch (platform) {
    case "darwin":
      return arch === "arm64" || arch === "x64" ? `@ast-grep/cli-darwin-${arch}` : null;
    case "linux":
      return arch === "arm64" || arch === "x64" ? `@ast-grep/cli-linux-${arch}-${libc}` : null;
    case "win32":
      return arch === "arm64" || arch === "ia32" || arch === "x64"
        ? `@ast-grep/cli-win32-${arch}-msvc`
        : null;
    default:
      return null;
  }
}

/** The lefthook platform package for a platform, or null when none exists. */
export function lefthookPackage(platform: string, arch: string): string | null {
  const os = platform === "win32" || platform === "cygwin" ? "windows" : platform;
  const known = ["android", "darwin", "freebsd", "linux", "openbsd", "windows"];
  if (!known.includes(os) || (arch !== "arm64" && arch !== "x64")) {
    return null;
  }
  if (os === "android" && arch !== "arm64") {
    return null;
  }
  return `lefthook-${os}-${arch}`;
}

function binaryPath(root: string, pkg: string | null, file: string, tool: string): string {
  if (pkg === null) {
    throw new Error(`${tool}: no platform package for ${process.platform}-${process.arch}`);
  }
  const path = join(root, "node_modules", pkg, file);
  if (!existsSync(path)) {
    throw new Error(`${tool}: platform package ${pkg} is not installed: ${path} is missing`);
  }
  return path;
}

/** The ast-grep binary of the running platform's package; never the shim or `sg`. */
export function astGrepBin(root: string = REPO_ROOT): string {
  const libc: Libc = process.platform === "linux" ? hostLibc() : "gnu";
  const pkg = astGrepPackage(process.platform, process.arch, libc);
  const file = process.platform === "win32" ? "ast-grep.exe" : "ast-grep";
  return binaryPath(root, pkg, file, "ast-grep");
}

/** The lefthook binary of the running platform's package; never the shim. */
export function lefthookBin(root: string = REPO_ROOT): string {
  const pkg = lefthookPackage(process.platform, process.arch);
  const windows = process.platform === "win32" || process.platform === "cygwin";
  const file = join("bin", windows ? "lefthook.exe" : "lefthook");
  return binaryPath(root, pkg, file, "lefthook");
}
