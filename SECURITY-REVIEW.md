# Dependency security review

This file records the review of each package that the install of `@ast-grep/cli` 0.51.3 and `lefthook` 2.2.4 brings to this host and to the Linux x64 CI runner. It was written on 2026-12-06, before any install.

How the checks ran:

- Each registry archive was downloaded from the registry's `dist.tarball` into its own new, empty directory outside the repository. Its SHA-512 was compared with the registry's `dist.integrity`, and every entry of `dist.signatures` was checked with `openssl dgst -sha256 -verify <key.der> -signature <sig.der> <text file>` over the text `<name>@<version>:<integrity>`. The key came from `https://registry.npmjs.org/-/npm/v1/keys`, matched by `keyid` and not expired. Only after both checks passed was the archive unpacked, into a separate directory. No archive, key, or signature is kept in the repository.
- Nothing from an archive was installed or executed. Install scripts and entry points were read as text. Binaries were inspected with `file` and `strings` only.
- Provenance: the attestation bundle from `https://registry.npmjs.org/-/npm/v1/attestations/<name>@<version>` was read. Its subject SHA-512 was compared with the archive, and the DSSE signature was verified with the public key of the bundle's leaf certificate. Partial: the Fulcio certificate chain and the Rekor inclusion proof were not checked.
- GuardDog 3.2.0 scanned each local archive as `uvx --python 3.12 guarddog@3.2.0 npm scan <archive> --output-format=json --no-sandbox`. Python 3.12 is pinned because the default Python has no `pygit2` wheel. GuardDog's own kernel sandbox needs Landlock, which this host lacks, so each scan ran inside bubblewrap with no network, a read-only root, an empty `/tmp`, and throwaway overlays on uv's cache and tool directories. GuardDog's source rules do not analyse native binaries. Partial for the three platform packages: their binaries were not scanned.
- A GuardDog finding is any entry in the result's `risks` list, and any match of a rule whose name does not start with `capability-`. One finding is accepted under the owner's yes: the `threat-process-hooks` match on the `postinstall` entry, `node postinstall.js`, of `@ast-grep/cli` 0.51.3 and of `lefthook` 2.2.4. Every other result has an empty `risks` list and no match outside the `capability-` rules.
- The advisory query is `bun scripts/quality-gates/osv-query.ts <name> <version>`, which fails closed on any answer other than a clear HTTP 200.
- The review tools' own network use: `uvx` fetches GuardDog and its dependencies from PyPI once, the scans of local archives ran with no network, and the advisory query posts the package name and version to `https://api.osv.dev/v1/query`.

## @ast-grep/cli 0.51.3

Source: npm, `https://registry.npmjs.org/@ast-grep/cli/-/cli-0.51.3.tgz`; repository `https://github.com/ast-grep/ast-grep` (organization, about 16,900 stars, not archived, last push 2026-12-04)

Maintainer: herringtondarkholme, the only npm maintainer and the publisher of this version

Licence: MIT

Integrity: sha512-fjdWDDZcTCiUYt0yrHoZNmCRAP8QHKp++xKSLr0PrMqvk/m3v+543IWVvnJ5IcY9Lp0Z7bKSjP2/APZeypT/1g==

Archive digest: sha512-fjdWDDZcTCiUYt0yrHoZNmCRAP8QHKp++xKSLr0PrMqvk/m3v+543IWVvnJ5IcY9Lp0Z7bKSjP2/APZeypT/1g== (computed over the 2,511-byte archive; equal)

Signature: verified, keyid SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U (2 of 2 signatures print `Verified OK`)

Install scripts: `postinstall` runs `node postinstall.js`. It picks the platform package with `detect-libc`, then hard-links or copies the platform binaries `ast-grep` and `sg` over the package's own `ast-grep` and `sg` shims, through a temporary file and a rename. It reads no environment variable and opens no network connection. Never run here: `trustedDependencies` stays empty and the add uses `--ignore-scripts`.

Entry points: bins `ast-grep` and `sg`, two Node shims. `ast-grep` prints a two-line warning that the install script did not run, resolves the platform binary through `postinstall.js`, and spawns it with the same arguments. `sg` prints a deprecation warning and loads `ast-grep`. No `main`.

Provenance: none: registry digest and signature only (the attestations address answers HTTP 404)

Owner acceptance: yes on 2026-12-06 for @ast-grep/cli 0.51.3

GuardDog: 3.2.0, exit 0, `errors` empty, 5 issues, risk label `suspicious` (5.5). Threat rule `threat-process-hooks` ("LOLBAS usage in install hooks") matched `"postinstall": "node postinstall.js"` at `package/package.json:30`. Capability rules matched the same hook, `fs.rmSync` of the temporary file at `postinstall.js:59`, and `require.resolve` at `postinstall.js:35`, which the rule counts as an outbound request.

Accepted finding: threat-process-hooks, yes on 2026-12-06 for @ast-grep/cli 0.51.3. Reason: the rule reads only the manifest's `postinstall` entry, `node postinstall.js`. That script, read in full, only links the platform binary over the package's shims, and it never runs here: `trustedDependencies` is an empty list and the add ignores scripts.

OSV: clean

History: first published 2022-09-07, 180 versions, all of the last 30 published by herringtondarkholme. Recent releases 0.50.0 on 2026-10-09, 0.51.0 on 2026-10-15, 0.51.1 on 2026-11-02, 0.51.2 on 2026-11-11, and 0.51.3 on 2026-11-16, the current `latest`.

Network: the shims and the install script open no connection. The binary holds no update or telemetry address; its only URLs are documentation links and the rule schema address. Nothing to turn off. Partial: from reading the code and the binary's strings, not a traffic capture.

Verdict: pass

## @ast-grep/cli-linux-x64-gnu 0.51.3

Source: npm, `https://registry.npmjs.org/@ast-grep/cli-linux-x64-gnu/-/cli-linux-x64-gnu-0.51.3.tgz`; repository `https://github.com/ast-grep/ast-grep`

Maintainer: herringtondarkholme, the only npm maintainer and the publisher of this version

Licence: MIT

Integrity: sha512-7mKLyI664ntH+/U/a0KVopsSKxUFwz6YT80FW0kMt5reMoBqeEJdkO3p1Ub1p25Usv2EWHz6FbCxipHO2MZerg==

Archive digest: sha512-7mKLyI664ntH+/U/a0KVopsSKxUFwz6YT80FW0kMt5reMoBqeEJdkO3p1Ub1p25Usv2EWHz6FbCxipHO2MZerg== (computed over the 9,276,351-byte archive; equal)

Signature: verified, keyid SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U (2 of 2 signatures print `Verified OK`)

Install scripts: none

Entry points: no `bin` and no `main`. The package holds two ELF x86-64 executables for glibc: `ast-grep` (56,583,952 bytes) and `sg` (420,792 bytes), a small wrapper that prints a deprecation warning and starts `ast-grep`. Selected by `os` linux, `cpu` x64, `libc` glibc.

Provenance: none: registry digest and signature only (the attestations address answers HTTP 404)

Owner acceptance: yes on 2026-12-06 for @ast-grep/cli-linux-x64-gnu 0.51.3

GuardDog: 3.2.0, exit 0, `errors` empty, 0 issues, risk label `no_risks_detected`. Partial: the native binaries are not analysed by GuardDog's source rules.

OSV: clean

History: first published 2022-09-07, 181 versions, all of the last 30 published by herringtondarkholme, released with `@ast-grep/cli` each time; 0.51.3 on 2026-11-16.

Network: the same binary as above; no update or telemetry address in its strings. Nothing to turn off. Partial: not a traffic capture.

Verdict: pass

## @ast-grep/cli-linux-x64-musl 0.51.3

Source: npm, `https://registry.npmjs.org/@ast-grep/cli-linux-x64-musl/-/cli-linux-x64-musl-0.51.3.tgz`; repository `https://github.com/ast-grep/ast-grep`

Maintainer: herringtondarkholme, the only npm maintainer and the publisher of this version

Licence: MIT

Integrity: sha512-KRr8Kxo7eaDPA1mJUE+kyjYAMOyVrTpKbP/3qUgZmNopNAkkyPaHxjihDsnrMvQzyUr7Q3Z7tLUr09Po+3xS4g==

Archive digest: sha512-KRr8Kxo7eaDPA1mJUE+kyjYAMOyVrTpKbP/3qUgZmNopNAkkyPaHxjihDsnrMvQzyUr7Q3Z7tLUr09Po+3xS4g== (computed over the 9,192,387-byte archive; equal)

Signature: verified, keyid SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U (2 of 2 signatures print `Verified OK`)

Install scripts: none

Entry points: no `bin` and no `main`. The package holds two ELF x86-64 executables for musl: `ast-grep` (56,267,752 bytes) and `sg` (416,136 bytes). Selected by `os` linux, `cpu` x64, `libc` musl; Bun does not filter by libc, so a glibc host gets it too and never runs it.

Provenance: none: registry digest and signature only (the attestations address answers HTTP 404)

Owner acceptance: yes on 2026-12-06 for @ast-grep/cli-linux-x64-musl 0.51.3

GuardDog: 3.2.0, exit 0, `errors` empty, 0 issues, risk label `no_risks_detected`. Partial: the native binaries are not analysed by GuardDog's source rules.

OSV: clean

History: a new package name, first published 2026-11-11 (`0.0.0-stage`, then 0.51.2), 3 versions, all by herringtondarkholme, the same publisher as the main package; 0.51.3 on 2026-11-16. Few versions because the package is new, not because of a maintainer change.

Network: the musl build of the same binary; no update or telemetry address in its strings. Nothing to turn off. Partial: not a traffic capture.

Verdict: pass

## detect-libc 2.1.2

Source: npm, `https://registry.npmjs.org/detect-libc/-/detect-libc-2.1.2.tgz`; repository `https://github.com/lovell/detect-libc` (user account, about 80 stars, not archived)

Maintainer: lovell, the only npm maintainer; this version was published by GitHub Actions as a trusted publisher

Licence: Apache-2.0

Integrity: sha512-Btj2BOOO83o3WyH59e8MgXsxEQVcarkUOpEYrubB0urwnN10yQ364rsiByU11nZlqWYZm05i/of7io4mzihBtQ==

Archive digest: sha512-Btj2BOOO83o3WyH59e8MgXsxEQVcarkUOpEYrubB0urwnN10yQ364rsiByU11nZlqWYZm05i/of7io4mzihBtQ== (computed over the 7,776-byte archive; equal)

Signature: verified, keyid SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U (1 of 1 signature prints `Verified OK`)

Install scripts: none

Entry points: `main` `lib/detect-libc.js`, no `bin`. It reads the ELF interpreter of `/proc/self/exe` and the first 2,048 bytes of `/usr/bin/ldd`, falls back to `process.report` with network details excluded, and last runs `getconf GNU_LIBC_VERSION 2>&1 || true; ldd --version 2>&1 || true` through `child_process.exec`.

Provenance: attested. SLSA v1 and npm publish attestations; the subject SHA-512 equals the archive, and the DSSE signature verifies with the leaf certificate key. Built from `lovell/detect-libc` tag v2.1.2, commit 98928b7d26bd5c50dee12af0e433b47825d84df0, workflow `.github/workflows/ci.yml`, on a GitHub-hosted runner. Partial: the Fulcio chain and the Rekor inclusion proof were not checked.

GuardDog: 3.2.0, exit 0, `errors` empty, 5 issues, risk label `no_risks_detected`. No threat rule matched. Capability rules matched the file read in `lib/filesystem.js`, the `getconf`/`ldd` command in `lib/detect-libc.js`, and a `resolve(` call there that the rule counts as an outbound request; each is the behaviour described above.

OSV: clean

History: first published 2017-07-03, 23 versions. Recent releases 2.0.4 on 2025-04-22, 2.1.0 on 2025-09-14, 2.1.1 on 2025-09-24, and 2.1.2 on 2025-10-05, the current `latest`. Of the last 23, 19 were published by lovell and 4 by the trusted publisher.

Network: none. The code opens no connection, and it sets `excludeNetwork` on the process report. Nothing to turn off.

Verdict: pass

## lefthook 2.2.4

Source: npm, `https://registry.npmjs.org/lefthook/-/lefthook-2.2.4.tgz`; repository `https://github.com/evilmartians/lefthook` (organization, about 9,100 stars, not archived, last push 2026-12-05)

Maintainer: mrexox, the only npm maintainer; this version was published by GitHub Actions as a trusted publisher

Licence: MIT

Integrity: sha512-Pjx/wovnnDq+v8UonkEhxpAeAlfHliPB5upPUi9YSP28lnd8VPtFRAMXsh1YgvRvOv6FIuKyzO9kOymdRNtORA==

Archive digest: sha512-Pjx/wovnnDq+v8UonkEhxpAeAlfHliPB5upPUi9YSP28lnd8VPtFRAMXsh1YgvRvOv6FIuKyzO9kOymdRNtORA== (computed over the 6,248-byte archive; equal)

Signature: verified, keyid SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U (2 of 2 signatures print `Verified OK`)

Install scripts: `postinstall` runs `node postinstall.js`. Unless `CI` is set and `LEFTHOOK` is not, it runs the platform binary's `lefthook install` in `INIT_CWD`, which writes git hook files and creates a `lefthook.yml` when none exists. Never run here: `trustedDependencies` stays empty and the add uses `--ignore-scripts`; hooks are installed only by an explicit command.

Entry points: bin `lefthook` and `main` `bin/index.js`, a Node shim that resolves `lefthook-<platform>-<arch>/bin/lefthook` through `get-exe.js` and spawns it with the same arguments. `schema.json` is the config schema.

Provenance: attested. SLSA v1 and npm publish attestations; the subject SHA-512 equals the archive, and the DSSE signature verifies with the leaf certificate key. Built from `evilmartians/lefthook` tag v2.2.4, commit 179bc8c85f53ceb2cef5c41212e59df74af8980c, workflow `.github/workflows/release.yml`, on a GitHub-hosted runner. Partial: the Fulcio chain and the Rekor inclusion proof were not checked.

GuardDog: 3.2.0, exit 0, `errors` empty, 6 issues, risk label `suspicious` (5.5). Threat rule `threat-process-hooks` ("LOLBAS usage in install hooks") matched `"postinstall": "node postinstall.js"` at `package/package.json:44`. Capability rules matched the same hook, the `spawnSync` in `postinstall.js`, and `require.resolve` in `get-exe.js:17`, which the rule counts as an outbound request.

Accepted finding: threat-process-hooks, yes on 2026-12-06 for lefthook 2.2.4. Reason: the rule reads only the manifest's `postinstall` entry, `node postinstall.js`. That script, read in full, runs `lefthook install` to write git hook files, and it never runs here: `trustedDependencies` is an empty list and the add ignores scripts; hooks are installed only by an explicit command.

OSV: clean

History: first published 2018-11-07, 190 versions; 26 of the last 30 published by the trusted publisher and 4 by mrexox. Recent releases 2.2.2 on 2026-10-13, 2.2.3 on 2026-11-25, 2.2.4 on 2026-11-26, and 2.3.1 on 2026-12-04, the current `latest`; 2.2.4 is pinned on purpose.

Network: the shim and the install script open no connection. The binary fetches only the remote configs that a `remotes:` entry in the config names, as git fetches. This repository's config will have no `remotes:` entry, so nothing is fetched. No telemetry address found. Partial: from reading the code and the binary's strings, not a traffic capture.

Verdict: pass

## lefthook-linux-x64 2.2.4

Source: npm, `https://registry.npmjs.org/lefthook-linux-x64/-/lefthook-linux-x64-2.2.4.tgz`; repository `https://github.com/evilmartians/lefthook`

Maintainer: mrexox, the only npm maintainer; this version was published by GitHub Actions as a trusted publisher

Licence: MIT

Integrity: sha512-SgT8h7s8WUd9Hhl+vm6iLIyzsXue5OV4I72LGHFsnK7lY6wpRZyANx/6fwkjnGmWBtjX4XHCgGpZc9ULF+Jlvg==

Archive digest: sha512-SgT8h7s8WUd9Hhl+vm6iLIyzsXue5OV4I72LGHFsnK7lY6wpRZyANx/6fwkjnGmWBtjX4XHCgGpZc9ULF+Jlvg== (computed over the 5,482,852-byte archive; equal)

Signature: verified, keyid SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U (2 of 2 signatures print `Verified OK`)

Install scripts: none

Entry points: no `bin` and no `main`. The package holds `bin/lefthook`, a statically linked Go ELF x86-64 executable of 13,754,528 bytes, which the `lefthook` shim and the installed hook scripts start. Selected by `os` linux, `cpu` x64.

Provenance: attested. SLSA v1 and npm publish attestations; the subject SHA-512 equals the archive, and the DSSE signature verifies with the leaf certificate key. Built from `evilmartians/lefthook` tag v2.2.4, commit 179bc8c85f53ceb2cef5c41212e59df74af8980c, workflow `.github/workflows/release.yml`, on a GitHub-hosted runner. Partial: the Fulcio chain and the Rekor inclusion proof were not checked.

GuardDog: 3.2.0, exit 0, `errors` empty, 0 issues, risk label `no_risks_detected`. Partial: the native binary is not analysed by GuardDog's source rules.

OSV: clean

History: first published 2022-06-23, 189 versions; 27 of the last 30 published by the trusted publisher and 3 by mrexox. Released with `lefthook` each time; 2.2.4 on 2026-11-26.

Network: the same as `lefthook` above: only `remotes:` config entries, which this repository will not have. No telemetry address found. Partial: not a traffic capture.

Verdict: pass

## Correction, 2026-12-07

The two accepted findings rest on "it never runs here". That did not hold for every install. Bun 1.4.3 ran `lefthook`'s `postinstall` during `bun install --frozen-lockfile` from the existing `bun.lock`, although `package.json` sets `trustedDependencies` to an empty list: it wrote a `prepare-commit-msg` hook into git's hooks directory and a default `lefthook.yml`. A fresh install with no lockfile blocked the script, as expected. `bunfig.toml` now sets `install.ignoreScripts = true`. In a fresh copy of `package.json`, `bun.lock`, and `bunfig.toml`, `bun install --frozen-lockfile` then ran no script and wrote no hook. The tests do not need either script: they call the platform binaries directly.
