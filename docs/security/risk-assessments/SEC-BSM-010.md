# Risk assessment for release-gate exception — SEC-BSM-010

> Draft. This file is not an approval. To approve it, the studio owner or a
> named delegate must set `Status: approved`, `Approved-by` (name and role),
> `Approved-on` (YYYY-MM-DD) and `Expires` (a future YYYY-MM-DD, at most 90 days
> after approval). The release gate accepts the exception only then.

- **Finding ID:** SEC-BSM-010
- **Repository / version:** backseat-movies / 1.0.17-preview
- **Status:** draft
- **Approved-by:** pending
- **Approved-on:** pending
- **Expires:** pending

## Finding summary

OSV-Scanner 2.8.0 reports GHSA-rwwr-mcmf-whxp / CVE-2026-124078 (CWE-674,
uncontrolled resource consumption, CVSS 8.7, fixed in plist 5.0.1) for
`plist` in `desktop/package-lock.json`:

- `plist@3.1.0` under `app-builder-lib@27.0.0-alpha.18`
- `plist@3.1.1` under `@electron/osx-sign@2.7.2`
- `plist@3.1.1` under `@electron/universal@3.0.6`

All three are development-only transitive dependencies of the electron-builder
packaging toolchain in `desktop/`. The finding appeared after the
electron-builder 27.0.0-alpha.18 and node-gyp 13.2.0 upgrade that fixed
SEC-BSM-001..003.

## Verified or false positive?

Verified by OSV-Scanner 2.8.0 on 2026-12-21 against the OSV database. The
advisory applies to plist versions before 5.0.1, and the lockfile resolves
3.1.0 and 3.1.1. This is not a false positive.

A direct override to `plist@5.2.2` was tested and rejected: it breaks the
build with `SyntaxError: The requested module 'plist' does not provide an
export named 'default'`. @electron/osx-sign and @electron/universal use
`import plist from 'plist'`, but plist 5 and 6 are ESM packages with named
exports only. The latest published @electron/osx-sign (2.7.2) and
@electron/universal (3.0.6) still declare `plist ^3`.

## Exploitability and exposure

- **Not in the released app.** `desktop/scripts/stage.mjs` copies only
  `server/`, `web/`, listed desktop files, `Assets/` and `ws` into
  `desktop/app/`. The staged package depends only on `ws@8.23.4` (confirmed in
  the Linux `--linux dir` build). plist and electron-builder are not shipped.
- **Build-time only.** plist is used by the packaging toolchain for Apple
  property-list files (for example macOS `Info.plist`, entitlements and
  universal-binary merging). Reaching the vulnerable parser needs a build run
  of `npm ci`/`npm run dist` in `desktop/`.
- **Trusted inputs.** The plist files parsed during a build come from the
  repository and electron-builder itself, not from network clients, LAN users,
  imported media or other untrusted runtime data. An attacker would need to
  control repository content or the build environment first.
- **Impact if triggered.** Uncontrolled resource consumption (CPU/memory) in
  the build process, which can stall or crash the packaging job. No runtime
  privilege or user data is exposed.

## Compensating controls

- Dev-only dependency; absent from the shipped desktop app, server, Android
  and Tizen artifacts.
- The build uses a committed lockfile and pinned versions (`electron-builder`
  27.0.0-alpha.18, override `node-gyp` 13.2.0).
- No untrusted plist input path: builds run on maintainer machines or CI from
  repository-controlled files.
- Dependabot is configured for `desktop/` npm updates; OSV-Scanner runs in the
  Security workflow and reports this finding openly (not suppressed).
- The exception is time-limited by the `Expires` date and must be re-reviewed.

## Residual risk and decision

Residual likelihood is low: the vulnerable code is only in the development
packaging toolchain, it is not shipped, and the build parses trusted
repository files. Residual impact is limited to build-time resource
consumption or a failed packaging job. The fix is owned upstream: update
`@electron/osx-sign`, `@electron/universal` and `app-builder-lib` when they
support plist 5 or later (or ship a compatible import), then remove this
finding. Track electron-builder 27 stable at the same time.

Decision requested from the approver: accept this residual risk for
backseat-movies 1.0.17-preview for a limited period (suggested expiry: 90 days
after approval) while waiting for the upstream plist update, or keep the
release gate blocked. This draft does not approve the risk and does not close
the finding.

## Verification after the fix

When an upstream release removes plist 3.x from `desktop/package-lock.json`:
run `npm ci` and `npm run stage` in `desktop/`, build the Linux package with
`electron-builder --linux dir --config electron-builder.yml`, run `npm test`
and a full `bash scripts/security/run-osv.sh` scan, then record the commands
and results in the findings register `verification` field and set
SEC-BSM-010 status to `fixed`.
