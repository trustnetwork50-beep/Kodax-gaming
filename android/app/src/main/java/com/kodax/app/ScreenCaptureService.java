package com.kodax.app;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.view.WindowManager;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;

public class ScreenCaptureService extends Service {

    public static final String EXTRA_RESULT_CODE = "resultCode";
    public static final String EXTRA_RESULT_DATA = "resultData";
    public static final String EXTRA_WIDTH = "width";
    public static final String EXTRA_HEIGHT = "height";

    private static final String CHANNEL_ID = "kodax_screen_share";
    private static final int NOTIFICATION_ID = 4109;
    private static final long MIN_FRAME_INTERVAL_MS = 66L; // ~15 fps

    public interface FrameListener {
        void onFrame(String dataUrl, int width, int height);
        void onStopped();
    }

    private static volatile FrameListener frameListener;

    public static void setFrameListener(@Nullable FrameListener listener) {
        frameListener = listener;
    }

    private MediaProjection mediaProjection;
    private VirtualDisplay virtualDisplay;
    private ImageReader imageReader;
    private HandlerThread captureThread;
    private Handler captureHandler;
    private long lastFrameTimestamp = 0L;
    private int captureWidth = 720;
    private int captureHeight = 1280;
    private boolean stopped = false;

    @Override
    public void onCreate() {
        super.onCreate();
        captureThread = new HandlerThread("KodaxScreenCapture");
        captureThread.start();
        captureHandler = new Handler(captureThread.getLooper());
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Notification notification = buildNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            );
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }

        if (intent == null) {
            stopCapture();
            stopSelf();
            return START_NOT_STICKY;
        }

        int resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED);
        Intent resultData;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            resultData = intent.getParcelableExtra(EXTRA_RESULT_DATA, Intent.class);
        } else {
            @SuppressWarnings("deprecation")
            Intent legacyData = intent.getParcelableExtra(EXTRA_RESULT_DATA);
            resultData = legacyData;
        }

        captureWidth = Math.max(360, intent.getIntExtra(EXTRA_WIDTH, 720));
        captureHeight = Math.max(640, intent.getIntExtra(EXTRA_HEIGHT, 1280));

        if (resultCode != Activity.RESULT_OK || resultData == null) {
            stopCapture();
            stopSelf();
            return START_NOT_STICKY;
        }

        startProjection(resultCode, resultData);
        return START_NOT_STICKY;
    }

    private void startProjection(int resultCode, Intent resultData) {
        releaseProjectionResources();
        stopped = false;

        MediaProjectionManager projectionManager =
            (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        if (projectionManager == null) {
            notifyStopped();
            stopSelf();
            return;
        }

        mediaProjection = projectionManager.getMediaProjection(resultCode, resultData);
        if (mediaProjection == null) {
            notifyStopped();
            stopSelf();
            return;
        }

        mediaProjection.registerCallback(
            new MediaProjection.Callback() {
                @Override
                public void onStop() {
                    stopCapture();
                    stopSelf();
                }
            },
            captureHandler
        );

        DisplayMetrics metrics = new DisplayMetrics();
        WindowManager windowManager = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        if (windowManager != null) {
            @SuppressWarnings("deprecation")
            android.view.Display display = windowManager.getDefaultDisplay();
            if (display != null) {
                @SuppressWarnings("deprecation")
                DisplayMetrics ignored = metrics;
                display.getRealMetrics(metrics);
            }
        }
        int densityDpi = metrics.densityDpi > 0 ? metrics.densityDpi : DisplayMetrics.DENSITY_HIGH;

        imageReader = ImageReader.newInstance(
            captureWidth,
            captureHeight,
            PixelFormat.RGBA_8888,
            2
        );
        imageReader.setOnImageAvailableListener(
            reader -> {
                if (stopped) return;
                Image image = null;
                try {
                    image = reader.acquireLatestImage();
                    if (image == null) return;

                    long now = System.currentTimeMillis();
                    if (now - lastFrameTimestamp < MIN_FRAME_INTERVAL_MS) {
                        return;
                    }
                    lastFrameTimestamp = now;

                    FrameListener listener = frameListener;
                    if (listener == null) return;

                    Image.Plane[] planes = image.getPlanes();
                    if (planes == null || planes.length == 0) return;

                    ByteBuffer buffer = planes[0].getBuffer();
                    int pixelStride = planes[0].getPixelStride();
                    int rowStride = planes[0].getRowStride();
                    int rowPadding = rowStride - pixelStride * captureWidth;
                    int paddedWidth = captureWidth + (pixelStride > 0 ? rowPadding / pixelStride : 0);

                    Bitmap paddedBitmap = Bitmap.createBitmap(
                        paddedWidth,
                        captureHeight,
                        Bitmap.Config.ARGB_8888
                    );
                    paddedBitmap.copyPixelsFromBuffer(buffer);

                    Bitmap croppedBitmap = Bitmap.createBitmap(
                        paddedBitmap,
                        0,
                        0,
                        captureWidth,
                        captureHeight
                    );
                    if (croppedBitmap != paddedBitmap) {
                        paddedBitmap.recycle();
                    }

                    ByteArrayOutputStream outputStream = new ByteArrayOutputStream();
                    croppedBitmap.compress(Bitmap.CompressFormat.JPEG, 65, outputStream);
                    croppedBitmap.recycle();

                    String base64 = Base64.encodeToString(outputStream.toByteArray(), Base64.NO_WRAP);
                    listener.onFrame("data:image/jpeg;base64," + base64, captureWidth, captureHeight);
                } catch (Throwable ignored) {
                    // Skip dropped frames cleanly without crashing capture
                } finally {
                    if (image != null) {
                        image.close();
                    }
                }
            },
            captureHandler
        );

        virtualDisplay = mediaProjection.createVirtualDisplay(
            "KodaxScreenShare",
            captureWidth,
            captureHeight,
            densityDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            imageReader.getSurface(),
            null,
            captureHandler
        );
    }

    private Notification buildNotification() {
        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Kodax Live Screen Share")
            .setContentText("Screen broadcasting is active")
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build();
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Kodax Screen Share",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Active while sharing your screen on Kodax Live");
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    private void releaseProjectionResources() {
        if (virtualDisplay != null) {
            try {
                virtualDisplay.release();
            } catch (Throwable ignored) {}
            virtualDisplay = null;
        }
        if (imageReader != null) {
            try {
                imageReader.close();
            } catch (Throwable ignored) {}
            imageReader = null;
        }
        if (mediaProjection != null) {
            try {
                mediaProjection.stop();
            } catch (Throwable ignored) {}
            mediaProjection = null;
        }
    }

    private void notifyStopped() {
        FrameListener listener = frameListener;
        if (listener != null) {
            listener.onStopped();
        }
    }

    private void stopCapture() {
        if (stopped) return;
        stopped = true;
        releaseProjectionResources();
        notifyStopped();
    }

    @Override
    public void onDestroy() {
        stopCapture();
        if (captureThread != null) {
            captureThread.quitSafely();
            captureThread = null;
        }
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
