
import assert from "node:assert/strict";
import test from "node:test";
import { inspectMigration } from "../scripts/migration-schema.mjs";

function createSchemaClient(ownerNullable, constraints = [], extraColumns = []) {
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
            ...extraColumns,
          ],
        };
      }
      if (sql.includes("FROM pg_constraint")) return { rows: constraints };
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

test("recognizes PostgreSQL's deparsed lease-state constraint for migration 011", async () => {
  const result = await inspectMigration(
    createSchemaClient(false, [
      {
        table_name: "agent_conversation_turns",
        name: "agent_conversation_turns_lease_state_check",
        convalidated: true,
        definition:
          "CHECK (status <> 'in_progress'::text OR lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)",
      },
    ]),
    "011_agent_turn_leases.sql"
  );

  assert.equal(
    result.missing.includes(
      "constraint agent_conversation_turns.agent_conversation_turns_lease_state_check"
    ),
    false
  );
});

test("requires lease and durable tool-effect schema for migration 011", async () => {
  const result = await inspectMigration(
    createSchemaClient(false),
    "011_agent_turn_leases.sql"
  );

  assert.ok(result.missing.includes("column agent_conversation_turns.lease_token"));
  assert.ok(result.missing.includes("column agent_conversation_turns.lease_expires_at"));
  assert.ok(result.missing.includes("column agent_turn_tool_effects.result"));
  assert.ok(
    result.missing.includes(
      "constraint agent_conversation_turns.agent_conversation_turns_lease_state_check"
    )
  );
  assert.ok(result.missing.includes("index agent_conversation_turns_expired_lease_idx"));
});

test("requires the task version column for delete confirmations in migration 012", async () => {
  const missingColumn = await inspectMigration(
    createSchemaClient(false),
    "012_delete_confirmation_task_version.sql"
  );

  const existingColumn = await inspectMigration(
    createSchemaClient(false, [], [
      {
        table_name: "task_delete_confirmations",
        column_name: "expected_updated_at",
        data_type: "timestamp with time zone",
        is_nullable: "NO",
        identity_generation: null,
        column_default: null,
      },
    ]),
    "012_delete_confirmation_task_version.sql"
  );

  assert.ok(
    missingColumn.missing.includes(
      "column task_delete_confirmations.expected_updated_at"
    )
  );

  assert.equal(
    existingColumn.missing.includes(
      "column task_delete_confirmations.expected_updated_at"
    ),
    false
  );
});
