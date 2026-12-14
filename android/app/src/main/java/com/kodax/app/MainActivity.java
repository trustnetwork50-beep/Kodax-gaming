package com.kodax.app;

import android.annotation.SuppressLint;
import android.app.Dialog;
import android.os.Bundle;
import android.os.Message;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;

public class MainActivity extends BridgeActivity {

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
        WebSettings settings = webView.getSettings();
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setSupportMultipleWindows(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);

        // Remove "; wv" token so Google OAuth signInWithPopup works inside the APK WebView
        String ua = settings.getUserAgentString();
        if (ua != null) {
            settings.setUserAgentString(ua.replace("; wv)", ")").replace("; wv", ""));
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
                    popupSettings.setSupportMultipleWindows(true);
                    popupSettings.setJavaScriptCanOpenWindowsAutomatically(true);
                    String popupUa = popupSettings.getUserAgentString();
                    if (popupUa != null) {
                        popupSettings.setUserAgentString(
                            popupUa.replace("; wv)", ")").replace("; wv", "")
                        );
                    }

                    CookieManager.getInstance().setAcceptThirdPartyCookies(popupWebView, true);

                    Dialog popupDialog = new Dialog(MainActivity.this, android.R.style.Theme_Material_Light_NoActionBar);
                    popupDialog.setContentView(
                        popupWebView,
                        new ViewGroup.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT
                        )
                    );

                    popupWebView.setWebViewClient(new WebViewClient());
                    popupWebView.setWebChromeClient(
                        new WebChromeClient() {
                            @Override
                            public void onCloseWindow(WebView window) {
                                if (popupDialog.isShowing()) {
                                    popupDialog.dismiss();
                                }
                                window.destroy();
                            }
                        }
                    );

                    popupDialog.setOnDismissListener(dialog -> popupWebView.destroy());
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
