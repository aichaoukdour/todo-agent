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
  status: Task["status"];
  tag: string;
  notes: string;
  created_at: Date | string;
  updated_at: Date | string;
  completed_at: Date | string | null;
};

const taskColumns = `
  id::text, title, priority, due::text, status, tag, notes,
  created_at, updated_at, completed_at
`;

function mapTaskRow(row: TaskRow): Task {
  return {
    id: row.id,
    title: row.title,
    priority: row.priority,
    due: row.due ?? "",
    status: row.status,
    tag: row.tag,
    notes: row.notes,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : "",
  };
}

export async function getTasks(): Promise<Task[]> {
  const result = await getPool().query<TaskRow>(
    `SELECT ${taskColumns} FROM tasks ORDER BY id`
  );
  return result.rows.map(mapTaskRow);
}

export async function addTask(input: Infer<typeof TaskInput>): Promise<Task> {
  const result = await getPool().query<TaskRow>(
    `INSERT INTO tasks (title, priority, due, status, tag, notes, completed_at)
     VALUES ($1, $2, NULLIF($3, '')::date, $4, $5, $6,
       CASE WHEN $4 = 'Done' THEN NOW() ELSE NULL END)
     RETURNING ${taskColumns}`,
    [
      input.title,
      input.priority ?? "Medium",
      input.due ?? "",
      input.status ?? "To do",
      input.tag ?? "",
      input.notes ?? "",
    ]
  );
  return mapTaskRow(result.rows[0]);
}

export async function updateTask(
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

  values.push(taskId);
  const result = await getPool().query<TaskRow>(
    `UPDATE tasks SET ${assignments.join(", ")}
     WHERE id::text = $${values.length}
     RETURNING ${taskColumns}`,
    values
  );
  return result.rows[0] ? mapTaskRow(result.rows[0]) : null;
}

export async function sortTasks(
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
    `SELECT ${taskColumns} FROM tasks
     ORDER BY ${sortExpressions[by]} ${order}${nullOrdering}, id`
  );
  return result.rows.map(mapTaskRow);
}
