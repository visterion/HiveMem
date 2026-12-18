-- V0062: tables for instincts, working rules the user states, kept with their evidence.
--
-- Why: a rule the user states once should be applied from then on, and its standing should follow
-- from the observations that support or doubt it, not from a stored number.
--
-- What changes: three new tables. instincts holds the rule (trigger, action, why) with its scope,
-- source and lifecycle timestamps; instinct_evidence holds one row per support or doubt, unique per
-- instinct, kind, session and day; instinct_clients holds per-machine activity. The strength of an
-- instinct is computed in code from these rows and is not stored. The embedding column is an
-- untyped vector without an index. Nothing existing changes; the feature itself stays off until
-- hivemem.instincts.enabled is set.

CREATE TABLE instincts (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scope_kind              TEXT NOT NULL CHECK (scope_kind IN ('project', 'global')),
    project_key             TEXT,
    project_label           TEXT,
    trigger_text            TEXT NOT NULL,
    action_text             TEXT NOT NULL,
    why                     TEXT NOT NULL DEFAULT '',
    source                  TEXT NOT NULL CHECK (source IN ('user_rule', 'tool_fix', 'import')),
    source_ref              TEXT,
    embedding               vector,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_injected_at        TIMESTAMPTZ,
    announced_at            TIMESTAMPTZ,
    off_since               TIMESTAMPTZ,
    superseded_by           UUID REFERENCES instincts(id) ON DELETE SET NULL,
    superseded_announced_at TIMESTAMPTZ,
    retired_at              TIMESTAMPTZ,
    retired_reason          TEXT CHECK (retired_reason IN ('manual', 'dormant')),
    created_by              TEXT NOT NULL
);

CREATE TABLE instinct_evidence (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    instinct_id UUID NOT NULL REFERENCES instincts(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL CHECK (kind IN ('support', 'doubt')),
    session_id  TEXT NOT NULL,
    observed_on DATE NOT NULL,
    observed_at TIMESTAMPTZ NOT NULL,
    machine     TEXT,
    project_key TEXT,
    quote       TEXT NOT NULL DEFAULT '' CHECK (length(quote) <= 200),
    opposed_by  UUID REFERENCES instincts(id) ON DELETE SET NULL,
    announced_at TIMESTAMPTZ,
    created_by  TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (instinct_id, kind, session_id, observed_on)
);

CREATE TABLE instinct_clients (
    machine      TEXT PRIMARY KEY,
    last_seen_at TIMESTAMPTZ,
    counters     JSONB
);
