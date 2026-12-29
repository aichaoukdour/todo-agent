
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import nextEnv from "@next/env";
import { Pool } from "pg";

nextEnv.loadEnvConfig(process.cwd());

const configuredUrl =
  process.env.DATABASE_URL_OVERRIDE ?? process.env.DATABASE_URL;

if (!configuredUrl) {
  throw new Error("DATABASE_URL is required for integration tests.");
}

const databaseUrl = new URL(configuredUrl);

if (databaseUrl.pathname !== "/todo_agent_test") {
  throw new Error(
    "Integration tests are restricted to the todo_agent_test database."
  );
}

const pool = new Pool({ connectionString: databaseUrl.toString() });

after(async () => {
  await pool.end();
});

test("PostgreSQL enforces task ownership and delete confirmation versions", async () => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const userA = randomUUID();
    const userB = randomUUID();
    const conversationId = randomUUID();

    await client.query(
      `INSERT INTO "user" (id, name, email)
       VALUES ($1, 'Integration A', $2), ($3, 'Integration B', $4)`,
      [
        userA,
        `${userA}@integration.test`,
        userB,
        `${userB}@integration.test`,
      ]
    );

    await client.query(
      `INSERT INTO agent_conversations (id, owner_id)
       VALUES ($1, $2)`,
      [conversationId, userA]
    );

    const turnResult = await client.query(
      `INSERT INTO agent_conversation_turns
         (conversation_id, request_id, status, completed_at)
       VALUES ($1, $2, 'completed', NOW())
       RETURNING id`,
      [conversationId, randomUUID()]
    );

    const turnId = turnResult.rows[0].id;

    // A user must not see another user's task.
    const taskResult = await client.query(
      `INSERT INTO tasks (title, owner_id)
       VALUES ('Private task', $1)
       RETURNING id`,
      [userB]
    );

    const privateTaskId = taskResult.rows[0].id;

    const inaccessibleTask = await client.query(
      `SELECT id FROM tasks WHERE id = $1 AND owner_id = $2`,
      [privateTaskId, userA]
    );

    assert.equal(inaccessibleTask.rowCount, 0);

    // A changed task must not be deleted using an old confirmation.
    const staleTaskResult = await client.query(
      `INSERT INTO tasks (title, owner_id)
       VALUES ('Task to change', $1)
       RETURNING id`,
      [userA]
    );

    const staleTaskId = staleTaskResult.rows[0].id;
    const staleToken = randomUUID();

    // Capture the exact PostgreSQL timestamp without JavaScript conversion.
    await client.query(
      `INSERT INTO task_delete_confirmations
         (token, task_id, expected_title, expected_updated_at,
          expires_at, owner_id, conversation_id, turn_id)
       SELECT $1, id, title, updated_at,
              NOW() + INTERVAL '5 minutes', $3, $4, $5
       FROM tasks
       WHERE id = $2`,
      [staleToken, staleTaskId, userA, conversationId, turnId]
    );

    await client.query(
      `UPDATE tasks
       SET title = 'Task changed', updated_at = clock_timestamp()
       WHERE id = $1`,
      [staleTaskId]
    );

    const staleDelete = await client.query(
      `DELETE FROM tasks AS task
       USING task_delete_confirmations AS confirmation
       WHERE confirmation.token = $1
         AND confirmation.owner_id = $2
         AND confirmation.conversation_id = $3
         AND task.id = confirmation.task_id
         AND task.title = confirmation.expected_title
         AND task.updated_at = confirmation.expected_updated_at
         AND task.owner_id = $2
       RETURNING task.id`,
      [staleToken, userA, conversationId]
    );

    assert.equal(staleDelete.rowCount, 0);

    // An unchanged task with a valid confirmation can be deleted.
    const validTaskResult = await client.query(
      `INSERT INTO tasks (title, owner_id)
       VALUES ('Task to delete', $1)
       RETURNING id`,
      [userA]
    );

    const validTaskId = validTaskResult.rows[0].id;
    const validToken = randomUUID();

    // Capture the exact PostgreSQL timestamp without JavaScript conversion.
    await client.query(
      `INSERT INTO task_delete_confirmations
         (token, task_id, expected_title, expected_updated_at,
          expires_at, owner_id, conversation_id, turn_id)
       SELECT $1, id, title, updated_at,
              NOW() + INTERVAL '5 minutes', $3, $4, $5
       FROM tasks
       WHERE id = $2`,
      [validToken, validTaskId, userA, conversationId, turnId]
    );

    const validDelete = await client.query(
      `DELETE FROM tasks AS task
       USING task_delete_confirmations AS confirmation
       WHERE confirmation.token = $1
         AND confirmation.owner_id = $2
         AND confirmation.conversation_id = $3
         AND task.id = confirmation.task_id
         AND task.title = confirmation.expected_title
         AND task.updated_at = confirmation.expected_updated_at
         AND task.owner_id = $2
       RETURNING task.id`,
      [validToken, userA, conversationId]
    );

    assert.equal(validDelete.rowCount, 1);
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
});
