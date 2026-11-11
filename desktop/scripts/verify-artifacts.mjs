import { createHash } from "node:crypto";
import { createReadStream, existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { resolve, join, basename } from "node:path";
import { fileURLToPath } from "node:url";

const EXPECTED = { Linux: ".AppImage", Windows: ".exe" };

export async function verifyPackageArtifacts({
  directory,
  platform,
  minBytes = 1024 * 1024,
  commit = process.env.BACKSEAT_SOURCE_COMMIT || process.env.GITHUB_SHA || null,
  runId = process.env.GITHUB_RUN_ID || null,
} = {}) {
  if (!EXPECTED[platform]) throw new Error("Unsupported package platform");
  if (!directory || !existsSync(directory)) throw new Error("Build directory not found");
  const entries = readdirSync(directory)
    .filter((name) => name.endsWith(EXPECTED[platform]))
    .sort();
  if (!entries.length) throw new Error("No " + platform + " package produced");
  const artifacts = [];
  for (const name of entries) {
    const path = join(directory, name);
    const stat = statSync(path);
    if (!stat.isFile() || stat.size < minBytes)
      throw new Error("Incomplete or suspicious package: " + name);
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    artifacts.push({
      filename: basename(name),
      bytes: stat.size,
      sha256: hash.digest("hex"),
    });
  }
  const manifest = {
    schemaVersion: 1,
    platform,
    sourceCommit: commit,
    workflowRunId: runId,
    createdAtUtc: new Date().toISOString(),
    artifacts,
  };
  writeFileSync(join(directory, "build-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  writeFileSync(join(directory, "SHA256SUMS.txt"), artifacts.map(
    (a) => `${a.sha256}  ${a.filename}`,
  ).join("\n") + "\n");
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const platform = process.argv[2];
  const directory = resolve(process.argv[3] || "desktop/dist");
  verifyPackageArtifacts({ platform, directory }).then(
    (report) => console.log("Verified", report.platform,
      report.artifacts.map((x) => `${x.filename} (${x.bytes} bytes)`)),
    (error) => {
      console.error(error.message);
      process.exitCode = 1;
    },
  );
}
