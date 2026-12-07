package com.getcapacitor;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.content.res.Resources;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import java.io.File;

/** The pinned Capacitor lifecycle forwards its launch intent from load() during onCreate(). */
public class BridgeActivity extends Context {
    private Intent intent;
    private int orientation;

    public void onCreate(Bundle saved) { onNewIntent(getIntent()); }
    protected void onNewIntent(Intent delivery) {}
    public void onSaveInstanceState(Bundle out) {}
    public void onConfigurationChanged(Configuration configuration) {}
    public void registerPlugin(Class<?> plugin) {}
    public Intent getIntent() { return intent; }
    public void setIntent(Intent intent) { this.intent = intent; }
    public Resources getResources() { return new Resources(); }
    public Bridge getBridge() { return null; }
    public Dispatcher getOnBackPressedDispatcher() { return new Dispatcher(); }
    public void moveTaskToBack(boolean nonRoot) {}
    public int getRequestedOrientation() { return orientation; }
    public void setRequestedOrientation(int orientation) { this.orientation = orientation; }
    public SharedPreferences getSharedPreferences(String name, int mode) { throw new UnsupportedOperationException(); }
    public Object getSystemService(String name) { throw new UnsupportedOperationException(); }
    public File getCacheDir() { throw new UnsupportedOperationException(); }
    public ContentResolver getContentResolver() { throw new UnsupportedOperationException(); }

    public static class Bridge {
        public WebView getWebView() { return null; }
    }

    public static class Dispatcher {
        public void addCallback(OnBackPressedCallback callback) {}
    }
}
