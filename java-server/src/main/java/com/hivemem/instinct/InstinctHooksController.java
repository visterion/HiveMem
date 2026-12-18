package com.hivemem.instinct;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.hivemem.auth.AuthFilter;
import com.hivemem.auth.AuthPrincipal;
import com.hivemem.auth.AuthRole;
import com.hivemem.hooks.HookContextResponse;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * Instinct endpoints of hook clients. {@code /hooks} is bearer-authenticated by {@code AuthFilter};
 * here only the hook and admin roles pass.
 */
@RestController
@RequestMapping("/hooks/instincts")
@ConditionalOnProperty(name = "hivemem.instincts.enabled", havingValue = "true")
public class InstinctHooksController {

    private static final Logger log = LoggerFactory.getLogger(InstinctHooksController.class);
    private static final String BEARER_PREFIX = "Bearer ";

    private final InstinctService service;
    private final InstinctInjector injector;

    public InstinctHooksController(InstinctService service, InstinctInjector injector) {
        this.service = service;
        this.injector = injector;
    }

    /**
     * The session-start answer: {@code hookSpecificOutput} with the digest block, plus
     * {@code systemMessage} and {@code sessionRules} when they have content.
     */
    public record DigestResponse(
            @JsonProperty("hookSpecificOutput") HookContextResponse.HookSpecificOutput hookSpecificOutput,
            @JsonProperty("systemMessage") @JsonInclude(JsonInclude.Include.NON_EMPTY) String systemMessage,
            @JsonProperty("sessionRules") @JsonInclude(JsonInclude.Include.NON_EMPTY)
            List<InstinctInjector.SessionRule> sessionRules) {
    }

    private static final DigestRequest EMPTY_DIGEST_REQUEST =
            new DigestRequest(null, null, null, null, null, null, null);

    /**
     * Stores one observation. A refusal is still HTTP 200 with {@code accepted=false}. Only an admin
     * may import: an import creates rules past the daily cap and without a notice, which the token on
     * every hook client must not be able to do. Like every role check this one answers 403 and comes
     * before any look at the request's other fields.
     */
    @PostMapping("/observe")
    public ObserveResult observe(@RequestBody ObserveRequest body, HttpServletRequest request) {
        AuthPrincipal principal = principal(request);
        if (InstinctService.SOURCE_IMPORT.equals(body.source()) && principal.role() != AuthRole.ADMIN) {
            log.info("instinct observe refused: import needs the admin role");
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        }
        return service.observe(principal, body, bearerToken(request));
    }

    /** The stored rules nearest to the given trigger text, most similar first. */
    @PostMapping("/nearby")
    public Map<String, List<NearbyItem>> nearby(@RequestBody NearbyRequest body, HttpServletRequest request) {
        principal(request);
        if (body == null || body.text() == null || body.text().isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "text is required");
        }
        // The text is a trigger: refuse what observe would refuse, before any embedding call.
        if (InstinctService.len(body.text()) > InstinctService.MAX_TRIGGER) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "text is too long");
        }
        List<NearbyItem> items = service.nearby(body.text());
        log.info("instinct nearby textLen={} items={}", InstinctService.len(body.text()), items.size());
        return Map.of("items", items);
    }

    /** The digest of standing rules, notices and the capture warning for a starting session. */
    @PostMapping("/digest")
    public DigestResponse digest(@RequestBody(required = false) DigestRequest body, HttpServletRequest request) {
        principal(request);
        InstinctInjector.InstinctContext context = injector.forDigest(body == null ? EMPTY_DIGEST_REQUEST : body);
        return new DigestResponse(new HookContextResponse.HookSpecificOutput("SessionStart", context.block()),
                context.systemMessage(), context.sessionRules());
    }

    private static AuthPrincipal principal(HttpServletRequest request) {
        Object attribute = request.getAttribute(AuthFilter.PRINCIPAL_ATTRIBUTE);
        if (!(attribute instanceof AuthPrincipal principal)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        if (principal.role() != AuthRole.HOOK && principal.role() != AuthRole.ADMIN) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        }
        return principal;
    }

    private static String bearerToken(HttpServletRequest request) {
        String header = request.getHeader(HttpHeaders.AUTHORIZATION);
        if (header == null || header.length() < BEARER_PREFIX.length()
                || !header.regionMatches(true, 0, BEARER_PREFIX, 0, BEARER_PREFIX.length())) {
            return null;
        }
        return header.substring(BEARER_PREFIX.length()).trim();
    }
}
