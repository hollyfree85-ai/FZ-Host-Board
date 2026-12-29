package com.fz.restaurant.sms;

import java.util.Arrays;
import java.util.Locale;

/** No numbers or message content in the durable send journal. */
final class SmsRules {
    static final long TIMEOUT_MS = 180_000L;

    static boolean validId(String id) {
        return id != null && id.matches("[0-9a-f]{64}");
    }
    static String pending(int count) {
        if (count < 1 || count > 255) throw new IllegalArgumentException();
        char[] data = new char[count];
        Arrays.fill(data, '.');
        return new String(data);
    }
    static String part(String state, int index, boolean ok) {
        if (index < 0 || index >= state.length() || state.charAt(index) != '.') return state;
        char[] data = state.toCharArray();
        data[index] = ok ? 'S' : 'F';
        return new String(data);
    }
    static String status(String state, long elapsed) {
        if (state.isEmpty() || !state.matches("[SF.]+")) return "uncertain";
        if (state.indexOf('.') >= 0) return elapsed >= TIMEOUT_MS ? "uncertain" : "";
        if (state.indexOf('F') < 0) return "sent";
        return state.indexOf('S') < 0 ? "failed" : "uncertain";
    }
    static String reply(String body, boolean trial, boolean allowed, boolean stopOnly) {
        if (body == null || body.length() > 3000 || body.trim().isEmpty()) return null;
        if (trial && !body.trim().matches("(?i)(CONFIRM|NEARBY|STOP|STOPALL|UNSUBSCRIBE|END|QUIT|CANCEL SMS)[.!]?")) return null;
        String normalized = body.trim().toUpperCase(Locale.US).replaceAll("[.!]+$", "");
        boolean stop = normalized.matches("STOP|STOPALL|UNSUBSCRIBE|END|QUIT|CANCEL SMS");
        return allowed || (stopOnly && stop) ? (trial ? normalized : body) : null;
    }
}
