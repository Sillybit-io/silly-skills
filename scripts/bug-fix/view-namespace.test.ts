/**
 * The protected-view cases in bug-fixer.test.ts and bug-fix-review.test.ts run
 * each command in a user namespace that mounts a tmpfs. On a host that cannot
 * mount there, every view stops before its command runs, and each case fails
 * without saying why. This test makes the same kind of mount and, when the
 * host refuses it, names the cause and the setting that lifts it.
 */
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The sysctl value that lifts Ubuntu's AppArmor restriction on user namespaces. */
const LIFT = "kernel.apparmor_restrict_unprivileged_userns=0";

test("protected view host: a user namespace can mount", () => {
  const dir = mkdtempSync(join(tmpdir(), "view-namespace-"));
  try {
    const run = Bun.spawnSync(["unshare", "-rnm", "sh", "-c", 'mount -t tmpfs tmpfs "$1"', "view-namespace", dir], { stdout: "pipe", stderr: "pipe" });
    const message = [
      "A user namespace cannot mount here, so the protected-view tests cannot run.",
      `On Ubuntu, AppArmor's user-namespace restriction blocks it. The setting ${LIFT} lifts that restriction: sudo sysctl -w ${LIFT}`,
      `unshare -rnm sh -c 'mount -t tmpfs tmpfs ${dir}' exited ${run.exitCode ?? run.signalCode}; its stderr:`,
      run.stderr.toString().trim() || "(empty)",
    ].join("\n");
    expect(run.exitCode, message).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
