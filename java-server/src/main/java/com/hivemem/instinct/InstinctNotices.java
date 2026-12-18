package com.hivemem.instinct;

import com.hivemem.instinct.InstinctRepository.Notice;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

/**
 * Notices shown to the user once each, in the {@code systemMessage} of a hook answer: a rule learned,
 * scaled down or replaced, and the warning that capture is failing on a machine. Worded in
 * {@code notice-language} ({@code en} or {@code de}). Notices carry rule text by design; logs about
 * them carry counts only.
 */
@Component
@ConditionalOnProperty(name = "hivemem.instincts.enabled", havingValue = "true")
public class InstinctNotices {

    /** Consecutive failed prompts that raise the capture warning. */
    static final int FAILURES_BEFORE_WARNING = 5;
    /** Time without a successful classification, while prompts were eligible, that raises it too. */
    static final Duration SILENCE_BEFORE_WARNING = Duration.ofDays(3);

    private final InstinctRepository repository;
    private final InstinctProperties properties;

    public InstinctNotices(InstinctRepository repository, InstinctProperties properties) {
        this.repository = repository;
        this.properties = properties;
    }

    /**
     * Claims at most {@code max} pending notices and words them; the rest wait for a later answer. A
     * single read first; the claim statements run only when something is waiting.
     */
    public List<String> claim(int max) {
        InstinctRepository.PendingNotices pending = repository.pendingNotices();
        if (!pending.any()) {
            return List.of();
        }
        return repository.claimNotices(max, pending).stream().map(this::word).toList();
    }

    /**
     * The capture warning for a machine, from the health snapshot it sent: after
     * {@value #FAILURES_BEFORE_WARNING} failed prompts in a row (a prompt fails when any model call it
     * needed failed; a queued observation whose judge call fails again counts as one too), or when
     * nothing was classified for {@link #SILENCE_BEFORE_WARNING} while prompts were eligible.
     */
    public Optional<String> captureWarning(String machine, DigestRequest.Health health, OffsetDateTime now) {
        if (machine == null || machine.isBlank() || health == null) {
            return Optional.empty();
        }
        String name = InstinctFormatter.ruleText(machine);
        if (health.consecutiveFailures() >= FAILURES_BEFORE_WARNING) {
            String error = health.lastError() == null ? "unknown" : health.lastError();
            return Optional.of(captureLine(name, health.failingSince(), error));
        }
        if (health.lastOkAt() != null && health.eligibleSinceOk() >= 1
                && health.lastOkAt().isBefore(now.minus(SILENCE_BEFORE_WARNING))) {
            return Optional.of(captureLine(name, health.lastOkAt(), "no_classification"));
        }
        return Optional.empty();
    }

    private String captureLine(String machine, OffsetDateTime since, String error) {
        // The date is the client's own calendar day: the offset it sent decides it.
        String date = since == null ? null : since.toLocalDate().toString();
        if (german()) {
            return "HiveMem-Erfassung schlägt auf " + machine + " fehl" + (date == null ? "" : " seit " + date)
                    + ": " + error;
        }
        return "HiveMem capture is failing on " + machine + (date == null ? "" : " since " + date) + ": " + error;
    }

    private String word(Notice n) {
        String action = InstinctFormatter.ruleText(n.action());
        boolean de = german();
        return switch (n.kind()) {
            case LEARNED -> {
                String quote = InstinctFormatter.ruleText(n.quote());
                // A statement stored without a quote is named by its trigger, not shown as a quote.
                String said = quote.isEmpty() ? InstinctFormatter.ruleText(n.trigger()) : "\"" + quote + "\"";
                yield (de ? "HiveMem hat gelernt: " : "HiveMem learned: ") + said + " → " + action;
            }
            case SCALED_DOWN -> (de
                    ? "HiveMem hat herabgestuft: " + action + " (du hast sie angezweifelt)"
                    : "HiveMem scaled down: " + action + " (you questioned it)") + importSuffix(n, de);
            case REPLACED -> (de ? "HiveMem hat ersetzt: " : "HiveMem replaced: ") + action + " → "
                    + InstinctFormatter.ruleText(n.replacementAction()) + importSuffix(n, de);
        };
    }

    /** An imported rule's file keeps steering Claude; the user is told where it still is. */
    private static String importSuffix(Notice n, boolean de) {
        if (!"import".equals(n.source()) || n.sourceRef() == null || n.sourceRef().isBlank()) {
            return "";
        }
        String file = InstinctFormatter.ruleText(n.sourceRef());
        return de ? " — steht weiter in der Auto-Memory-Datei " + file : " — still in auto-memory file " + file;
    }

    private boolean german() {
        return "de".equalsIgnoreCase(properties.getNoticeLanguage());
    }
}
