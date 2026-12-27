import { z } from "zod";
import { isValidDateOnly } from "./date-validation.mjs";

export const taskPriorities = ["Urgent", "High", "Medium", "Low"] as const;
export const taskStatuses = ["To do", "In progress", "Done"] as const;
export const taskSortFields = ["title", "priority", "due", "status"] as const;

const Priority = z.enum(taskPriorities);
const Status = z.enum(taskStatuses);
const Due = z.union([
  z.string().refine(isValidDateOnly, "Due date must be a valid YYYY-MM-DD date."),
  z.literal(""),
]);
const Time = z.union([z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), z.literal("")]);

const taskFields = z.object({
  title: z.string().trim().min(1).max(200),
  priority: Priority,
  due: Due,
  time: Time,
  status: Status,
  tag: z.string().trim().max(40),
  notes: z.string().trim().max(500),
});

export const TaskInput = taskFields
  .partial({ priority: true, due: true, time: true, status: true, tag: true, notes: true })
  .strict();

export const TaskPatch = taskFields.partial().strict();

export type Task = z.infer<typeof taskFields> & {
  id: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string;
};

export type DeleteConfirmation = {
  token: string;
  taskId: string;
  title: string;
};

export type TaskSortBy = (typeof taskSortFields)[number];
export type SortDirection = "ascending" | "descending";

export type TaskStats = {
  totalTasks: number;
  openTasks: number;
  dueTodayCount: number;
  datedTaskCount: number;
  categories: { tag: string; count: number }[];
};
