package ir.moradisadegh.marketboard;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/**
 * After device reboot or app update, restores the «مالی من» wake-word listener when the user enabled it:
 * on Android 13 and older it restarts WakeService directly (guarded against crash loops by TtsGuard);
 * on Android 14+ (where starting a microphone foreground service from BOOT_COMPLETED is disallowed), it posts
 * a tap-to-resume notification so one tap brings MainActivity up and restarts WakeService in handleOnResume().
 */
public class WakeBootReceiver extends BroadcastReceiver {
    private static final int RESUME_NOTE_ID = 7403;

    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) return;
        if (!Wake.enabled(ctx) || !Wake.shipped(ctx) || TtsGuard.wakeOff(ctx)) return;

        if (Build.VERSION.SDK_INT < 34) {
            try {
                Wake.start(ctx);
                return;
            } catch (Throwable ignored) {
                // fall through to tap-to-resume notification
            }
        }
        postResumeNotification(ctx);
    }

    private static void postResumeNotification(Context ctx) {
        try {
            Wake.channels(ctx);
            NotificationManager nm = ctx.getSystemService(NotificationManager.class);
            if (nm == null) return;
            Intent launch = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
            if (launch == null) launch = Wake.assistIntent(ctx);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
            PendingIntent pi = PendingIntent.getActivity(ctx, RESUME_NOTE_ID, launch, flags);
            Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(ctx, Wake.CHANNEL_HEARD)
                : new Notification.Builder(ctx);
            b.setSmallIcon(Wake.smallIcon(ctx))
                .setContentTitle("شنیدن «مالی من» آماده ازسرگیری است")
                .setContentText("برای فعال‌سازی مجدد دستیار صوتی با اپ بسته یک بار لمس کنید.")
                .setContentIntent(pi)
                .setAutoCancel(true);
            nm.notify(RESUME_NOTE_ID, b.build());
        } catch (Throwable ignored) {
            // never crash on boot broadcast
        }
    }
}
