import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createPlexClient } from "./plex.mjs";

const product = "Backseat Movies";

export function createPlexAuth(clientId, fetchRequest = fetch, wait = delay) {
  async function request(path, { method = "GET", signal, token } = {}) {
    const timeout = AbortSignal.timeout(15000);
    const response = await fetchRequest(path, {
      method,
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: {
        Accept: "application/json",
        "X-Plex-Product": product,
        "X-Plex-Client-Identifier": clientId,
        ...(token && { "X-Plex-Token": token }),
      },
    });
    if (token && (response.status === 401 || response.status === 498)) {
      const error = new Error("Plex sign-in expired. Sign in again.");
      error.expired = true;
      throw error;
    }
    if (response.status === 404 || response.status === 410)
      throw new Error("The Plex sign-in link expired. Try signing in again.");
    if (!response.ok)
      throw new Error(`Plex sign-in returned HTTP ${response.status}.`);
    return response.json();
  }
  async function findServers(token, signal) {
    const devices = await request(
      "https://clients.plex.tv/api/v2/resources?includeHttps=1&includeRelay=0&includeIPv6=1",
      { token: token, signal },
    );
    if (!Array.isArray(devices))
      throw new Error("Plex returned an invalid server list.");
    return devices.flatMap((device) => {
      if (
        !device.provides?.split(",").includes("server") ||
        typeof device.accessToken !== "string"
      )
        return [];
      const connections = (
        Array.isArray(device.connections) ? device.connections : []
      )
        .filter(
          (connection) =>
            !connection.relay && typeof connection.uri === "string",
        )
        .sort(
          (a, b) =>
            Number(!a.local) - Number(!b.local) ||
            Number(!a.uri.startsWith("https:")) -
              Number(!b.uri.startsWith("https:")),
        );
      const clients = connections.flatMap(({ uri }) => {
        try {
          return [
            createPlexClient(uri, device.accessToken, fetchRequest, clientId),
          ];
        } catch {
          return [];
        }
      });
      return clients.length
        ? [{ title: String(device.name || "Plex Media Server"), clients }]
        : [];
    });
  }
  return async (openBrowser, signal, { token, onToken = () => {} } = {}) => {
    if (token) return findServers(token, signal);
    const pins = "https://plex.tv/api/v2/pins";
    const pin = await request(pins + "?strong=true", {
      method: "POST",
      signal,
    });
    if (
      !Number.isSafeInteger(pin.id) ||
      pin.id < 1 ||
      !/^[a-zA-Z0-9]{4,128}$/.test(pin.code ?? "")
    )
      throw new Error("Plex returned an invalid sign-in link.");
    const params = new URLSearchParams({
      clientID: clientId,
      code: pin.code,
      "context[device][product]": product,
    });
    signal.throwIfAborted();
    await openBrowser("https://app.plex.tv/auth#?" + params);
    const expires =
      Date.now() + 1000 * Math.min(Number(pin.expiresIn) || 300, 300);
    while (Date.now() < expires) {
      await wait(1000, undefined, { signal });
      const result = await request(`${pins}/${pin.id}`, { signal });
      if (!result.authToken) continue;
      const servers = await findServers(result.authToken, signal);
      signal.throwIfAborted();
      onToken(result.authToken);
      return servers;
    }
    throw new Error("The Plex sign-in link expired. Try signing in again.");
  };
}

export function plexClientId(path, read, write) {
  try {
    const saved = read(path, "utf8").trim();
    if (/^[a-f0-9-]{36}$/.test(saved)) return saved;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const value = randomUUID();
  write(path, value);
  return value;
}
