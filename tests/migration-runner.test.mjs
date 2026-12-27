import assert from "node:assert/strict";
import test from "node:test";
import { runMigrations } from "../scripts/migration-runner.mjs";

function createClient(initialHistory = [], failOnSql = null) {
  const queries = [];
  const history = new Set(initialHistory);
  return {
    queries,
    history,
    released: false,
    async query(sql, values = []) {
      const normalized = sql.trim();
      queries.push({ sql: normalized, values });
      if (normalized.startsWith("SELECT filename FROM schema_migrations")) {
        return { rows: [...history].map((filename) => ({ filename })) };
      }
      if (normalized.startsWith("SELECT EXISTS")) {
        return { rows: [{ has_primary_key: true }] };
      }
      if (normalized.startsWith("SELECT column_name, data_type")) {
        return {
          rows: [
            {
              column_name: "filename",
              data_type: "text",
              is_nullable: "NO",
              column_default: null,
            },
            {
              column_name: "applied_at",
              data_type: "timestamp with time zone",
              is_nullable: "NO",
              column_default: "now()",
            },
          ],
        };
      }
      if (normalized.startsWith("INSERT INTO schema_migrations")) {
        history.add(values[0]);
        return { rows: [] };
      }
      if (normalized === failOnSql) {
        throw new Error("migration SQL failed");
      }
      return { rows: [] };
    },
    release() {
      this.released = true;
    },
  };
}

const completed = { complete: true, missing: [] };
const incomplete = { complete: false, missing: ["column tasks.scheduled_time"] };
const migration = (filename, sql) => ({ filename, sql });

test("baselines a verified schema without executing its migration SQL", async () => {
  const client = createClient();
  const inspect = async () => completed;

  await runMigrations(
    client,
    [migration("001_existing.sql", "CREATE TABLE tasks (id bigint)")],
    inspect
  );

  assert.deepEqual([...client.history], ["001_existing.sql"]);
  assert.equal(
    client.queries.some(({ sql }) => sql === "CREATE TABLE tasks (id bigint)"),
    false
  );
  assert.ok(client.queries.some(({ sql }) => sql === "BEGIN"));
  assert.ok(client.queries.some(({ sql }) => sql === "COMMIT"));
  assert.ok(
    client.queries.some(({ sql }) => sql.startsWith("SELECT pg_advisory_unlock"))
  );
});

test("skips recorded migrations and transactionally applies unrecorded SQL", async () => {
  const client = createClient(["001_existing.sql"]);
  let newMigrationInspections = 0;
  const inspect = async (_client, filename) => {
    if (filename !== "002_new.sql") return completed;
    newMigrationInspections += 1;
    return newMigrationInspections === 1 ? incomplete : completed;
  };
  const migrations = [
    migration("001_existing.sql", "SELECT should_not_run"),
    migration("002_new.sql", "CREATE TABLE new_table (id bigint)"),
  ];

  await runMigrations(client, migrations, inspect);

  assert.ok(client.history.has("002_new.sql"));
  const statements = client.queries.map(({ sql }) => sql);
  const migrationPosition = statements.indexOf("CREATE TABLE new_table (id bigint)");
  assert.ok(migrationPosition > statements.indexOf("BEGIN"));
  assert.ok(statements.lastIndexOf("COMMIT") > migrationPosition);
  assert.equal(statements.includes("SELECT should_not_run"), false);
});

test("rolls back a failed migration without recording it and releases the lock", async () => {
  const sql = "ALTER TABLE tasks ADD COLUMN broken text";
  const client = createClient([], sql);

  await assert.rejects(
    runMigrations(
      client,
      [migration("003_broken.sql", sql)],
      async () => incomplete
    ),
    /migration SQL failed/
  );

  assert.equal(client.history.has("003_broken.sql"), false);
  assert.ok(client.queries.some(({ sql: query }) => query === "ROLLBACK"));
  assert.ok(
    client.queries.some(({ sql: query }) => query.startsWith("SELECT pg_advisory_unlock"))
  );
});

test("fails rather than trusting an incomplete recorded schema", async () => {
  const client = createClient(["001_existing.sql"]);

  await assert.rejects(
    runMigrations(
      client,
      [migration("001_existing.sql", "SELECT should_not_run")],
      async () => incomplete
    ),
    /does not match the current schema/
  );

  assert.equal(
    client.queries.some(({ sql }) => sql === "SELECT should_not_run"),
    false
  );
});
