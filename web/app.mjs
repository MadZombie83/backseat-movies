import qrcode from "./vendor/qrcode.mjs";
import { setupDisplayControls } from "./display.mjs";
import { setupBugReport } from "./bug-report-ui.mjs";
import {
  VERSION,
  clockSample,
  bestClock,
  estimateClockOffset,
  targetTime,
  correction,
  normalizeDelay,
  playerTargetTime,
  playerStartAt,
} from "./sync.mjs";
const params = new URLSearchParams(location.search);
const tvViewer = params.get("tv") === "1" && window.parent !== window;
if (tvViewer) document.body.classList.add("tv-viewer");
setupBugReport({
  win: window,
  doc: document,
  getContext: () => ({
    desktop: !!window.backseatDesktop,
    view: !connected ? "lobby" : id === host ? "room (host)" : "room (viewer)",
    playback: state ? (state.playing ? "playing" : "paused") : "idle",
    tvViewer,
  }),
});
const $ = (id) => document.getElementById(id),
  v = $("video");
let ws,
  creds = JSON.parse(sessionStorage.getItem("pair") || "null"),
  state,
  id,
  host,
  seq = -1,
  mediaRevision = 0,
  samples = [],
  offset = 0,
  connected = false,
  viewerPause = false,
  media = null,
  sharedMovie,
  prepared = false,
  playbackAuthorized = false,
  autoplayBlocked = false,
  objectURL,
  subURL,
  playTimer,
  lastPong = 0,
  peers = [],
  rtc;
let timingDelayMs = 0;
let timingRevision = 0;
let timingPort;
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
const send = (m) => {
  if (ws?.readyState === 1)
    ws.send(JSON.stringify({ v: VERSION, mediaRevision, ...m }));
};
const canPlay = (codec) =>
  !!v.canPlayType(`video/mp4; codecs="${codec}, mp4a.40.2"`);
const avcFormat = 'video/mp4; codecs="avc1.640029, mp4a.40.2"';
const mseAvc = () =>
  [window.MediaSource, window.ManagedMediaSource].some((source) =>
    source?.isTypeSupported(avcFormat),
  );
const nativeHls = () => !!v.canPlayType("application/vnd.apple.mpegurl");
const playback = {
  avc: canPlay("avc1.640029"),
  hevc: canPlay("hvc1.1.6.L123.B0"),
  hls: canPlay("avc1.640029") && (nativeHls() || mseAvc()),
};
let hlsPlayer;
let plexDirect = false;
let reportedRevision = -1;

function reportPictureProblem() {
  if (!connected || !plexDirect || reportedRevision === mediaRevision) return;
  reportedRevision = mediaRevision;
  send({ type: "picture-problem" });
  status("Asking the host for a compatible picture…");
}

const ready = () => {
  updateMovieControls();
  if (!prepared) $("setupPanel").open = true;
  send({ type: "ready", ready: prepared, media });
  display.refresh();
};
function save() {
  sessionStorage.setItem("pair", JSON.stringify(creds));
}
function clearRoom(message) {
  const previous = ws;
  ws = undefined;
  previous?.close();
  clearTimeout(playTimer);
  connected = false;
  creds = null;
  sessionStorage.removeItem("pair");
  id = host = state = undefined;
  seq = -1;
  mediaRevision = 0;
  plexDirect = false;
  reportedRevision = -1;
  peers = [];
  viewerPause = prepared = playbackAuthorized = autoplayBlocked = false;
  v.pause();
  v.playbackRate = 1;
  setSharedMovie(undefined);
  $("code").value = "";
  $("pairing").textContent = "";
  $("players").replaceChildren();
  $("sync").textContent = "Waiting for session";
  $("setupPanel").open = true;
  updateMovieControls();
  display.refresh();
  status(message);
}

function connect(create = false, launch) {
  if (ws) ws.close();
  connected = false;
  $("setupPanel").open = true;
  peers = [];
  seq = -1;
  mediaRevision = 0;
  plexDirect = false;
  reportedRevision = -1;
  state = undefined;
  samples = [];
  offset = 0;
  prepared = false;
  playbackAuthorized = false;
  autoplayBlocked = false;
  clearTimeout(playTimer);
  v.pause();
  updateMovieControls();
  display.refresh();
  status(create ? "Creating room…" : "Joining room…");
  const socket = new WebSocket(
    `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}`,
  );
  ws = socket;
  socket.onopen = () => {
    lastPong = performance.now();
    send({
      type: "hello",
      movieUpdates: true,
      playback,
      create,
      launch,
      code: creds?.code || $("code").value,
      token: create ? undefined : creds?.token,
      name: $("name").value,
    });
    send({ type: "ping", t0: performance.now() });
  };
  socket.onmessage = async (e) => {
    if (ws !== socket) return;
    const m = JSON.parse(e.data);
    if (m.type === "room-ended" || m.type === "room-left") {
      clearRoom(
        m.type === "room-ended"
          ? "The host ended the room."
          : "You left the room.",
      );
      return;
    }
    if (m.type === "welcome") {
      id = m.id;
      creds = { code: m.code, token: m.token };
      save();
      connected = true;
      mediaRevision = m.mediaRevision ?? 0;
      setSharedMovie(m.sharedMovie);
      display.refresh();
      $("code").value = m.code;
      $("pairing").textContent =
        location.hostname === "127.0.0.1"
          ? `Join code: ${m.code}. On other screens, use the host’s local network address.`
          : `Open ${location.origin} on each screen. Join code: ${m.code}`;
      if (desktopHost) {
        desktop
          .addresses()
          .then((addresses) => {
            if (ws !== socket || !addresses.length) return;
            $("pairing").textContent =
              `Enter ${addresses.join(" or ")} on each screen. Join code: ${m.code}`;
          })
          .catch(() => {});
      }
      status("Room connected.");
    }
    if (m.type === "movie-changed" && m.mediaRevision > mediaRevision) {
      mediaRevision = m.mediaRevision;
      clearTimeout(playTimer);
      clearTimeout(bufferTimer);
      prepared = playbackAuthorized = autoplayBlocked = false;
      v.pause();
      v.playbackRate = 1;
      setSharedMovie(m.sharedMovie);
      $("setupPanel").open = true;
      updateMovieControls();
      display.refresh();
    }
    if (m.type === "error") {
      reportedRevision = -1;
      status(m.message);
      if (!connected) {
        clearRoom(m.message);
      }
    }
    if (m.type === "pong") {
      lastPong = performance.now();
      samples.push(clockSample(m.t0, m.server, lastPong));
      samples = samples.slice(-20);
      const estimate = estimateClockOffset(samples);
      offset =
        samples.length < 4 || !state?.playing
          ? estimate
          : offset + Math.max(-5, Math.min(5, estimate - offset));
    }
    if (m.type === "state") {
      host = m.host;
      plexDirect = m.plexDirect === true;
      $("pictureProblem").hidden = !plexDirect;
      peers = m.players;
      viewerPause = m.viewerPause === true;
      $("players").replaceChildren(
        ...m.players.map((p) => {
          const li = document.createElement("li");
          const name = document.createElement("strong");
          name.textContent = `${p.name}${p.id === id ? " (You)" : ""}${p.id === host ? " · Host" : ""}`;
          const readiness = document.createElement("span");
          readiness.classList.toggle("complete", p.online && p.ready);
          readiness.textContent = ` · ${p.online ? (p.ready ? "ready" : "not ready") : "disconnected"}${p.drift == null ? "" : ` · ${p.drift} ms drift`}`;
          li.append(name, readiness);
          if (id === host && !p.online && p.id !== host) {
            const remove = document.createElement("button");
            remove.type = "button";
            remove.textContent = "Remove screen";
            remove.setAttribute("aria-label", "Remove " + p.name);
            remove.onclick = () => send({ type: "remove-screen", id: p.id });
            li.append(" ", remove);
          }
          return li;
        }),
      );
      if (m.state.seq > seq) {
        if (m.state.reason?.startsWith("Plex could not convert"))
          reportedRevision = -1;
        seq = m.state.seq;
        state = m.state;
        clearTimeout(playTimer);
        if (!state.playing) {
          v.pause();
          v.playbackRate = 1;
          if (media) v.currentTime = Math.min(localTarget(), v.duration || 0);
        } else schedulePlay();
        display.refresh();
        status(
          m.state.seq === 1
            ? media
              ? "Prepare this screen to get ready."
              : "Once your movie loads, prepare this screen."
            : autoplayBlocked
              ? "Tap Prepare on this screen to allow playback with sound."
              : ({
                  play: "Playing together",
                  pause: "Paused",
                  seek: "Position updated",
                }[state.reason] ?? state.reason),
        );
      }
      updateMovieControls();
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
    $("setupPanel").open = true;
    prepared = false;
    updateMovieControls();
    display.refresh();
    playbackAuthorized = false;
    clearTimeout(playTimer);
    v.pause();
    if (creds?.token) status("Connection lost. Everyone pauses. Reconnecting…");
    if (creds?.token)
      setTimeout(() => {
        if (ws === socket) connect();
      }, 2000);
  };
  socket.onerror = () => {
    if (ws === socket)
      status("Cannot reach the host. Check the address, Wi-Fi, and firewall.");
  };
}
function setSharedMovie(movie) {
  if (!movie && !sharedMovie) return;
  hlsPlayer?.destroy();
  hlsPlayer = undefined;
  sharedMovie = movie;
  media = null;
  if (objectURL) URL.revokeObjectURL(objectURL);
  objectURL = undefined;
  $("file").value = "";
  $("file").disabled = !!movie;
  $("localPicker").hidden = !!movie || desktopHost;
  if (movie) {
    $("media").textContent = "Streaming: " + movie.name;
    if (movie.delivery === "hls" && mseAvc()) {
      v.removeAttribute("src");
      v.load();
      void attachHls(movie);
    } else {
      v.src = movie.url;
    }
  } else {
    v.removeAttribute("src");
    v.load();
    $("media").textContent = "Choose a local movie.";
  }
}
async function attachHls(movie) {
  try {
    await import("./vendor/hls.light.min.js");
    if (sharedMovie !== movie) return;
    if (!globalThis.Hls?.isSupported()) {
      if (!nativeHls()) throw new Error("HLS is unavailable");
      v.src = movie.url;
      return;
    }
    hlsPlayer = new globalThis.Hls({
      enableWorker: false,
      backBufferLength: 30,
    });
    hlsPlayer.on(globalThis.Hls.Events.ERROR, (_, failure) => {
      if (!failure.fatal || sharedMovie !== movie) return;
      prepared = playbackAuthorized = false;
      media = null;
      ready();
      status(
        "This screen could not load the Plex compatibility stream. Check Plex and try reconnecting.",
      );
    });
    hlsPlayer.loadSource(movie.url);
    hlsPlayer.attachMedia(v);
  } catch {
    if (sharedMovie === movie)
      status("This screen could not open the Plex compatibility stream.");
  }
}

function schedulePlay() {
  clearTimeout(playTimer);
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
  if (!media || !prepared) {
    send({ type: "buffer" });
    return;
  }
  const revision = seq;
  const source = v.src;
  const socket = ws;
  alignPosition(localTarget());
  try {
    await v.play();
  } catch (err) {
    // A newer pause/seek can interrupt an outstanding play promise.
    // That is not loss of the user's playback permission.
    if (
      revision !== seq ||
      source !== v.src ||
      socket !== ws ||
      !state?.playing ||
      !connected
    )
      return;
    if (err.name === "AbortError") {
      if (host === id)
        send({
          type: "command",
          action: "pause",
          position: targetTime(state, performance.now() + offset),
        });
      else {
        prepared = false;
        $("setupPanel").open = true;
        send({ type: "buffer" });
        setTimeout(recoverReadiness, 700);
      }
      status("Playback was interrupted. The host can press Play again.");
      return;
    }
    prepared = false;
    $("setupPanel").open = true;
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
$("file").onchange = () => {
  if (sharedMovie) return;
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
v.onloadedmetadata = () => {
  const f = sharedMovie || $("file").files[0];
  if (!f) return;
  const duration = f.duration || v.duration;
  if (!Number.isFinite(duration) || duration <= 0) return;
  media = { size: f.size, duration };
  updateMovieControls();
  if (sharedMovie && state && !state.playing) alignPosition(localTarget());
  $("media").textContent =
    `${sharedMovie ? "Streaming: " : ""}${f.name} · ${duration.toFixed(1)} seconds`;
};
$("pictureProblem").onclick = () => {
  // An explicit click also lets users retry a failed compatibility request.
  reportedRevision = -1;
  reportPictureProblem();
};
v.onerror = () => {
  prepared = false;
  playbackAuthorized = false;
  media = null;
  ready();
  if (
    plexDirect &&
    [
      MediaError.MEDIA_ERR_DECODE,
      MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED,
    ].includes(v.error?.code)
  ) {
    reportPictureProblem();
    return;
  }
  status(
    v.error?.code === MediaError.MEDIA_ERR_NETWORK
      ? "Movie connection interrupted. Check the connection to the host."
      : "Could not play this movie. Check the host or try an MP4 with H.264 video and AAC audio.",
  );
};
$("prepare").onclick = async () => {
  if (state?.playing && prepared)
    return status("This screen is already playing. Ask the host to pause.");
  if (!media) return status("Select a playable movie first.");
  const source = v.src;
  const socket = ws;
  const wasConnected = connected;
  $("prepare").disabled = true;
  try {
    await v.play();
    if (source !== v.src || socket !== ws || wasConnected !== connected) return;
    v.pause();
    if (plexDirect && !v.videoWidth) {
      updateMovieControls();
      reportPictureProblem();
      return;
    }
    prepared = true;
    playbackAuthorized = true;
    autoplayBlocked = false;
    ready();
    if (!canControlMovie()) {
      $("setupPanel").open = false;
      $("setupTitle").focus({ preventScroll: true });
    }
    status(
      canControlMovie()
        ? "You’re ready. Start the movie when everyone is ready."
        : "You’re ready. Wait for the host to start the movie.",
    );
  } catch (err) {
    if (source !== v.src || socket !== ws || wasConnected !== connected) return;
    updateMovieControls();
    status("Playback was blocked: " + err.message);
  }
};
$("create").onclick = () => {
  creds = null;
  connect(true);
};
$("joinForm").onsubmit = (event) => {
  event.preventDefault();
  creds = { code: $("code").value };
  connect();
};
const canControlMovie = () => connected && state && id === host;
const roomPosition = () => targetTime(state, performance.now() + offset);
const canPauseMovie = () =>
  canControlMovie() || (connected && viewerPause && state?.playing);
function updateMovieControls() {
  const parent = !!canControlMovie();
  const readyCount = peers.filter((peer) => peer.online && peer.ready).length;
  const allReady = peers.length > 0 && readyCount === peers.length;
  const isPlaying = connected && state?.playing;
  $("roomState").textContent = connected
    ? `Room ${creds.code} · ${parent ? "Hosting" : "Joined"}`
    : "Choose how to connect";
  $("setupTitle").textContent = connected
    ? `Room ${creds.code} · ${parent ? "You’re the host" : prepared ? "You’re ready" : "Get ready"}`
    : "Room setup";
  $("roomState").classList.toggle("complete", connected);
  $("pairing").hidden = !connected;
  $("leaveRoom").hidden = !creds?.token;
  $("leaveRoom").textContent =
    connected && id && id === host ? "Stop hosting" : "Leave room";
  $("inviteScreens").hidden =
    !parent || document.body.dataset.roomHost === "native";
  if (!parent && $("inviteDialog").open) $("inviteDialog").close();
  const nativeRoom = document.body.dataset.roomHost === "native";
  $("localPicker").hidden =
    !!sharedMovie || desktopHost || nativeRoom || tvViewer;
  $("create").hidden = connected || desktopHost || nativeRoom || tvViewer;
  $("joinForm").hidden = connected || desktopJoin;
  $("pictureProblem").hidden = !connected || !plexDirect;
  $("networkShare").hidden = !desktopHost;
  $("hostMovie").hidden =
    !desktopHost &&
    !(nativeRoom && parent && location.hostname === "127.0.0.1");
  $("hostMovie").textContent = canControlMovie()
    ? "Change movie"
    : "Host a movie";
  $("remoteHost").hidden = connected || !desktopJoin;
  $("emptyRoster").hidden = connected;
  $("players").hidden = !connected;
  $("readiness").textContent = connected
    ? `${readyCount} of ${peers.length} ready`
    : "Connect a room to see who’s ready";
  $("readiness").classList.toggle("complete", connected && allReady);
  $("prepare").disabled = !connected || !media || prepared;
  $("prepare").textContent = prepared
    ? "This screen is ready"
    : "Prepare this screen";
  $("play").hidden = !parent;
  $("play").disabled = !parent || (!isPlaying && (!prepared || !allReady));
  $("play").textContent = isPlaying
    ? "Pause Movie"
    : state?.position > 0
      ? "Resume Movie"
      : "Start Movie";
  $("seek").hidden = $("seekPosition").hidden = !parent;
  $("seek").disabled = !parent;
  $("pause").hidden = !canPauseMovie();
  $("pause").disabled = !canPauseMovie();
  $("viewerPauseSetting").hidden = !parent;
  $("viewerPause").checked = viewerPause;
  for (const id of ["movieRewind", "movieForward"]) $(id).hidden = !parent;
  $("movieToggle").hidden = !parent && !canPauseMovie();
  $("movieToggle").disabled = parent && !isPlaying && $("play").disabled;
  $("movieToggle").textContent = isPlaying ? "Pause" : "Play";
}
$("leaveRoom").onclick = () => {
  const hosting = connected && id && id === host;
  if (hosting && !confirm("Stop the movie and close the room for everyone?"))
    return;
  if (hosting && document.body.dataset.roomHost === "native") {
    location.assign("/stop-hosting");
    return;
  }
  send({ type: hosting ? "end-room" : "leave-room" });
  clearRoom(hosting ? "You ended the room." : "You left the room.");
};

function renderInvite() {
  const url = new URL("/", $("inviteAddress").value);
  url.searchParams.set("room", creds.code);
  $("inviteLink").value = url.href;
  $("inviteCode").textContent = creds.code;
  $("inviteStatus").textContent = "";
  const code = qrcode(0, "M");
  code.addData(url.href);
  code.make();
  $("inviteQr").src = code.createDataURL(6);
}
$("inviteAddress").onchange = renderInvite;
$("inviteScreens").onclick = async () => {
  const room = creds?.code;
  if (!canControlMovie()) return;
  const addresses = desktopHost
    ? await desktop.addresses().catch(() => [])
    : ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
      ? []
      : [location.origin];
  if (!canControlMovie() || room !== creds.code) return;
  if (!addresses.length) {
    status(
      "Connect this host to Wi-Fi, then try Invite screens. If running from source, open the Wi-Fi address printed by npm start -- --lan.",
    );
    return;
  }
  $("inviteAddress").replaceChildren(
    ...addresses.map((address) => new Option(address, address)),
  );
  $("inviteAddressPicker").hidden = addresses.length < 2;
  renderInvite();
  if (!$("inviteDialog").open) $("inviteDialog").showModal();
};
$("copyInvite").onclick = async () => {
  const link = $("inviteLink");
  try {
    await navigator.clipboard.writeText(link.value);
    $("inviteStatus").textContent = "Link copied.";
  } catch {
    link.focus();
    link.select();
    $("inviteStatus").textContent = "Copy the selected link.";
  }
};

function commandMovie(action, position) {
  if (action === "pause" ? canPauseMovie() : canControlMovie())
    send({ type: "command", action, position: position ?? roomPosition() });
}
function skipMovie(seconds) {
  if (!canControlMovie() || !Number.isFinite(v.duration)) return;
  commandMovie(
    "seek",
    Math.max(0, Math.min(v.duration, roomPosition() + seconds)),
  );
}
$("viewerPause").onchange = () =>
  send({ type: "viewer-pause", allowed: $("viewerPause").checked });
$("play").onclick = () => commandMovie(state?.playing ? "pause" : "play");
$("pause").onclick = () => commandMovie("pause");
$("seek").onclick = () => commandMovie("seek", Number($("position").value));
$("movieToggle").onclick = () =>
  commandMovie(state?.playing ? "pause" : "play");
$("movieRewind").onclick = () => skipMovie(-10);
$("movieForward").onclick = () => skipMovie(10);
function renderTiming() {
  $("timing").value = timingDelayMs;
  $("timingValue").textContent =
    timingDelayMs === 0
      ? "No timing adjustment"
      : `${Math.abs(timingDelayMs)} ms ${timingDelayMs > 0 ? "later" : "earlier"}`;
}
function setTiming(value, persist = true) {
  if (persist) timingRevision++;
  timingDelayMs = normalizeDelay(value);
  try {
    localStorage.setItem("backseatTimingDelayMs", String(timingDelayMs));
  } catch {}
  if (persist) {
    window.backseatTiming?.set(timingDelayMs).catch(() => {});
    timingPort?.postMessage(String(timingDelayMs));
  }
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
renderTiming();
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
    v.readyState >= 3
  ) {
    prepared = true;
    ready();
    status("You’re ready again. The host can press Play.");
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
  if (ws?.readyState === 1) {
    if (performance.now() - lastPong > 9000) {
      ws.close();
      return;
    }
    send({ type: "ping", t0: performance.now() });
  }
  if (connected && state)
    send({
      type: "telemetry",
      drift: localTarget() - v.currentTime,
      timingDelayMs,
    });
}, 1000);
setInterval(() => {
  if (!connected || !state) return;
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
  overlay: $("movieOverlay"),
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
window.backseatTiming
  ?.get()
  .then((value) => {
    if (timingRevision === 0 && Number.isFinite(value)) setTiming(value, false);
  })
  .catch(() => {});
window.addEventListener("message", (event) => {
  if (event.data !== "backseat-timing" || event.ports.length !== 1) return;
  timingPort?.close();
  timingPort = event.ports[0];
  timingPort.onmessage = ({ data }) => {
    if (timingRevision === 0 && /^-?\d+$/.test(data))
      setTiming(Number(data), false);
    else if (timingRevision > 0) timingPort.postMessage(String(timingDelayMs));
  };
});
const desktop = window.backseatDesktop;
if (window.backseatTiming)
  document.querySelector(".brand-actions").hidden = true;
if (desktop?.plex) {
  $("plexSource").hidden = false;
  $("plexSource").onclick = () =>
    desktop
      .plex(canControlMovie() ? creds : undefined)
      .catch(() => status("Could not open Plex."));
}
const desktopHost = !!desktop?.hostMovie;
const desktopJoin = !!desktop?.joinHost;
if (
  document.body.dataset.roomHost === "native" &&
  location.hostname === "127.0.0.1"
) {
  $("hostMovie").onclick = () => {
    if (canControlMovie()) location.assign("/change-movie");
  };
}
if (desktopHost) {
  const pickMovie = (share) =>
    desktop.hostMovie(canControlMovie() ? creds : undefined, share);
  $("hostMovie").onclick = async () => {
    $("hostMovie").disabled = $("networkShare").disabled = true;
    try {
      const error = await pickMovie();
      if (error) status(error);
    } catch {
      status("Could not open the movie picker.");
    } finally {
      $("hostMovie").disabled = $("networkShare").disabled = false;
    }
  };
  const shareDialog = $("shareDialog");
  $("networkShare").onclick = () => {
    $("shareStatus").textContent = "";
    shareDialog.showModal();
  };
  $("cancelShare").onclick = () => shareDialog.close();
  shareDialog.addEventListener("cancel", (event) => {
    if ($("browseShare").disabled) event.preventDefault();
  });
  $("shareForm").onsubmit = async (event) => {
    event.preventDefault();
    $("browseShare").disabled = $("cancelShare").disabled = true;
    $("shareStatus").textContent = "Opening the share…";
    try {
      const error = await pickMovie($("shareFolder").value.trim());
      if (error) $("shareStatus").textContent = error;
      else shareDialog.close();
    } catch {
      $("shareStatus").textContent = "Could not open the network share.";
    } finally {
      $("browseShare").disabled = $("cancelShare").disabled = false;
    }
  };
}
if (desktopJoin)
  $("remoteHost").onclick = () => desktop.joinHost().catch(() => {});
updateMovieControls();

const launch = new URLSearchParams(location.hash.slice(1)).get("launch");
const invitedCode = params.get("room");
if (/^\d{6}$/.test(invitedCode || "")) {
  history.replaceState(null, "", location.pathname);
  if (creds?.code !== invitedCode) creds = { code: invitedCode };
  $("code").value = invitedCode;
}
if (launch && location.hostname === "127.0.0.1") {
  history.replaceState(null, "", location.pathname);
  creds = null;
  sessionStorage.removeItem("pair");
  connect(true, launch === "android" ? undefined : launch);
} else if (creds) connect();

if (tvViewer) {
  const back = () => {
    send({ type: "leave-room" });
    clearRoom("You left the room.");
    window.parent.postMessage("backseat-tv-back", "*");
  };
  $("tvBack").hidden = false;
  $("tvBack").onclick = back;
  document.querySelector(".brand-actions").hidden = true;
  document.addEventListener("keydown", (event) => {
    if (event.keyCode === 10009 || event.key === "Escape") {
      if (document.fullscreenElement) return;
      event.preventDefault();
      back();
      return;
    }
    if (
      !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)
    )
      return;
    if (
      event.target.matches?.("input, select") &&
      (event.key === "ArrowLeft" || event.key === "ArrowRight")
    )
      return;
    const scope = document.fullscreenElement || document;
    const controls = [
      ...scope.querySelectorAll(
        "button:enabled, summary, input:enabled, select:enabled",
      ),
    ].filter((control) => control.getClientRects().length);
    if (!controls.length) return;
    const current = controls.indexOf(document.activeElement);
    const step = event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 1;
    controls[
      Math.max(0, Math.min(controls.length - 1, current + step))
    ].focus();
    event.preventDefault();
  });
  // The launcher checks the sender's origin and window before revealing the frame.
  window.parent.postMessage("backseat-tv-ready", "*");
}
