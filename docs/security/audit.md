# Chezburber Studios — Security Pipeline Audit

- **Date:** 2026-12-21
- **Author:** Security pipeline setup (Freebuff agent), for Chezburber Studios
- **Scope:** All five GitHub repositories under `MadZombie83`: `backseat-movies`,
  `Carribrary`, `Dishweaver`, `Family-Command-Center`, `Muzer`
- **Method:** Cloned each repository (default branch, full history), read its
  manifests, build files, CI workflows, security docs and tests. Installed the
  pinned tools from `tooling/tool-versions.lock` with checksum checks and ran
  Gitleaks, Semgrep Community Edition, OSV-Scanner and Trivy against every
  repository. Ran the new property-based fuzz targets. No Docker engine was
  available in the audit environment, so OWASP ZAP was configured but not run.
- **Rule:** Automated scanning is not an independent third-party security
  certification. No live household data was accessed; all scans read source
  code, lockfiles and history only.

## 1. Repository inventory

| Repository | Purpose | Languages | Package managers / build | Deployment targets | Data handled (household data in bold) | Commit audited |
| --- | --- | --- | --- | --- | --- | --- |
| `backseat-movies` | Local companion + browser player for streaming a family's own video files to several screens on a private LAN | JavaScript (Node ESM), Java (Android), HTML/CSS | npm (`package.json`, `package-lock.json`), npm in `desktop/`, Gradle (`android/`) | Local Node server (Windows/Linux/macOS), Electron desktop, Android/Fire APK, Samsung Tizen WGT, Windows NSIS, Linux AppImage | Local media file paths and names, room codes, parent resume tokens, **Plex sign-in tokens and Plex server addresses**, LAN host addresses, device names | `d2f163d` |
| `Carribrary` | Self-hosted library server for physical books with librarian and borrower clients | C# (.NET 10), Kotlin (Android), Swift (iOS), JavaScript, Python, PowerShell | .NET SDK (`HomeLibrary.Server.csproj`, `HomeLibrary.Tray.csproj`, `HomeLibrary.Tests.csproj`), Gradle (`android/`), Python scripts, no JS package manager | Windows EXE, Linux Flatpak, Raspberry Pi ARM64 DEB, Android librarian app (planned), iOS Safari companion, browser/PWA for borrowers; optional Caddy/DuckDNS public sharing | **Library catalog, borrower accounts and names, contact details, loans, holds, reading history, private borrower vault, backups**, TLS keys, DuckDNS tokens, FCC reader sync tokens | `fa67a00` |
| `Dishweaver` | Android cookbook that reads recipes from TikTok/Instagram/Facebook links, screenshots and videos; optional FCC sync | TypeScript/React (web), Java + Kotlin (Android), Python (tooling) | npm (`package-lock.json`, Capacitor), Gradle (`android/`, `tools/speech-probe/`) | Android APK (preview, debug-key signed), PWA/web build | **Saved recipes, imported links and images, device photos/video/audio used for import, FCC pairing address and bearer token**, on-device AI models | `fff611c` |
| `Family-Command-Center` | Self-hosted household organizer: calendar, chores, rewards, groceries, recipes, meals, bills, trips, messages, weather, TV displays | TypeScript (Node/Fastify, React), JavaScript, Python, Java (Android), Bash, BrightScript (Roku) | npm (`family-command-center/package-lock.json`), Android built by scripts (no Gradle), Python helper scripts | Self-hosted Node server, PWA, Android/Google TV APK, Fire tablet APK, Roku ZIP, Tizen widget, Windows EXE, Linux DEB, macOS app, Raspberry Pi image, FCC OS prototype (Debian live image with Caddy) | **Household calendars, chores, rewards, groceries, recipes, meal plans, bills, trips, family messages, profiles, reading progress, weather locations, invite/pairing codes, kiosk device grants, encrypted calendar/weather provider credentials, backups** | `b039ac0` |
| `Muzer` | Local music library cleaner: catalog, duplicates, audio matching, tagging, format conversion, tape/CD/vinyl splitting, safe export and undo | JavaScript (Node ESM), TypeScript/React (web), Electron | npm (`package-lock.json`) | Local Node server (browser UI), single-file Node SEA executables (Linux/Windows), AppImage, Electron desktop tarball, NSIS installers | **Music file paths, tags, catalog SQLite database, history/receipts, backups**, optional lookup text sent to Apple iTunes/Deezer | `13970ec` |

### Household and personal data notes

- **Carribrary** and **Family-Command-Center** hold the most sensitive data:
  borrower accounts and reading records in Carribrary; household member
  profiles, messages, locations, bills and provider credentials in FCC. They
  also exchange reading progress with each other (only current titles, pages
  and finished state; explicit reader consent).
- **Dishweaver** is a client of FCC (pairing token) and can read the phone's
  photos, camera and microphone for recipe import.
- **Muzer** keeps catalog and history files locally and makes outbound catalog
  lookups with song text only.
- **backseat-movies** stores optional Plex tokens and local network details.
- Reports, logs and findings must never contain values from any of these data
  sets. Use synthetic/demo data only.

## 2. Existing security tools and checks

| Repository | Existing workflows / hooks / configs | Existing security tests and checks | Dependency bots | Fuzz targets | Reuse decision |
| --- | --- | --- | --- | --- | --- |
| `backseat-movies` | `.github/workflows/ci.yml` (unit tests + tree leak scan on the recovery branch); `scripts/scan-release.mjs` custom leak scanner for tree, history and release packages, with a documented allowlist and pinned test fixture hashes; `tests/scan-release.test.mjs`; packaging blocks on scan findings | Unit tests incl. Plex auth, session, protocol, scan-release tests; leak scanner fails closed (exit 2 when it cannot run); `npm run scan` | Dependabot alerts already enabled on the repo (27 alerts reviewed 2026-12-20, recorded in `docs/VERIFICATION.md`); no `dependabot.yml` file | None | **Keep and reuse** the custom scanner (it covers release artifacts and media leaks that generic secret scanners do not). Add Gitleaks for standard history/tree/commit secret scanning and a pre-commit hook. Add `dependabot.yml`. Pin existing workflow actions to SHAs. |
| `Carribrary` | No CI workflow, no hooks, no `dependabot.yml`; `SECURITY.md` exists (missing response-time goal, scope, safe harbor and certification note); many Python test scripts and `HomeLibrary.Tests` .NET test runner; `validate_source.py`, packaging scripts | 605 assertions in 2.0.65 native suite (historical), `AccountSecurityAuditTests`, `PrivacyBoundaryTests`, `RegistrationProtectionTests`, `vault-crypto.mjs`, `security-accessibility-ui.mjs` | None configured | None | Add CI security workflow, Gitleaks hook, Trivy config scan, Semgrep CE, OSV-Scanner, Hypothesis fuzz target, `dependabot.yml` (nuget, gradle, github-actions), and complete `SECURITY.md`. Keep existing tests as the regression suite. |
| `Dishweaver` | No CI workflow, no hooks, no `dependabot.yml`; `SECURITY.md` exists (incomplete); npm `overrides` for `tar`, `glob`, `minimatch`, `xcode` (supply-chain pinning); existing security tests `tests/security-validation.test.mjs`, `tests/security-browser.mjs` | Unit tests for URL/pairing validation, storage bounds, backup IDs; browser security checks; JVM unit tests in `android/app/src/test` | None configured (but manual `overrides` show awareness) | None | Add CI security workflow (including unit tests job), Gitleaks hook, Semgrep CE, OSV-Scanner, Trivy, fast-check fuzz target, `dependabot.yml` (npm, gradle, github-actions), complete `SECURITY.md`. Keep existing security tests. |
| `Family-Command-Center` | No CI workflow, no hooks, no `dependabot.yml`; `SECURITY.md` exists (incomplete); `docs/REVIEW_2026-12-13.md` internal review; FCC OS licensing inventory; `.env.example` and `config/fcc.config.example.json` (no secrets) | `tests/security.test.ts` (hardening headers, cookies), `weather-provider-security.test.ts`, `public-access.test.ts`, `public-proxy.test.ts`, `network-connections.test.ts`, `installer`/sync tests | None configured | None | Add CI security workflow (typecheck + unit tests + fuzz), Gitleaks hook with evidence-backed allowlist for licensing inventory false positives, Semgrep CE, OSV-Scanner, Trivy, fast-check fuzz target, `dependabot.yml` (npm, github-actions), complete `SECURITY.md`. |
| `Muzer` | `.github/workflows/ci.yml` (build, smoke, regression, native catalog, studio tests, Playwright); `SECURITY.md` exists (incomplete); no hooks, no `dependabot.yml` | Smoke/regression tests with temp copies of demo audio; strong file-protection tests (symlinks, source change, temp files, undo verification); `npm run licenses:check` | None configured | None | Keep CI tests. Add security workflow, Gitleaks hook, Semgrep CE, OSV-Scanner, Trivy, fast-check fuzz target on file-protection path helpers, `dependabot.yml` (npm, github-actions), complete `SECURITY.md`. Pin existing workflow actions to SHAs. |

### Tools that already covered a need (not duplicated)

- **`backseat-movies` custom leak scanner (`scripts/scan-release.mjs`)** —
  covers release packages, media leaks and history with reviewed fixture
  allowlists. It stays in place and keeps running in packaging and CI. Gitleaks
  adds standard rule coverage and the pre-commit gate; it does not replace the
  release scanner.
- **Existing unit/security tests** in all five repositories — reused as the
  regression suite for the "test suite" required check and for post-fix
  verification. No new test framework was added for existing behavior.
- **Existing Dependabot alerts** on `backseat-movies` — the audit did not
  install a second dependency bot. It added the standard `dependabot.yml` so
  update PRs are configured in a file for every repo.
- **Muzer `licenses:check`** and FCC OS license inventory tooling — license
  compliance stays with those scripts; they were not replaced.

## 3. Tool coverage matrix (after setup)

| Tool (pinned version) | backseat-movies | Carribrary | Dishweaver | Family-Command-Center | Muzer |
| --- | --- | --- | --- | --- | --- |
| Semgrep CE 1.190.0 (free community rules `p/default`, `p/owasp-top-ten`) | CI + local | CI + local | CI + local | CI + local | CI + local |
| Gitleaks 8.30.1 (history + tree + pre-commit) | CI + local + hook | CI + local + hook | CI + local + hook | CI + local + hook | CI + local + hook |
| OSV-Scanner 2.8.0 (lockfiles) | CI + local (npm locks) | CI + local, coverage gap NuGet/Gradle (SEC-CAR-014) | CI + local (npm lock), coverage gap Gradle (SEC-DIS-004) | CI + local (npm lock) | CI + local (npm lock) |
| Trivy 0.77.0 | CI + local config/fs scan; image mode not applicable | CI + local config/fs scan | CI + local config/fs scan | CI + local config/fs scan | CI + local config/fs scan |
| OWASP ZAP 2.17.1 (pinned image digest) | CI baseline (loopback), local script | CI baseline (loopback), local script | CI baseline (loopback, production preview build), local script | CI baseline (loopback), local script | CI baseline (loopback), local script |
| Dependabot (`dependabot.yml` per repo) | npm (`/`, `/desktop`), gradle, github-actions | nuget (server, tray, tests), gradle, github-actions | npm, gradle (android, speech-probe), github-actions | npm (`family-command-center`), github-actions | npm, github-actions |
| Fuzz / property tests | fast-check 5.0.1 — `tests/fuzz/protocol.fuzz.test.mjs` | Hypothesis 6.177.1 — `home-library-native/tests/fuzz/release_version_fuzz.py` | fast-check 5.0.1 — `tests/fuzz/pairing.fuzz.test.mjs` | fast-check 5.0.1 — `tests/fuzz/outbound.fuzz.test.ts` | fast-check 5.0.1 — `tests/fuzz/safety.fuzz.test.mjs` |
| Test suite required check | existing `ci.yml` unit tests | `security.yml` .NET native tests job + existing suites | `security.yml` unit + fuzz job | `security.yml` typecheck + unit + fuzz job | existing `ci.yml` tests |

### Tools not applicable (with reasons)

- **AFL++:** no repository contains C or C++ source (no `.c`, `.cc`, `.cpp`,
  `.h` product code). AFL++ is therefore not installed. If a C/C++ target is
  added, add AFL++ to `tool-versions.lock` with its release tarball SHA-256.
- **Trivy container-image mode:** no repository has a `Dockerfile`,
  `docker-compose` file or OCI image build. Trivy runs filesystem/config
  scanning. `run-trivy.sh --image` and the `image` input of the reusable Trivy
  workflow are ready for the first image.
- **OWASP ZAP active scan:** not run in the audit. The brief allows active
  scanning only against the isolated test environment. No isolated test
  environment exists yet. `run-zap-active.sh` and the reusable
  `reusable-zap-active.yml` workflow (GitHub Environment `isolated-test`,
  `ZAP_ISOLATED_TEST_ENV=1`, guard-checked target) are provided and refuse
  production hosts.

## 4. Pipeline design

- **Shared repository:** `MadZombie83/chezburber-security` holds the canonical
  lock file, the reusable workflows (`reusable-gitleaks.yml`,
  `reusable-semgrep.yml`, `reusable-osv-scanner.yml`, `reusable-trivy.yml`,
  `reusable-zap-baseline.yml`, `reusable-zap-active.yml`), the local toolkit
  (`scripts/security/`), this audit, the central findings register and the
  risk-assessment template. Reusable workflows are called at a full commit SHA.
- **Per repository:** `.github/workflows/security.yml` calls the reusable
  workflows; `.github/dependabot.yml` configures updates; `scripts/security/` is
  a synced copy of the local toolkit; `docs/security/tool-versions.lock` is the
  exact copy of the lock file; `.gitleaks.toml` holds default rules plus
  documented false-positive allowlists; `.githooks/pre-commit` runs Gitleaks on
  staged files; `SECURITY.md` holds the private reporting policy;
  `docs/security/findings-register.{md,json}` and
  `docs/security/assessment-<version>.md` hold findings and the first
  versioned release assessment.
- **Pinning and provenance:** every tool has an exact version, official
  download URL and SHA-256/SHA-512 checksum in
  `docs/security/tool-versions.lock`. `install-tools.sh` verifies the checksum
  and fails closed. ZAP is referenced by tag and manifest-list digest
  (`zaproxy/zap-stable:2.17.1@sha256:d0fa...`). GitHub Actions are pinned to
  full commit SHAs in every workflow. Updates happen by changing one entry in
  the lock file, running `install-tools.sh --clean`, `verify-tools.sh` and
  `run-all.sh`, and recording the change (procedure is written at the top of
  the lock file).
- **Safety:** ZAP targets are checked by `zap-guard.mjs` (loopback only, or the
  isolated test environment marked by `ZAP_ISOLATED_TEST_ENV=1`; production
  host list always wins). Fuzz targets generate synthetic inputs and never read
  real user data. Reports are passed through `redact.mjs` (secrets, tokens,
  emails, user paths, private IPs and MAC addresses).
- **Release gate:** `scripts/security/release-gate.mjs` blocks a release on
  verified unresolved critical/high findings. An exception is accepted only
  with an approved, unexpired `docs/security/risk-assessments/<ID>.md` file
  (`Status: approved`, `Approved-by`, `Approved-on`, `Expires`). A tagged
  release also needs `docs/security/assessment-<version>.md` that states
  automated scanning is not a security certification.
- **Review:** each security fix needs a cross-agent or second-person review
  before merge. The first assessment reports mark the review as pending until
  another reviewer signs off.

## 5. Findings summary (first run, 2026-12-21)

Full details are in `findings-register.md` (central) and in each repository's
`docs/security/findings-register.md`.

| Repository | Critical | High | Medium | Low | False positives | Gate result |
| --- | --- | --- | --- | --- | --- | --- |
| backseat-movies | 0 | 1 open (plist toolchain, SEC-BSM-010) | 0 | 4 open (incl. 1 coverage gap), 4 fixed | 1 | **BLOCKED** (SEC-BSM-010; draft risk assessment, not approved) |
| Carribrary | 0 | 0 | 0 | 6 open (incl. 1 coverage gap) | 5 | PASS |
| Dishweaver | 0 | 1 fixed (plist via Capacitor CLI, SEC-DIS-005) | 1 fixed (semver via Capacitor CLI, SEC-DIS-001) | 1 open (coverage gap) | 2 | PASS |
| Family-Command-Center | 0 | 0 | 1 open (CORS reflection) | 3 open | 6 | PASS |
| Muzer | 0 | 0 | 0 | 0 | 1 | PASS (1 fixed) |

Notes:

- The backseat-movies tar finding SEC-BSM-001 (22 tar advisories in the
  dev-only electron-builder toolchain) was fixed by upgrading electron-builder
  to 27.0.0-alpha.18 with a node-gyp 13.2.0 override; the minimatch
  (SEC-BSM-002) and semver (SEC-BSM-003) findings were fixed by the same
  upgrade. The upgrade surfaced a new high finding, SEC-BSM-010: plist 3.1.0
  and 3.1.1 (GHSA-rwwr-mcmf-whxp, CVSS 8.7) in the same dev-only toolchain.
  A plist 5.2.2 override breaks the electron-builder build (no ESM default
  export), and upstream packages still depend on plist ^3. A draft risk
  assessment is stored at `docs/security/risk-assessments/SEC-BSM-010.md`; it
  needs the owner's approval. The release gate blocks until the finding is
  fixed or an approved risk assessment exists; this audit did not approve one.
- Local `run-all.sh` exits non-zero for backseat-movies because OSV-Scanner
  reports the open high finding SEC-BSM-010 (plist in the dev-only
  electron-builder toolchain). Dishweaver's medium semver finding (SEC-DIS-001)
  and high plist finding (SEC-DIS-005) were fixed with npm overrides for semver
  7.8.6 and plist 5.2.2; re-scan reports no issues. The release gate applies
  the severity rule from the brief: only verified unresolved critical/high
  blocks.

## 6. Known limitations, exclusions and untested areas

- **CI workflows were not executed locally.** See section 8 for the first
  GitHub Actions runs and the follow-up fixes.
- **OWASP ZAP was not executed locally** (no Docker daemon in the audit
  environment). The target guard, pinned image digest and scripts are in place.
  The first CI run verified the Carribrary start command (listener on
  `http://127.0.0.1:5081/` with the temporary data directory). See section 8 for
  the ZAP container networking and report-directory fixes.
- **Semgrep registry rulesets are fetched at run time** (`p/default`,
  `p/owasp-top-ten`). The engine version is pinned, but the registry rule
  content is not content-pinned. Registry outages or rule changes can change
  results between runs. `--metrics=off` and no login/account are used.
- **OSV coverage gaps:** Carribrary NuGet/Gradle and Dishweaver/backseat-movies
  Android Gradle dependencies have no lockfiles, so OSV-Scanner cannot check
  them (SEC-CAR-014, SEC-DIS-004, SEC-BSM-009). Dependabot update PRs cover
  these ecosystems in the meantime.
- **OSV-Scanner, Trivy and Semgrep need network access** (OSV database, Semgrep
  registry). No offline mirror is configured.
- **Semgrep excludes** `node_modules`, `.git`, `.security-tools`,
  `security-reports`, `docs/security` (the findings register itself repeats
  flagged text), `dist`, `build`, `release`, `.gradle`, and files over 2 MB.
  Generated bundles and build outputs are not analyzed.
- **Fuzz targets** are property-based tests with a bounded number of runs
  (default 300 per property, override with `FUZZ_RUNS`); they are not
  coverage-guided fuzzers and do not prove absence of bugs.
- **Android/iOS/Windows/Tizen binaries** are not dynamically tested in this
  pipeline. No device or emulator tests were added.
- **Required status checks** must be selected in GitHub branch protection
  settings (Gitleaks, Semgrep, OSV-Scanner, Trivy, ZAP baseline, test suite)
  after the workflows are pushed. This is a repository setting, not a file.
- **No production data was used anywhere.** No penetration test, third-party
  audit or certification was performed.

## 7. First actions after pushing

1. Create the GitHub repository `MadZombie83/chezburber-security` and push this
   shared repository at the commit SHA used in the caller workflows.
2. Push the five repositories (or open one pull request per repository).
3. Run each `Security` workflow once, fix any start-command or setup issues
   (especially the Carribrary ZAP job), then mark the jobs as required checks.
   Results of the first CI runs are in section 8.
4. Run `bash scripts/security/install-hooks.sh` once in every local checkout.
5. Triage the open medium/low findings, fix SEC-BSM-010 or approve its risk
   assessment in `docs/security/risk-assessments/`, and get a cross-agent
   review for each security fix.

## 8. CI verification (2026-12-21)

The first GitHub Actions `Security` workflow runs on the five pull-request
branches (`security/studio-baseline-v2`) found two categories of problems:

- **ZAP baseline job (all five repositories):** the pinned ZAP container ran on
  the default bridge network, so `127.0.0.1` inside the container could not
  reach the loopback test server, and the container user could not write to the
  `/zap/wrk` mount. `run-zap-baseline.sh` now uses `--network host`, makes the
  report directory writable, treats ZAP exit code 2 (WARN-level only, no FAIL)
  as a pass with the warnings kept in the uploaded reports, and maps other
  failures to a tool error. `redact.mjs` can replace container-owned report
  files through a temporary file.
- **Dishweaver ZAP test server:** the Vite dev server's `server.fs.deny`
  pattern `**/work/**` blocks the GitHub runner workspace path
  `/home/runner/work/...` with HTTP 403. The job now runs `npm run build` and
  scans the production preview (`vite preview`) on `127.0.0.1:5174`.
- **Dishweaver OSV-Scanner:** the medium `semver@7.8.5` advisory (SEC-DIS-001)
  and a new high `plist@3.1.1` advisory published during the run
  (GHSA-rwwr-mcmf-whxp, SEC-DIS-005) were fixed with npm overrides to
  `semver@7.8.6` and `plist@5.2.2`; the lockfile re-scan reports no issues.
- **backseat-movies OSV-Scanner:** the job first failed on the open high
  finding SEC-BSM-001 (tar@7.5.24 in the dev-only electron-builder toolchain).
  electron-builder 27.0.0-alpha.18 with a node-gyp 13.2.0 override fixes tar,
  minimatch and semver, and the Linux packaging build passes. The upgrade
  surfaced a new high finding, SEC-BSM-010 (plist 3.1.0/3.1.1,
  GHSA-rwwr-mcmf-whxp). The OSV job stays red on SEC-BSM-010 until it is
  fixed or an approved risk assessment is recorded; a draft is in
  `docs/security/risk-assessments/SEC-BSM-010.md`.
- **Carribrary ZAP start command:** verified as written; the server listened on
  `http://127.0.0.1:5081/` with the temporary data directory. No port change
  was needed.

