#!/usr/bin/env node
// Release gate for Chezburber Studios repositories.
//
// Rules (from the studio security brief):
//   * A release is BLOCKED when a verified, unresolved critical or
//     high-severity vulnerability exists in docs/security/findings-register.json.
//   * A documented exception is allowed only when a written risk assessment is
//     approved and stored in the repository under docs/security/risk-assessments/.
//   * A high/critical finding marked "fixed" needs a non-empty verification
//     result. A high/critical "false-positive" needs evidence in the register.
//   * A release needs an assessment report docs/security/assessment-<version>.md
//     when --require-report-for <tag-or-version> is passed.
//   * Medium, low and informational findings are reported but do not block.
//   * Never suppress a finding here. Fix it, document it as a false positive
//     with evidence, or get an approved risk assessment.
//
// Usage:
//   node scripts/security/release-gate.mjs [--register PATH]
//        [--require-report-for v2.0.0] [--json]
// Exit codes: 0 pass, 1 blocked, 2 usage/setup error.

import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
let registerPath = 'docs/security/findings-register.json';
let requireReportFor = '';
let asJson = false;
for (let i = 0; i < args.length; i += 1) {
  const a = args[i];
  if (a === '--register') registerPath = args[++i];
  else if (a === '--require-report-for') requireReportFor = args[++i] || '';
  else if (a === '--json') asJson = true;
  else if (a === '-h' || a === '--help') {
    console.log('usage: release-gate.mjs [--register PATH] [--require-report-for VERSION] [--json]');
    process.exit(0);
  } else {
    console.error(`Unknown option: ${a}`);
    process.exit(2);
  }
}

const cwd = process.cwd();
const fullRegister = path.resolve(cwd, registerPath);
if (!fs.existsSync(fullRegister)) {
  console.error(`RELEASE GATE ERROR: findings register not found at ${registerPath}`);
  process.exit(2);
}
let register;
try {
  register = JSON.parse(fs.readFileSync(fullRegister, 'utf8'));
} catch (error) {
  console.error(`RELEASE GATE ERROR: cannot parse ${registerPath}: ${error.message}`);
  process.exit(2);
}
const findings = Array.isArray(register.findings) ? register.findings : [];
const BLOCKING = new Set(['critical', 'high']);
const today = new Date().toISOString().slice(0, 10);

function parseRiskAssessment(relPath) {
  if (!relPath) return { ok: false, reason: 'no risk assessment path recorded' };
  const p = path.resolve(cwd, relPath);
  if (!p.startsWith(cwd + path.sep)) return { ok: false, reason: 'risk assessment path is outside the repository' };
  if (!fs.existsSync(p)) return { ok: false, reason: `risk assessment file not found: ${relPath}` };
  const text = fs.readFileSync(p, 'utf8');
  // Simple line parser (no dynamic RegExp): matches "Name: value" and
  // markdown variants such as "- **Status:** approved".
  const field = (name) => {
    const want = name.toLowerCase();
    for (const raw of text.split(/\r?\n/)) {
      const idx = raw.indexOf(':');
      if (idx <= 0) continue;
      const key = raw.slice(0, idx).replace(/[^A-Za-z-]/g, '').replace(/^-+|-+$/g, '').toLowerCase();
      if (key !== want) continue;
      return raw.slice(idx + 1).replace(/^[\s*_`-]+/, '').replace(/[\s*_`]+$/, '');
    }
    return '';
  };
  const status = field('Status').toLowerCase();
  const approvedBy = field('Approved-by');
  const approvedOn = field('Approved-on');
  const expires = field('Expires');
  if (status !== 'approved') return { ok: false, reason: `risk assessment status is "${status || 'missing'}", not approved` };
  if (!approvedBy || /^(tbd|pending|todo|)$/i.test(approvedBy)) return { ok: false, reason: 'risk assessment has no named approver' };
  if (!approvedOn) return { ok: false, reason: 'risk assessment has no approval date' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expires)) return { ok: false, reason: 'risk assessment has no expiry date (YYYY-MM-DD)' };
  if (expires < today) return { ok: false, reason: `risk assessment expired on ${expires}` };
  return { ok: true, reason: `approved by ${approvedBy} on ${approvedOn}, expires ${expires}` };
}

const blockers = [];
const warnings = [];
const allowed = [];

for (const finding of findings) {
  const id = finding.id || '(no id)';
  const severity = String(finding.severity || '').toLowerCase();
  const status = String(finding.status || 'open').toLowerCase();
  const verification = String(finding.verification || '').trim();
  const evidence = String(finding.evidence || '').trim();
  const label = `${id} [${severity}] ${finding.title || ''} (${finding.location || 'no location'})`;

  if (!BLOCKING.has(severity)) {
    if (status === 'open') warnings.push(`${id} [${severity}] open: ${finding.title || ''}`);
    continue;
  }
  if (status === 'fixed') {
    if (!verification) blockers.push(`${label}: marked fixed but has no verification result`);
    continue;
  }
  if (status === 'false-positive') {
    if (!evidence) blockers.push(`${label}: marked false-positive but has no evidence`);
    continue;
  }
  if (status === 'accepted-risk') {
    const assessment = parseRiskAssessment(finding.risk_assessment);
    if (assessment.ok) allowed.push(`${label}: exception accepted (${assessment.reason})`);
    else blockers.push(`${label}: accepted-risk exception is not valid (${assessment.reason})`);
    continue;
  }
  // status "open" or anything unknown: try an approved exception, otherwise block.
  const assessment = parseRiskAssessment(finding.risk_assessment);
  if (assessment.ok) allowed.push(`${label}: exception accepted (${assessment.reason})`);
  else blockers.push(`${label}: unresolved ${severity} vulnerability (${assessment.reason})`);
}

let reportOk = true;
let reportNote = '';
if (requireReportFor) {
  const version = requireReportFor.replace(/^v/, '');
  const reportPath = path.join(cwd, 'docs', 'security', `assessment-${version}.md`);
  if (!fs.existsSync(reportPath)) {
    reportOk = false;
    reportNote = `assessment report missing: docs/security/assessment-${version}.md`;
  } else {
    const text = fs.readFileSync(reportPath, 'utf8');
    // Ignore markdown emphasis and code ticks when checking required wording.
    const plain = text.replace(/[*_`]+/g, '');
    if (!/not (an? )?(independent )?(third[- ]party )?(security )?certification/i.test(plain)) {
      reportOk = false;
      reportNote = `assessment report ${path.basename(reportPath)} must state that automated scanning is not an independent security certification`;
    } else if (!plain.includes(version)) {
      reportOk = false;
      reportNote = `assessment report ${path.basename(reportPath)} does not mention version ${version}`;
    } else {
      reportNote = `assessment report present: docs/security/assessment-${version}.md`;
    }
  }
  if (!reportOk) blockers.push(`release report: ${reportNote}`);
}

const result = {
  repository: register.repository || path.basename(cwd),
  version: register.version || '',
  date: today,
  passed: blockers.length === 0,
  findings: findings.length,
  blockers,
  allowedExceptions: allowed,
  warnings,
  report: requireReportFor ? reportNote : 'not required',
};

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`Release gate: ${result.repository} ${result.version}`.trim());
  console.log(`Findings in register: ${findings.length}`);
  for (const line of allowed) console.log(`  ALLOWED EXCEPTION: ${line}`);
  for (const line of warnings) console.log(`  WARNING (not blocking): ${line}`);
  for (const line of blockers) console.log(`  BLOCKER: ${line}`);
  if (requireReportFor) console.log(`  REPORT: ${reportNote}`);
  console.log(result.passed
    ? 'RELEASE GATE: PASS. Automated scanning is not an independent security certification.'
    : 'RELEASE GATE: BLOCKED. Fix the findings or record an approved risk assessment.');
}
process.exit(result.passed ? 0 : 1);
