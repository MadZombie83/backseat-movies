package com.backseatmovies.player;

import android.content.ContentResolver;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.FileInputStream;
import java.io.IOException;

final class LocalMovie implements MovieSource {
    private final ContentResolver resolver;
    private final Uri uri;
    private final String name;
    private final long size;
    private final String mimeType;

    LocalMovie(ContentResolver resolver, Uri uri) throws IOException {
        this.resolver = resolver;
        this.uri = uri;
        String displayName = "Local movie";
        try (Cursor cursor = resolver.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0)) displayName = cursor.getString(0);
        }
        name = displayName;
        String mime = resolver.getType(uri);
        mimeType = mime != null && mime.matches("video/[a-zA-Z0-9.+-]+") ? mime : "application/octet-stream";
        try (FileInputStream input = openDocument()) {
            size = input.getChannel().size();
            if (size <= 0) throw new IOException("Choose a video saved on this device.");
            input.getChannel().position(size - 1);
            if (input.read() == -1) throw new IOException("The movie could not be read.");
        }
    }

    private FileInputStream openDocument() throws IOException {
        ParcelFileDescriptor descriptor = resolver.openFileDescriptor(uri, "r");
        if (descriptor == null) throw new IOException("Could not open the selected movie.");
        return new ParcelFileDescriptor.AutoCloseInputStream(descriptor);
    }

    @Override public FileInputStream open() throws IOException {
        FileInputStream input = openDocument();
        try {
            if (input.getChannel().size() != size) throw new IOException("The selected movie changed.");
            return input;
        } catch (IOException error) {
            input.close();
            throw error;
        }
    }

    @Override public String name() { return name; }
    @Override public long size() { return size; }
    @Override public String mimeType() { return mimeType; }
}
