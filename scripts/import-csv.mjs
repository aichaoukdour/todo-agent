import { readFile } from "node:fs/promises";
import nextEnv from "@next/env";
import { Pool } from "pg";

const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const filePath = process.argv[2];
if (!filePath) {
  throw new Error("Usage: npm run db:import -- <tasks.csv>");
}
if (!process.env.DATABASE_URL) {
  throw new Error("Set DATABASE_URL before importing tasks.");
}

function parseCsv(input) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const source = input.replace(/^\uFEFF/, "");

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index += 1;
      row.push(field);
      if (row.some((value) => value.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error("CSV has an unterminated quoted field.");
  if (field.length || row.length) {
    row.push(field);
    if (row.some((value) => value.length > 0)) rows.push(row);
  }
  return rows;
}

const rows = parseCsv(await readFile(filePath, "utf8"));
const expectedHeaders = ["Task", "Priority", "Due", "Status", "Category", "Notes"];
const timestampHeaders = ["Created At", "Updated At", "Completed At"];
const hasTimestamps =
  JSON.stringify(rows[0]) ===
  JSON.stringify([...expectedHeaders, ...timestampHeaders]);
if (
  JSON.stringify(rows[0]) !== JSON.stringify(expectedHeaders) &&
  !hasTimestamps
) {
  throw new Error(
    `CSV header must be ${expectedHeaders.join(",")} with optional ${timestampHeaders.join(",")}`
  );
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const client = await pool.connect();
try {
  await client.query("BEGIN");
  for (const [index, row] of rows.slice(1).entries()) {
    if (row.length !== rows[0].length) {
      throw new Error(`CSV row ${index + 2} has ${row.length} columns; expected ${rows[0].length}.`);
    }
    const [title, priority, due, status, tag, notes, createdAt, updatedAt, completedAt] = row;
    if (!title.trim()) throw new Error(`CSV row ${index + 2} has no task title.`);
    await client.query(
      `INSERT INTO tasks (
         title, priority, due, status, tag, notes, created_at, updated_at, completed_at
       ) VALUES (
         $1, $2, NULLIF($3, '')::date, $4, $5, $6,
         COALESCE(NULLIF($7, '')::timestamptz, NOW()),
         COALESCE(NULLIF($8, '')::timestamptz, NOW()),
         COALESCE(NULLIF($9, '')::timestamptz, CASE WHEN $4 = 'Done' THEN NOW() ELSE NULL END)
       )`,
      [
        title.trim(), priority || "Medium", due, status || "To do", tag.trim(), notes.trim(),
        createdAt ?? "", updatedAt ?? "", completedAt ?? "",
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
