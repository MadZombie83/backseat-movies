import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isAbsolute, win32 } from "node:path";

const call = promisify(execFile);

function invalidFolder() {
  return new Error(
    "Enter a share folder address or an absolute path to a mounted share. Sign in through your file manager if needed.",
  );
}

function smbAddress(value) {
  let address;
  try {
    address = new URL(value);
  } catch {
    throw invalidFolder();
  }
  if (
    address.protocol !== "smb:" ||
    !/^[a-z0-9._-]+$/i.test(address.hostname) ||
    address.username ||
    address.password ||
    address.search ||
    address.hash ||
    !/^\/[^/]/.test(address.pathname)
  )
    throw invalidFolder();
  try {
    const folder = decodeURIComponent(address.pathname);
    if (
      /[\\:\u0000-\u001f\u007f]/.test(folder) ||
      /%2f/i.test(address.pathname)
    )
      throw invalidFolder();
    return { address, folder };
  } catch {
    throw invalidFolder();
  }
}

export async function networkFolder(
  value,
  platform = process.platform,
  run = call,
) {
  if (
    typeof value !== "string" ||
    value.length > 4096 ||
    /[\u0000-\u001f\u007f]/.test(value)
  )
    throw invalidFolder();
  const folder = value.trim();
  if (!/^smb:\/\//i.test(folder)) {
    if (
      platform === "win32" &&
      (/^[a-z]:[\\/]/i.test(folder) ||
        /^\\\\[^\\/:?*.][^\\/:?*]*\\[^\\/:?*]+/.test(folder))
    )
      return win32.normalize(folder);
    if (platform === "linux" && isAbsolute(folder) && !folder.startsWith("//"))
      return folder;
    throw invalidFolder();
  }
  const { address, folder: remote } = smbAddress(folder);
  if (platform === "win32") {
    if (address.port) throw invalidFolder();
    return win32.normalize(
      "\\\\" + address.hostname + remote.replaceAll("/", "\\"),
    );
  }
  if (platform !== "linux") throw invalidFolder();
  try {
    const reply = await run(
      "busctl",
      [
        "--user",
        "--json=short",
        "--timeout=30s",
        "call",
        "org.kde.KIOFuse",
        "/org/kde/KIOFuse",
        "org.kde.KIOFuse.VFS",
        "mountUrl",
        "s",
        address.href,
      ],
      { timeout: 31000, maxBuffer: 64 * 1024 },
    );
    const result = JSON.parse(reply.stdout);
    if (
      result.type === "s" &&
      typeof result.data?.[0] === "string" &&
      isAbsolute(result.data[0])
    )
      return result.data[0];
  } catch {
    // KIO FUSE is optional. The same picker also accepts an OS-mounted path.
  }
  throw new Error(
    "Could not open this share. Connect in Dolphin first or enter its mounted folder path.",
  );
}
