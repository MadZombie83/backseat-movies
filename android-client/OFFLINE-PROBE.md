# Android infrastructure-free radio experiment

**Experimental and optional.** This code is a native capability probe and an Android `WifiManager.startLocalOnlyHotspot` link test, not an offline movie-server feature. The current Android APK still connects to an existing reachable Backseat Movies companion.

## What this branch adds

- An **Offline connection options** dialog in the standalone Android/Fire OS client.
- Reports Android API level, whether the OS advertises Wi-Fi Direct, current Wi-Fi state, and whether the Android local-only-hotspot API exists.
- Allows an opt-in **local-only Wi-Fi hotspot without internet upstream**; displays temporary SSID/password when Android returns them.
- Handles Android 13+ nearby-Wi-Fi runtime permission and Android 8–12 location runtime permission, handles unsupported hardware, and stops a hotspot when exiting.
- Does not request location coordinates, share files, run a native media server, automatically join peer devices, or transfer playback authority. There is **no** JavaScript-to-native WebView bridge.

## Physical test plan

1. On the Android phone, open **Offline connection options**, record API number, Wi-Fi Direct feature reported/not reported, and hotspot availability. Keep existing companion connection disconnected during the test.
2. If supported, choose **Create local Wi-Fi**, grant Android's permission if asked, record whether you receive a Wi-Fi SSID/password. Check that no cellular/data upstream is required. **Do not assume every tablet can host a hotspot.**
3. On each Fire HD 10 11th gen, verify if it can join the phone's local-only hotspot as a normal Wi-Fi client, whether it has an IP address, and whether peer-to-peer TCP traffic works. The Fire tablet can often be a normal client even when it doesn't support Wi-Fi Direct group management.
4. Check Linux laptop connection from NetworkManager, note any isolation policies, and repeat with Android screen off/on and with battery saver (without changing the movie player).
5. Stop the hotspot; confirm SSID disappears and the OS cleans up radio state. Attempt stop during creation and test denied permission.
6. No existing LAN support should regress.

**Next implementation gates:** embedded Android coordinator + local media source, then discovery/approval and native Wi-Fi Direct group connection on hardware that supports it. Keep Wi-Fi group owner, media source, parent controller and timing coordinator separate roles. Re-forming wireless connectivity is distinct from coordinator election.

## Limitations

- Android API presence alone does **not** prove actual Wi-Fi radio support. Some Amazon Fire builds may omit APIs or disable hotspot use.
- Wi-Fi Direct itself is **only detected**, not used to create a group yet.
- The local-only hotspot has no internet and the app does not route internet access through it. Do not confuse it with the device's normal cellular tethering hotspot.
- Target SDK / runtime permissions are kept explicit for the current experimental app and will need review for later Android releases.
- Test on real hardware before Codex merges the branch with the Android package; this is not a universal Wi-Fi Direct solution.

Official references:
- https://developer.android.com/develop/connectivity/wifi/wifi-direct
- https://developer.android.com/develop/connectivity/wifi/localonlyhotspot
- https://developer.android.com/develop/connectivity/wifi/wifip2p
