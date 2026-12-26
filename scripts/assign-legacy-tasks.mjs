import nextEnv from "@next/env";
import { Pool } from "pg";

nextEnv.loadEnvConfig(process.cwd());

const email = process.argv[2]?.trim().toLowerCase();
if (!email) {
  throw new Error("Usage: npm run db:assign-legacy -- user@example.com");
}
if (!process.env.DATABASE_URL) {
  throw new Error("Set DATABASE_URL in .env.local before assigning existing tasks.");
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const client = await pool.connect();

try {
  await client.query("BEGIN");
  const user = await client.query(
    `SELECT id FROM "user" WHERE lower(email) = $1 FOR UPDATE`,
    [email]
  );
  if (!user.rows[0]) throw new Error(`No account found for ${email}. Create the account first.`);

  const assigned = await client.query(
    `UPDATE tasks SET owner_id = $1 WHERE owner_id IS NULL`,
    [user.rows[0].id]
  );
  await client.query("COMMIT");
  console.log(`Assigned ${assigned.rowCount ?? 0} existing tasks to ${email}.`);
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await pool.end();
}
