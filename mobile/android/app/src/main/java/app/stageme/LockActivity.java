package app.stageme;

import android.animation.ObjectAnimator;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.drawable.Drawable;
import android.graphics.RenderEffect;
import android.graphics.Shader;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.format.DateUtils;
import android.util.Log;
import android.view.GestureDetector;
import android.view.LayoutInflater;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.animation.LinearInterpolator;
import android.widget.BaseAdapter;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.ListView;
import android.widget.SeekBar;
import android.widget.TextView;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;
import com.google.common.util.concurrent.ListenableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 잠금화면 플레이어(멜론처럼) — 재생 중에 화면이 꺼지면 PlaybackService 가 띄운다(설정에서 켠 사람만).
 * 기기 잠금 위에 보이지만 잠금을 풀지는 않는다: 위로 밀면 닫히고 기기 잠금화면(비밀번호 · 지문)이 그대로 나온다.
 * 여기서 할 수 있는 것은 재생 조절과 지금 재생 목록에서 곡 고르기뿐이다(앱의 다른 화면은 열지 않는다).
 */
public class LockActivity extends Activity {
    private static final String TAG = "StageLock";
    static final String PREFS = "stage_lock";
    static final String KEY_ON = "enabled";

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService bg = Executors.newSingleThreadExecutor();
    private ListenableFuture<MediaController> future;
    private MediaController ctl;
    private String coverUrl = null;
    private boolean seeking = false;
    private boolean listMode = false;

    private ImageView bgView, coverView;
    private TextView title, artist, time, dur;
    private SeekBar seek;
    private ImageButton play;
    private View listBox;
    private ListView list;
    private final QueueAdapter adapter = new QueueAdapter();
    private ObjectAnimator spin;  // 표지 레코드판 — 재생 중에만 시계 방향으로 24초에 한 바퀴

    /** 설정에서 켰는지. */
    static boolean enabled(Context ctx) {
        return ctx.getSharedPreferences(PREFS, MODE_PRIVATE).getBoolean(KEY_ON, false);
    }

    /** 잠금화면 위에 띄울 수 있는지 — "다른 앱 위에 표시"를 허용해야 화면이 꺼진 뒤(백그라운드)에도 띄울 수 있다. */
    static boolean allowed(Context ctx) {
        return Settings.canDrawOverlays(ctx);
    }

    /** 재생 서비스가 부른다(화면이 꺼질 때). */
    static void showIfWanted(Context ctx, Player player) {
        if (player == null || !player.isPlaying() || !enabled(ctx) || !allowed(ctx)) return;
        try {
            Intent i = new Intent(ctx, LockActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION | Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS);
            ctx.startActivity(i);
        } catch (Exception e) {
            Log.w(TAG, "잠금화면 플레이어를 띄우지 못했습니다: " + e.getMessage());
        }
    }

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        // 기기 잠금 위에 보인다(잠금은 그대로). 화면을 켜지는 않는다 — 사용자가 켤 때 보인다
        if (Build.VERSION.SDK_INT >= 27) setShowWhenLocked(true);
        else getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        setContentView(R.layout.lock_player);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);

        View root = findViewById(R.id.l_root);
        View box = findViewById(R.id.l_box);
        root.setOnApplyWindowInsetsListener((v, in) -> {
            int top, bottom;
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets s = in.getInsets(WindowInsets.Type.systemBars());
                top = s.top; bottom = s.bottom;
            } else {
                top = in.getSystemWindowInsetTop(); bottom = in.getSystemWindowInsetBottom();
            }
            box.setPadding(box.getPaddingLeft(), top, box.getPaddingRight(), bottom);
            return in;
        });
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);

        bgView = findViewById(R.id.l_bg);
        coverView = findViewById(R.id.l_cover);
        title = findViewById(R.id.l_title);
        artist = findViewById(R.id.l_artist);
        time = findViewById(R.id.l_time);
        dur = findViewById(R.id.l_dur);
        seek = findViewById(R.id.l_seek);
        play = findViewById(R.id.l_play);
        listBox = findViewById(R.id.l_listbox);
        list = findViewById(R.id.l_list);
        list.setAdapter(adapter);
        spin = ObjectAnimator.ofFloat(coverView, "rotation", 0f, 360f);
        spin.setDuration(24_000);
        spin.setRepeatCount(ValueAnimator.INFINITE);
        spin.setInterpolator(new LinearInterpolator());
        coverView.setImageBitmap(disc(null));
        if (Build.VERSION.SDK_INT >= 31) bgView.setRenderEffect(RenderEffect.createBlurEffect(80f, 80f, Shader.TileMode.CLAMP));

        findViewById(R.id.l_prev).setOnClickListener((v) -> { if (ctl != null) { ctl.seekToPrevious(); ctl.play(); } });
        findViewById(R.id.l_next).setOnClickListener((v) -> { if (ctl != null && ctl.hasNextMediaItem()) { ctl.seekToNextMediaItem(); ctl.play(); } });
        play.setOnClickListener((v) -> {
            if (ctl == null) return;
            if (ctl.isPlaying()) ctl.pause(); else { ctl.prepare(); ctl.play(); }
        });
        findViewById(R.id.l_listbtn).setOnClickListener((v) -> showList(!listMode));
        list.setOnItemClickListener((p, v, pos, id) -> {
            if (ctl == null || pos >= ctl.getMediaItemCount()) return;
            ctl.seekToDefaultPosition(pos);
            ctl.prepare();
            ctl.play();
            showList(false);
        });
        seek.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar s, int p, boolean user) {
                if (user && ctl != null && ctl.getDuration() > 0) time.setText(fmt(ctl.getDuration() * p / 1000));
            }
            @Override public void onStartTrackingTouch(SeekBar s) { seeking = true; }
            @Override public void onStopTrackingTouch(SeekBar s) {
                seeking = false;
                if (ctl != null && ctl.getDuration() > 0) ctl.seekTo(ctl.getDuration() * s.getProgress() / 1000);
            }
        });

        // 위로 밀면 닫는다(목록을 밀 때는 목록이 먼저 받는다)
        GestureDetector swipe = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override public boolean onDown(@NonNull MotionEvent e) { return true; }
            @Override public boolean onFling(MotionEvent a, @NonNull MotionEvent b, float vx, float vy) {
                if (a != null && a.getY() - b.getY() > 150 && Math.abs(vy) > Math.abs(vx)) { close(); return true; }
                return false;
            }
        });
        root.setOnTouchListener((v, e) -> swipe.onTouchEvent(e));
        findViewById(R.id.l_hint).setOnClickListener((v) -> close());
    }

    private void close() {
        finish();
        overridePendingTransition(0, android.R.anim.fade_out);
    }

    @Override
    public void onBackPressed() {
        if (listMode) { showList(false); return; }
        close();
    }

    @Override
    protected void onStart() {
        super.onStart();
        SessionToken token = new SessionToken(this, new ComponentName(this, PlaybackService.class));
        // 화면이 꺼진 채로 떠서 곧바로 onStop 이 올 수 있다 — 그 사이에 붙으면 버린다(켜질 때 onStart 가 다시 붙는다)
        final ListenableFuture<MediaController> f = new MediaController.Builder(this, token).buildAsync();
        future = f;
        f.addListener(() -> {
            if (f != future) { MediaController.releaseFuture(f); return; }
            try {
                ctl = f.get();
                ctl.addListener(new Player.Listener() {
                    @Override public void onEvents(@NonNull Player p, @NonNull Player.Events ev) { paint(); }
                });
                paint();
            } catch (Exception e) {
                Log.w(TAG, "재생 서비스에 붙지 못했습니다: " + e.getMessage());
            }
        }, ContextCompat.getMainExecutor(this));
        main.post(tick);
    }

    @Override
    protected void onStop() {
        main.removeCallbacks(tick);
        if (spin.isStarted()) spin.pause();  // 화면이 꺼져 있으면 돌리지 않는다(켜지면 paint 가 다시 돌린다)
        if (future != null) MediaController.releaseFuture(future);
        future = null;
        ctl = null;
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        bg.shutdownNow();
        super.onDestroy();
    }

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            paintTime();
            main.postDelayed(this, 500);
        }
    };

    private void showList(boolean on) {
        listMode = on;
        listBox.setVisibility(on ? View.VISIBLE : View.GONE);
        coverView.setVisibility(on ? View.INVISIBLE : View.VISIBLE);
        if (on && ctl != null) {
            adapter.notifyDataSetChanged();
            list.setSelection(Math.max(0, ctl.getCurrentMediaItemIndex() - 2));
        }
    }

    private void paint() {
        if (ctl == null) return;
        MediaItem cur = ctl.getCurrentMediaItem();
        if (cur == null) { finish(); return; }
        MediaMetadata md = cur.mediaMetadata;
        title.setText(md.title == null ? "" : md.title);
        artist.setText(md.artist == null ? "" : md.artist);
        boolean on = ctl.isPlaying();
        play.setImageResource(on ? R.drawable.ic_w_pause : R.drawable.ic_w_play);
        play.setContentDescription(on ? "일시정지" : "재생");
        spin(on);
        if (listMode) adapter.notifyDataSetChanged();
        paintTime();

        String url = md.artworkUri == null ? "" : md.artworkUri.toString();
        if (!url.equals(coverUrl)) {
            coverUrl = url;
            if (url.isEmpty()) { showCover(null, 0xFF232428); return; }
            bg.execute(() -> {
                Bitmap b = StageWidget.load(url);
                int color = b == null ? 0xFF232428 : StageWidget.tone(b);
                Bitmap r = b == null ? null : disc(b);
                main.post(() -> { if (url.equals(coverUrl)) showCover(r, color); });
            });
        }
    }

    private void showCover(Bitmap b, int color) {
        play.setColorFilter(color);
        if (b == null) {
            coverView.setImageBitmap(disc(null));
            bgView.setImageDrawable(null);
            bgView.setBackgroundColor(color);
        } else {
            coverView.setImageBitmap(b);
            bgView.setBackgroundColor(Color.TRANSPARENT);
            // 안드로이드 12 아래는 흐림 효과가 없다 — 작게 줄였다 늘려서 흐리게 보이게
            bgView.setImageBitmap(Build.VERSION.SDK_INT >= 31 ? b : Bitmap.createScaledBitmap(b, 24, 24, true));
        }
    }

    private void paintTime() {
        if (ctl == null || seeking) return;
        long d = Math.max(0, ctl.getDuration());
        long p = Math.max(0, ctl.getCurrentPosition());
        seek.setProgress(d > 0 ? (int) (Math.min(p, d) * 1000 / d) : 0);
        time.setText(fmt(p));
        dur.setText(fmt(d));
    }

    private static String fmt(long ms) {
        return DateUtils.formatElapsedTime(Math.max(0, ms) / 1000);
    }

/** 재생 중에만 돈다. 멈추면 그 각도에 선다. 기기에서 애니메이션을 끈 사람은 돌지 않는다. */
    private void spin(boolean on) {
        if (on && ValueAnimator.areAnimatorsEnabled()) {
            if (!spin.isStarted()) spin.start();
            else if (spin.isPaused()) spin.resume();
        } else if (spin.isStarted()) {
            spin.pause();
        }
    }

    /**
     * 레코드판 그림(웹 크게 보기 .np-art 와 같은 모양) — 검은 판 · 옅은 홈 · 가운데 동그란 표지 · 구멍.
     * src 가 없으면 음표 그림. 뒤쪽 스레드에서도 부른다.
     */
    private Bitmap disc(Bitmap src) {
        final int px = 800;
        final float c = px / 2f, rad = px / 2f;
        final float label = rad * 0.91f;   // 판 테두리 = 지름의 4.5%
        Bitmap out = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888);
        Canvas cv = new Canvas(out);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setColor(0xFF141416);
        cv.drawCircle(c, c, rad, p);
        p.setStyle(Paint.Style.STROKE);
        p.setStrokeWidth(px * 0.002f);
        p.setColor(0x14FFFFFF);
        for (float r = rad - px * 0.006f; r > label; r -= px * 0.007f) cv.drawCircle(c, c, r, p);
        p.setStyle(Paint.Style.FILL);
        p.setColor(0xFFFFFFFF);  // 표지는 불투명하게(홈 색의 투명도가 남지 않게)
        if (src != null) {
            int s = Math.min(src.getWidth(), src.getHeight());
            Bitmap sq = Bitmap.createBitmap(src, (src.getWidth() - s) / 2, (src.getHeight() - s) / 2, s, s);
            int d = Math.round(label * 2);
            Bitmap sc = Bitmap.createScaledBitmap(sq, d, d, true);
            BitmapShader sh = new BitmapShader(sc, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
            Matrix m = new Matrix();
            m.setTranslate(c - label, c - label);
            sh.setLocalMatrix(m);
            p.setShader(sh);
            cv.drawCircle(c, c, label, p);
            p.setShader(null);
        } else {
            p.setColor(0xFF2A2B30);
            cv.drawCircle(c, c, label, p);
            Drawable note = ContextCompat.getDrawable(this, R.drawable.ic_w_note);
            if (note != null) {
                int h = Math.round(label * 0.32f);
                note.setBounds(Math.round(c - h), Math.round(c - h * 1.6f), Math.round(c + h), Math.round(c + h * 0.4f));
                note.draw(cv);
            }
        }
        // 가운데 구멍(뒤 바탕이 비친다)과 그 둘레
        float hole = px * 0.035f;
        p.setColor(0x8C141416);
        cv.drawCircle(c, c, hole + px * 0.012f, p);
        p.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.CLEAR));
        cv.drawCircle(c, c, hole, p);
        return out;
    }

    /** 지금 재생 목록 — 재생 서비스의 목록을 그대로 보인다. 지금 곡은 굵게. */
    private class QueueAdapter extends BaseAdapter {
        @Override public int getCount() { return ctl == null ? 0 : ctl.getMediaItemCount(); }
        @Override public Object getItem(int i) { return ctl == null ? null : ctl.getMediaItemAt(i); }
        @Override public long getItemId(int i) { return i; }
        @Override public View getView(int i, View v, ViewGroup parent) {
            if (v == null) v = LayoutInflater.from(LockActivity.this).inflate(R.layout.lock_row, parent, false);
            MediaItem m = ctl == null ? null : ctl.getMediaItemAt(i);
            boolean cur = ctl != null && i == ctl.getCurrentMediaItemIndex();
            TextView no = v.findViewById(R.id.r_no);
            TextView t = v.findViewById(R.id.r_title);
            TextView a = v.findViewById(R.id.r_artist);
            no.setText(cur ? "▶" : String.valueOf(i + 1));
            t.setText(m == null || m.mediaMetadata.title == null ? "" : m.mediaMetadata.title);
            a.setText(m == null || m.mediaMetadata.artist == null ? "" : m.mediaMetadata.artist);
            t.setTypeface(null, cur ? android.graphics.Typeface.BOLD : android.graphics.Typeface.NORMAL);
            v.setBackgroundColor(cur ? 0x1AFFFFFF : Color.TRANSPARENT);
            return v;
        }
    }
}
