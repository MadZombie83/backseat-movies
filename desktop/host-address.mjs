import { isIPv4 } from "node:net";

export function parseHostAddress(input) {
  if (typeof input !== "string") return null;
  const match = /^(?:(https?):\/\/)?([\d.]+)(?::(\d{1,5}))?\/?$/i.exec(input.trim());
  if (!match || !isIPv4(match[2])) return null;
  const [a, b] = match[2].split(".").map(Number);
  const privateAddress =
    a === 10 || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 169 && b === 254);
  const port = match[3] === undefined ? null : Number(match[3]);
  if (!privateAddress || port === 0 || port > 65535) return null;
  return new URL(`${match[1] || "http"}://${match[2]}${port === null ? "" : ":" + port}`).origin;
}

export function parseHostInvite(input) {
  if (typeof input !== "string") return null;
  const [address, query, extra] = input.trim().split("?");
  const origin = parseHostAddress(address);
  if (!origin || extra !== undefined || (query !== undefined && !/^room=\d{6}$/.test(query)))
    return null;
  return { origin, url: query ? `${origin}/?${query}` : origin };
}
