package app.stageme;

import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.media3.common.MediaItem;
import androidx.media3.common.Player;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.common.util.concurrent.ListenableFuture;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 웹 화면(public/js/player.js) ↔ 재생 서비스. 웹은 window.Capacitor.nativePromise('StagePlayer', …) 로 부르고
 * addListener('StagePlayer', 'state', …) 로 재생 상태를 받는다.
 *
 * 웹은 "재생 순서대로 늘어선 목록"을 넘긴다(셔플은 웹이 순서를 섞어서 다시 넘긴다). 재생 · 다음 곡 · 위젯은 모두 서비스 몫.
 * 카카오톡 앱으로 넘어가는 주소(intent:// · kakaotalk://)도 여기서 연다 — 웹뷰는 이런 주소를 열지 못한다.
 */
@CapacitorPlugin(name = "StagePlayer")
public class StagePlayerPlugin extends Plugin {
    private static final String TAG = "StagePlayer";
    private final Handler main = new Handler(Looper.getMainLooper());
    private ListenableFuture<MediaController> future;
    private MediaController controller;
    private boolean visible = true;

    /** 홈 화면 위젯의 목록 버튼이 앱을 열 때 붙이는 표시. */
    static final String EXTRA_OPEN = "app.stageme.OPEN";

    @Override
    public void load() {
        connect();
        if (getActivity() != null) openFrom(getActivity().getIntent());  // 앱이 꺼져 있다가 위젯으로 열린 경우
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        openFrom(intent);  // 앱이 떠 있을 때 위젯으로 다시 연 경우
    }

    /** 위젯 목록 버튼 → 웹 화면이 재생 목록을 연다. 웹이 아직 듣지 않으면 들을 때까지 남겨 둔다. */
    private void openFrom(Intent intent) {
        if (intent == null || !"queue".equals(intent.getStringExtra(EXTRA_OPEN))) return;
        intent.removeExtra(EXTRA_OPEN);  // 화면을 다시 만들 때 또 열리지 않게
        notifyListeners("openQueue", new JSObject(), true);
    }

    private void connect() {
        SessionToken token = new SessionToken(getContext(), new ComponentName(getContext(), PlaybackService.class));
        future = new MediaController.Builder(getContext(), token).buildAsync();
        future.addListener(() -> {
            try {
                controller = future.get();
                controller.addListener(new Player.Listener() {
                    @Override
                    public void onEvents(@NonNull Player player, @NonNull Player.Events events) {
                        emit();
                    }
                });
                emit();
                main.post(ticker);
            } catch (Exception e) {
                Log.w(TAG, "재생 서비스에 붙지 못했습니다: " + e.getMessage());
            }
        }, ContextCompat.getMainExecutor(getContext()));
    }

    /** 서비스에 붙은 뒤 메인 스레드에서 실행한다(MediaController 는 메인 스레드에서만). */
    private interface Job { void run(MediaController c) throws Exception; }

    private void withController(PluginCall call, Job job) {
        main.post(() -> {
            if (controller == null) {
                if (future == null) connect();
                future.addListener(() -> withController(call, job), ContextCompat.getMainExecutor(getContext()));
                return;
            }
            try {
                job.run(controller);
                if (call != null) call.resolve();
            } catch (Exception e) {
                if (call != null) call.reject(e.getMessage());
            }
        });
    }

    // ---- 재생 목록 ----
    /** setQueue({ tracks: [곡 객체…], index, positionSec, play }) */
    @PluginMethod
    public void setQueue(PluginCall call) {
        JSArray tracks = call.getArray("tracks");
        int index = call.getInt("index", 0);
        double pos = call.getDouble("positionSec", 0.0);
        boolean play = call.getBoolean("play", true);
        withController(call, (c) -> {
            List<MediaItem> items = new ArrayList<>();
            for (int i = 0; i < tracks.length(); i++) items.add(PlaybackService.itemFromJson(tracks.getJSONObject(i)));
            if (items.isEmpty()) { c.stop(); c.clearMediaItems(); return; }
            c.setMediaItems(items, Math.min(Math.max(0, index), items.size() - 1), (long) (pos * 1000));
            c.prepare();
            if (play) c.play();
        });
    }

    @PluginMethod
    public void add(PluginCall call) {
        JSObject t = call.getObject("track");
        withController(call, (c) -> c.addMediaItem(PlaybackService.itemFromJson(t)));
    }

    @PluginMethod
    public void remove(PluginCall call) {
        int index = call.getInt("index", -1);
        withController(call, (c) -> { if (index >= 0 && index < c.getMediaItemCount()) c.removeMediaItem(index); });
    }

    @PluginMethod
    public void skipTo(PluginCall call) {
        int index = call.getInt("index", 0);
        withController(call, (c) -> {
            if (index < 0 || index >= c.getMediaItemCount()) return;
            c.seekTo(index, 0);
            c.prepare();
            c.play();
        });
    }

    // ---- 조작 ----
    @PluginMethod public void play(PluginCall call) { withController(call, (c) -> { c.prepare(); c.play(); }); }
    @PluginMethod public void pause(PluginCall call) { withController(call, Player::pause); }
    @PluginMethod public void next(PluginCall call) { withController(call, (c) -> { if (c.hasNextMediaItem()) { c.seekToNextMediaItem(); c.play(); } }); }
    @PluginMethod public void prev(PluginCall call) { withController(call, (c) -> { c.seekToPrevious(); c.play(); }); }

    @PluginMethod
    public void seek(PluginCall call) {
        double sec = call.getDouble("sec", 0.0);
        withController(call, (c) -> c.seekTo((long) (sec * 1000)));
    }

    /** setRepeat({ mode: 'off' | 'all' | 'one' }) */
    @PluginMethod
    public void setRepeat(PluginCall call) {
        String m = call.getString("mode", "off");
        int mode = "one".equals(m) ? Player.REPEAT_MODE_ONE : "all".equals(m) ? Player.REPEAT_MODE_ALL : Player.REPEAT_MODE_OFF;
        withController(call, (c) -> c.setRepeatMode(mode));
    }

    @PluginMethod
    public void stop(PluginCall call) {
        withController(call, (c) -> { c.stop(); c.clearMediaItems(); });
    }

    /** 로그인 · 로그아웃 뒤 — 미리듣기 여부가 바뀌니 기억한 재생 주소를 버린다. */
    @PluginMethod
    public void resetSession(PluginCall call) {
        StageApi.clear();
        call.resolve();
    }

    /** 앱 화면을 새로 열었을 때 — 지금 재생 목록까지 돌려준다(웹이 아래 플레이어를 다시 그린다). */
    @PluginMethod
    public void getState(PluginCall call) {
        withController(null, (c) -> {
            JSObject s = state(c);
            JSArray q = new JSArray();
            for (int i = 0; i < c.getMediaItemCount(); i++) {
                Bundle ex = c.getMediaItemAt(i).mediaMetadata.extras;
                String js = ex == null ? null : ex.getString(PlaybackService.EXTRA_JSON);
                q.put(js == null ? new JSONObject() : new JSONObject(js));
            }
            s.put("queue", q);
            call.resolve(s);
        });
    }

    // ---- 상태 알림 ----
    private JSObject state(MediaController c) {
        JSObject s = new JSObject();
        MediaItem cur = c.getCurrentMediaItem();
        long dur = c.getDuration();
        s.put("index", c.getCurrentMediaItemIndex());
        s.put("count", c.getMediaItemCount());
        s.put("trackId", cur == null ? null : cur.mediaId);
        s.put("playing", c.isPlaying());
        s.put("loading", c.getPlaybackState() == Player.STATE_BUFFERING);
        s.put("ended", c.getPlaybackState() == Player.STATE_ENDED);
        s.put("positionSec", Math.max(0, c.getCurrentPosition()) / 1000.0);
        s.put("durationSec", dur > 0 ? dur / 1000.0 : 0);
        s.put("repeat", c.getRepeatMode() == Player.REPEAT_MODE_ONE ? "one" : c.getRepeatMode() == Player.REPEAT_MODE_ALL ? "all" : "off");
        s.put("previewSeconds", StageApi.previewOf(cur == null ? null : cur.mediaId));
        return s;
    }

    private void emit() {
        if (controller == null || !visible) return;
        notifyListeners("state", state(controller));
    }

    /** 재생 중에는 0.5초마다 진행 시간을 알린다(앱 화면이 보일 때만). */
    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            if (controller != null && controller.isPlaying()) emit();
            main.postDelayed(this, 500);
        }
    };

    @Override
    protected void handleOnPause() { visible = false; }

    @Override
    protected void handleOnResume() { visible = true; emit(); }

    @Override
    protected void handleOnDestroy() {
        main.removeCallbacksAndMessages(null);
        if (future != null) MediaController.releaseFuture(future);
        controller = null;
    }

    // ---- 앱 업데이트(public/js/install.js 의 업데이트 알림) ----
    private final ExecutorService updater = Executors.newSingleThreadExecutor();
    private volatile boolean downloading = false;

    /** 이 앱의 버전 — 웹이 /download/info.json 과 견준다. (v1.0 에는 이 메서드가 없다 — 웹은 그것으로 v1.0 을 안다) */
    @PluginMethod
    public void appInfo(PluginCall call) {
        try {
            PackageInfo pi = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            JSObject o = new JSObject();
            o.put("versionName", pi.versionName);
            o.put("versionCode", Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode);
            call.resolve(o);
        } catch (Exception e) {
            call.reject("앱 정보를 읽지 못했습니다: " + e.getMessage());
        }
    }

    /**
     * 잠금화면 플레이어 설정(v1.0.3 부터) — { enabled? } 를 주면 바꾼다. 답: { enabled, allowed, status? }.
     * 켜는데 "다른 앱 위에 표시"가 꺼져 있으면 그 설정 화면을 열고 status "permission" — 허용하고 돌아오면 웹이 다시 묻는다.
     */
    @PluginMethod
    public void lockScreen(PluginCall call) {
        Context ctx = getContext();
        JSObject o = new JSObject();
        if (call.getData().has("enabled")) {
            boolean on = Boolean.TRUE.equals(call.getBoolean("enabled", false));
            ctx.getSharedPreferences(LockActivity.PREFS, Context.MODE_PRIVATE).edit().putBoolean(LockActivity.KEY_ON, on).apply();
            if (on && !LockActivity.allowed(ctx)) {
                try {
                    getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + ctx.getPackageName())));
                    o.put("status", "permission");
                } catch (ActivityNotFoundException e) {
                    Log.w(TAG, "다른 앱 위에 표시 설정을 열지 못했습니다: " + e.getMessage());
                }
            }
        }
        o.put("enabled", LockActivity.enabled(ctx));
        o.put("allowed", LockActivity.allowed(ctx));
        call.resolve(o);
    }

    /**
     * 새 APK 를 받아 안드로이드 설치 화면을 띄운다. 진행은 'updateProgress' { ratio } 로 알린다.
     * 결과 status: "installing"(설치 화면을 띄움) · "permission"(이 앱의 설치 허용이 꺼져 있어 설정 화면을 엶 — 켜고 다시 누른다).
     * 우리 서버 주소만 받는다. sha256 을 주면 받은 파일을 견주어 다르면 버린다.
     */
    @PluginMethod
    public void update(PluginCall call) {
        String url = call.getString("url", "");
        String sha = call.getString("sha256", "");
        if (url == null || !url.startsWith(StageApi.BASE + "/")) { call.reject("받을 수 없는 주소입니다."); return; }
        if (!getContext().getPackageManager().canRequestPackageInstalls()) {
            try {
                getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName())));
            } catch (ActivityNotFoundException e) {
                Log.w(TAG, "설치 허용 설정을 열지 못했습니다: " + e.getMessage());
            }
            JSObject o = new JSObject();
            o.put("status", "permission");
            call.resolve(o);
            return;
        }
        if (downloading) { call.reject("이미 받고 있습니다."); return; }
        downloading = true;
        updater.execute(() -> {
            File f = new File(getContext().getCacheDir(), "update.apk");
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(url).openConnection();
                c.setConnectTimeout(15_000);
                c.setReadTimeout(30_000);
                c.setRequestProperty("User-Agent", "StageMeApp/1 (Android)");
                if (c.getResponseCode() != 200) throw new Exception("서버 응답 " + c.getResponseCode());
                long total = c.getContentLengthLong();
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                long got = 0, lastAt = 0;
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(f)) {
                    byte[] buf = new byte[64 * 1024];
                    for (int n; (n = in.read(buf)) > 0; ) {
                        out.write(buf, 0, n);
                        md.update(buf, 0, n);
                        got += n;
                        long now = System.currentTimeMillis();
                        if (total > 0 && now - lastAt > 200) {
                            lastAt = now;
                            JSObject p = new JSObject();
                            p.put("ratio", (double) got / total);
                            main.post(() -> notifyListeners("updateProgress", p));
                        }
                    }
                }
                StringBuilder hex = new StringBuilder();
                for (byte b : md.digest()) hex.append(String.format("%02x", b));
                if (!sha.isEmpty() && !sha.equalsIgnoreCase(hex.toString())) {
                    f.delete();
                    throw new Exception("받은 파일이 올라간 파일과 다릅니다. 다시 시도해 주세요.");
                }
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
                Intent install = new Intent(Intent.ACTION_VIEW)
                        .setDataAndType(uri, "application/vnd.android.package-archive")
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                main.post(() -> {
                    downloading = false;
                    try {
                        getActivity().startActivity(install);
                        JSObject o = new JSObject();
                        o.put("status", "installing");
                        call.resolve(o);
                    } catch (Exception e) {
                        call.reject("설치 화면을 열지 못했습니다: " + e.getMessage());
                    }
                });
            } catch (Exception e) {
                Log.w(TAG, "업데이트 받기 실패: " + e.getMessage());
                main.post(() -> { downloading = false; call.reject(e.getMessage() == null ? "받지 못했습니다." : e.getMessage()); });
            } finally {
                if (c != null) c.disconnect();
            }
        });
    }

    // ---- 카카오톡 등 앱으로 넘어가는 주소 ----
    @Override
    public Boolean shouldOverrideLoad(Uri url) {
        String scheme = url.getScheme();
        if (scheme == null || "http".equals(scheme) || "https".equals(scheme) || "data".equals(scheme) || "blob".equals(scheme)) return null;
        try {
            Intent i = "intent".equals(scheme) ? Intent.parseUri(url.toString(), Intent.URI_INTENT_SCHEME) : new Intent(Intent.ACTION_VIEW, url);
            i.addCategory(Intent.CATEGORY_BROWSABLE);
            i.setComponent(null);
            i.setSelector(null);
            try {
                getActivity().startActivity(i);
            } catch (ActivityNotFoundException e) {
                // 앱이 없으면 대신 열 주소(browser_fallback_url) → 없으면 스토어
                String fallback = i.getStringExtra("browser_fallback_url");
                if (fallback != null) {
                    bridge.getWebView().loadUrl(fallback);
                } else if (i.getPackage() != null) {
                    getActivity().startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + i.getPackage())));
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "앱 주소를 열지 못했습니다: " + e.getMessage());
        }
        return true;
    }
}
