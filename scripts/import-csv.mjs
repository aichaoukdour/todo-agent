import { readFile } from "node:fs/promises";
import nextEnv from "@next/env";
import { Pool } from "pg";
import { getCsvFormat, getCsvTask, parseCsv } from "./csv-utils.mjs";
import { getVerifiedOwnerId, parseOwnerEmailArgument } from "./import-owner.mjs";
import { isValidDateOnly } from "../lib/tasks/date-validation.mjs";

const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const [filePath, ...ownerArgs] = process.argv.slice(2);
if (!filePath || filePath.startsWith("--")) {
  throw new Error("Usage: npm run db:import -- <tasks.csv> --owner-email <verified-account-email>");
}
const ownerEmail = parseOwnerEmailArgument(ownerArgs);
if (!process.env.DATABASE_URL) {
  throw new Error("Set DATABASE_URL before importing tasks.");
}

const rows = parseCsv(await readFile(filePath, "utf8"));
const format = getCsvFormat(rows[0]);

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const client = await pool.connect();
try {
  await client.query("BEGIN");
  const ownerId = await getVerifiedOwnerId(client, ownerEmail);
  for (const [index, row] of rows.slice(1).entries()) {
    const expectedLength = format.scheduledTime ? 7 : format.timestamps ? 9 : 6;
    if (row.length !== expectedLength) {
      throw new Error(`CSV row ${index + 2} has ${row.length} columns; expected ${expectedLength}.`);
    }
    const task = getCsvTask(row, format);
    if (!task.title.trim()) throw new Error(`CSV row ${index + 2} has no task title.`);
    if (task.due && !isValidDateOnly(task.due)) {
      throw new Error(`CSV row ${index + 2} has an invalid due date.`);
    }
    if (task.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(task.time)) {
      throw new Error(`CSV row ${index + 2} has an invalid scheduled time.`);
    }
    if (task.time && !task.due) {
      throw new Error(`CSV row ${index + 2} has a scheduled time but no due date.`);
    }
    await client.query(
      `INSERT INTO tasks (
         owner_id, title, priority, due, scheduled_time, status, tag, notes,
         created_at, updated_at, completed_at
       ) VALUES (
         $1, $2, $3, NULLIF($4, '')::date, NULLIF($5, '')::time, $6, $7, $8,
         COALESCE(NULLIF($9, '')::timestamptz, NOW()),
         COALESCE(NULLIF($10, '')::timestamptz, NOW()),
         COALESCE(NULLIF($11, '')::timestamptz, CASE WHEN $6 = 'Done' THEN NOW() ELSE NULL END)
       )`,
      [
        ownerId,
        task.title.trim(),
        task.priority || "Medium",
        task.due,
        task.time,
        task.status || "To do",
        task.tag.trim(),
        task.notes.trim(),
        task.createdAt,
        task.updatedAt,
        task.completedAt,
      ]
    );
  }
  await client.query("COMMIT");
  console.log(`Imported ${rows.length - 1} tasks.`);
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await pool.end();
}
