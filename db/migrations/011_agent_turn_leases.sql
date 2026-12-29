ALTER TABLE agent_conversation_turns
  ADD COLUMN lease_token UUID,
  ADD COLUMN lease_epoch BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN lease_expires_at TIMESTAMPTZ,
  ADD COLUMN lease_heartbeat_at TIMESTAMPTZ,
  ADD COLUMN failure_code TEXT;

DELETE FROM task_delete_confirmations AS confirmation
USING agent_conversation_turns AS turn
WHERE confirmation.turn_id = turn.id
  AND turn.status = 'in_progress';

WITH interrupted AS (
  UPDATE agent_conversation_turns
  SET status = 'failed',
      completed_at = clock_timestamp(),
      failure_code = 'worker_interrupted'
  WHERE status = 'in_progress'
  RETURNING id
)
INSERT INTO agent_conversation_messages (turn_id, role, content)
SELECT id,
       'assistant',
       'Partial completion: This agent request was interrupted during an application update. Task changes may already have been saved. Check your tasks before repeating it; the request will not be replayed.'
FROM interrupted;

ALTER TABLE agent_conversation_turns
  ADD CONSTRAINT agent_conversation_turns_lease_epoch_check
    CHECK (lease_epoch >= 0),
  ADD CONSTRAINT agent_conversation_turns_lease_state_check
    CHECK (
      status <> 'in_progress'
      OR (lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)
    );

CREATE INDEX agent_conversation_turns_expired_lease_idx
  ON agent_conversation_turns (conversation_id, lease_expires_at)
  WHERE status = 'in_progress';

CREATE TABLE agent_turn_tool_effects (
  turn_id BIGINT NOT NULL
    REFERENCES agent_conversation_turns (id) ON DELETE CASCADE,
  tool_call_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  result JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT agent_turn_tool_effects_pkey
    PRIMARY KEY (turn_id, tool_call_id)
);
