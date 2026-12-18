package com.hivemem.instinct;

import java.util.List;
import java.util.regex.Pattern;

/**
 * Value-shaped secret patterns. Each one is anchored at word boundaries and needs the shape of a
 * real credential, so a rule that merely talks about bearer headers, risk assessment or a password
 * manager passes intact.
 */
public final class SecretPatterns {

    private static final String REDACTED = "[redacted]";
    private static final String TOKEN_CHARS = "[A-Za-z0-9._~+/=-]";

    private static final List<Pattern> PATTERNS = List.of(
            Pattern.compile("(?s)-----BEGIN ([A-Z0-9 ]+)-----.*?(?:-----END \\1-----|\\z)"),
            Pattern.compile("\\bgh" + "p_[A-Za-z0-9]{36}\\b"),
            Pattern.compile("\\bAK" + "IA[0-9A-Z]{16}\\b"),
            Pattern.compile("\\bsk-[A-Za-z0-9_-]{40,}"),
            Pattern.compile("\\beyJ[A-Za-z0-9_-]{5,}\\.[A-Za-z0-9_-]{5,}\\.[A-Za-z0-9_-]{5,}"),
            Pattern.compile("\\b[a-z][a-z0-9+.-]*://[^\\s:/@]+:[^\\s@/]+@"),
            Pattern.compile("(?i)\\bbearer\\s+" + TOKEN_CHARS + "{20,}"),
            Pattern.compile("(?i)(?<![a-z0-9])(?:[a-z0-9]+[_-])*(?:api[_-]?key|access[_-]?key|secret|token|password|passwd|pwd)\\s*[=:]\\s*[\"']?"
                    + "(?=" + TOKEN_CHARS + "*\\d)" + TOKEN_CHARS + "{12,}"));

    private SecretPatterns() {
    }

    public static boolean containsSecret(String text) {
        if (text == null || text.isEmpty()) {
            return false;
        }
        for (Pattern p : PATTERNS) {
            if (p.matcher(text).find()) {
                return true;
            }
        }
        return false;
    }

    /** Replaces every match with a fixed placeholder. */
    public static String scrub(String text) {
        if (text == null || text.isEmpty()) {
            return text;
        }
        String out = text;
        for (Pattern p : PATTERNS) {
            out = p.matcher(out).replaceAll(REDACTED);
        }
        return out;
    }
}
