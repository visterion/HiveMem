package com.hivemem.instinct;

import com.hivemem.auth.AuthFilter;
import com.hivemem.auth.AuthPrincipal;
import com.hivemem.auth.AuthRole;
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

    public InstinctHooksController(InstinctService service) {
        this.service = service;
    }

    /** Stores one observation. A refusal is still HTTP 200 with {@code accepted=false}. */
    @PostMapping("/observe")
    public ObserveResult observe(@RequestBody ObserveRequest body, HttpServletRequest request) {
        AuthPrincipal principal = principal(request);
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
        if (body.text().length() > InstinctService.MAX_TRIGGER) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "text is too long");
        }
        List<NearbyItem> items = service.nearby(body.text());
        log.info("instinct nearby textLen={} items={}", body.text().length(), items.size());
        return Map.of("items", items);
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
