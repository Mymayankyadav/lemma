package android.os;

import java.io.Serializable;
import java.util.HashMap;
import java.util.Map;

public final class Bundle implements Serializable {
    private final Map<String, Boolean> flags = new HashMap<>();

    public boolean getBoolean(String key) { return flags.getOrDefault(key, false); }
    public void putBoolean(String key, boolean value) { flags.put(key, value); }
}
