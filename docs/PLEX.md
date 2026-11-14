# Download from Plex

Windows, Linux, Android, and Fire OS can host a downloaded Plex movie.
Browser viewers join through the usual room link or code. They use the
host’s local stream and need no Plex account or token.

1. Open **Plex** beside Movie on desktop, or **Plex** in the Android
   toolbar. Choose **Download from Plex** on Android.
2. Choose **Sign in with Plex**, finish in your browser, and return to
   Backseat Movies. Choose a Plex Media Server from your account.
3. Choose a personal movie library and an individual movie. Choose
   **Stream movie** for immediate room playback or **Download movie**
   for offline use. Start with a single-file H.264/AAC MP4. The app prefers that
   format when the movie has several versions.
4. If streaming, the room opens after Plex confirms it can serve the file.
   Keep the host connected to Plex. For offline viewing, wait for the download to finish. Open the movie from the downloaded
   list and choose **Host movie**. Downloaded files are kept in the
   app’s storage and can be removed from the same list.
5. Keep the devices on the same Wi-Fi, turn off internet access or stop
   the Plex server, and join with the room link or code. Prepare each
   screen and start playback on the parent. Test pause, seek, and rejoin.

Sign-in requires internet access to Plex. Plex handles your password in
your browser. Backseat Movies keeps the returned access credentials in
memory for the picker session. Saved movies remain available offline. The Plex server and account must authorize
downloads. A refusal is shown in the picker. [Plex Downloads overview][downloads]

The preview retrieves original single-file movies and checks the byte
count before making the file available offline. Streaming forwards seekable movie ranges through the room host.
Download resumption, transcoding, TV libraries, rentals, and playback
while downloading remain outside this preview. Hosts can still play ordinary local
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
