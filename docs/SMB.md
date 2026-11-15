# Host a movie from a network share

Backseat Movies can host a movie from an SMB2 or SMB3 share on Windows
and Linux. The host’s operating system handles access to the share.
Other screens join the Backseat Movies room and receive the movie from
the host. They need access to the host over the local network.

## Connect on the host

- **Windows 10 or 11.** In File Explorer, open `\\server\Movies` or use
  **This PC → Map network drive** to give the share a drive letter.
  If prompted, sign in there. In Backseat Movies, choose **Network share**
  and enter `\\server\Movies`, `smb://server/Movies`, or a mapped folder
  such as `M:\Kids`. [Windows file sharing guide][windows]
- **Kubuntu and other KDE desktops.** In Dolphin, open
  `smb://server/Movies` and sign in there if prompted. In Backseat Movies,
  choose **Network share** and enter the same address. The app asks KDE’s
  KIO FUSE service to make the share available to the file picker.
  [KDE network share guide][kde]
- **Linux with an existing mount.** Choose **Network share** and enter
  the absolute folder path, such as `/mnt/movies`. This also works when
  KIO FUSE is unavailable. The normal **Host a movie** picker can open
  mapped or mounted files as well.

Choose **Browse movies** and select a video. Start with an MP4 with
H.264 video and AAC audio. Keep the host connected to the share throughout
playback. Android and Fire OS can join these rooms. Browsing an SMB share
from an Android or Fire OS host is a separate roadmap step.

## Test with two screens

1. Host a movie from the network share. Join from a browser or tablet
   using the room link or code. Prepare each screen and start the movie.
2. Pause, seek past the buffered section, and resume. Check visible
   playback on both screens.
3. On the desktop host, choose **Network share** again and pick a
   different movie. Confirm that both screens remain in the room.
   Prepare them again and play.
4. For a recovery check, briefly disconnect the host from the share.
   Reconnect the share, then choose the movie again if playback was
   interrupted. If a file was replaced on the share, select it again
   to give the room the new file.

[windows]: https://support.microsoft.com/en-us/windows/experience/connectivity-networking/file-sharing-over-a-network-in-windows
[kde]: https://linux.kde.org/docs/network-shares/
