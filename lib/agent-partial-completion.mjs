/**
 * @typedef {{ action: "added" | "updated", taskId: string, title: string }} CompletedTaskMutation
 */

/**
 * @param {string} toolName
 * @param {unknown} result
 * @returns {CompletedTaskMutation | null}
 */
export function getCompletedTaskMutation(toolName, result) {
  if (typeof result !== "object" || result === null) return null;

  const task =
    toolName === "add_task"
      ? result
      : toolName === "update_task" &&
          "updated" in result &&
          typeof result.updated === "object" &&
          result.updated !== null
        ? result.updated
        : null;
  if (
    !task ||
    !("id" in task) ||
    typeof task.id !== "string" ||
    !("title" in task) ||
    typeof task.title !== "string"
  ) {
    return null;
  }

  return {
    action: toolName === "add_task" ? "added" : "updated",
    taskId: task.id,
    title: task.title,
  };
}

/**
 * @param {{ role: string, content?: string, requestId?: string }[] | null} messages
 * @param {string | undefined} requestId
 * @param {string} content
 */
export function getStoredAgentFailureState(messages, requestId, content) {
  const userMessage = messages?.at(-2);
  const assistantMessage = messages?.at(-1);
  const requestWasStored =
    userMessage?.role === "user" &&
    userMessage.requestId === requestId &&
    userMessage.content === content &&
    assistantMessage?.role === "assistant";

  return {
    requestWasStored: Boolean(requestWasStored),
    hasPartialCompletion:
      Boolean(requestWasStored) &&
      typeof assistantMessage?.content === "string" &&
      assistantMessage.content.startsWith("Partial completion:"),
  };
}

/**
 * @param {{ role: string, content?: string, requestId?: string }[] | null} messages
 * @param {string | undefined} requestId
 * @param {string} content
 * @param {string | undefined} responseCode
 */
export function shouldRefreshDashboardAfterAgentFailure(
  messages,
  requestId,
  content,
  responseCode
) {
  return (
    responseCode === "AGENT_TURN_INTERRUPTED" ||
    getStoredAgentFailureState(messages, requestId, content).hasPartialCompletion
  );
}

/**
 * @param {string} toolCallId
 * @param {string} toolName
 * @param {unknown} result
 * @param {(event: { role: "tool", tool_call_id: string, content: string }) => Promise<void>} persistEvent
 * @param {(mutation: CompletedTaskMutation) => void} [onTaskMutation]
 * @returns {Promise<{ role: "tool", tool_call_id: string, content: string }>}
 */
export async function persistAgentToolResult(
  toolCallId,
  toolName,
  result,
  persistEvent,
  onTaskMutation
) {
  const event = {
    role: "tool",
    tool_call_id: toolCallId,
    content: JSON.stringify(result),
  };
  await persistEvent(event);

  const completedMutation = getCompletedTaskMutation(toolName, result);
  if (completedMutation) onTaskMutation?.(completedMutation);
  return event;
}

/**
 * @param {CompletedTaskMutation[]} mutations
 * @param {string} failureMessage
 */
export function formatPartialTaskFailure(mutations, failureMessage) {
  if (mutations.length === 0) return failureMessage;

  const completedChanges = mutations
    .slice(0, 4)
    .map(
      ({ action, title, taskId }) =>
        `${action} "${title}" (task ID ${taskId})`
    );
  const additionalCount = mutations.length - completedChanges.length;
  const additionalChanges =
    additionalCount > 0 ? `; and ${additionalCount} more` : "";
  const noun = mutations.length === 1 ? "change was" : "changes were";

  return `Partial completion: ${mutations.length} task ${noun} saved (${completedChanges.join("; ")}${additionalChanges}). ${failureMessage} This request will not be automatically repeated. Check these task changes before starting another request.`;
}

/**
 * @param {{ tool_name: string, result: unknown }[]} effects
 */
export function getCommittedTaskMutations(effects) {
  return effects.flatMap((effect) => {
    const toolResult =
      typeof effect.result === "object" &&
      effect.result !== null &&
      "result" in effect.result
        ? effect.result.result
        : undefined;
    const mutation = getCompletedTaskMutation(effect.tool_name, toolResult);
    return mutation ? [mutation] : [];
  });
}

/**
 * @param {{ tool_name: string, result: unknown }[]} effects
 */
export function formatInterruptedAgentFailure(effects) {
  const mutations = getCommittedTaskMutations(effects);
  if (mutations.length > 0) {
    return formatPartialTaskFailure(
      mutations,
      "The agent process stopped before completing this request."
    );
  }

  return "This agent request was interrupted. No committed task changes were found. The request will not be automatically repeated.";
}
