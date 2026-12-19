import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const scanner = path.join(root, "scripts", "scan-release.mjs");

function scan(dir) {
  return spawnSync(process.execPath, [scanner, "--release", dir], {
    cwd: root,
    encoding: "utf8",
  });
}

function withTempDir(callback) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "backseat-scan-test-"));
  try {
    return callback(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const hasGit =
  spawnSync("git", ["--version"], { stdio: "ignore" }).status === 0;

test("release scan passes clean output and blocks planted leaks without echoing values", () => {
  withTempDir((clean) => {
    fs.writeFileSync(path.join(clean, "notes.txt"), "No credentials here.\n");
    fs.writeFileSync(path.join(clean, "code.ts"), "export const port = 32400;\n");
    const ok = scan(clean);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /PASS: no blocking findings\./);
  });

  withTempDir((dirty) => {
    const fakeToken = "fakevalue" + "0123456789abcdef";
    const fakePassword = "hunter" + "2hunter2";
    const envKey = "PASS" + "WORD";
    const publicIp = [203, 0, 113, 9].join(".");
    fs.writeFileSync(
      path.join(dirty, "notes.txt"),
      [
        "X-Plex" + "-Token: " + fakeToken,
        "server=http://" + publicIp + ":32400",
        "",
      ].join("\n"),
    );
    fs.writeFileSync(path.join(dirty, ".env"), envKey + "=" + fakePassword + "\n");
    fs.writeFileSync(path.join(dirty, "clip.mp4"), "not a real movie\n");
    fs.writeFileSync(path.join(dirty, "stream.ts"), Buffer.alloc(188 * 6, 0x47));
    fs.writeFileSync(path.join(dirty, "code.ts"), "export const port = 32400;\n");

    const bad = scan(dirty);
    assert.equal(bad.status, 1, bad.stderr);
    assert.match(bad.stdout, /FAIL: /);
    assert.match(bad.stdout, /Plex token value/);
    assert.match(bad.stdout, /credential or \.env file/);
    assert.match(bad.stdout, /password\/secret literal/);
    assert.match(bad.stdout, /hardcoded server address/);
    assert.match(bad.stdout, /stream\.ts :: stray media file/);
    assert.doesNotMatch(bad.stdout, /code\.ts :: stray media file/);
    assert.doesNotMatch(bad.stdout + bad.stderr, new RegExp(fakeToken));
    assert.doesNotMatch(bad.stdout + bad.stderr, new RegExp(fakePassword));
  });
});

test("history scan reads every annotated tag message", { skip: !hasGit }, () => {
  withTempDir((repo) => {
    fs.mkdirSync(path.join(repo, "scripts"));
    fs.copyFileSync(scanner, path.join(repo, "scripts", "scan-release.mjs"));
    fs.writeFileSync(path.join(repo, "notes.txt"), "clean\n");
    const git = (...args) => {
      const result = spawnSync("git", args, { cwd: repo, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout;
    };
    git("init", "-q");
    git("config", "user.name", "Fixture");
    git("config", "user.email", "fixture@example.invalid");
    git("add", "notes.txt", "scripts/scan-release.mjs");
    git("commit", "-qm", "Initial clean commit");
    git("tag", "-a", "v1", "-m", "Clean tag");
    const fakeToken = "fakevalue" + "0123456789abcdef";
    git("tag", "-a", "v2", "-m", "Tag X-Plex" + "-Token: " + fakeToken);

    const result = spawnSync(
      process.execPath,
      [path.join(repo, "scripts", "scan-release.mjs"), "--history"],
      { cwd: repo, encoding: "utf8" },
    );
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /BLOCK tag .* message :: Plex token value/);
    assert.doesNotMatch(result.stdout + result.stderr, new RegExp(fakeToken));
  });
});
