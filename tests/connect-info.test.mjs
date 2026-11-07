import test from "node:test";
import assert from "node:assert/strict";
import { connectInfo, isPrivateLanIPv4 } from "../src/server.mjs";

const iface = (address) => [{ address, family: "IPv4", internal: false }];

test("connect-info excludes container, bridge and VPN addresses", () => {
  const info = connectInfo({
    lo: iface("127.0.0.1"),
    docker0: iface("172.17.0.1"),
    "br-12345": iface("172.18.0.1"),
    tun0: iface("10.8.0.2"),
    tailscale0: iface("100.64.0.1"),
    "vEthernet (Default Switch)": iface("192.168.56.1"),
    "vboxnet0": iface("192.168.99.1"),
    wlan0: iface("192.168.1.50"),
    eth0: iface("10.0.0.20"),
  });
  assert.deepEqual(info.addresses, ["192.168.1.50", "10.0.0.20"]);
  assert.equal(info.preferred, "192.168.1.50");
});

test("connect-info ignores public, loopback, link-local and invalid addresses", () => {
  const info = connectInfo({
    wlan0: iface("192.168.1.50"),
    eth0: iface("8.8.8.8"),
    lo: iface("127.0.0.1"),
    "eth1": iface("169.254.10.2"),
    "eth2": iface("192.168.1.999"),
    "eth3": iface("not-an-ip"),
  });
  assert.deepEqual(info.addresses, ["192.168.1.50"]);
  assert.equal(info.preferred, "192.168.1.50");
});

test("connect-info returns no preferred address when there is no LAN candidate", () => {
  const info = connectInfo({ lo: iface("127.0.0.1"), docker0: iface("172.17.0.1") });
  assert.deepEqual(info.addresses, []);
  assert.equal(info.preferred, null);
});

test("private LAN validation accepts only RFC1918 IPv4", () => {
  assert.equal(isPrivateLanIPv4("10.2.3.4"), true);
  assert.equal(isPrivateLanIPv4("172.16.0.1"), true);
  assert.equal(isPrivateLanIPv4("172.31.255.255"), true);
  assert.equal(isPrivateLanIPv4("192.168.0.1"), true);
  assert.equal(isPrivateLanIPv4("172.15.0.1"), false);
  assert.equal(isPrivateLanIPv4("172.32.0.1"), false);
  assert.equal(isPrivateLanIPv4("192.169.0.1"), false);
  assert.equal(isPrivateLanIPv4("8.8.8.8"), false);
  assert.equal(isPrivateLanIPv4("192.168.1.999"), false);
});
