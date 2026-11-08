export function seekTargetSeconds(position, deltaSeconds, duration) {
  const current = Number(position);
  const delta = Number(deltaSeconds);
  if (!Number.isFinite(current) || !Number.isFinite(delta)) return 0;
  const max = Number(duration);
  const upper = Number.isFinite(max) && max > 0 ? max : Infinity;
  return Math.max(0, Math.min(upper, current + delta));
}

export function formatMovieTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "--:--:--.---";
  const totalMs = Math.floor(seconds * 1000);
  const total = Math.floor(totalMs / 1000);
  return [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":") + "." + String(totalMs % 1000).padStart(3, "0");
}

// Adapt the opted-in video fallback to the same release lifecycle as a native lock.
export function fallbackWakeRequest(driver) {
  return async () => {
    await driver.enable();
    const sentinel = new EventTarget();
    sentinel.released = false;
    const video = driver.noSleepVideo;
    const events = ["pause", "ended", "error"];
    const stopped = () => {
      if (sentinel.released) return;
      sentinel.released = true;
      for (const event of events) video?.removeEventListener(event, stopped);
      sentinel.dispatchEvent(new Event("release"));
    };
    for (const event of events) video?.addEventListener(event, stopped);
    sentinel.release = async () => {
      stopped();
      driver.disable();
    };
    if (!driver.isEnabled || video?.paused) stopped();
    return sentinel;
  };
}

// The browser can revoke a wake lock at any time. Never spin on a denial or
// immediately reacquire a system-released lock (for example, on low battery).
export function createWakeManager({ request, report }) {
  let wanted = false,
    visible = true,
    lock = null,
    pending = false;
  async function release(sentinel) {
    try {
      await sentinel.release();
    } catch (error) {
      report("release-failed", error);
    }
  }
  async function update(next) {
    wanted = next.wanted;
    visible = next.visible;
    if (!wanted || !visible) {
      const old = lock;
      lock = null;
      if (old) await release(old);
      report(wanted ? "hidden" : "idle");
      return;
    }
    if (lock && !lock.released) {
      report("active");
      return;
    }
    if (pending) return;
    pending = true;
    report("requesting");
    try {
      const acquired = await request();
      if (!wanted || !visible) {
        await release(acquired);
        return;
      }
      lock = acquired;
      acquired.addEventListener("release", () => {
        if (lock !== acquired) return;
        lock = null;
        report("released");
      });
      if (acquired.released) {
        lock = null;
        report("released");
      } else report("active");
    } catch (error) {
      if (wanted && visible) report("denied", error);
    } finally {
      pending = false;
    }
  }
  return { update };
}

export function setupDisplayControls({
  doc,
  nav,
  video,
  clock,
  fallbackButton,
  screen,
  button,
  exitButton,
  checkbox,
  wakeStatus,
  fullscreenStatus,
  sessionActive,
  log,
}) {
  const supported =
    globalThis.isSecureContext && typeof nav.wakeLock?.request === "function";
  // Only the Android video fallback is enabled. The library's legacy iOS
  // reload workaround is deliberately excluded, as is fallback after an OS
  // refusal of the native API.
  const fallbackSupported =
    !supported &&
    /Android|Silk/i.test(nav.userAgent) &&
    !("wakeLock" in nav) &&
    typeof globalThis.NoSleep === "function";
  const fallback = fallbackSupported ? new globalThis.NoSleep() : null;
  let fallbackArmed = false;
  fallbackButton.hidden = !fallbackSupported;
  function updateClock() {
    clock.textContent = `${formatMovieTime(video.currentTime)} / ${formatMovieTime(video.duration)}`;
  }
  for (const event of [
    "loadedmetadata",
    "durationchange",
    "timeupdate",
    "seeked",
    "emptied",
    "ended",
  ])
    video.addEventListener(event, updateClock);
  // timeupdate is usually only 4–10 Hz. Sample the real fractional media
  // position while visible rather than merely appending .000 to the seconds.
  setInterval(() => {
    if (!video.paused && doc.visibilityState === "visible") updateClock();
  }, 60);
  updateClock();
  const messages = {
    active: "Screen wake lock is active while this session is prepared.",
    requesting: "Requesting screen wake lock…",
    hidden: "Screen wake lock is released while this page is hidden.",
    idle: "Screen wake lock is off.",
    released:
      "The browser released the wake lock. Toggle Keep screen awake to retry.",
    denied:
      "The browser could not keep the screen awake. Try Fullscreen or extend the tablet’s display timeout.",
    "release-failed": "The browser could not release the wake lock normally.",
  };
  const manager =
    supported || fallbackSupported
      ? createWakeManager({
          request: supported
            ? () => nav.wakeLock.request("screen")
            : fallbackWakeRequest(fallback),
          report: (state, error) => {
            wakeStatus.textContent =
              fallbackSupported && state === "active"
                ? "Experimental keep-awake helper is running. Sleep prevention still needs testing on this tablet."
                : fallbackSupported && ["denied", "released"].includes(state)
                  ? "Keep-awake helper stopped or was blocked. Tap Try keep-awake helper to retry."
                  : messages[state];
            if (error) log("Wake lock: " + error.name);
          },
        })
      : null;
  function refresh() {
    if (!manager) {
      wakeStatus.textContent = checkbox.checked
        ? "Automatic screen wake lock is unavailable on this connection. Try Fullscreen; if the tablet still sleeps, extend its display timeout for this test."
        : "Screen wake lock is off.";
      return;
    }
    if (fallbackSupported && checkbox.checked && !fallbackArmed) {
      wakeStatus.textContent =
        "Automatic wake lock is unavailable. After preparing, tap Try keep-awake helper for an experimental alternative.";
      return;
    }
    void manager.update({
      wanted:
        checkbox.checked &&
        !!sessionActive() &&
        (!fallbackSupported || fallbackArmed),
      visible: doc.visibilityState === "visible",
    });
  }
  fallbackButton.onclick = () => {
    if (!sessionActive()) {
      wakeStatus.textContent =
        "Join and prepare this screen first, then try the keep-awake helper.";
      return;
    }
    checkbox.checked = true;
    fallbackArmed = true;
    // refresh calls enable/play synchronously before its first await, keeping
    // the library's required user-gesture activation.
    refresh();
  };
  checkbox.addEventListener("change", refresh);
  doc.addEventListener("visibilitychange", refresh);
  globalThis.addEventListener("pageshow", refresh);
  globalThis.addEventListener("pagehide", () => {
    if (manager) void manager.update({ wanted: false, visible: false });
  });
  const fullElement = () =>
    doc.fullscreenElement || doc.webkitFullscreenElement;
  function fullscreenChanged() {
    screen.classList.toggle("is-fullscreen", fullElement() === screen);
    button.textContent =
      fullElement() === screen ? "Exit fullscreen" : "Fullscreen";
    refresh();
  }
  async function leave() {
    try {
      if (doc.exitFullscreen) await doc.exitFullscreen();
      else if (doc.webkitExitFullscreen) await doc.webkitExitFullscreen();
    } catch (error) {
      fullscreenStatus.textContent =
        "Could not exit fullscreen. Use your browser’s Back or Escape control.";
      log("Fullscreen exit: " + error.name);
    }
  }
  button.onclick = async () => {
    if (fullElement() === screen) return leave();
    try {
      // This call must stay directly in the tap handler for user activation.
      if (screen.requestFullscreen) await screen.requestFullscreen();
      else if (screen.webkitRequestFullscreen)
        await screen.webkitRequestFullscreen();
      else throw new Error("Unavailable");
      fullscreenStatus.textContent = "";
      refresh();
    } catch (error) {
      fullscreenStatus.textContent =
        "Fullscreen is unavailable or was blocked. Playback can continue in this page.";
      log("Fullscreen: " + error.name);
    }
  };
  exitButton.onclick = leave;
  doc.addEventListener("fullscreenchange", fullscreenChanged);
  doc.addEventListener("webkitfullscreenchange", fullscreenChanged);
  refresh();
  return { refresh };
}
