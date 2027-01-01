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
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Shader;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.text.format.DateUtils;
import android.util.Log;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;

import androidx.core.graphics.ColorUtils;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.palette.graphics.Palette;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 홈 화면 위젯(멜론처럼) — 표지 · 곡 제목 · 부른 사람 · 진행 막대 · ⏮ ⏯ ⏭ · 목록(앱의 재생 목록 화면을 연다).
 * 크기에 따라 두 모양: 작은 것(4 × 1, widget_small) · 큰 것(4 × 2, widget_large). 바탕은 표지의 대표색을 어둡게 깐다.
 * 재생 서비스가 곡이 바뀌거나 재생/멈춤 · 위치가 바뀔 때(재생 중이면 몇 초마다) update() 를 부른다.
 * 마지막 모습은 저장해 두어 서비스가 없어도 그대로 보인다. 경과 시간은 Chronometer 가 스스로 센다.
 * 버튼은 WidgetActionReceiver 로 가고, 그 받는 쪽이 재생 서비스를 조종한다. 위젯을 누르면 앱이 열린다.
 */
public class StageWidget extends AppWidgetProvider {
    private static final String TAG = "StageWidget";
    private static final String PREFS = "stage_widget";
    private static final int BASE_COLOR = 0xFF232428;  // 표지가 없을 때 바탕(차콜)
    private static final int COVER_PX = 320;
    private static final ExecutorService bg = Executors.newSingleThreadExecutor();
    private static String coverUrl = null;
    private static Bitmap cover = null;
    private static int coverColor = BASE_COLOR;

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        push(ctx);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager mgr, int id, Bundle opts) {
        push(ctx);  // 크기를 바꾸면(안드로이드 11 이하는 여기서 모양을 고른다)
    }

    /** 홈 화면에 위젯이 하나라도 있는지 — 없으면 재생 서비스가 몇 초마다 고칠 필요가 없다. */
    static boolean hasAny(Context ctx) {
        return allIds(ctx, AppWidgetManager.getInstance(ctx)).length > 0;
    }

    /** 두 위젯(기본 4 × 2 StageWidget · 작은 4 × 1 StageWidgetSmall)에 놓인 것 모두. 그리는 모양은 같고 기본 크기만 다르다. */
    private static int[] allIds(Context ctx, AppWidgetManager mgr) {
        int[] a = mgr.getAppWidgetIds(new ComponentName(ctx, StageWidget.class));
        int[] b = mgr.getAppWidgetIds(new ComponentName(ctx, StageWidgetSmall.class));
        if (a == null) a = new int[0];
        if (b == null) b = new int[0];
        int[] all = new int[a.length + b.length];
        System.arraycopy(a, 0, all, 0, a.length);
        System.arraycopy(b, 0, all, a.length, b.length);
        return all;
    }

    /** 재생 서비스가 부른다. player 가 null 이면 마지막 모습에서 재생 표시만 끈다. */
    static void update(Context ctx, Player player, boolean playing) {
        SharedPreferences.Editor e = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
        MediaItem cur = player == null ? null : player.getCurrentMediaItem();
        if (cur != null) {
            MediaMetadata md = cur.mediaMetadata;
            long dur = player.getDuration();
            if (dur == C.TIME_UNSET && md.durationMs != null) dur = md.durationMs;
            e.putString("title", md.title == null ? "" : md.title.toString())
             .putString("artist", md.artist == null ? "" : md.artist.toString())
             .putString("cover", md.artworkUri == null ? "" : md.artworkUri.toString())
             .putLong("pos", Math.max(0, player.getCurrentPosition()))
             .putLong("dur", dur == C.TIME_UNSET ? 0 : Math.max(0, dur))
             .putLong("at", SystemClock.elapsedRealtime())
             .putBoolean("has", true);
        } else if (player == null) {
            // 서비스가 끝날 때 — 멈춘 그 위치에 시계를 세운다
            SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            e.putLong("pos", position(p, SystemClock.elapsedRealtime())).putLong("at", SystemClock.elapsedRealtime());
        }
        e.putBoolean("playing", playing).apply();
        push(ctx);
    }

    /** 저장한 위치 + 재생 중이면 그 뒤로 흐른 시간. */
    private static long position(SharedPreferences p, long now) {
        long pos = p.getLong("pos", 0);
        if (p.getBoolean("playing", false)) pos += Math.max(0, now - p.getLong("at", now));
        long dur = p.getLong("dur", 0);
        return dur > 0 ? Math.min(pos, dur) : pos;
    }

    private static void push(Context ctx) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int[] ids = allIds(ctx, mgr);
        if (ids.length == 0) return;
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String url = p.getString("cover", "");
        boolean ready = !url.isEmpty() && url.equals(coverUrl) && cover != null;

        RemoteViews small = build(ctx, p, R.layout.widget_small, ready);
        RemoteViews large = build(ctx, p, R.layout.widget_large, ready);
        for (int id : ids) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                // 놓인 크기에 맞는 모양을 런처가 고른다(가장 큰 것 중 들어맞는 것)
                Map<SizeF, RemoteViews> m = new HashMap<>();
                m.put(new SizeF(180f, 40f), small);
                m.put(new SizeF(250f, 130f), large);
                mgr.updateAppWidget(id, new RemoteViews(m));
            } else {
                Bundle o = mgr.getAppWidgetOptions(id);
                int h = o == null ? 0 : o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0);
                mgr.updateAppWidget(id, h > 0 && h < 130 ? small : large);
            }
        }

        // 표지가 바뀌었으면 받아서 대표색을 뽑고 다시 그린다
        if (!url.isEmpty() && !url.equals(coverUrl)) {
            final Context app = ctx.getApplicationContext();
            bg.execute(() -> {
                if (url.equals(coverUrl)) return;
                Bitmap b = load(url);
                if (b == null) return;
                int color = tone(b);
                cover = round(b);
                coverColor = color;
                coverUrl = url;
                push(app);
            });
        }
    }

    private static RemoteViews build(Context ctx, SharedPreferences p, int layout, boolean ready) {
        boolean has = p.getBoolean("has", false);
        boolean playing = p.getBoolean("playing", false);
        int color = has && ready ? coverColor : BASE_COLOR;

        RemoteViews v = new RemoteViews(ctx.getPackageName(), layout);
        v.setInt(R.id.w_bg, "setColorFilter", color);
        v.setTextViewText(R.id.w_title, has ? p.getString("title", "") : "STAGE-ME");
        v.setTextViewText(R.id.w_artist, has ? p.getString("artist", "") : "눌러서 노래 고르기");
        if (has && ready) v.setImageViewBitmap(R.id.w_cover, cover);
        else v.setImageViewResource(R.id.w_cover, R.drawable.widget_cover_empty);

        v.setImageViewResource(R.id.w_play, playing ? R.drawable.ic_w_pause : R.drawable.ic_w_play);
        v.setInt(R.id.w_play, "setColorFilter", color);  // 흰 동그라미 안 아이콘은 바탕색
        v.setContentDescription(R.id.w_play, playing ? "일시정지" : "재생");

        if (layout == R.layout.widget_large) {
            long dur = p.getLong("dur", 0);
            if (has && dur > 0) {
                long now = SystemClock.elapsedRealtime();
                long pos = position(p, now);
                v.setViewVisibility(R.id.w_time, View.VISIBLE);
                v.setProgressBar(R.id.w_prog, 1000, (int) (pos * 1000 / dur), false);
                v.setChronometer(R.id.w_elapsed, now - pos, null, playing);
                v.setTextViewText(R.id.w_total, DateUtils.formatElapsedTime(dur / 1000));
            } else {
                v.setViewVisibility(R.id.w_time, View.INVISIBLE);
            }
        }

        Intent open = new Intent(ctx, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openApp = PendingIntent.getActivity(ctx, 10, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        v.setOnClickPendingIntent(R.id.w_root, openApp);
        // 아직 고른 노래가 없으면 버튼도 앱을 연다
        v.setOnClickPendingIntent(R.id.w_prev, has ? action(ctx, WidgetActionReceiver.PREV, 11) : openApp);
        v.setOnClickPendingIntent(R.id.w_play, has ? action(ctx, WidgetActionReceiver.PLAY_PAUSE, 12) : openApp);
        v.setOnClickPendingIntent(R.id.w_next, has ? action(ctx, WidgetActionReceiver.NEXT, 13) : openApp);
        // 목록 버튼 — 앱을 열고 재생 목록 화면을 띄운다(멜론처럼)
        Intent list = new Intent(ctx, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra(StagePlayerPlugin.EXTRA_OPEN, "queue");
        v.setOnClickPendingIntent(R.id.w_list, has ? PendingIntent.getActivity(ctx, 14, list, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT) : openApp);
        return v;
    }

    private static PendingIntent action(Context ctx, String act, int req) {
        Intent i = new Intent(ctx, WidgetActionReceiver.class).setAction(act);
        return PendingIntent.getBroadcast(ctx, req, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /** 표지의 대표색 — 흰 글자가 읽히도록 어둡고 차분하게 누른다. */
    private static int tone(Bitmap b) {
        try {
            Palette pal = Palette.from(b).maximumColorCount(16).generate();
            Palette.Swatch s = pal.getDarkVibrantSwatch();
            if (s == null) s = pal.getDarkMutedSwatch();
            if (s == null) s = pal.getDominantSwatch();
            if (s == null) return BASE_COLOR;
            float[] hsl = new float[3];
            ColorUtils.colorToHSL(s.getRgb(), hsl);
            hsl[1] = Math.min(hsl[1], 0.45f);
            hsl[2] = Math.max(0.14f, Math.min(hsl[2], 0.22f));
            return ColorUtils.HSLToColor(hsl);
        } catch (Exception e) {
            Log.w(TAG, "표지 색을 뽑지 못했습니다: " + e.getMessage());
            return BASE_COLOR;
        }
    }

    /** 정사각으로 가운데를 잘라 모서리를 둥글게. */
    private static Bitmap round(Bitmap src) {
        int s = Math.min(src.getWidth(), src.getHeight());
        Bitmap sq = Bitmap.createBitmap(src, (src.getWidth() - s) / 2, (src.getHeight() - s) / 2, s, s);
        Bitmap sc = s == COVER_PX ? sq : Bitmap.createScaledBitmap(sq, COVER_PX, COVER_PX, true);
        Bitmap out = Bitmap.createBitmap(COVER_PX, COVER_PX, Bitmap.Config.ARGB_8888);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setShader(new BitmapShader(sc, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP));
        float r = COVER_PX * 0.1f;
        new Canvas(out).drawRoundRect(new RectF(0, 0, COVER_PX, COVER_PX), r, r, paint);
        return out;
    }

    private static Bitmap load(String url) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(8000);
            c.setReadTimeout(10000);
            try (InputStream in = c.getInputStream()) {
                return BitmapFactory.decodeStream(in);
            }
        } catch (Exception e) {
            Log.w(TAG, "표지를 받지 못했습니다: " + e.getMessage());
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }
}
