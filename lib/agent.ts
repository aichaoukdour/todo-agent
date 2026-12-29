
import "server-only";
import type { ChatCompletionMessageParam } from "groq-sdk/resources/chat/completions";
import { APIConnectionError } from "groq-sdk";
import {
  getGroqClient,
  getModel,
  getOpenRouterClient,
  getOpenRouterModel,
} from "./llm";
import { runTaskTool, taskTools } from "./tools";
import type { DeleteConfirmation } from "./tasks";
import type { PersistedAgentEvent } from "./agent-conversations";
import {
  persistAgentToolResult,
  type CompletedTaskMutation,
} from "./agent-partial-completion.mjs";
import {
  AgentTurnLeaseLostError,
  assertActiveAgentTurnLease,
  type AgentTurnLease,
} from "./agent-turn-lease";
import { getGroqDevelopmentSimulationError } from "./groq-dev-simulation.mjs";
import {
  getDateInTimeZone,
  getCurrentDateInTimeZone,
} from "./application-timezone.mjs";

export type AgentMessage = Extract<
  ChatCompletionMessageParam,
  { role: "user" | "assistant" | "tool" }
>;

type AgentToolCall = NonNullable<
  Extract<
    ChatCompletionMessageParam,
    { role: "assistant" }
  >["tool_calls"]
>[number];

export type AgentResult = {
  message: string;
  confirmation?: DeleteConfirmation;
  taskSort?: {
    by: "title" | "priority" | "due" | "status";
    direction: "ascending" | "descending";
  };
};

function createSystemPrompt(
  today: string,
  tomorrow: string,
  yesterday: string,
  timeZone: string
): string {
  return `You are the task assistant for a PostgreSQL-backed task list.
The user's timezone is ${timeZone}. Today is ${today}, tomorrow is ${tomorrow}, and yesterday was ${yesterday} in that timezone.
Interpret today, tomorrow, yesterday, and other relative calendar dates using the user's local calendar in this timezone. Do not calculate relative dates by adding fixed 24-hour durations across daylight-saving changes.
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

function shouldFallbackToOpenRouter(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;

  if (error instanceof APIConnectionError) return true;

  const status =
    "status" in error
      ? (error as { status?: number }).status
      : undefined;

  return (
    status === 408 ||
    status === 429 ||
    (typeof status === "number" && status >= 500)
  );
}

export async function runAgent(
  ownerId: string,
  timeZone: string,
  conversationId: string,
  turnId: string,
  history: AgentMessage[],
  persistEvent: (event: PersistedAgentEvent) => Promise<void>,
  onTaskMutation: ((mutation: CompletedTaskMutation) => void) | undefined,
  lease: AgentTurnLease,
  signal: AbortSignal
): Promise<AgentResult> {
  let taskSort: AgentResult["taskSort"];

  const today = getCurrentDateInTimeZone(timeZone);

  const messages: ChatCompletionMessageParam[] = [
    {
      role: "system",
      content: createSystemPrompt(
        today,
        getDateInTimeZone(timeZone, 1),
        getDateInTimeZone(timeZone, -1),
        timeZone
      ),
    },
    ...history,
  ];

  const simulatedError = getGroqDevelopmentSimulationError(
    process.env.GROQ_DEV_SIMULATION,
    process.env.NODE_ENV
  );

  if (simulatedError) throw simulatedError;

  for (let round = 0; round < 6; round += 1) {
    signal.throwIfAborted();

    await assertActiveAgentTurnLease(
      ownerId,
      conversationId,
      turnId,
      lease
    );

    const request = {
      messages,
      tools: taskTools,
      tool_choice: "auto" as const,
      parallel_tool_calls: false,
      max_completion_tokens: 1200,
      stream: false as const,
    };

    let response;

    try {
      response = await getGroqClient().chat.completions.create(
        { ...request, model: getModel() },
        { signal }
      );

      console.info("[agent provider] Groq");
    } catch (error) {
      signal.throwIfAborted();

      if (!shouldFallbackToOpenRouter(error)) {
        throw error;
      }

      console.info(
        "[agent provider] Groq failed; switching to OpenRouter",
        {
          status:
            error && typeof error === "object" && "status" in error
              ? error.status
              : undefined,
          model: getOpenRouterModel(),
        }
      );

      try {
        const openRouterRequest = {
          ...request,
          model: getOpenRouterModel(),
        } as import("openai").default.Chat.Completions.ChatCompletionCreateParamsNonStreaming;

        response = await getOpenRouterClient().chat.completions.create(
          openRouterRequest,
          { signal }
        );

        console.info("[agent provider] OpenRouter");
      } catch (fallbackError) {
        if (
          fallbackError &&
          typeof fallbackError === "object"
        ) {
          Object.defineProperty(fallbackError, "provider", {
            value: "openrouter",
            configurable: true,
          });
        }

        throw fallbackError;
      }
    }

    const rawAssistant = response.choices[0]?.message;

    if (!rawAssistant) {
      throw new Error("The model returned an empty response");
    }

    // Keep only function tool calls supported by this agent.
    const toolCalls: AgentToolCall[] = (
      rawAssistant.tool_calls ?? []
    ).filter(
      (call) => call.type === "function"
    ) as unknown as AgentToolCall[];

    const assistant = {
      content: rawAssistant.content,
      tool_calls: toolCalls,
    };

    if (!toolCalls.length) {
      const message =
        assistant.content?.trim() || "I could not form a response.";

      signal.throwIfAborted();

      await persistEvent({ role: "assistant", content: message });

      return {
        message,
        ...(taskSort ? { taskSort } : {}),
      };
    }

    const assistantMessage = {
      role: "assistant",
      content: assistant.content,
      tool_calls: toolCalls,
    } satisfies Extract<
      ChatCompletionMessageParam,
      { role: "assistant" }
    >;

    messages.push(assistantMessage);

    signal.throwIfAborted();

    await persistEvent(assistantMessage);

    for (const toolCall of toolCalls) {
      let result: {
        result: unknown;
        confirmation?: DeleteConfirmation;
        taskSort?: AgentResult["taskSort"];
      };

      try {
        signal.throwIfAborted();

        await assertActiveAgentTurnLease(
          ownerId,
          conversationId,
          turnId,
          lease
        );

        signal.throwIfAborted();

        const args = JSON.parse(toolCall.function.arguments || "{}");

        result = await runTaskTool(
          ownerId,
          timeZone,
          toolCall.function.name,
          args,
          {
            conversationId,
            turnId,
            lease,
            toolCallId: toolCall.id,
          }
        );

        signal.throwIfAborted();
      } catch (error) {
        if (
          signal.aborted ||
          error instanceof AgentTurnLeaseLostError
        ) {
          throw error;
        }

        result = {
          result: {
            error:
              error instanceof Error
                ? error.message
                : "Invalid tool input",
          },
        };
      }

      signal.throwIfAborted();

      const toolMessage = await persistAgentToolResult(
        toolCall.id,
        toolCall.function.name,
        result.result,
        persistEvent,
        onTaskMutation
      ) satisfies Extract<
        ChatCompletionMessageParam,
        { role: "tool" }
      >;

      messages.push(toolMessage);

      if (result.confirmation) {
        const message = `Please confirm deleting "${result.confirmation.title}".`;

        signal.throwIfAborted();

        await persistEvent({
          role: "assistant",
          content: message,
        });

        return {
          message,
          confirmation: result.confirmation,
        };
      }

      if (result.taskSort) {
        taskSort = result.taskSort;
      }
    }
  }

  const message =
    "I could not finish that command. Please try a simpler request.";

  await persistEvent({
    role: "assistant",
    content: message,
  });

  return {
    message,
    ...(taskSort ? { taskSort } : {}),
  };
}
