const universal = "/video/:/transcode/universal/";
const supportedPath =
  /^\/video\/:\/transcode\/universal\/(?:session\/|start\.m3u8$)/;
const profile = [
  "add-transcode-target(type=videoProfile&context=streaming&protocol=hls&container=mpegts&videoCodec=h264&audioCodec=aac&replace=true)",
  "add-limitation(scope=videoCodec&scopeName=h264&type=upperBound&name=video.level&value=41&isRequired=true)",
  "add-limitation(scope=videoAudioCodec&scopeName=aac&type=upperBound&name=audio.channels&value=2&isRequired=true)",
].join("+");

export async function createPlexHls({
  request,
  origin,
  movieId,
  mediaIndex,
  session,
  signal,
}) {
  const query = new URLSearchParams({
    path: "/library/metadata/" + movieId,
    mediaIndex,
    partIndex: "0",
    protocol: "hls",
    directPlay: "0",
    directStream: "0",
    directStreamAudio: "0",
    videoResolution: "1280x720",
    videoBitrate: "3000",
    subtitles: "none",
    secondsPerSegment: "4",
    session,
    "X-Plex-Client-Profile-Name": "generic",
    "X-Plex-Client-Profile-Extra": profile,
    "X-Plex-Session-Identifier": session,
  });
  const upstream = new Map();
  const keys = new Map();
  const root = universal + "start.m3u8?" + query;
  const findKey = (address, base) => {
    const url = new URL(address, origin + base);
    if (
      url.origin !== origin ||
      url.username ||
      url.password ||
      !supportedPath.test(url.pathname)
    )
      throw new Error("Plex returned an unsupported playlist address.");
    for (const parameter of [...url.searchParams.keys()]) {
      if (parameter.toLowerCase() === "x-plex-token")
        url.searchParams.delete(parameter);
    }
    const path = url.pathname + url.search;
    if (!keys.has(path)) {
      if (keys.size >= 30000) throw new Error("Plex playlist is too large.");
      const key =
        String(keys.size + 1) + (url.pathname.endsWith(".m3u8") ? ".m3u8" : "");
      keys.set(path, key);
      upstream.set(key, path);
    }
    return keys.get(path);
  };
  async function playlist(path, response) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let content = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 2_000_000) throw new Error("Plex playlist is too large.");
        content += decoder.decode(value, { stream: true });
      }
      content += decoder.decode();
    } finally {
      await reader.cancel().catch(() => {});
    }
    if (!content.startsWith("#EXTM3U"))
      throw new Error("Plex did not return an HLS playlist.");
    return content
      .split(/\r?\n/)
      .map((line) => {
        if (!line.trim()) return line;
        if (!line.startsWith("#")) return findKey(line.trim(), path);
        return line.replace(
          /\bURI="([^"]+)"/g,
          (_, uri) => 'URI="' + findKey(uri, path) + '"',
        );
      })
      .join("\n");
  }
  async function fetchResource(path, signal) {
    return request(path, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]),
      headers: { Accept: "*/*", "X-Plex-Session-Identifier": session },
    });
  }
  async function close() {
    try {
      const response = await request(universal + "stop?session=" + session, {
        signal: AbortSignal.timeout(4000),
        headers: { "X-Plex-Session-Identifier": session },
      });
      await response.body?.cancel();
    } catch {
      // Plex expires an abandoned transcode session.
    }
  }
  let initial;
  try {
    initial = await playlist(root, await fetchResource(root, signal));
  } catch (error) {
    void close();
    throw error;
  }
  const complete =
    initial.includes("#EXT-X-STREAM-INF:") ||
    initial.includes("#EXT-X-ENDLIST");
  return {
    async open(key, signal) {
      if (key === "movie.m3u8" && complete)
        return new Response(initial, {
          headers: { "Content-Type": "application/vnd.apple.mpegurl" },
        });
      const path = key === "movie.m3u8" ? root : upstream.get(key);
      if (!path) return null;
      const result = await fetchResource(path, signal);
      if (key.endsWith(".m3u8"))
        return new Response(await playlist(path, result), {
          headers: { "Content-Type": "application/vnd.apple.mpegurl" },
        });
      return result;
    },
    close,
  };
}
