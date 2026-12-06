package androidx.activity;

public abstract class OnBackPressedCallback {
    protected OnBackPressedCallback(boolean enabled) {}
    public abstract void handleOnBackPressed();
}
