package app.stageme;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Log;
import android.widget.RemoteViews;

import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 홈 화면 위젯(멜론처럼) — 커버 · 곡 제목 · 부른 사람 · ⏮ ⏯ ⏭.
 * 재생 서비스가 곡이 바뀌거나 재생/멈춤이 바뀔 때 update() 를 부른다. 마지막 모습은 저장해 두어 서비스가 없어도 그대로 보인다.
 * 버튼은 WidgetActionReceiver 로 가고, 그 받는 쪽이 재생 서비스를 조종한다. 위젯을 누르면 앱이 열린다.
 */
public class StageWidget extends AppWidgetProvider {
    private static final String TAG = "StageWidget";
    private static final String PREFS = "stage_widget";
    private static final ExecutorService bg = Executors.newSingleThreadExecutor();
    private static String coverUrl = null;
    private static Bitmap cover = null;

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        push(ctx);
    }

    /** 재생 서비스가 부른다. player 가 null 이면 마지막 모습에서 재생 표시만 끈다. */
    static void update(Context ctx, Player player, boolean playing) {
        SharedPreferences.Editor e = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
        MediaItem cur = player == null ? null : player.getCurrentMediaItem();
        if (cur != null) {
            MediaMetadata md = cur.mediaMetadata;
            e.putString("title", md.title == null ? "" : md.title.toString())
             .putString("artist", md.artist == null ? "" : md.artist.toString())
             .putString("cover", md.artworkUri == null ? "" : md.artworkUri.toString())
             .putBoolean("has", true);
        }
        e.putBoolean("playing", playing).apply();
        push(ctx);
    }

    private static void push(Context ctx) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, StageWidget.class));
        if (ids == null || ids.length == 0) return;
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        boolean has = p.getBoolean("has", false);
        boolean playing = p.getBoolean("playing", false);
        String url = p.getString("cover", "");

        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_player);
        v.setTextViewText(R.id.w_title, has ? p.getString("title", "") : "STAGE-ME");
        v.setTextViewText(R.id.w_artist, has ? p.getString("artist", "") : "눌러서 노래를 골라 보세요");
        v.setImageViewResource(R.id.w_play, playing ? R.drawable.ic_w_pause : R.drawable.ic_w_play);
        v.setContentDescription(R.id.w_play, playing ? "일시정지" : "재생");
        if (url.equals(coverUrl) && cover != null) v.setImageViewBitmap(R.id.w_cover, cover);
        else v.setImageViewResource(R.id.w_cover, R.mipmap.ic_launcher);

        Intent open = new Intent(ctx, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        v.setOnClickPendingIntent(R.id.w_root, PendingIntent.getActivity(ctx, 10, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        v.setOnClickPendingIntent(R.id.w_prev, action(ctx, WidgetActionReceiver.PREV, 11));
        v.setOnClickPendingIntent(R.id.w_play, action(ctx, WidgetActionReceiver.PLAY_PAUSE, 12));
        v.setOnClickPendingIntent(R.id.w_next, action(ctx, WidgetActionReceiver.NEXT, 13));
        mgr.updateAppWidget(ids, v);

        // 커버가 바뀌었으면 받아서 다시 그린다
        if (!url.isEmpty() && !url.equals(coverUrl)) {
            final Context app = ctx.getApplicationContext();
            bg.execute(() -> {
                Bitmap b = load(url);
                if (b == null) return;
                coverUrl = url;
                cover = b;
                push(app);
            });
        }
    }

    private static PendingIntent action(Context ctx, String act, int req) {
        Intent i = new Intent(ctx, WidgetActionReceiver.class).setAction(act);
        return PendingIntent.getBroadcast(ctx, req, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /** 커버 그림 — 위젯 크기에 맞게 줄인다(RemoteViews 는 큰 그림을 못 넘긴다). */
    private static Bitmap load(String url) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(8000);
            c.setReadTimeout(10000);
            try (InputStream in = c.getInputStream()) {
                Bitmap b = BitmapFactory.decodeStream(in);
                if (b == null) return null;
                int s = 256;
                return Bitmap.createScaledBitmap(b, s, s * b.getHeight() / Math.max(1, b.getWidth()), true);
            }
        } catch (Exception e) {
            Log.w(TAG, "커버를 받지 못했습니다: " + e.getMessage());
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }

}
