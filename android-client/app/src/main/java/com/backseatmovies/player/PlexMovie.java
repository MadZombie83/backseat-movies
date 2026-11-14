package com.backseatmovies.player;

import java.io.IOException;
import java.io.InputStream;

record PlexMovie(String name, long size, String mimeType, OpenRange ranges,
                 Timeline timeline, Format format, Converter converter) implements MovieSource {
    PlexMovie(String name, long size, String mimeType, OpenRange ranges) {
        this(name, size, mimeType, ranges, null, null, null);
    }

    record Format(String container, String video, String audio, String profile, int width, int height, int bitDepth, int level) {
        boolean canDirectPlay(boolean avc, boolean hevc) {
            if (!("mp4".equals(container) || "m4v".equals(container)) || !"aac".equals(audio)
                    || width <= 0 || width > 1920 || height <= 0 || height > 1080 || bitDepth > 8) return false;
            return switch (video) {
                case "h264" -> avc && level <= 41 && profile.matches("baseline|constrained baseline|main|high");
                case "hevc" -> hevc && level <= 123 && "main".equals(profile);
                default -> false;
            };
        }
    }

    interface Converter {
        PlexHls open(PlexMovie original) throws IOException;
    }

    interface Timeline {
        void report(String state, long time, long duration);
    }
    interface OpenRange {
        InputStream open(long start, long length) throws IOException;
    }
}
