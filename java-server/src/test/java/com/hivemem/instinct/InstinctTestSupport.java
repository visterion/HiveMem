package com.hivemem.instinct;

import com.hivemem.embedding.EmbeddingClient;
import com.hivemem.embedding.FixedEmbeddingClient;
import org.jooq.DSLContext;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;

/**
 * Shared Testcontainers + Spring Boot wiring for the instinct integration tests. The Postgres
 * container is a singleton started in a static initializer (see {@code ContradictionITSupport} for
 * why {@code @Testcontainers} is not used), and the instinct tables are emptied before each test.
 */
@ActiveProfiles("test")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE)
// A background sweep tick must not run during a test: its first tick waits a full day here.
@TestPropertySource(properties = {
        "hivemem.instincts.enabled=true",
        "hivemem.instincts.sweep-initial-delay=PT24H"})
@Import(InstinctTestSupport.TestConfig.class)
abstract class InstinctTestSupport {

    @Autowired DSLContext instinctTestDsl;

    @Autowired RecordingEmbeddingClient recordingEmbeddingClient;

    @BeforeEach
    void cleanInstinctTables() {
        recordingEmbeddingClient.calls.set(0);
        recordingEmbeddingClient.onEncode = null;
        recordingEmbeddingClient.failAll = false;
        instinctTestDsl.execute("DELETE FROM instinct_evidence");
        instinctTestDsl.execute("DELETE FROM instincts");
        instinctTestDsl.execute("DELETE FROM instinct_clients");
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class TestConfig {
        @Bean
        @Primary
        RecordingEmbeddingClient testEmbeddingClient() {
            return new RecordingEmbeddingClient();
        }
    }

    /**
     * Counts encodings (documents and queries) and fails for a text containing "explode", or for every
     * call while {@code failAll} is set.
     */
    static final class RecordingEmbeddingClient implements EmbeddingClient {
        private final FixedEmbeddingClient delegate = new FixedEmbeddingClient();
        final java.util.concurrent.atomic.AtomicInteger calls = new java.util.concurrent.atomic.AtomicInteger();

        /** When set, counted down on every encodeDocument call. */
        volatile java.util.concurrent.CountDownLatch onEncode;

        /** When set, every call fails as if the embedding service were down. */
        volatile boolean failAll;

        @Override
        public java.util.List<Float> encodeDocument(String text) {
            calls.incrementAndGet();
            java.util.concurrent.CountDownLatch latch = onEncode;
            if (latch != null) {
                latch.countDown();
            }
            if (failAll || (text != null && text.contains("explode"))) {
                throw new IllegalStateException("embedding service unavailable");
            }
            return delegate.encodeDocument(text);
        }

        @Override
        public com.hivemem.embedding.EmbeddingInfo getInfo() {
            if (failAll) {
                throw new IllegalStateException("embedding service unavailable");
            }
            return delegate.getInfo();
        }
    }

    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("pgvector/pgvector:pg17")
            .withDatabaseName("hivemem").withUsername("hivemem").withPassword("hivemem")
            .withCreateContainerCmdModifier(cmd -> cmd.withHostConfig(
                    (cmd.getHostConfig() == null
                            ? new com.github.dockerjava.api.model.HostConfig()
                            : cmd.getHostConfig())
                            .withSecurityOpts(java.util.List.of("apparmor=unconfined"))));

    static {
        POSTGRES.start();
    }

    @DynamicPropertySource
    static void props(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        r.add("spring.datasource.username", POSTGRES::getUsername);
        r.add("spring.datasource.password", POSTGRES::getPassword);
        r.add("spring.datasource.driver-class-name", POSTGRES::getDriverClassName);
    }
}
