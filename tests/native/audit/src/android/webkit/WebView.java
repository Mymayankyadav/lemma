package android.webkit;

public class WebView {
    public static void setWebContentsDebuggingEnabled(boolean enabled) {}
    public void setBackgroundColor(int color) {}
    public Settings getSettings() { return new Settings(); }

    public static class Settings {
        public void setTextZoom(int zoom) {}
    }
}
