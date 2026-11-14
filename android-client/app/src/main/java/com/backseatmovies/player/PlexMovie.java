package com.backseatmovies.player;

import java.io.IOException;
import java.io.InputStream;

record PlexMovie(String name, long size, String mimeType, OpenRange ranges) implements MovieSource {
    interface OpenRange {
        InputStream open(long start, long length) throws IOException;
    }
}
