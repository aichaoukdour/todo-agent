import { createHash } from "node:crypto";
import { inspectMigration } from "./migration-schema.mjs";

const advisoryLockKeys = [1414482383, 1];

function checksumMigration(sql) {
  return createHash("sha256").update(sql, "utf8").digest("hex");
}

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
        checksum TEXT,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query(
      "ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum TEXT"
    );
    await client.query("SELECT filename, applied_at FROM schema_migrations LIMIT 0");
    const { rows: columns } = await client.query(`
      SELECT column_name, data_type, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'schema_migrations'
    `);
    const columnMap = new Map(columns.map((column) => [column.column_name, column]));
    const filename = columnMap.get("filename");
    const checksum = columnMap.get("checksum");
    const appliedAt = columnMap.get("applied_at");
    if (
      filename?.data_type !== "text" ||
      filename.is_nullable !== "NO" ||
      checksum?.data_type !== "text" ||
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

async function requireChecksums(client) {
  await inTransaction(client, async () => {
    await client.query(
      "ALTER TABLE schema_migrations ALTER COLUMN checksum SET NOT NULL"
    );
  });
}

export async function runMigrations(client, migrations, inspect = inspectMigration) {
  let lockAcquired = false;
  try {
    await client.query("SELECT pg_advisory_lock($1, $2)", advisoryLockKeys);
    lockAcquired = true;

    await ensureMigrationTable(client);
    const { rows: history } = await client.query(
      "SELECT filename, checksum FROM schema_migrations"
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

    const applied = new Map(
      history.map(({ filename, checksum }) => [filename, checksum])
    );
    const latestApplied = [...migrations]
      .reverse()
      .find(({ filename }) => applied.has(filename));
    if (latestApplied) {
      const result = await inspect(client, latestApplied.filename);
      if (!result.complete) {
        throw new Error(
          `Recorded migration ${latestApplied.filename} does not match the current schema; missing ${result.missing.join(", ")}.`
        );
      }
    }

    for (const migration of migrations) {
      const checksum = checksumMigration(migration.sql);
      if (applied.has(migration.filename)) {
        const recordedChecksum = applied.get(migration.filename);
        if (
          recordedChecksum !== null &&
          recordedChecksum !== undefined &&
          recordedChecksum !== checksum
        ) {
          throw new Error(
            `Migration ${migration.filename} has changed since it was applied. Restore the original SQL or create a new migration.`
          );
        }
        if (recordedChecksum === null || recordedChecksum === undefined) {
          await inTransaction(client, async () => {
            const { rowCount } = await client.query(
              "UPDATE schema_migrations SET checksum = $2 WHERE filename = $1 AND checksum IS NULL",
              [migration.filename, checksum]
            );
            if (rowCount !== 1) {
              throw new Error(
                `Could not establish a checksum for existing migration ${migration.filename}.`
              );
            }
          });
          console.log(
            `Recorded checksum for existing migration ${migration.filename}.`
          );
          continue;
        }
        console.log(`Skipped ${migration.filename} (already recorded).`);
        continue;
      }

      const result = await inspect(client, migration.filename);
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
          "INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)",
          [migration.filename, checksum]
        );
      });

      console.log(
        result.complete
          ? `Baselined ${migration.filename} (schema verified).`
          : `Applied ${migration.filename}.`
      );
    }
    await requireChecksums(client);
  } finally {
    if (lockAcquired) {
      await client.query("SELECT pg_advisory_unlock($1, $2)", advisoryLockKeys);
    }
  }
}
