package android.app;

import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

public class NotificationManager {
    public final Map<Integer, Notification> posted = new HashMap<>();
    public final Set<String> blockedChannels = new HashSet<>();
    public boolean enabled = true;

    public boolean areNotificationsEnabled() { return enabled; }
    public void cancel(int id) { posted.remove(id); }
    public void notify(int id, Notification notice) {
        if (enabled && !blockedChannels.contains(notice.channel)) posted.put(id, notice);
    }
}
