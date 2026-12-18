package com.hivemem.instinct;

import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Configuration;

import java.time.Duration;

import static org.assertj.core.api.Assertions.assertThat;

class InstinctPropertiesTest {

    @Configuration
    @EnableConfigurationProperties(InstinctProperties.class)
    static class TestConfig {
    }

    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withUserConfiguration(TestConfig.class);

    @Test
    void defaultsMatchTheProductDefaults() {
        InstinctProperties p = new InstinctProperties();
        assertThat(p.isEnabled()).isFalse();
        assertThat(p.getRelevanceMinSimilarity()).isEqualTo(0.45);
        assertThat(p.getMaxPerPrompt()).isEqualTo(2);
        assertThat(p.getMaxPerSession()).isEqualTo(10);
        assertThat(p.getSessionRepeatMinutes()).isEqualTo(60);
        assertThat(p.getDigestSize()).isEqualTo(5);
        assertThat(p.getDigestLineMaxChars()).isEqualTo(240);
        assertThat(p.getBaseStrength()).isEqualTo(60);
        assertThat(p.getSupportStep()).isEqualTo(20);
        assertThat(p.getDecayPerWeek()).isEqualTo(2);
        assertThat(p.getDecayFloor()).isEqualTo(45);
        assertThat(p.getDoubtPenalty()).isEqualTo(15);
        assertThat(p.getOnThreshold()).isEqualTo(30);
        assertThat(p.getDoubtLapseDays()).isEqualTo(60);
        assertThat(p.getDormantRetireDays()).isEqualTo(180);
        assertThat(p.getMaxNewPerDay()).isEqualTo(10);
        assertThat(p.getNearbyLimit()).isEqualTo(8);
        assertThat(p.getNoticeLanguage()).isEqualTo("en");
        assertThat(p.getSweepInterval()).isEqualTo(Duration.ofHours(24));
        assertThat(p.getSweepInitialDelay()).isEqualTo(Duration.ofMinutes(1));
    }

    @Test
    void bindsFromHivememInstinctsPrefix() {
        runner.withPropertyValues(
                        "hivemem.instincts.enabled=true",
                        "hivemem.instincts.max-per-prompt=4",
                        "hivemem.instincts.relevance-min-similarity=0.5",
                        "hivemem.instincts.sweep-interval=PT12H",
                        "hivemem.instincts.sweep-initial-delay=PT5M")
                .run(ctx -> {
                    InstinctProperties p = ctx.getBean(InstinctProperties.class);
                    assertThat(p.isEnabled()).isTrue();
                    assertThat(p.getMaxPerPrompt()).isEqualTo(4);
                    assertThat(p.getRelevanceMinSimilarity()).isEqualTo(0.5);
                    assertThat(p.getSweepInterval()).isEqualTo(Duration.ofHours(12));
                    assertThat(p.getSweepInitialDelay()).isEqualTo(Duration.ofMinutes(5));
                });
    }
}
