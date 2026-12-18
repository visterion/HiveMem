package com.hivemem.instinct;

import java.util.ArrayList;
import java.util.List;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

/**
 * Writes the two blocks that carry instincts into a hook answer: the relevance block appended to
 * {@code additionalContext} of a prompt, and the digest shown at session start.
 */
@Component
@ConditionalOnProperty(name = "hivemem.instincts.enabled", havingValue = "true")
public class InstinctFormatter {

    /** The digest block and the instincts it lists, in order. */
    public record Digest(String block, List<Instinct> listed) {
    }

    /** The rule lines of one digest together stay within this many characters. */
    static final int DIGEST_MAX_CHARS = 1200;

    private static final String ELLIPSIS = "…";
    private static final String RELEVANCE_OPEN = "<hivemem_instincts>\n"
            + "Rules the user gave in earlier sessions. Apply one when its situation fits.\n";
    private static final String RELEVANCE_CLOSE = "</hivemem_instincts>";
    private static final String DIGEST_OPEN = "<hivemem_instincts_digest>\n"
            + "Standing rules from the user for this project:\n";
    private static final String DIGEST_CLOSE = "</hivemem_instincts_digest>";

    private final InstinctProperties properties;

    public InstinctFormatter(InstinctProperties properties) {
        this.properties = properties;
    }

    /** One {@code - When <trigger>: <action>} line per instinct, each followed by its reason if it has one. */
    public String relevanceBlock(List<Instinct> instincts) {
        if (instincts.isEmpty()) {
            return "";
        }
        StringBuilder sb = new StringBuilder(RELEVANCE_OPEN);
        for (Instinct i : instincts) {
            sb.append("- ").append(withWhen(ruleText(i.triggerText()))).append(": ")
                    .append(ruleText(i.actionText())).append('\n');
            String why = ruleText(i.why());
            if (!why.isEmpty()) {
                sb.append("  Why: ").append(why).append('\n');
            }
        }
        return sb.append(RELEVANCE_CLOSE).toString();
    }

    /**
     * {@code - <action> (<trigger with a lower-case first letter>)}. The action is never cut; the
     * trigger is cut with an ellipsis so that the line stays within {@code digest-line-max-chars}, and
     * left out when not even one character of it fits.
     */
    public String digestLine(Instinct instinct) {
        String head = "- " + ruleText(instinct.actionText());
        String trigger = lowerFirst(ruleText(instinct.triggerText()));
        if (trigger.isEmpty()) {
            return head;
        }
        int max = properties.getDigestLineMaxChars();
        String full = head + " (" + trigger + ")";
        if (full.length() <= max) {
            return full;
        }
        int room = max - head.length() - " ()".length() - ELLIPSIS.length();
        if (room < 1) {
            return head;
        }
        String cut = cutAt(trigger, room).stripTrailing();
        return cut.isEmpty() ? head : head + " (" + cut + ELLIPSIS + ")";
    }

    /**
     * Up to {@code digest-size} lines in the given order. A line that would take the lines past
     * {@value #DIGEST_MAX_CHARS} characters in total is left out and the next one is tried.
     */
    public Digest digest(List<Instinct> ranked) {
        List<Instinct> listed = new ArrayList<>();
        List<String> lines = new ArrayList<>();
        int total = 0;
        for (Instinct instinct : ranked) {
            if (lines.size() >= properties.getDigestSize()) {
                break;
            }
            String line = digestLine(instinct);
            if (total + line.length() > DIGEST_MAX_CHARS) {
                continue;
            }
            total += line.length();
            lines.add(line);
            listed.add(instinct);
        }
        if (lines.isEmpty()) {
            return new Digest("", List.of());
        }
        String block = DIGEST_OPEN + String.join("\n", lines) + "\n" + DIGEST_CLOSE;
        return new Digest(block, List.copyOf(listed));
    }

    /**
     * A stored text as it may stand in a block or a notice: on one line, with every {@code <} written
     * as {@code &lt;}. Without a {@code <} no text can close the block around it or open another tag.
     */
    static String ruleText(String text) {
        return oneLine(text).replace("<", "&lt;");
    }

    /** Collapses every run of whitespace, line breaks included, into one space. */
    static String oneLine(String text) {
        return text == null ? "" : text.strip().replaceAll("\\s+", " ");
    }

    private static String withWhen(String trigger) {
        if (trigger.regionMatches(true, 0, "when", 0, 4)) {
            return Character.toUpperCase(trigger.charAt(0)) + trigger.substring(1);
        }
        return "When " + trigger;
    }

    private static String lowerFirst(String text) {
        if (text.isEmpty()) {
            return text;
        }
        int first = text.codePointAt(0);
        return new StringBuilder().appendCodePoint(Character.toLowerCase(first))
                .append(text.substring(Character.charCount(first))).toString();
    }

    /** The first {@code length} characters, one fewer when the cut would split a surrogate pair. */
    private static String cutAt(String text, int length) {
        int end = Math.min(length, text.length());
        if (end > 0 && end < text.length() && Character.isHighSurrogate(text.charAt(end - 1))) {
            end--;
        }
        return text.substring(0, end);
    }
}
