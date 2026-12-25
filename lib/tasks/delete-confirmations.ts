import "server-only";
import { randomUUID } from "node:crypto";
import { getPool } from "../db";
import type { DeleteConfirmation, Task } from "./model";

export async function prepareDelete(
  task: Pick<Task, "id" | "title">
): Promise<DeleteConfirmation> {
  const token = randomUUID();
  const pool = getPool();

  await pool.query(
    `DELETE FROM task_delete_confirmations WHERE expires_at <= NOW()`
  );
  await pool.query(
    `INSERT INTO task_delete_confirmations (token, task_id, expected_title, expires_at)
     VALUES ($1, $2, $3, NOW() + INTERVAL '5 minutes')`,
    [token, task.id, task.title]
  );

  return { token, taskId: task.id, title: task.title };
}

export async function confirmDelete(
  token: string
): Promise<Pick<Task, "id" | "title"> | null> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const pending = await client.query<{
      task_id: string;
      expected_title: string;
      expires_at: Date;
    }>(
      `SELECT task_id::text, expected_title, expires_at
       FROM task_delete_confirmations WHERE token = $1 FOR UPDATE`,
      [token]
    );
    const confirmation = pending.rows[0];

    if (!confirmation || confirmation.expires_at.getTime() < Date.now()) {
      await client.query(
        `DELETE FROM task_delete_confirmations WHERE token = $1`,
        [token]
      );
      await client.query("COMMIT");
      return null;
    }

    // Match the title captured at confirmation time so a changed task cannot be deleted accidentally.
    const deleted = await client.query<{ id: string; title: string }>(
      `DELETE FROM tasks
       WHERE id = $1 AND title = $2
       RETURNING id::text, title`,
      [confirmation.task_id, confirmation.expected_title]
    );
    await client.query(
      `DELETE FROM task_delete_confirmations WHERE token = $1`,
      [token]
    );
    await client.query("COMMIT");
    return deleted.rows[0] ?? null;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
