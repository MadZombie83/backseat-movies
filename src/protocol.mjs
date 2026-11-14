import { VERSION, validPosition } from "../public/sync.mjs";

export class MessageError extends Error {}

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export function parseClientMessage(raw) {
  let message;
  try {
    message = JSON.parse(raw);
  } catch {
    throw new MessageError("Invalid message");
  }
  if (!isObject(message)) throw new MessageError("Invalid message");
  if (message.v !== VERSION)
    throw new MessageError("Unsupported protocol version");

  switch (message.type) {
    case "hello":
      if (
        (message.create === undefined || typeof message.create === "boolean") &&
        (message.create ||
          (typeof message.code === "string" && /^\d{6}$/.test(message.code))) &&
        (message.name === undefined || typeof message.name === "string") &&
        (message.token === undefined || typeof message.token === "string") &&
        (message.launch === undefined ||
          (message.create === true &&
            typeof message.launch === "string" &&
            /^[a-f0-9]{48}$/.test(message.launch)))
      )
        return message;
      throw new MessageError("Enter a six-digit room code to join");
    case "ping":
      if (Number.isFinite(message.t0)) return message;
      break;
    case "ready": {
      if (typeof message.ready !== "boolean") break;
      const media = message.media;
      if (media == null) return { ...message, media: null };
      if (
        isObject(media) &&
        Number.isSafeInteger(media.size) &&
        media.size > 0 &&
        validPosition(media.duration) &&
        media.duration > 0
      )
        return {
          ...message,
          media: { size: media.size, duration: media.duration },
        };
      // A decoder can report incomplete metadata. Treat that screen as unprepared.
      return { ...message, ready: false, media: null };
    }
    case "viewer-pause":
      if (typeof message.allowed === "boolean") return message;
      break;
    case "leave-room":
    case "end-room":
      return message;
    case "remove-screen":
      if (typeof message.id === "string" && /^[a-f0-9]{16}$/.test(message.id))
        return message;
      break;
    case "buffer":
    case "picture-problem":
      return message;
    case "telemetry":
      if (Number.isFinite(message.drift)) return message;
      break;
    case "signal":
      if (
        typeof message.to === "string" &&
        isObject(message.data) &&
        JSON.stringify(message.data).length < 10000
      )
        return message;
      break;
    case "command":
      if (
        ["play", "pause", "seek"].includes(message.action) &&
        validPosition(message.position)
      )
        return message;
      throw new MessageError("Invalid playback command");
  }
  throw new MessageError("Invalid message");
}
