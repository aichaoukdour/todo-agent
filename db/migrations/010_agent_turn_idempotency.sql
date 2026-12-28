ALTER TABLE agent_conversation_turns
  ADD COLUMN request_id UUID;

UPDATE agent_conversation_turns
SET request_id = gen_random_uuid()
WHERE request_id IS NULL;

ALTER TABLE agent_conversation_turns
  ALTER COLUMN request_id SET NOT NULL;

CREATE UNIQUE INDEX agent_conversation_turns_request_idx
  ON agent_conversation_turns (conversation_id, request_id);
