import { inspectMigration } from "./migration-schema.mjs";

const advisoryLockKeys = [1414482383, 1];

async function inTransaction(client, operation) {
  await client.query("BEGIN");
  try {
    const result = await operation();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        "Migration operation failed and its transaction could not be rolled back."
      );
    }
    throw error;
  }
}

async function ensureMigrationTable(client) {
  await inTransaction(client, async () => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query("SELECT filename, applied_at FROM schema_migrations LIMIT 0");
    const { rows: columns } = await client.query(`
      SELECT column_name, data_type, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'schema_migrations'
    `);
    const columnMap = new Map(columns.map((column) => [column.column_name, column]));
    const filename = columnMap.get("filename");
    const appliedAt = columnMap.get("applied_at");
    if (
      filename?.data_type !== "text" ||
      filename.is_nullable !== "NO" ||
      appliedAt?.data_type !== "timestamp with time zone" ||
      appliedAt.is_nullable !== "NO" ||
      appliedAt.column_default !== "now()"
    ) {
      throw new Error(
        "schema_migrations must have a non-null text filename and a non-null applied_at timestamp defaulting to now()."
      );
    }

    const { rows } = await client.query(`
      SELECT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'schema_migrations'::regclass
          AND contype = 'p'
          AND pg_get_constraintdef(pg_constraint.oid, true) = 'PRIMARY KEY (filename)'
      ) AS has_primary_key
    `);
    if (!rows[0]?.has_primary_key) {
      throw new Error("schema_migrations must have a primary key on filename.");
    }
  });
}

export async function runMigrations(client, migrations, inspect = inspectMigration) {
  let lockAcquired = false;
  try {
    await client.query("SELECT pg_advisory_lock($1, $2)", advisoryLockKeys);
    lockAcquired = true;

    await ensureMigrationTable(client);
    const { rows: history } = await client.query(
      "SELECT filename FROM schema_migrations"
    );
    const available = new Set(migrations.map(({ filename }) => filename));
    const unknown = history
      .map(({ filename }) => filename)
      .filter((filename) => !available.has(filename));
    if (unknown.length > 0) {
      throw new Error(
        `Recorded migrations have no matching SQL files: ${unknown.join(", ")}.`
      );
    }

    const applied = new Set(history.map(({ filename }) => filename));
    for (const migration of migrations) {
      const result = await inspect(client, migration.filename);
      if (applied.has(migration.filename)) {
        if (!result.complete) {
          throw new Error(
            `Recorded migration ${migration.filename} does not match the current schema; missing ${result.missing.join(", ")}.`
          );
        }
        console.log(`Skipped ${migration.filename} (already recorded).`);
        continue;
      }

      await inTransaction(client, async () => {
        if (!result.complete) {
          await client.query(migration.sql);
          const afterMigration = await inspect(client, migration.filename);
          if (!afterMigration.complete) {
            throw new Error(
              `Migration ${migration.filename} did not create the expected schema; missing ${afterMigration.missing.join(", ")}.`
            );
          }
        }
        await client.query(
          "INSERT INTO schema_migrations (filename) VALUES ($1)",
          [migration.filename]
        );
      });

      console.log(
        result.complete
          ? `Baselined ${migration.filename} (schema verified).`
          : `Applied ${migration.filename}.`
      );
    }
  } finally {
    if (lockAcquired) {
      await client.query("SELECT pg_advisory_unlock($1, $2)", advisoryLockKeys);
    }
  }
}
