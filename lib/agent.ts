import "server-only";
import type { ChatCompletionMessageParam } from "groq-sdk/resources/chat/completions";
import { getGroqClient, getModel } from "./llm";
import { runTaskTool, taskTools } from "./tools";
import type { DeleteConfirmation } from "./tasks";

export type AgentMessage = { role: "user" | "assistant"; content: string };

export type AgentResult = {
  message: string;
  confirmation?: DeleteConfirmation;
  taskSort?: { by: "title" | "priority" | "due" | "status"; direction: "ascending" | "descending" };
};

function getCurrentDateInParis(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";

  return `${part("year")}-${part("month")}-${part("day")}`;
}

function createSystemPrompt(today: string): string {
  return `You are the task assistant for a PostgreSQL-backed task list.
Today's date is ${today} in the Europe/Paris timezone.
When a user gives a clock time for a task, save it in the task time field as HH:MM in 24-hour format. If a time is given without a date, use today's date. Keep the time when editing other task fields; clear it only when the user asks to remove or change the time.
For due-date questions, compare task dates with today's date: a task is due today when its due date equals today's date, overdue when its due date is earlier and its status is not Done, and upcoming when its due date is later.
When asked what is due today, identify today's tasks separately from overdue tasks. Do not describe an upcoming task as due today or an overdue task as due tomorrow.
Help the user list, add, edit, sort, and find tasks. Use tools for every task lookup or change; never claim a change succeeded unless a tool confirms it. Task list results are paginated; follow nextCursor when more pages are needed to answer completely.
Task priorities are Urgent, High, Medium, and Low. Category is represented by the tag field in task tools.
For a daily plan, list the tasks first and suggest an ordered plan without changing the database unless the user separately asks for a change.
When changing a task, use its exact ID. If the user identifies a task by title, call list_tasks first and use the matching ID. Ask a short clarifying question if more than one task matches.
For every deletion, call request_delete_confirmation. This only prepares a confirmation request; the server will delete the task only after the user presses the confirmation button. Never say the task was deleted before that happens.
Keep replies brief and clear. Do not invent tasks or task data.`;
}

export async function runAgent(
  ownerId: string,
  messagesFromUser: AgentMessage[]
): Promise<AgentResult> {
  let taskSort: AgentResult["taskSort"];
  const messages: ChatCompletionMessageParam[] = [
    { role: "system", content: createSystemPrompt(getCurrentDateInParis()) },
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
      return {
        message: assistant.content?.trim() || "I could not form a response.",
        ...(taskSort ? { taskSort } : {}),
      };
    }

    messages.push({
      role: "assistant",
      content: assistant.content,
      tool_calls: toolCalls,
    });

    for (const toolCall of toolCalls) {
      let result: {
        result: unknown;
        confirmation?: DeleteConfirmation;
        taskSort?: AgentResult["taskSort"];
      };
      try {
        const args = JSON.parse(toolCall.function.arguments || "{}");
        result = await runTaskTool(ownerId, toolCall.function.name, args);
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
      if (result.taskSort) taskSort = result.taskSort;

      messages.push({
        role: "tool",
        tool_call_id: toolCall.id,
        content: JSON.stringify(result.result),
      });
    }
  }

  return {
    message: "I could not finish that command. Please try a simpler request.",
    ...(taskSort ? { taskSort } : {}),
  };
}
