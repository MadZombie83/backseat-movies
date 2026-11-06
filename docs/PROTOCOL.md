# Backseat protocol v1

Each JSON message has `v: 1` and `type`. One same-origin WebSocket at the serving origin. Time units: milliseconds on the coordinator's monotonic clock; video position/duration and drift reports: seconds. Unknown versions fail. Wire protocol is separate from the transport and can be carried by a later native client. This is not compatible with Syncplay servers.

| Direction | Message | Purpose |
| --- | --- | --- |
| client → server | `hello {create:true,name}` | Create room and become parent |
| client → server | `hello {code,name,token?}` | Join/rejoin; token is per-player private capability |
| server → client | `welcome {id,token,code}` | Save token in tab session storage; never share it |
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
