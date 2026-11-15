# Backseat Movies product roadmap

**One Movie. Every Screen. Together.**

The product shares one movie from a room host to multiple synchronized screens on a local network. Each supported Android, Fire OS, Windows, and Linux installation should be able to host, join, play, and control a room. The first phone and tablet targets are the Galaxy S26 Plus and two 11th-generation Fire HD 10 tablets. Keep the protocol portable for future platforms.

The room host and the device providing Wi-Fi are independent. A phone can provide a hotspot while a tablet hosts and serves the movie. Hosting, discovery, joining, local streaming, and synchronization must work without an internet connection, an account, or a separate app or server. Internet access is optional for remote media. Losing it must leave the local room and playable local media available as long as the local network still connects the participants.

## Current baseline

The desktop preview runs a coordinator in the installed app. The source can stream an explicitly configured local file over authenticated byte ranges, with separate stream access for each connected player. Pairing, play/pause/seek, clock estimation, drift correction, calibration, and recovery have automated coverage. The earlier browser prototype was exercised on the Fire tablets. The current installer preview requires separate hardware validation.

The Android host preview can serve a selected local movie and run one room in the APK. It uses the existing WebView player and manual address/code pairing. Android compilation and JVM transport checks passed. The user verified phone-hosted playback over the phone’s carrier hotspot. Fire-hosted playback and the app-created local-only hotspot still require hardware acceptance. The desktop and Android previews can pick a local file and create a room in one flow. The shared player shows Room, Movie, Devices, and Start Movie together. Desktop and Android hosts can change movies in the current room. Viewers keep their seats and prepare the new movie. Android hardware acceptance remains open. The in-app Android picker and auto-created room need acceptance on the Galaxy and Fire tablets. The installed apps can look for active hosts over local IPv4, and Android can create an experimental Wi-Fi Direct group. Broadcast, manual fallback, and direct network playback still need hardware validation. Native Android playback and Android SMB browsing remain open. Desktop hosts can browse SMB shares through Windows mapped drives or UNC paths, KDE KIO FUSE, and existing Linux mounts. The installed apps remember browser sign-in when secure storage is available and offer sign-out. They can stream an authorized Plex movie to a room or download it first for offline viewing. The host reports live playback to Plex once per room. If a screen reports a compatibility issue, the host can request a shared H.264/AAC transcode from Plex. Mock-server tests passed. Live Plex server and device acceptance are pending. The Android host can show a room QR, with address and room code as fallbacks.

## Implementation order

1. **Standalone local hosting and recovery.** Add in-app room creation and local-file selection to the installed apps. Start with Android hosting in the same APK that joins and plays, then validate phone and Fire hosting independently. Reuse the existing wire protocol, timing math, and calibration behavior. Keep the coordinator, media server, and player separate internally. Start with visible app operation and validate permissions, screen sleep, backgrounding, and service lifetime on each device.
2. **Offline room discovery and joining.** The preview uses a local UDP probe for tap-to-connect and still asks for the room code. Validate it across the target devices. Evaluate mDNS/DNS-SD and Android NSD if needed for friendly names or network compatibility. Keep QR and manual address/code as fallbacks. Discovery announces availability. The host controls access. Test multicast and ordinary device-to-device reachability separately on routers and hotspots. A QR code can address a discovery failure when the host remains reachable. Client isolation that blocks the underlying connection requires a different network arrangement.
3. **Common media delivery.** The preview gives each room its own selected source and media revision. Switching movies preserves room membership and roles, invalidates old readiness, and ignores stale player callbacks. Route local files, SMB files, and Plex downloads through the same room-authorized media interface. The host alone handles source credentials. Preserve original bytes where players can decode them. Report unsupported formats clearly and evaluate compatible versions where practical.
4. **SMB sources.** Desktop hosts can browse and select movies from reachable SMB2/SMB3 shares. Validate on Windows and Kubuntu, then evaluate Android and Fire OS host-side browsing. Only the host opens the share. [Desktop setup and tests](SMB.md)
5. **Authorized Plex downloads and offline storage.** The installed apps browse personal movie libraries, download with progress and storage checks, and let the host remove saved movies. Completed files enter the local-file pipeline. Verify access, denial, and offline room playback on a live Plex server and target devices. [Plex setup and offline test](PLEX.md)
6. **Plex downloads during travel.** With an authorized reachable Plex server, let one host download a movie and supply the room. Keep download state independent of room state. Allow synchronized playback while downloading when compatible media and playable bytes are available. Track available ranges, constrain seeks to retrievable data, resume interrupted transfers when supported, and retain completed and usable partial data. Validate source identity before resuming. If the file requires metadata or bytes that have not arrived, show the wait and hold playback at a safe position.
7. **Wider compatibility and efficiency.** Validate four screens and mixed platforms. Evaluate Wi-Fi Direct and USB networking separately. Add peer caching only after the single-host path is dependable.

Use one authoritative timeline for play, pause, resume, stop, and seek. Preserve per-screen timing, subtitle, and volume preferences. A real buffer or playback disconnect can pause the group without destroying the room. Rejoining follows the current timeline. The parent can now remove a disconnected viewer. The parent can allow viewers to pause the room. The permission starts disabled. Controller-only playback remains planned. The movie overlay exposes a millisecond playhead counter and parent play, pause, and 10-second skips. Measure real audio and video output on hardware. A 5 ms calibration step and a 5 ms synchronization target are distinct from measured alignment.

The [Samsung Tizen viewer](TIZEN.md) uses the same room and playback protocol. Chromium verified the launcher and playback path. Signed installation, remote input, and decoding still need a Samsung TV test.

## Hardware acceptance

| Scenario | Evidence required |
| --- | --- |
| Galaxy hosts offline | Laptop off and cellular data disabled. Two Fires discover, join, and stream one local file from the phone. |
| Fire hosts | Galaxy supplies the hotspot. The other Fire and Galaxy join a room hosted by the first tablet. Record any hotspot isolation limits. |
| Desktop hosts | Windows and Linux hosts share media with Android and Fire participants and respond to authorized controls. |
| Router without internet | Discovery and streaming work on ordinary Wi-Fi with internet unavailable. |
| Discovery fallback | With multicast unavailable and unicast reachable, joining succeeds through a fallback. |
| SMB | The host opens a share and participants play without mounting it or receiving its credentials. |
| Plex sign-in and dashboard | Restart the host and reopen Plex. Stream with a viewer, check one dashboard session, then pause, seek, and stop. Sign out and verify the saved movies remain. |
| Plex before travel | A completed authorized download plays and shares with internet disabled. |
| Plex during travel | One remote transfer supplies the room. Playback starts during download for a verified compatible source. |
| Internet interruption | The room survives. Playable data remains usable and a supported transfer continues when connectivity returns. |
| Recovery | Run at least 20 minutes, then test pause, seek, movie switch, buffering, backgrounding, disconnect, removal, and rejoin. Check calibration and record measured skew. |

Record the build, device OS, network mode, source format, calibration, measured output alignment, and any limitations. Automated checks support these tests. Device results determine whether a scenario passes.

[Plex's server API](https://developer.plex.tv/pms/) documents authenticated media retrieval and server refusal of downloads. Third-party access, compatible versions, and resumable or partial playback still need verification for the actual server and account. [Android network service discovery](https://developer.android.com/develop/connectivity/wifi/use-nsd) and [Media3](https://developer.android.com/media/media3/exoplayer) are starting points for discovery and native playback.
