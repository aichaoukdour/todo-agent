import "server-only";
import type { ChatCompletionMessageParam } from "groq-sdk/resources/chat/completions";
import { getGroqClient, getModel } from "./llm";
import { runTaskTool, taskTools, type DeleteConfirmation } from "./tools";

export type AgentMessage = { role: "user" | "assistant"; content: string };

export type AgentResult = {
  message: string;
  confirmation?: DeleteConfirmation;
};

const systemPrompt = `You are the task assistant for a PostgreSQL-backed task list.
Help the user list, add, edit, sort, and find tasks. Use tools for every task lookup or change; never claim a change succeeded unless a tool confirms it.
Task priorities are Urgent, High, Medium, and Low. Category is represented by the tag field in task tools.
For a daily plan, list the tasks first and suggest an ordered plan without changing the database unless the user separately asks for a change.
When changing a task, use its exact ID. If the user identifies a task by title, call list_tasks first and use the matching ID. Ask a short clarifying question if more than one task matches.
For every deletion, call request_delete_confirmation. This only prepares a confirmation request; the server will delete the task only after the user presses the confirmation button. Never say the task was deleted before that happens.
Keep replies brief and clear. Do not invent tasks or task data.`;

export async function runAgent(messagesFromUser: AgentMessage[]): Promise<AgentResult> {
  const messages: ChatCompletionMessageParam[] = [
    { role: "system", content: systemPrompt },
    ...messagesFromUser.map((message) => ({
      role: message.role,
      content: message.content,
    })),
  ];

  const client = getGroqClient();

  for (let round = 0; round < 6; round += 1) {
    const response = await client.chat.completions.create({
      model: getModel(),
      messages,
      tools: taskTools,
      tool_choice: "auto",
      parallel_tool_calls: false,
      max_completion_tokens: 1200,
      stream: false,
    });

    const assistant = response.choices[0]?.message;
    if (!assistant) throw new Error("The model returned an empty response");

    const toolCalls = assistant.tool_calls ?? [];
    if (!toolCalls.length) {
      return { message: assistant.content?.trim() || "I could not form a response." };
    }

    messages.push({
      role: "assistant",
      content: assistant.content,
      tool_calls: toolCalls,
    });

    for (const toolCall of toolCalls) {
      let result: { result: unknown; confirmation?: DeleteConfirmation };
      try {
        const args = JSON.parse(toolCall.function.arguments || "{}");
        result = await runTaskTool(toolCall.function.name, args);
      } catch (error) {
        result = {
          result: {
            error: error instanceof Error ? error.message : "Invalid tool input",
          },
        };
      }

      if (result.confirmation) {
        return {
          message: `Please confirm deleting "${result.confirmation.title}".`,
          confirmation: result.confirmation,
        };
      }

      messages.push({
        role: "tool",
        tool_call_id: toolCall.id,
        content: JSON.stringify(result.result),
      });
    }
  }

  return {
    message: "I could not finish that command. Please try a simpler request.",
  };
}
