import "server-only";
import { randomUUID } from "node:crypto";
import type {
  ChatCompletionMessageToolCall,
} from "groq-sdk/resources/chat/completions";
import { getPool } from "./db";
import { startAgentTurnOnce } from "./agent-idempotency.mjs";
import {
  AGENT_TURN_LEASE_SECONDS,
  AgentTurnLeaseLostError,
  assertAgentTurnLease,
  type AgentTurnLease,
} from "./agent-turn-lease";
import {
  formatInterruptedAgentFailure,
} from "./agent-partial-completion.mjs";
import {
  buildActiveTurnQuery,
  buildExistingTurnQuery,
  buildRecentTurnsQuery,
  toAgentMessage,
} from "./agent-history.mjs";
import type { AgentMessage } from "./agent";

export type AgentTurnStatus = "in_progress" | "completed" | "failed";

type ConversationConfirmation = {
  token: string;
  taskId: string;
  title: string;
};

export type ConversationSummary = {
  id: string;
  title: string;
  updatedAt: string;
};

export type ConversationMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  confirmation?: ConversationConfirmation;
  requestId?: string;
  turnStatus?: AgentTurnStatus;
};

type ConversationRow = {
  id: string;
  title: string;
  updated_at: Date;
};

type StoredMessageRow = {
  id: string;
  role: "user" | "assistant" | "tool";
  content: string | null;
  tool_calls: ChatCompletionMessageToolCall[] | null;
  tool_call_id: string | null;
  confirmation: ConversationConfirmation | null;
};

type StoredConversationMessageRow = StoredMessageRow & {
  request_id: string;
  turn_status: AgentTurnStatus;
};

export class AgentConversationNotFoundError extends Error {
  constructor() {
    super("Conversation not found.");
    this.name = "AgentConversationNotFoundError";
  }
}

export async function listAgentConversations(ownerId: string) {
  const result = await getPool().query<ConversationRow>(
    `SELECT id::text, title, updated_at
     FROM agent_conversations
     WHERE owner_id = $1
     ORDER BY updated_at DESC, id DESC`,
    [ownerId]
  );
  return result.rows.map((conversation) => ({
    id: conversation.id,
    title: conversation.title,
    updatedAt: conversation.updated_at.toISOString(),
  }));
}

export async function createAgentConversation(ownerId: string) {
  const id = randomUUID();
  const result = await getPool().query<ConversationRow>(
    `INSERT INTO agent_conversations (id, owner_id)
     VALUES ($1, $2)
     RETURNING id::text, title, updated_at`,
    [id, ownerId]
  );
  const conversation = result.rows[0];
  return {
    id: conversation.id,
    title: conversation.title,
    updatedAt: conversation.updated_at.toISOString(),
  };
}

export async function getAgentConversation(
  ownerId: string,
  conversationId: string
): Promise<{
  id: string;
  title: string;
  updatedAt: string;
  messages: ConversationMessage[];
} | null> {
  const pool = getPool();
  const conversationResult = await pool.query<ConversationRow>(
    `SELECT id::text, title, updated_at
     FROM agent_conversations
     WHERE id = $1 AND owner_id = $2`,
    [conversationId, ownerId]
  );
  const conversation = conversationResult.rows[0];
  if (!conversation) return null;

  const messageResult = await pool.query<StoredConversationMessageRow>(
    `SELECT message.id::text, message.role, message.content,
            message.tool_calls, message.tool_call_id,
            turn.request_id::text AS request_id, turn.status AS turn_status,
            CASE
              WHEN confirmation.token IS NULL THEN NULL
              ELSE jsonb_build_object(
                'token', confirmation.token::text,
                'taskId', confirmation.task_id::text,
                'title', confirmation.expected_title
              )
            END AS confirmation
     FROM agent_conversation_turns AS turn
     JOIN agent_conversation_messages AS message ON message.turn_id = turn.id
     JOIN agent_conversations AS owned
       ON owned.id = turn.conversation_id AND owned.owner_id = $2
     LEFT JOIN task_delete_confirmations AS confirmation
       ON confirmation.turn_id = turn.id
       AND confirmation.conversation_id = owned.id
       AND confirmation.owner_id = owned.owner_id
       AND confirmation.expires_at > NOW()
       AND turn.status = 'completed'
     WHERE owned.id = $1
       AND message.role IN ('user', 'assistant')
       AND (message.role = 'user' OR message.tool_calls IS NULL)
     ORDER BY turn.id, message.id`,
    [conversationId, ownerId]
  );

  return {
    id: conversation.id,
    title: conversation.title,
    updatedAt: conversation.updated_at.toISOString(),
    messages: messageResult.rows.flatMap((message): ConversationMessage[] => {
      if (
        (message.role !== "user" && message.role !== "assistant") ||
        message.content === null
      ) {
        return [];
      }
      return [{
        id: message.id,
        role: message.role,
        content: message.content,
        ...(message.confirmation ? { confirmation: message.confirmation } : {}),
        ...(message.role === "user"
          ? {
              requestId: message.request_id,
              turnStatus: message.turn_status,
            }
          : {}),
      }];
    }),
  };
}

async function recoverExpiredAgentTurns(
  client: import("pg").PoolClient,
  ownerId: string,
  conversationId: string
) {
  const expired = await client.query<{ id: string }>(
    `SELECT id::text
     FROM agent_conversation_turns
     WHERE conversation_id = $1
       AND status = 'in_progress'
       AND (lease_expires_at IS NULL OR lease_expires_at <= clock_timestamp())
     ORDER BY id
     FOR UPDATE`,
    [conversationId]
  );

  for (const { id: turnId } of expired.rows) {
    const effectResult = await client.query<{
      tool_name: string;
      result: unknown;
    }>(
      `SELECT tool_name, result
       FROM agent_turn_tool_effects
       WHERE turn_id = $1
       ORDER BY created_at, tool_call_id`,
      [turnId]
    );
    const message = formatInterruptedAgentFailure(effectResult.rows);

    const recovered = await client.query(
      `UPDATE agent_conversation_turns
       SET status = 'failed',
           completed_at = clock_timestamp(),
           failure_code = 'worker_interrupted',
           lease_token = NULL,
           lease_epoch = lease_epoch + 1,
           lease_expires_at = NULL,
           lease_heartbeat_at = NULL
       WHERE id = $1
         AND status = 'in_progress'
         AND (lease_expires_at IS NULL OR lease_expires_at <= clock_timestamp())`,
      [turnId]
    );
    if (recovered.rowCount !== 1) continue;

    await client.query(
      `DELETE FROM task_delete_confirmations WHERE turn_id = $1`,
      [turnId]
    );
    await appendAgentEventInTransaction(
      client,
      ownerId,
      conversationId,
      turnId,
      { role: "assistant", content: message }
    );
  }
}

export async function startAgentTurn(
  ownerId: string,
  conversationId: string,
  requestId: string,
  userMessage: string
): Promise<{
  turnId: string;
  status: AgentTurnStatus;
  kind: "created" | "duplicate" | "active";
  lease?: AgentTurnLease;
}> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const conversation = await client.query<{ id: string }>(
      `SELECT id::text FROM agent_conversations
       WHERE id = $1 AND owner_id = $2
       FOR UPDATE`,
      [conversationId, ownerId]
    );
    if (!conversation.rows[0]) throw new AgentConversationNotFoundError();

    await recoverExpiredAgentTurns(client, ownerId, conversationId);
    const lease: AgentTurnLease = { token: randomUUID(), epoch: 1 };
    const turn = await startAgentTurnOnce(
      async () => {
        const existingQuery = buildExistingTurnQuery(
          conversationId,
          ownerId,
          requestId
        );
        const result = await client.query<{
          id: string;
          status: AgentTurnStatus;
        }>(existingQuery.text, existingQuery.values);
        return result.rows[0] ?? null;
      },
      async () => {
        const activeQuery = buildActiveTurnQuery(conversationId, ownerId);
        const result = await client.query<{ id: string }>(
          activeQuery.text,
          activeQuery.values
        );
        return result.rows[0] ?? null;
      },
      async () => {
        const result = await client.query<{ id: string }>(
          `INSERT INTO agent_conversation_turns (
             conversation_id, request_id, status, lease_token, lease_epoch,
             lease_expires_at, lease_heartbeat_at
           )
           VALUES (
             $1, $2, 'in_progress', $3, $4,
             clock_timestamp() + ($5::int * INTERVAL '1 second'), clock_timestamp()
           )
           RETURNING id::text`,
          [
            conversationId,
            requestId,
            lease.token,
            lease.epoch,
            AGENT_TURN_LEASE_SECONDS,
          ]
        );
        return result.rows[0].id;
      }
    );
    if (turn.kind !== "created") {
      await client.query("COMMIT");
      return turn;
    }
    const turnId = turn.turnId;

    await client.query(
      `INSERT INTO agent_conversation_messages (turn_id, role, content)
       VALUES ($1, 'user', $2)`,
      [turnId, userMessage]
    );
    await client.query(
      `UPDATE agent_conversations
       SET title = CASE
             WHEN title = 'New conversation'
               AND (SELECT COUNT(*) FROM agent_conversation_turns WHERE conversation_id = $1) = 1
             THEN LEFT($2, 80)
             ELSE title
           END,
           updated_at = NOW()
       WHERE id = $1 AND owner_id = $3`,
      [conversationId, userMessage, ownerId]
    );
    await client.query("COMMIT");
    return { ...turn, lease };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function getRecentAgentHistory(
  ownerId: string,
  conversationId: string,
  currentTurnId: string
): Promise<AgentMessage[]> {
  const pool = getPool();
  const recentTurnsQuery = buildRecentTurnsQuery(
    conversationId,
    ownerId,
    currentTurnId
  );
  const recentTurns = await pool.query<{ id: string }>(
    recentTurnsQuery.text,
    recentTurnsQuery.values
  );
  const turnIds = [...recentTurns.rows.map((turn) => turn.id), currentTurnId];
  const messages = await pool.query<StoredMessageRow>(
    `SELECT message.id::text, message.role, message.content,
            message.tool_calls, message.tool_call_id, NULL::jsonb AS confirmation
     FROM agent_conversation_messages AS message
     JOIN agent_conversation_turns AS turn ON turn.id = message.turn_id
     JOIN agent_conversations AS conversation
       ON conversation.id = turn.conversation_id
     WHERE conversation.id = $1
       AND conversation.owner_id = $2
       AND turn.id = ANY($3::bigint[])
     ORDER BY turn.id, message.id`,
    [conversationId, ownerId, turnIds]
  );

  return messages.rows.map(toAgentMessage);
}

export type PersistedAgentEvent = Exclude<AgentMessage, { role: "user" }>;

export async function appendAgentEvent(
  ownerId: string,
  conversationId: string,
  turnId: string,
  event: PersistedAgentEvent,
  lease: AgentTurnLease
) {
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
      throw new AgentConversationNotFoundError();
    }
    await assertAgentTurnLease(
      client,
      ownerId,
      conversationId,
      turnId,
      lease,
      true
    );
    await appendAgentEventInTransaction(
      client,
      ownerId,
      conversationId,
      turnId,
      event
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function appendAgentEventInTransaction(
  client: import("pg").PoolClient,
  ownerId: string,
  conversationId: string,
  turnId: string,
  event: PersistedAgentEvent
) {
  const toolCalls =
    event.role === "assistant" && event.tool_calls
      ? JSON.stringify(event.tool_calls)
      : null;
  const toolCallId = event.role === "tool" ? event.tool_call_id : null;
  const result = await client.query(
    `WITH owned_turn AS (
       SELECT turn.id, turn.conversation_id
       FROM agent_conversation_turns AS turn
       JOIN agent_conversations AS conversation
         ON conversation.id = turn.conversation_id
       WHERE turn.id = $1
         AND conversation.id = $2
         AND conversation.owner_id = $3
     ), inserted AS (
       INSERT INTO agent_conversation_messages
         (turn_id, role, content, tool_calls, tool_call_id)
       SELECT id, $4, $5, $6::jsonb, $7
       FROM owned_turn
       RETURNING turn_id
     )
     UPDATE agent_conversations AS conversation
     SET updated_at = NOW()
     FROM inserted
     JOIN agent_conversation_turns AS turn ON turn.id = inserted.turn_id
     WHERE conversation.id = turn.conversation_id
     RETURNING conversation.id`,
    [
      turnId,
      conversationId,
      ownerId,
      event.role,
      event.content,
      toolCalls,
      toolCallId,
    ]
  );
  if (result.rowCount !== 1) throw new AgentConversationNotFoundError();
}

export async function finishAgentTurn(
  ownerId: string,
  conversationId: string,
  turnId: string,
  status: "completed" | "failed",
  lease: AgentTurnLease
) {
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
      throw new AgentConversationNotFoundError();
    }
    await assertAgentTurnLease(
      client,
      ownerId,
      conversationId,
      turnId,
      lease,
      true
    );
    const result = await client.query(
      `UPDATE agent_conversation_turns AS turn
       SET status = $4,
           completed_at = clock_timestamp(),
           lease_token = NULL,
           lease_expires_at = NULL,
           lease_heartbeat_at = NULL
       FROM agent_conversations AS conversation
       WHERE turn.id = $3
         AND turn.conversation_id = $2
         AND conversation.id = turn.conversation_id
         AND conversation.owner_id = $1
         AND turn.status = 'in_progress'
         AND turn.lease_token = $5
         AND turn.lease_epoch = $6
         AND turn.lease_expires_at > clock_timestamp()`,
      [ownerId, conversationId, turnId, status, lease.token, lease.epoch]
    );
    if (result.rowCount !== 1) throw new AgentTurnLeaseLostError();
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function failAgentTurn(
  ownerId: string,
  conversationId: string,
  turnId: string,
  message: string,
  lease: AgentTurnLease
) {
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
      throw new AgentConversationNotFoundError();
    }
    await assertAgentTurnLease(
      client,
      ownerId,
      conversationId,
      turnId,
      lease,
      true
    );
    await appendAgentEventInTransaction(
      client,
      ownerId,
      conversationId,
      turnId,
      { role: "assistant", content: message }
    );
    const result = await client.query(
      `UPDATE agent_conversation_turns AS turn
       SET status = 'failed',
           completed_at = clock_timestamp(),
           lease_token = NULL,
           lease_expires_at = NULL,
           lease_heartbeat_at = NULL
       FROM agent_conversations AS conversation
       WHERE turn.id = $3
         AND turn.conversation_id = $2
         AND conversation.id = turn.conversation_id
         AND conversation.owner_id = $1
         AND turn.status = 'in_progress'
         AND turn.lease_token = $4
         AND turn.lease_epoch = $5
         AND turn.lease_expires_at > clock_timestamp()`,
      [ownerId, conversationId, turnId, lease.token, lease.epoch]
    );
    if (result.rowCount !== 1) throw new AgentTurnLeaseLostError();
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

