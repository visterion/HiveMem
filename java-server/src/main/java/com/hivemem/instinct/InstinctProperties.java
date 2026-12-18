package com.hivemem.instinct;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

/** Settings for instincts: working rules stored with evidence and a strength computed in code. */
@Component
@ConfigurationProperties(prefix = "hivemem.instincts")
public class InstinctProperties {
    /** Feature gate; the tables exist regardless. */
    private boolean enabled = false;
    /** Minimum cosine similarity for an instinct to be injected. */
    private double relevanceMinSimilarity = 0.45;
    /** Instincts injected per prompt. */
    private int maxPerPrompt = 2;
    /** Instincts injected per session. */
    private int maxPerSession = 10;
    /** Minutes before an instinct may be injected again in a session. */
    private int sessionRepeatMinutes = 60;
    /** Entries in the session digest. */
    private int digestSize = 5;
    /** Maximum characters of one digest line. */
    private int digestLineMaxChars = 240;
    /** Strength of an instinct with one supporting observation. */
    private int baseStrength = 60;
    /** Strength added per further supporting observation (capped at 100). */
    private int supportStep = 20;
    /** Strength lost per week without reinforcement. */
    private int decayPerWeek = 2;
    /** Time alone never decays strength below this. */
    private int decayFloor = 45;
    /** Strength lost per counted doubt. */
    private int doubtPenalty = 15;
    /** An instinct is on at or above this strength. */
    private int onThreshold = 30;
    /** Days after which a doubt stops counting. */
    private int doubtLapseDays = 60;
    /** Days without use after which an instinct is retired as dormant. */
    private int dormantRetireDays = 180;
    /** New instincts accepted per day. */
    private int maxNewPerDay = 10;
    /** Similar instincts shown when a new one is proposed. */
    private int nearbyLimit = 8;
    /** Language of the notices shown to the user. */
    private String noticeLanguage = "en";
    /** How often the dormant sweep runs. */
    private Duration sweepInterval = Duration.ofHours(24);
    /** Delay before the first sweep after startup; short, so a server redeployed daily still sweeps. */
    private Duration sweepInitialDelay = Duration.ofMinutes(1);

    public boolean isEnabled() { return enabled; }
    public void setEnabled(boolean v) { this.enabled = v; }
    public double getRelevanceMinSimilarity() { return relevanceMinSimilarity; }
    public void setRelevanceMinSimilarity(double v) { this.relevanceMinSimilarity = v; }
    public int getMaxPerPrompt() { return maxPerPrompt; }
    public void setMaxPerPrompt(int v) { this.maxPerPrompt = v; }
    public int getMaxPerSession() { return maxPerSession; }
    public void setMaxPerSession(int v) { this.maxPerSession = v; }
    public int getSessionRepeatMinutes() { return sessionRepeatMinutes; }
    public void setSessionRepeatMinutes(int v) { this.sessionRepeatMinutes = v; }
    public int getDigestSize() { return digestSize; }
    public void setDigestSize(int v) { this.digestSize = v; }
    public int getDigestLineMaxChars() { return digestLineMaxChars; }
    public void setDigestLineMaxChars(int v) { this.digestLineMaxChars = v; }
    public int getBaseStrength() { return baseStrength; }
    public void setBaseStrength(int v) { this.baseStrength = v; }
    public int getSupportStep() { return supportStep; }
    public void setSupportStep(int v) { this.supportStep = v; }
    public int getDecayPerWeek() { return decayPerWeek; }
    public void setDecayPerWeek(int v) { this.decayPerWeek = v; }
    public int getDecayFloor() { return decayFloor; }
    public void setDecayFloor(int v) { this.decayFloor = v; }
    public int getDoubtPenalty() { return doubtPenalty; }
    public void setDoubtPenalty(int v) { this.doubtPenalty = v; }
    public int getOnThreshold() { return onThreshold; }
    public void setOnThreshold(int v) { this.onThreshold = v; }
    public int getDoubtLapseDays() { return doubtLapseDays; }
    public void setDoubtLapseDays(int v) { this.doubtLapseDays = v; }
    public int getDormantRetireDays() { return dormantRetireDays; }
    public void setDormantRetireDays(int v) { this.dormantRetireDays = v; }
    public int getMaxNewPerDay() { return maxNewPerDay; }
    public void setMaxNewPerDay(int v) { this.maxNewPerDay = v; }
    public int getNearbyLimit() { return nearbyLimit; }
    public void setNearbyLimit(int v) { this.nearbyLimit = v; }
    public String getNoticeLanguage() { return noticeLanguage; }
    public void setNoticeLanguage(String v) { this.noticeLanguage = v; }
    public Duration getSweepInterval() { return sweepInterval; }
    public void setSweepInterval(Duration v) { this.sweepInterval = v; }
    public Duration getSweepInitialDelay() { return sweepInitialDelay; }
    public void setSweepInitialDelay(Duration v) { this.sweepInitialDelay = v; }
}
