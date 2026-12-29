DELETE FROM task_delete_confirmations;

ALTER TABLE task_delete_confirmations
  ADD COLUMN expected_updated_at TIMESTAMPTZ NOT NULL;