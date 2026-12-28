LOCK TABLE tasks IN ACCESS EXCLUSIVE MODE;

DO $$
DECLARE
  unowned_task_count BIGINT;
BEGIN
  SELECT COUNT(*) INTO unowned_task_count
  FROM tasks
  WHERE owner_id IS NULL;

  IF unowned_task_count > 0 THEN
    RAISE EXCEPTION
      'Cannot require task ownership: % tasks have no owner.',
      unowned_task_count
      USING HINT = 'Verify the correct account, assign only tasks that belong to it with npm run db:assign-legacy, then rerun migrations.';
  END IF;
END;
$$;

ALTER TABLE tasks
  ALTER COLUMN owner_id SET NOT NULL;
