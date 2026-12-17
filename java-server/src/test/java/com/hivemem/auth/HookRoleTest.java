package com.hivemem.auth;

import com.hivemem.auth.support.FixedTokenService;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * A {@code hook} token reaches paths under {@code /hooks} and nothing else, and sees no MCP
 * tool. Runs the real {@link AuthFilter}.
 */
class HookRoleTest {

    private static final AuthPrincipal HOOK = new AuthPrincipal("h", AuthRole.HOOK);

    private static AuthFilter filter() {
        TokenService tokenService = new FixedTokenService(token ->
                "hook-token".equals(token) ? Optional.of(HOOK) : Optional.empty());
        return new AuthFilter(Optional.of(tokenService), new RateLimiter(), Optional.empty(),
                Optional.empty(), new SecurityProperties());
    }

    private static MockHttpServletResponse call(String path, MockFilterChain chain) throws Exception {
        MockHttpServletRequest req = new MockHttpServletRequest("POST", path);
        req.addHeader("Authorization", "Bearer hook-token");
        MockHttpServletResponse res = new MockHttpServletResponse();
        filter().doFilterInternal(req, res, chain);
        return res;
    }

    @Test
    void hookTokenReachesHooks() throws Exception {
        MockFilterChain chain = new MockFilterChain();
        MockHttpServletResponse res = call("/hooks/context", chain);

        assertThat(res.getStatus()).isEqualTo(200);
        assertThat(chain.getRequest()).isNotNull();
        assertThat(chain.getRequest().getAttribute(AuthFilter.PRINCIPAL_ATTRIBUTE)).isEqualTo(HOOK);
    }

    @Test
    void hookTokenIsRefusedOnMcp() throws Exception {
        MockFilterChain chain = new MockFilterChain();
        MockHttpServletResponse res = call("/mcp", chain);

        assertThat(res.getStatus()).isEqualTo(403);
        assertThat(chain.getRequest()).isNull();
    }

    @Test
    void hookTokenIsRefusedOnOtherPaths() throws Exception {
        for (String path : new String[] {"/sync/ops", "/admin/tokens", "/hooksfoo"}) {
            MockFilterChain chain = new MockFilterChain();
            MockHttpServletResponse res = call(path, chain);

            assertThat(res.getStatus()).as(path).isEqualTo(403);
            assertThat(chain.getRequest()).as(path).isNull();
        }
    }

    @Test
    void hookRoleHasNoTools() {
        assertThat(new ToolPermissionService().allowedTools(AuthRole.HOOK)).isEmpty();
    }

    @Test
    void oauthBackingHookRoleThrows() {
        assertThatThrownBy(() -> AuthFilter.effectiveOauthRole(AuthRole.HOOK, "read"))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> AuthFilter.effectiveOauthRole(AuthRole.HOOK, "write"))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void sessionHoldingAHookTokenResolvesNoPrincipal() {
        SessionResolver resolver = new SessionResolver(new FixedTokenService(token ->
                "hook-token".equals(token) ? Optional.of(HOOK) : Optional.empty()));
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.getSession(true).setAttribute(LoginController.SESSION_TOKEN_KEY, "hook-token");

        assertThat(resolver.resolve(req)).isEmpty();
    }
}
