import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyPackageArtifacts } from "../desktop/scripts/verify-artifacts.mjs";

test("package verifier writes matching SHA-256 and source provenance", async () => {
  const dir = mkdtempSync(join(tmpdir(), "backseat-package-"));
  try {
    const binary = Buffer.from("A realistic binary placeholder");
    writeFileSync(join(dir, "Backseat-Movies-1.0-Windows-x64.exe"), binary);
    const manifest = await verifyPackageArtifacts({
      directory: dir, platform: "Windows", minBytes: 1, commit: "deadbeef", runId: "123",
    });
    assert.equal(manifest.platform, "Windows");
    assert.equal(manifest.sourceCommit, "deadbeef");
    assert.equal(manifest.workflowRunId, "123");
    assert.equal(manifest.artifacts[0].bytes, binary.length);
    const actual = createHash("sha256").update(binary).digest("hex");
    assert.equal(manifest.artifacts[0].sha256, actual);
    assert.match(readFileSync(join(dir, "SHA256SUMS.txt"), "utf8"), new RegExp(actual));
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "build-manifest.json"), "utf8")).artifacts,
      manifest.artifacts);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verifier refuses wrong platform, no outputs and suspiciously small binaries", async () => {
  const dir = mkdtempSync(join(tmpdir(), "backseat-package-"));
  try {
    await assert.rejects(verifyPackageArtifacts({ directory: dir, platform: "Android" }), /Unsupported/);
    await assert.rejects(verifyPackageArtifacts({ directory: dir, platform: "Linux" }), /No Linux/);
    writeFileSync(join(dir, "Backseat-Movies-x64.AppImage"), Buffer.from("tiny"));
    await assert.rejects(verifyPackageArtifacts({ directory: dir, platform: "Linux" }), /Incomplete/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
