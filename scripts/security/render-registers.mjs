#!/usr/bin/env node
// Render the findings register markdown from the JSON master and split the
// register into per-repository copies.
//
// Usage (from the chezburber-security shared repository root):
//   node scripts/security/render-registers.mjs
// Reads:  docs/security/findings-register.json
// Writes: docs/security/findings-register.md
//         repos/<name>/docs/security/findings-register.json
//         repos/<name>/docs/security/findings-register.md
// The JSON file is the source of truth; edit it, then run this script.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const sharedRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const masterPath = path.join(sharedRoot, 'docs/security/findings-register.json');
const master = JSON.parse(fs.readFileSync(masterPath, 'utf8'));
const findings = master.findings || [];

function esc(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function render(findingsList, { repository = 'All repositories', version = '', generated = master.generated } = {}) {
  const counts = {};
  for (const f of findingsList) {
    const sev = String(f.severity || 'unknown').toLowerCase();
    counts[sev] = (counts[sev] || 0) + 1;
  }
  const sevLine = ['critical', 'high', 'medium', 'low', 'info']
    .filter((s) => counts[s])
    .map((s) => `${counts[s]} ${s}`)
    .join(', ') || 'none';
  const lines = [
    `# Security findings register — ${repository}${version ? ` ${version}` : ''}`,
    '',
    `Generated: ${generated}. Source of truth: \`docs/security/findings-register.json\` in the shared`,
    '`chezburber-security` repository (rendered per repository by `scripts/security/render-registers.mjs`).',
    '',
    `Open + closed findings: ${findingsList.length} (${sevLine}).`,
    '',
    'Rules: reports contain only code locations and synthetic data. Credentials, tokens, personal',
    'data and household data are redacted. A false positive needs evidence. A legitimate finding is',
    'never suppressed to pass a check; fix it, or record an approved risk assessment under',
    '`docs/security/risk-assessments/` for a release-gate exception.',
    '',
    '| ID | Severity | Tool | Location | Title | Status | Remediation | Verification result |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const f of findingsList) {
    const evidence = f.evidence ? `<br>Evidence: ${esc(f.evidence)}` : '';
    lines.push(
      `| ${esc(f.id)} | ${esc(f.severity)} | ${esc(f.tool)} | ${esc(f.location)} | ${esc(f.title)} | ${esc(f.status)} | ${esc(f.remediation)}${evidence} | ${esc(f.verification)} |`,
    );
  }
  lines.push('');
  lines.push('Automated scanning and this register are not an independent third-party security certification.');
  lines.push('');
  return lines.join('\n');
}

fs.writeFileSync(path.join(sharedRoot, 'docs/security/findings-register.md'), render(findings));

const repos = [...new Set(findings.map((f) => f.repository))];
for (const repo of repos) {
  const repoDir = path.join(sharedRoot, 'repos', repo, 'docs/security');
  if (!fs.existsSync(repoDir)) continue;
  const subset = findings.filter((f) => f.repository === repo);
  const version = subset[0]?.version || '';
  const payload = {
    schema: 1,
    repository: repo,
    version,
    generated: master.generated,
    rules: master.rules,
    findings: subset,
  };
  fs.writeFileSync(path.join(repoDir, 'findings-register.json'), JSON.stringify(payload, null, 2) + '\n');
  fs.writeFileSync(path.join(repoDir, 'findings-register.md'), render(subset, { repository: repo, version }));
  console.log(`rendered register for ${repo}: ${subset.length} findings`);
}
console.log(`rendered central register: ${findings.length} findings across ${repos.length} repositories`);
