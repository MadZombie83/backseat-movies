import { setupDisplayControls, formatMovieTime, seekTargetSeconds } from "./display.mjs";
import { shouldSeekWhenPaused, calibratedDeviationMs } from "./pause-recovery.mjs";
import {
  bufferedSecondsAhead, hasStartupBuffer, makePlaybackTelemetry,
  projectPeerTelemetry, STREAM_CACHE_TARGET_SECONDS,
  STREAM_START_BUFFER_SECONDS, STREAM_PREFERRED_BUFFER_SECONDS,
  TELEMETRY_INTERVAL_MS,
} from "./playback-metrics.mjs";
import {
  VERSION,
  clockSample,
  bestClock,
  targetTime,
  correction,
  normalizeDelay,
  playerTargetTime,
  playerStartAt,
} from "./sync.mjs";
const $ = (id) => document.getElementById(id),
  v = $("video");
let ws,
  creds = JSON.parse(sessionStorage.getItem("pair") || "null"),
  state,
  id,
  host,
  seq = -1,
  samples = [],
  offset = 0,
  connected = false,
  media = null,
  prepared = false,
  playbackAuthorized = false,
  autoplayBlocked = false,
  objectURL,
  subURL,
  playTimer,
  lastPong = 0,
  peers = [],
  rtc,
  sharedMovie = null,
  sharedMode = false,
  nativeSharedMovie = null,
  pendingMovieOffer = null,
  plexConfigured = false,
  plexLibraries = [],
  plexMovies = [],
  plexAuthPending = false,
  plexAuthUrl = "",
  plexAuthCode = "",
  plexAuthTimer,
  controlsTimer;
const controllerOnly = () => $("controllerOnly").checked;
const requestedJoinCode = new URLSearchParams(location.search).get("join");
if (requestedJoinCode && /^\d{6}$/.test(requestedJoinCode)) {
  // An explicit invitation always takes priority over a previous room token.
  creds = null;
  try { sessionStorage.removeItem("pair"); } catch {}
  $("code").value = requestedJoinCode;
  history.replaceState(null, "", location.pathname);
}
let lanAddresses = [];
let preferredLanAddress = "";
let lastInviteUrl = "";
function isPrivateLanIPv4(host) {
  const parts = String(host).split(".").map(Number);
  return parts.length === 4 &&
    parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) &&
    (parts[0] === 10 ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168));
}
function normalizeInviteOrigin(value) {
  try {
    const url = new URL(String(value).trim());
    if ((url.protocol !== "http:" && url.protocol !== "https:") ||
        url.username || url.password || url.pathname !== "/" ||
        url.search || url.hash) return null;
    const host = url.hostname.toLowerCase();
    const lanName = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.(?:local|lan)$/i.test(host);
    return isPrivateLanIPv4(host) || lanName ? url.origin : null;
  } catch { return null; }
}
async function loadLanAddresses() {
  try {
    const response = await fetch("/connect-info", { cache: "no-store" });
    if (response.ok) {
      const data = await response.json();
      lanAddresses = Array.isArray(data.addresses) ? data.addresses : [];
      preferredLanAddress = typeof data.preferred === "string" ? data.preferred : "";
    }
  } catch {}
  const urls = [];
  const add = (value) => {
    const origin = normalizeInviteOrigin(value);
    if (origin && !urls.includes(origin)) urls.push(origin);
  };
  const port = location.port || (location.protocol === "https:" ? "443" : "80");
  if (preferredLanAddress) add(`${location.protocol}//${preferredLanAddress}:${port}`);
  add(location.origin);
  for (const ip of lanAddresses)
    add(`${location.protocol}//${ip}:${port}`);
  const choice = $("inviteAddress");
  const previous = choice.value.trim();
  $("inviteAddressChoices").replaceChildren(...urls.map((url) => {
    const option = document.createElement("option");
    option.value = url;
    option.textContent = url === urls[0] ? `${url} (suggested)` : url;
    return option;
  }));
  if (!previous || !normalizeInviteOrigin(previous)) choice.value = urls[0] || "";
  else choice.value = previous;
  renderInvite();
}
function renderInvite() {
  const card = $("inviteCard");
  const hasRoom = connected && creds?.code;
  $("roomEmptyCard").hidden = Boolean(hasRoom);
  $("roomGuestCard").hidden = !hasRoom || host === id;
  $("roomCode").textContent = creds?.code || "------";
  $("guestRoomCode").textContent = creds?.code || "------";
  if (!hasRoom || host !== id) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  const origin = normalizeInviteOrigin($("inviteAddress").value);
  $("pairing").textContent = "Scan to join · Same Wi-Fi or hotspot";
  if (!origin) {
    $("joinQr").textContent = "Select a suggested address or enter this parent's private LAN address.";
    $("inviteLink").value = "";
    return;
  }
  const invite = `${origin}/?join=${encodeURIComponent(creds.code)}`;
  if (invite === lastInviteUrl) return;
  lastInviteUrl = invite;
  $("inviteLink").value = invite;
  $("joinQr").replaceChildren();
  if (typeof window.qrcode === "function") {
    const qr = window.qrcode(0, "M");
    qr.addData(invite);
    qr.make();
    $("joinQr").innerHTML = qr.createSvgTag({ cellSize: 5, margin: 3, scalable: true });
  } else $("joinQr").textContent = invite;
}
const refreshInvite = () => { lastInviteUrl = ""; renderInvite(); };
$("inviteAddress").onchange = refreshInvite;
$("inviteAddress").oninput = refreshInvite;
$("copyInvite").onclick = async () => {
  const link = $("inviteLink").value;
  if (!link) return status("No local network address found for an invite.");
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(link);
    else {
      $("inviteLink").focus();
      $("inviteLink").select();
      if (!document.execCommand("copy")) throw Error("Copy failed");
    }
    status("Local join link copied. Share it only with devices on your Wi-Fi.");
  } catch { status("Select the join link and copy it manually."); }
};
$("copyCode").onclick = async () => {
  const code = creds?.code || $("code").value;
  if (!code) return status("Start a session before copying a room code.");
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(code);
    else throw Error("Copy unavailable");
    status(`Room code ${code} copied. Share it only with your screens.`);
  } catch { status(`Room code: ${code}`); }
};
$("joinCard").onclick = () => {
  const details = $("connectionDetails");
  details.open = true;
  $("code").focus();
  $("connectionSection").scrollIntoView({ behavior: "smooth", block: "center" });
};
let timingDelayMs = 0;
try { $("controllerOnly").checked = localStorage.getItem("backseatControllerOnly") === "true"; } catch {}
try {
  timingDelayMs = normalizeDelay(
    Number(localStorage.getItem("backseatTimingDelayMs")),
  );
} catch {}
const localTarget = () =>
  playerTargetTime(state, performance.now() + offset, timingDelayMs);
const localStartAt = () => playerStartAt(state, timingDelayMs);
const logs = [];
const log = (t) => {
  logs.push({ at: new Date().toISOString(), text: t });
  if (logs.length > 120) logs.shift();
  $("diagnostics").textContent = logs
    .slice(-6)
    .map((x) => x.text)
    .join("\n");
};
const status = (t) => {
  $("status").textContent = t;
  log(t);
};
const nativeConnectionState = (state, detail = "") => {
  try {
    window.BackseatNative?.connectionState?.(state, String(detail).slice(0, 180));
  } catch {}
};
const send = (m) => {
  if (ws?.readyState === 1) ws.send(JSON.stringify({ v: VERSION, ...m }));
};

function sharedMovieLabel(movie) {
  if (!movie) return "No movie shared yet. Select Share Movie on a source device.";
  const label = movie.provider === "plex" ? "Plex movie" : "Shared movie";
  return `${label} available: ${movie.name} (${movie.size} bytes)`;
}

function renderPlexPanel() {
  const joined = connected && !!creds;
  const parent = joined && host === id;
  const hasPlex = plexConfigured && joined;
  // The parent needs the panel even before sign-in, because that is where the
  // one-time Plex auth action lives. Every joined screen gets the picker once
  // the companion has a token.
  $("plexPanel").hidden = !joined || (!hasPlex && !parent);
  $("plexHint").hidden = plexConfigured || !joined || parent;
  if (!plexConfigured && !parent) {
    $("plexHint").textContent =
      "Plex is not signed in. Ask the parent to sign in on this companion.";
  }
  $("plexLibraryControls").hidden = !hasPlex;
  $("plexMovieField").hidden = !hasPlex;
  $("plexUseMovie").hidden = !hasPlex;
  $("plexStatus").hidden = !hasPlex;
  $("plexAuth").hidden = plexConfigured || !parent;
  $("plexSignIn").hidden = !parent || plexConfigured || plexAuthPending;
  $("plexOpenAuth").hidden = !parent || plexConfigured || !plexAuthUrl;
  $("plexCancelAuth").hidden = !parent || plexConfigured || !plexAuthPending;
  $("plexAuthStatus").textContent = plexAuthPending
    ? `Waiting for Plex sign-in${plexAuthCode ? ` (code ${plexAuthCode})` : ""}…`
    : "";
}

async function loadPlexLibraries() {
  const select = $("plexLibrary");
  const movieSelect = $("plexMovieSelect");
  $("plexStatus").textContent = "Loading Plex libraries…";
  movieSelect.replaceChildren(new Option("Choose a library first", ""));
  movieSelect.disabled = true;
  try {
    const response = await fetch("/api/plex/libraries", { cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Plex library request failed");
    plexLibraries = Array.isArray(data.libraries) ? data.libraries : [];
    select.replaceChildren(new Option("Choose a library", ""));
    for (const library of plexLibraries)
      select.add(new Option(library.title, library.id));
    select.disabled = !plexLibraries.length;
    if (!plexLibraries.length) {
      $("plexStatus").textContent = "The Plex server did not return a movie library.";
      return;
    }
    select.value = plexLibraries[0].id;
    await loadPlexMovies();
  } catch (error) {
    plexLibraries = [];
    select.replaceChildren(new Option("Plex unavailable", ""));
    select.disabled = true;
    $("plexStatus").textContent = error.message;
  }
}

async function loadPlexMovies() {
  const library = $("plexLibrary").value;
  const select = $("plexMovieSelect");
  plexMovies = [];
  select.replaceChildren(new Option("Loading movies…", ""));
  select.disabled = true;
  if (!library) {
    select.replaceChildren(new Option("Choose a library first", ""));
    return;
  }
  try {
    const response = await fetch(
      `/api/plex/libraries/${encodeURIComponent(library)}/movies`,
      { cache: "no-store" },
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Plex movie request failed");
    plexMovies = Array.isArray(data.movies) ? data.movies : [];
    select.replaceChildren(new Option("Choose a movie", ""));
    for (const movie of plexMovies) {
      const year = movie.year ? ` (${movie.year})` : "";
      select.add(new Option(`${movie.title}${year}`, movie.ratingKey));
    }
    select.disabled = !plexMovies.length;
    $("plexStatus").textContent = plexMovies.length
      ? `${plexMovies.length} movies in ${$("plexLibrary").selectedOptions[0]?.textContent || "library"}.`
      : "No movies found in this Plex library.";
  } catch (error) {
    select.replaceChildren(new Option("Plex unavailable", ""));
    $("plexStatus").textContent = error.message;
  }
}

async function selectPlexMovie() {
  const ratingKey = $("plexMovieSelect").value;
  if (!ratingKey) return status("Choose a Plex movie first.");
  if (!connected || !creds) return status("Join the room before choosing a Plex movie.");
  $("plexUseMovie").disabled = true;
  $("plexStatus").textContent = "Selecting Plex movie…";
  try {
    const response = await fetch("/api/plex/select", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ room: creds.code, token: creds.token, ratingKey }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Plex movie could not be selected");
    $("plexStatus").textContent = `Selected ${data.movie.name}.`;
    status("Plex movie selected. Prepare every playback screen, then press Play.");
  } catch (error) {
    $("plexStatus").textContent = error.message;
    status(error.message);
  } finally {
    $("plexUseMovie").disabled = false;
  }
}

function currentRoomPosition() {
  return state ? targetTime(state, performance.now() + offset) : v.currentTime;
}

function updatePlayerControls() {
  const parent = connected && host === id;
  for (const button of ["rewind", "playerToggle", "forward", "stop"])
    $(button).disabled = !parent;
  const playing = !!state?.playing;
  $("playerToggle").querySelector("use")
    .setAttribute("href", playing ? "#i-pause" : "#i-play");
  $("playerToggle").title = playing ? "Pause everyone" : "Play together";
  $("playerToggle").setAttribute("aria-label", playing ? "Pause everyone" : "Play together");
  $("playerToggle").classList.toggle("is-playing", playing);
}

function showPlayerControls(keep = false) {
  const screen = $("screen");
  screen.classList.remove("controls-hidden");
  clearTimeout(controlsTimer);
  if (keep) return;
  if (state?.playing && !v.paused)
    controlsTimer = setTimeout(() => {
      if (state?.playing && !v.paused) screen.classList.add("controls-hidden");
    }, 3500);
}

function seekBy(seconds) {
  if (!connected || host !== id || !state) return;
  send({
    type: "command",
    action: "seek",
    position: seekTargetSeconds(currentRoomPosition(), seconds, v.duration),
  });
}

$("playerToggle").onclick = () => {
  if (!connected || host !== id) return;
  send({
    type: "command",
    action: state?.playing ? "pause" : "play",
    position: currentRoomPosition(),
  });
};
$("rewind").onclick = () => seekBy(-10);
$("forward").onclick = () => seekBy(10);
$("stop").onclick = () => {
  if (connected && host === id) send({ type: "command", action: "stop", position: 0 });
};
for (const event of ["pointermove", "focusin"])
  $("screen").addEventListener(event, () => showPlayerControls());
$("screen").addEventListener("pointerdown", (event) => {
  if (event.target.closest("button")) return showPlayerControls();
  if ($("screen").classList.contains("controls-hidden")) showPlayerControls();
  else $("screen").classList.add("controls-hidden");
});
v.addEventListener("play", () => {
  updatePlayerControls();
  showPlayerControls();
});
v.addEventListener("pause", () => {
  updatePlayerControls();
  showPlayerControls(true);
});
for (const event of ["fullscreenchange", "webkitfullscreenchange"])
  document.addEventListener(event, () => showPlayerControls(true));
$("plexRefresh").onclick = () => void loadPlexLibraries();
$("plexLibrary").onchange = () => void loadPlexMovies();
$("plexUseMovie").onclick = () => void selectPlexMovie();
$("plexSignIn").onclick = () => void startPlexAuth();
$("plexOpenAuth").onclick = () => openPlexAuth(plexAuthUrl);
$("plexCancelAuth").onclick = () => void cancelPlexAuth();

async function loadPlexStatus() {
  try {
    const response = await fetch("/api/plex/status", { cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    plexConfigured = response.ok && data.configured === true;
    renderPlexPanel();
    if (plexConfigured) await loadPlexLibraries();
  } catch {
    plexConfigured = false;
    renderPlexPanel();
  }
}

function openPlexAuth(url) {
  if (!url) return;
  try {
    if (window.backseatDesktop?.openExternal) {
      void window.backseatDesktop.openExternal(url);
      return;
    }
    if (window.BackseatNative?.openExternal) {
      window.BackseatNative.openExternal(url);
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  } catch {}
}

async function plexAuthRequest(action) {
  if (!creds) throw new Error("Join the room first.");
  const response = await fetch(`/api/plex/auth/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ room: creds.code, token: creds.token }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Plex sign-in failed.");
  return data;
}

async function startPlexAuth() {
  if (!connected || host !== id) return status("Only the parent can sign in to Plex.");
  $("plexSignIn").disabled = true;
  try {
    const data = await plexAuthRequest("start");
    if (data.configured) {
      plexConfigured = true;
      plexAuthPending = false;
      plexAuthUrl = "";
      renderPlexPanel();
      await loadPlexLibraries();
      return;
    }
    plexAuthPending = true;
    plexAuthCode = data.code || "";
    plexAuthUrl = data.authUrl || "";
    renderPlexPanel();
    status(`Plex sign-in waiting${plexAuthCode ? ` (code ${plexAuthCode})` : ""}. Approve this device in Plex.`);
    if (plexAuthUrl) openPlexAuth(plexAuthUrl);
    pollPlexAuth();
  } catch (error) {
    $("plexAuthStatus").textContent = error.message;
    status(error.message);
  } finally {
    $("plexSignIn").disabled = false;
  }
}

async function pollPlexAuth() {
  clearTimeout(plexAuthTimer);
  if (!plexAuthPending || !creds) return;
  plexAuthTimer = setTimeout(async () => {
    try {
      const data = await plexAuthRequest("status");
      if (data.configured) {
        plexConfigured = true;
        plexAuthPending = false;
        plexAuthUrl = "";
        plexAuthCode = "";
        renderPlexPanel();
        await loadPlexLibraries();
        status("Plex is signed in. Choose a movie from any joined screen.");
        return;
      }
      if (!data.pending) {
        plexAuthPending = false;
        plexAuthUrl = "";
        plexAuthCode = "";
        renderPlexPanel();
        status("Plex sign-in expired. Start again from the parent screen.");
        return;
      }
      plexAuthCode = data.code || plexAuthCode;
      plexAuthUrl = data.authUrl || plexAuthUrl;
      renderPlexPanel();
      pollPlexAuth();
    } catch (error) {
      plexAuthPending = false;
      plexAuthUrl = "";
      plexAuthCode = "";
      renderPlexPanel();
      $("plexAuthStatus").textContent = error.message;
      status(error.message);
    }
  }, 2000);
}

async function cancelPlexAuth() {
  try { await plexAuthRequest("cancel"); } catch {}
  clearTimeout(plexAuthTimer);
  plexAuthPending = false;
  plexAuthUrl = "";
  plexAuthCode = "";
  renderPlexPanel();
  status("Plex sign-in canceled.");
}
const currentBufferedAheadMs = () =>
  Math.round(bufferedSecondsAhead(v.buffered, v.currentTime) * 1000);
const bufferedAt = (positionSeconds) =>
  hasStartupBuffer(v.buffered, positionSeconds, v.duration, v.readyState);
const ready = () => {
  send({
    type: "ready", ready: !controllerOnly() && prepared, media: controllerOnly() ? null : media,
    streaming: !controllerOnly() && sharedMode,
    bufferedAheadMs: currentBufferedAheadMs(),
    positionMs: Math.round(v.currentTime * 1000),
  });
  display.refresh();
};
function save() {
  sessionStorage.setItem("pair", JSON.stringify(creds));
}
function connect(create = false, resume = false) {
  let rejoinedNotice = resume;
  if (ws) ws.close();
  connected = false;
  display.refresh();
  seq = -1;
  samples = [];
  offset = 0;
  if (!resume) {
    prepared = false;
    playbackAuthorized = false;
    autoplayBlocked = false;
    clearTimeout(playTimer);
    v.pause();
  }
  nativeConnectionState("connecting", create ? "Starting a room" : "Joining a room");
  const socket = new WebSocket(
    `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}`,
  );
  ws = socket;
  socket.onopen = () => {
    lastPong = performance.now();
    send({
      type: "hello",
      create,
      code: creds?.code || $("code").value,
      token: create ? undefined : creds?.token,
      name: $("name").value,
      role: controllerOnly() ? "controller" : "play",
    });
    send({ type: "ping", t0: performance.now() });
  };
  socket.onmessage = async (e) => {
    if (ws !== socket) return;
    const m = JSON.parse(e.data);
    if (m.type === "welcome") {
      id = m.id;
      creds = { code: m.code, token: m.token };
      save();
      connected = true;
      nativeConnectionState("connected", `Room ${m.code}`);
      // The server is authoritative on role during a token rejoin. Sync the
      // checkbox before the shared-source block so a controller never tries
      // to decode (and a playback screen is never excluded from readiness).
      if (m.role && (m.role === "controller") !== controllerOnly()) {
        $("controllerOnly").checked = m.role === "controller";
        try {
          localStorage.setItem(
            "backseatControllerOnly",
            String(m.role === "controller"),
          );
        } catch {}
        if (m.role === "controller") {
          v.pause();
          v.removeAttribute("src");
          v.load();
          media = null;
          prepared = false;
          playbackAuthorized = false;
          sharedMode = false;
          $("media").textContent = "Controller only — no video loaded or playing";
        }
      }
      const previousSharedUrl = sharedMovie?.url || null;
      sharedMovie = m.sharedMovie || null;
      $("useShared").hidden = !sharedMovie;
      $("sharedStatus").textContent = sharedMovie
        ? sharedMovieLabel(sharedMovie)
        : "No movie shared by this companion; choose a local file.";
      // A real companion-shared movie is the default source on every screen,
      // even if a local file was selected in a previous session. A user may
      // explicitly pick a local fallback AFTER joining.
      if (!controllerOnly() && sharedMovie && (!sharedMode ||
          previousSharedUrl !== sharedMovie.url || !v.currentSrc)) {
        useSharedMovie();
      }
      if (nativeSharedMovie) send({ type: "offer-movie", movie: nativeSharedMovie });
      if (typeof m.plexConfigured === "boolean" && m.plexConfigured !== plexConfigured) {
        plexConfigured = m.plexConfigured;
        renderPlexPanel();
        if (plexConfigured) void loadPlexLibraries();
      }
      if (resume && !controllerOnly() && prepared && media) ready();
      $("connectionDetails").open = false;
      $("connectionPill").textContent = `Connected · ${m.code}`;
      $("connectionSection").classList.add("isConnected");
      void loadLanAddresses();
      display.refresh();
      $("code").value = m.code;
      $("pairing").textContent =
        `Open ${location.origin} on each screen. Join code: ${m.code}`;
      status(resume
        ? "Rejoined room; playback continues from the authoritative position."
        : "Paired. Tap Prepare on each screen, then parent presses Play.");
    }
    if (m.type === "error") {
      status(m.message);
      if (!connected) {
        nativeConnectionState("error", m.message);
        creds = null;
        sessionStorage.removeItem("pair");
        socket.close();
        // Never strand the user on a room panel with no way to try again.
        $("connectionDetails").open = true;
        $("connectionDetails").scrollIntoView({ block: "center" });
      }
    }
    if (m.type === "pong") {
      lastPong = performance.now();
      samples.push(clockSample(m.t0, m.server, lastPong));
      samples = samples.slice(-20);
      offset = bestClock(samples).offset;
    }
    if (m.type === "movie-offer") {
      if (host === id) {
        pendingMovieOffer = m;
        $("approveMovie").hidden = false;
        $("approveMovie").textContent = `Approve ${m.device}'s movie: ${m.name}`;
        status(`${m.device} offered ${m.name}. Approve to stream to room.`);
      }
    }
    if (m.type === "state") {
      const nextSource = m.sharedMovie || null;
      const sourceChanged = nextSource?.url !== sharedMovie?.url ||
        nextSource?.name !== sharedMovie?.name ||
        nextSource?.size !== sharedMovie?.size ||
        nextSource?.provider !== sharedMovie?.provider;
      if (sourceChanged) {
        sharedMovie = nextSource;
        $("useShared").hidden = !sharedMovie;
        $("sharedStatus").textContent = nextSource
          ? sharedMovieLabel(nextSource)
          : "No movie shared yet. Select Share Movie on a source device.";
        if (!sharedMovie && sharedMode) {
          // The source disconnected or stopped sharing. Drop the dead stream
          // instead of leaving a prepared screen pointed at an unreachable URL.
          clearTimeout(playTimer);
          v.pause();
          v.removeAttribute("src");
          v.load();
          sharedMode = false;
          media = null;
          prepared = false;
          playbackAuthorized = false;
          $("bufferedAhead").hidden = true;
          $("bufferPlan").hidden = true;
          $("media").textContent = "No movie loaded";
          ready();
        } else if (!controllerOnly() && sharedMovie) useSharedMovie();
      }
      host = m.host;
      peers = m.players;
      const wasPlexConfigured = plexConfigured;
      if (typeof m.plexConfigured === "boolean") plexConfigured = m.plexConfigured;
      renderInvite();
      renderPlexPanel();
      if (plexConfigured && !wasPlexConfigured) void loadPlexLibraries();
      updatePlayerControls();
      for (const b of ["play", "pause", "seek"])
        $(b).disabled = host !== id;
      if (!m.state.playing) showPlayerControls(true);
      $("deviceCount").textContent = m.players.length;
      $("players").replaceChildren(
        ...m.players.map((p) => {
          const li = document.createElement("li");
          const isParent = p.id === host;
          const isController = p.role === "controller";
          const isOffline = !p.online;
          li.className = `deviceCard${isParent ? " isParent" : ""}${isController ? " isController" : ""}${isOffline ? " isOffline" : ""}`;

          const icon = document.createElement("span");
          icon.className = "deviceIcon";
          icon.innerHTML = `<svg class="icon"><use href="#${isController ? "i-gamepad" : isParent ? "i-laptop" : "i-tablet"}"></use></svg>`;

          const name = document.createElement("span");
          name.className = "deviceName";
          name.textContent = `${p.name}${isParent ? " Parent" : ""}`;

          const detailBits = [];
          if (isParent) detailBits.push("parent");
          if (isController) detailBits.push("controller only");
          else if (isOffline) detailBits.push("disconnected");
          else if (p.ready) detailBits.push("prepared");
          else detailBits.push("needs preparation");
          if (p.drift != null) detailBits.push(`${p.drift} ms drift`);
          const detail = document.createElement("span");
          detail.className = "deviceDetail";
          detail.textContent = " · " + detailBits.join(" · ");

          li.dataset.status = isOffline ? "Offline" : isController ? "Controller" : p.ready ? "Ready" : "Needs prep";
          if (!isOffline && !isController && !p.ready) li.classList.add("statusNeedsPrep");
          if (isOffline) li.classList.add("statusOffline");
          if (isController) li.classList.add("statusController");
          li.setAttribute("aria-label", `${p.name} · ${detailBits.join(" · ")}`);

          li.append(icon, name, detail);
          if (host === id && isOffline && p.id !== host) {
            const remove = document.createElement("button");
            remove.type = "button";
            remove.className = "deviceRemove";
            remove.textContent = "Remove offline screen";
            remove.title = `Remove disconnected ${p.name} from this session so the remaining screens can resume`;
            remove.onclick = () => {
              if (!window.confirm(`Remove disconnected ${p.name}? They can join again with the room code.`)) return;
              send({ type: "remove-offline", to: p.id });
            };
            li.append(remove);
          }
          return li;
        }),
      );
      if (m.state.seq > seq) {
        seq = m.state.seq;
        state = m.state;
        clearTimeout(playTimer);
        if (controllerOnly()) {
          v.pause();
        } else if (!state.playing) {
          v.pause();
          v.playbackRate = 1;
          if (media) {
            const desired = Math.min(localTarget(), v.duration || 0);
            if (shouldSeekWhenPaused({
              reason: state.reason, actualSeconds: v.currentTime,
              targetSeconds: desired,
            })) v.currentTime = desired;
          }
        } else schedulePlay();
        // A seek outside cached media invalidates the previous preparation.
        // The new range needs time to download before the parent restarts.
        if (!controllerOnly() && sharedMode && media && state.reason === "seek" &&
            !bufferedAt(localTarget())) {
          prepared = false;
          ready();
          status("Seeking shared movie. Buffering the new position…");
        }
        display.refresh();
        updatePlayerControls();
        status(
          rejoinedNotice
            ? "Rejoined room; playback continues from the authoritative position."
            : autoplayBlocked
              ? "Tap Prepare on this screen to allow playback with sound."
              : state.reason,
        );
        rejoinedNotice = false;
      }
    }
    if (m.type === "signal") {
      try {
        await receiveSignal(m);
      } catch (err) {
        $("rtcStatus").textContent = "WebRTC probe failed: " + err.message;
      }
    }
  };
  socket.onclose = () => {
    if (ws !== socket) return;
    connected = false;
    updatePlayerControls();
    renderPlexPanel();
    nativeConnectionState("disconnected", creds ? "Room connection lost; reconnecting" : "Room connection lost");
    $("connectionPill").textContent = creds ? "Reconnecting" : "Not connected";
    if (!creds) $("connectionDetails").open = true;
    renderInvite();
    display.refresh();
    if (creds) {
      // A minimized window or a short network interruption must not stop the
      // movie. Keep the current local playback alive and rejoin the room; the
      // authoritative state will realign this screen when the socket returns.
      status("Connection lost. Playback continues locally while reconnecting…");
      setTimeout(() => {
        if (ws === socket) connect(false, true);
      }, 2000);
    } else if (!/Cannot reach|invalid|denied|code|room/i.test($("status").textContent)) {
      status("Not connected. Start a room or join with the six-digit code.");
    }
  };
  socket.onerror = () => {
    if (ws !== socket) return;
    nativeConnectionState("error", "Cannot reach companion");
    status(
      "Cannot reach companion. Check address, firewall, and hotspot isolation.",
    );
  };
}
function schedulePlay() {
  clearTimeout(playTimer);
  if (controllerOnly()) return;
  if (media && localStartAt() > performance.now() + offset)
    alignPosition(localTarget());
  playTimer = setTimeout(
    () => applyPlay(),
    Math.max(0, localStartAt() - (performance.now() + offset)),
  );
}
function alignPosition(position) {
  const target = Math.min(position, v.duration || 0);
  if (Math.abs(v.currentTime - target) > 0.08) v.currentTime = target;
}
async function applyPlay() {
  if (controllerOnly()) return;
  if (!media || !prepared) {
    send({ type: "buffer" });
    return;
  }
  const revision = seq;
  alignPosition(localTarget());
  try {
    await v.play();
  } catch (err) {
    // A newer pause/seek can interrupt an outstanding play promise.
    // That is not loss of the user's playback permission.
    if (revision !== seq || !state?.playing || !connected) return;
    if (err.name === "AbortError") {
      if (host === id)
        send({
          type: "command",
          action: "pause",
          position: targetTime(state, performance.now() + offset),
        });
      else {
        prepared = false;
        send({ type: "buffer" });
        setTimeout(recoverReadiness, 700);
      }
      status("Playback was interrupted. Parent can retry Play.");
      return;
    }
    prepared = false;
    if (err.name === "NotAllowedError") {
      playbackAuthorized = false;
      autoplayBlocked = true;
      ready();
      status("Tap Prepare on this screen to allow playback with sound.");
    } else {
      ready();
      status("Playback failed: " + err.message);
    }
  }
}
function useSharedMovie() {
  if (controllerOnly()) return status("Controller-only mode: this device does not decode or play the movie.");
  if (!sharedMovie || !connected) {
    status("Connect to a companion sharing a movie first.");
    return;
  }
  if (location.protocol === "https:" && sharedMovie.url.startsWith("http:")) {
    prepared = false;
    ready();
    return status(
      "This movie source is plain HTTP and cannot load on an HTTPS page. Use the companion's HTTP address or enable TLS on the source device.",
    );
  }
  prepared = false;
  playbackAuthorized = false;
  autoplayBlocked = false;
  media = null;
  ready();
  v.pause();
  if (objectURL) URL.revokeObjectURL(objectURL);
  objectURL = null;
  $("file").value = "";
  sharedMode = true;
  v.src = sharedMovie.url;
  v.load();
  $("media").textContent = `Streaming: ${sharedMovie.name} · ${sharedMovie.size} bytes · awaiting playable metadata`;
  $("bufferedAhead").hidden = false;
  $("bufferPlan").hidden = false;
  status("Movie connected. Buffering begins immediately; tap Prepare to authorize playback.");
}
$("useShared").onclick = useSharedMovie;
$("file").onchange = () => {
  sharedMode = false;
  $("bufferedAhead").hidden = true;
  $("bufferPlan").hidden = true;
  prepared = false;
  playbackAuthorized = false;
  autoplayBlocked = false;
  media = null;
  ready();
  v.pause();
  if (objectURL) URL.revokeObjectURL(objectURL);
  const f = $("file").files[0];
  if (!f) return;
  objectURL = URL.createObjectURL(f);
  v.src = objectURL;
  $("media").textContent = f.name + " · " + f.size + " bytes";
};
function acceptVideoMetadata() {
  const file = $("file").files[0];
  const size = sharedMode ? sharedMovie?.size : file?.size;
  if (!Number.isSafeInteger(size) || !Number.isFinite(v.duration) ||
      v.duration <= 0) return;
  // Some browsers fire loadedmetadata with unknown duration and only learn
  // the duration from the MP4 index later; accept durationchange as well.
  media = { size, duration: v.duration };
  $("media").textContent =
    `${sharedMode ? "Streaming: " : ""}${sharedMode ? sharedMovie.name : file?.name || "Movie"} · ${size} bytes · ${v.duration.toFixed(1)} seconds`;
  if (sharedMode) {
    $("sharedStatus").textContent =
      `Shared movie decoded: ${sharedMovie.name}. Tap Prepare on this screen.`;
    status("Shared video metadata loaded. Prepare this screen to join playback.");
  }
}
v.addEventListener("loadedmetadata", acceptVideoMetadata);
v.addEventListener("durationchange", acceptVideoMetadata);
v.onerror = () => {
  prepared = false;
  playbackAuthorized = false;
  media = null;
  ready();
  const code = v.error?.code;
  const description = code === 2 ? "network error reading movie bytes" :
    code === 3 ? "video/audio decoding error" :
    code === 4 ? "video format or codec not supported" :
    "unknown media error";
  status(sharedMode
    ? `Shared movie announced but playback failed: ${description} (code ${code || "?"}). Try another MP4 with H.264/AAC, or remux this movie with FFmpeg faststart on the laptop.`
    : `This browser cannot play this file: ${description}.`);
};
$("prepare").onclick = async () => {
  if (controllerOnly()) return status("Controller only: no video preparation is needed. Parent playback controls remain available.");
  if (state?.playing && prepared)
    return status(
      "This screen is already playing. Use the parent controls to pause.",
    );
  if (!media) {
    if (sharedMovie && !sharedMode) {
      useSharedMovie();
      return status("Switching to the companion's shared movie. Preparing once the video metadata loads.");
    }
    return status(sharedMode
      ? `Shared movie is announced, but the video has not loaded: networkState=${v.networkState}, readyState=${v.readyState}, error=${v.error?.code ?? "none"}. Check the movie format or try a faststart MP4.`
      : "Select a playable movie first.");
  }
  status("Preparing playback permission and shared movie buffer…");
  let pending = true;
  const watchdog = setTimeout(() => {
    if (pending) status(
      `Video is still waiting for playable data (readyState=${v.readyState}, networkState=${v.networkState}). This may be a codec or MP4 file-layout issue.`,
    );
  }, 7000);
  try {
    await v.play();
    v.pause();
    playbackAuthorized = true;
    autoplayBlocked = false;
    prepared = !sharedMode || bufferedAt(v.currentTime);
    ready();
    status(prepared
      ? "This screen is prepared. Parent can start when everyone is ready."
      : `Playback authorized. Waiting for at least ${STREAM_START_BUFFER_SECONDS}s playable video (prefer ${STREAM_PREFERRED_BUFFER_SECONDS}s if browser allows)…`);
  } catch (err) {
    status("Playback was blocked: " + err.message);
  } finally {
    pending = false;
    clearTimeout(watchdog);
  }
};
// Sharing is native on installed platforms. The web player never receives
// filesystem access: Android picks an SAF URI and serves it locally; Electron
// picks an on-disk movie via a privileged, origin-checked IPC handler.
function announceNativeSource(movie) {
  if (!movie || typeof movie.name !== "string" || typeof movie.url !== "string" ||
      !Number.isSafeInteger(movie.size)) return;
  nativeSharedMovie = { url: movie.url, name: movie.name, size: movie.size };
  status(`Sharing ${movie.name} from this device. ${connected ? "Offering it to the room…" : "Join a session to offer it."}`);
  if (connected) send({ type: "offer-movie", movie: nativeSharedMovie });
}
window.backseatReceiveNativeShare = announceNativeSource;
$("shareMovie").onclick = async () => {
  if (window.backseatDesktop?.shareMovie) {
    try {
      const movie = await window.backseatDesktop.shareMovie();
      if (movie) {
        status(`Companion sharing ${movie.name}. All playback screens should load the stream.`);
      }
    } catch (err) { status("Sharing failed: " + err.message); }
  } else if (window.BackseatNative?.pickMovie) {
    window.BackseatNative.pickMovie();
    status("Choose a movie on this device. The parent may need to approve its source.");
  } else {
    status("Movie hosting requires the installed Android/Fire or Linux/Windows app. Web-only clients can play a shared movie but cannot open a local streaming socket.");
  }
};
$("approveMovie").onclick = () => {
  if (!pendingMovieOffer || host !== id) return;
  send({ type: "approve-movie", from: pendingMovieOffer.from });
  $("approveMovie").hidden = true;
  status(`Approving ${pendingMovieOffer.name} from ${pendingMovieOffer.device}…`);
  pendingMovieOffer = null;
};
$("controllerOnly").onchange = () => {
  document.body.classList.toggle("controllerMode", controllerOnly());
  const role = controllerOnly() ? "controller" : "play";
  try { localStorage.setItem("backseatControllerOnly", String(controllerOnly())); } catch {}
  clearTimeout(playTimer);
  v.pause();
  prepared = false;
  playbackAuthorized = false;
  media = null;
  if (controllerOnly()) {
    v.removeAttribute("src");
    v.load();
    $("media").textContent = "Controller only — no video loaded or playing";
    $("bufferedAhead").hidden = true;
    $("bufferPlan").hidden = true;
    status("Controller-only mode enabled. This screen won't block movie readiness.");
  } else {
    status("Playback mode enabled. Preparing a shared movie if one is available.");
  }
  if (connected) send({ type: "role", role });
  if (!controllerOnly() && sharedMovie && connected) useSharedMovie();
  ready();
};
$("create").onclick = () => {
  creds = null;
  connect(true);
};
$("join").onclick = () => {
  creds = { code: $("code").value };
  connect();
};
$("connectionDetails").addEventListener("toggle", () => {
  if ($("connectionDetails").open) $("code").focus();
});
for (const action of ["play", "pause", "seek"])
  $(action).onclick = () =>
    send({
      type: "command",
      action,
      position:
        action === "seek"
          ? Number($("position").value)
          : state
            ? targetTime(state, performance.now() + offset)
            : v.currentTime,
    });

function renderTiming() {
  $("timing").value = timingDelayMs;
  $("timingValue").textContent =
    timingDelayMs === 0
      ? "No timing adjustment"
      : `${Math.abs(timingDelayMs)} ms ${timingDelayMs > 0 ? "later" : "earlier"}`;
  $("fsTimingValue").textContent = `${timingDelayMs > 0 ? "+" : ""}${timingDelayMs} ms`;
}
function setTiming(value) {
  if (controllerOnly()) return status("Controller-only screens do not need video timing calibration.");
  timingDelayMs = normalizeDelay(value);
  try {
    localStorage.setItem("backseatTimingDelayMs", String(timingDelayMs));
  } catch {}
  renderTiming();
  // Apply a nudge immediately, even when smaller than the automatic deadband.
  if (state && media) {
    v.currentTime = Math.min(v.duration || 0, localTarget());
    v.playbackRate = 1;
    if (state.playing && v.paused && prepared) schedulePlay();
  }
  log(`This screen timing: ${timingDelayMs} ms later than room`);
}
$("timing").oninput = () => setTiming(Number($("timing").value));
$("earlier").onclick = () => setTiming(timingDelayMs - 5);
$("later").onclick = () => setTiming(timingDelayMs + 5);
$("timingReset").onclick = () => setTiming(0);
$("fsEarlier").onclick = () => setTiming(timingDelayMs - 5);
$("fsLater").onclick = () => setTiming(timingDelayMs + 5);
renderTiming();
void loadPlexStatus();
document.body.classList.toggle("controllerMode", controllerOnly());
$("volume").oninput = () => {
  v.volume = Number($("volume").value);
};
$("subs").onchange = () => {
  v.querySelectorAll("track").forEach((t) => t.remove());
  if (subURL) URL.revokeObjectURL(subURL);
  const f = $("subs").files[0];
  if (!f) return;
  subURL = URL.createObjectURL(f);
  const t = document.createElement("track");
  t.kind = "subtitles";
  t.label = "My subtitles";
  t.srclang = "en";
  t.src = subURL;
  t.default = true;
  v.append(t);
  t.track.mode = "showing";
};
let bufferTimer;
const buffer = () => {
  clearTimeout(bufferTimer);
  bufferTimer = setTimeout(() => {
    if (state?.playing && prepared && v.readyState < 3) {
      prepared = false;
      send({ type: "buffer" });
    }
  }, 500);
};
v.onwaiting = buffer;
v.onstalled = buffer;
function recoverReadiness() {
  clearTimeout(bufferTimer);
  if (
    !prepared &&
    playbackAuthorized &&
    media &&
    connected &&
    v.readyState >= 3 &&
    (!sharedMode || bufferedAt(v.currentTime))
  ) {
    prepared = true;
    ready();
    status("This screen is ready again. Parent can press Play.");
  }
}
v.oncanplay = recoverReadiness;
v.onplaying = () => clearTimeout(bufferTimer);
v.onended = () => {
  prepared = false;
  ready();
};
$("buffer").onclick = () => {
  prepared = false;
  send({ type: "buffer" });
  // The simulated stall ends without a real decoder canplay event.
  setTimeout(recoverReadiness, 700);
};
setInterval(() => {
  // Background tabs and minimized windows deliberately throttle timers. Do
  // not mistake that throttling for a dead room connection.
  if (document.hidden) {
    lastPong = performance.now();
    return;
  }
  if (ws?.readyState === 1) {
    if (performance.now() - lastPong > 9000) {
      ws.close();
      return;
    }
    send({ type: "ping", t0: performance.now() });
  }
}, 1000);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  lastPong = performance.now();
  if (ws?.readyState === 1) send({ type: "ping", t0: performance.now() });
  if (!controllerOnly() && prepared && media && state?.playing && v.paused && !v.seeking)
    schedulePlay();
});

// Send position samples 4×/sec, and continuously verify that Prepare has
// enough actual browser-buffered media. Avoid falsely calling a 60s target a
// guaranteed managed cache: <video> controls its own buffering policy.
setInterval(() => {
  if (!controllerOnly() && sharedMode && !media) {
    $("bufferPlan").textContent = `Waiting for video metadata from companion: networkState=${v.networkState}, readyState=${v.readyState}, error=${v.error?.code ?? "none"}. If this persists, the movie may require MP4 faststart remuxing or H.264/AAC conversion.`;
  }
  if (!controllerOnly() && sharedMode && media) {
    const seconds = bufferedSecondsAhead(v.buffered, v.currentTime);
    $("bufferedAhead").textContent =
      `Browser buffer: ${seconds.toFixed(1)}s ahead; 60s desired window (browser-controlled)`;
    $("bufferPlan").textContent = prepared
      ? `Ready with ≥${STREAM_START_BUFFER_SECONDS}s playable video (${STREAM_PREFERRED_BUFFER_SECONDS}s preferred). Browser-controlled buffer: ${seconds.toFixed(1)}s; ${STREAM_CACHE_TARGET_SECONDS}s managed cache is not yet active.`
      : `Preparing: ${seconds.toFixed(1)}s / ${STREAM_START_BUFFER_SECONDS}s minimum to start (${STREAM_PREFERRED_BUFFER_SECONDS}s preferred, if browser allows).`;
    if (playbackAuthorized && !prepared && connected)
      recoverReadiness();
  }
  if (!controllerOnly() && connected && media && state && ws?.readyState === 1) {
    const metrics = makePlaybackTelemetry({
      positionSeconds: v.currentTime,
      durationSeconds: v.duration,
      rate: v.playbackRate,
      paused: v.paused,
      seeking: v.seeking,
      readyState: v.readyState,
      buffered: v.buffered,
      timingDelayMs,
      clockRttMs: bestClock(samples)?.rtt ?? null,
    });
    if (metrics) send({
      type: "telemetry",
      ...metrics,
      drift: localTarget() - v.currentTime,
    });
  }
  if (connected) renderPeerPositions();
}, TELEMETRY_INTERVAL_MS);

function renderPeerPositions() {
  const nowServer = performance.now() + offset;
  const roomMs = state ? targetTime(state, nowServer) * 1000 : null;
  const list = [];
  for (const p of peers) {
    if (p.role === "controller") {
      list.push(`${p.name}${p.id === id ? " (this screen)" : ""}: controller only · no movie playback`);
      continue;
    }
    const projected = p.online
      ? projectPeerTelemetry(p.playback, nowServer, p.media?.duration) : null;
    const age = projected ? `${Math.round(projected.ageMs)}ms old` : "not reporting";
    const position = projected
      ? formatMovieTime(projected.positionMs / 1000) : "--:--:--.---";
    const calibrationMs = p.playback?.timingDelayMs ?? 0;
    const relative = projected && roomMs !== null
      ? calibratedDeviationMs({
          roomPositionMs: roomMs,
          playbackPositionMs: projected.positionMs,
          timingDelayMs: calibrationMs,
        }) : null;
    const deviation = relative === null ? ""
      : ` · ${relative >= 0 ? "+" : ""}${relative}ms vs calibrated target (cal ${calibrationMs}ms)`;
    const statusText = !p.online ? "offline" :
      !projected ? "waiting/stale" : projected.buffering ? "buffering" :
      projected.paused ? "paused" : "playing";
    const bufferLabel = projected
      ? ` · buffer ${(projected.bufferedAheadMs / 1000).toFixed(1)}s` : "";
    const label = `${p.name}${p.id === id ? " (this screen)" : ""}: ${position} · ${statusText}${deviation}${bufferLabel} · ${age}`;
    list.push(label);
  }
  $("peerPlayback").replaceChildren(...list.map((label) => {
    const li = document.createElement("li");
    li.textContent = label;
    return li;
  }));
  $("fsPeerPlayback").replaceChildren(...list.map((label) => {
    const div = document.createElement("div");
    div.textContent = label;
    return div;
  }));
  $("fsSyncStatus").textContent = state
    ? `Room ${formatMovieTime(roomMs / 1000)} · network RTT ${(bestClock(samples)?.rtt ?? 0).toFixed(1)}ms`
    : "Waiting for a synchronized room";
}
setInterval(() => {
  if (!connected || !state || controllerOnly()) return;
  const drift = localTarget() - v.currentTime;
  const c = correction(drift);
  if (
    state.playing &&
    prepared &&
    performance.now() + offset >= localStartAt() &&
    !v.paused &&
    !v.seeking &&
    v.readyState >= 3
  ) {
    if (c.seek) {
      v.playbackRate = 1;
      v.currentTime = Math.min(v.duration, localTarget());
    } else v.playbackRate = c.rate;
  }
  $("sync").textContent =
    `${state.playing ? "Playing" : "Paused"} · drift ${Math.round(drift * 1000)} ms · clock RTT ${Math.round(bestClock(samples)?.rtt || 0)} ms · this screen: ${$("timingValue").textContent.toLowerCase()}`;
}, 250);
function peer(to) {
  rtc?.close();
  rtc = new RTCPeerConnection({ iceServers: [] });
  rtc.onconnectionstatechange = () => {
    $("rtcStatus").textContent = "WebRTC: " + rtc.connectionState;
  };
  rtc.ondatachannel = (e) => {
    e.channel.onmessage = () => {
      e.channel.send("pong");
      $("rtcStatus").textContent = "WebRTC data received; direct path works";
    };
  };
  return rtc;
}
async function description() {
  await new Promise((resolve) => {
    if (rtc.iceGatheringState === "complete") return resolve();
    const timer = setTimeout(resolve, 4000);
    rtc.addEventListener("icegatheringstatechange", () => {
      if (rtc.iceGatheringState === "complete") {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  return rtc.localDescription.toJSON();
}
$("rtc").onclick = async () => {
  try {
    const to = peers.find((p) => p.id !== id && p.online)?.id;
    if (!to) throw Error("Join another screen first");
    const pc = peer(to),
      dc = pc.createDataChannel("probe");
    dc.onopen = () => dc.send("ping");
    dc.onmessage = () => {
      $("rtcStatus").textContent = "WebRTC round trip passed";
    };
    await pc.setLocalDescription(await pc.createOffer());
    send({ type: "signal", to, data: await description() });
  } catch (err) {
    $("rtcStatus").textContent = err.message;
  }
};
async function receiveSignal(m) {
  if (m.data.type === "offer") {
    const pc = peer(m.from);
    await pc.setRemoteDescription(m.data);
    await pc.setLocalDescription(await pc.createAnswer());
    send({ type: "signal", to: m.from, data: await description() });
  } else if (m.data.type === "answer" && rtc)
    await rtc.setRemoteDescription(m.data);
}
const capabilities = {
  secureContext: isSecureContext,
  serviceWorker: "serviceWorker" in navigator,
  webRTC: "RTCPeerConnection" in window,
  wakeLock:
    isSecureContext && typeof navigator.wakeLock?.request === "function",
  fullscreen: !!(
    $("screen").requestFullscreen || $("screen").webkitRequestFullscreen
  ),
  frameCallback: "requestVideoFrameCallback" in HTMLVideoElement.prototype,
  h264: v.canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"'),
  userAgent: navigator.userAgent,
};
$("capabilities").textContent = JSON.stringify(capabilities, null, 2);
if ("serviceWorker" in navigator && isSecureContext)
  navigator.serviceWorker
    .register("/sw.js")
    .then(() =>
      log(
        "Offline shell worker registered; reload once before testing offline",
      ),
    )
    .catch((e) => log("Offline shell failed: " + e.message));
else
  log(
    "Offline shell unavailable on this origin. LAN HTTP needs trusted HTTPS for PWA caching.",
  );
$("download").onclick = () => {
  const u = URL.createObjectURL(
    new Blob(
      [
        JSON.stringify(
          {
            capabilities,
            logs,
            clock: bestClock(samples),
            timingDelayMs,
            drift: state ? localTarget() - v.currentTime : null,
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    ),
  );
  const a = document.createElement("a");
  a.href = u;
  a.download = "backseat-diagnostics.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
};
const display = setupDisplayControls({
  doc: document,
  nav: navigator,
  video: v,
  clock: $("movieTime"),
  fallbackButton: $("wakeFallback"),
  screen: $("screen"),
  button: $("fullscreen"),
  exitButton: $("exitFullscreen"),
  checkbox: $("keepAwake"),
  wakeStatus: $("wakeStatus"),
  fullscreenStatus: $("fullscreenStatus"),
  sessionActive: () => connected && media && playbackAuthorized && !v.ended,
  log,
});
if (requestedJoinCode && /^\d{6}$/.test(requestedJoinCode)) connect();
else if (creds) connect();
