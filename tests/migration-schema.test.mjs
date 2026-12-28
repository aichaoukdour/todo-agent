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

test("requires tasks.owner_id to be non-null for migration 008", async () => {
  const complete = await inspectMigration(
    createSchemaClient(false),
    "008_require_task_owner.sql"
  );
  const nullable = await inspectMigration(
    createSchemaClient(true),
    "008_require_task_owner.sql"
  );

  assert.deepEqual(complete, { complete: true, missing: [] });
  assert.deepEqual(nullable, {
    complete: false,
    missing: ["column tasks.owner_id"],
  });
});
