package com.hivemem.instinct;

import java.util.List;
import java.util.regex.Pattern;

/**
 * Value-shaped secret patterns. Each one is anchored at word boundaries and needs the shape of a
 * real credential, so a rule that merely talks about bearer headers, risk assessment or a password
 * manager passes intact.
 *
 * <p>Every repetition that has to be matched before a value, and the repeated group above all, is
 * bounded, so that a long text neither overflows the stack nor is scanned again from each position.
 * Only the runs of single characters that make up a value itself are open-ended, so that a long value
 * is replaced in full. The hook client holds the same patterns.
 */
public final class SecretPatterns {

    private static final String REDACTED = "[redacted]";
    private static final String TOKEN_CHARS = "[A-Za-z0-9._~+/=-]";
    /** A quote as it stands in JSON or code, and as it stands in JSON inside a string. */
    private static final String QUOTE = "\\\\{0,4}[\"']?";

    private static final List<Pattern> PATTERNS = List.of(
            Pattern.compile("(?s)-----BEGIN ([A-Z0-9 ]{1,64})-----.*?(?:-----END \\1-----|\\z)"),
            // GitHub: classic, OAuth, user, server and refresh tokens, then fine-grained ones.
            Pattern.compile("\\bgh" + "[opsur]_[A-Za-z0-9]{36,}"),
            Pattern.compile("\\bgithub" + "_pat_[A-Za-z0-9_]{40,}"),
            Pattern.compile("\\bxox" + "[abeoprs]-[0-9][A-Za-z0-9-]{19,}"),
            Pattern.compile("\\bAK" + "IA[0-9A-Z]{16}\\b"),
            Pattern.compile("\\bsk-[A-Za-z0-9_-]{40,}"),
            Pattern.compile("\\beyJ[A-Za-z0-9_-]{5,}\\.[A-Za-z0-9_-]{5,}\\.[A-Za-z0-9_-]{5,}"),
            Pattern.compile("\\b[a-z][a-z0-9+.-]{0,31}://[^\\s:/@]+:[^\\s@/]+@"),
            Pattern.compile("(?i)\\bbearer\\s{1,16}" + TOKEN_CHARS + "{20,}"),
            // key=value, key: value, key => value, the key and the value quoted or not.
            Pattern.compile("(?i)(?<![a-z0-9])(?:[a-z0-9]{1,64}[_-]){0,8}"
                    + "(?:api[_-]?key|access[_-]?key|secret|token|password|passwd|pwd)"
                    + QUOTE + "\\s{0,16}[=:]>?\\s{0,16}" + QUOTE
                    + "(?=" + TOKEN_CHARS + "{0,1000}\\d)" + TOKEN_CHARS + "{12,}"));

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
