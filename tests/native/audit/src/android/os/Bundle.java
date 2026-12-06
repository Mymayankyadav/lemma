package android.os;

import java.io.Serializable;
import java.util.HashMap;
import java.util.Map;

public final class Bundle implements Serializable {
    private final Map<String, Boolean> flags = new HashMap<>();
    private final Map<String, String> strings = new HashMap<>();

    public boolean getBoolean(String key) { return flags.getOrDefault(key, false); }
    public void putBoolean(String key, boolean value) { flags.put(key, value); }
    public String getString(String key, String fallback) {
        String value = strings.get(key);
        return value == null ? fallback : value;
    }
    public void putString(String key, String value) { strings.put(key, value); }
}
