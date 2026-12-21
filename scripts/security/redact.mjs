#!/usr/bin/env node
// Redact credentials, tokens, personal data and household data markers from
// reports and logs before they are stored, printed or attached to an issue.
//
// Usage:
//   node scripts/security/redact.mjs <file> [more files...]   # rewrites in place
//   node scripts/security/redact.mjs --stdin < out.txt        # filter stdin -> stdout
//   node scripts/security/redact.mjs --check <file>           # exit 1 if changes needed
//
// JSON files are parsed, redacted at the string-value level and written back
// as valid JSON. Text files use the same rules line by line.
//
// This is a safety net, not a replacement for the rule: reports must contain
// only code locations and synthetic test data. Never paste real library,
// household, borrower, music-catalog or backup values into a report.

import fs from 'node:fs';

const RULES = [
  // Private keys and certificates
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED:private-key]'],
  // GitHub tokens
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, '[REDACTED:github-token]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[REDACTED:github-token]'],
  // Cloud and service keys
  [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED:aws-key]'],
  [/\bASIA[0-9A-Z]{16}\b/g, '[REDACTED:aws-key]'],
  [/\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}\b/g, '[REDACTED:stripe-key]'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, '[REDACTED:slack-token]'],
  [/\bAIza[0-9A-Za-z_-]{30,}\b/g, '[REDACTED:google-api-key]'],
  [/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[REDACTED:api-key]'],
  // JWTs
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED:jwt]'],
  // Authorization headers and named secret values (value group only)
  [/(Authorization:\s*(?:Bearer|Basic|Token)\s+)[^\s"']+/gi, '$1[REDACTED:authorization]'],
  [/(X-Plex-Token["']?\s*[:=]\s*["']?)[^\s"'&]+/gi, '$1[REDACTED:plex-token]'],
  [/\b([A-Za-z0-9_.-]*(?:token|secret|password|passwd|api[_-]?key|credential)[A-Za-z0-9_.-]*\s*[:=]\s*)(["']?)([^\s"',;}\]]{6,})\2/gi, '$1$2[REDACTED:secret]$2'],
  // Email addresses (personal data)
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED:email]'],
  // Home-directory paths with a user name (personal data)
  [/(?:[A-Za-z]:\\Users\\|\/home\/|\/Users\/)([^\\/\s"'`]+)/g, (m, user) => m.slice(0, m.length - user.length) + '[REDACTED:user]'],
  // Private network addresses and MAC addresses (household network data)
  [/\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/g, '[REDACTED:private-ip]'],
  [/\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\b/g, '[REDACTED:mac-address]'],
];

export function redactString(text) {
  let out = text;
  for (const [pattern, replacement] of RULES) out = out.replace(pattern, replacement);
  return out;
}

function redactJsonValue(value, key = '') {
  if (typeof value === 'string') {
    // Leave informational tool metadata tokens alone.
    if (['RuleID', 'File', 'Description', 'Fingerprint', 'Author', 'MessageText', 'Commit', 'Date', 'Link'].includes(key)) {
      return redactString(value);
    }
    return redactString(value);
  }
  if (Array.isArray(value)) return value.map((v) => redactJsonValue(v, key));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = redactJsonValue(v, k);
    return out;
  }
  return value;
}

export function redactFileContent(text, filename = '') {
  if (filename.toLowerCase().endsWith('.json')) {
    try {
      const parsed = JSON.parse(text);
      const redacted = redactJsonValue(parsed);
      if (JSON.stringify(parsed) === JSON.stringify(redacted)) return text;
      return JSON.stringify(redacted, null, 2) + '\n';
    } catch {
      return redactString(text);
    }
  }
  return redactString(text);
}

const args = process.argv.slice(2);
if (args.includes('--stdin')) {
  const input = fs.readFileSync(0, 'utf8');
  process.stdout.write(redactString(input));
} else {
  const check = args.includes('--check');
  const files = args.filter((a) => !a.startsWith('--'));
  if (!files.length) {
    console.error('usage: redact.mjs [--check] <file...> | --stdin');
    process.exit(2);
  }
  let changed = 0;
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    const before = fs.readFileSync(file, 'utf8');
    const after = redactFileContent(before, file);
    // Normalize JSON formatting differences: compare redacted content only when
    // redaction changed something beyond whitespace.
    if (after !== before) {
      changed += 1;
      if (check) console.log(`needs redaction: ${file}`);
      else {
        try {
          fs.writeFileSync(file, after);
        } catch (error) {
          if (error.code !== 'EACCES' && error.code !== 'EPERM') throw error;
          // The file can belong to another user (for example the ZAP container)
          // in a directory we can write. Replace it through a temporary file.
          const tmp = `${file}.redact-${process.pid}.tmp`;
          try {
            fs.writeFileSync(tmp, after);
            fs.renameSync(tmp, file);
          } catch (inner) {
            fs.rmSync(tmp, { force: true });
            throw inner;
          }
        }
      }
    }
  }
  if (check && changed) process.exit(1);
  if (!check && changed) console.log(`redacted ${changed} file(s)`);
}
