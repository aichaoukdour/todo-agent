import "server-only";
import type { infer as Infer } from "zod";
import { getPool } from "../db";
import {
  TaskInput,
  TaskPatch,
  type SortDirection,
  type Task,
  type TaskSortBy,
} from "./model";

type TaskRow = {
  id: string;
  title: string;
  priority: Task["priority"];
  due: string | null;
  time: string;
  status: Task["status"];
  tag: string;
  notes: string;
  created_at: Date | string;
  updated_at: Date | string;
  completed_at: Date | string | null;
};

const taskColumns = `
  id::text, title, priority, due::text,
  COALESCE(TO_CHAR(scheduled_time, 'HH24:MI'), '') AS time,
  status, tag, notes,
  created_at, updated_at, completed_at
`;

function getTodayInParis(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

function mapTaskRow(row: TaskRow): Task {
  return {
    id: row.id,
    title: row.title,
    priority: row.priority,
    due: row.due ?? "",
    time: row.time,
    status: row.status,
    tag: row.tag,
    notes: row.notes,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : "",
  };
}

export async function getTasks(ownerId: string): Promise<Task[]> {
  const result = await getPool().query<TaskRow>(
    `SELECT ${taskColumns} FROM tasks WHERE owner_id = $1 ORDER BY id`,
    [ownerId]
  );
  return result.rows.map(mapTaskRow);
}

export async function addTask(
  ownerId: string,
  input: Infer<typeof TaskInput>
): Promise<Task> {
  const result = await getPool().query<TaskRow>(
    `INSERT INTO tasks (owner_id, title, priority, due, scheduled_time, status, tag, notes, completed_at)
     VALUES ($1, $2, $3, NULLIF($4, '')::date, NULLIF($5, '')::time, $6, $7, $8,
       CASE WHEN $6 = 'Done' THEN NOW() ELSE NULL END)
     RETURNING ${taskColumns}`,
    [
      ownerId,
      input.title,
      input.priority ?? "Medium",
      input.due || (input.time ? getTodayInParis() : ""),
      input.time ?? "",
      input.status ?? "To do",
      input.tag ?? "",
      input.notes ?? "",
    ]
  );
  return mapTaskRow(result.rows[0]);
}

export async function updateTask(
  ownerId: string,
  taskId: string,
  patch: Infer<typeof TaskPatch>
): Promise<Task | null> {
  const assignments: string[] = [];
  const values: string[] = [];
  const addAssignment = (column: string, value: string) => {
    values.push(value);
    assignments.push(`${column} = $${values.length}`);
  };

  if (patch.title !== undefined) addAssignment("title", patch.title);
  if (patch.priority !== undefined) addAssignment("priority", patch.priority);
  if (patch.due !== undefined) {
    values.push(patch.due);
    assignments.push(`due = NULLIF($${values.length}, '')::date`);
    if (!patch.due && patch.time === undefined) assignments.push("scheduled_time = NULL");
  }
  if (patch.time !== undefined) {
    if (patch.time && patch.due === undefined) {
      values.push(getTodayInParis());
      assignments.push(`due = COALESCE(due, $${values.length}::date)`);
    }
    values.push(patch.time);
    assignments.push(`scheduled_time = NULLIF($${values.length}, '')::time`);
  }
  if (patch.status !== undefined) {
    addAssignment("status", patch.status);
    assignments.push(
      patch.status === "Done"
        ? "completed_at = NOW()"
        : "completed_at = NULL"
    );
  }
  if (patch.tag !== undefined) addAssignment("tag", patch.tag);
  if (patch.notes !== undefined) addAssignment("notes", patch.notes);
  assignments.push("updated_at = NOW()");

  values.push(taskId, ownerId);
  const result = await getPool().query<TaskRow>(
    `UPDATE tasks SET ${assignments.join(", ")}
     WHERE id::text = $${values.length - 1} AND owner_id = $${values.length}
     RETURNING ${taskColumns}`,
    values
  );
  return result.rows[0] ? mapTaskRow(result.rows[0]) : null;
}

export async function sortTasks(
  ownerId: string,
  by: TaskSortBy,
  direction: SortDirection
): Promise<Task[]> {
  const sortExpressions: Record<TaskSortBy, string> = {
    title: "title",
    priority: "CASE priority WHEN 'Urgent' THEN 0 WHEN 'High' THEN 1 WHEN 'Medium' THEN 2 ELSE 3 END",
    due: "due",
    status: "CASE status WHEN 'To do' THEN 0 WHEN 'In progress' THEN 1 ELSE 2 END",
  };
  const order = direction === "ascending" ? "ASC" : "DESC";
  const nullOrdering = by === "due" ? " NULLS LAST" : "";
  const result = await getPool().query<TaskRow>(
    `SELECT ${taskColumns} FROM tasks WHERE owner_id = $1
     ORDER BY ${sortExpressions[by]} ${order}${nullOrdering}, id`,
    [ownerId]
  );
  return result.rows.map(mapTaskRow);
}
