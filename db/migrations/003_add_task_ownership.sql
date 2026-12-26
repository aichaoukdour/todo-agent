ALTER TABLE tasks
  ADD COLUMN IF NOT EXISTS owner_id TEXT REFERENCES "user" (id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS tasks_owner_due_idx
  ON tasks (owner_id, due) WHERE status <> 'Done';

CREATE INDEX IF NOT EXISTS tasks_owner_status_idx ON tasks (owner_id, status);

ALTER TABLE task_delete_confirmations
  ADD COLUMN IF NOT EXISTS owner_id TEXT REFERENCES "user" (id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS task_delete_confirmations_owner_idx
  ON task_delete_confirmations (owner_id, expires_at);
