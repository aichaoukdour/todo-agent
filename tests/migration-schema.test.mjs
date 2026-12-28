import assert from "node:assert/strict";
import test from "node:test";
import { inspectMigration } from "../scripts/migration-schema.mjs";

function createSchemaClient(ownerNullable) {
  return {
    async query(sql) {
      if (sql.includes("FROM information_schema.columns")) {
        return {
          rows: [
            {
              table_name: "tasks",
              column_name: "owner_id",
              data_type: "text",
              is_nullable: ownerNullable ? "YES" : "NO",
              identity_generation: null,
              column_default: null,
            },
          ],
        };
      }
      if (sql.includes("FROM pg_constraint")) return { rows: [] };
      if (sql.includes("FROM pg_index")) return { rows: [] };
      throw new Error(`Unexpected schema query: ${sql}`);
    },
  };
}

test("carries forward prior schema checks and enforces tasks.owner_id for migration 008", async () => {
  const enforced = await inspectMigration(
    createSchemaClient(false),
    "008_require_task_owner.sql"
  );
  const nullable = await inspectMigration(
    createSchemaClient(true),
    "008_require_task_owner.sql"
  );

  assert.equal(enforced.missing.includes("column tasks.owner_id"), false);
  assert.equal(enforced.missing.includes("column tasks.title"), true);
  assert.equal(nullable.missing.includes("column tasks.owner_id"), true);
});
