-- V0063: api_tokens accepts the role 'hook'.
--
-- Why: Claude Code hook clients get a token that reaches only the /hooks endpoints and sees no
-- MCP tool. The role CHECK of V0005 (admin, writer, reader, agent) is inline and unnamed, so its
-- generated name is not part of any contract.
--
-- What changes: every CHECK constraint on api_tokens whose definition mentions the column "role"
-- is dropped, then api_tokens_role_check is added with 'hook' as a fifth allowed value. No table,
-- column or index changes; existing rows stay valid.
DO $$
DECLARE
    c record;
BEGIN
    FOR c IN
        SELECT conname
          FROM pg_constraint
         WHERE conrelid = 'api_tokens'::regclass
           AND contype = 'c'
           AND pg_get_constraintdef(oid) ~ '\mrole\M'
    LOOP
        EXECUTE format('ALTER TABLE api_tokens DROP CONSTRAINT %I', c.conname);
    END LOOP;
END $$;

ALTER TABLE api_tokens
    ADD CONSTRAINT api_tokens_role_check
    CHECK (role IN ('admin', 'writer', 'reader', 'agent', 'hook'));
