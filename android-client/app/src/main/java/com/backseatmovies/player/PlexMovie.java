package com.backseatmovies.player;

import java.io.IOException;
import java.io.InputStream;

record PlexMovie(String name, long size, String mimeType, OpenRange ranges,
                 Timeline timeline) implements MovieSource {
    PlexMovie(String name, long size, String mimeType, OpenRange ranges) {
        this(name, size, mimeType, ranges, null);
    }

    interface Timeline {
        void report(String state, long time, long duration);
    }
    interface OpenRange {
        InputStream open(long start, long length) throws IOException;
    }
}
