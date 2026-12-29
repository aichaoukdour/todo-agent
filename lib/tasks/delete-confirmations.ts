import "server-only";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { appendAgentEventInTransaction } from "../agent-conversations";
import { getPool } from "../db";
import type { DeleteConfirmation, Task } from "./model";

export async function prepareDelete(
  ownerId: string,
  task: Pick<Task, "id" | "title">,
  conversationId: string,
  turnId: string,
  client?: PoolClient
): Promise<DeleteConfirmation> {
  const token = randomUUID();
  const cleanupSql =
    `DELETE FROM task_delete_confirmations WHERE expires_at <= NOW()`;
  if (client) {
    await client.query(cleanupSql);
  } else {
    await getPool().query(cleanupSql);
  }
  const insertSql =
    `INSERT INTO task_delete_confirmations (
       token, owner_id, task_id, expected_title, expires_at, conversation_id, turn_id
     )
     VALUES ($1, $2, $3, $4, NOW() + INTERVAL '5 minutes', $5, $6)`;
  const values = [token, ownerId, task.id, task.title, conversationId, turnId];
  if (client) {
    await client.query(insertSql, values);
  } else {
    await getPool().query(insertSql, values);
  }

  return { token, taskId: task.id, title: task.title };
}

export async function confirmDelete(
  ownerId: string,
  conversationId: string,
  token: string
): Promise<Pick<Task, "id" | "title"> | null> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const conversation = await client.query(
      `SELECT id
       FROM agent_conversations
       WHERE id = $1 AND owner_id = $2
       FOR UPDATE`,
      [conversationId, ownerId]
    );
    if (conversation.rowCount !== 1) {
      await client.query("COMMIT");
      return null;
    }
    const pending = await client.query<{
      task_id: string;
      expected_title: string;
      expires_at: Date;
      turn_id: string;
    }>(
      `SELECT task_id::text, expected_title, expires_at, turn_id::text
       FROM task_delete_confirmations AS confirmation
       JOIN agent_conversation_turns AS turn
         ON turn.id = confirmation.turn_id
       WHERE confirmation.token = $1
         AND confirmation.owner_id = $2
         AND confirmation.conversation_id = $3
         AND turn.status = 'completed'
       FOR UPDATE OF confirmation, turn`,
      [token, ownerId, conversationId]
    );
    const confirmation = pending.rows[0];

    if (!confirmation || confirmation.expires_at.getTime() < Date.now()) {
      await client.query(
        `DELETE FROM task_delete_confirmations
         WHERE token = $1 AND owner_id = $2 AND conversation_id = $3`,
        [token, ownerId, conversationId]
      );
      await client.query("COMMIT");
      return null;
    }

    // Match the title captured at confirmation time so a changed task cannot be deleted accidentally.
    const deleted = await client.query<{ id: string; title: string }>(
      `DELETE FROM tasks
       WHERE id = $1 AND title = $2 AND owner_id = $3
       RETURNING id::text, title`,
      [confirmation.task_id, confirmation.expected_title, ownerId]
    );
    await client.query(
      `DELETE FROM task_delete_confirmations
       WHERE token = $1 AND owner_id = $2 AND conversation_id = $3`,
      [token, ownerId, conversationId]
    );
    if (deleted.rows[0]) {
      await appendAgentEventInTransaction(
        client,
        ownerId,
        conversationId,
        confirmation.turn_id,
        { role: "assistant", content: `Deleted "${deleted.rows[0].title}".` }
      );
    }
    await client.query("COMMIT");
    return deleted.rows[0] ?? null;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function cancelDelete(
  ownerId: string,
  conversationId: string,
  token: string
): Promise<boolean> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const conversation = await client.query(
      `SELECT id
       FROM agent_conversations
       WHERE id = $1 AND owner_id = $2
       FOR UPDATE`,
      [conversationId, ownerId]
    );
    if (conversation.rowCount !== 1) {
      await client.query("COMMIT");
      return false;
    }
    const pending = await client.query<{ turn_id: string; expires_at: Date }>(
      `SELECT confirmation.turn_id::text, confirmation.expires_at
       FROM task_delete_confirmations AS confirmation
       JOIN agent_conversation_turns AS turn
         ON turn.id = confirmation.turn_id
       WHERE confirmation.token = $1
         AND confirmation.owner_id = $2
         AND confirmation.conversation_id = $3
         AND turn.status = 'completed'
       FOR UPDATE OF confirmation, turn`,
      [token, ownerId, conversationId]
    );
    const confirmation = pending.rows[0];
    if (!confirmation || confirmation.expires_at.getTime() < Date.now()) {
      await client.query(
        `DELETE FROM task_delete_confirmations
         WHERE token = $1 AND owner_id = $2 AND conversation_id = $3`,
        [token, ownerId, conversationId]
      );
      await client.query("COMMIT");
      return false;
    }

    await client.query(
      `DELETE FROM task_delete_confirmations
       WHERE token = $1 AND owner_id = $2 AND conversation_id = $3`,
      [token, ownerId, conversationId]
    );
    await appendAgentEventInTransaction(
      client,
      ownerId,
      conversationId,
      confirmation.turn_id,
      { role: "assistant", content: "Okay, I will keep the task." }
    );
    await client.query("COMMIT");
    return true;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
