package io.github.mymayankyadav.lemma;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.function.Consumer;

/**
 * AW2 (v7 UX audit r3, Owner decision E14): the rules for a file the web layer hands to Android's share sheet. Pure, so
 * it is unit-tested. The file is written under the app's cache ({@code cache/exports/}, shared through the existing
 * FileProvider) and only the newest export is kept there.
 */
final class Exports {
    static final String DIR = "exports";
    static final String FALLBACK_NAME = "lemma-backup.json";
    static final int MAX_NAME = 96;

    private Exports() {}

    /** Each share has a fresh URI, even if a platform grant could not be revoked. */
    static File newFile(File directory, String name) throws IOException {
        if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("No export folder");
        File share = new File(directory, UUID.randomUUID().toString());
        // Never reuse an existing directory, even in the event of a UUID collision.
        if (!share.mkdir()) throw new IOException("Could not create a fresh export folder");
        return new File(share, safeName(name));
    }

    /** The share intent can only use the file after the declared byte count has arrived. */
    static final class Draft {
        final String id;
        final String mime;
        private final File file;
        private final long expectedBytes;

        Draft(File directory, String id, String name, String mime, long expectedBytes) throws IOException {
            if (id == null || id.isEmpty() || expectedBytes <= 0) throw new IOException("Invalid export");
            this.id = id;
            this.mime = mime(mime);
            this.expectedBytes = expectedBytes;
            file = newFile(directory, name);
            if (!file.createNewFile()) throw new IOException("Could not prepare the export file");
        }

        void append(String text) throws IOException {
            if (text == null || !file.isFile()) throw new IOException("Export file is unavailable");
            byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
            if (bytes.length > expectedBytes - file.length()) throw new IOException("Export exceeds its expected size");
            try (FileOutputStream out = new FileOutputStream(file, true)) {
                out.write(bytes);
            }
        }

        File complete() throws IOException {
            if (!file.isFile() || file.length() != expectedBytes) throw new IOException("Export is incomplete");
            return file;
        }
    }

    /** Revoke each grant and independently remove its bytes, including legacy flat exports. */
    static boolean clearCache(File directory, Consumer<File> revoke) {
        if (!directory.exists()) return true;
        File[] files = directory.listFiles();
        if (files == null) return false;
        boolean cleared = true;
        for (File file : files) {
            if (file.isDirectory()) {
                if (!clearCache(file, revoke)) cleared = false;
            } else {
                try {revoke.accept(file);} catch (RuntimeException error) {cleared = false;}
            }
            try {
                if (!file.delete() && file.exists()) cleared = false;
            } catch (RuntimeException error) {
                cleared = false;
            }
        }
        return cleared;
    }

    /** A plain file name: letters, digits, '.', '-' and '_' only, never a path or a hidden file, at most 96 characters. */
    static String safeName(String name) {
        if (name == null) return FALLBACK_NAME;
        String plain = name.replaceAll("[^A-Za-z0-9._-]", "-").replaceAll("^[.-]+", "");
        if (plain.length() > MAX_NAME) plain = plain.substring(0, MAX_NAME);
        if (plain.isEmpty() || plain.matches("[.-]*")) return FALLBACK_NAME;
        return plain;
    }

    /** Only the types a Lemma export uses; anything else is sent as JSON, the backup's own type. */
    static String mime(String mime) {
        if ("application/json".equals(mime) || "text/plain".equals(mime) || "text/markdown".equals(mime) || "text/csv".equals(mime) || "text/html".equals(mime)) return mime;
        return "application/json";
    }
}
