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
  const manager = supported
    ? createWakeManager({
        request: () => nav.wakeLock.request("screen"),
        report: (state, error) => {
          wakeStatus.textContent = messages[state];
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
    void manager.update({
      wanted: checkbox.checked && !!sessionActive(),
      visible: doc.visibilityState === "visible",
    });
  }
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
