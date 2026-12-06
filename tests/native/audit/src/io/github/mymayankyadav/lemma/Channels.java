package io.github.mymayankyadav.lemma;

import android.app.NotificationManager;
import android.content.Context;
import java.util.ArrayList;
import java.util.List;

class Channels {
    static String forReminder(String kind) { return "calendar".equals(kind) ? "calendar" : "review"; }
    static void create(Context context) {}
    static List<String> blocked(Context context) {
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        return new ArrayList<>(manager.blockedChannels);
    }
}
