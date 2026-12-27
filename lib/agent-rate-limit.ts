import "server-only";
import { getPool } from "./db";

const requestLimit = 10;
const windowMilliseconds = 60_000;

export async function consumeAgentRequest(
  userId: string
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const result = await getPool().query<{
    request_count: number;
    window_started_at: Date;
  }>(
    `INSERT INTO agent_request_limits AS limits (user_id, window_started_at, request_count)
     VALUES ($1, NOW(), 1)
     ON CONFLICT (user_id) DO UPDATE SET
       window_started_at = CASE
         WHEN limits.window_started_at <= NOW() - INTERVAL '1 minute' THEN NOW()
         ELSE limits.window_started_at
       END,
       request_count = CASE
         WHEN limits.window_started_at <= NOW() - INTERVAL '1 minute' THEN 1
         WHEN limits.request_count >= $2 THEN limits.request_count
         ELSE limits.request_count + 1
       END
     RETURNING request_count, window_started_at`,
    [userId, requestLimit]
  );

  const { request_count: count, window_started_at: startedAt } = result.rows[0];
  const retryAfterSeconds = Math.max(
    1,
    Math.ceil((startedAt.getTime() + windowMilliseconds - Date.now()) / 1000)
  );
  return { allowed: count <= requestLimit, retryAfterSeconds };
}
