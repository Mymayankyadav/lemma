package io.github.mymayankyadav.lemma;
import android.content.*;import android.app.*;import android.database.Cursor;import android.net.Uri;import java.io.*;import java.nio.file.*;import java.util.*;import org.json.*;import org.junit.*;import static org.junit.Assert.*;
public class NativeDataReprosTest {
 static class Prefs implements SharedPreferences {Map<String,Object> m=new HashMap<>();public String getString(String k,String d){return(String)m.getOrDefault(k,d);}public boolean getBoolean(String k,boolean d){return(Boolean)m.getOrDefault(k,d);}public Editor edit(){return new Editor(){Map<String,Object>w=new HashMap<>();Set<String>r=new HashSet<>();boolean clear;public Editor putString(String k,String v){w.put(k,v);return this;}public Editor putBoolean(String k,boolean v){w.put(k,v);return this;}public Editor remove(String k){r.add(k);return this;}public Editor clear(){clear=true;return this;}public void apply(){if(clear)m.clear();for(String k:r)m.remove(k);m.putAll(w);}};}}
 static class Row implements Cursor {Object[] data;Row(Object...d){data=d;}boolean moved;public boolean moveToFirst(){moved=true;return true;}public boolean moveToNext(){if(moved)return false;moved=true;return true;}public String getString(int i){return(String)data[i];}public long getLong(int i){return((Number)data[i]).longValue();}public int getInt(int i){return((Number)data[i]).intValue();}public boolean isNull(int i){return data[i]==null;}public void close(){}}
 static class Ctx extends Context {Map<String,Prefs> p=new HashMap<>();final AlarmManager alarms=new AlarmManager();final NotificationManager notifications=new NotificationManager();File cache;Ctx()throws Exception{cache=Files.createTempDirectory("lemma-native-test").toFile();}public SharedPreferences getSharedPreferences(String n,int m){return p.computeIfAbsent(n,k->new Prefs());}public Object getSystemService(String n){return ALARM_SERVICE.equals(n)?alarms:notifications;}public File getCacheDir(){return cache;}public ContentResolver getContentResolver(){return new ContentResolver(){public String getType(Uri u){return "application/pdf";}public Cursor query(Uri u,String[]p,String s,String[]a,String o){return new Row(u.toString().substring(u.toString().lastIndexOf('/')+1),4L);}public InputStream openInputStream(Uri u){return new ByteArrayInputStream(new byte[]{1,2,3,4});}};}}
 @Before public void reset(){PendingIntent.all.clear();}
 private static long armedDueTime(Ctx context) throws JSONException {
  assertEquals(1, context.alarms.armed.size());
  Intent intent = context.alarms.armed.values().iterator().next().intent;
  JSONObject item = new JSONObject(intent.getStringExtra("item"));
  assertEquals("due", item.getString("id"));
  return item.getLong("at");
 }
 @Test public void nativeHandoffMustLeaveTheNextDueAlarmInstalled() throws Exception {
  Ctx context = new Ctx();
  long now = System.currentTimeMillis(), future = now + 30_000, tomorrow = now + 86_400_000;
  JSONObject due = reminder("due", future), nextDue = reminder("due", tomorrow);
  assertEquals(1, Reminders.set(context, new JSONArray().put(due), onePerDay(now, due, nextDue)));
  assertEquals(future, armedDueTime(context));

  JSONObject elapsedBlock = reminder("block:elapsed", now - 15_000);
  JSONArray preselected = new JSONArray().put(elapsedBlock).put(nextDue);
  assertEquals(1, Reminders.set(context, preselected, onePerDay(now, elapsedBlock, due, nextDue)));
  assertEquals(future, armedDueTime(context));

  JSONObject elapsedDue = reminder("due", now - 1);
  assertEquals(1, Reminders.set(context, preselected, onePerDay(now, elapsedBlock, elapsedDue, nextDue)));
  assertEquals(tomorrow, armedDueTime(context));
 }
 @Test public void refreshingAfterEarlyDeliveryKeepsTheNextDueOccurrence() throws Exception {
  Ctx context = new Ctx();
  long now = System.currentTimeMillis(), studyTime = now + 15_000, tomorrow = studyTime + 86_400_000;
  JSONObject due = reminder("due", studyTime), nextDue = reminder("due", tomorrow);
  JSONArray items = new JSONArray().put(due);
  JSONObject schedule = onePerDay(now, due, nextDue).put("maxPerDay", 2);
  Reminders.set(context, items, schedule);
  PendingIntent alarm = context.alarms.armed.values().iterator().next();
  context.alarms.cancel(alarm);
  new Reminders().onReceive(context, alarm.intent);
  assertTrue(context.notifications.posted.containsKey(Reminders.notificationId("due")));
  context.notifications.cancel(Reminders.notificationId("due"));
  new Reminders().onReceive(context, alarm.intent);
  assertFalse(context.notifications.posted.containsKey(Reminders.notificationId("due")));

  Reminders.set(context, items, schedule);
  assertEquals(tomorrow, armedDueTime(context));
 }
 private static JSONObject reminder(String id, long at) throws JSONException {
  return new JSONObject().put("id", id).put("at", at).put("channel", "due".equals(id) ? "review" : "calendar");
 }
 private static JSONObject onePerDay(long now, JSONObject... candidates) throws JSONException {
  // Keep the fixtures away from midnight in the learner's zone, regardless of when the suite runs.
  int utcHour = (int) Math.floorMod(now / 3_600_000, 24);
  String zone = String.format(Locale.ROOT, "GMT%+03d:00", 12 - utcHour);
  JSONArray items = new JSONArray();
  for (JSONObject item : candidates) items.put(item);
  return new JSONObject().put("candidates", items).put("maxPerDay", 1).put("zone", zone);
 }
 private static void persistAlarmAndCandidates(Ctx context, JSONObject alarm, JSONObject schedule) throws JSONException {
  JSONArray candidates = schedule.getJSONArray("candidates");
  schedule.remove("candidates");
  schedule.put("ownerId", "");
  context.getSharedPreferences("lemma.reminders", 0).edit()
      .putString("items", new JSONArray().put(alarm).toString())
      .putString("dailyPolicy", schedule.toString())
      .putString("candidates", candidates.toString()).apply();
 }
 @Test public void aDueAlarmMissedDuringShutdownIsReplacedOnBoot() throws Exception {
  Ctx context = new Ctx();
  long at = System.currentTimeMillis() - 30_000;
  JSONObject due = reminder("due", at), nextDue = reminder("due", at + 86_400_000);
  persistAlarmAndCandidates(context, due, onePerDay(at, due, nextDue));

  Reminders.rearm(context);

  assertEquals(nextDue.getLong("at"), armedDueTime(context));
  assertTrue(context.notifications.posted.isEmpty());
 }
 @Test public void bootDoesNotReplaceADueAlarmThatAlreadyPosted() throws Exception {
  Ctx context = new Ctx();
  long at = System.currentTimeMillis() - 30_000;
  JSONObject due = reminder("due", at), nextDue = reminder("due", at + 86_400_000);
  persistAlarmAndCandidates(context, due, onePerDay(at, due, nextDue));
  new Reminders().onReceive(context, new Intent(Reminders.ACTION_FIRE).putExtra("item", due.toString()));
  assertTrue(context.notifications.posted.containsKey(Reminders.notificationId("due")));

  Reminders.rearm(context);

  assertTrue(context.alarms.armed.isEmpty());
 }
 private static void deliverOnlyAlarm(Ctx context, String expectedId) throws JSONException {
  assertEquals(1, context.alarms.armed.size());
  PendingIntent alarm = context.alarms.armed.values().iterator().next();
  assertEquals(expectedId, new JSONObject(alarm.intent.getStringExtra("item")).getString("id"));
  context.alarms.cancel(alarm);
  new Reminders().onReceive(context, alarm.intent);
  assertTrue(context.notifications.posted.containsKey(Reminders.notificationId(expectedId)));
 }
 private static void fireScheduled(Ctx context, JSONObject expected) throws JSONException {
  for (PendingIntent alarm : new ArrayList<>(context.alarms.armed.values())) {
   JSONObject item = new JSONObject(alarm.intent.getStringExtra("item"));
   if (item.getString("id").equals(expected.getString("id")) && item.getLong("at") == expected.getLong("at")) {
    context.alarms.cancel(alarm);
    new Reminders().onReceive(context, alarm.intent);
    return;
   }
  }
  fail("Missing scheduled alarm for " + expected);
 }
 @Test public void aMutedReviewChannelLeavesTheCalendarAlarmAvailableWithoutARefresh() throws Exception {
  Ctx context = new Ctx();
  context.notifications.blockedChannels.add("review");
  long now = System.currentTimeMillis();
  JSONObject due = reminder("due", now + 30_000), block = reminder("block:later", now + 7_200_000);
  JSONObject tomorrow = reminder("due", due.getLong("at") + 86_400_000);
  Reminders.set(context, new JSONArray().put(due), onePerDay(now, due, block, tomorrow));

  fireScheduled(context, block);
  assertTrue(context.notifications.posted.containsKey(Reminders.notificationId("block:later")));
 }
 @Test public void aLateMutedAlarmCannotRestoreAReplacedSchedule() throws Exception {
  Ctx context = new Ctx();
  long now = System.currentTimeMillis();
  JSONObject due = reminder("due", now + 30_000), block = reminder("block:later", now + 7_200_000);
  Reminders.set(context, new JSONArray().put(due), onePerDay(now, due, block));
  Intent inFlight = context.alarms.armed.values().iterator().next().intent;
  Reminders.set(context, new JSONArray(), onePerDay(now));
  context.notifications.blockedChannels.add("review");
  new Reminders().onReceive(context, inFlight);

  assertTrue(context.notifications.posted.isEmpty());
  assertTrue(context.alarms.armed.isEmpty());
 }
 @Test public void mutingReviewAfterSchedulingStillLetsTheCalendarAlarmPost() throws Exception {
  Ctx context = new Ctx();
  long now = System.currentTimeMillis();
  JSONObject due = reminder("due", now + 30_000), block = reminder("block:later", now + 7_200_000);
  JSONObject tomorrow = reminder("due", due.getLong("at") + 86_400_000);
  Reminders.set(context, new JSONArray().put(due), onePerDay(now, due, block, tomorrow));
  context.notifications.blockedChannels.add("review");
  fireScheduled(context, due);
  assertTrue(context.notifications.posted.isEmpty());

  fireScheduled(context, block);
  assertTrue(context.notifications.posted.containsKey(Reminders.notificationId("block:later")));
 }

 @Test public void mutingReviewBeforeACoincidentStudyBlockStillLetsTheCalendarAlarmPost() throws Exception {
  Ctx context = new Ctx();
  long at = System.currentTimeMillis() - 900_000;
  JSONObject due = reminder("due", at);
  JSONObject ended = reminder("block:ended", at).put("endsAt", at + 600_000);
  JSONObject block = reminder("block:coincident", at).put("endsAt", at + 1_800_000);
  JSONObject tomorrow = reminder("due", at + 86_400_000);
  // Model the persisted schedule as Android delivers the due alarm late.
  persistAlarmAndCandidates(context, due, onePerDay(at, due, ended, block, tomorrow));

  context.notifications.blockedChannels.add("review");
  new Reminders().onReceive(context, new Intent(Reminders.ACTION_FIRE).putExtra("item", due.toString()));

  assertEquals(Collections.singleton(Reminders.notificationId("block:coincident")),
      context.notifications.posted.keySet());
  assertEquals(tomorrow.getLong("at"), armedDueTime(context));
  context.notifications.cancel(Reminders.notificationId("block:coincident"));
  new Reminders().onReceive(context, new Intent(Reminders.ACTION_FIRE).putExtra("item", block.toString()));
  assertTrue(context.notifications.posted.isEmpty());
 }
 @Test public void reEnablingAnEarlierCalendarAlarmCannotExceedTheDeliveryLimit() throws Exception {
  Ctx context = new Ctx();
  context.notifications.blockedChannels.add("calendar");
  long now = System.currentTimeMillis();
  JSONObject block = reminder("block:early", now + 15_000), due = reminder("due", now + 30_000);
  JSONObject tomorrow = reminder("due", due.getLong("at") + 86_400_000);
  Reminders.set(context, new JSONArray().put(block).put(tomorrow), onePerDay(now, block, due, tomorrow));
  context.notifications.blockedChannels.clear();
  fireScheduled(context, block);
  fireScheduled(context, due);

  assertEquals(Collections.singleton(Reminders.notificationId("block:early")), context.notifications.posted.keySet());
  assertEquals(tomorrow.getLong("at"), armedDueTime(context));
 }
 @Test public void aDeliveredDueReminderKeepsTheDailySlotAcrossRefresh() throws Exception {
  Ctx context = new Ctx();
  long now = System.currentTimeMillis(), studyTime = now + 15_000;
  JSONObject due = reminder("due", studyTime);
  JSONObject block = reminder("block:later", now + 7_200_000);
  JSONObject tomorrow = reminder("due", studyTime + 86_400_000);
  JSONObject schedule = onePerDay(now, due, block, tomorrow);

  Reminders.set(context, new JSONArray().put(due), schedule);
  deliverOnlyAlarm(context, "due");
  Reminders.set(context, new JSONArray().put(due), schedule);
  assertEquals(tomorrow.getLong("at"), armedDueTime(context));
 }
 @Test public void aDeliveredStudyBlockKeepsTheDailySlotAcrossRefresh() throws Exception {
  Ctx context = new Ctx();
  long now = System.currentTimeMillis(), studyTime = now + 30_000;
  JSONObject block = reminder("block:early", now + 15_000);
  JSONObject due = reminder("due", studyTime);
  JSONObject tomorrow = reminder("due", studyTime + 86_400_000);

  Reminders.set(context, new JSONArray().put(block), onePerDay(now, block, due));
  deliverOnlyAlarm(context, "block:early");
  Reminders.set(context, new JSONArray().put(due), onePerDay(now, due, tomorrow));
  assertEquals(tomorrow.getLong("at"), armedDueTime(context));
 }
 @Test public void anInexactMidnightReminderCannotFireOnThePreviousLearnerDay() throws Exception {
  Ctx context = new Ctx();
  context.alarms.exactAlarmsAllowed = false;
  String zone = "Asia/Kolkata";
  Calendar midnight = Calendar.getInstance(TimeZone.getTimeZone(zone));
  midnight.add(Calendar.DATE, 2);
  midnight.set(Calendar.HOUR_OF_DAY, 0);
  midnight.set(Calendar.MINUTE, 0);
  midnight.set(Calendar.SECOND, 0);
  midnight.set(Calendar.MILLISECOND, 0);
  long at = midnight.getTimeInMillis();
  JSONObject due = reminder("due", at);

  Reminders.set(context, new JSONArray().put(due), onePerDay(System.currentTimeMillis(), due).put("zone", zone));
  assertEquals(at, armedDueTime(context));
  assertEquals(Collections.singletonList(at), new ArrayList<>(context.alarms.windowStarts.values()));
 }
 @Test public void aBlockedStudyBlockDoesNotSpendTheDueRemindersSlot() throws Exception {
  Ctx context = new Ctx();
  context.notifications.blockedChannels.add("calendar");
  long now = System.currentTimeMillis(), studyTime = now + 30_000;
  JSONObject block = reminder("block:blocked", now + 15_000);
  JSONObject due = reminder("due", studyTime);
  JSONObject tomorrow = reminder("due", studyTime + 86_400_000);

  Reminders.set(context, new JSONArray().put(block), onePerDay(now, block));
  PendingIntent alarm = context.alarms.armed.values().iterator().next();
  context.alarms.cancel(alarm);
  new Reminders().onReceive(context, alarm.intent);
  assertTrue(context.notifications.posted.isEmpty());

  Reminders.set(context, new JSONArray().put(due), onePerDay(now, due, tomorrow));
  assertEquals(studyTime, armedDueTime(context));
 }
 @Test public void signoutMustCancelSnoozedPrivateReminder()throws Exception{Ctx c=new Ctx();JSONObject item=new JSONObject().put("id","block:private-A").put("at",System.currentTimeMillis()+60000).put("title","Owner A private project").put("body","private context");Reminders.set(c,new JSONArray().put(item));new Reminders().onReceive(c,new Intent(Reminders.ACTION_DO).putExtra("item",item.toString()).putExtra("action","later"));Reminders.reset(c);System.out.println("alarms after sign-out empty schedule="+c.alarms.armed.size()+" snoozed="+c.getSharedPreferences("lemma.reminders",0).getString("snoozed","[]"));assertEquals("sign-out must remove the owner's snoozed alarm",0,c.alarms.armed.size());}
 @Test public void unsyncedThoughtMustNotBeEvictedByLaterActions()throws Exception{Ctx c=new Ctx();String original=PendingActions.add(c,"thought","entry-A",1,"The only copy of an important proof idea");for(int i=0;i<20;i++)PendingActions.add(c,i%2==0?"pause":"resume","entry-A",1,null);JSONArray items=PendingActions.all(c);boolean found=false;for(int i=0;i<items.length();i++)if(original.equals(items.getJSONObject(i).getString("id")))found=true;System.out.println("queue size="+items.length()+" original thought preserved="+found);assertTrue("unacknowledged thought must not disappear",found);}
 @Test public void multipleSharesMustKeepEveryPendingFileReadable()throws Exception{Ctx c=new Ctx();ShareIntake.capture(c,new Intent(Intent.ACTION_SEND).setType("application/pdf").putExtra(Intent.EXTRA_STREAM,Uri.parse("content://fixture/first.pdf")));ShareIntake.capture(c,new Intent(Intent.ACTION_SEND).setType("application/pdf").putExtra(Intent.EXTRA_STREAM,Uri.parse("content://fixture/second.pdf")));JSONArray items=ShareIntake.take(c,"demo:default");assertEquals(2,items.length());File first=new File(items.getJSONObject(0).getJSONArray("files").getJSONObject(0).getString("path"));System.out.println("first queued shared file exists="+first.exists());assertTrue("queued shared document must remain readable",first.isFile());}
 @Test public void signoutMustDismissAlreadyPostedReminders()throws Exception{Ctx c=new Ctx();Reminders.post(c,new JSONObject().put("id","private-A").put("title","Owner A private study").put("body","private"));assertEquals(1,c.notifications.posted.size());Reminders.reset(c);assertEquals("sign-out must dismiss posted private reminders",0,c.notifications.posted.size());}
 @Test public void ordinaryPendingRemovePreservesUnrelatedItems()throws Exception{Ctx c=new Ctx();String a=PendingActions.add(c,"thought","entry-A",1,"A"),b=PendingActions.add(c,"thought","entry-A",1,"B");PendingActions.remove(c,Collections.singleton(a));assertEquals(b,PendingActions.all(c).getJSONObject(0).getString("id"));}
 @Test public void snoozeWorksBeforeSignout()throws Exception{Ctx c=new Ctx();JSONObject item=new JSONObject().put("id","due").put("at",System.currentTimeMillis()+60000);new Reminders().onReceive(c,new Intent(Reminders.ACTION_DO).putExtra("item",item.toString()).putExtra("action","later"));assertEquals(1,c.alarms.armed.size());}
 @Test public void acknowledgesOnlyTheCopiedSharedFile()throws Exception{
  Ctx c=new Ctx();ShareIntake.capture(c,new Intent(Intent.ACTION_SEND).setType("application/pdf").putExtra(Intent.EXTRA_STREAM,Uri.parse("content://fixture/first.pdf")));
  ShareIntake.capture(c,new Intent(Intent.ACTION_SEND).setType("application/pdf").putExtra(Intent.EXTRA_STREAM,Uri.parse("content://fixture/second.pdf")));
  JSONArray items=ShareIntake.take(c,"demo:default");String first=items.getJSONObject(0).getJSONArray("files").getJSONObject(0).getString("path"),second=items.getJSONObject(1).getJSONArray("files").getJSONObject(0).getString("path");
  ShareIntake.ack(c,items.getJSONObject(0).getString("id"),"demo:default",new JSONArray().put(first));assertFalse(new File(first).exists());assertTrue(new File(second).exists());
 }
 @Test public void legacyQueueAdoptionPreservesItsReceiptAndThought()throws Exception{
  Ctx c=new Ctx();SessionStore.current=null;String id=PendingActions.add(c,"thought","entry",1,"Only copy of the proof");
  PendingActions.adoptUnowned(c,"A","phone");SessionStore.current=new SessionStore.Session("https://example.invalid","key","token",Long.MAX_VALUE);SessionStore.current.ownerId="B";
  assertEquals(0,PendingActions.forOwner(c).length());SessionStore.current.ownerId="A";
  JSONObject thought=PendingActions.forOwner(c).getJSONObject(0);assertEquals(id,thought.getString("id"));assertEquals("Only copy of the proof",thought.getString("text"));SessionStore.current=null;
 }

}

