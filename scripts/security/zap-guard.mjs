#!/usr/bin/env node
// Safety guard for OWASP ZAP targets.
// ZAP must never scan production. Allowed targets:
//   - loopback hosts (127.0.0.1, localhost, ::1) on any port
//   - a host explicitly marked as the isolated test environment by setting
//     ZAP_ISOLATED_TEST_ENV=1 AND listing the host in ZAP_ISOLATED_TEST_HOSTS
// Every host is checked against ZAP_FORBIDDEN_HOSTS from the lock file
// (suffix match), which always wins.
//
// Usage: node zap-guard.mjs <url> [--active]
// Exit 0 = allowed, 1 = refused (prints reason).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
function findLock() {
  for (const rel of ['docs/security/tool-versions.lock', 'tooling/tool-versions.lock']) {
    const p = path.join(root, rel);
    if (fs.existsSync(p)) return p;
  }
  return null;
}
function lockValues() {
  const lock = findLock();
  const values = {};
  if (!lock) return values;
  for (const line of fs.readFileSync(lock, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) values[m[1]] = m[2];
  }
  return values;
}

const [, , rawUrl, ...flags] = process.argv;
if (!rawUrl) {
  console.error('usage: zap-guard.mjs <url> [--active]');
  process.exit(2);
}
let url;
try {
  url = new URL(rawUrl);
} catch {
  console.error(`REFUSED: not a valid URL: ${rawUrl}`);
  process.exit(1);
}
if (url.protocol !== 'http:' && url.protocol !== 'https:') {
  console.error(`REFUSED: only http:// and https:// targets are allowed (got ${url.protocol})`);
  process.exit(1);
}
if (url.username || url.password) {
  console.error('REFUSED: URLs with embedded credentials are not allowed');
  process.exit(1);
}
const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
const lock = lockValues();
const forbidden = (lock.ZAP_FORBIDDEN_HOSTS || '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);
for (const bad of forbidden) {
  if (host === bad || host.endsWith(`.${bad}`)) {
    console.error(`REFUSED: ${host} matches forbidden production host rule "${bad}". ZAP must never scan production.`);
    process.exit(1);
  }
}
const loopback = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0:0:0:0:0:0:0:1';
const isolatedAllowed = (lock.ZAP_ISOLATED_TEST_HOSTS || '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);
const marked = process.env.ZAP_ISOLATED_TEST_ENV === '1' && isolatedAllowed.includes(host);
if (!loopback && !marked) {
  console.error(
    `REFUSED: ${host} is not loopback. ZAP runs only against a server on this machine ` +
      'or against the isolated test environment (ZAP_ISOLATED_TEST_ENV=1 with a listed host). ' +
      'Never point ZAP at production.'
  );
  process.exit(1);
}
if (flags.includes('--active')) {
  console.error('NOTE: active scan requested. Target passed the isolated-target guard. Use synthetic data only.');
}
console.error(`ALLOWED: ${url.origin} (${flags.includes('--active') ? 'active scan' : 'baseline scan'})`);
process.exit(0);
