package com.backseatmovies.player;

record WifiInvitation(String name, String password) {
    String details() { return "Network: " + name + "\nPassword: " + password; }

    String qr() {
        if (name == null || name.isEmpty() || password == null || password.isEmpty()) return null;
        return "WIFI:T:WPA;S:" + escape(name) + ";P:" + escape(password) + ";;";
    }

    private static String escape(String input) {
        String escaped = input.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,")
                .replace(":", "\\:").replace("\"", "\\\"");
        return input.matches("[0-9a-fA-F]+") ? "\"" + escaped + "\"" : escaped;
    }
}
