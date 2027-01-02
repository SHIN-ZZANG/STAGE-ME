package app.stageme;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.ResolvingDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;

import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 재생 서비스 — 소리는 여기서 낸다(웹 화면은 조종만 한다). 앱 화면을 닫아도 · 화면이 꺼져도 계속 재생하고,
 * 알림창 · 잠금 화면 · 블루투스 · 홈 화면 위젯이 모두 이 재생을 조절한다(Media3 MediaSession).
 *
 * 곡 주소는 재생 직전에 서버에서 받는다(stageme://track/<id> → /api/tracks/:id/play 의 서명 주소).
 * 그래서 위젯에서 다음 곡을 눌러도 화면 없이 이어진다. 비로그인은 미리듣기 길이에서 멈춘다.
 * 재생 수는 여기서 센다(웹 화면이 닫혀 있어도 잡히게) — 웹과 같은 기준: 30초 또는 곡 길이의 80%.
 */
public class PlaybackService extends MediaSessionService {
    private static final String TAG = "StagePlayback";
    static final String PREFS = "stage_player";
    static final String EXTRA_JSON = "json";
    private static final String SCHEME = "stageme";

    private MediaSession session;
    private ExoPlayer player;
    private final Handler main = new Handler(Looper.getMainLooper());
    private long lastWidget = 0;
    private final ExecutorService bg = Executors.newSingleThreadExecutor();

    // 지금 곡의 재생 수 세기
    private String countingId = null;
    private long listenedMs = 0;
    private long lastPos = -1;
    private boolean counted = false;
    private long lastSave = 0;

    /** 웹 화면의 곡 객체(JSON) → 재생 항목. uri 는 서버 주소를 받기 전의 자리표시. */
    static MediaItem itemFromJson(JSONObject t) {
        String id = String.valueOf(t.opt("id"));
        JSONObject owner = t.optJSONObject("owner");
        String cover = t.optString("coverUrl", "");
        Bundle extras = new Bundle();
        extras.putString(EXTRA_JSON, t.toString());
        MediaMetadata.Builder md = new MediaMetadata.Builder()
                .setTitle(t.optString("title", ""))
                .setArtist(owner != null ? owner.optString("nickname", "") : "")
                .setAlbumTitle(t.optString("originalArtist", "").isEmpty() ? "STAGE-ME" : "원곡 " + t.optString("originalArtist"))
                .setExtras(extras);
        if (!cover.isEmpty() && !"null".equals(cover)) md.setArtworkUri(Uri.parse(cover.startsWith("http") ? cover : StageApi.BASE + cover));
        long dur = t.optLong("durationSec", 0);
        if (dur > 0) md.setDurationMs(dur * 1000);
        return new MediaItem.Builder()
                .setMediaId(id)
                .setUri(SCHEME + "://track/" + id)
                .setMediaMetadata(md.build())
                .build();
    }

    /** 컨트롤러(웹 화면 · 위젯)에서 넘어온 항목은 uri 가 빠진다 — id 로 다시 만든다. */
    private static MediaItem withUri(MediaItem m) {
        if (m.localConfiguration != null) return m;
        return m.buildUpon().setUri(SCHEME + "://track/" + m.mediaId).build();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
                .setUserAgent("StageMeApp/1 (Android)")
                .setAllowCrossProtocolRedirects(true)
                .setConnectTimeoutMs(15_000)
                .setReadTimeoutMs(20_000);
        // stageme://track/<id> → 서버가 준 서명 주소. 로더 스레드에서 불리므로 네트워크를 써도 된다.
        ResolvingDataSource.Factory resolving = new ResolvingDataSource.Factory(http, new ResolvingDataSource.Resolver() {
            @NonNull
            @Override
            public DataSpec resolveDataSpec(@NonNull DataSpec spec) throws IOException {
                if (!SCHEME.equals(spec.uri.getScheme())) return spec;
                String id = spec.uri.getLastPathSegment();
                StageApi.Play p = StageApi.resolve(id, false);
                return spec.withUri(Uri.parse(p.url));
            }
        });
        player = new ExoPlayer.Builder(this)
                .setMediaSourceFactory(new DefaultMediaSourceFactory(resolving))
                .setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
                .setHandleAudioBecomingNoisy(true) // 이어폰을 빼면 멈춘다
                .setWakeMode(C.WAKE_MODE_NETWORK)
                .build();
        player.addListener(listener);

        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        session = new MediaSession.Builder(this, player)
                .setSessionActivity(pi)
                .setCallback(new MediaSession.Callback() {
                    @NonNull
                    @Override
                    public ListenableFuture<List<MediaItem>> onAddMediaItems(@NonNull MediaSession s, @NonNull MediaSession.ControllerInfo c, @NonNull List<MediaItem> items) {
                        List<MediaItem> out = new ArrayList<>(items.size());
                        for (MediaItem m : items) out.add(withUri(m));
                        return Futures.immediateFuture(out);
                    }
                })
                .build();
        restore();
        main.post(ticker);
        // 잠금화면 플레이어 — 재생 중에 화면이 꺼지면 띄운다(설정에서 켠 사람만, LockActivity)
        ContextCompat.registerReceiver(this, screenOff, new IntentFilter(Intent.ACTION_SCREEN_OFF), ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    private final BroadcastReceiver screenOff = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            LockActivity.showIfWanted(PlaybackService.this, player);
        }
    };

    @Nullable
    @Override
    public MediaSession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) {
        return session;
    }

    /** 최근 앱 목록에서 앱을 밀어 지우면 — 멈춰 있을 때만 서비스를 끝낸다(재생 중이면 계속). */
    @Override
    public void onTaskRemoved(@Nullable Intent rootIntent) {
        if (player == null || !player.getPlayWhenReady() || player.getMediaItemCount() == 0) {
            save();
            stopSelf();
        }
    }

    @Override
    public void onDestroy() {
        main.removeCallbacksAndMessages(null);
        try { unregisterReceiver(screenOff); } catch (IllegalArgumentException ignored) { /* 붙기 전에 끝남 */ }
        save();
        StageWidget.update(this, player, false);
        if (session != null) { session.release(); session = null; }
        if (player != null) { player.release(); player = null; }
        bg.shutdown();
        super.onDestroy();
    }

    private final Player.Listener listener = new Player.Listener() {
        @Override
        public void onMediaItemTransition(@Nullable MediaItem item, int reason) {
            resetCount();
            save();
            StageWidget.update(PlaybackService.this, player, player.isPlaying());
        }

        @Override
        public void onIsPlayingChanged(boolean isPlaying) {
            StageWidget.update(PlaybackService.this, player, isPlaying);
            if (!isPlaying) save();
        }

        @Override
        public void onPositionDiscontinuity(@NonNull Player.PositionInfo oldPos, @NonNull Player.PositionInfo newPos, int reason) {
            // 앞뒤로 옮기면 위젯의 진행 막대 · 시간도 바로 맞춘다
            if (reason == Player.DISCONTINUITY_REASON_SEEK) StageWidget.update(PlaybackService.this, player, player.isPlaying());
        }

        @Override
        public void onPlayerError(@NonNull PlaybackException error) {
            Log.w(TAG, "재생 오류: " + error.getMessage());
            MediaItem cur = player.getCurrentMediaItem();
            // 주소가 만료됐을 수 있다 — 기억한 주소를 버리고 다음 곡으로(이 곡은 다시 누르면 새 주소로)
            if (cur != null) StageApi.forget(cur.mediaId);
            if (player.hasNextMediaItem()) {
                player.seekToNextMediaItem();
                player.prepare();
                player.play();
            }
        }
    };

    private void resetCount() {
        MediaItem cur = player == null ? null : player.getCurrentMediaItem();
        countingId = cur == null ? null : cur.mediaId;
        listenedMs = 0;
        lastPos = -1;
        counted = false;
    }

    /** 0.5초마다 — 미리듣기 멈춤 · 재생 수 · 이어 듣기 저장. */
    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            if (player != null && player.isPlaying()) {
                MediaItem cur = player.getCurrentMediaItem();
                if (cur != null && !cur.mediaId.equals(countingId)) resetCount();
                long pos = player.getCurrentPosition();
                if (lastPos >= 0 && pos > lastPos && pos - lastPos < 1500) listenedMs += pos - lastPos;
                lastPos = pos;
                int preview = StageApi.previewOf(countingId);
                if (preview > 0 && pos >= preview * 1000L) {
                    // 비로그인 미리듣기 끝 — 멈추고 처음으로(웹 화면이 로그인을 권한다)
                    player.pause();
                    player.seekTo(0);
                    countOnce();
                } else {
                    long dur = player.getDuration();
                    long need = Math.min(30_000, dur > 0 ? (long) (dur * 0.8) : 30_000);
                    if (listenedMs >= need) countOnce();
                }
                if (System.currentTimeMillis() - lastSave > 10_000) save();
                // 위젯 진행 막대 — 화면이 켜져 있고 위젯이 있을 때만 5초마다(경과 시간은 위젯이 스스로 센다)
                if (System.currentTimeMillis() - lastWidget > 5_000) {
                    lastWidget = System.currentTimeMillis();
                    PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                    if (pm != null && pm.isInteractive() && StageWidget.hasAny(PlaybackService.this)) StageWidget.update(PlaybackService.this, player, true);
                }
            }
            main.postDelayed(this, 500);
        }
    };

    private void countOnce() {
        if (counted || countingId == null) return;
        counted = true;
        final String id = countingId;
        bg.execute(() -> StageApi.played(id));
    }

    // ---- 이어 듣기 — 서비스가 다시 떠도(위젯 재생) 마지막 목록에서 시작한다 ----
    private void save() {
        if (player == null) return;
        lastSave = System.currentTimeMillis();
        try {
            JSONArray arr = new JSONArray();
            for (int i = 0; i < player.getMediaItemCount(); i++) {
                Bundle ex = player.getMediaItemAt(i).mediaMetadata.extras;
                String js = ex == null ? null : ex.getString(EXTRA_JSON);
                if (js != null) arr.put(new JSONObject(js));
            }
            getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                    .putString("queue", arr.toString())
                    .putInt("index", player.getCurrentMediaItemIndex())
                    .putLong("position", Math.max(0, player.getCurrentPosition()))
                    .putInt("repeat", player.getRepeatMode())
                    .apply();
        } catch (Exception e) {
            Log.w(TAG, "이어 듣기 저장 실패: " + e.getMessage());
        }
    }

    private void restore() {
        SharedPreferences p = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        try {
            JSONArray arr = new JSONArray(p.getString("queue", "[]"));
            if (arr.length() == 0) return;
            List<MediaItem> items = new ArrayList<>();
            for (int i = 0; i < arr.length(); i++) items.add(itemFromJson(arr.getJSONObject(i)));
            int index = Math.min(Math.max(0, p.getInt("index", 0)), items.size() - 1);
            player.setMediaItems(items, index, p.getLong("position", 0));
            player.setRepeatMode(p.getInt("repeat", Player.REPEAT_MODE_OFF));
            player.prepare();
            resetCount();
        } catch (Exception e) {
            Log.w(TAG, "이어 듣기 복원 실패: " + e.getMessage());
        }
    }
}
