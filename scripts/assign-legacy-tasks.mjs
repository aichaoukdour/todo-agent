import nextEnv from "@next/env";
import { Pool } from "pg";

nextEnv.loadEnvConfig(process.cwd());

const [emailArgument, confirmation, ...extraArguments] = process.argv.slice(2);
const email = emailArgument?.trim().toLowerCase();
if (
  !email ||
  confirmation !== "--confirm-all-unowned" ||
  extraArguments.length > 0
) {
  throw new Error(
    "Usage: npm run db:assign-legacy -- <verified-account-email> --confirm-all-unowned"
  );
}
if (!process.env.DATABASE_URL) {
  throw new Error("Set DATABASE_URL in .env.local before assigning existing tasks.");
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const client = await pool.connect();

try {
  await client.query("BEGIN");
  const user = await client.query(
    `SELECT id FROM "user"
     WHERE lower(email) = $1 AND "emailVerified" = TRUE
     LIMIT 2
     FOR UPDATE`,
    [email]
  );
  if (user.rows.length === 0) {
    throw new Error(`No verified account found for ${email}. Create and verify the account first.`);
  }
  if (user.rows.length > 1) {
    throw new Error(`More than one verified account matches ${email}; resolve the duplicate emails first.`);
  }

  const assigned = await client.query(
    `UPDATE tasks SET owner_id = $1 WHERE owner_id IS NULL`,
    [user.rows[0].id]
  );
  await client.query("COMMIT");
  console.log(`Assigned ${assigned.rowCount ?? 0} unowned tasks to ${email}.`);
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await pool.end();
}
