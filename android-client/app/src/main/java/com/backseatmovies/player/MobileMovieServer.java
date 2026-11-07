package com.backseatmovies.player;

import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.os.ParcelFileDescriptor;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.FileInputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.channels.FileChannel;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Enumeration;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Foreground-only, local byte-range server for a user-selected SAF movie URI.
 *
 * The random 256-bit path token is a bearer capability. Only private IPv4
 * peers are admitted; directory traversal and arbitrary file paths are never
 * accepted. The server only opens the single document the user picked.
 *
 * Android/Fire OS may pause networking when the Activity is backgrounded.
 * No transcoding, internet, or UPnP/port forwarding is performed.
 */
final class MobileMovieServer implements AutoCloseable {
    static final class Movie {
        final String name;
        final long size;
        final String url;
        Movie(String name, long size, String url) {
            this.name = name; this.size = size; this.url = url;
        }
    }

    private final Context context;
    private final ExecutorService readers = Executors.newFixedThreadPool(4);
    private volatile ServerSocket listener;
    private volatile boolean running;
    private volatile Uri sharedUri;
    private volatile String token;
    private volatile long size;
    private volatile String contentType;
    private Thread acceptThread;

    MobileMovieServer(Context context) { this.context = context.getApplicationContext(); }

    synchronized Movie share(Uri uri) throws IOException {
        closeListener();
        if (uri == null || !"content".equalsIgnoreCase(uri.getScheme()))
            throw new IOException("Choose a movie with Android's document picker");
        long fileSize = -1;
        String name = "Shared movie";
        try (Cursor c = context.getContentResolver().query(
                uri, new String[]{ OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE },
                null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int n = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                int s = c.getColumnIndex(OpenableColumns.SIZE);
                if (n >= 0 && !c.isNull(n)) name = c.getString(n);
                if (s >= 0 && !c.isNull(s)) fileSize = c.getLong(s);
            }
        } catch (RuntimeException ignored) {
            // Some document providers do not support metadata columns.
        }
        if (fileSize <= 0) {
            try (ParcelFileDescriptor fd = context.getContentResolver().openFileDescriptor(uri, "r")) {
                fileSize = fd == null ? -1 : fd.getStatSize();
            }
        }
        if (fileSize <= 0)
            throw new IOException("Movie provider did not return a seekable file size");
        String mime = context.getContentResolver().getType(uri);
        if (mime == null || !mime.startsWith("video/"))
            mime = name.toLowerCase(Locale.ROOT).endsWith(".webm") ? "video/webm" : "video/mp4";

        String ip = privateLocalIp();
        if (ip == null)
            throw new IOException("Connect the device to private Wi-Fi/hotspot before sharing");
        byte[] random = new byte[32];
        new SecureRandom().nextBytes(random);
        StringBuilder tokenBuilder = new StringBuilder(64);
        for (byte b : random)
            tokenBuilder.append(String.format(Locale.ROOT, "%02x", b & 0xff));

        ServerSocket socket = new ServerSocket(0, 8);
        socket.setReuseAddress(true);
        sharedUri = uri;
        size = fileSize;
        contentType = mime;
        token = tokenBuilder.toString();
        listener = socket;
        running = true;
        acceptThread = new Thread(() -> {
            while (running) {
                try {
                    Socket client = socket.accept();
                    client.setSoTimeout(12000);
                    readers.execute(() -> serve(client));
                } catch (IOException | RuntimeException error) {
                    if (running) {
                        // A transient accept error should not spin indefinitely.
                        try { Thread.sleep(200); } catch (InterruptedException ignored) { break; }
                    }
                }
            }
        }, "backseat-movie-accept");
        acceptThread.setDaemon(true);
        acceptThread.start();
        return new Movie(name, fileSize,
            "http://" + ip + ":" + socket.getLocalPort() + "/stream/" + token);
    }

    private static boolean isPrivate(InetAddress address) {
        if (!(address instanceof Inet4Address)) return false;
        byte[] a = address.getAddress();
        int x = a[0] & 255, y = a[1] & 255;
        return x == 10 || (x == 172 && y >= 16 && y <= 31) ||
                (x == 192 && y == 168);
    }
    private static int interfaceRank(NetworkInterface iface) {
        String n = iface.getName().toLowerCase(Locale.ROOT);
        // Cellular, VPN and virtual interfaces can expose a private 10.x
        // address that the tablets cannot reach. Never advertise those.
        if (n.startsWith("rmnet") || n.startsWith("ccmni") ||
            n.startsWith("pdp") || n.startsWith("clat") ||
            n.startsWith("tun") || n.startsWith("ppp") ||
            n.startsWith("dummy")) return 2;
        // Prefer the Wi-Fi/hotspot interface, including Samsung's softap.
        return n.startsWith("wlan") || n.startsWith("ap") ||
               n.startsWith("softap") || n.startsWith("swlan") ||
               n.startsWith("wifi") ? 0 : 1;
    }

    private static String privateLocalIp() throws IOException {
        Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
        if (interfaces == null) return null;
        List<NetworkInterface> list = Collections.list(interfaces);
        // Prefer actual Wi-Fi/tether interfaces over virtual/VPN adapters.
        list.sort(Comparator.comparingInt(MobileMovieServer::interfaceRank));
        for (NetworkInterface iface : list) {
            if (!iface.isUp() || iface.isLoopback()) continue;
            if (interfaceRank(iface) == 2) continue;
            for (InetAddress addr : Collections.list(iface.getInetAddresses())) {
                if (isPrivate(addr)) return addr.getHostAddress();
            }
        }
        return null;
    }

    private void serve(Socket client) {
        try (Socket socket = client;
             BufferedInputStream input = new BufferedInputStream(socket.getInputStream());
             OutputStream output = new BufferedOutputStream(socket.getOutputStream())) {
            if (!isPrivate(socket.getInetAddress())) {
                writeError(output, 403, "Forbidden");
                return;
            }
            String line = readLine(input, 2048);
            if (line == null) return;
            String[] start = line.split(" ");
            if (start.length != 3) { writeError(output, 400, "Bad Request"); return; }
            String method = start[0], path = start[1];
            if (!method.equals("GET") && !method.equals("HEAD")) {
                writeError(output, 405, "Method Not Allowed"); return;
            }
            String range = null;
            int remaining = 12288;
            while (true) {
                String header = readLine(input, 2048);
                if (header == null) return;
                remaining -= header.length();
                if (remaining < 0) { writeError(output, 431, "Request Header Fields Too Large"); return; }
                if (header.isEmpty()) break;
                if (header.regionMatches(true, 0, "Range:", 0, 6))
                    range = header.substring(6).trim();
            }
            if (!path.equals("/stream/" + token) || !running) {
                writeError(output, 404, "Not Found"); return;
            }
            long begin = 0, end = size - 1;
            boolean partial = range != null;
            if (partial) {
                if (!range.startsWith("bytes=") || range.indexOf(',') >= 0) {
                    writeError(output, 416, "Range Not Satisfiable"); return;
                }
                String value = range.substring(6);
                int dash = value.indexOf('-');
                if (dash < 0) { writeError(output, 416, "Range Not Satisfiable"); return; }
                try {
                    if (dash == 0) {
                        long suffix = Long.parseLong(value.substring(1));
                        if (suffix < 1) throw new NumberFormatException();
                        begin = Math.max(0, size - suffix);
                    } else {
                        begin = Long.parseLong(value.substring(0, dash));
                        if (dash < value.length() - 1)
                            end = Math.min(size - 1, Long.parseLong(value.substring(dash + 1)));
                    }
                    if (begin < 0 || begin >= size || end < begin)
                        throw new NumberFormatException();
                } catch (NumberFormatException error) {
                    writeError(output, 416, "Range Not Satisfiable"); return;
                }
            }
            long length = end - begin + 1;
            StringBuilder h = new StringBuilder(partial
                    ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n");
            h.append("Content-Type: ").append(contentType).append("\r\n")
             .append("Accept-Ranges: bytes\r\n")
             .append("Content-Length: ").append(length).append("\r\n")
             .append("Cache-Control: private, no-store\r\n")
             .append("X-Content-Type-Options: nosniff\r\n")
             .append("Referrer-Policy: no-referrer\r\n")
             .append("Connection: close\r\n");
            if (partial)
                h.append("Content-Range: bytes ").append(begin).append('-')
                  .append(end).append('/').append(size).append("\r\n");
            h.append("\r\n");
            output.write(h.toString().getBytes(java.nio.charset.StandardCharsets.US_ASCII));
            if (method.equals("HEAD")) { output.flush(); return; }

            try (ParcelFileDescriptor descriptor = context.getContentResolver()
                    .openFileDescriptor(sharedUri, "r")) {
                if (descriptor == null) return;
                try (FileInputStream file = new FileInputStream(descriptor.getFileDescriptor())) {
                    FileChannel channel = file.getChannel();
                    // SAF providers may refuse seeking. No full-movie copy.
                    channel.position(begin);
                    byte[] buffer = new byte[64 * 1024];
                    long sent = 0;
                    while (running && sent < length) {
                        int n = file.read(buffer, 0, (int) Math.min(buffer.length, length - sent));
                        if (n < 0) break;
                        output.write(buffer, 0, n);
                        sent += n;
                    }
                    output.flush();
                }
            }
        } catch (IOException | RuntimeException ignored) {
            // Client disconnected, provider was revoked, or source was changed.
        }
    }

    private static String readLine(InputStream in, int max) throws IOException {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < max; i++) {
            int c = in.read();
            if (c < 0) return null;
            if (c == '\n') {
                if (b.length() > 0 && b.charAt(b.length() - 1) == '\r')
                    b.setLength(b.length() - 1);
                return b.toString();
            }
            b.append((char) c);
        }
        throw new IOException("Oversized request line");
    }

    private static void writeError(OutputStream out, int code, String message) throws IOException {
        String line = "HTTP/1.1 " + code + " " + message +
                "\r\nContent-Length: 0\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
        out.write(line.getBytes(java.nio.charset.StandardCharsets.US_ASCII));
        out.flush();
    }

    private synchronized void closeListener() {
        running = false;
        ServerSocket open = listener;
        listener = null;
        if (open != null) try { open.close(); } catch (IOException ignored) {}
    }

    @Override
    public void close() {
        closeListener();
        readers.shutdownNow();
    }
}
