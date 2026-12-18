package com.hivemem.attachment;

import com.hivemem.auth.AuthFilter;
import com.hivemem.auth.AuthPrincipal;
import com.hivemem.auth.AuthRole;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.server.ResponseStatusException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class AttachmentRequireAuthTest {

    private static final AuthPrincipal HOOK = new AuthPrincipal("h", AuthRole.HOOK);

    @Test
    void attachmentRequireAuthRefusesHookForEveryMinimum() {
        for (AuthRole min : new AuthRole[] {AuthRole.READER, AuthRole.WRITER, AuthRole.ADMIN}) {
            MockHttpServletRequest req = new MockHttpServletRequest();
            req.setAttribute(AuthFilter.PRINCIPAL_ATTRIBUTE, HOOK);
            assertThatThrownBy(() -> AttachmentController.requireAuth(req, min))
                    .as(min.name())
                    .isInstanceOfSatisfying(ResponseStatusException.class,
                            e -> assertThat(e.getStatusCode().value()).isEqualTo(403));
        }
    }

    @Test
    void attachmentRequireAuthKeepsTheRoleLadder() {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setAttribute(AuthFilter.PRINCIPAL_ATTRIBUTE, new AuthPrincipal("a", AuthRole.AGENT));
        assertThat(AttachmentController.requireAuth(req, AuthRole.WRITER)).isNotNull();
        req.setAttribute(AuthFilter.PRINCIPAL_ATTRIBUTE, new AuthPrincipal("r", AuthRole.READER));
        assertThat(AttachmentController.requireAuth(req, AuthRole.READER)).isNotNull();
        assertThatThrownBy(() -> AttachmentController.requireAuth(req, AuthRole.WRITER))
                .isInstanceOf(ResponseStatusException.class);
    }
}
