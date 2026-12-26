import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import nextEnv from "@next/env";
import { Pool } from "pg";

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
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

try {
  for (const file of migrationFiles) {
    await pool.query(await readFile(new URL(`../db/migrations/${file}`, import.meta.url), "utf8"));
    console.log(`Applied ${file}.`);
  }
} finally {
  await pool.end();
}
