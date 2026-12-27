import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import nextEnv from "@next/env";
import { Pool } from "pg";
import { runMigrations } from "./migration-runner.mjs";

const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

if (!process.env.DATABASE_URL) {
  throw new Error("Set DATABASE_URL before running database migrations.");
}

const migrationsDirectory = fileURLToPath(
  new URL("../db/migrations/", import.meta.url)
);
const migrationFiles = (await readdir(migrationsDirectory))
  .filter((file) => /^\d+_.+\.sql$/.test(file))
  .sort();
const migrations = await Promise.all(
  migrationFiles.map(async (filename) => ({
    filename,
    sql: await readFile(new URL(`../db/migrations/${filename}`, import.meta.url), "utf8"),
  }))
);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

try {
  const client = await pool.connect();
  try {
    await runMigrations(client, migrations);
  } finally {
    client.release();
  }
} finally {
  await pool.end();
}
