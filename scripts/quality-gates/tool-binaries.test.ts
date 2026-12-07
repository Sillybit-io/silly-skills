/**
 * Tests for scripts/quality-gates/tool-binaries.ts.
 *
 * The binary tests run the pinned binaries this repository installs. The
 * failure tests point the helpers at an empty root, which has no node_modules.
 */

import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import {
  astGrepBin,
  astGrepPackage,
  hostLibc,
  lefthookBin,
  lefthookPackage,
  REPO_ROOT,
} from "./tool-binaries.ts";

const emptyRoot = mkdtempSync(join(tmpdir(), "tool-binaries-"));

afterAll(() => {
  rmSync(emptyRoot, { recursive: true, force: true });
});

function run(bin: string, args: string[]): { exit: number; out: string } {
  // Run outside the repository, so no tool can touch its config or hooks.
  const result = Bun.spawnSync([bin, ...args], { cwd: emptyRoot, stdout: "pipe", stderr: "pipe" });
  return {
    exit: result.exitCode,
    out: `${result.stdout.toString()}${result.stderr.toString()}`,
  };
}

function expectNativeBinary(path: string): void {
  const head = readFileSync(path).subarray(0, 4);
  expect(head.subarray(0, 2).toString("latin1")).not.toBe("#!");
  if (process.platform === "linux") {
    expect(head.toString("latin1")).toBe("\x7fELF");
  }
}

const libc = process.platform === "linux" ? hostLibc() : "gnu";

describe("package names", () => {
  test("ast-grep picks the package for the platform and libc", () => {
    expect(astGrepPackage("linux", "x64", "gnu")).toBe("@ast-grep/cli-linux-x64-gnu");
    expect(astGrepPackage("linux", "x64", "musl")).toBe("@ast-grep/cli-linux-x64-musl");
    expect(astGrepPackage("linux", "arm64", "musl")).toBe("@ast-grep/cli-linux-arm64-musl");
    expect(astGrepPackage("darwin", "arm64", "gnu")).toBe("@ast-grep/cli-darwin-arm64");
    expect(astGrepPackage("win32", "ia32", "gnu")).toBe("@ast-grep/cli-win32-ia32-msvc");
    expect(astGrepPackage("freebsd", "x64", "gnu")).toBeNull();
    expect(astGrepPackage("linux", "riscv64", "gnu")).toBeNull();
  });

  test("lefthook picks the package for the platform", () => {
    expect(lefthookPackage("linux", "x64")).toBe("lefthook-linux-x64");
    expect(lefthookPackage("darwin", "arm64")).toBe("lefthook-darwin-arm64");
    expect(lefthookPackage("win32", "x64")).toBe("lefthook-windows-x64");
    expect(lefthookPackage("openbsd", "arm64")).toBe("lefthook-openbsd-arm64");
    expect(lefthookPackage("android", "x64")).toBeNull();
    expect(lefthookPackage("linux", "ia32")).toBeNull();
  });

  test("the host libc is glibc or musl", () => {
    expect(["gnu", "musl"]).toContain(hostLibc());
  });
});

describe("astGrepBin", () => {
  test("returns the platform package's ast-grep binary, never a shim or sg", () => {
    const bin = astGrepBin();
    const pkg = astGrepPackage(process.platform, process.arch, libc);
    expect(pkg).not.toBeNull();
    expect(dirname(bin)).toBe(join(REPO_ROOT, "node_modules", pkg as string));
    expect(basename(bin)).toMatch(/^ast-grep(\.exe)?$/);
    expectNativeBinary(bin);
  });

  test("the binary prints version 0.51.3", () => {
    const { exit, out } = run(astGrepBin(), ["--version"]);
    expect(exit).toBe(0);
    expect(out).toContain("0.51.3");
  });

  test("throws an error that names the platform package for a root without node_modules", () => {
    const pkg = astGrepPackage(process.platform, process.arch, libc) as string;
    expect(() => astGrepBin(emptyRoot)).toThrow(pkg);
  });
});

describe("lefthookBin", () => {
  test("returns the platform package's lefthook binary, never the shim", () => {
    const bin = lefthookBin();
    const pkg = lefthookPackage(process.platform, process.arch);
    expect(pkg).not.toBeNull();
    expect(dirname(bin)).toBe(join(REPO_ROOT, "node_modules", pkg as string, "bin"));
    expectNativeBinary(bin);
  });

  test("the binary prints version 2.2.4", () => {
    const { exit, out } = run(lefthookBin(), ["version"]);
    expect(exit).toBe(0);
    expect(out.trim()).toBe("2.2.4");
  });

  test("throws an error that names the platform package for a root without node_modules", () => {
    const pkg = lefthookPackage(process.platform, process.arch) as string;
    expect(() => lefthookBin(emptyRoot)).toThrow(pkg);
  });
});
