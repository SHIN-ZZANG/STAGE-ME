package app.stageme;

import android.util.Log;
import android.webkit.CookieManager;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 서버(stage-me.app) 호출 — 웹 화면과 같은 로그인 쿠키(WebView CookieManager)를 쓴다.
 * - 재생 주소: POST /api/tracks/:id/play → 서명된 /media/<토큰> 주소. 만료 전까지 곡마다 기억해 둔다.
 * - 재생 수:   POST /api/tracks/:id/played (월별 저작권 보고에도 잡힌다)
 * 쓰기 API 는 X-SM: 1 머리글이 필요하다(서버의 CSRF 방어).
 */
final class StageApi {
    static final String BASE = "https://stage-me.app";
    private static final String TAG = "StageApi";

    /** 곡 하나의 재생 정보. previewSec 는 비로그인 미리듣기 길이(회원이면 0). */
    static final class Play {
        final String url;
        final int previewSec;
        final long expiresAt;
        Play(String url, int previewSec, long expiresAt) { this.url = url; this.previewSec = previewSec; this.expiresAt = expiresAt; }
    }

    private static final ConcurrentHashMap<String, Play> cache = new ConcurrentHashMap<>();

    private StageApi() {}

    /** 재생 주소 — 기억해 둔 것이 살아 있으면 그것(서버는 회원 6시간 · 비로그인 10분). 네트워크를 쓰니 메인 스레드에서 부르지 않는다. */
    static Play resolve(String trackId, boolean fresh) throws IOException {
        Play p = cache.get(trackId);
        if (!fresh && p != null && System.currentTimeMillis() < p.expiresAt) return p;
        JSONObject j = post("/api/tracks/" + trackId + "/play");
        JSONObject d = j.optJSONObject("data");
        if (!j.optBoolean("success") || d == null) {
            throw new IOException(j.optString("error", "재생할 수 없는 곡입니다."));
        }
        int preview = d.optInt("previewSeconds", 0);
        // 서버 만료보다 넉넉히 짧게 — 비로그인 10분 → 8분, 회원 6시간 → 5시간
        long ttl = preview > 0 ? 8 * 60_000L : 5 * 3600_000L;
        String url = d.optString("url", "");
        if (url.isEmpty()) throw new IOException("재생 주소를 받지 못했습니다.");
        Play np = new Play(BASE + url, preview, System.currentTimeMillis() + ttl);
        cache.put(trackId, np);
        return np;
    }

    /** 기억해 둔 미리듣기 길이(없으면 0). */
    static int previewOf(String trackId) {
        Play p = trackId == null ? null : cache.get(trackId);
        return p == null ? 0 : p.previewSec;
    }

    static void forget(String trackId) { cache.remove(trackId); }

    /** 로그인이 바뀌면(로그인 · 로그아웃) 미리듣기 여부가 달라진다 — 다 버린다. */
    static void clear() { cache.clear(); }

    /** 재생 수 — 실패해도 그만(재생은 계속). */
    static void played(String trackId) {
        try {
            post("/api/tracks/" + trackId + "/played");
        } catch (Exception e) {
            Log.w(TAG, "재생 수 보내기 실패 " + trackId + ": " + e.getMessage());
        }
    }

    private static JSONObject post(String path) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(BASE + path).openConnection();
        try {
            c.setRequestMethod("POST");
            c.setConnectTimeout(10_000);
            c.setReadTimeout(15_000);
            c.setRequestProperty("X-SM", "1");
            c.setRequestProperty("Accept", "application/json");
            c.setRequestProperty("Content-Type", "application/json");
            c.setRequestProperty("User-Agent", "StageMeApp/1 (Android)");
            String cookie = CookieManager.getInstance().getCookie(BASE);
            if (cookie != null) c.setRequestProperty("Cookie", cookie);
            c.setDoOutput(true);
            try (OutputStream o = c.getOutputStream()) { o.write("{}".getBytes(StandardCharsets.UTF_8)); }
            int code = c.getResponseCode();
            InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
            String body = in == null ? "" : read(in);
            try {
                return new JSONObject(body);
            } catch (Exception e) {
                throw new IOException("서버 응답을 읽지 못했습니다 (" + code + ")");
            }
        } finally {
            c.disconnect();
        }
    }

    private static String read(InputStream in) throws IOException {
        try (InputStream s = in; ByteArrayOutputStream b = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = s.read(buf)) > 0) b.write(buf, 0, n);
            return b.toString(StandardCharsets.UTF_8.name());
        }
    }
}
