# Backseat protocol v1

Each JSON message has `v: 1` and `type`. One same-origin WebSocket at the serving origin. Time units: milliseconds on the coordinator's monotonic clock; video position/duration and drift reports: seconds. Unknown versions fail. Wire protocol is separate from the transport and can be carried by a later native client. This is not compatible with Syncplay servers.

| Direction | Message | Purpose |
| --- | --- | --- |
| client → server | `hello {create:true,name}` | Create room and become parent |
| client → server | `hello {code,name,token?}` | Join/rejoin; token is per-player private capability |
| server → client | `welcome {id,token,code,sharedMovie?}` | Save the member token locally. When present, load the shared movie before preparing. |
| client → server | `ping {t0}` | Client monotonic timestamp |
| server → client | `pong {t0,server}` | Estimate clock offset/RTT |
| client → server | `ready {ready,media:{size,duration}}` | Set preparation and coarse media match |
| client → server | `command {action,position?}` | Parent only: play/pause/seek with finite position 0–604800; stop ignores position and resets the room to 00:00 |
| client → server | `buffer {}` | Any player can force a safe group pause |
| client → server | `telemetry {drift}` | Finite drift in seconds; converted to ms in roster |
| server → clients | `state {code,host,state,players}` | Authoritative snapshot and roster |
| either via server | `signal {to,data}` / `{from,data}` | Experimental SDP offer/answer relay, room scoped |
| server → client | `error {message}` | Human-readable rejection |

State: `{seq,position,at,playing,reason}`. Revision `seq` increases only for authoritative playback changes, not roster updates. Before a scheduled play epoch, position stays constant. During playback: target = position + max(0,serverNow−at)/1000. A paused snapshot holds its position. Play schedules at now+800; pause snapshots the current target; seek preserves current playing flag. Clients cancel pending callbacks on newer state or disconnect. After a reconnect, reset the local revision filter because the coordinator epoch may have changed.

Parent Stop is a single authoritative state change (`playing:false, position:0, reason:"stop"`), not separate Pause and Seek commands. Clients display exactly 00:00 on Stop, even if their saved timing adjustment is negative. Stop retains preparation and the chosen local files. Rewind/forward UI sends ordinary seek commands calculated from the shared room timeline while preserving the existing playing/paused state.

Play requires all registered players online/prepared, finite media duration, identical byte size and duration within 0.5 seconds. A disconnected child blocks resume for up to the retention window unless it rejoins; the parent may create a new session. All joins pause, including resumed peers. Autoplay rejection must reset readiness and pause the room.

Payload limit 16 KiB; per-socket rate limit 30 messages/second. Parent id alone grants nothing: server associates command privileges with the socket authenticated by its random member token. Codes have six digits and are not hardened passwords. WSS and stronger invitation/rate controls are required beyond trusted LAN testing.

The optional `sharedMovie` descriptor contains `{name,size,url}`. Its URL is relative to the host, scoped to one room and connection, and separate from the member's resume token. A replacement connection receives a fresh URL. The host serves GET and HEAD, supports a single byte range, and rejects new requests using the old URL after replacement or disconnect. Rejoining retains the room timeline and resets readiness.

Parent clients can send `{v:1,type:"remove-screen",id}` to remove a disconnected viewer from their room. The server rejects removal of the parent or a connected viewer. The removed screen must join again by room code.

Parent clients can send `{v:1,type:"viewer-pause",allowed:true}` to grant viewers pause permission for the current room. It defaults to false. State messages carry the permission as `viewerPause`. An authorized viewer pause uses the coordinator’s current position, regardless of the client’s supplied playhead.

The desktop picker gives the local player a short-lived, single-use launch token. The optional `launch` field on a create `hello` consumes that token and sets the room source. Viewers still join by code and receive separate stream URLs. The selected file path stays in the desktop process.


Clients that support switching the shared source send `movieUpdates: true` in
`hello`. The server includes `mediaRevision` in `welcome`. When a host replaces
the source, the room keeps its code and member tokens. The server increments
`mediaRevision`, clears readiness, resets playback to zero, and sends each
screen `movie-changed {mediaRevision,sharedMovie}` with a fresh stream URL.
Clients include that revision in `ready`, `buffer`, `command`, and `telemetry`;
the server ignores messages for an older movie. Older clients can use the
initial movie at revision zero. The host can switch movies when every retained
screen supports updates.


A modern `hello` may include `playback {avc,hevc,hls}` with boolean
player capabilities for the H.264 High and HEVC Main profiles and H.264/AAC
HLS playback. Hosts compare reports from connected screens with Plex metadata.
A viewer can also send `picture-problem {mediaRevision}` for a live Plex
original. The host requests one compatible rendition and uses the existing
`movie-changed` event to distribute fresh access URLs while preserving the
playhead. For HLS shared movies, the descriptor adds `delivery:"hls"` and
may include `duration` in seconds. Playlist and segment requests use the same
per-screen room authorization. The host keeps all Plex authorization private.
