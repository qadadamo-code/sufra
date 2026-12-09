package com.westeros.station;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.*;
import java.util.zip.GZIPInputStream;

/**
 * Westeros print station core (same job as public/westeros-station.sh in Termux): a tiny HTTP server on
 * 127.0.0.1:17777 that the Westeros web app talks to (/ping, /link, /print), and a loop that claims this branch's
 * print jobs from Supabase and sends them to the network printers by IP (port 9100).
 */
final class Station {
    static final int PORT = 17777;
    static final int VERSION = 2;
    private static Station inst;
    private final SharedPreferences prefs;
    private volatile JSONObject cfg;
    private volatile boolean running;
    private ServerSocket server;
    final LinkedList<String> logs = new LinkedList<>();
    volatile long lastOk = 0;
    volatile int printed = 0;

    static synchronized Station get(Context c) {
        if (inst == null) inst = new Station(c.getApplicationContext());
        return inst;
    }

    private Station(Context c) {
        prefs = c.getSharedPreferences("station", Context.MODE_PRIVATE);
        try {
            String s = prefs.getString("cfg", null);
            if (s != null) cfg = new JSONObject(s);
        } catch (Exception e) { cfg = null; }
    }

    boolean linked() { return cfg != null; }
    boolean running() { return running; }

    synchronized void log(String m) {
        String t = new SimpleDateFormat("HH:mm:ss", Locale.US).format(new Date());
        logs.addFirst(t + "  " + m);
        while (logs.size() > 40) logs.removeLast();
    }

    synchronized void start() {
        if (running) return;
        running = true;
        new Thread(this::serve, "station-http").start();
        new Thread(this::pollForever, "station-poll").start();
        log("المحطة شغالة");
    }

    // ---------- printers ----------
    static void sendPrinter(String ip, int port, byte[] data) throws IOException {
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress(ip.trim(), port > 0 ? port : 9100), 4000);
            s.setSoTimeout(8000);
            OutputStream o = s.getOutputStream();
            o.write(data);
            o.flush();
            try { Thread.sleep(200); } catch (InterruptedException ignored) {}
        }
    }

    static byte[] gunzip(byte[] in) throws IOException {
        try (GZIPInputStream g = new GZIPInputStream(new ByteArrayInputStream(in)); ByteArrayOutputStream b = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = g.read(buf)) > 0) b.write(buf, 0, n);
            return b.toByteArray();
        }
    }

    // ---------- server jobs ----------
    private Object rpc(String name, JSONObject body) throws Exception {
        JSONObject c = cfg;
        HttpURLConnection h = (HttpURLConnection) new URL(c.getString("url") + "/rest/v1/rpc/" + name).openConnection();
        h.setRequestMethod("POST");
        h.setConnectTimeout(15000);
        h.setReadTimeout(15000);
        h.setDoOutput(true);
        h.setRequestProperty("apikey", c.getString("key"));
        h.setRequestProperty("Authorization", "Bearer " + c.getString("key"));
        h.setRequestProperty("Content-Type", "application/json");
        try (OutputStream o = h.getOutputStream()) { o.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
        int code = h.getResponseCode();
        InputStream is = code < 400 ? h.getInputStream() : h.getErrorStream();
        String t = is == null ? "" : readAll(is);
        if (code >= 400) throw new IOException("HTTP " + code + " " + t);
        t = t.trim();
        if (t.isEmpty() || t.equals("null")) return null;
        return t.startsWith("[") ? new JSONArray(t) : t.startsWith("{") ? new JSONObject(t) : t;
    }

    private void pollForever() {
        while (true) {
            if (cfg == null) { sleep(1500); continue; }
            JSONArray jobs;
            try {
                Object r = rpc("print_station_claim", new JSONObject().put("p_token", cfg.getString("token")));
                jobs = r instanceof JSONArray ? (JSONArray) r : new JSONArray();
                lastOk = System.currentTimeMillis();
            } catch (Exception e) {
                log("السيرفر: " + e.getMessage());
                sleep(5000);
                continue;
            }
            for (int i = 0; i < jobs.length(); i++) {
                JSONObject j = jobs.optJSONObject(i);
                if (j == null) continue;
                String err = null;
                try {
                    int copies = Math.max(1, j.optInt("copies", 1));
                    JSONArray data = j.optJSONArray("data");
                    for (int k = 0; k < copies; k++)
                        for (int d = 0; data != null && d < data.length(); d++) {
                            JSONObject c = data.getJSONObject(d);
                            byte[] bytes = c.has("gz") && !c.isNull("gz") ? gunzip(Base64.decode(c.getString("gz"), Base64.DEFAULT)) : Base64.decode(c.getString("b64"), Base64.DEFAULT);
                            sendPrinter(c.getString("ip"), c.optInt("port", 9100), bytes);
                        }
                    printed++;
                    log("اتطبع " + j.optString("kind"));
                } catch (Exception e) {
                    err = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
                    log("خطأ طباعة: " + err);
                }
                try {
                    JSONObject b = new JSONObject().put("p_token", cfg.getString("token")).put("p_id", j.opt("id")).put("p_error", err == null ? JSONObject.NULL : err);
                    rpc("print_station_done", b);
                } catch (Exception e) { log("السيرفر: " + e.getMessage()); }
            }
            if (jobs.length() == 0) sleep(1500);
        }
    }

    // ---------- local HTTP for the web app ----------
    private void serve() {
        while (true) {
            try {
                server = new ServerSocket();
                server.setReuseAddress(true);
                server.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), PORT));
                lastLog = "";
                while (true) {
                    final Socket s = server.accept();
                    new Thread(() -> handle(s)).start();
                }
            } catch (Exception e) {
                try { if (server != null) server.close(); } catch (IOException ignored) {}
                String m = String.valueOf(e.getMessage());
                // المنفذ مشغول: غالباً نسخة Termux القديمة شغالة. نقفلها ونكمل احنا
                if (m.contains("EADDRINUSE") || m.contains("in use")) {
                    String who = localGet("/ping");
                    if (who != null && !who.contains("\"app\":true")) {
                        localGet("/quit");
                        logOnce("قفلت محطة Termux القديمة، البرنامج ده هو اللي شغال دلوقتي");
                    } else logOnce("المنفذ مشغول، بحاول تاني…");
                } else logOnce("المنفذ: " + m);
                sleep(3000);
            }
        }
    }

    private String lastLog = "";

    private void logOnce(String m) {
        if (m.equals(lastLog)) return;
        lastLog = m;
        log(m);
    }

    private static String localGet(String path) {
        try {
            HttpURLConnection h = (HttpURLConnection) new URL("http://127.0.0.1:" + PORT + path).openConnection();
            h.setConnectTimeout(2000);
            h.setReadTimeout(2000);
            return readAll(h.getInputStream());
        } catch (Exception e) { return null; }
    }

    private void handle(Socket s) {
        try (Socket sock = s) {
            sock.setSoTimeout(15000);
            BufferedInputStream in = new BufferedInputStream(sock.getInputStream());
            String line = readLine(in);
            if (line == null) return;
            String[] parts = line.split(" ");
            String method = parts[0];
            String path = parts.length > 1 ? parts[1].split("\\?")[0] : "/";
            Map<String, String> hd = new HashMap<>();
            String l;
            while ((l = readLine(in)) != null && !l.isEmpty()) {
                int i = l.indexOf(':');
                if (i > 0) hd.put(l.substring(0, i).trim().toLowerCase(Locale.US), l.substring(i + 1).trim());
            }
            int n = 0;
            try { n = Integer.parseInt(hd.getOrDefault("content-length", "0")); } catch (Exception ignored) {}
            byte[] body = new byte[n];
            int off = 0;
            while (off < n) { int r = in.read(body, off, n - off); if (r < 0) break; off += r; }
            String origin = hd.get("origin");
            int code = 200;
            String out;
            if (method.equals("OPTIONS")) { code = 204; out = ""; }
            else if (method.equals("GET") && path.equals("/ping"))
                out = new JSONObject().put("ok", true).put("v", VERSION).put("os", "android").put("app", true).put("linked", cfg != null).toString();
            else if (method.equals("GET") && path.equals("/quit")) out = "{\"ok\":true}"; // the app keeps running
            else if (method.equals("POST") && path.equals("/link")) {
                JSONObject b = new JSONObject(new String(body, StandardCharsets.UTF_8));
                if (b.optString("url").isEmpty() || b.optString("key").isEmpty() || b.optString("token").isEmpty()) { code = 400; out = "{\"ok\":false,\"error\":\"missing\"}"; }
                else {
                    prefs.edit().putString("cfg", b.toString()).apply();
                    cfg = b;
                    log("اتربطت بالفرع");
                    out = "{\"ok\":true}";
                }
            } else if (method.equals("POST") && path.equals("/print")) {
                try {
                    JSONObject b = new JSONObject(new String(body, StandardCharsets.UTF_8));
                    sendPrinter(b.getString("ip"), b.optInt("port", 9100), Base64.decode(b.getString("data"), Base64.DEFAULT));
                    out = "{\"ok\":true}";
                } catch (Exception e) {
                    code = 500;
                    out = new JSONObject().put("ok", false).put("error", String.valueOf(e.getMessage())).toString();
                }
            } else { code = 404; out = "{\"ok\":false}"; }
            byte[] ob = out.getBytes(StandardCharsets.UTF_8);
            String head = "HTTP/1.1 " + code + (code == 200 ? " OK" : code == 204 ? " No Content" : " Error") + "\r\n"
                + "Access-Control-Allow-Origin: " + (origin != null ? origin : "*") + "\r\n"
                + "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
                + "Access-Control-Allow-Headers: Content-Type\r\n"
                + "Access-Control-Allow-Private-Network: true\r\n"
                + "Vary: Origin\r\n"
                + "Content-Type: application/json; charset=utf-8\r\n"
                + "Content-Length: " + ob.length + "\r\n"
                + "Connection: close\r\n\r\n";
            OutputStream o = sock.getOutputStream();
            o.write(head.getBytes(StandardCharsets.UTF_8));
            o.write(ob);
            o.flush();
        } catch (Exception e) {
            log("طلب: " + e.getMessage());
        }
    }

    void unlink() {
        prefs.edit().remove("cfg").apply();
        cfg = null;
        log("اتلغى الربط");
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) >= 0) {
            if (c == '\n') break;
            if (c != '\r') b.write(c);
        }
        if (c < 0 && b.size() == 0) return null;
        return b.toString("UTF-8");
    }

    private static String readAll(InputStream is) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = is.read(buf)) > 0) b.write(buf, 0, n);
        return b.toString("UTF-8");
    }

    private static void sleep(long ms) { try { Thread.sleep(ms); } catch (InterruptedException ignored) {} }
}
