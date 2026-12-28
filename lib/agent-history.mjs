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
