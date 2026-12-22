# Risk assessment for release-gate exception

> Copy this file to `docs/security/risk-assessments/<FINDING-ID>.md`, fill in
> every field, and get a written approval from the studio owner or a named
> delegate. The release gate accepts an exception only when `Status: approved`,
> `Approved-by`, `Approved-on` and a future `Expires` date are present. An
> exception is for one finding and one release line. It does not close the
> finding. Never use an exception because a check is inconvenient.

- **Finding ID:** SEC-XXX-000
- **Repository / version:** (repo) / (version or release tag)
- **Status:** draft
- **Approved-by:** (name and role — write "pending" until approved)
- **Approved-on:** YYYY-MM-DD
- **Expires:** YYYY-MM-DD (must be a future date; re-review before it passes)

## Finding summary

What the tool found and where. Include the tool name, rule and location. Do
not paste credentials, personal data or household data.

## Verified or false positive?

State whether the finding is verified (reproduced or confirmed by reading the
code) or a candidate false positive. Attach the evidence.

## Exploitability and exposure

How an attacker could reach the affected code or component. Is the component
shipped in the release, or is it a development/build-only dependency? What
data or privilege could be reached? Use synthetic examples only.

## Compensating controls

What reduces the risk today. Examples: feature is off by default, bind to
loopback only, no untrusted input path, restricted to local network, runtime
use not reachable from the shipped entry point, monitoring.

## Residual risk and decision

Residual likelihood and impact after compensating controls. Explain why
shipping with this residual risk is acceptable for this release, what the
remediation plan is, and when the fix is expected.

## Verification after the fix

When the finding is fixed, run the regression tests and the security tools
again. Record the commands and the result in the findings register
(`verification` field) and set the finding status to `fixed`.
