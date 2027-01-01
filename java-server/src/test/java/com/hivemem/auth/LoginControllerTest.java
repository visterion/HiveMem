package com.hivemem.auth;

import com.hivemem.auth.support.FixedTokenService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@WebMvcTest(controllers = LoginController.class)
@Import({LoginController.class, LoginRateLimiter.class, RateLimiter.class, SecurityProperties.class,
        LoginControllerTest.TestConfig.class})
class LoginControllerTest {

    @Autowired
    MockMvc mockMvc;

    @Autowired
    LoginRateLimiter rateLimiter;

    @BeforeEach
    void resetRateLimiter() {
        rateLimiter.clearAll();
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class TestConfig {
        @Bean
        @Primary
        TokenService tokenService() {
            return new FixedTokenService(token ->
                    "valid-token".equals(token)
                            ? Optional.of(new AuthPrincipal("alice", AuthRole.READER))
                            : "hook-token".equals(token)
                            ? Optional.of(new AuthPrincipal("hook", AuthRole.HOOK))
                            : Optional.empty());
        }

        // @WebMvcTest auto-detects every Filter bean in the app, including
        // com.hivemem.web.HumanAuthFilter — its constructor needs these even though this
        // test targets LoginController.
        @Bean
        HumanPrincipalResolver humanPrincipalResolver(TokenService tokenService) {
            return new SessionResolver(tokenService);
        }

        @Bean
        AccessProperties accessProperties() {
            return new AccessProperties();
        }
    }

    @Test
    void loginPageIsPublic() throws Exception {
        mockMvc.perform(get("/login"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.TEXT_HTML));
    }

    @Test
    void loginPageHasLabelledFieldAndAlertAndNeedsNoExternalFiles() throws Exception {
        String html = mockMvc.perform(get("/login"))
                .andReturn().getResponse().getContentAsString();

        assertThat(html)
                .contains("<html lang=\"de\">")
                .contains("<meta name=\"viewport\"")
                .contains("<form method=\"POST\" action=\"/login\">")
                .contains("<label for=\"i\"")
                .contains("<input type=\"password\" name=\"v\" id=\"i\" autocomplete=\"off\" autofocus")
                .contains("role=\"alert\"")
                .contains("navigator.language")
                .contains("new URLSearchParams(location.search).has('error')")
                .contains("prefers-reduced-motion")
                .doesNotContain("http://", "https://", "src=", "<link", "@import");
    }

    @Test
    void loginPageKeepsLocalNextAsEscapedHiddenField() throws Exception {
        String html = mockMvc.perform(get("/login").param("next", "/a?b=\"c"))
                .andReturn().getResponse().getContentAsString();

        assertThat(html).contains("<input type=\"hidden\" name=\"next\" value=\"/a?b=&quot;c\">");
    }

    @Test
    void loginPageDropsForeignNext() throws Exception {
        String html = mockMvc.perform(get("/login").param("next", "//example.com"))
                .andReturn().getResponse().getContentAsString();

        assertThat(html).doesNotContain("name=\"next\"");
    }

    @Test
    void hookTokenIsRefusedLikeAnInvalidToken() throws Exception {
        mockMvc.perform(post("/login")
                        .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                        .param("v", "hook-token"))
                .andExpect(status().is3xxRedirection())
                .andExpect(redirectedUrl("/login?error"))
                .andExpect(request().sessionAttributeDoesNotExist("hivemem.token"));
    }

    @Test
    void validTokenRedirectsToRootAndSetsSession() throws Exception {
        mockMvc.perform(post("/login")
                        .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                        .param("v", "valid-token"))
                .andExpect(status().is3xxRedirection())
                .andExpect(redirectedUrl("/"))
                .andExpect(request().sessionAttribute("hivemem.token", "valid-token"));
    }

    @Test
    void invalidTokenRedirectsToLoginError() throws Exception {
        mockMvc.perform(post("/login")
                        .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                        .param("v", "bad-token"))
                .andExpect(status().is3xxRedirection())
                .andExpect(redirectedUrl("/login?error"));
    }

    @Test
    void revokedTokenRedirectsToLoginError() throws Exception {
        mockMvc.perform(post("/login")
                        .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                        .param("v", "revoked"))
                .andExpect(status().is3xxRedirection())
                .andExpect(redirectedUrl("/login?error"));
    }

    @Test
    void blockedIpReturns429() throws Exception {
        for (int i = 0; i < 5; i++) {
            mockMvc.perform(post("/login")
                    .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                    .param("v", "bad"));
        }
        mockMvc.perform(post("/login")
                        .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                        .param("v", "valid-token"))
                .andExpect(status().isTooManyRequests());
    }

    @Test
    void logoutInvalidatesSession() throws Exception {
        MockHttpSession session = new MockHttpSession();
        session.setAttribute("hivemem.token", "valid-token");

        mockMvc.perform(post("/logout").session(session))
                .andExpect(status().is3xxRedirection())
                .andExpect(redirectedUrl("/login"));

        assertThat(session.isInvalid()).isTrue();
    }
}
