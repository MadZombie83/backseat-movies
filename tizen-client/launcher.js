"use strict";
(() => {
  const element = (id) => document.getElementById(id);
  const frame = element("player");
  const address = element("address");
  const connect = element("connect");
  let roomOrigin;
  let deadline;

  function parseHost(value) {
    const match =
      /^(https?:\/\/)?(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})\/?$/i.exec(
        value.trim(),
      );
    if (!match) return null;
    const octets = match[2].split(".").map(Number);
    const [a, b] = octets;
    const port = Number(match[3]);
    if (octets.some((number) => number > 255) || port < 1 || port > 65535)
      return null;
    if (
      !(
        a === 10 ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 169 && b === 254)
      )
    )
      return null;
    return new URL((match[1] || "http://") + octets.join(".") + ":" + port);
  }

  function showSetup(message) {
    clearTimeout(deadline);
    roomOrigin = undefined;
    frame.hidden = true;
    frame.removeAttribute("src");
    element("setup").hidden = false;
    connect.disabled = false;
    element("status").textContent = message;
    address.focus();
  }

  try {
    address.value = localStorage.getItem("lastHost") || "";
  } catch {}
  address.focus();
  element("join").addEventListener("submit", (event) => {
    event.preventDefault();
    const url = parseHost(address.value);
    if (!url) {
      element("status").textContent =
        "Enter the host’s private IP address and port, for example 192.168.1.50:8787.";
      return;
    }
    url.searchParams.set("room", element("code").value);
    url.searchParams.set("tv", "1");
    roomOrigin = url.origin;
    connect.disabled = true;
    element("status").textContent = "Connecting to the host…";
    frame.src = url.href;
    deadline = setTimeout(
      () =>
        showSetup(
          "Could not open the room player. Check the address, port, and network. Use a host with the TV viewer update.",
        ),
      10000,
    );
  });

  window.addEventListener("message", (event) => {
    if (
      !roomOrigin ||
      event.origin !== roomOrigin ||
      event.source !== frame.contentWindow
    )
      return;
    if (event.data === "backseat-tv-ready") {
      clearTimeout(deadline);
      try {
        localStorage.setItem("lastHost", address.value);
      } catch {}
      element("setup").hidden = true;
      frame.hidden = false;
      frame.focus();
    } else if (event.data === "backseat-tv-back") {
      showSetup("Enter a room code to join again.");
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.keyCode === 10009 || event.key === "Escape") {
      event.preventDefault();
      if (roomOrigin) showSetup("Enter a room code to join again.");
      else if (window.tizen)
        window.tizen.application.getCurrentApplication().exit();
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const controls = Array.from(
      element("join").querySelectorAll("input, button:not(:disabled)"),
    );
    const current = controls.indexOf(document.activeElement);
    const next = Math.max(
      0,
      Math.min(
        controls.length - 1,
        current + (event.key === "ArrowDown" ? 1 : -1),
      ),
    );
    controls[next].focus();
    event.preventDefault();
  });
})();
