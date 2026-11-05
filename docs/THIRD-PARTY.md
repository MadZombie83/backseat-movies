# Research and third-party licenses

Reviewed 2026-11-04. No source from the following projects was copied or translated. Study observations are not a claim of protocol compatibility or completed interoperability testing.

- [Syncplay](https://github.com/Syncplay/syncplay): repository states Apache-2.0. Inspiration: each participant has local media, rooms coordinate playheads rather than distributing files. Evaluate its actual protocol before any future interoperability decision; keep required attribution/notices if code is reused.
- [Synkplay / syncplay-mobile](https://github.com/yuroyami/syncplay-mobile): repository states AGPL-3.0. Inspiration: native mobile clients and player integration matter. Do not incorporate its implementation without an explicit project licensing decision and review of AGPL obligations.
- [YarmiplayTV](https://github.com/Yarmiplay/YarmiplayTV): repository states Apache-2.0, with a web client and native player integrations. Inspiration: separate protocol and playback adapters. Its FFmpeg/libmpv and other bundled components have their own notices; do not assume a top-level license covers every dependency or redistribute codecs without checking obligations.

Runtime dependency: [ws](https://github.com/websockets/ws), pinned to 8.22.1, MIT. `node_modules/ws/LICENSE` is retained by package installation; dependency metadata is in package.json. Development-only Playwright and external FFmpeg are used for generated test content, not bundled in the application. Run a dependency advisory review before a wider release. The project's original source license is left to the owner; no public open-source license is implied by repository creation.

Temporary `public/icon.svg` is original geometric artwork matching the approved palette. The previously generated logo/icon files have not been supplied or recovered here.
