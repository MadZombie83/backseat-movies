package com.backseatmovies.player;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class MovieRange {
    private static final Pattern RANGE = Pattern.compile("bytes=(\\d*)-(\\d*)", Pattern.CASE_INSENSITIVE);
    final long start;
    final long length;
    final boolean partial;

    private MovieRange(long start, long length, boolean partial) {
        this.start = start;
        this.length = length;
        this.partial = partial;
    }

    static MovieRange parse(String header, long size) {
        if (size <= 0) return null;
        if (header == null) return new MovieRange(0, size, false);
        Matcher match = RANGE.matcher(header.trim());
        if (!match.matches()) return null;
        try {
            if (match.group(1).isEmpty()) {
                long count = Long.parseLong(match.group(2));
                if (count == 0) return null;
                count = Math.min(size, count);
                return new MovieRange(size - count, count, true);
            }
            long start = Long.parseLong(match.group(1));
            long end = match.group(2).isEmpty() ? size - 1 : Long.parseLong(match.group(2));
            if (start >= size || end < start) return null;
            return new MovieRange(start, Math.min(size - 1, end) - start + 1, true);
        } catch (NumberFormatException invalid) {
            return null;
        }
    }
}
