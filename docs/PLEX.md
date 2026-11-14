# Stream or download from Plex

Windows, Linux, Android, and Fire OS can stream or download a movie from Plex.
Browser viewers join through the usual room link or code. They use the
host’s local stream and need no Plex account or token.

1. Open **Plex** beside Movie on desktop, or **Plex** in the Android
   toolbar. Choose **Download from Plex** on Android.
2. The first time, choose **Sign in with Plex**, finish in your browser,
   and return to Backseat Movies. Choose a Plex Media Server from your account.
3. Choose a personal movie library and an individual movie. Choose
   **Stream movie** for immediate room playback or **Download movie**
   for offline use. Start with a single-file H.264/AAC MP4. The app prefers that
   format when the movie has several versions.
4. If streaming, the room opens after Plex confirms it can serve the file.
   Keep the host connected to Plex. For offline viewing, wait for the download to finish. Open the movie from the downloaded
   list and choose **Host movie**. Downloaded files are kept in the
   app’s storage and can be removed from the same list.
5. To test a downloaded movie, keep the devices on the same Wi-Fi, turn off internet access or stop
   the Plex server, and join with the room link or code. Prepare each
   screen and start playback on the host. Test pause, seek, and rejoin.

## Stay signed in

Sign-in requires internet access to Plex. Your browser handles your password.
Backseat Movies saves the returned access credential with Windows secure
storage, a Linux keyring, or Android Keystore. If secure storage is unavailable,
the current app run can still use Plex. If access expires, sign in again.

Choose **Sign out** in the Plex picker to clear this installation’s saved
sign-in. An active stream can continue until you stop the room or change
movies. Downloaded movies stay available in the saved list. The server
and account must authorize downloads. [Plex Downloads overview][downloads]

## Check the Plex dashboard

1. From the host, choose **Stream movie**. Have another screen join.
2. Prepare both screens and start the movie. In Plex Web, open your
   server’s **Dashboard → Now Playing**. Look for one Backseat Movies
   session for the room.
3. Pause, resume, and seek. Check that the session position and playback
   state follow the room. End the room or change movies to stop reporting
   the old movie.

The host sends Plex the room’s live playback state and progress. Playing a
downloaded or local file works offline and sends no playback updates to Plex.
[Plex Media Server timeline API](https://developer.plex.tv/pms/#tag/Timeline)

## Sound but no picture

Update the host and viewer apps together. A browser viewer can reload the
room link to get the current player from the host. When a screen joins, it
reports the formats its player says it can decode. If the selected version
falls outside a connected screen’s reported support, the host asks Plex for
one compatibility stream with up to 720p H.264 video and stereo AAC audio.
Plex converts the movie and the host relays the result to all screens.

If playback has sound but no picture, open **Room setup** and tap
**Sound but no picture?** on the affected screen during a live Plex stream.
The room pauses during conversion. Each screen prepares again before the
host resumes at the same position. The room code stays the same. The Plex
server must allow transcoding, and each screen needs to play H.264 and HLS.

On the 11th-generation Fire HD 10s, test one movie that already plays and
one that previously gave you a black screen. Check for a visible picture on
both tablets. Pause, seek, and resume, then stop the room. In Plex Dashboard,
look for one Backseat Movies session and check the video transcode details
for the problem title. Repeat with an Android host and a desktop host.
[Amazon Fire HD specifications](https://developer.amazon.com/docs/device-specs/ft-device-specifications-firehd-models.html)
· [Plex playback modes](https://support.plex.tv/articles/200430303-streaming-overview/)

The preview retrieves original single-file movies and checks the byte
count before making the file available offline. Streaming forwards seekable movie ranges through the room host.
Download resumption, TV libraries, rentals, and playback while downloading
remain outside this preview. Hosts can still play ordinary local
files offline without a Plex account.

Automatic tests use a mock Plex Media Server. Verify with a real Plex
server and the Galaxy and Fire HD 10s before relying on the preview for
a trip. Test a denied download and cancellation as well as offline playback.

Plex and Plex Media Server are trademarks of Plex, Inc. Backseat Movies
is independently developed and is not affiliated with or endorsed by Plex.
See **About → Legal & Trademarks** on desktop, **Help → About → Legal &
Trademarks** on Android/Fire OS, or **Legal & Trademarks** in browser Help.

The optional source button uses the plain text label **Plex** with Backseat
Movies styling. The published trademark guidelines describe compatibility
advertising and links, and do not clearly grant permission to use the Plex
icon as a source-selection control. The official [brand portal][brand] is
the source for artwork and identity specifications. Its clear-space
measurement could not be verified. The app ships no Plex artwork.
If Plex confirms this use, select the approved dark-background variant
and verify its minimum clear space, proportions, and colors before inclusion.
[Plex trademark guidelines][marks]

[downloads]: https://support.plex.tv/articles/downloads-overview/
[brand]: https://brand.plex.tv/
[marks]: https://www.plex.tv/about/privacy-legal/plex-trademarks-and-guidelines/
