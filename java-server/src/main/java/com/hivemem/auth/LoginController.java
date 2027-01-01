package com.hivemem.auth;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseBody;
import org.springframework.web.util.HtmlUtils;

import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Optional;

/**
 * Legacy token-in-a-password-field login. Only active when Cloudflare Access is disabled
 * (the default) — in Access mode, {@link GoneController} takes over {@code /login} and
 * {@code /logout} so the legacy session login can't be used as a back door next to Access.
 */
@ConditionalOnProperty(name = "hivemem.access.enabled", havingValue = "false", matchIfMissing = true)
@Controller
public class LoginController {

    public static final String SESSION_TOKEN_KEY = "hivemem.token";

    // Self-contained on purpose: no external files or fonts. German is the text without JavaScript.
    private static final String LOGIN_HTML_HEAD = """
            <!DOCTYPE html>
            <html lang="de">
            <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
            <meta name="theme-color" content="#070C29">
            <title>Anmelden</title>
            <style>
            html{background:#070C29;color-scheme:dark}
            *{margin:0;padding:0;box-sizing:border-box}
            body{min-height:100vh;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:24px 16px;
            color:#EFE7DA;font:400 16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
            background:radial-gradient(70% 62% at 96% 108%,rgba(255,128,10,.24),transparent),radial-gradient(72% 74% at 54% 26%,rgba(20,44,160,.46),transparent),radial-gradient(130% 120% at 50% 40%,transparent 50%,rgba(2,4,18,.7)),#070C29}
            main{width:100%;max-width:360px;display:flex;flex-direction:column;align-items:center;gap:16px;padding:32px 24px;text-align:center;
            border:1px solid rgba(239,231,218,.14);border-top-color:rgba(255,158,13,.28);border-radius:22px;
            background:linear-gradient(160deg,#18256A,#0C133C 60%,#0A1033);box-shadow:0 24px 60px -24px rgba(2,4,18,.85)}
            svg{width:88px;height:101px;flex:none;filter:drop-shadow(0 0 18px rgba(255,158,13,.5))}
            h1{font-size:22px;font-weight:600}
            form{align-self:stretch;display:flex;flex-direction:column;gap:12px;text-align:left}
            label{font-size:14px;color:#B9BCD3;padding:0 4px}
            input,button{width:100%;min-height:48px;border-radius:999px;font:inherit}
            input{padding:0 18px;border:1px solid #7883B8;background:#0B1238;color:#EFE7DA}
            input:focus{border-color:#FF9E0D;outline:2px solid #FF9E0D;outline-offset:1px}
            input[aria-invalid]{border-color:#FF9A9C}
            button{border:1px solid transparent;cursor:pointer;font-weight:600;color:#1C0F00;background:linear-gradient(100deg,#FFBE4D,#FF8A00)}
            button:focus-visible{outline:2px solid #EFE7DA;outline-offset:2px}
            [role=alert]{font-size:14px;color:#FF9A9C;text-align:center}
            [role=alert]:empty{margin-top:-12px}
            @keyframes shake{0%,100%{transform:translateX(0)}20%,60%{transform:translateX(-8px)}40%,80%{transform:translateX(8px)}}
            .err{animation:shake .4s ease}
            @media (prefers-reduced-motion:reduce){.err{animation:none}}
            @media (max-height:480px){body{padding-top:8px;padding-bottom:8px}main,form{gap:6px}main{padding-top:12px;padding-bottom:12px}svg{width:44px;height:50px}[role=alert]:empty{margin-top:-6px}}
            </style>
            </head>
            <body>
            <main>
            <svg viewBox="96 72 320 368" aria-hidden="true" focusable="false">
            <defs>
            <linearGradient id="rim" x1="0" y1="0" x2=".18" y2="1"><stop offset="0" stop-color="#FFE3AE"/><stop offset=".45" stop-color="#FF9E0D"/><stop offset="1" stop-color="#9A5200"/></linearGradient>
            <linearGradient id="honey" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#A83A00"/><stop offset=".55" stop-color="#FF9E0D"/><stop offset="1" stop-color="#FFE3AE"/></linearGradient>
            </defs>
            <path d="M256 80 408 168V344L256 432 104 344V168Z" fill="url(#rim)" stroke="url(#rim)" stroke-width="16" stroke-linejoin="round"/>
            <path d="M256 124 370 190V322L256 388 142 322V190Z" fill="url(#honey)" stroke="url(#honey)" stroke-width="10" stroke-linejoin="round"/>
            </svg>
            <h1 data-en="Sign in">Anmelden</h1>
            <form method="POST" action="/login">
            """;

    private static final String LOGIN_HTML_TAIL = """
            <label for="i" data-en="Access token">Zugangstoken</label>
            <input type="password" name="v" id="i" autocomplete="off" autofocus aria-describedby="e">
            <p id="e" role="alert"></p>
            <button type="submit" data-en="Sign in">Anmelden</button>
            </form>
            </main>
            <script>
            var en = !/^de\\b/i.test(navigator.language || 'de');
            if (en) {
              document.documentElement.lang = 'en';
              document.title = 'Sign in';
              document.querySelectorAll('[data-en]').forEach(function (el) { el.textContent = el.dataset.en });
            }
            if (new URLSearchParams(location.search).has('error')) {
              var i = document.getElementById('i');
              i.setAttribute('aria-invalid', 'true');
              i.className = 'err';
              i.addEventListener('animationend', function () { i.className = '' });
              document.getElementById('e').textContent = en
                ? 'Sign-in failed. Please check the token.'
                : 'Anmeldung fehlgeschlagen. Bitte Token prüfen.';
            }
            </script>
            </body>
            </html>
            """;

    private final TokenService tokenService;
    private final LoginRateLimiter rateLimiter;
    private final SecurityProperties securityProperties;

    public LoginController(TokenService tokenService, LoginRateLimiter rateLimiter,
                           SecurityProperties securityProperties) {
        this.tokenService = tokenService;
        this.rateLimiter = rateLimiter;
        this.securityProperties = securityProperties;
    }

    @GetMapping("/login")
    @ResponseBody
    public ResponseEntity<String> loginPage(
            @RequestParam(value = "next", required = false) String next) {
        String safe = safeLocalPath(next);
        String hidden = safe == null ? ""
                : "<input type=\"hidden\" name=\"next\" value=\"" + HtmlUtils.htmlEscape(safe) + "\">\n";
        return ResponseEntity.ok()
                .contentType(MediaType.TEXT_HTML)
                .body(LOGIN_HTML_HEAD + hidden + LOGIN_HTML_TAIL);
    }

    @PostMapping("/login")
    public Object handleLogin(
            @RequestParam("v") String token,
            @RequestParam(value = "next", required = false) String next,
            HttpServletRequest request,
            HttpServletResponse response) throws Exception {
        // Bucket on the same key AuthFilter uses (real TCP peer, or the Cloudflare-injected
        // CF-Connecting-IP when trusted-proxy is on): with forward-headers-strategy=framework
        // getRemoteAddr() reflects the client-supplied X-Forwarded-For, which an attacker
        // can rotate to evade the lockout, and behind the Cloudflare Tunnel the TCP peer is
        // loopback for every external request unless we key on CF-Connecting-IP instead.
        String ip = AuthFilter.rateLimitKey(request, securityProperties);
        if (rateLimiter.isBlocked(ip)) {
            response.setStatus(429);
            return null;
        }
        String safe = safeLocalPath(next);
        Optional<AuthPrincipal> principal = tokenService.validateToken(token);
        // A hook token is for /hooks only: it never opens a web session. Treated exactly like
        // an invalid token (same response, same rate-limit accounting).
        if (principal.isEmpty() || principal.get().role() == AuthRole.HOOK) {
            rateLimiter.recordFailure(ip);
            if (safe != null) {
                return "redirect:/login?error&next="
                        + URLEncoder.encode(safe, StandardCharsets.UTF_8);
            }
            return "redirect:/login?error";
        }
        rateLimiter.clearFailures(ip);
        HttpSession session = request.getSession(true);
        session.setAttribute(SESSION_TOKEN_KEY, token);
        if (safe != null) {
            try {
                return ResponseEntity.status(302).location(URI.create(safe)).build();
            } catch (IllegalArgumentException e) {
                return "redirect:/";
            }
        }
        return "redirect:/";
    }

    /**
     * Restrict post-login redirect targets to site-relative paths, blocking open redirects
     * (absolute URLs, protocol-relative {@code //host}, and the {@code /\} backslash trick).
     */
    private static String safeLocalPath(String next) {
        if (next == null || next.isEmpty()) return null;
        if (!next.startsWith("/")) return null;                 // must be site-relative
        if (next.startsWith("//") || next.startsWith("/\\")) return null; // protocol-relative / backslash trick
        return next;
    }

    @PostMapping("/logout")
    public String logout(HttpServletRequest request) {
        HttpSession session = request.getSession(false);
        if (session != null) session.invalidate();
        return "redirect:/login";
    }
}
