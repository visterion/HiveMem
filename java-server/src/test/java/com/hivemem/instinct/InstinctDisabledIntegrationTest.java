package com.hivemem.instinct;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.RestTemplate;

/** With the feature switched off the two paths and the sweep do not exist. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@TestPropertySource(properties = "hivemem.instincts.enabled=false")
@Import(InstinctHooksControllerIntegrationTest.TokenConfig.class)
class InstinctDisabledIntegrationTest extends InstinctTestSupport {

    @LocalServerPort int port;
    @Autowired ApplicationContext context;

    @Test
    void endpointsAndSweepDoNotExistWhenDisabled() {
        assertThat(context.getBeanNamesForType(InstinctDecaySweep.class)).isEmpty();
        assertThat(context.getBeanNamesForType(InstinctHooksController.class)).isEmpty();
        assertThat(context.getBeanNamesForType(InstinctService.class)).isEmpty();
        for (String path : List.of("/hooks/instincts/observe", "/hooks/instincts/nearby")) {
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            headers.set(HttpHeaders.AUTHORIZATION, "Bearer hook-token");
            int status;
            try {
                status = new RestTemplate().exchange("http://localhost:" + port + path, HttpMethod.POST,
                        new HttpEntity<>("{}", headers), String.class).getStatusCode().value();
            } catch (HttpStatusCodeException e) {
                status = e.getStatusCode().value();
            }
            // No handler exists. The SPA catch-all forwards to the static index, which refuses POST
            // with 405 in this application; a POST to any unknown /hooks path answers the same.
            assertThat(status).as(path).isIn(404, 405);
        }
    }
}
