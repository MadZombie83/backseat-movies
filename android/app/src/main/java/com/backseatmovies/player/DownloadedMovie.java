package com.backseatmovies.player;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;

final class DownloadedMovie implements MovieSource {
    private final File file;
    private final long size;

    DownloadedMovie(File file) throws IOException {
        this.file = file;
        size = file.length();
        if (!file.isFile() || size <= 0) throw new IOException("The downloaded movie is unavailable.");
    }

    @Override public String name() {
        return file.getName().replaceFirst(" - [a-f0-9-]{36}\\.[a-z0-9]+$", "");
    }

    @Override public long size() { return size; }

    @Override public String mimeType() {
        return switch (file.getName().substring(file.getName().lastIndexOf('.') + 1)) {
            case "mp4", "m4v" -> "video/mp4";
            case "mov" -> "video/quicktime";
            case "mkv" -> "video/x-matroska";
            case "webm" -> "video/webm";
            default -> "application/octet-stream";
        };
    }

    @Override public FileInputStream open() throws IOException {
        if (file.length() != size) throw new IOException("The downloaded movie changed.");
        return new FileInputStream(file);
    }
}
