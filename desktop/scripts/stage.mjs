import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repo = resolve(desktop, "..");
const output = join(desktop, "app");
const ws = join(desktop, "node_modules", "ws");
if (!existsSync(ws)) {
  throw new Error("Run npm install in desktop/ before staging.");
}
rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });
// Preserve source tree layout: src/server.mjs expects ../public assets.
cpSync(join(repo, "src"), join(output, "src"), { recursive: true });
cpSync(join(repo, "public"), join(output, "public"), { recursive: true });
for (const file of ["main.mjs", "plex.mjs", "plex-hls.mjs", "plex-auth.mjs", "plex.html", "plex-dialog.js", "plex-preload.cjs", "host-address.mjs", "network-share.mjs", "discovery.mjs", "join.html", "join.js", "join-preload.cjs", "player-preload.cjs"]) {
  cpSync(join(desktop, file), join(output, file));
}
cpSync(join(desktop, "assets"), join(output, "assets"), { recursive: true });
cpSync(join(desktop, "splash.html"), join(output, "splash.html"));
mkdirSync(join(output, "node_modules"), { recursive: true });
cpSync(ws, join(output, "node_modules", "ws"), { recursive: true });
const meta = JSON.parse(readFileSync(join(desktop, "package.json"), "utf8"));
writeFileSync(
  join(output, "package.json"),
  JSON.stringify({
    name: "backseat-movies",
    version: meta.version,
    author: "Backseat Movies contributors",
    desktopName: "org.backseatmovies.desktop",
    description: "Offline-first synchronized family movie player",
    type: "module",
    main: "main.mjs",
    dependencies: { ws: "8.22.1" }
  }, null, 2) + "\n"
);
console.log("Staged self-contained desktop app at " + output);
