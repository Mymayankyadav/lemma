package android.app;

import java.util.HashMap;
import java.util.Map;

public class AlarmManager {
    public static final int RTC_WAKEUP = 0;
    public final Map<String, PendingIntent> armed = new HashMap<>();
    public final Map<String, Long> windowStarts = new HashMap<>();
    public boolean exactAlarmsAllowed = true;

    public boolean canScheduleExactAlarms() { return exactAlarmsAllowed; }
    public void setExactAndAllowWhileIdle(int type, long at, PendingIntent p) { armed.put(p.key, p); }
    public void setWindow(int type, long at, long window, PendingIntent p) {
        armed.put(p.key, p);
        windowStarts.put(p.key, at);
    }
    public void cancel(PendingIntent p) {
        armed.remove(p.key);
        windowStarts.remove(p.key);
    }
}
