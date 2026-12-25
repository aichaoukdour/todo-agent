import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import nextEnv from "@next/env";
import { Pool } from "pg";

const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

if (!process.env.DATABASE_URL) {
  throw new Error("Set DATABASE_URL before running database migrations.");
}

const migrationPath = fileURLToPath(
  new URL("../db/migrations/001_create_tasks.sql", import.meta.url)
);
const migration = await readFile(migrationPath, "utf8");
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

try {
  await pool.query(migration);
  console.log("PostgreSQL schema is ready.");
} finally {
  await pool.end();
}
