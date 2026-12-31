import "server-only";
import type { ChatCompletionTool } from "groq-sdk/resources/chat/completions";
import { z } from "zod";
import {
  addTask,
  cancelDelete as cancelDeleteInDatabase,
  confirmDelete as confirmDeleteInDatabase,
  getTaskById,
  getTasks,
  prepareDelete,
  TaskInput,
  TaskPatch,
  taskPriorities,
  taskSortFields,
  taskStatuses,
  updateTask,
  type Task,
  type TaskSortBy,
  type SortDirection,
  type DeleteConfirmation,
} from "./tasks";
import {
  withAgentTurnToolEffect,
  type AgentTurnLease,
} from "./agent-turn-lease";

const UpdateInput = z
  .object({ id: z.string().min(1), ...TaskPatch.shape })
  .strict()
  .refine(
    (input) => Object.keys(input).some((key) => key !== "id"),
    "Provide at least one field to update."
  );
const ListInput = z
  .object({
    cursor: z.string().regex(/^(0|[1-9]\d*)$/).nullable().optional(),
  })
  .strict();
const DeleteInput = z.object({ id: z.string().min(1) }).strict();
const SortInput = z
  .object({
    by: z.enum(taskSortFields),
    direction: z.enum(["ascending", "descending"]).default("ascending"),
  })
  .strict();

export const taskTools: ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "list_tasks",
      description: "List one page of the user's tasks. If nextCursor is returned and more tasks are needed, call again with that cursor.",
      parameters: {
        type: "object",
        properties: {
          cursor: {
            type: ["string", "null"],
            description: "Cursor returned by a previous list_tasks call, or null for the first page",
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "add_task",
      description: "Add one task to PostgreSQL.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "The task title" },
          priority: { type: "string", enum: [...taskPriorities] },
          due: { type: "string", description: "Due date as YYYY-MM-DD, or empty" },
          time: { type: "string", description: "Optional local scheduled time as HH:MM in 24-hour format, or empty" },
          status: { type: "string", enum: [...taskStatuses] },
          tag: { type: "string", description: "Task category label" },
          notes: { type: "string" },
        },
        required: ["title"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "update_task",
      description: "Edit fields on an existing task using its exact task ID.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "Exact task ID" },
          title: { type: "string" },
          priority: { type: "string", enum: [...taskPriorities] },
          due: { type: "string", description: "YYYY-MM-DD or empty" },
          time: { type: "string", description: "Scheduled time as HH:MM in 24-hour format, or empty to clear it" },
          status: { type: "string", enum: [...taskStatuses] },
          tag: { type: "string", description: "Task category label" },
          notes: { type: "string" },
        },
        required: ["id"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "request_delete_confirmation",
      description:
        "Prepare to delete a task. This only requests confirmation; it never deletes the task.",
      parameters: {
        type: "object",
        properties: { id: { type: "string", description: "Exact task ID" } },
        required: ["id"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "sort_tasks",
      description: "Sort tasks by title, priority, due date, or status.",
      parameters: {
        type: "object",
        properties: {
          by: { type: "string", enum: [...taskSortFields] },
          direction: { type: "string", enum: ["ascending", "descending"] },
        },
        required: ["by"],
        additionalProperties: false,
      },
    },
  },
];

export async function runTaskTool(
  ownerId: string,
  timeZone: string,
  name: string,
  input: unknown,
  conversation: {
    conversationId: string;
    turnId: string;
    lease: AgentTurnLease;
    toolCallId: string;
  }
): Promise<{
  result: unknown;
  confirmation?: DeleteConfirmation;
  taskSort?: { by: TaskSortBy; direction: SortDirection };
}> {
  switch (name) {
    case "list_tasks":
      {
        const { cursor } = ListInput.parse(input);
        return { result: await getTasks(ownerId, cursor ?? undefined, 100) };
      }

    case "add_task":
      return withAgentTurnToolEffect(
        ownerId,
        conversation.conversationId,
        conversation.turnId,
        conversation.lease,
        conversation.toolCallId,
        name,
        async (client) => ({
          result: await addTask(
            ownerId,
            TaskInput.parse(input),
            timeZone,
            client
          ),
        })
      );

    case "update_task": {
      const { id, ...patch } = UpdateInput.parse(input);
      return withAgentTurnToolEffect(
        ownerId,
        conversation.conversationId,
        conversation.turnId,
        conversation.lease,
        conversation.toolCallId,
        name,
        async (client) => {
          const task = await updateTask(
            ownerId,
            id,
            TaskPatch.parse(patch),
            timeZone,
            client
          );
          return {
            result: task ? { updated: task } : { error: "Task not found" },
          };
        }
      );
    }

    case "request_delete_confirmation": {
      const { id } = DeleteInput.parse(input);
      return withAgentTurnToolEffect(
        ownerId,
        conversation.conversationId,
        conversation.turnId,
        conversation.lease,
        conversation.toolCallId,
        name,
        async (client) => {
          const task = await getTaskById(ownerId, id, client);
          if (!task) return { result: { error: "Task not found" } };
          const confirmation = await prepareDelete(
            ownerId,
            task,
            conversation.conversationId,
            conversation.turnId,
            client
          );
          return {
            result: {
              confirmation_required: true,
              task_id: task.id,
              title: task.title,
              instruction: "Wait for the user to confirm before deleting.",
            },
            confirmation,
          };
        }
      );
    }

    case "sort_tasks": {
      const { by, direction } = SortInput.parse(input);
      return {
        result: { sorted: true, by, direction },
        taskSort: { by, direction },
      };
    }

    default:
      return { result: { error: `Unknown tool: ${name}` } };
  }
}

export async function confirmDelete(
  ownerId: string,
  conversationId: string,
  token: string
): Promise<Pick<Task, "id" | "title"> | null> {
  return confirmDeleteInDatabase(ownerId, conversationId, token);
}

export async function cancelDelete(
  ownerId: string,
  conversationId: string,
  token: string
): Promise<boolean> {
  return cancelDeleteInDatabase(ownerId, conversationId, token);
}
