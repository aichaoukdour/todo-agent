import "server-only";
import type { ChatCompletionTool } from "groq-sdk/resources/chat/completions";
import { z } from "zod";
import {
  addTask,
  confirmDelete as confirmDeleteInDatabase,
  getTasks,
  prepareDelete,
  sortTasks,
  TaskInput,
  TaskPatch,
  taskPriorities,
  taskSortFields,
  taskStatuses,
  updateTask,
  type Task,
  type DeleteConfirmation,
} from "./tasks";

const UpdateInput = z
  .object({ id: z.string().min(1), ...TaskPatch.shape })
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
      description: "List the tasks currently stored in PostgreSQL.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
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
  name: string,
  input: unknown
): Promise<{
  result: unknown;
  confirmation?: DeleteConfirmation;
  taskOrder?: string[];
}> {
  switch (name) {
    case "list_tasks":
      return { result: await getTasks(ownerId) };

    case "add_task":
      return { result: await addTask(ownerId, TaskInput.parse(input)) };

    case "update_task": {
      const { id, ...patch } = UpdateInput.parse(input);
      const task = await updateTask(ownerId, id, TaskPatch.parse(patch));
      return { result: task ? { updated: task } : { error: "Task not found" } };
    }

    case "request_delete_confirmation": {
      const { id } = DeleteInput.parse(input);
      const task = (await getTasks(ownerId)).find((item) => item.id === id);
      if (!task) return { result: { error: "Task not found" } };
      const confirmation = await prepareDelete(ownerId, task);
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

    case "sort_tasks": {
      const { by, direction } = SortInput.parse(input);
      const sortedTasks = await sortTasks(ownerId, by, direction);
      return {
        result: { sorted: sortedTasks, by, direction },
        taskOrder: sortedTasks.map((task) => task.id),
      };
    }

    default:
      return { result: { error: `Unknown tool: ${name}` } };
  }
}

export async function confirmDelete(
  ownerId: string,
  token: string
): Promise<Pick<Task, "id" | "title"> | null> {
  return confirmDeleteInDatabase(ownerId, token);
}
