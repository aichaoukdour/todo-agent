import { createSign } from "node:crypto";
import { readFile } from "node:fs/promises";
import nextEnv from "@next/env";
import { Pool } from "pg";
import { isValidDateOnly } from "../lib/tasks/date-validation.mjs";
import { getVerifiedOwnerId, parseOwnerEmailArgument } from "./import-owner.mjs";

const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const ownerEmail = parseOwnerEmailArgument(process.argv.slice(2));
const tabName = "To-Do";
const taskHeaders = ["Task", "Priority", "Due", "Status", "Category", "Notes"];
const activityHeaders = ["Created At", "Updated At", "Completed At"];
const priorities = new Set(["Urgent", "High", "Medium", "Low"]);
const statuses = new Set(["To do", "In progress", "Done"]);

function encodeBase64Url(value) {
  return Buffer.from(value).toString("base64url");
}

async function getGoogleAccessToken(credentials) {
  const now = Math.floor(Date.now() / 1000);
  const header = encodeBase64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = encodeBase64Url(
    JSON.stringify({
      iss: credentials.client_email,
      scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    })
  );
  const unsignedToken = `${header}.${claims}`;
  const signer = createSign("RSA-SHA256");
  signer.update(unsignedToken);
  signer.end();
  const assertion = `${unsignedToken}.${signer.sign(credentials.private_key, "base64url")}`;

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const result = await response.json();
  if (!response.ok || typeof result.access_token !== "string") {
    throw new Error(`Google OAuth failed with status ${response.status}.`);
  }
  return result.access_token;
}

async function readGoogleSheet(accessToken) {
  if (!process.env.SHEET_ID) throw new Error("Set SHEET_ID in .env.local.");
  const range = encodeURIComponent(`${tabName}!A1:I`);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(process.env.SHEET_ID)}/values/${range}?valueRenderOption=FORMATTED_VALUE`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const result = await response.json();
  if (!response.ok) {
    throw new Error(`Google Sheets read failed with status ${response.status}.`);
  }
  return result.values ?? [];
}

function normalizeRows(rows) {
  const headers = rows[0] ?? [];
  const hasTaskHeaders = taskHeaders.every(
    (header, index) => headers[index] === header
  );
  const hasActivityHeaders = activityHeaders.every(
    (header, index) => headers[index + taskHeaders.length] === header
  );
  if (!hasTaskHeaders) {
    throw new Error(`The first six sheet columns must be ${taskHeaders.join(", ")}.`);
  }
  if (headers[6] && !hasActivityHeaders) {
    throw new Error("Columns G-I must be Created At, Updated At, and Completed At.");
  }

  return rows.slice(1).flatMap((row, index) => {
    const values = Array.from({ length: 9 }, (_, column) =>
      String(row[column] ?? "").trim()
    );
    const [title, priority, due, status, tag, notes, createdAt, updatedAt, completedAt] = values;
    if (!title) return [];

    const normalizedPriority = priority || "Medium";
    const normalizedStatus = status || "To do";
    if (!priorities.has(normalizedPriority)) {
      throw new Error(`Invalid priority in sheet row ${index + 2}.`);
    }
    if (!statuses.has(normalizedStatus)) {
      throw new Error(`Invalid status in sheet row ${index + 2}.`);
    }
    if (due && !isValidDateOnly(due)) {
      throw new Error(`Due date in sheet row ${index + 2} must be a valid YYYY-MM-DD date.`);
    }

    return [{
      title,
      priority: normalizedPriority,
      due,
      status: normalizedStatus,
      tag,
      notes,
      createdAt,
      updatedAt,
      completedAt,
      rowNumber: index + 2,
    }];
  });
}

if (!process.env.DATABASE_URL) {
  throw new Error("Set DATABASE_URL in .env.local.");
}

const rawCredentials = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
const keyFile = process.env.GOOGLE_SERVICE_ACCOUNT_FILE;
if (!rawCredentials && !keyFile) {
  throw new Error("Set GOOGLE_SERVICE_ACCOUNT_JSON or GOOGLE_SERVICE_ACCOUNT_FILE.");
}

const credentials = keyFile
  ? JSON.parse(await readFile(keyFile, "utf8"))
  : JSON.parse(rawCredentials);
const accessToken = await getGoogleAccessToken(credentials);
const tasks = normalizeRows(await readGoogleSheet(accessToken));
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const client = await pool.connect();

try {
  await client.query("BEGIN");
  const ownerId = await getVerifiedOwnerId(client, ownerEmail);
  const existing = await client.query("SELECT COUNT(*)::text AS count FROM tasks");
  if (Number(existing.rows[0].count) > 0) {
    throw new Error("The PostgreSQL tasks table is not empty; import stopped to avoid duplicates.");
  }

  for (const task of tasks) {
    try {
      await client.query(
        `INSERT INTO tasks (
           owner_id, title, priority, due, status, tag, notes,
           created_at, updated_at, completed_at
         ) VALUES (
           $1, $2, $3, NULLIF($4, '')::date, $5, $6, $7,
           COALESCE(NULLIF($8, '')::timestamptz, NOW()),
           COALESCE(NULLIF($9, '')::timestamptz, NOW()),
           COALESCE(NULLIF($10, '')::timestamptz, CASE WHEN $5 = 'Done' THEN NOW() ELSE NULL END)
         )`,
        [
          ownerId,
          task.title,
          task.priority,
          task.due,
          task.status,
          task.tag,
          task.notes,
          task.createdAt,
          task.updatedAt,
          task.completedAt,
        ]
      );
    } catch {
      throw new Error(`Could not import sheet row ${task.rowNumber}; transaction rolled back.`);
    }
  }
  await client.query("COMMIT");
  console.log(`Imported ${tasks.length} tasks from the Google Sheet.`);
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await pool.end();
}
