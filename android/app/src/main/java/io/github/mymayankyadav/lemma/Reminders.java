package io.github.mymayankyadav.lemma;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.drawable.Icon;
import android.os.Build;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * N123 · N1 reminders the web layer computed (reminders.ts): each is an alarm that posts one notification on its
 * channel. Later (+1 h), Snooze (+10 min) and Not today run here without opening the app; Start review and Start now
 * open the app on the right route. The whole schedule is replaced on every sync; snoozes survive until they fire.
 */
public class Reminders extends BroadcastReceiver {
    static final String ACTION_FIRE = "io.github.mymayankyadav.lemma.REMINDER";
    static final String ACTION_DO = "io.github.mymayankyadav.lemma.REMINDER_ACTION";
    private static final String PREFS = "lemma.reminders";
    private static final String DAILY_POLICY = "dailyPolicy";
    private static final String CANDIDATES = "candidates";
    private static final String DELIVERIES = "deliveries";
    private static final long DELIVERY_HISTORY_MS = 48 * 3600_000L;

    private enum Delivery { POSTED, IGNORED, MISSED }

    /** A stable notification and alarm id for a reminder id. Pure. */
    public static int notificationId(String id) {
        return 0x4000 + (id.hashCode() & 0x3fff) * 4;
    }

    /** "Not today" silences a reminder id for the rest of that local day. Pure. */
    public static boolean suppressed(JSONObject notToday, String id, String today) {
        return notToday != null && today.equals(notToday.optString(id, ""));
    }

    static String today() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(new Date());
    }

    private static SimpleDateFormat datesIn(String zone) {
        SimpleDateFormat date = new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT);
        date.setTimeZone(TimeZone.getTimeZone(zone));
        return date;
    }

    public static int set(Context context, JSONArray items) {
        return set(context, items, null);
    }

    static synchronized int set(Context context, JSONArray items, JSONObject schedule) {
        JSONArray candidates = schedule == null ? null : schedule.optJSONArray(CANDIDATES);
        if (candidates != null) items = candidates;
        SessionStore.Session owner = items.length() == 0 ? null : SessionStore.load(context);
        String ownerId = owner == null ? "" : owner.ownerId;
        return install(context, items, candidates == null ? null : schedule, ownerId);
    }

    private static int install(Context context, JSONArray items, JSONObject policy, String ownerId) {
        SharedPreferences prefs = prefs(context);
        JSONArray previous = array(prefs.getString("items", "[]"));
        for (int i = 0; i < previous.length(); i++) {
            JSONObject item = previous.optJSONObject(i);
            if (item != null) cancel(context, item.optString("id"));
        }
        long now = System.currentTimeMillis();
        DeliveryBudget budget = new DeliveryBudget(prefs, policy, ownerId, now);
        List<String> blocked = policy == null || items.length() == 0 ? Collections.emptyList() : Channels.blocked(context);
        JSONArray kept = select(items, ownerId, now, budget, blocked, null);
        SharedPreferences.Editor update = prefs.edit().putString("items", kept.toString());
        if (policy == null) update.remove(DAILY_POLICY).remove(CANDIDATES);
        else try {
            update.putString(DAILY_POLICY, new JSONObject(policy, new String[] {"maxPerDay", "zone"})
                .put("ownerId", ownerId).toString());
            if (items.length() > kept.length()) update.putString(CANDIDATES, items.toString());
            else update.remove(CANDIDATES);
        } catch (JSONException invalid) {
            update.remove(DAILY_POLICY).remove(CANDIDATES);
        }
        update.apply();
        rearm(context, now);
        return kept.length();
    }

    private static JSONArray select(JSONArray items, String ownerId, long now, DeliveryBudget budget,
            List<String> blocked, Long missedAt) {
        JSONArray kept = new JSONArray();
        Set<String> scheduled = new HashSet<>();
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null) continue;
            String id = item.optString("id");
            long at = item.optLong("at", 0);
            if (id.isEmpty() || scheduled.contains(id)) continue;
            boolean muted = blocked.contains(Channels.forReminder(item.optString("channel")));
            // A block can start while the alarm using its slot is in flight.
            if (at <= now && (missedAt == null || at < missedAt || item.optLong("endsAt", 0) <= now || muted)) continue;
            if (!ownerId.isEmpty()) {
                try {
                    item.put("ownerId", ownerId);
                } catch (JSONException invalid) {
                    continue;
                }
            }
            if (!budget.reserve(id, at, Math.max(at, now), muted)) continue;
            scheduled.add(id);
            kept.put(item);
        }
        return kept;
    }

    /** If Android couldn't show an installed alarm, give its slot to the next candidate from the latest refresh. */
    private static void replaceMissedAlarm(Context context, String owner, String id, long at) {
        SharedPreferences prefs = prefs(context);
        String raw = prefs.getString(CANDIDATES, null);
        if (raw == null) return;
        JSONObject policy = object(prefs.getString(DAILY_POLICY, "{}"));
        if (!owner.equals(policy.optString("ownerId"))) return;
        JSONArray installed = array(prefs.getString("items", "[]"));
        JSONArray candidates = array(raw);
        int current = indexOf(installed, id, at), missed = indexOf(candidates, id, at);
        if (current < 0 || missed < 0) return;
        // An inexact broadcast can arrive while its target is still in the future.
        candidates.remove(missed);
        installed.remove(current);
        long now = System.currentTimeMillis();
        DeliveryBudget budget = new DeliveryBudget(prefs, policy, owner, now);
        Map<String, JSONObject> pending = new LinkedHashMap<>();
        for (int i = 0; i < installed.length(); i++) {
            JSONObject item = installed.optJSONObject(i);
            if (item == null) continue;
            String key = item.optString("id");
            if (!budget.wasDelivered(key, item.optLong("at"))) pending.put(key, item);
        }
        JSONArray selected = select(candidates, owner, now, budget, Channels.blocked(context), at);
        List<JSONObject> additions = new ArrayList<>();
        for (int i = 0; i < selected.length(); i++) {
            JSONObject item = selected.optJSONObject(i);
            String key = item.optString("id");
            JSONObject active = pending.get(key);
            // Leave other alarms alone, including a late broadcast Android may already have queued.
            if (active != null && (active.optLong("at") <= now || active.optLong("at") == item.optLong("at"))) continue;
            pending.put(key, item);
            additions.add(item);
        }
        prefs.edit().putString("items", new JSONArray(pending.values()).toString())
            .putString(CANDIDATES, candidates.toString()).apply();
        for (JSONObject item : additions) {
            if (item.optLong("at") > now) arm(context, item);
            else post(context, item, true);
        }
    }

    private static int indexOf(JSONArray items, String id, long at) {
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item != null && id.equals(item.optString("id")) && at == item.optLong("at")) return i;
        }
        return -1;
    }

    /** Successful local deliveries share the same daily allowance as the pending alarms. */
    private static final class DeliveryBudget {
        private final int limit;
        private final SimpleDateFormat localDay;
        private final Map<String, Integer> usedByDay = new HashMap<>();
        private final Map<String, Integer> mutedByDay = new HashMap<>();
        private final Set<String> delivered = new HashSet<>();
        private final JSONArray receipts = new JSONArray();

        DeliveryBudget(SharedPreferences prefs, JSONObject policy, String ownerId, long now) {
            limit = policy == null ? Integer.MAX_VALUE : Math.max(1, policy.optInt("maxPerDay", Integer.MAX_VALUE));
            localDay = datesIn(policy == null ? "UTC" : policy.optString("zone", "UTC"));
            JSONArray history = array(prefs.getString(DELIVERIES, "[]"));
            for (int i = 0; i < history.length(); i++) {
                JSONObject receipt = history.optJSONObject(i);
                if (receipt == null || !ownerId.equals(receipt.optString("ownerId"))) continue;
                long deliveredAt = receipt.optLong("deliveredAt", 0);
                if (deliveredAt < now - DELIVERY_HISTORY_MS) continue;
                String key = occurrence(receipt.optString("id"), receipt.optLong("at", 0));
                if (!delivered.add(key)) continue;
                receipts.put(receipt);
                String day = localDay.format(new Date(deliveredAt));
                usedByDay.put(day, usedByDay.getOrDefault(day, 0) + 1);
            }
        }

        boolean reserve(String id, long at, long deliveredAt, boolean muted) {
            if (wasDelivered(id, at)) return false;
            String day = localDay.format(new Date(deliveredAt));
            int used = usedByDay.getOrDefault(day, 0);
            // A muted alarm may be enabled before it fires. Keep it without crowding out another channel.
            int pendingMuted = muted ? mutedByDay.getOrDefault(day, 0) : 0;
            if (used + pendingMuted >= limit) return false;
            if (muted) mutedByDay.put(day, pendingMuted + 1);
            else usedByDay.put(day, used + 1);
            return true;
        }

        boolean wasDelivered(String id, long at) {
            return delivered.contains(occurrence(id, at));
        }

        void record(SharedPreferences prefs, String ownerId, String id, long at, long deliveredAt) {
            try {
                receipts.put(new JSONObject().put("ownerId", ownerId).put("id", id)
                    .put("at", at).put("deliveredAt", deliveredAt));
                prefs.edit().putString(DELIVERIES, receipts.toString()).apply();
            } catch (JSONException invalid) {
                // Keep the existing delivery history.
            }
        }

        private static String occurrence(String id, long at) {
            return id + ":" + at;
        }
    }

    /** Account teardown cancels normal alarms, snoozes and already posted notifications. */
    public static synchronized void reset(Context context){
        AlarmManager alarms=(AlarmManager)context.getSystemService(Context.ALARM_SERVICE);
        NotificationManager notices=(NotificationManager)context.getSystemService(Context.NOTIFICATION_SERVICE);
        for(String key:new String[]{"items","snoozed","posted"}){
            JSONArray list=array(prefs(context).getString(key,"[]"));
            for(int i=0;i<list.length();i++){
                JSONObject item=list.optJSONObject(i);if(item==null)continue;
                alarms.cancel(fireIntent(context,item));notices.cancel(notificationId(item.optString("id")));
            }
        }
        prefs(context).edit().clear().apply();
    }

    /** Restore future reminders and recover a due alarm missed while the phone was off. */
    public static synchronized void rearm(Context context) {
        long now = System.currentTimeMillis();
        if (!recoverMissedDue(context, now)) rearm(context, now);
    }

    private static boolean recoverMissedDue(Context context, long now) {
        SharedPreferences prefs = prefs(context);
        String raw = prefs.getString(CANDIDATES, null);
        if (raw == null) return false;
        JSONArray installed = array(prefs.getString("items", "[]"));
        for (int i = 0; i < installed.length(); i++) {
            JSONObject item = installed.optJSONObject(i);
            if (item == null || !"due".equals(item.optString("id"))) continue;
            long at = item.optLong("at", 0);
            if (at <= 0 || at > now) return false;
            JSONObject policy = object(prefs.getString(DAILY_POLICY, "{}"));
            String ownerId = policy.optString("ownerId");
            SessionStore.Session owner = SessionStore.load(context);
            String currentOwner = owner == null ? "" : owner.ownerId;
            if (!ownerId.equals(currentOwner) || !ownerId.equals(item.optString("ownerId"))) return false;
            // Check the receipt relative to the missed alarm, even after a long shutdown.
            if (new DeliveryBudget(prefs, policy, ownerId, at).wasDelivered("due", at)) return false;
            install(context, array(raw), policy, ownerId);
            return true;
        }
        return false;
    }

    private static void rearm(Context context, long now) {
        for (String key : new String[] {"items", "snoozed"}) {
            JSONArray list = array(prefs(context).getString(key, "[]")), future = new JSONArray();
            for (int i = 0; i < list.length(); i++) {
                JSONObject item = list.optJSONObject(i);
                if (item == null || item.optLong("at", 0) <= now) continue;
                future.put(item);
                arm(context, item);
            }
            prefs(context).edit().putString(key, future.toString()).apply();
        }
    }

    private static void arm(Context context, JSONObject item) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        PendingIntent fire = fireIntent(context, item);
        long at = item.optLong("at"), now = System.currentTimeMillis();
        boolean exact = AlarmPolicy.exact(Build.VERSION.SDK_INT, Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms());
        try {
            if (exact) {
                alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, fire);
                return;
            }
        } catch (SecurityException revoked) {
            // Exact-alarm access can be revoked between the check and the call.
        }
        long start = AlarmPolicy.windowStart(at, now);
        if (start < at && !item.optBoolean("snoozed", false)) {
            String zone = object(prefs(context).getString(DAILY_POLICY, "{}")).optString("zone", null);
            if (zone != null) {
                SimpleDateFormat date = datesIn(zone);
                // A midnight alarm belongs to the new day's allowance.
                if (!date.format(new Date(start)).equals(date.format(new Date(at)))) start = at;
            }
        }
        alarms.setWindow(AlarmManager.RTC_WAKEUP, start, AlarmPolicy.WINDOW_MS, fire);
    }

    /** Cancels the scheduled alarm of a reminder id (a snooze has its own alarm and is kept until it fires). */
    private static void cancel(Context context, String id) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        alarms.cancel(PendingIntent.getBroadcast(context, notificationId(id), new Intent(context, Reminders.class).setAction(ACTION_FIRE),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
    }

    private static PendingIntent fireIntent(Context context, JSONObject item) {
        Intent intent = new Intent(context, Reminders.class).setAction(ACTION_FIRE).putExtra("item", item.toString());
        int code = notificationId(item.optString("id")) + (item.optBoolean("snoozed", false) ? 1 : 0);
        return PendingIntent.getBroadcast(context, code, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        JSONObject item;
        try {
            item = new JSONObject(intent.getStringExtra("item"));
        } catch (JSONException | NullPointerException e) {
            return;
        }
        if (ACTION_FIRE.equals(intent.getAction())) deliverAlarm(context, item);
        else if (ACTION_DO.equals(intent.getAction())) act(context, item, intent.getStringExtra("action"));
    }

    private static synchronized void deliverAlarm(Context context, JSONObject item) {
        if (post(context, item, true) == Delivery.MISSED) {
            replaceMissedAlarm(context, item.optString("ownerId"), item.optString("id"), item.optLong("at"));
        }
    }

    /** Shows a reminder now: the alarm path and N164's push messages both end here. */
    static void post(Context context, JSONObject item) {
        post(context, item, false);
    }

    private static synchronized Delivery post(Context context, JSONObject item, boolean local) {
        SessionStore.Session session=SessionStore.load(context);
        String owner = item.optString("ownerId", "");
        if (!owner.isEmpty() && (session == null || !owner.equals(session.ownerId))) return Delivery.IGNORED;
        String id = item.optString("id");
        SharedPreferences prefs = prefs(context);
        long at = item.optLong("at", 0), now = System.currentTimeMillis();
        DeliveryBudget budget = local && at > 0 && !item.optBoolean("snoozed", false)
            ? new DeliveryBudget(prefs, object(prefs.getString(DAILY_POLICY, "{}")), owner, now) : null;
        String channel = Channels.forReminder(item.optString("channel"));
        NotificationManager notices = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (budget != null && budget.wasDelivered(id, at)) return Delivery.IGNORED;
        if (budget != null && (!budget.reserve(id, at, now, false) || !notices.areNotificationsEnabled()
                || Channels.blocked(context).contains(channel))) {
            return Delivery.MISSED;
        }
        synchronized(Reminders.class){
            JSONArray posted=array(prefs(context).getString("posted","[]"));posted.put(item);
            prefs(context).edit().putString("posted",posted.toString()).apply();
        }
        if (suppressed(object(prefs(context).getString("notToday", "{}")), id, today())) {
            return budget == null ? Delivery.IGNORED : Delivery.MISSED;
        }
        Notification.Builder b = builder(context, channel)
            .setContentTitle(item.optString("title"))
            .setContentText(item.optString("body"))
            .setAutoCancel(true)
            .setContentIntent(Links.pending(context, item.optString("route", "/"), notificationId(id) + 1))
            .setPublicVersion(builder(context, channel).setContentTitle(item.optString("publicTitle", "Lemma")).build());
        JSONArray actions = item.optJSONArray("actions");
        for (int i = 0; actions != null && i < Math.min(3, actions.length()); i++) {
            JSONObject action = actions.optJSONObject(i);
            if (action == null) continue;
            String kind = action.optString("id");
            // N164: a button on a server reminder carries a signed token and asks the server to act.
            PendingIntent target = action.has("token")
                ? PendingIntent.getBroadcast(context, notificationId(id) + 3 + i * 0x10000,
                    new Intent(context, NoticeActionReceiver.class).putExtra(NoticeActionReceiver.EXTRA_TOKEN, action.optString("token"))
                        .putExtra(NoticeActionReceiver.EXTRA_NOTIFICATION, notificationId(id)),
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
                : ("open".equals(kind) || "start_block".equals(kind))
                ? Links.pending(context, action.optString("route", item.optString("route", "/")), notificationId(id) + 2)
                : PendingIntent.getBroadcast(context, notificationId(id) + 3 + i * 0x10000,
                    new Intent(context, Reminders.class).setAction(ACTION_DO).putExtra("item", item.toString()).putExtra("action", kind),
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            b.addAction(new Notification.Action.Builder(Icon.createWithResource(context, R.drawable.ic_stat_lemma), action.optString("label"), target).build());
        }
        try {
            notices.notify(notificationId(id), b.build());
            if (budget != null) budget.record(prefs, owner, id, at, now);
            return Delivery.POSTED;
        } catch (SecurityException noPermission) {
            return budget == null ? Delivery.IGNORED : Delivery.MISSED;
        }
    }

    private static synchronized void act(Context context, JSONObject item, String action) {
        String owner=item.optString("ownerId","");SessionStore.Session session=SessionStore.load(context);
        if(!owner.isEmpty()&&(session==null||!owner.equals(session.ownerId)))return;
        String id = item.optString("id");
        ((NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE)).cancel(notificationId(id));
        if ("not_today".equals(action)) {
            JSONObject notToday = object(prefs(context).getString("notToday", "{}"));
            try {
                notToday.put(id, today());
            } catch (JSONException ignored) {
                return;
            }
            prefs(context).edit().putString("notToday", notToday.toString()).apply();
            return;
        }
        long delay = "later".equals(action) ? 60 * 60_000L : "snooze10".equals(action) ? 10 * 60_000L : 0;
        if (delay == 0) return;
        try {
            JSONObject snoozed = new JSONObject(item.toString()).put("id", id).put("snoozed", true).put("at", System.currentTimeMillis() + delay);
            JSONArray list = array(prefs(context).getString("snoozed", "[]")), kept = new JSONArray();
            for (int i = 0; i < list.length(); i++) {
                JSONObject other = list.optJSONObject(i);
                if (other != null && !id.equals(other.optString("id"))) kept.put(other);
            }
            kept.put(snoozed);
            prefs(context).edit().putString("snoozed", kept.toString()).apply();
            arm(context, snoozed);
        } catch (JSONException ignored) {
            // Nothing to snooze.
        }
    }

    private static Notification.Builder builder(Context context, String channel) {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(context, channel) : new Notification.Builder(context);
        return b.setSmallIcon(R.drawable.ic_stat_lemma).setColor(context.getColor(R.color.lemma_ink)).setCategory(Notification.CATEGORY_REMINDER)
            .setVisibility(Notification.VISIBILITY_PRIVATE);
    }

    private static JSONArray array(String raw) {
        try { return new JSONArray(raw); } catch (JSONException e) { return new JSONArray(); }
    }

    private static JSONObject object(String raw) {
        try { return new JSONObject(raw); } catch (JSONException e) { return new JSONObject(); }
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
