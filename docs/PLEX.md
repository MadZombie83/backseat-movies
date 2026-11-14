# Download from Plex

Windows, Linux, Android, and Fire OS can host a downloaded Plex movie.
Browser viewers join through the usual room link or code. They use the
host’s local stream and need no Plex account or token.

1. Open **Plex** beside Movie on desktop, or **Plex** in the Android
   toolbar. Choose **Download from Plex** on Android.
2. Enter the address of a Plex Media Server you can access and your
   Plex access token. Use the server’s HTTPS address where available.
3. Choose a personal movie library and an individual movie. Download
   a single-file H.264/AAC MP4 for the first test. The app prefers that
   format when the movie has several versions.
4. Wait for the download to finish. Open the movie from the downloaded
   list and choose **Host movie**. Downloaded files are kept in the
   app’s storage and can be removed from the same list.
5. Keep the devices on the same Wi-Fi, turn off internet access or stop
   the Plex server, and join with the room link or code. Prepare each
   screen and start playback on the parent. Test pause, seek, and rejoin.

The token is entered in the hosting app and held in memory for that Plex
picker session. Use Plex’s [token instructions][token]. Enter the token
only inside Backseat Movies. The Plex server and account must authorize
downloads. A refusal is shown in the picker. [Plex Downloads overview][downloads]

The preview retrieves original single-file movies and checks the byte
count before making the file available offline. It does not include live
Plex playback, download resumption, transcoding, TV libraries, rentals,
or playback while downloading. Hosts can still play ordinary local
files offline without a Plex account.

Automatic tests use a mock Plex Media Server. Verify with a real Plex
server and the Galaxy and Fire HD 10s before relying on the preview for
a trip. Test a denied download and cancellation as well as offline playback.

Plex and Plex Media Server are trademarks of Plex, Inc. Backseat Movies
is an independent application. [Plex trademark guidelines][marks]

[token]: https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/
[downloads]: https://support.plex.tv/articles/downloads-overview/
[marks]: https://www.plex.tv/about/privacy-legal/plex-trademarks-and-guidelines/
