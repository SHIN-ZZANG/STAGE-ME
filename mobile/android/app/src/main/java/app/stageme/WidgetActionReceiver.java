package app.stageme;

import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.core.content.ContextCompat;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;

import com.google.common.util.concurrent.ListenableFuture;


/**
 * 위젯 버튼(⏮ ⏯ ⏭) — 재생 서비스에 붙어(MediaController) 명령을 보낸다.
 * 서비스가 꺼져 있어도 붙는 순간 다시 뜨고, 마지막 재생 목록을 복원해 이어서 재생한다.
 * 들을 곡이 하나도 없으면 앱을 연다.
 */
public class WidgetActionReceiver extends BroadcastReceiver {
    static final String PLAY_PAUSE = "app.stageme.widget.PLAY_PAUSE";
    static final String NEXT = "app.stageme.widget.NEXT";
    static final String PREV = "app.stageme.widget.PREV";

    @Override
    public void onReceive(Context context, Intent intent) {
        final String act = intent.getAction();
        final Context ctx = context.getApplicationContext();
        final PendingResult pending = goAsync();
        SessionToken token = new SessionToken(ctx, new ComponentName(ctx, PlaybackService.class));
        ListenableFuture<MediaController> f = new MediaController.Builder(ctx, token).buildAsync();
        f.addListener(() -> {
            MediaController c = null;
            try {
                c = f.get();
                if (c.getMediaItemCount() == 0) {
                    Intent open = new Intent(ctx, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(open);
                } else if (PLAY_PAUSE.equals(act)) {
                    if (c.isPlaying()) c.pause();
                    else { c.prepare(); c.play(); }
                } else if (NEXT.equals(act)) {
                    if (c.hasNextMediaItem()) { c.seekToNextMediaItem(); c.play(); }
                } else if (PREV.equals(act)) {
                    // 3초 넘게 들었으면 처음으로, 아니면 이전 곡(멜론과 같다)
                    c.seekToPrevious();
                    c.play();
                }
            } catch (Exception e) {
                Log.w("StageWidget", "위젯 명령 실패: " + e.getMessage());
            } finally {
                final MediaController done = c;
                // 명령이 서비스에 닿을 틈을 두고 놓는다
                new Handler(Looper.getMainLooper()).postDelayed(() -> {
                    if (done != null) done.release();
                    pending.finish();
                }, 800);
            }
        }, ContextCompat.getMainExecutor(ctx));
    }
}
