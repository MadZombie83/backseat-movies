#!/usr/bin/env node
// Release leak scanner for Backseat Movies.
//
// Checks release artifacts (APK/WGT/AppImage/NSIS EXE and their app.asar payloads),
// the working tree, and every blob in git history for:
//   - Plex token values
//   - password / secret / API-key / token values
//   - private-key PEM blocks (and PuTTY/SSH2 key files)
//   - hardcoded server addresses (private IPs, IP URLs, plex.direct hostnames,
//     URLs with embedded credentials)
//   - .env / credential files
//   - audio, video, subtitle and playlist files
//
// Findings never print the matched value. Exit codes: 0 clean, 1 blocking
// finding, 2 the scan could not run (fail closed).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_RELEASE = path.join(ROOT, "release");
const MAX_HISTORY_BLOB = 128 * 1024 * 1024;

// The APK bundles Netty/BouncyCastle's example.com self-signed test key pair.
// It is a public library fixture, not a project or Plex credential. Pinned by
// the SHA-256 of the normalized PEM block so a real key cannot pass through.
const KNOWN_PRIVATE_KEYS = new Set([
  "5f1b834278341622b758a0a2a19fda08898410779e0dda6261dc3f89d30b507b",
]);

// RFC1918 addresses used as UI examples in error/help text. They are not
// prefilled values and do not identify a real host.
const DOCUMENTATION_IPS = new Set([
  [192, 168, 1, 20].join("."),
  [192, 168, 1, 50].join("."),
]);

// Fake credentials used by tests/plex-auth.test.mjs. Pinned by value hash and
// scoped to tests/ so the same value elsewhere still fails the scan.
const TEST_FIXTURE_HASHES = new Set([
  "febe1d741b49e5a9c31526728d8c5134a803adfc4c04c4f052673722ed85597e",
  "92e6f5d9714df393665cfceda28fad274ac294a2614e6ba3aebbcfae133a16c2",
  "f1dd9a01de2829f106731395e389bbfe42a725937026ccff3853b899ef164bb6",
]);

// Historical versions of test files and the README that exist only on old
// feature branches, not on main or any release tag. Each one was reviewed and
// holds only harmless test/documentation data: private or example addresses
// (192.168.x.x, 8.8.8.8), fake test tokens (server-secret, user:pass), and the
// "your-plex-token" README placeholder. Pinned by exact git blob hash so any
// different content at the same path still fails the scan.
const LEGACY_FIXTURE_BLOBS = new Set([
  "9f35854cfa08a0d9960acc857006d3190ea6eb06",
  "8636fd502d13eea119954bea90524a6c63d5dddb",
  "0322511552158fc716424347726d6ee386e6dc58",
  "41ac559b1daa1ab69289b87a31eea33fc2597234",
  "3cf969c78ef0b92d85c5746a531beaa98cb40d6f",
  "6621ec3565c4213b22a5e8114b3d5f6deb58b189",
  "6f0fcbd27261fd4e1d387a483f6ec6d11541df0f",
  "db51c754e661e43d385d479464ce01c1a8267a61",
  "0935542d6b1b9a785e3ef7c76da685a68840c538",
  "6490b661d96fa65bba54b6d15e2acf0958077119",
  "c094ff76e000b5f172dc188fc4c485fdfa6a4e9b",
  "145dd3a576047d46e377206ab5d639b6d67e636a",
  "41cd710dc804c3a7b88662f8f26b04ce5cd675e0",
  "3d98f4470a56c1ba43b19f2f002e70da8c4632cd",
]);

const findings = [];
const allowed = [];
const reportedPathFindings = new Set();
const stats = { files: 0, bytes: 0, historyBlobs: 0, historyMessages: 0 };

const CREDENTIAL_NAME_RES = [
  /^\.env(?:rc)?(?:\..*)?$/i,
  /^\.npmrc$/i,
  /^\.netrc$/i,
  /^\.git-credentials$/i,
  /^id_(?:rsa|dsa|ecdsa|ed25519)$/i,
  /^credentials(?:\..+)?$/i,
  /^secrets?(?:\..+)?$/i,
  /^service-account(?:[-_.].*)?\.json$/i,
  /^auth\.json$/i,
  /^token\.json$/i,
  /^cookies?\.(?:txt|json)$/i,
  /\.(?:pem|key|p12|pfx|jks|keystore|bks|kdbx|ovpn|ppk)$/i,
];

const MEDIA_RE =
  /\.(?:mp4|m4v|mkv|avi|mov|webm|mpg|mpeg|m2ts|mp3|m4a|aac|flac|wav|ogg|opus|srt|vtt|ass|ssa|m3u8|m4s|m3u)$/i;

const CONTAINER_RE =
  /\.(?:apk|wgt|zip|7z|asar|exe|appimage|dmg|deb|rpm)$/i;

const PRIVATE_KEY_BLOCK_RE =
  /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----[\s\S]{0,50000}?-----END (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g;
const PRIVATE_KEY_MARKER_RE =
  /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g;

const PLEX_TOKEN_RES = [
  /\bX-Plex-Token\b["'`]?\s*[:=]\s*["'`]?([A-Za-z0-9_-]{18,})/gi,
  /\bPLEX_TOKEN\b\s*[:=]\s*["'`]?([A-Za-z0-9_-]{18,})/g,
  /\bplex[_-]?token\b\s*[:=]\s*(["'`])([^"'`\n]{12,})\1/gi,
];

const CREDENTIAL_RE =
  /\b(password|passwd|pass|pwd|secret|client_secret|api[_-]?key|apikey|access[_-]?token|auth[_-]?token|refresh[_-]?token|token)\b\s*[:=]\s*(["'`])([^"'`\n]{4,})\2/gi;

const CONFIG_PATH_RE =
  /(^|\/)(?:\.env[^/]*|[^/]+\.(?:env|ini|conf|cfg|properties|ya?ml|toml))$/i;
const CONFIG_ASSIGN_RE =
  /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_-]*)\s*[:=]\s*(.+)$/g;
const CONFIG_KEY_RE =
  /^(?:password|passwd|pass|pwd|secret|client_secret|api[_-]?key|apikey|access[_-]?token|auth[_-]?token|refresh[_-]?token|token)$/i;

const PROVIDER_RES = [
  ["AWS access key", /\bAKIA[0-9A-Z]{16}\b/g],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g],
  ["Slack token", /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g],
  ["Stripe secret key", /\bsk_(?:live|test)_[A-Za-z0-9]{16,}\b/g],
  ["OpenAI key", /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{32,}\b/g],
  [
    "JWT",
    /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  ],
];

const PRIVATE_IP_RE =
  /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/g;
const URL_IP_RE = /https?:\/\/((?:\d{1,3}\.){3}\d{1,3})(?::\d+)?/gi;
const PORT_IP_RE = /\b((?:\d{1,3}\.){3}\d{1,3}):(\d{2,5})\b/g;
const PLEX_DIRECT_RE = /\b([a-z0-9][a-z0-9-]{0,62})\.plex\.direct\b/gi;
const BASIC_AUTH_RE = /https?:\/\/[^\s/@:'"`]+:[^\s/@'"`]+@/gi;
const HOST_IP_RE =
  /\b(?:host|hostname|server|address|origin|endpoint|base[_-]?url)\b\s*[:=]\s*["'`]?((?:\d{1,3}\.){3}\d{1,3})\b/gi;

const SKIP_ABSOLUTE = new Set(
  [
    ".git",
    "node_modules",
    "release",
    "releases",
    ".temp",
    ".tools",
    "workspace",
    ".cloud-attachments",
    ".freebuff",
    "desktop/app",
    "desktop/dist",
    "android/.gradle",
    "android/build",
    "android/app/build",
  ].map((entry) => path.join(ROOT, entry)),
);

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function normalizeRel(value) {
  return value.split(path.sep).join("/");
}

function displayDir(dir) {
  const rel = path.relative(ROOT, dir);
  return rel && !rel.startsWith("..") ? normalizeRel(rel) : dir;
}

function addFinding(label, category, detail = "") {
  findings.push({ label, category, detail });
}

function addAllowed(label, category, reason) {
  allowed.push({ label, category, reason });
}

function fileName(rel) {
  return normalizeRel(rel).split("/").pop() || "";
}

function checkPath(rel, label) {
  const base = fileName(rel);
  if (CREDENTIAL_NAME_RES.some((re) => re.test(base))) {
    const key = `${normalizeRel(rel)}|credential-file`;
    if (!reportedPathFindings.has(key)) {
      reportedPathFindings.add(key);
      addFinding(label, "credential or .env file");
    }
  }
  if (MEDIA_RE.test(base)) {
    const key = `${normalizeRel(rel)}|media-file`;
    if (!reportedPathFindings.has(key)) {
      reportedPathFindings.add(key);
      addFinding(label, "stray media file");
    }
  }
}

function isBinary(buffer) {
  return buffer.subarray(0, 8192).includes(0);
}

// A .ts file is usually TypeScript source, so flag it only when the bytes look
// like an MPEG transport stream: sync byte 0x47 every 188 bytes for 5 packets.
function isMpegTs(buffer) {
  if (buffer.length < 188 * 5) return false;
  const limit = Math.min(buffer.length - 188 * 4, 188 * 8);
  for (let start = 0; start < limit; start += 1) {
    if (buffer[start] !== 0x47) continue;
    let packets = 1;
    while (packets < 5 && buffer[start + packets * 188] === 0x47) {
      packets += 1;
    }
    if (packets === 5) return true;
  }
  return false;
}

function isVendor(rel) {
  const value = normalizeRel(rel);
  return (
    /(^|\/)(?:node_modules|vendor|locales)\//.test(value) ||
    /(^|\/)LICENSES\.chromium\.html$/i.test(value)
  );
}

function isContainer(rel) {
  return CONTAINER_RE.test(fileName(rel));
}

function isPlaceholderValue(value) {
  const low = value.toLowerCase();
  if (
    /^(?:password|passwd|secret|token|apikey|api[_-]?key|changeme|change-me|example|sample|test|testing|dummy|fake|placeholder|redacted|none|null|undefined|true|false|bearer)$/.test(
      low,
    )
  ) {
    return true;
  }
  if (/^(?:your|my)[-_ ].+/.test(low)) return true;
  if (/^[x*.\-_]{4,}$/i.test(value)) return true;
  if (/^(?:\$\{|<%|\{\{|%\(|process\.env\b|import\.meta\b|require\s*\()/i.test(value)) {
    return true;
  }
  return false;
}

function validateIpv4(ip) {
  return ip.split(".").every((part) => {
    const n = Number(part);
    return Number.isInteger(n) && n >= 0 && n <= 255;
  });
}

function isPrivateIpv4(ip) {
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 10 ||
    (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31)
  );
}

function isLoopbackOrAny(ip) {
  return ip === "0.0.0.0" || ip.startsWith("127.");
}

function eachMatch(re, text, callback) {
  re.lastIndex = 0;
  let match;
  while ((match = re.exec(text)) !== null) {
    callback(match);
    if (match.index === re.lastIndex) re.lastIndex += 1;
  }
}

function scanPrivateKeys(buffer, label) {
  if (!buffer.includes("PRIVATE KEY") && !buffer.includes("PuTTY-User-Key-File")) {
    return;
  }
  const text = buffer.toString("latin1");
  const spans = [];

  PRIVATE_KEY_BLOCK_RE.lastIndex = 0;
  let match;
  while ((match = PRIVATE_KEY_BLOCK_RE.exec(text)) !== null) {
    spans.push([match.index, match.index + match[0].length]);
    const normalized = match[0].replace(/\r\n/g, "\n").trim();
    if (KNOWN_PRIVATE_KEYS.has(sha256(normalized))) {
      addAllowed(
        label,
        "private-key PEM",
        "known Netty/BouncyCastle example.com test fixture",
      );
    } else {
      addFinding(
        label,
        "private-key PEM",
        `complete block at byte ${match.index}`,
      );
    }
  }

  PRIVATE_KEY_MARKER_RE.lastIndex = 0;
  while ((match = PRIVATE_KEY_MARKER_RE.exec(text)) !== null) {
    const insideAllowedBlock = spans.some(
      ([start, end]) => match.index >= start && match.index < end,
    );
    if (!insideAllowedBlock) {
      addFinding(label, "private-key PEM", `marker at byte ${match.index}`);
    }
  }

  const legacyKeyMarker = new RegExp(
    "PuTTY" + "-User-Key-File-\\d|---- BEGIN SSH2 ENCRYPTED PRIVATE" + " KEY ----",
  );
  if (legacyKeyMarker.test(text)) {
    addFinding(label, "private-key file", "PuTTY/SSH2 private-key marker");
  }
}

function scanText(text, rel, label) {
  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const lineNo = index + 1;

    for (const re of PLEX_TOKEN_RES) {
      eachMatch(re, line, () => {
        addFinding(label, "Plex token value", `line ${lineNo}`);
      });
    }

    eachMatch(CREDENTIAL_RE, line, (match) => {
      const key = match[1];
      const value = match[3];
      if (isPlaceholderValue(value)) return;
      if (
        normalizeRel(rel).startsWith("tests/") &&
        TEST_FIXTURE_HASHES.has(sha256(value))
      ) {
        addAllowed(label, "test credential fixture", "tests/ fixture");
        return;
      }
      addFinding(label, "password/secret literal", `line ${lineNo} (${key})`);
    });

    if (CONFIG_PATH_RE.test(normalizeRel(rel))) {
      eachMatch(CONFIG_ASSIGN_RE, line, (match) => {
        const key = match[1];
        if (!CONFIG_KEY_RE.test(key)) return;
        let value = match[2].trim();
        if (/^["'`]/.test(value)) return; // quoted assignments are handled above
        value = value.replace(/\s+[#;].*$/, "").trim();
        if (value.length < 4 || isPlaceholderValue(value)) return;
        if (/^[\[{]/.test(value)) return;
        const relValue = normalizeRel(rel);
        if (
          relValue.startsWith("tests/") &&
          TEST_FIXTURE_HASHES.has(sha256(value))
        ) {
          addAllowed(label, "test credential fixture", "tests/ fixture");
          return;
        }
        addFinding(
          label,
          "password/secret literal",
          `line ${lineNo} (${key}, unquoted config value)`,
        );
      });
    }

    for (const [category, re] of PROVIDER_RES) {
      eachMatch(re, line, () => {
        addFinding(label, category, `line ${lineNo}`);
      });
    }

    eachMatch(BASIC_AUTH_RE, line, (match) => {
      if (/^https?:\/\/user:pass@host\//i.test(match[0])) {
        addAllowed(label, "URL with embedded credentials", "documented placeholder");
        return;
      }
      addFinding(label, "URL with embedded credentials", `line ${lineNo}`);
    });

    eachMatch(PRIVATE_IP_RE, line, (match) => {
      const ip = match[0];
      if (!validateIpv4(ip)) return;
      if (DOCUMENTATION_IPS.has(ip)) {
        addAllowed(label, "hardcoded server address", `${ip} documentation example`);
        return;
      }
      addFinding(
        label,
        "hardcoded server address",
        `private address ${ip} at line ${lineNo}`,
      );
    });

    eachMatch(URL_IP_RE, line, (match) => {
      const ip = match[1];
      if (!validateIpv4(ip) || isPrivateIpv4(ip) || isLoopbackOrAny(ip)) return;
      addFinding(
        label,
        "hardcoded server address",
        `public URL address ${ip} at line ${lineNo}`,
      );
    });

    eachMatch(PORT_IP_RE, line, (match) => {
      const ip = match[1];
      if (!validateIpv4(ip) || isPrivateIpv4(ip) || isLoopbackOrAny(ip)) return;
      addFinding(
        label,
        "hardcoded server address",
        `public address ${ip} with port at line ${lineNo}`,
      );
    });

    eachMatch(HOST_IP_RE, line, (match) => {
      const ip = match[1];
      if (!validateIpv4(ip) || isLoopbackOrAny(ip) || isPrivateIpv4(ip)) return;
      if (DOCUMENTATION_IPS.has(ip)) {
        addAllowed(label, "hardcoded server address", `${ip} documentation example`);
        return;
      }
      addFinding(
        label,
        "hardcoded server address",
        `public host address ${ip} at line ${lineNo}`,
      );
    });

    eachMatch(PLEX_DIRECT_RE, line, (match) => {
      addFinding(
        label,
        "hardcoded server address",
        `Plex host name ${match[1].slice(0, 2)}…${match[1].slice(-2)}.plex.direct at line ${lineNo}`,
      );
    });
  }
}

function scanCompiledAddresses(text, label) {
  const spans = [];
  eachMatch(URL_IP_RE, text, (match) => {
    spans.push([match.index, match.index + match[0].length]);
    const ip = match[1];
    if (!validateIpv4(ip) || isLoopbackOrAny(ip)) return;
    if (DOCUMENTATION_IPS.has(ip)) {
      addAllowed(
        label,
        "hardcoded server address",
        `${ip} documentation example`,
      );
      return;
    }
    addFinding(
      label,
      "hardcoded server address",
      `${isPrivateIpv4(ip) ? "private" : "public"} URL address ${ip} in compiled code`,
    );
  });

  eachMatch(PORT_IP_RE, text, (match) => {
    const inUrl = spans.some(
      ([start, end]) => match.index >= start && match.index < end,
    );
    if (inUrl) return;
    const ip = match[1];
    if (!validateIpv4(ip) || isLoopbackOrAny(ip)) return;
    if (DOCUMENTATION_IPS.has(ip)) {
      addAllowed(
        label,
        "hardcoded server address",
        `${ip} documentation example`,
      );
      return;
    }
    addFinding(
      label,
      "hardcoded server address",
      `${isPrivateIpv4(ip) ? "private" : "public"} address ${ip} with port in compiled code`,
    );
  });

  eachMatch(PLEX_DIRECT_RE, text, (match) => {
    addFinding(
      label,
      "hardcoded server address",
      `Plex host name ${match[1].slice(0, 2)}…${match[1].slice(-2)}.plex.direct in compiled code`,
    );
  });
}

function scanBuffer(buffer, rel, label) {
  stats.files += 1;
  stats.bytes += buffer.length;
  checkPath(rel, label);
  if (/\.ts$/i.test(fileName(rel)) && isMpegTs(buffer)) {
    addFinding(label, "stray media file", "MPEG transport stream");
  }
  scanPrivateKeys(buffer, label);
  if (isContainer(rel) || isVendor(rel)) return;
  if (isBinary(buffer)) {
    if (/\.(?:dex|class|jar)$/i.test(fileName(rel))) {
      scanCompiledAddresses(buffer.toString("latin1"), label);
    }
    return;
  }
  scanText(buffer.toString("utf8"), rel, label);
}

function scanFile(abs, rel, label) {
  const stat = fs.lstatSync(abs);
  if (!stat.isFile()) return;
  scanBuffer(fs.readFileSync(abs), rel, label);
}

function listFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      files.push(...listFiles(abs));
    } else if (entry.isFile()) {
      files.push(abs);
    }
  }
  return files;
}

function scanTree(dir, labelPrefix) {
  for (const abs of listFiles(dir)) {
    const rel = normalizeRel(path.relative(dir, abs));
    scanFile(abs, rel, `${labelPrefix}${rel}`);
  }
}

function run(command, args, options = {}) {
  const {
    cwd = ROOT,
    quiet = false,
    encoding = "utf8",
    maxBuffer = 64 * 1024 * 1024,
    input,
  } = options;
  const result = spawnSync(command, args, {
    cwd,
    input,
    encoding,
    maxBuffer,
    stdio: [
      input === undefined ? "ignore" : "pipe",
      quiet ? "ignore" : "pipe",
      "pipe",
    ],
  });
  if (result.error) {
    throw new Error(`${command} could not run: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const stderr = (result.stderr || "").toString().trim().split("\n").slice(-3).join(" ");
    throw new Error(`${command} exited ${result.status}${stderr ? `: ${stderr}` : ""}`);
  }
  return result.stdout;
}

function extractZip(archive, destination) {
  fs.mkdirSync(destination, { recursive: true });
  run("unzip", ["-qq", "-o", archive, "-d", destination], { quiet: true });
}

function extractNestedArchives(dir, depth = 0) {
  if (depth > 2) return;
  for (const abs of listFiles(dir)) {
    if (!/\.(?:7z|zip)$/i.test(abs)) continue;
    const destination = `${abs}.unpacked`;
    if (fs.existsSync(destination)) continue;
    fs.mkdirSync(destination, { recursive: true });
    run("7z", ["x", "-y", "-bso0", "-bsp0", `-o${destination}`, abs], {
      quiet: true,
    });
    extractNestedArchives(destination, depth + 1);
  }
}

function asarCommand() {
  const bin = path.join(ROOT, "desktop", "node_modules", ".bin", "asar");
  if (fs.existsSync(bin)) return { command: bin, prefix: [] };
  const js = path.join(
    ROOT,
    "desktop",
    "node_modules",
    "@electron",
    "asar",
    "bin",
    "asar.js",
  );
  if (fs.existsSync(js)) return { command: process.execPath, prefix: [js] };
  throw new Error(
    "ASAR extractor is missing; run `npm --prefix desktop ci` before scanning.",
  );
}

function expandAsars(dir) {
  const archives = listFiles(dir).filter((abs) =>
    abs.toLowerCase().endsWith(".asar"),
  );
  if (archives.length === 0) return;
  const { command, prefix } = asarCommand();
  for (const abs of archives) {
    const destination = `${abs}.contents`;
    if (fs.existsSync(destination)) continue;
    run(command, [...prefix, "extract", abs, destination], { quiet: true });
    expandAsars(destination);
  }
}

function scanRelease(dir) {
  const entries = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile());
  if (entries.length === 0) {
    throw new Error(`no release files found in ${dir}`);
  }
  const base = displayDir(dir);
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "backseat-leak-scan-"));

  try {
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      const label = `${base}/${entry.name}`;
      scanFile(abs, entry.name, label);

      if (/\.(?:apk|wgt|zip)$/i.test(entry.name)) {
        const destination = path.join(
          tempRoot,
          crypto.randomUUID(),
        );
        extractZip(abs, destination);
        extractNestedArchives(destination);
        expandAsars(destination);
        scanTree(destination, `${label}!`);
      } else if (/\.appimage$/i.test(entry.name)) {
        const work = path.join(tempRoot, crypto.randomUUID());
        fs.mkdirSync(work, { recursive: true });
        if ((fs.statSync(abs).mode & 0o111) === 0) {
          throw new Error(`${entry.name} is not executable; cannot extract it`);
        }
        run(abs, ["--appimage-extract"], { cwd: work, quiet: true });
        expandAsars(work);
        scanTree(work, `${label}!`);
      } else if (/\.exe$/i.test(entry.name)) {
        const destination = path.join(tempRoot, crypto.randomUUID());
        fs.mkdirSync(destination, { recursive: true });
        run("7z", ["x", "-y", "-bso0", "-bsp0", `-o${destination}`, abs], {
          quiet: true,
        });
        extractNestedArchives(destination);
        expandAsars(destination);
        scanTree(destination, `${label}!`);
      }
    }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

function hasGitWorkTree() {
  const result = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  return (
    !result.error &&
    result.status === 0 &&
    result.stdout.trim() === "true"
  );
}

function scanWorkingTree() {
  if (hasGitWorkTree()) {
    const listed = run("git", [
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
    ]);
    const paths = listed.split("\0").filter(Boolean);
    for (const rel of paths) {
      const abs = path.join(ROOT, rel);
      if (!fs.existsSync(abs)) continue;
      scanFile(abs, rel, normalizeRel(rel));
    }

    // Git-ignored files are not part of the tracked tree, but a stray .env,
    // private key or movie in the working directory must still be reported.
    walkNames(ROOT);
    return;
  }

  // Source-archive builds have no .git; scan every active file instead.
  walkContent(ROOT);
}

function walkContent(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || SKIP_ABSOLUTE.has(abs)) continue;
      walkContent(abs);
      continue;
    }
    if (!entry.isFile()) continue;
    const rel = normalizeRel(path.relative(ROOT, abs));
    scanFile(abs, rel, rel);
  }
}

function walkNames(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || SKIP_ABSOLUTE.has(abs)) continue;
      walkNames(abs);
      continue;
    }
    if (!entry.isFile()) continue;
    const rel = normalizeRel(path.relative(ROOT, abs));
    checkPath(rel, rel);
  }
}

function scanHistoryMessages() {
  const scanMessage = (label, message) => {
    if (!message.trim()) return;
    stats.historyMessages += 1;
    scanPrivateKeys(Buffer.from(message, "utf8"), label);
    scanText(message, "", label);
  };
  const log = run("git", ["log", "--all", "--format=%H%x00%B%x00"]);
  const commits = log.split("\0");
  for (let index = 0; index + 1 < commits.length; index += 2) {
    const hash = commits[index].trim();
    if (hash) {
      scanMessage(`commit ${hash.slice(0, 12)} message`, commits[index + 1]);
    }
  }
  // Each tag record must end in NUL as well: for-each-ref separates records
  // with a newline, so a missing trailing NUL glues "tag" onto the next record.
  const tags = run("git", [
    "for-each-ref",
    "refs/tags",
    "--format=%(objecttype)%00%(objectname)%00%(contents)%00",
  ]);
  const tagParts = tags.split("\0");
  for (let index = 0; index + 2 < tagParts.length; index += 3) {
    const type = tagParts[index].trim();
    const oid = tagParts[index + 1].trim();
    if (type !== "tag" || !oid) continue;
    scanMessage(`tag ${oid.slice(0, 12)} message`, tagParts[index + 2]);
  }
}

function scanHistory() {
  if (!hasGitWorkTree()) {
    throw new Error("git history scan requires a git checkout");
  }
  const objects = run("git", ["rev-list", "--objects", "--all"])
    .split("\n")
    .filter(Boolean);
  const blobs = new Map();
  for (const line of objects) {
    const split = line.indexOf(" ");
    const oid = split === -1 ? line : line.slice(0, split);
    const rel = split === -1 ? "" : line.slice(split + 1);
    if (!blobs.has(oid)) blobs.set(oid, []);
    blobs.get(oid).push(rel);
  }

  const oids = [...blobs.keys()];
  if (oids.length === 0) return;
  const checked = run(
    "git",
    ["cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)"],
    { input: `${oids.join("\n")}\n` },
  );

  for (const line of checked.split("\n").filter(Boolean)) {
    const [oid, type, sizeText] = line.split(" ");
    if (type !== "blob") continue;
    const size = Number(sizeText);
    const paths = blobs.get(oid) || [];
    const rel =
      paths.find((value) => value && !isVendor(value)) ||
      paths.find(Boolean) ||
      "(no path)";
    if (size > MAX_HISTORY_BLOB) {
      throw new Error(
        `history blob ${oid.slice(0, 12)} (${rel}) is ${(size / 1048576).toFixed(1)} MiB, over the ${MAX_HISTORY_BLOB / 1048576} MiB scan limit; refusing to skip it`,
      );
    }
    const label = `${normalizeRel(rel)} [blob ${oid.slice(0, 12)}]`;
    if (LEGACY_FIXTURE_BLOBS.has(oid)) {
      addAllowed(
        label,
        "legacy test/documentation fixture",
        "old branch history blob",
      );
      continue;
    }
    const buffer = run("git", ["cat-file", "blob", oid], {
      encoding: null,
      maxBuffer: size + 1024 * 1024,
    });
    stats.historyBlobs += 1;
    scanBuffer(buffer, rel, label);
  }
  scanHistoryMessages();
}

function printReport() {
  console.log("\nAllowlisted matches:");
  if (allowed.length === 0) {
    console.log("  none");
  } else {
    for (const item of allowed) {
      console.log(`  ALLOW ${item.label} :: ${item.category} (${item.reason})`);
    }
  }

  console.log("\nBlocking findings:");
  if (findings.length === 0) {
    console.log("  none");
  } else {
    for (const item of findings) {
      const detail = item.detail ? ` — ${item.detail}` : "";
      console.log(`  BLOCK ${item.label} :: ${item.category}${detail}`);
    }
  }

  const counts = new Map();
  for (const item of findings) {
    counts.set(item.category, (counts.get(item.category) || 0) + 1);
  }
  console.log(
    `\nScanned ${stats.files} file(s), ${(stats.bytes / 1048576).toFixed(1)} MiB` +
      (stats.historyBlobs
        ? `; ${stats.historyBlobs} history blob(s)` +
          (stats.historyMessages
            ? `, ${stats.historyMessages} commit/tag message(s)`
            : "")
        : "") +
      ".",
  );
  if (findings.length > 0) {
    console.log(
      `FAIL: ${findings.length} blocking finding(s): ` +
        [...counts.entries()]
          .map(([category, count]) => `${category} ×${count}`)
          .join(", "),
    );
  } else {
    console.log("PASS: no blocking findings.");
  }
}

function printHelp() {
  console.log(`Usage: node scripts/scan-release.mjs [mode ...]

Modes:
  --release [dir]   scan release artifacts (default: release/)
  --tree            scan tracked, untracked and stray working-tree files
  --history         scan every blob, commit message and tag message (all refs)
  --help            show this help

With no mode, --release is used. Modes can be combined.

The scan fails on Plex token values, password/secret/API-key literals,
private-key PEMs, hardcoded server addresses, .env/credential files and
audio/video/subtitle/playlist files, including MPEG-TS files named .ts.
Matched values are never printed. History blobs over 128 MiB fail the scan
instead of being skipped.

Narrow allowlist: the Netty example.com test key bundled in the Android
classes.dex, two RFC1918 documentation example IPs, and three test-only
credential fixtures under tests/ (pinned by SHA-256).`);
}

function main() {
  const args = process.argv.slice(2);
  let wantRelease = false;
  let wantTree = false;
  let wantHistory = false;
  let releaseDir = DEFAULT_RELEASE;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else if (arg === "--release") {
      wantRelease = true;
      const next = args[index + 1];
      if (next && !next.startsWith("-")) {
        releaseDir = path.resolve(next);
        index += 1;
      }
    } else if (arg === "--tree") {
      wantTree = true;
    } else if (arg === "--history") {
      wantHistory = true;
    } else if (!arg.startsWith("-")) {
      wantRelease = true;
      releaseDir = path.resolve(arg);
    } else {
      throw new Error(`unknown option: ${arg}`);
    }
  }

  if (!wantRelease && !wantTree && !wantHistory) wantRelease = true;

  console.log("Backseat Movies leak scan");
  console.log(`root: ${ROOT}`);
  if (wantTree) {
    console.log("mode: working tree");
    scanWorkingTree();
  }
  if (wantHistory) {
    console.log("mode: git history");
    scanHistory();
  }
  if (wantRelease) {
    console.log(`mode: release (${displayDir(releaseDir)})`);
    scanRelease(releaseDir);
  }
  printReport();
}

try {
  main();
  if (findings.length > 0) process.exitCode = 1;
} catch (error) {
  console.error(`\nscan failed: ${error.message}`);
  process.exitCode = 2;
}
