# Browser investigation

Research date 2026-11-04. Source documentation establishes API behavior; only the verification log establishes experiments performed here. Silk support must be measured on the target tablets.

| Constraint | Implemented experiment | Current conclusion |
| --- | --- | --- |
| Local file selection/playback | Standard file input → object URL → HTML video; synthetic H.264/AAC local MP4 in two independent desktop Chrome contexts | Passed desktop; Fire picker, microSD access, codec/decode limits unverified |
| Offline UI | Service worker pre-caches all shell assets; reload with browser context offline | Passed on localhost; secure-origin requirement blocks ordinary LAN HTTP caching |
| Autoplay with sound | Explicit per-screen Prepare calls play/pause in user gesture; catches rejection | Gesture path passed desktop; retention after pause/rejoin on Silk/iOS unverified |
| Local WebSocket | Same-origin HTTP/WS or HTTPS/WSS companion; heartbeat and clock messages | Passed loopback integration and desktop browser tests; firewall/hotspot reachability unverified |
| WebRTC signaling | SDP relay through same session WS; no public STUN/TURN; offer/answer with gathered host candidates | Direct desktop round trip passed; Fire-to-Fire and isolation behavior unverified; not carrying playback sync |
| Device discovery | Manual companion address + room code only | No browser discovery implemented; do not equate WebRTC signaling with discovery |
| Mobile hotspot/client isolation | Run reachability + WebSocket + WebRTC checks separately in Fire guide | No physical hotspot test performed; if peers can reach companion but not each other WS can work; if companion is blocked it cannot |
| Wi-Fi Direct | Android native APIs reviewed; no native code | Possible companion/client enhancement, subject to device permissions/support; browser page cannot simply call native Wi-Fi P2P APIs |
| USB-C networking | Test plan only | Connector shape does not establish Ethernet gadget/host/tethering/charging support; no purchase recommendation or working claim |
| Mixed platforms | Standard APIs and transport-neutral protocol | Windows 10/11, Chromebook, Linux, Android/Fire OS, iOS/macOS remain test candidates, not certified platforms |

## Sources and implications

- [File API / object URLs (MDN)](https://developer.mozilla.org/en-US/docs/Web/API/File_API/Using_files_from_web_applications): use explicit file selection; don't depend on arbitrary filesystem access or persist an object URL across restarts.
- [Secure contexts (MDN)](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts): service worker registration requires a secure context; localhost is special, a tablet opening the companion's LAN HTTP address is not localhost. TLS deployment is a real product problem.
- [Autoplay (MDN)](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Autoplay): audible playback can be denied; retain the explicit prepare/retry workflow and test on every browser.
- [WebRTC peer connections](https://webrtc.org/getting-started/peer-connections): signaling is outside the WebRTC specification; WebRTC does not remove the pairing/bootstrap requirement. Host-candidate-only connectivity is an experiment, not guaranteed connectivity through isolated hotspots.
- [Local network access (MDN)](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Local_network_access): browser local-network permission and secure-context rules can evolve. Same-origin companion hosting avoids assuming a public HTTPS page can freely open local WS endpoints. Record prompts and failures on actual browser versions.
- [Android Wi-Fi Direct](https://developer.android.com/develop/connectivity/wifi/wifi-direct): native P2P discovery/connection has platform APIs and permissions. Validate Fire OS implementations separately before adopting them.

These findings support continuing the browser-first experiment, not a conclusion that browser-only, two-tablet, companion-free travel use is solved. The next gate is a physical two-Fire session, then packaging/discovery decisions.
