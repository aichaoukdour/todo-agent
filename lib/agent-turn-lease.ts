import "server-only";
import type { PoolClient } from "pg";
import { getPool } from "./db";

export const AGENT_TURN_LEASE_SECONDS = 90;
export const AGENT_TURN_HEARTBEAT_MILLISECONDS = 25_000;

export type AgentTurnLease = {
  token: string;
  epoch: number;
};

export class AgentTurnLeaseLostError extends Error {
  constructor() {
    super("The agent no longer owns this turn.");
    this.name = "AgentTurnLeaseLostError";
  }
}

export async function assertAgentTurnLease(
  client: PoolClient,
  ownerId: string,
  conversationId: string,
  turnId: string,
  lease: AgentTurnLease,
  lock = false
) {
  const result = await client.query(
    `SELECT turn.id
     FROM agent_conversation_turns AS turn
     JOIN agent_conversations AS conversation
       ON conversation.id = turn.conversation_id
     WHERE turn.id = $3
       AND turn.conversation_id = $2
       AND conversation.owner_id = $1
       AND turn.status = 'in_progress'
       AND turn.lease_token = $4
       AND turn.lease_epoch = $5
       AND turn.lease_expires_at > clock_timestamp()
     ${lock ? "FOR UPDATE OF turn" : ""}`,
    [ownerId, conversationId, turnId, lease.token, lease.epoch]
  );
  if (result.rowCount !== 1) throw new AgentTurnLeaseLostError();
}

export async function assertActiveAgentTurnLease(
  ownerId: string,
  conversationId: string,
  turnId: string,
  lease: AgentTurnLease
) {
  const result = await getPool().query(
    `SELECT turn.id
     FROM agent_conversation_turns AS turn
     JOIN agent_conversations AS conversation
       ON conversation.id = turn.conversation_id
     WHERE turn.id = $3
       AND turn.conversation_id = $2
       AND conversation.owner_id = $1
       AND turn.status = 'in_progress'
       AND turn.lease_token = $4
       AND turn.lease_epoch = $5
       AND turn.lease_expires_at > clock_timestamp()`,
    [ownerId, conversationId, turnId, lease.token, lease.epoch]
  );
  if (result.rowCount !== 1) throw new AgentTurnLeaseLostError();
}

export async function renewAgentTurnLease(
  ownerId: string,
  conversationId: string,
  turnId: string,
  lease: AgentTurnLease
) {
  const result = await getPool().query(
    `UPDATE agent_conversation_turns AS turn
     SET lease_expires_at =
           clock_timestamp() + ($6::int * INTERVAL '1 second'),
         lease_heartbeat_at = clock_timestamp()
     FROM agent_conversations AS conversation
     WHERE turn.id = $3
       AND turn.conversation_id = $2
       AND conversation.id = turn.conversation_id
       AND conversation.owner_id = $1
       AND turn.status = 'in_progress'
       AND turn.lease_token = $4
       AND turn.lease_epoch = $5
       AND turn.lease_expires_at > clock_timestamp()`,
    [
      ownerId,
      conversationId,
      turnId,
      lease.token,
      lease.epoch,
      AGENT_TURN_LEASE_SECONDS,
    ]
  );
  return result.rowCount === 1;
}

export async function startAgentTurnLeaseHeartbeat(
  ownerId: string,
  conversationId: string,
  turnId: string,
  lease: AgentTurnLease,
  controller: AbortController
) {
  let stopped = false;
  let failure: unknown;
  let pendingRenewal: Promise<void> | null = null;

  const timer = setInterval(() => {
    if (stopped || pendingRenewal || failure) return;
    pendingRenewal = renewAgentTurnLease(
      ownerId,
      conversationId,
      turnId,
      lease
    )
      .then((renewed) => {
        if (!renewed) {
          failure = new AgentTurnLeaseLostError();
          controller.abort(failure);
        }
      })
      .catch((error: unknown) => {
        failure = error;
        controller.abort(error);
      })
      .finally(() => {
        pendingRenewal = null;
      });
  }, AGENT_TURN_HEARTBEAT_MILLISECONDS);
  timer.unref?.();

  return {
    get failure() {
      return failure;
    },
    assertHealthy() {
      if (failure) throw failure;
    },
    async stop() {
      stopped = true;
      clearInterval(timer);
      await pendingRenewal;
    },
  };
}

export async function withAgentTurnToolEffect<T>(
  ownerId: string,
  conversationId: string,
  turnId: string,
  lease: AgentTurnLease,
  toolCallId: string,
  toolName: string,
  execute: (client: PoolClient) => Promise<T>
): Promise<T> {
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
    if (conversation.rowCount !== 1) throw new AgentTurnLeaseLostError();
    await assertAgentTurnLease(
      client,
      ownerId,
      conversationId,
      turnId,
      lease,
      true
    );

    const existing = await client.query<{ tool_name: string; result: T }>(
      `SELECT tool_name, result
       FROM agent_turn_tool_effects
       WHERE turn_id = $1 AND tool_call_id = $2
       FOR UPDATE`,
      [turnId, toolCallId]
    );
    if (existing.rows[0]) {
      if (existing.rows[0].tool_name !== toolName) {
        throw new Error("A tool-call ID was reused for a different task operation.");
      }
      await client.query("COMMIT");
      return existing.rows[0].result;
    }

    const result = await execute(client);
    await assertAgentTurnLease(
      client,
      ownerId,
      conversationId,
      turnId,
      lease
    );
    await client.query(
      `INSERT INTO agent_turn_tool_effects
         (turn_id, tool_call_id, tool_name, result)
       VALUES ($1, $2, $3, $4::jsonb)`,
      [turnId, toolCallId, toolName, JSON.stringify(result)]
    );
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function getCommittedAgentToolEffects(turnId: string) {
  const result = await getPool().query<{
    tool_name: string;
    result: unknown;
  }>(
    `SELECT tool_name, result
     FROM agent_turn_tool_effects
     WHERE turn_id = $1
     ORDER BY created_at, tool_call_id`,
    [turnId]
  );
  return result.rows;
}
