package io.github.mymayankyadav.lemma;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * N123 · N4 "Share to Lemma". Persist the descriptors and private file copies until the WebView acknowledges the share.
 */
public final class ShareIntake {
    private ShareIntake() {}

    static final long MAX_BYTES = 50L * 1024 * 1024;
    private static final String QUEUE = "incoming-shares.json";
    private static final String LOCAL_DEMO = "local-demo";

    /** Whether a file is something Lemma can add as a source. Pure. */
    public static boolean acceptedFile(String name, String mime) {
        String n = name == null ? "" : name.toLowerCase(java.util.Locale.ROOT);
        String m = mime == null ? "" : mime.toLowerCase(java.util.Locale.ROOT);
        return m.equals("application/pdf") || m.equals("application/x-tex") || m.equals("text/x-tex") || m.equals("text/markdown")
            || m.equals("text/x-markdown") || n.endsWith(".pdf") || n.endsWith(".tex") || n.endsWith(".latex") || n.endsWith(".ltx")
            || n.endsWith(".md") || n.endsWith(".markdown");
    }

    /** Money receipts are a separate destination from study sources. No SVG or executable image formats. */
    public static boolean acceptedMoneyFile(String name, String mime) {
        String n = name == null ? "" : name.toLowerCase(java.util.Locale.ROOT);
        String m = mime == null ? "" : mime.toLowerCase(java.util.Locale.ROOT);
        return m.equals("image/jpeg") || m.equals("image/png") || m.equals("image/webp") || m.equals("text/tab-separated-values")
            || m.equals("text/csv") || m.equals("text/comma-separated-values") || m.equals("application/csv")
            || m.equals("application/vnd.ms-excel") || m.equals("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            || n.endsWith(".jpg") || n.endsWith(".jpeg") || n.endsWith(".png") || n.endsWith(".webp") || n.endsWith(".tsv")
            || n.endsWith(".csv") || n.endsWith(".xls") || n.endsWith(".xlsx");
    }

    /** A safe file name: no path separators or control characters, at most 120 characters. Pure. */
    public static String safeName(String name) {
        String base = name == null || name.trim().isEmpty() ? "shared" : name.trim();
        base = base.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_");
        return base.length() > 120 ? base.substring(base.length() - 120) : base;
    }

    /** True only after the share is on disk. Activity restoration can then skip the same launch intent. */
    public static boolean capture(Context context, Intent intent) {
        return capture(context, intent, null);
    }

    static boolean isShare(Intent intent) {
        return intent != null && (Intent.ACTION_SEND.equals(intent.getAction()) || Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction()));
    }

    static boolean capture(Context context, Intent intent, String launchBinding) {
        if (!isShare(intent) || !captureOnDisk(context, intent, launchBinding)) return false;
        try {
            LemmaNativePlugin.signal("shareReceived");
        } catch (RuntimeException unavailable) {
            // The committed share is still available on startup and resume.
        }
        return true;
    }

    // The native account transition holds this lock too, including removal of its retained copies.
    private static synchronized boolean captureOnDisk(Context context, Intent intent, String launchBinding) {
        String binding = currentBinding(context);
        if (binding.isEmpty() || (launchBinding != null && !launchBinding.equals(binding))) return false;
        JSONArray files = null;
        try {
            List<Uri> uris = new ArrayList<>();
            if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
                ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (list != null) uris.addAll(list);
            } else {
                Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (uri != null) uris.add(uri);
            }
            JSONObject item;
            if (uris.isEmpty()) {
                CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
                String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
                item = new JSONObject().put("kind", "text").put("text", text == null ? "" : text.toString()).put("subject", subject == null ? "" : subject);
            } else {
                files = copy(context, uris, intent.getType());
                item = new JSONObject().put("kind", "file").put("files", files);
            }
            item.put("id", UUID.randomUUID().toString());
            JSONArray queue = readQueue(context);
            queue.put(new JSONObject().put("binding", binding).put("item", item));
            writeQueue(context, queue);
        } catch (IOException | JSONException | RuntimeException unavailable) {
            deleteFiles(context, files);
            return false;
        }
        return true;
    }

    static String currentBinding(Context context) {
        try {
            SessionStore.Session account = SessionStore.load(context);
            if (account == null) return SessionStore.hasSavedSession(context) ? "" : LOCAL_DEMO;
            String sessionId = account.authSessionId();
            if (account.ownerId.isEmpty() || sessionId.isEmpty()) return "";
            // The WebView presents the same tuple. Keep the bearer out of the queue and launch state.
            return new JSONArray().put(account.ownerId).put(sessionId).toString();
        } catch (RuntimeException unavailable) {
            return "";
        }
    }

    private static boolean demoSession(String session) {
        return session.startsWith("demo:") && session.length() > "demo:".length();
    }

    private static boolean matchesCurrentSession(Context context, String session) {
        String binding = currentBinding(context);
        return LOCAL_DEMO.equals(binding) ? demoSession(session) : binding.equals(session);
    }

    /** Read shares already bound to the owner and session. A dropped bridge reply is safe to retry. */
    public static synchronized JSONArray take(Context context, String session) throws IOException, JSONException {
        requireSession(session);
        JSONArray received = new JSONArray();
        if (!matchesCurrentSession(context, session)) return received;
        JSONArray queue = readQueue(context);
        boolean claimedDemo = false;
        for (int i = 0; i < queue.length(); i++) {
            JSONObject entry = queue.getJSONObject(i);
            if (demoSession(session) && LOCAL_DEMO.equals(entry.optString("binding"))) {
                entry.put("binding", session);
                claimedDemo = true;
            }
            if (session.equals(entry.optString("binding"))) received.put(entry.getJSONObject("item"));
        }
        if (claimedDemo) writeQueue(context, queue);
        return received;
    }

    /** Retire only the text or exact file paths accepted by the receiving session. */
    public static synchronized void ack(Context context, String id, String session, JSONArray paths)
            throws IOException, JSONException {
        requireSession(session);
        if (!matchesCurrentSession(context, session)) return;
        JSONArray queue = readQueue(context);
        JSONArray kept = new JSONArray();
        JSONArray acceptedFiles = new JSONArray();
        Set<String> acceptedPaths = new HashSet<>();
        for (int i = 0; i < paths.length(); i++) acceptedPaths.add(paths.optString(i));
        boolean changed = false;
        for (int i = 0; i < queue.length(); i++) {
            JSONObject entry = queue.getJSONObject(i);
            if (!session.equals(entry.optString("binding"))) {
                kept.put(entry);
                continue;
            }
            JSONObject item = entry.getJSONObject("item");
            if (!id.equals(item.getString("id"))) {
                kept.put(entry);
                continue;
            }
            JSONArray files = item.optJSONArray("files");
            if (files == null || files.length() == 0) {
                changed = true;
                continue;
            }
            JSONArray waiting = new JSONArray();
            for (int j = 0; j < files.length(); j++) {
                JSONObject file = files.getJSONObject(j);
                if (acceptedPaths.contains(file.getString("path"))) acceptedFiles.put(file);
                else waiting.put(file);
            }
            changed |= waiting.length() != files.length();
            if (waiting.length() > 0) {
                item.put("files", waiting);
                kept.put(entry);
            }
        }
        if (!changed) return;
        writeQueue(context, kept);
        deleteFiles(context, acceptedFiles);
    }

    private static void requireSession(String session) {
        if (session == null || session.isEmpty()) throw new IllegalArgumentException("Share session required");
    }

    /** Discard retained shares, including incomplete descriptors and private copies, on session exit. */
    static synchronized boolean clear(Context context) {
        File data = context.getFilesDir();
        boolean cleared = deleteIfPresent(new File(data, QUEUE));
        cleared &= deleteIfPresent(new File(data, QUEUE + ".tmp"));
        cleared &= clearFiles(sharedDir(context));
        cleared &= clearFiles(new File(context.getCacheDir(), "shared"));
        return cleared;
    }

    private static boolean clearFiles(File directory) {
        if (!directory.exists()) return true;
        File[] files = directory.listFiles();
        if (files == null) return false;
        boolean cleared = true;
        for (File file : files) cleared &= deleteIfPresent(file);
        return cleared;
    }

    private static boolean deleteIfPresent(File file) {
        return !file.exists() || file.delete();
    }

    /** Previous bridge versions handed the WebView a cache path to acknowledge. */
    public static void ackCachedFiles(Context context, JSONArray paths) {
        File dir = new File(context.getCacheDir(), "shared");
        for (int i = 0; i < paths.length(); i++) deleteFile(dir, paths.optString(i));
    }

    private static JSONArray readQueue(Context context) throws IOException, JSONException {
        File queue = new File(context.getFilesDir(), QUEUE);
        if (!queue.exists()) return new JSONArray();
        try (InputStream input = new FileInputStream(queue); ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8 * 1024];
            int read;
            while ((read = input.read(buffer)) != -1) bytes.write(buffer, 0, read);
            return new JSONArray(new String(bytes.toByteArray(), StandardCharsets.UTF_8));
        }
    }

    private static void writeQueue(Context context, JSONArray queue) throws IOException {
        File target = new File(context.getFilesDir(), QUEUE);
        File draft = new File(target.getParentFile(), QUEUE + ".tmp");
        try {
            try (FileOutputStream output = new FileOutputStream(draft)) {
                output.write(queue.toString().getBytes(StandardCharsets.UTF_8));
                output.getFD().sync();
            }
            if (!draft.renameTo(target)) throw new IOException("Could not publish the share queue");
        } finally {
            draft.delete();
        }
    }

    private static File sharedDir(Context context) {
        return new File(context.getFilesDir(), "shared");
    }

    private static void deleteFiles(Context context, JSONArray files) {
        if (files == null) return;
        File dir = sharedDir(context);
        for (int i = 0; i < files.length(); i++) deleteFile(dir, files.optJSONObject(i).optString("path"));
    }

    private static void deleteFile(File dir, String path) {
        try {
            File file = new File(path).getCanonicalFile();
            if (dir.getCanonicalFile().equals(file.getParentFile())) file.delete();
        } catch (IOException ignored) {
            // The queue no longer refers to this copy.
        }
    }

    private static JSONArray copy(Context context, List<Uri> uris, String type) throws IOException, JSONException {
        File dir = sharedDir(context);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Could not create the share directory");
        ContentResolver resolver = context.getContentResolver();
        JSONArray files = new JSONArray();
        try {
            copyFiles(dir, resolver, uris, type, files);
        } catch (IOException | JSONException | RuntimeException failure) {
            deleteFiles(context, files);
            throw failure;
        }
        return files;
    }

    private static void copyFiles(File dir, ContentResolver resolver, List<Uri> uris, String type, JSONArray files)
            throws IOException, JSONException {
        for (Uri uri : uris.subList(0, Math.min(5, uris.size()))) {
            String name = "shared", mime = resolver.getType(uri);
            long size = -1;
            try (Cursor c = resolver.query(uri, new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    if (!c.isNull(0)) name = c.getString(0);
                    if (!c.isNull(1)) size = c.getLong(1);
                }
            }
            if (mime == null) mime = type;
            if ((!acceptedFile(name, mime) && !acceptedMoneyFile(name, mime)) || size > MAX_BYTES) continue;
            File target = new File(dir, UUID.randomUUID() + "-" + safeName(name));
            boolean copied = false;
            try {
                long written = copyFile(resolver, uri, target);
                if (written > MAX_BYTES) continue;
                if (size >= 0 && written != size) throw new IOException("Incomplete shared file");
                if (written == 0) continue;
                files.put(new JSONObject().put("path", target.getAbsolutePath()).put("name", safeName(name))
                    .put("mime", mime == null ? "" : mime).put("size", written));
                copied = true;
            } finally {
                if (!copied) target.delete();
            }
        }
    }

    private static long copyFile(ContentResolver resolver, Uri uri, File target) throws IOException {
        long written = 0;
        try (InputStream input = resolver.openInputStream(uri); FileOutputStream output = new FileOutputStream(target)) {
            if (input == null) throw new IOException("Could not open shared file");
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = input.read(buffer)) != -1) {
                written += read;
                if (written > MAX_BYTES) return written;
                output.write(buffer, 0, read);
            }
            output.getFD().sync();
            return written;
        }
    }
}
