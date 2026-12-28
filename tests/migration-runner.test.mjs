import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { runMigrations } from "../scripts/migration-runner.mjs";

function createClient(initialHistory = [], failOnSql = null) {
  const queries = [];
  const history = new Map(
    initialHistory.map((item) =>
      typeof item === "string" ? [item, null] : [item.filename, item.checksum]
    )
  );
  return {
    queries,
    history,
    released: false,
    async query(sql, values = []) {
      const normalized = sql.trim();
      queries.push({ sql: normalized, values });
      if (normalized.startsWith("SELECT filename, checksum FROM schema_migrations")) {
        return {
          rows: [...history].map(([filename, checksum]) => ({ filename, checksum })),
        };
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
              column_name: "checksum",
              data_type: "text",
              is_nullable: "YES",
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
      if (normalized.startsWith("UPDATE schema_migrations SET checksum")) {
        const [filename, checksum] = values;
        if (history.get(filename) !== null) return { rowCount: 0, rows: [] };
        history.set(filename, checksum);
        return { rowCount: 1, rows: [] };
      }
      if (normalized.startsWith("INSERT INTO schema_migrations")) {
        history.set(values[0], values[1]);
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

  assert.equal(
    client.history.get("001_existing.sql"),
    createHash("sha256")
      .update("CREATE TABLE tasks (id bigint)", "utf8")
      .digest("hex")
  );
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

  assert.equal(
    client.history.get("001_existing.sql"),
    createHash("sha256").update("SELECT should_not_run", "utf8").digest("hex")
  );
  assert.equal(
    client.history.get("002_new.sql"),
    createHash("sha256")
      .update("CREATE TABLE new_table (id bigint)", "utf8")
      .digest("hex")
  );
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

test("detects changes to the SQL of an already-applied migration", async () => {
  const originalSql = "CREATE TABLE tasks (id bigint)";
  const changedSql = "CREATE TABLE tasks (id bigint, title text)";
  const client = createClient([
    {
      filename: "001_existing.sql",
      checksum: createHash("sha256").update(originalSql, "utf8").digest("hex"),
    },
  ]);

  await assert.rejects(
    runMigrations(
      client,
      [migration("001_existing.sql", changedSql)],
      async () => completed
    ),
    /has changed since it was applied/
  );
  assert.equal(
    client.queries.some(({ sql }) => sql === changedSql),
    false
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

test("validates the latest applied schema instead of obsolete intermediate snapshots", async () => {
  const client = createClient(["001_old_schema.sql", "002_current_schema.sql"]);
  const inspected = [];

  await runMigrations(
    client,
    [
      migration("001_old_schema.sql", "ALTER TABLE tasks ALTER COLUMN owner_id DROP NOT NULL"),
      migration("002_current_schema.sql", "ALTER TABLE tasks ALTER COLUMN owner_id SET NOT NULL"),
    ],
    async (_client, filename) => {
      inspected.push(filename);
      return filename === "001_old_schema.sql" ? incomplete : completed;
    }
  );

  assert.deepEqual(inspected, ["002_current_schema.sql"]);
});
