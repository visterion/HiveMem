package com.hivemem.instinct;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import static org.assertj.core.api.Assertions.assertThat;

class InstinctStrengthTest {

    private final InstinctProperties p = new InstinctProperties();

    private int compute(int support, int doubts, long weeks) {
        return InstinctStrength.compute(support, doubts, weeks, p);
    }

    @ParameterizedTest
    @CsvSource({ // support, doubts, weeks, expected
            "1,0,0,60", "2,0,0,80", "3,0,0,100", "9,0,0,100",
            "1,0,7,46", "1,0,8,45", "1,0,500,45", "3,0,27,46", "3,0,28,45",
            "1,1,0,45", "1,2,0,30", "1,3,0,15", "1,1,500,30", "1,2,500,15",
            "3,4,0,40", "3,5,0,25", "1,9,0,0"})
    void compute(int s, int d, long w, int expected) {
        assertThat(InstinctStrength.compute(s, d, w, new InstinctProperties())).isEqualTo(expected);
    }

    @Test
    void timeAloneNeverSwitchesOff() {
        assertThat(InstinctStrength.isOn(compute(1, 0, 10_000), p)).isTrue();
    }

    @Test
    void oneDoubtNeverSwitchesOff() {
        assertThat(InstinctStrength.isOn(compute(1, 1, 10_000), p)).isTrue();
    }

    @Test
    void twoDoubtsSwitchOffAtTheFloor() {
        assertThat(InstinctStrength.isOn(compute(1, 2, 10_000), p)).isFalse();
    }
}
