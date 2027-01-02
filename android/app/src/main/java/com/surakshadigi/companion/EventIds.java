package com.surakshadigi.companion;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/** Stable IDs for queued events: the same SMS always gets the same ID, so retries can be de-duplicated. */
final class EventIds {
    private EventIds() {}

    static String transaction(String sender, String message, long receivedAt) {
        return sha256(trim(sender) + "|" + receivedAt + "|" + collapse(message));
    }

    /**
     * The analysis path does not upload the sender. The per-install salt stays on the phone,
     * so the server cannot recover the sender by guessing phone numbers against this hash.
     */
    static String analysis(String installSalt, String sender, String redactedMessage, long receivedAt) {
        return sha256(installSalt + "|" + trim(sender) + "|" + receivedAt + "|" + collapse(redactedMessage));
    }

    private static String trim(String value) {
        return value == null ? "" : value.trim();
    }

    private static String collapse(String value) {
        return trim(value).replaceAll("\\s+", " ");
    }

    private static String sha256(String source) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(source.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(digest.length * 2);
            for (byte b : digest) hex.append(String.format("%02x", b & 0xff));
            return hex.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 not available", e);
        }
    }
}
