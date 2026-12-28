CREATE TABLE agent_conversations (
  id UUID PRIMARY KEY,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT 'New conversation',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT agent_conversations_owner_id_fkey
    FOREIGN KEY (owner_id) REFERENCES "user" (id) ON DELETE CASCADE
);

CREATE INDEX agent_conversations_owner_updated_idx
  ON agent_conversations (owner_id, updated_at DESC);

CREATE TABLE agent_conversation_turns (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id UUID NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('in_progress', 'completed', 'failed')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  CONSTRAINT agent_conversation_turns_conversation_id_fkey
    FOREIGN KEY (conversation_id) REFERENCES agent_conversations (id) ON DELETE CASCADE
);

CREATE INDEX agent_conversation_turns_conversation_idx
  ON agent_conversation_turns (conversation_id, id);

CREATE TABLE agent_conversation_messages (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  turn_id BIGINT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
  content TEXT,
  tool_calls JSONB,
  tool_call_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT agent_conversation_messages_turn_id_fkey
    FOREIGN KEY (turn_id) REFERENCES agent_conversation_turns (id) ON DELETE CASCADE,
  CONSTRAINT agent_conversation_messages_tool_call_check CHECK (
    (role = 'tool' AND tool_call_id IS NOT NULL AND content IS NOT NULL)
    OR (role <> 'tool' AND tool_call_id IS NULL)
  ),
  CONSTRAINT agent_conversation_messages_user_content_check CHECK (
    role <> 'user' OR (content IS NOT NULL AND tool_calls IS NULL)
  )
);

CREATE INDEX agent_conversation_messages_turn_idx
  ON agent_conversation_messages (turn_id, id);

ALTER TABLE task_delete_confirmations
  ADD COLUMN conversation_id UUID
    REFERENCES agent_conversations (id) ON DELETE CASCADE,
  ADD COLUMN turn_id BIGINT
    REFERENCES agent_conversation_turns (id) ON DELETE CASCADE;

CREATE INDEX task_delete_confirmations_conversation_idx
  ON task_delete_confirmations (owner_id, conversation_id, expires_at);
