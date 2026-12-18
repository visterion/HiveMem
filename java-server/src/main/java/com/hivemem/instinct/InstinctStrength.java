package com.hivemem.instinct;

/** Pure strength function of an instinct. Integer arithmetic only. */
public final class InstinctStrength {

    private InstinctStrength() {
    }

    /**
     * Strength from the supporting rows, the counted doubts and the whole weeks since the last
     * reinforcement. Support lifts it to a cap of 100, time lowers it down to a floor but never
     * below, and each doubt lowers it by a fixed penalty (never below 0).
     */
    public static int compute(int supportRows, int countedDoubts, long weeksSinceReinforcement,
                              InstinctProperties p) {
        long base = Math.min(100L, p.getBaseStrength()
                + (long) p.getSupportStep() * (Math.max(supportRows, 1) - 1));
        long aged = Math.max((long) p.getDecayFloor(),
                base - p.getDecayPerWeek() * Math.max(weeksSinceReinforcement, 0L));
        long strength = Math.max(0L, aged - (long) p.getDoubtPenalty() * Math.max(countedDoubts, 0));
        return (int) strength;
    }

    public static boolean isOn(int strength, InstinctProperties p) {
        return strength >= p.getOnThreshold();
    }
}
