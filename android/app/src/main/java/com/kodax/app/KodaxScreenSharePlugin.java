package com.kodax.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.media.projection.MediaProjectionManager;
import android.util.DisplayMetrics;
import android.view.WindowManager;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "KodaxScreenShare")
public class KodaxScreenSharePlugin extends Plugin {

    @PluginMethod
    public void startScreenShare(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }

        MediaProjectionManager projectionManager =
            (MediaProjectionManager) activity.getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        if (projectionManager == null) {
            call.reject("MediaProjection is not supported on this device");
            return;
        }

        Intent captureIntent = projectionManager.createScreenCaptureIntent();
        startActivityForResult(call, captureIntent, "handleScreenCaptureResult");
    }

    @ActivityCallback
    private void handleScreenCaptureResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }

        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("Screen share permission was cancelled");
            return;
        }

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }

        int[] dimensions = computeTargetDimensions(activity);
        int width = dimensions[0];
        int height = dimensions[1];

        ScreenCaptureService.setFrameListener(
            new ScreenCaptureService.FrameListener() {
                @Override
                public void onFrame(String dataUrl, int frameWidth, int frameHeight) {
                    if (bridge == null) return;
                    JSObject payload = new JSObject();
                    payload.put("dataUrl", dataUrl);
                    payload.put("width", frameWidth);
                    payload.put("height", frameHeight);
                    notifyListeners("screenFrame", payload);
                }

                @Override
                public void onStopped() {
                    if (bridge == null) return;
                    notifyListeners("screenStopped", new JSObject());
                }
            }
        );

        Intent serviceIntent = new Intent(activity, ScreenCaptureService.class);
        serviceIntent.putExtra(ScreenCaptureService.EXTRA_RESULT_CODE, result.getResultCode());
        serviceIntent.putExtra(ScreenCaptureService.EXTRA_RESULT_DATA, result.getData());
        serviceIntent.putExtra(ScreenCaptureService.EXTRA_WIDTH, width);
        serviceIntent.putExtra(ScreenCaptureService.EXTRA_HEIGHT, height);
        ContextCompat.startForegroundService(activity, serviceIntent);

        JSObject ret = new JSObject();
        ret.put("width", width);
        ret.put("height", height);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopScreenShare(PluginCall call) {
        ScreenCaptureService.setFrameListener(null);
        Activity activity = getActivity();
        if (activity != null) {
            activity.stopService(new Intent(activity, ScreenCaptureService.class));
        }
        call.resolve();
    }

    private int[] computeTargetDimensions(Activity activity) {
        DisplayMetrics metrics = new DisplayMetrics();
        WindowManager windowManager = (WindowManager) activity.getSystemService(Context.WINDOW_SERVICE);
        if (windowManager != null) {
            @SuppressWarnings("deprecation")
            android.view.Display display = windowManager.getDefaultDisplay();
            if (display != null) {
                display.getRealMetrics(metrics);
            }
        }

        int rawWidth = metrics.widthPixels > 0 ? metrics.widthPixels : 720;
        int rawHeight = metrics.heightPixels > 0 ? metrics.heightPixels : 1280;

        int maxDimension = 720;
        double scale = Math.min(1.0, (double) maxDimension / Math.max(rawWidth, rawHeight));
        if (rawWidth < rawHeight) {
            scale = Math.min(1.0, 720.0 / rawWidth);
        }

        int targetWidth = Math.max(360, ((int) Math.round(rawWidth * scale)) & ~1);
        int targetHeight = Math.max(640, ((int) Math.round(rawHeight * scale)) & ~1);
        return new int[] { targetWidth, targetHeight };
    }
}
