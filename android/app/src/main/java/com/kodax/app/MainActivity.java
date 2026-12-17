package com.kodax.app;

import android.annotation.SuppressLint;
import android.app.Dialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Message;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;

public class MainActivity extends BridgeActivity {

    private static String sanitizeUserAgent(String ua) {
        if (ua == null || ua.isEmpty()) return "";
        return ua
            .replace("; wv)", ")")
            .replace("; wv", "")
            .replace("Version/4.0 ", "");
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(KodaxScreenSharePlugin.class);
        super.onCreate(savedInstanceState);

        // Allow external screen recording and screenshot tools across the entire app
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);

        if (this.bridge == null || this.bridge.getWebView() == null) {
            return;
        }

        WebView webView = this.bridge.getWebView();
        webView.setHorizontalScrollBarEnabled(false);
        webView.setVerticalScrollBarEnabled(false);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);

        WebSettings settings = webView.getSettings();
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setSupportMultipleWindows(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setDatabaseEnabled(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);

        // Remove WebView markers so Google OAuth works inside the APK WebView
        String cleanUa = sanitizeUserAgent(settings.getUserAgentString());
        if (!cleanUa.isEmpty()) {
            settings.setUserAgentString(cleanUa);
        }

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);

        webView.setWebChromeClient(
            new BridgeWebChromeClient(this.bridge) {
                @Override
                public boolean onCreateWindow(
                    WebView view,
                    boolean isDialog,
                    boolean isUserGesture,
                    Message resultMsg
                ) {
                    WebView popupWebView = new WebView(MainActivity.this);
                    WebSettings popupSettings = popupWebView.getSettings();
                    popupSettings.setJavaScriptEnabled(true);
                    popupSettings.setDomStorageEnabled(true);
                    popupSettings.setDatabaseEnabled(true);
                    popupSettings.setUseWideViewPort(true);
                    popupSettings.setLoadWithOverviewMode(true);
                    popupSettings.setSupportMultipleWindows(true);
                    popupSettings.setJavaScriptCanOpenWindowsAutomatically(true);
                    String popupUa = sanitizeUserAgent(popupSettings.getUserAgentString());
                    if (!popupUa.isEmpty()) {
                        popupSettings.setUserAgentString(popupUa);
                    }

                    CookieManager popupCookieManager = CookieManager.getInstance();
                    popupCookieManager.setAcceptCookie(true);
                    popupCookieManager.setAcceptThirdPartyCookies(popupWebView, true);

                    Dialog popupDialog = new Dialog(
                        MainActivity.this,
                        android.R.style.Theme_Material_Light_NoActionBar
                    );
                    popupDialog.setCancelable(true);
                    popupDialog.setContentView(
                        popupWebView,
                        new ViewGroup.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT
                        )
                    );

                    popupWebView.setWebViewClient(
                        new WebViewClient() {
                            @Override
                            public boolean shouldOverrideUrlLoading(
                                WebView wv,
                                WebResourceRequest request
                            ) {
                                Uri url = request != null ? request.getUrl() : null;
                                if (url == null) return false;
                                String scheme = url.getScheme();
                                if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
                                    return false;
                                }
                                try {
                                    startActivity(new Intent(Intent.ACTION_VIEW, url));
                                } catch (Throwable ignored) {}
                                return true;
                            }
                        }
                    );
                    popupWebView.setWebChromeClient(
                        new WebChromeClient() {
                            @Override
                            public void onCloseWindow(WebView window) {
                                CookieManager.getInstance().flush();
                                if (popupDialog.isShowing()) {
                                    popupDialog.dismiss();
                                }
                                window.destroy();
                            }
                        }
                    );

                    popupDialog.setOnDismissListener(dialog -> {
                        CookieManager.getInstance().flush();
                        popupWebView.destroy();
                    });
                    popupDialog.show();

                    WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                    transport.setWebView(popupWebView);
                    resultMsg.sendToTarget();
                    return true;
                }
            }
        );
    }
}
