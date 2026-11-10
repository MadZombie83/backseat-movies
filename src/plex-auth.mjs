import { randomUUID } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createPlexClient, normalizePlexBase } from "./plex.mjs";

export const PLEX_PRODUCT = "Backseat Movies";
const PLEX_API = "https://plex.tv/api/v2";
const PLEX_AUTH_APP = "https://app.plex.tv/auth";
const DEFAULT_TIMEOUT_MS = 12000;
// Plex PINs are short-lived. Keeping our own expiry avoids polling a stale PIN
// forever if the user closes the Plex tab without completing the flow.
const PIN_LIFETIME_MS = 5 * 60 * 1000;

export class PlexAuthError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "PlexAuthError";
    this.status = status;
  }
}

export function plexAuthFileFromEnv(env = process.env) {
  const configured =
    typeof env.PLEX_AUTH_FILE === "string" ? env.PLEX_AUTH_FILE.trim() : "";
  if (configured) return configured;
  const configHome =
    (typeof env.XDG_CONFIG_HOME === "string" && env.XDG_CONFIG_HOME.trim()) ||
    join(homedir(), ".config");
  return join(configHome, "backseat-movies", "plex-auth.json");
}

function normalizedClientIdentifier(value) {
  const id = typeof value === "string" ? value.trim() : "";
  return /^[A-Za-z0-9._:-]{8,128}$/.test(id) ? id : "";
}

/**
 * Read only the persisted Plex identity. A missing or malformed file is not an
 * error: the companion can still use PLEX_TOKEN or start the OAuth flow.
 * The token must never be returned to a browser.
 */
export function readPlexAuth(file) {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    if (!parsed || typeof parsed !== "object") return {};
    return {
      token: typeof parsed.token === "string" ? parsed.token.trim() : "",
      clientIdentifier: normalizedClientIdentifier(parsed.clientIdentifier),
    };
  } catch {
    return {};
  }
}

/**
 * Persist the account token for future companion restarts. Keep the file
 * private; it is the bearer credential for the user's Plex account.
 */
export function savePlexAuth(file, { token, clientIdentifier }) {
  const directory = dirname(file);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  const body = JSON.stringify(
    {
      token: String(token || ""),
      clientIdentifier: String(clientIdentifier || ""),
    },
    null,
    2,
  ) + "\n";
  try {
    writeFileSync(temporary, body, { encoding: "utf8", mode: 0o600 });
    try {
      chmodSync(temporary, 0o600);
    } catch {}
    renameSync(temporary, file);
    try {
      chmodSync(file, 0o600);
    } catch {}
  } catch (error) {
    try {
      unlinkSync(temporary);
    } catch {}
    throw error;
  }
}

/**
 * Server-side Plex PIN authentication. The browser only receives the short
 * auth URL and PIN code; the account token never leaves this process.
 */
export function createPlexAuth({
  baseUrl,
  token = "",
  clientIdentifier = "",
  authFile = plexAuthFileFromEnv(),
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  now = Date.now,
} = {}) {
  const base = normalizePlexBase(baseUrl);
  const stored = readPlexAuth(authFile);
  const envClientIdentifier = normalizedClientIdentifier(
    process.env.PLEX_CLIENT_ID,
  );
  const clientId =
    normalizedClientIdentifier(clientIdentifier) ||
    envClientIdentifier ||
    stored.clientIdentifier ||
    randomUUID();
  let accessToken = String(token || stored.token || "").trim();
  let pin = null;
  let client = null;

  function makeClient() {
    if (!base || !accessToken) return null;
    try {
      return createPlexClient({ baseUrl: base, token: accessToken });
    } catch {
      return null;
    }
  }
  client = makeClient();

  function status() {
    return {
      configured: !!client,
      pending: !!pin,
      code: pin?.code || null,
      authUrl: pin?.authUrl || null,
      expiresAt: pin ? new Date(pin.expiresAt).toISOString() : null,
    };
  }

  async function request(path, init = {}) {
    if (typeof fetchImpl !== "function")
      throw new PlexAuthError("Plex sign-in requires fetch support", 500);
    let response;
    try {
      response = await fetchImpl(`${PLEX_API}${path}`, {
        ...init,
        headers: new Headers({
          Accept: "application/json",
          "X-Plex-Product": PLEX_PRODUCT,
          "X-Plex-Client-Identifier": clientId,
          ...(init.headers || {}),
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new PlexAuthError("Cannot reach Plex sign-in", 502);
    }
    if (response.status === 429) {
      try { await response.body?.cancel(); } catch {}
      throw new PlexAuthError(
        "Plex is rate-limiting sign-in; wait a moment and try again",
        429,
      );
    }
    if (!response.ok) {
      try { await response.body?.cancel(); } catch {}
      throw new PlexAuthError(
        `Plex sign-in failed (HTTP ${response.status})`,
        502,
      );
    }
    try {
      return await response.json();
    } catch {
      throw new PlexAuthError("Plex returned an invalid response", 502);
    }
  }

  async function start() {
    if (!base)
      throw new PlexAuthError(
        "Set PLEX_URL on the companion before signing in to Plex",
        503,
      );
    if (client) return status();
    if (pin && pin.expiresAt > now()) return status();

    const payload = await request("/pins", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ strong: "true" }),
    });
    const id = String(payload?.id ?? "").trim();
    const code = String(payload?.code ?? "").trim();
    if (!/^\d+$/.test(id) || !code)
      throw new PlexAuthError("Plex returned an invalid sign-in PIN", 502);

    const authUrl = new URL(PLEX_AUTH_APP);
    authUrl.hash = "?" + new URLSearchParams({
      clientID: clientId,
      code,
      "context[device][product]": PLEX_PRODUCT,
    }).toString();
    pin = {
      id,
      code,
      authUrl: authUrl.toString(),
      expiresAt: now() + PIN_LIFETIME_MS,
    };
    return status();
  }

  async function poll() {
    if (!pin) return status();
    if (pin.expiresAt <= now()) {
      pin = null;
      throw new PlexAuthError("Plex sign-in expired; start again", 410);
    }

    const payload = await request(`/pins/${encodeURIComponent(pin.id)}`);
    const nextToken =
      typeof payload?.authToken === "string" ? payload.authToken.trim() : "";
    if (!nextToken) return status();

    accessToken = nextToken;
    pin = null;
    try {
      savePlexAuth(authFile, {
        token: accessToken,
        clientIdentifier: clientId,
      });
    } catch {
      // A read-only home directory must not make an otherwise valid sign-in
      // unusable for this process. The token is still kept in memory.
    }
    client = makeClient();
    if (!client)
      throw new PlexAuthError(
        "Plex signed in, but the configured Plex URL is invalid",
        502,
      );
    return status();
  }

  function cancel() {
    pin = null;
    return status();
  }

  return {
    status,
    start,
    poll,
    cancel,
    get client() {
      return client;
    },
    get baseUrl() {
      return base;
    },
    get authFile() {
      return authFile;
    },
  };
}
