ALTER TABLE tasks ADD COLUMN IF NOT EXISTS scheduled_time TIME;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'tasks_time_requires_due'
  ) THEN
    ALTER TABLE tasks
      ADD CONSTRAINT tasks_time_requires_due
      CHECK (scheduled_time IS NULL OR due IS NOT NULL);
  END IF;
END $$;
