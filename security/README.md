# Chezburber Studios security standard v1

Run `python3 security/check.py` at the repository root with Python 3.10+,
Git, tar and Docker on Linux. Commit candidate changes first. Only HEAD
is assessed. Never commit real data, signing material or secrets. Trivy
needs advisory database access and OSV may send dependency coordinates
to OSV. Do not use online mode for private inventories without approval.
Gitleaks and Semgrep run without container networking. Docker verifies
the digest at pull time. For updates compare the official release tag with
`docker buildx imagetools inspect IMAGE:VERSION`, review provenance and
confirm the matching GitHub release commit for actions. Review every pin
change independently. Dependabot is GitHub-managed.

## Review and release

1. Protect the default branch, tag creation and security files. Require
   assessment and existing CI. Configure security-release with an independent
   required reviewer, no self-approval and no bypass. Limit publishing to a
   trusted job downstream of release. Until configured, manual publishing
   is outside enforcement. Never publish before both jobs succeed.
2. For every automated or manual finding, retain a private record keyed by
   report ID. Include affected revision, location, severity and rationale,
   impact, owner, remediation, verification evidence and disposition.
   UNKNOWN needs triage. Inspect raw output only locally on a trusted
   machine. Match IDs using the first 24 hex characters of SHA-256 of
   Python json.dumps([tool, rule, path, detail]) as in check.py.
   Never publish raw logs, credentials, personal data or sensitive paths.
3. Reproduce only with synthetic fixtures in a fresh, disposable environment
   with no household volumes, secrets, production connections or external
   egress. ZAP and fuzzing remain untested until such isolation is validated.
   Add a regression test for each fix, run the full app suite and rescan.
   A different agent must inspect the diff, independently verify the fix,
   review exclusions and confirm no finding was hidden.
4. Before tagging, populate review.json with the exact tag, distinct agent
   IDs, regression run reference and passed result. Add sanitized entries
   with id, severity, remediation, verification and status (verified-fixed
   or verified-false-positive). Reviewer must reconcile all earlier reports
   and records with the tagged tree. The script checks structure only.
5. Fail closed on any finding, incomplete scan or missing evidence.
   Never disable rules or ignore findings to obtain a pass. Even an
   approved exception has no automatic bypass in v1. Any proposed exception
   requires a private written impact and likelihood assessment, controls,
   owner, expiry, retest date and explicit release-owner approval for that
   version. Unresolved high or critical issues block by default.
6. Archive the SHA-specific JSON artifact, tag, review.json, regression
   evidence and final job results together before artifact expiry for
   every release. Record interrupted jobs and missing reports as failures.
   Automated checks do not confer independent third-party certification.
