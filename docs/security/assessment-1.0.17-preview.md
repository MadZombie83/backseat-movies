# Security assessment — Backseat Movies 1.0.17-preview

- **Version:** 1.0.17-preview
- **Commit tested:** `d2f163d1930ba598b78da2c6e43417f757c68cc7` (default branch `recovery/standalone-foundation`, 2026-12-20)
- **Assessment date:** 2026-12-21
- **Assessment ID:** SEC-ASSESS-BSM-2026-12-21-1
- **Data handled:** local media files and paths, room codes, parent resume tokens, optional Plex tokens and server addresses, LAN host details
- **Important:** Automated scanning is **not** an independent third-party security certification. This report records automated tool results, triage and known gaps only.

## 1. Summary

| Item | Result |
| --- | --- |
| Release gate (`node scripts/security/release-gate.mjs`) | **BLOCKED** — SEC-BSM-010 (high, plist 3.1.0/3.1.1 in dev-only electron-builder toolchain) is open; draft risk assessment awaits owner approval |
| Tool runs | Gitleaks pass, Semgrep pass (no ERROR-level), OSV-Scanner found 2 entries (plist 3.1.0/3.1.1, high; tar, minimatch and semver cleared by the electron-builder upgrade), Trivy pass, fuzz pass |
| Findings (register) | Critical 0, High 1 open (SEC-BSM-010), Medium 0 open, Low 3 open, Fixed 4 (SEC-BSM-001..004), False positive 1, Coverage gap 1 low open |
| Not executed | AppImage, Windows and macOS packaging (only Linux `--linux dir` built), Trivy image mode (no container image) |

## 2. Tool results

All tools were installed from `docs/security/tool-versions.lock` with SHA-256 verification. Reports were redacted.

| Tool | Version | Command | Result | Notes |
| --- | --- | --- | --- | --- |
| Gitleaks | 8.30.1 | `bash scripts/security/run-gitleaks.sh` | PASS | 0 findings in full history (`--all`) and working tree; pre-existing custom scanner `scripts/scan-release.mjs` kept |
| Semgrep CE | 1.190.0 | `bash scripts/security/run-semgrep.sh` | PASS (0 ERROR) | 5 warnings triaged: 1 false positive, 4 low findings (SEC-BSM-005..007, plus fixed SEC-BSM-004 no longer reported) |
| OSV-Scanner | 2.8.0 | `bash scripts/security/run-osv.sh` / direct lockfile scan | FINDINGS | 2 entries in `desktop/package-lock.json`: plist@3.1.0 and plist@3.1.1 (GHSA-rwwr-mcmf-whxp, high). All are dev-only electron-builder toolchain dependencies (SEC-BSM-010). tar, minimatch and semver findings are fixed by the upgrade (SEC-BSM-001..003) |
| Trivy | 0.77.0 | `bash scripts/security/run-trivy.sh` | PASS | Filesystem/config scan: 0 HIGH/CRITICAL, 0 other misconfigurations |
| fast-check fuzz | 5.0.1 | `npm run fuzz` (`tests/fuzz/protocol.fuzz.test.mjs`) | PASS | 4 properties, 300 runs each: protocol parser rejects or accepts arbitrary input with only `MessageError`; valid hello/telemetry accepted |
| OWASP ZAP baseline | 2.17.1 image `sha256:d0fa...` | `run-zap-baseline.sh` / CI job | **NOT RUN** | No Docker engine in the audit environment. CI job added: loopback test server `http://127.0.0.1:8787/` started with `HOST=127.0.0.1 PORT=8787 npm start`; guard refuses non-loopback targets |
| Trivy image | 0.77.0 | `run-trivy.sh --image` | NOT APPLICABLE | Repository has no Dockerfile/compose/OCI image |
| AFL++ | — | — | NOT APPLICABLE | No C/C++ code in this repository |

## 3. Changes made in this setup

- Upgraded `desktop/` `electron-builder` from 26.18.0 to 27.0.0-alpha.18 with npm override `node-gyp` 13.2.0; updated `desktop/electron-builder.yml` for v27 (`files` moved under `fileOptions`; removed `linux.syncDesktopName`). Fixed SEC-BSM-001..003 (tar 8.1.12, minimatch 11.0.21, semver 7.8.6); the upgrade surfaced a new high plist finding, recorded as SEC-BSM-010 with a draft risk assessment.
- Added `.github/workflows/security.yml` calling the pinned reusable workflows for Gitleaks, Semgrep, OSV-Scanner, Trivy and ZAP baseline, plus the release gate job on tags/manual dispatch.
- Pinned the two mutable action references in `.github/workflows/ci.yml` to full SHAs (SEC-BSM-004, fixed).
- Added `.github/dependabot.yml` (npm root, npm `desktop/`, Gradle `android/`, GitHub Actions) with 7-day cooldown.
- Added `.gitleaks.toml`, `.githooks/pre-commit` (Gitleaks on staged files), `scripts/security/` local toolkit and `docs/security/tool-versions.lock`.
- Added `.gitignore` entries for `.security-tools/` and `security-reports/`.
- Added the fuzz target and the `fuzz` npm script with exact `fast-check@5.0.1`.
- Rewrote `SECURITY.md` to add response-time goal, scope, safe harbor and the certification note.

## 4. Findings and triage

See `docs/security/findings-register.md` (source `findings-register.json`) for the full fields (ID, tool, severity, location, status, remediation, verification).

- **SEC-BSM-001 (high, fixed):** 22 GHSA entries in tar@7.5.24, CVSS up to 7.2, dev-only electron-builder toolchain. Upgraded `electron-builder` to 27.0.0-alpha.18 (tar 8.1.12, minimatch 11.0.21, glob 14.0.9) with npm override `node-gyp` 13.2.0 to remove the nested tar 7.5.24. OSV-Scanner 2.8.0 no longer reports tar. `npm test` 37/37 pass; Linux `electron-builder --linux dir` build exit 0 with ws 8.23.4 staged. **Cross-agent review 2026-12-22: PASS** (lockfile resolves tar 8.1.12, minimatch 11.0.21, glob 14.0.9 and node-gyp 13.2.0; v27 config correct; OSV clean of tar; npm test 37/37 in a fresh install; reviewer did not re-run the Linux electron-builder build).
- **SEC-BSM-002/003 (medium, fixed):** minimatch and semver advisories in the same dev-only toolchain; fixed by the same upgrade (minimatch 11.0.21, semver 7.8.6); OSV-Scanner no longer reports them. **Cross-agent review 2026-12-22: PASS** (lockfile has minimatch 11.0.21 and semver 7.8.6 only; OSV-Scanner clean).
- **SEC-BSM-010 (high, open):** plist 3.1.0 (via app-builder-lib) and plist 3.1.1 (via @electron/osx-sign and @electron/universal), GHSA-rwwr-mcmf-whxp / CVE-2026-124078, CVSS 8.7, fixed in plist 5.0.1. Dev-only electron-builder toolchain. A `plist` 5.2.2 override breaks electron-builder: the consumers use `import plist from 'plist'`, but plist 5/6 has no default export. Latest @electron/osx-sign 2.7.2 and @electron/universal 3.0.6 still depend on plist `^3`. **Blocks release** until fixed upstream or an approved risk assessment exists. Draft: `docs/security/risk-assessments/SEC-BSM-010.md` (status `draft`; needs the owner's approval).
- **SEC-BSM-004 (low, fixed):** mutable action tags in `ci.yml`; pinned to SHAs; Semgrep re-run no longer reports the rule. **Cross-agent review 2026-12-22: PASS** (pins match `docs/security/tool-versions.lock` and the upstream v7.0.1 and v7.2.0 tags).
- **SEC-BSM-005..007 (low, open):** ws:// on trusted LAN by design; postMessage listener without origin check; wildcard postMessage target for fixed strings. Fixes recommended; not release blockers.
- **SEC-BSM-008:** exported launcher activity — false positive (MAIN/LAUNCHER intent filter).
- **SEC-BSM-009 (low, open):** OSV coverage gap for Android Gradle dependencies (no Gradle lockfile).

## 5. Exclusions, tool failures and untested areas

- **Tool failures:** none during the local run. The local `scripts/security/run-osv.sh` recursive scan returned "No package sources found" in the audit workspace; the OSV results above come from a direct OSV-Scanner 2.8.0 scan with `-L package-lock.json -L desktop/package-lock.json`.
- **Excluded from Semgrep:** `node_modules`, `.git`, `.security-tools`, `security-reports`, `docs/security`, `dist`, `build`, `release`, `.gradle`, files over 2 MB.
- **Semgrep rules:** `p/default` and `p/owasp-top-ten` fetched from the Semgrep registry at run time (engine pinned, rule content not content-pinned). `--metrics=off`, no account or paid rules.
- **Untested:** OWASP ZAP baseline locally (no Docker; it runs in CI); AppImage, Windows and macOS packaging (only Linux `--linux dir` built); Android/Tizen binaries; real device/browser behavior; real Plex integration flows.
- **Gitleaks allowlist:** only tooling/report directories and lockfiles are allowlisted; the pre-existing custom scanner has its own reviewed fixture allowlist and stays active.

## 6. Regression and verification

- Unit tests: `npm test` 37/37 pass after the electron-builder upgrade (no application code changed).
- Fuzz target: passed (4/4 properties, 300 runs each).
- Local pipeline: Gitleaks pass, Semgrep pass, OSV findings, Trivy pass, fuzz pass; exit 1 because of the open plist finding SEC-BSM-010.
- Desktop packaging after the upgrade: `npm run stage` and `electron-builder --linux dir --config electron-builder.yml` exit 0; staged app uses ws 8.23.4. The `plist` 5.2.2 override test failed with `SyntaxError: The requested module 'plist' does not provide an export named 'default'` and was not kept.
- Release gate: BLOCKED (SEC-BSM-010; draft risk assessment not approved).
- After each future fix: run the regression tests and this pipeline again, record the verification result in the findings register, and get a cross-agent review before merge.
