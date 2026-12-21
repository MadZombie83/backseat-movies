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
| Release gate (`node scripts/security/release-gate.mjs`) | **BLOCKED** — SEC-BSM-001 (high, tar@7.5.24 in dev-only electron-builder toolchain) is open with no approved risk assessment |
| Tool runs | Gitleaks pass, Semgrep pass (no ERROR-level), OSV-Scanner found 27 entries (1 high, 2 medium groups), Trivy pass, fuzz pass |
| Findings (register) | Critical 0, High 1 open, Medium 2 open, Low 3 open, Fixed 1, False positive 1, Coverage gap 1 low open |
| Not executed | OWASP ZAP baseline (no Docker locally), Trivy image mode (no container image), CI workflows (not pushed) |

## 2. Tool results

All tools were installed from `docs/security/tool-versions.lock` with SHA-256 verification. Reports were redacted.

| Tool | Version | Command | Result | Notes |
| --- | --- | --- | --- | --- |
| Gitleaks | 8.30.1 | `bash scripts/security/run-gitleaks.sh` | PASS | 0 findings in full history (`--all`) and working tree; pre-existing custom scanner `scripts/scan-release.mjs` kept |
| Semgrep CE | 1.190.0 | `bash scripts/security/run-semgrep.sh` | PASS (0 ERROR) | 5 warnings triaged: 1 false positive, 4 low findings (SEC-BSM-005..007, plus fixed SEC-BSM-004 no longer reported) |
| OSV-Scanner | 2.8.0 | `bash scripts/security/run-osv.sh` | FINDINGS | 27 entries in `desktop/package-lock.json`: tar@7.5.24 (22), minimatch 9.0.9/10.2.6 (4), semver 7.7.4 (1). All are dev-only electron-builder toolchain dependencies (SEC-BSM-001..003) |
| Trivy | 0.77.0 | `bash scripts/security/run-trivy.sh` | PASS | Filesystem/config scan: 0 HIGH/CRITICAL, 0 other misconfigurations |
| fast-check fuzz | 5.0.1 | `npm run fuzz` (`tests/fuzz/protocol.fuzz.test.mjs`) | PASS | 4 properties, 300 runs each: protocol parser rejects or accepts arbitrary input with only `MessageError`; valid hello/telemetry accepted |
| OWASP ZAP baseline | 2.17.1 image `sha256:d0fa...` | `run-zap-baseline.sh` / CI job | **NOT RUN** | No Docker engine in the audit environment. CI job added: loopback test server `http://127.0.0.1:8787/` started with `HOST=127.0.0.1 PORT=8787 npm start`; guard refuses non-loopback targets |
| Trivy image | 0.77.0 | `run-trivy.sh --image` | NOT APPLICABLE | Repository has no Dockerfile/compose/OCI image |
| AFL++ | — | — | NOT APPLICABLE | No C/C++ code in this repository |

## 3. Changes made in this setup

- Added `.github/workflows/security.yml` calling the pinned reusable workflows for Gitleaks, Semgrep, OSV-Scanner, Trivy and ZAP baseline, plus the release gate job on tags/manual dispatch.
- Pinned the two mutable action references in `.github/workflows/ci.yml` to full SHAs (SEC-BSM-004, fixed).
- Added `.github/dependabot.yml` (npm root, npm `desktop/`, Gradle `android/`, GitHub Actions) with 7-day cooldown.
- Added `.gitleaks.toml`, `.githooks/pre-commit` (Gitleaks on staged files), `scripts/security/` local toolkit and `docs/security/tool-versions.lock`.
- Added `.gitignore` entries for `.security-tools/` and `security-reports/`.
- Added the fuzz target and the `fuzz` npm script with exact `fast-check@5.0.1`.
- Rewrote `SECURITY.md` to add response-time goal, scope, safe harbor and the certification note.

## 4. Findings and triage

See `docs/security/findings-register.md` (source `findings-register.json`) for the full fields (ID, tool, severity, location, status, remediation, verification).

- **SEC-BSM-001 (high, open):** 22 GHSA entries in tar@7.5.24, CVSS up to 7.2, dev-only electron-builder toolchain. Matches the existing review in `docs/VERIFICATION.md` (18 open Dependabot tar alerts, no patched version in electron-builder 26.18.0 ranges). **Blocks release** until electron-builder allows the patched major versions or an approved risk assessment is stored in `docs/security/risk-assessments/`.
- **SEC-BSM-002/003 (medium, open):** minimatch and semver advisories in the same dev-only toolchain.
- **SEC-BSM-004 (low, fixed):** mutable action tags in `ci.yml`; pinned to SHAs; Semgrep re-run no longer reports the rule. **Cross-agent review of this fix: pending.**
- **SEC-BSM-005..007 (low, open):** ws:// on trusted LAN by design; postMessage listener without origin check; wildcard postMessage target for fixed strings. Fixes recommended; not release blockers.
- **SEC-BSM-008:** exported launcher activity — false positive (MAIN/LAUNCHER intent filter).
- **SEC-BSM-009 (low, open):** OSV coverage gap for Android Gradle dependencies (no Gradle lockfile).

## 5. Exclusions, tool failures and untested areas

- **Tool failures:** none during the local run.
- **Excluded from Semgrep:** `node_modules`, `.git`, `.security-tools`, `security-reports`, `docs/security`, `dist`, `build`, `release`, `.gradle`, files over 2 MB.
- **Semgrep rules:** `p/default` and `p/owasp-top-ten` fetched from the Semgrep registry at run time (engine pinned, rule content not content-pinned). `--metrics=off`, no account or paid rules.
- **Untested:** OWASP ZAP baseline against the running test server (no Docker here); CI workflow execution; Android/Tizen/Windows/Electron binaries; real device/browser behavior; real Plex integration flows.
- **Gitleaks allowlist:** only tooling/report directories and lockfiles are allowlisted; the pre-existing custom scanner has its own reviewed fixture allowlist and stays active.

## 6. Regression and verification

- Unit tests: existing `ci.yml` runs `npm test` (not re-run in this setup; no application code changed).
- Fuzz target: passed (4/4 properties, 300 runs each).
- Local pipeline: `bash scripts/security/run-all.sh` → Gitleaks pass, Semgrep pass, OSV findings, Trivy pass, fuzz pass; exit 1 because of OSV findings.
- Release gate: BLOCKED (SEC-BSM-001).
- After each future fix: run the regression tests and this pipeline again, record the verification result in the findings register, and get a cross-agent review before merge.
