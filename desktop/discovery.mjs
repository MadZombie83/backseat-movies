import { randomBytes } from "node:crypto";
import { createSocket } from "node:dgram";
import { networkInterfaces } from "node:os";
import { parseHostAddress } from "./host-address.mjs";

const port = 8788;
const probe = /^BSM-DISCOVER-1 ([a-f0-9]{16})$/;

export function advertiseHost(activePort) {
  const socket = createSocket("udp4");
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    socket.close();
  };
  socket.on("error", close);
  socket.on("message", (message, peer) => {
    if (message.length !== 31 || !parseHostAddress(peer.address)) return;
    const query = probe.exec(message.toString());
    const hostPort = activePort();
    if (query && hostPort)
      socket.send(
        `BSM-HOST-1 ${query[1]} ${hostPort}`,
        peer.port,
        peer.address,
        () => {},
      );
  });
  socket.bind(port);
  socket.unref();
  return close;
}

export function findHosts({
  timeout = 1800,
  destinations = broadcastAddresses(),
} = {}) {
  return new Promise((resolve) => {
    const socket = createSocket("udp4");
    const nonce = randomBytes(8).toString("hex");
    const hosts = new Set();
    const reply = new RegExp(`^BSM-HOST-1 ${nonce} ([0-9]{1,5})$`);
    let finished = false;
    const timer = setTimeout(finish, timeout);
    function finish() {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      socket.close();
      resolve([...hosts].sort());
    }
    socket.once("error", finish);
    socket.on("message", (message, peer) => {
      if (message.length > 40) return;
      const match = reply.exec(message.toString());
      const address = match && parseHostAddress(`${peer.address}:${match[1]}`);
      if (address && hosts.size < 20) hosts.add(address);
    });
    socket.bind(() => {
      try {
        socket.setBroadcast(true);
        for (const address of destinations)
          socket.send(`BSM-DISCOVER-1 ${nonce}`, port, address, () => {});
      } catch {
        finish();
      }
    });
  });
}

function broadcastAddresses() {
  const addresses = new Set(["255.255.255.255"]);
  for (const entry of Object.values(networkInterfaces()).flat()) {
    if (
      entry.family !== "IPv4" ||
      entry.internal ||
      !parseHostAddress(entry.address)
    )
      continue;
    const mask = entry.netmask.split(".").map(Number);
    addresses.add(
      entry.address
        .split(".")
        .map((octet, i) => Number(octet) | (255 ^ mask[i]))
        .join("."),
    );
  }
  return addresses;
}
