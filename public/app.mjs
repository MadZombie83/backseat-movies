import { setupDisplayControls, formatMovieTime } from "./display.mjs";
import {
  bufferedSecondsAhead, hasStartupBuffer, makePlaybackTelemetry,
  projectPeerTelemetry, STREAM_CACHE_TARGET_SECONDS,
  STREAM_START_BUFFER_SECONDS, TELEMETRY_INTERVAL_MS,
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
  sharedMode = false;
let timingDelayMs = 0;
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
  if (ws?.readyState === 1) ws.send(JSON.stringify({ v: VERSION, ...m }));
};
const currentBufferedAheadMs = () =>
  Math.round(bufferedSecondsAhead(v.buffered, v.currentTime) * 1000);
const bufferedAt = (positionSeconds) =>
  hasStartupBuffer(v.buffered, positionSeconds, v.duration, v.readyState);
const ready = () => {
  send({
    type: "ready", ready: prepared, media, streaming: sharedMode,
    bufferedAheadMs: currentBufferedAheadMs(),
    positionMs: Math.round(v.currentTime * 1000),
  });
  display.refresh();
};
function save() {
  sessionStorage.setItem("pair", JSON.stringify(creds));
}
function connect(create = false) {
  if (ws) ws.close();
  connected = false;
  display.refresh();
  seq = -1;
  samples = [];
  offset = 0;
  prepared = false;
  playbackAuthorized = false;
  autoplayBlocked = false;
  clearTimeout(playTimer);
  v.pause();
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
      sharedMovie = m.sharedMovie || null;
      $("useShared").hidden = !sharedMovie;
      $("sharedStatus").textContent = sharedMovie
        ? `Shared movie available: ${sharedMovie.name} (${sharedMovie.size} bytes)`
        : "No movie shared by this companion; choose a local file.";
      if (sharedMovie && !media && !$("file").files.length) useSharedMovie();
      display.refresh();
      $("code").value = m.code;
      $("pairing").textContent =
        `Open ${location.origin} on each screen. Join code: ${m.code}`;
      status("Paired. Tap Prepare on each screen, then parent presses Play.");
    }
    if (m.type === "error") {
      status(m.message);
      if (!connected) {
        creds = null;
        sessionStorage.removeItem("pair");
        socket.close();
      }
    }
    if (m.type === "pong") {
      lastPong = performance.now();
      samples.push(clockSample(m.t0, m.server, lastPong));
      samples = samples.slice(-20);
      offset = bestClock(samples).offset;
    }
    if (m.type === "state") {
      host = m.host;
      peers = m.players;
      for (const b of ["play", "pause", "seek", "fsPlay", "fsPause"])
        $(b).disabled = host !== id;
      for (const b of ["fsPlay", "fsPause"]) $(b).hidden = host !== id;
      $("players").replaceChildren(
        ...m.players.map((p) => {
          const li = document.createElement("li");
          li.textContent = `${p.name}${p.id === host ? " · parent" : ""} · ${p.online ? (p.ready ? "prepared" : "needs preparation") : "disconnected"}${p.drift == null ? "" : ` · ${p.drift} ms drift`}`;
          return li;
        }),
      );
      if (m.state.seq > seq) {
        seq = m.state.seq;
        state = m.state;
        clearTimeout(playTimer);
        if (!state.playing) {
          v.pause();
          v.playbackRate = 1;
          if (media) v.currentTime = Math.min(localTarget(), v.duration || 0);
        } else schedulePlay();
        // A seek outside cached media invalidates the previous preparation.
        // The new range needs time to download before the parent restarts.
        if (sharedMode && media && state.reason === "seek" &&
            !bufferedAt(localTarget())) {
          prepared = false;
          ready();
          status("Seeking shared movie. Buffering the new position…");
        }
        display.refresh();
        status(
          autoplayBlocked
            ? "Tap Prepare on this screen to allow playback with sound."
            : state.reason,
        );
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
    display.refresh();
    prepared = false;
    playbackAuthorized = false;
    clearTimeout(playTimer);
    v.pause();
    status("Connection lost. Everyone pauses. Reconnecting…");
    if (creds)
      setTimeout(() => {
        if (ws === socket) connect();
      }, 2000);
  };
  socket.onerror = () =>
    status(
      "Cannot reach companion. Check address, firewall, and hotspot isolation.",
    );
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
  if (!sharedMovie || !connected) {
    status("Connect to a companion sharing a movie first.");
    return;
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
  $("media").textContent = `Streaming: ${sharedMovie.name} · ${sharedMovie.size} bytes`;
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
v.onloadedmetadata = () => {
  const file = $("file").files[0];
  const size = sharedMode ? sharedMovie?.size : file?.size;
  if (!Number.isSafeInteger(size) || !Number.isFinite(v.duration)) return;
  media = { size, duration: v.duration };
  $("media").textContent += ` · ${v.duration.toFixed(1)} seconds`;
};
v.onerror = () => {
  prepared = false;
  playbackAuthorized = false;
  media = null;
  ready();
  status(
    sharedMode
      ? "Shared video could not load. Check the companion movie path, network connection, and MP4/H.264/AAC compatibility."
      : "This browser cannot play this file. Try an MP4 with H.264 video and AAC audio.",
  );
};
$("prepare").onclick = async () => {
  if (state?.playing && prepared)
    return status(
      "This screen is already playing. Use the parent controls to pause.",
    );
  if (!media) return status("Select a playable movie first.");
  try {
    await v.play();
    v.pause();
    playbackAuthorized = true;
    autoplayBlocked = false;
    prepared = !sharedMode || bufferedAt(v.currentTime);
    ready();
    status(prepared
      ? "This screen is prepared. Parent can start when everyone is ready."
      : "Playback authorized. Waiting for at least 5 seconds of browser-buffered video…");
  } catch (err) {
    status("Playback was blocked: " + err.message);
  }
};
$("create").onclick = () => {
  creds = null;
  connect(true);
};
$("join").onclick = () => {
  creds = { code: $("code").value };
  connect();
};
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
$("fsPlay").onclick = () => $("play").click();
$("fsPause").onclick = () => $("pause").click();
function renderTiming() {
  $("timing").value = timingDelayMs;
  $("timingValue").textContent =
    timingDelayMs === 0
      ? "No timing adjustment"
      : `${Math.abs(timingDelayMs)} ms ${timingDelayMs > 0 ? "later" : "earlier"}`;
  $("fsTimingValue").textContent = `${timingDelayMs > 0 ? "+" : ""}${timingDelayMs} ms`;
}
function setTiming(value) {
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
  if (ws?.readyState === 1) {
    if (performance.now() - lastPong > 9000) {
      ws.close();
      return;
    }
    send({ type: "ping", t0: performance.now() });
  }
  if (sharedMode && media) {
    let ahead = 0;
    for (let i = 0; i < v.buffered.length; i++)
      if (v.buffered.start(i) <= v.currentTime &&
          v.buffered.end(i) >= v.currentTime) {
        ahead = v.buffered.end(i) - v.currentTime;
        break;
      }
    $("bufferedAhead").textContent =
      `Browser video buffer: ${ahead.toFixed(1)} seconds ahead (managed by browser, not a peer cache)`;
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
if (creds) connect();
