# Security policy

Backseat Movies is a local companion for streaming a family's own video files on
a private local network. It handles local media paths, room codes, parent
resume tokens and optional Plex sign-in tokens. It does not collect accounts or
household records on the internet.

## Report a vulnerability privately

Email **chezburbermerch@gmail.com** with the subject **Backseat Movies security report**.
Do not open a public issue for a suspected vulnerability. Please do not post
exploit details, live credentials, Plex tokens, private room links, media file
lists, or your network addresses publicly.

If a credential was exposed, revoke or rotate it with the relevant service
(Plex, your network) and remove the public post. Deleting a post does not
invalidate a credential or erase copies that others may have made.

## What to include

- The affected version, commit or release filename.
- The affected part: browser player, companion server, Android, Tizen, desktop,
  Windows or Linux package.
- Safe steps to reproduce using **fictional data** and a test library.
- What you think an attacker could do, and what you already tried.
- Your preferred contact name and whether you want credit.

Never send passwords, private signing keys, real Plex tokens, real movie files,
live household network details, or personal records. Use synthetic fixtures.

## Response time goal

Chezburber Studios is a small independent studio. We aim to:

- acknowledge a private report within **3 business days**;
- give an initial assessment (scope, severity, next step) within **10 business days**;
- tell you when a fix or mitigation is planned or released.

These are goals, not guarantees. There is no paid bounty program.

## Scope

In scope: source in this repository, release packages and installers built from
it, the companion server, the browser player, Plex token handling, network
discovery and the release scan tooling.

Out of scope: vulnerabilities in third-party dependencies (report them to the
upstream project; we still welcome a note so we can update), attacks that need
physical access to an unlocked device, denial of service on your own local
network, social engineering, and reports about features that are documented as
outside the preview (see the README boundaries).

## Safe harbor

We support good-faith security research. If you test only against your own
synthetic data and devices, do not access other people's devices or data, do
not destroy data, and give us a reasonable time to fix the issue before public
disclosure, Chezburber Studios will not pursue legal action against you for
that research. This safe harbor does not protect actions that break the law,
violate privacy or harm other users.

## Automated scanning is not a security certification

This repository uses automated tools (Gitleaks, Semgrep Community Edition,
OSV-Scanner, Trivy, OWASP ZAP and property-based fuzzing) in CI, in local
scripts and in a pre-commit hook. Automated scan results help find issues, but
they are **not** an independent third-party security audit, penetration test or
certification. A clean scan does not prove that the software is secure.

See [docs/security/assessment-1.0.17-preview.md](docs/security/assessment-1.0.17-preview.md)
for the current security assessment and [docs/security/findings-register.md](docs/security/findings-register.md)
for open findings. Run the local pipeline with `bash scripts/security/run-all.sh`.
