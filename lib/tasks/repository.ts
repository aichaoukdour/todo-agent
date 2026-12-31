import "server-only";
import type { infer as Infer } from "zod";
import type { PoolClient } from "pg";
import { getPool } from "../db";
import {
  TaskInput,
  TaskPatch,
  type TaskStats,
  type Task,
  type TaskSortBy,
  type SortDirection,
} from "./model";
import { isValidDateRange } from "./date-validation.mjs";
import { resolveScheduleUpdate } from "./schedule-update.mjs";
import { getCurrentDateInTimeZone } from "../application-timezone.mjs";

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

export async function getTasks(
  ownerId: string,
  cursor: string | undefined,
  limit: number,
  options: {
    search?: string;
    tag?: string;
    sortBy?: TaskSortBy;
    direction?: SortDirection;
  } = {}
): Promise<{ tasks: Task[]; nextCursor: string | null; total: number }> {
  const offset = cursor ? Number(cursor) : 0;
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new Error("Task page cursor is invalid.");
  }
  const conditions = ["owner_id = $1"];
  const values: (string | number)[] = [ownerId];

  if (options.search) {
    values.push(options.search);
    const parameter = `$${values.length}`;
    conditions.push(
      `(POSITION(LOWER(${parameter}) IN LOWER(title)) > 0 OR ` +
        `POSITION(LOWER(${parameter}) IN LOWER(tag)) > 0 OR ` +
        `POSITION(LOWER(${parameter}) IN LOWER(notes)) > 0 OR ` +
        `POSITION(LOWER(${parameter}) IN LOWER(priority)) > 0 OR ` +
        `POSITION(LOWER(${parameter}) IN LOWER(status)) > 0)`
    );
  }
  if (options.tag !== undefined) {
    values.push(options.tag);
    conditions.push(`tag = $${values.length}`);
  }

  const whereClause = conditions.join(" AND ");
  const sortExpressions: Record<TaskSortBy, string> = {
    title: "title",
    priority:
      "CASE priority WHEN 'Urgent' THEN 0 WHEN 'High' THEN 1 WHEN 'Medium' THEN 2 ELSE 3 END",
    due: "due",
    status: "CASE status WHEN 'To do' THEN 0 WHEN 'In progress' THEN 1 ELSE 2 END",
  };
  const direction =
    options.direction === "descending" ? "DESC" : "ASC";
  const orderBy = options.sortBy
    ? `${sortExpressions[options.sortBy]} ${direction}${
        options.sortBy === "due" ? " NULLS LAST" : ""
      }, id ASC`
    : "id ASC";
  const pool = getPool();
  const [pageResult, countResult] = await Promise.all([
    pool.query<TaskRow>(
      `SELECT ${taskColumns} FROM tasks
       WHERE ${whereClause}
       ORDER BY ${orderBy}
       LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, limit + 1, offset]
    ),
    pool.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM tasks WHERE ${whereClause}`,
      values
    ),
  ]);
  const hasMore = pageResult.rows.length > limit;
  const rows = hasMore ? pageResult.rows.slice(0, limit) : pageResult.rows;
  const total = Number(countResult.rows[0]?.total ?? 0);

  return {
    tasks: rows.map(mapTaskRow),
    nextCursor: hasMore ? String(offset + rows.length) : null,
    total,
  };
}

export async function getTaskStats(ownerId: string, timeZone: string): Promise<TaskStats> {
  const result = await getPool().query<{
    total_tasks: string;
    open_tasks: string;
    due_today_count: string;
    dated_task_count: string;
    categories: { tag: string; count: number }[];
  }>(
    `SELECT
       COUNT(*)::text AS total_tasks,
       COUNT(*) FILTER (WHERE status <> 'Done')::text AS open_tasks,
       COUNT(*) FILTER (WHERE due = $2::date AND status <> 'Done')::text AS due_today_count,
       COUNT(*) FILTER (WHERE due IS NOT NULL)::text AS dated_task_count,
       COALESCE((
         SELECT json_agg(json_build_object('tag', category.tag, 'count', category.task_count)
                         ORDER BY category.tag)
         FROM (
           SELECT tag, COUNT(*)::int AS task_count
           FROM tasks
           WHERE owner_id = $1 AND tag <> ''
           GROUP BY tag
         ) AS category
       ), '[]'::json) AS categories
     FROM tasks
     WHERE owner_id = $1`,
    [ownerId, getCurrentDateInTimeZone(timeZone)]
  );
  const stats = result.rows[0];
  return {
    totalTasks: Number(stats.total_tasks),
    openTasks: Number(stats.open_tasks),
    dueTodayCount: Number(stats.due_today_count),
    datedTaskCount: Number(stats.dated_task_count),
    categories: stats.categories,
  };
}

export async function getCalendarTasks(
  ownerId: string,
  startDate: string,
  endDate: string
): Promise<Task[]> {
  if (!isValidDateRange(startDate, endDate)) {
    throw new Error("Calendar date range must contain at most 42 ordered days.");
  }

  const result = await getPool().query<TaskRow>(
    `SELECT ${taskColumns} FROM tasks
     WHERE owner_id = $1 AND due BETWEEN $2::date AND $3::date
     ORDER BY due, scheduled_time NULLS LAST, id`,
    [ownerId, startDate, endDate]
  );
  return result.rows.map(mapTaskRow);
}

export async function getTaskById(
  ownerId: string,
  taskId: string,
  client?: PoolClient
): Promise<Task | null> {
  const sql =
    `SELECT ${taskColumns} FROM tasks WHERE id = $1::bigint AND owner_id = $2 LIMIT 1`;
  const values = [taskId, ownerId];
  const result = client
    ? await client.query<TaskRow>(sql, values)
    : await getPool().query<TaskRow>(sql, values);
  return result.rows[0] ? mapTaskRow(result.rows[0]) : null;
}

export async function addTask(
  ownerId: string,
  input: Infer<typeof TaskInput>,
  timeZone: string,
  client?: PoolClient
): Promise<Task> {
  const sql =
    `INSERT INTO tasks (owner_id, title, priority, due, scheduled_time, status, tag, notes, completed_at)
     VALUES ($1, $2, $3, NULLIF($4, '')::date, NULLIF($5, '')::time, $6, $7, $8,
       CASE WHEN $6 = 'Done' THEN NOW() ELSE NULL END)
     RETURNING ${taskColumns}`;
  const values = [
    ownerId,
    input.title,
    input.priority ?? "Medium",
    input.due || (input.time ? getCurrentDateInTimeZone(timeZone) : ""),
    input.time ?? "",
    input.status ?? "To do",
    input.tag ?? "",
    input.notes ?? "",
  ];
  const result = client
    ? await client.query<TaskRow>(sql, values)
    : await getPool().query<TaskRow>(sql, values);
  return mapTaskRow(result.rows[0]);
}

export async function updateTask(
  ownerId: string,
  taskId: string,
  patch: Infer<typeof TaskPatch>,
  timeZone: string,
  client?: PoolClient
): Promise<Task | null> {
  const assignments: string[] = [];
  const values: string[] = [];
  const addAssignment = (column: string, value: string) => {
    values.push(value);
    assignments.push(`${column} = $${values.length}`);
  };
  const schedule = resolveScheduleUpdate(
    patch.due,
    patch.time,
    getCurrentDateInTimeZone(timeZone)
  );

  if (patch.title !== undefined) addAssignment("title", patch.title);
  if (patch.priority !== undefined) addAssignment("priority", patch.priority);
  if (schedule.due !== undefined) {
    values.push(schedule.due);
    assignments.push(`due = NULLIF($${values.length}, '')::date`);
  }
  if (schedule.dueFallback !== undefined) {
    values.push(schedule.dueFallback);
    assignments.push(`due = COALESCE(due, $${values.length}::date)`);
  }
  if (schedule.time !== undefined) {
    values.push(schedule.time);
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
  const sql =
    `UPDATE tasks SET ${assignments.join(", ")}
     WHERE id = $${values.length - 1}::bigint AND owner_id = $${values.length}
     RETURNING ${taskColumns}`;
  const result = client
    ? await client.query<TaskRow>(sql, values)
    : await getPool().query<TaskRow>(sql, values);
  return result.rows[0] ? mapTaskRow(result.rows[0]) : null;
}

