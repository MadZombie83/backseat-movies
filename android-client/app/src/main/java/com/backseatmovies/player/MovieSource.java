package com.backseatmovies.player;

import java.io.FileInputStream;
import java.io.IOException;

interface MovieSource {
    String name();
    long size();
    String mimeType();
    default PlexMovie.Timeline timeline() { return null; }
    default FileInputStream open() throws IOException { throw new IOException("Source is not a local file."); }
}
