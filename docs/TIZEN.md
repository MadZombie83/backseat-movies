# Backseat Movies for Samsung TVs

This developer preview targets Samsung Smart TVs with Tizen 6.5 or later,
starting with the 2022 generation. Confirm the model and year before testing.
The TV joins an existing room. Use the current Windows, Linux, Android, or
Fire OS app as the movie host. The TV loads the shared room player from that
host on your local network. Once installed, local movie playback needs no
internet when the TV can reach the host.

## Build and install

1. Install Tizen Studio, the Web CLI, the TV Extension, and Samsung Certificate
   Extension. Create a Samsung **TV** certificate profile that includes the
   target TV’s DUID. Keep certificate files and passwords on your machine.
2. Enable Developer Mode on the TV, enter the development laptop’s IP,
   and restart the TV. Connect the laptop and TV to the same network.
   Connect using Tizen Studio Device Manager and permit app installation.
3. Open your Backseat Movies source folder and run these commands. Adjust
   the CLI path and certificate profile name for your installation. The
   builder detects the standard `$HOME/tizen-studio` installation. Use
   the CLI’s `security-profiles list` command to find your profile.

```sh
export TIZEN_CLI="$HOME/tizen-studio/tools/ide/bin/tizen"
export TIZEN_PROFILE="BackseatTV"
bash Build-Backseat-Movies.sh tizen --check
bash Build-Backseat-Movies.sh tizen
```

To build all four formats together, run `bash Build-Backseat-Movies.sh all` after exporting `TIZEN_PROFILE`.

The builder prints the output directory under `releases/`. It includes a
signed `.wgt`, checksums, and a source commit record. Use the exact output
directory in the install command. Get the TV serial from
`"$HOME/tizen-studio/tools/sdb" devices`.

```sh
"$TIZEN_CLI" install -s "TV_SERIAL" --name "Backseat-Movies-1.0.16-preview-Samsung-Tizen.wgt" -- "/path/printed/by/the/builder"
"$TIZEN_CLI" run -s "TV_SERIAL" -p BSeatMovie.BackseatMovies
```

## Test together

1. Start a room with an H.264/AAC MP4 on another device. Select **Invite
   screens** and note the host IP, port, and six-digit code.
2. On the TV, enter the address and code, choose **Join room**, then use
   **Prepare this screen**. On the host, start playback.
3. Check remote focus, video and audio, pause/resume, seeking, and reconnect
   after a brief network interruption. Check the TV's sound against the
   other devices and use **Fine-tune this screen** to adjust the TV’s timing. Return or **Change host or room** returns to setup.

The launcher passed join, playback, and room exit over a private IPv4 address in Chromium. Run the check with `CHROME_PATH=/usr/bin/google-chrome npm run test:tizen` on a development machine with FFmpeg.

The signed package, remote behavior, Samsung runtime networking, and media
decoding require a physical TV test. This build is for development
installation. Samsung documents additional review requirements for hosted
TV apps, and remote iframes can behave differently in its emulator.

- [Samsung TV setup and device testing](https://developer.samsung.com/smarttv/develop/getting-started/using-sdk/tv-device.html)
- [Samsung certificate profiles](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/creating-certificates.html)
- [Samsung CLI commands](https://developer.samsung.com/smarttv/develop/getting-started/using-sdk/command-line-interface.html)
- [Samsung TV web engines](https://developer.samsung.com/smarttv/develop/specifications/web-engine-specifications.html)
- [Samsung hosted apps](https://developer.samsung.com/smarttv/develop/faq/hosted-applications.html)
