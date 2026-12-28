export const RECENT_TURN_LIMIT = 6;

/**
 * @param {string} conversationId
 * @param {string} ownerId
 * @param {string} requestId
 * @returns {{ text: string, values: [string, string, string] }}
 */
export function buildExistingTurnQuery(conversationId, ownerId, requestId) {
  return {
    text: `SELECT turn.id::text, turn.status
     FROM agent_conversation_turns AS turn
     JOIN agent_conversations AS conversation
       ON conversation.id = turn.conversation_id
     WHERE conversation.id = $1
       AND conversation.owner_id = $2
       AND turn.request_id = $3
     FOR UPDATE OF turn`,
    values: [conversationId, ownerId, requestId],
  };
}

/**
 * @param {string} conversationId
 * @param {string} ownerId
 * @returns {{ text: string, values: [string, string] }}
 */
export function buildActiveTurnQuery(conversationId, ownerId) {
  return {
    text: `SELECT turn.id::text
     FROM agent_conversation_turns AS turn
     JOIN agent_conversations AS conversation
       ON conversation.id = turn.conversation_id
     WHERE conversation.id = $1
       AND conversation.owner_id = $2
       AND turn.status = 'in_progress'
     LIMIT 1`,
    values: [conversationId, ownerId],
  };
}

/**
 * @param {string} conversationId
 * @param {string} ownerId
 * @param {string} currentTurnId
 * @returns {{ text: string, values: [string, string, string, number] }}
 */
export function buildRecentTurnsQuery(conversationId, ownerId, currentTurnId) {
  return {
    text: `SELECT turn.id::text
     FROM agent_conversation_turns AS turn
     JOIN agent_conversations AS conversation
       ON conversation.id = turn.conversation_id
     WHERE conversation.id = $1
       AND conversation.owner_id = $2
       AND turn.status = 'completed'
       AND turn.id < $3
     ORDER BY turn.id DESC
     LIMIT $4`,
    values: [conversationId, ownerId, currentTurnId, RECENT_TURN_LIMIT],
  };
}

/**
 * @param {{
 *   role: "user" | "assistant" | "tool",
 *   content: string | null,
 *   tool_calls: import("groq-sdk/resources/chat/completions").ChatCompletionMessageToolCall[] | null,
 *   tool_call_id: string | null
 * }} message
 * @returns {import("./agent").AgentMessage}
 */
export function toAgentMessage(message) {
  if (message.role === "user") {
    if (message.content === null) throw new Error("Stored user message has no content.");
    return { role: "user", content: message.content };
  }
  if (message.role === "tool") {
    if (message.content === null || message.tool_call_id === null) {
      throw new Error("Stored tool result is incomplete.");
    }
    return {
      role: "tool",
      content: message.content,
      tool_call_id: message.tool_call_id,
    };
  }
  if (message.tool_calls?.length) {
    return {
      role: "assistant",
      content: message.content,
      tool_calls: message.tool_calls,
    };
  }
  return { role: "assistant", content: message.content ?? "" };
}
