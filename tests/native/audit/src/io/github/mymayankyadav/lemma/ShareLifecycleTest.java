package io.github.mymayankyadav.lemma;

import static org.junit.Assert.*;

import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.ObjectInputStream;
import java.io.ObjectOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public final class ShareLifecycleTest {
    private static final String PROOF = "Same proof ∀x";
    private static final String NOTEBOOK = "[\"owner-a\",\"session-a\"]";
    private static final byte[] PDF = new byte[] {37, 80, 68, 70, 0, (byte) 0xff, 10};

    @Rule public final TemporaryFolder temporary = new TemporaryFolder();

    @Test public void restoresActualActivityAndIntakeBeforeAndAfterAcknowledgement() throws Exception {
        Path root = temporary.newFolder().toPath();
        runProcess(root, "received");
        runProcess(root, "bridge-reply-lost");
        runProcess(root, "acknowledge");
        runProcess(root, "after-acknowledgement");
    }

    @Test public void leavesTheLaunchRetryableWhenTheQueueCannotBeCommitted() throws Exception {
        Path root = temporary.newFolder().toPath();
        runProcess(root, "storage-unavailable");
        runProcess(root, "retry-launch");
    }

    @Test public void restoresTheIntakeBindingBeforeAnyBridgeRead() throws Exception {
        Path root = temporary.newFolder().toPath();
        runProcess(root, "received");
        runProcess(root, "restored-different-owner");
        runProcess(root, "restored-different-session");
        runProcess(root, "bridge-reply-lost");
    }

    @Test public void anInterruptedLaunchKeepsItsOriginalBinding() throws Exception {
        Path root = temporary.newFolder().toPath();
        runProcess(root, "storage-unavailable");
        runProcess(root, "retry-different-owner");
        runProcess(root, "retry-launch");
    }

    @Test public void signOutClearsPendingFilesAndDescriptorsAcrossRestoration() throws Exception {
        Path root = temporary.newFolder().toPath();
        runProcess(root, "received");
        runProcess(root, "clear-shares");
        runProcess(root, "restored-after-clear");
    }

    @Test public void retriesAnIncompleteNativeCopyWithoutOfferingPartialBytes() throws Exception {
        Path root = temporary.newFolder().toPath();
        runProcess(root, "truncated-copy");
        runProcess(root, "retry-copy");
    }

    private static void runProcess(Path root, String phase) throws Exception {
        String java = Path.of(System.getProperty("java.home"), "bin", "java").toString();
        Process process = new ProcessBuilder(java, "-cp", System.getProperty("java.class.path"),
            ShareLifecycleTest.class.getName(), root.toString(), phase).redirectErrorStream(true).start();
        String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        assertEquals(phase + ": " + output, 0, process.waitFor());
    }

    public static void main(String[] args) throws Exception {
        Path root = Path.of(args[0]);
        String phase = args[1];
        FixtureActivity activity = new FixtureActivity(root, !phase.equals("truncated-copy"));
        Path savedState = root.resolve("saved-state");
        SessionStore.current = new SessionStore.Session("https://example.invalid", "fixture", "fixture", Long.MAX_VALUE);
        SessionStore.current.ownerId = "owner-a";
        SessionStore.current.sessionId = "session-a";
        switch (phase) {
            case "received":
                activity.setIntent(textIntent());
                LemmaNativePlugin.failSignal = true;
                try {
                    activity.onCreate(null);
                } finally {
                    LemmaNativePlugin.failSignal = false;
                }
                activity.onNewIntent(textIntent());
                activity.onNewIntent(fileGroupIntent());
                JSONArray queue = new JSONArray(Files.readString(activity.files.resolve("incoming-shares.json")));
                assertEquals(3, queue.length());
                for (int i = 0; i < queue.length(); i++) {
                    assertEquals(NOTEBOOK, queue.getJSONObject(i).getString("binding"));
                }
                save(activity, savedState);
                return;
            case "restored-different-owner":
            case "restored-different-session":
            case "retry-different-owner":
                if (!phase.equals("restored-different-session")) SessionStore.current.ownerId = "owner-b";
                SessionStore.current.sessionId = "session-b";
                restore(activity, textIntent(), savedState);
                String current = new JSONArray().put(SessionStore.current.ownerId).put(SessionStore.current.sessionId).toString();
                assertEquals(0, ShareIntake.take(activity, current).length());
                return;
            case "clear-shares":
                SessionStore.current = null;
                assertTrue(ShareIntake.clear(activity));
                assertFalse(Files.exists(activity.files.resolve("incoming-shares.json")));
                try (var files = Files.list(activity.files.resolve("shared"))) {
                    assertEquals(0, files.count());
                }
                return;
            case "restored-after-clear":
                restore(activity, textIntent(), savedState);
                assertEquals(0, ShareIntake.take(activity, NOTEBOOK).length());
                return;
            case "bridge-reply-lost":
                restore(activity, textIntent(), savedState);
                JSONArray delivery = ShareIntake.take(activity, NOTEBOOK);
                assertEquals("Both identical text deliveries and the PDF survive the first process", 3, delivery.length());
                assertEquals(PROOF, delivery.getJSONObject(0).getString("text"));
                assertEquals(PROOF, delivery.getJSONObject(1).getString("text"));
                assertNotEquals(delivery.getJSONObject(0).getString("id"), delivery.getJSONObject(1).getString("id"));
                assertPdf(delivery.getJSONObject(2));
                assertEquals("lesson.md", delivery.getJSONObject(2).getJSONArray("files").getJSONObject(1).getString("name"));
                Files.writeString(root.resolve("bridge-reply"), delivery.toString());
                // The Java bridge answered, but the WebView never accepted the delivery.
                return;
            case "acknowledge":
                restore(activity, textIntent(), savedState);
                JSONArray before = new JSONArray(Files.readString(root.resolve("bridge-reply")));
                assertThrows(IllegalArgumentException.class, () -> ShareIntake.take(activity, ""));
                assertThrows(IllegalArgumentException.class,
                    () -> ShareIntake.ack(activity, before.getJSONObject(2).getString("id"), "", new JSONArray()));
                File unacknowledged = assertPdf(before.getJSONObject(2));
                JSONArray pdf = new JSONArray().put(unacknowledged.getAbsolutePath());
                ShareIntake.ack(activity, before.getJSONObject(2).getString("id"), NOTEBOOK, new JSONArray());
                assertTrue(unacknowledged.exists());
                ShareIntake.ackCachedFiles(activity, new JSONArray().put(unacknowledged.getAbsolutePath()));
                for (String other : new String[] {"[\"owner-b\",\"session-b\"]", "[\"owner-a\",\"session-b\"]"}) {
                    assertEquals(0, ShareIntake.take(activity, other).length());
                    ShareIntake.ack(activity, before.getJSONObject(2).getString("id"), other, pdf);
                }
                JSONArray retry = ShareIntake.take(activity, NOTEBOOK);
                assertEquals(3, retry.length());
                for (int i = 0; i < retry.length(); i++) {
                    assertEquals(before.getJSONObject(i).toString(), retry.getJSONObject(i).toString());
                }
                File source = assertPdf(retry.getJSONObject(2));
                Files.createDirectory(activity.files.resolve("incoming-shares.json.tmp"));
                assertThrows(IOException.class,
                    () -> ShareIntake.ack(activity, retry.getJSONObject(2).getString("id"), NOTEBOOK, pdf));
                assertEquals(3, ShareIntake.take(activity, NOTEBOOK).length());
                assertPdf(retry.getJSONObject(2));
                ShareIntake.ack(activity, retry.getJSONObject(0).getString("id"), NOTEBOOK, new JSONArray());
                ShareIntake.ack(activity, retry.getJSONObject(1).getString("id"), NOTEBOOK, new JSONArray());
                ShareIntake.ack(activity, retry.getJSONObject(2).getString("id"), NOTEBOOK, pdf);
                assertFalse(source.exists());
                return;
            case "after-acknowledgement":
                restore(activity, textIntent(), savedState);
                JSONArray original = new JSONArray(Files.readString(root.resolve("bridge-reply")));
                JSONArray waiting = ShareIntake.take(activity, NOTEBOOK);
                assertEquals("Only the unacknowledged file survives the restore", 1, waiting.length());
                JSONObject remaining = waiting.getJSONObject(0);
                assertEquals(original.getJSONObject(2).getString("id"), remaining.getString("id"));
                JSONArray remainingFiles = remaining.getJSONArray("files");
                assertEquals(1, remainingFiles.length());
                JSONObject markdown = remainingFiles.getJSONObject(0);
                assertEquals("lesson.md", markdown.getString("name"));
                assertEquals("text/markdown", markdown.getString("mime"));
                assertArrayEquals(PDF, Files.readAllBytes(Path.of(markdown.getString("path"))));
                ShareIntake.ack(activity, remaining.getString("id"), NOTEBOOK, new JSONArray().put(markdown.getString("path")));
                assertEquals("The restored launch must not recreate an acknowledged share", 0,
                    ShareIntake.take(activity, NOTEBOOK).length());
                activity.onNewIntent(textIntent());
                JSONArray next = ShareIntake.take(activity, NOTEBOOK);
                assertEquals(1, next.length());
                assertEquals(PROOF, next.getJSONObject(0).getString("text"));
                assertNotEquals(original.getJSONObject(0).getString("id"), next.getJSONObject(0).getString("id"));
                return;
            case "storage-unavailable":
                Files.delete(activity.files);
                Files.createFile(activity.files);
                activity.setIntent(textIntent());
                activity.onCreate(null);
                save(activity, savedState);
                Files.delete(activity.files);
                return;
            case "retry-launch":
                restore(activity, textIntent(), savedState);
                JSONArray retried = ShareIntake.take(activity, NOTEBOOK);
                assertEquals("A failed disk commit must not suppress the restored launch", 1, retried.length());
                assertEquals(PROOF, retried.getJSONObject(0).getString("text"));
                return;
            case "truncated-copy":
                activity.setIntent(fileIntent());
                activity.onCreate(null);
                save(activity, savedState);
                assertEquals(0, ShareIntake.take(activity, NOTEBOOK).length());
                try (var files = Files.list(activity.files.resolve("shared"))) {
                    assertEquals(0, files.count());
                }
                return;
            case "retry-copy":
                restore(activity, fileIntent(), savedState);
                JSONArray copies = ShareIntake.take(activity, NOTEBOOK);
                assertEquals(1, copies.length());
                assertPdf(copies.getJSONObject(0));
                return;
            default:
                throw new AssertionError(phase);
        }
    }

    private static File assertPdf(JSONObject share) throws Exception {
        JSONObject file = share.getJSONArray("files").getJSONObject(0);
        assertEquals("proof.pdf", file.getString("name"));
        assertEquals("application/pdf", file.getString("mime"));
        assertEquals(PDF.length, file.getLong("size"));
        File bytes = new File(file.getString("path"));
        assertArrayEquals(PDF, Files.readAllBytes(bytes.toPath()));
        return bytes;
    }

    private static void save(MainActivity activity, Path file) throws Exception {
        Bundle state = new Bundle();
        activity.onSaveInstanceState(state);
        try (ObjectOutputStream out = new ObjectOutputStream(Files.newOutputStream(file))) {
            out.writeObject(state);
        }
    }

    private static void restore(MainActivity activity, Intent launch, Path file) throws Exception {
        activity.setIntent(launch);
        try (ObjectInputStream in = new ObjectInputStream(Files.newInputStream(file))) {
            activity.onCreate((Bundle) in.readObject());
        }
    }

    private static Intent textIntent() {
        return new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, PROOF);
    }

    private static Intent fileIntent() {
        return new Intent(Intent.ACTION_SEND).setType("application/pdf")
            .putExtra(Intent.EXTRA_STREAM, Uri.parse("content://fixture/proof.pdf"));
    }

    private static Intent fileGroupIntent() {
        return new Intent(Intent.ACTION_SEND_MULTIPLE).setType("*/*").putExtra(Intent.EXTRA_STREAM, new ArrayList<>(
            List.of(Uri.parse("content://fixture/proof.pdf"), Uri.parse("content://fixture/lesson.md"))));
    }

    private static final class FixtureActivity extends MainActivity {
        final Path files;
        final Path cache;
        final boolean complete;

        FixtureActivity(Path root, boolean complete) throws Exception {
            files = Files.createDirectories(root.resolve("files"));
            cache = Files.createDirectories(root.resolve("cache"));
            this.complete = complete;
        }

        @Override public File getFilesDir() { return files.toFile(); }
        @Override public File getCacheDir() { return cache.toFile(); }
        @Override public ContentResolver getContentResolver() {
            return new ContentResolver() {
                @Override public String getType(Uri uri) { return uri.toString().endsWith(".md") ? "text/markdown" : "application/pdf"; }
                @Override public Cursor query(Uri uri, String[] columns, String selection, String[] args, String order) {
                    String path = uri.toString();
                    return new NativeDataReprosTest.Row(path.substring(path.lastIndexOf('/') + 1), (long) PDF.length);
                }
                @Override public InputStream openInputStream(Uri uri) {
                    return new ByteArrayInputStream(PDF, 0, complete ? PDF.length : 1);
                }
            };
        }
    }
}
