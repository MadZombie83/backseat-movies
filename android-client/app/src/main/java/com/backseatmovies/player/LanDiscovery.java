package com.backseatmovies.player;

import java.io.IOException;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.function.IntSupplier;
import java.util.regex.Pattern;

final class LanDiscovery implements AutoCloseable {
    private static final int PORT = 8788;
    private static final String PROBE = "BSM-DISCOVER-1 ";
    private static final String REPLY = "BSM-HOST-1 ";
    private static final Pattern QUERY = Pattern.compile(PROBE + "([a-f0-9]{16})");
    private final DatagramSocket listener;

    LanDiscovery(IntSupplier activePort) throws IOException {
        listener = new DatagramSocket(PORT);
        Thread responder = new Thread(() -> respond(activePort), "Backseat discovery");
        responder.setDaemon(true);
        responder.start();
    }

    private void respond(IntSupplier activePort) {
        while (!listener.isClosed()) {
            DatagramPacket request = new DatagramPacket(new byte[64], 64);
            try {
                listener.receive(request);
                if (!LocalHost.isLan(request.getAddress()) || request.getAddress().isLoopbackAddress()) continue;
                var query = QUERY.matcher(text(request));
                int port = activePort.getAsInt();
                if (port > 0 && query.matches()) {
                    byte[] answer = bytes(REPLY + query.group(1) + " " + port);
                    listener.send(new DatagramPacket(answer, answer.length, request.getSocketAddress()));
                }
            } catch (IOException error) {
                listener.close();
            }
        }
    }

    static List<String> findHosts() throws IOException {
        String nonce = UUID.randomUUID().toString().replace("-", "").substring(0, 16);
        Pattern reply = Pattern.compile(REPLY + nonce + " ([0-9]{1,5})");
        Set<String> hosts = new TreeSet<>();
        try (DatagramSocket socket = new DatagramSocket()) {
            socket.setBroadcast(true);
            Set<InetAddress> destinations = new LinkedHashSet<>();
            destinations.add(InetAddress.getByName("255.255.255.255"));
            for (NetworkInterface nic : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!nic.isUp() || nic.isLoopback()) continue;
                for (InterfaceAddress address : nic.getInterfaceAddresses())
                    if (address.getBroadcast() != null) destinations.add(address.getBroadcast());
            }
            byte[] probe = bytes(PROBE + nonce);
            for (InetAddress address : destinations) {
                try { socket.send(new DatagramPacket(probe, probe.length, address, PORT)); }
                catch (IOException ignored) { }
            }
            long deadline = System.nanoTime() + 1_800_000_000L;
            while (System.nanoTime() < deadline && hosts.size() < 20) {
                DatagramPacket packet = new DatagramPacket(new byte[64], 64);
                socket.setSoTimeout((int) Math.max(1, (deadline - System.nanoTime()) / 1_000_000L));
                try { socket.receive(packet); }
                catch (SocketTimeoutException done) { break; }
                if (!LocalHost.isLan(packet.getAddress()) || packet.getAddress().isLoopbackAddress()) continue;
                var match = reply.matcher(text(packet));
                if (!match.matches()) continue;
                int port = Integer.parseInt(match.group(1));
                if (port > 0 && port <= 65535)
                    hosts.add("http://" + packet.getAddress().getHostAddress() + ":" + port);
            }
        }
        return new ArrayList<>(hosts);
    }

    private static String text(DatagramPacket packet) {
        return new String(packet.getData(), packet.getOffset(), packet.getLength(), StandardCharsets.US_ASCII);
    }

    private static byte[] bytes(String text) { return text.getBytes(StandardCharsets.US_ASCII); }
    @Override public void close() { listener.close(); }
}
