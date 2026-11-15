import test from "node:test";
import assert from "node:assert/strict";
import { networkFolder } from "../desktop/network-share.mjs";

test("network folders use mapped drives, UNC folders or the Linux mount path", async () => {
  assert.equal(
    await networkFolder(String.raw`\\nas\Family Movies\Kids`, "win32"),
    String.raw`\\nas\Family Movies\Kids`,
  );
  assert.equal(
    await networkFolder("smb://nas/Family%20Movies/Kids", "win32"),
    String.raw`\\nas\Family Movies\Kids`,
  );
  assert.equal(
    await networkFolder(String.raw`M:\Movies`, "win32"),
    String.raw`M:\Movies`,
  );
  assert.equal(await networkFolder("/mnt/Movies", "linux"), "/mnt/Movies");
});

test("an SMB address uses KIO FUSE with a literal argument and accepts its mount path", async () => {
  const input = "smb://nas/Family%20Movies";
  const mount = async (program, args) => {
    assert.equal(program, "busctl");
    assert.deepEqual(args.slice(-3), ["mountUrl", "s", input]);
    return {
      stdout: JSON.stringify({
        type: "s",
        data: ["/run/user/1000/kio-fuse/Family Movies"],
      }),
    };
  };
  assert.equal(
    await networkFolder(input, "linux", mount),
    "/run/user/1000/kio-fuse/Family Movies",
  );
  await assert.rejects(
    networkFolder(input, "linux", async () => ({ stdout: "{}" })),
    /mounted folder path/,
  );
});

test("embedded credentials, bare hosts and path escapes are rejected before mount", async () => {
  for (const input of [
    "smb://secret@nas/Movies",
    "smb://user:secret@nas/Movies",
    "smb://nas",
    "smb://nas//Movies",
    "smb://nas/Movies?password=secret",
    "smb://nas/Movies%5Cfolder",
    "smb://nas/Movies%2Ffolder",
    "smb://nas/Movies%00",
    "https://nas/Movies",
    "Movies",
  ]) {
    for (const platform of ["linux", "win32"])
      await assert.rejects(
        networkFolder(input, platform, () => assert.fail("Invalid mount")),
        /share folder address/,
      );
  }
});
