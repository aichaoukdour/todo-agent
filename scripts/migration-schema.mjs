const column = (type, options = {}) => ({
  type,
  nullable: options.nullable ?? false,
  identity: options.identity ?? null,
  default: options.default ?? null,
});

const index = (table, columns, options = {}) => ({
  table,
  columns,
  unique: options.unique ?? false,
  primary: options.primary ?? false,
  predicate: options.predicate ?? null,
});

const checks = {
  "001_create_tasks.sql": {
    columns: {
      tasks: {
        id: column("bigint", { identity: "ALWAYS" }),
        title: column("text"),
        priority: column("text", { default: "'Medium'::text" }),
        due: column("date", { nullable: true }),
        status: column("text", { default: "'To do'::text" }),
        tag: column("text", { default: "''::text" }),
        notes: column("text", { default: "''::text" }),
        created_at: column("timestamp with time zone", { default: "now()" }),
        updated_at: column("timestamp with time zone", { default: "now()" }),
        completed_at: column("timestamp with time zone", { nullable: true }),
      },
      task_delete_confirmations: {
        token: column("uuid"),
        task_id: column("bigint"),
        expected_title: column("text"),
        expires_at: column("timestamp with time zone"),
      },
    },
    constraints: [
      ["tasks", "tasks_pkey", "PRIMARY KEY (id)"],
      ["tasks", "tasks_title_check", "CHECK (char_length(title) >= 1 AND char_length(title) <= 200)"],
      ["tasks", "tasks_priority_check", "CHECK (priority = ANY (ARRAY['Urgent'::text, 'High'::text, 'Medium'::text, 'Low'::text]))"],
      ["tasks", "tasks_status_check", "CHECK (status = ANY (ARRAY['To do'::text, 'In progress'::text, 'Done'::text]))"],
      ["tasks", "tasks_tag_check", "CHECK (char_length(tag) <= 40)"],
      ["tasks", "tasks_notes_check", "CHECK (char_length(notes) <= 500)"],
      ["task_delete_confirmations", "task_delete_confirmations_pkey", "PRIMARY KEY (token)"],
      ["task_delete_confirmations", "task_delete_confirmations_task_id_fkey", "FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE"],
    ],
    indexes: {
      tasks_due_open_idx: index("tasks", ["due"], { predicate: "status <> 'Done'::text" }),
      tasks_status_idx: index("tasks", ["status"]),
      task_delete_confirmations_expiry_idx: index("task_delete_confirmations", ["expires_at"]),
    },
  },
  "002_better_auth.sql": {
    columns: {
      user: {
        id: column("text"),
        name: column("text"),
        email: column("text"),
        emailVerified: column("boolean", { default: "false" }),
        image: column("text", { nullable: true }),
        createdAt: column("timestamp with time zone", { default: "now()" }),
        updatedAt: column("timestamp with time zone", { default: "now()" }),
      },
      session: {
        id: column("text"),
        expiresAt: column("timestamp with time zone"),
        token: column("text"),
        createdAt: column("timestamp with time zone", { default: "now()" }),
        updatedAt: column("timestamp with time zone", { default: "now()" }),
        ipAddress: column("text", { nullable: true }),
        userAgent: column("text", { nullable: true }),
        userId: column("text"),
      },
      account: {
        id: column("text"),
        accountId: column("text"),
        providerId: column("text"),
        userId: column("text"),
        accessToken: column("text", { nullable: true }),
        refreshToken: column("text", { nullable: true }),
        idToken: column("text", { nullable: true }),
        accessTokenExpiresAt: column("timestamp with time zone", { nullable: true }),
        refreshTokenExpiresAt: column("timestamp with time zone", { nullable: true }),
        scope: column("text", { nullable: true }),
        password: column("text", { nullable: true }),
        createdAt: column("timestamp with time zone", { default: "now()" }),
        updatedAt: column("timestamp with time zone", { default: "now()" }),
      },
      verification: {
        id: column("text"),
        identifier: column("text"),
        value: column("text"),
        expiresAt: column("timestamp with time zone"),
        createdAt: column("timestamp with time zone", { default: "now()" }),
        updatedAt: column("timestamp with time zone", { default: "now()" }),
      },
    },
    constraints: [
      ["user", "user_pkey", "PRIMARY KEY (id)"],
      ["user", "user_email_key", "UNIQUE (email)"],
      ["session", "session_pkey", "PRIMARY KEY (id)"],
      ["session", "session_token_key", "UNIQUE (token)"],
      ["session", "session_userId_fkey", 'FOREIGN KEY ("userId") REFERENCES "user"(id) ON DELETE CASCADE'],
      ["account", "account_pkey", "PRIMARY KEY (id)"],
      ["account", "account_userId_fkey", 'FOREIGN KEY ("userId") REFERENCES "user"(id) ON DELETE CASCADE'],
      ["verification", "verification_pkey", "PRIMARY KEY (id)"],
    ],
    indexes: {
      session_user_id_idx: index("session", ["userId"]),
      account_user_id_idx: index("account", ["userId"]),
      verification_identifier_idx: index("verification", ["identifier"]),
    },
  },
  "003_add_task_ownership.sql": {
    columns: {
      tasks: { owner_id: column("text", { nullable: true }) },
      task_delete_confirmations: { owner_id: column("text", { nullable: true }) },
    },
    constraints: [
      ["tasks", "tasks_owner_id_fkey", 'FOREIGN KEY (owner_id) REFERENCES "user"(id) ON DELETE CASCADE'],
      ["task_delete_confirmations", "task_delete_confirmations_owner_id_fkey", 'FOREIGN KEY (owner_id) REFERENCES "user"(id) ON DELETE CASCADE'],
    ],
    indexes: {
      tasks_owner_due_idx: index("tasks", ["owner_id", "due"], { predicate: "status <> 'Done'::text" }),
      tasks_owner_status_idx: index("tasks", ["owner_id", "status"]),
      task_delete_confirmations_owner_idx: index("task_delete_confirmations", ["owner_id", "expires_at"]),
    },
  },
  "004_add_scheduled_time.sql": {
    columns: {
      tasks: { scheduled_time: column("time without time zone", { nullable: true }) },
    },
    constraints: [
      ["tasks", "tasks_time_requires_due", "CHECK (scheduled_time IS NULL OR due IS NOT NULL)"],
    ],
    indexes: {},
  },
  "005_add_owner_id_page_index.sql": {
    columns: {},
    constraints: [],
    indexes: {
      tasks_owner_id_page_idx: index("tasks", ["owner_id", "id"]),
    },
  },
  "006_agent_request_limits.sql": {
    columns: {
      agent_request_limits: {
        user_id: column("text"),
        window_started_at: column("timestamp with time zone"),
        request_count: column("integer"),
      },
    },
    constraints: [
      ["agent_request_limits", "agent_request_limits_pkey", "PRIMARY KEY (user_id)"],
      ["agent_request_limits", "agent_request_limits_user_id_fkey", 'FOREIGN KEY (user_id) REFERENCES "user"(id) ON DELETE CASCADE'],
      ["agent_request_limits", "agent_request_limits_request_count_check", "CHECK (request_count >= 0)"],
    ],
    indexes: {},
  },
  "007_add_user_timezone.sql": {
    columns: {
      user: {
        timezone: column("text", { default: "'Africa/Casablanca'::text" }),
      },
    },
    constraints: [],
    indexes: {},
  },
  "008_require_task_owner.sql": {
    columns: {
      tasks: {
        owner_id: column("text"),
      },
    },
    constraints: [],
    indexes: {},
  },
  "009_agent_conversations.sql": {
    columns: {
      agent_conversations: {
        id: column("uuid"),
        owner_id: column("text"),
        title: column("text", { default: "'New conversation'::text" }),
        created_at: column("timestamp with time zone", { default: "now()" }),
        updated_at: column("timestamp with time zone", { default: "now()" }),
      },
      agent_conversation_turns: {
        id: column("bigint", { identity: "ALWAYS" }),
        conversation_id: column("uuid"),
        status: column("text"),
        started_at: column("timestamp with time zone", { default: "now()" }),
        completed_at: column("timestamp with time zone", { nullable: true }),
      },
      agent_conversation_messages: {
        id: column("bigint", { identity: "ALWAYS" }),
        turn_id: column("bigint"),
        role: column("text"),
        content: column("text", { nullable: true }),
        tool_calls: column("jsonb", { nullable: true }),
        tool_call_id: column("text", { nullable: true }),
        created_at: column("timestamp with time zone", { default: "now()" }),
      },
      task_delete_confirmations: {
        conversation_id: column("uuid", { nullable: true }),
        turn_id: column("bigint", { nullable: true }),
      },
    },
    constraints: [
      ["agent_conversations", "agent_conversations_pkey", "PRIMARY KEY (id)"],
      ["agent_conversations", "agent_conversations_owner_id_fkey", 'FOREIGN KEY (owner_id) REFERENCES "user"(id) ON DELETE CASCADE'],
      ["agent_conversation_turns", "agent_conversation_turns_pkey", "PRIMARY KEY (id)"],
      ["agent_conversation_turns", "agent_conversation_turns_conversation_id_fkey", "FOREIGN KEY (conversation_id) REFERENCES agent_conversations(id) ON DELETE CASCADE"],
      ["agent_conversation_turns", "agent_conversation_turns_status_check", "CHECK (status = ANY (ARRAY['in_progress'::text, 'completed'::text, 'failed'::text]))"],
      ["agent_conversation_messages", "agent_conversation_messages_pkey", "PRIMARY KEY (id)"],
      ["agent_conversation_messages", "agent_conversation_messages_turn_id_fkey", "FOREIGN KEY (turn_id) REFERENCES agent_conversation_turns(id) ON DELETE CASCADE"],
      ["agent_conversation_messages", "agent_conversation_messages_role_check", "CHECK (role = ANY (ARRAY['user'::text, 'assistant'::text, 'tool'::text]))"],
      ["agent_conversation_messages", "agent_conversation_messages_tool_call_check", "CHECK (role = 'tool'::text AND tool_call_id IS NOT NULL AND content IS NOT NULL OR role <> 'tool'::text AND tool_call_id IS NULL)"],
      ["agent_conversation_messages", "agent_conversation_messages_user_content_check", "CHECK (role <> 'user'::text OR content IS NOT NULL AND tool_calls IS NULL)"],
      ["task_delete_confirmations", "task_delete_confirmations_conversation_id_fkey", "FOREIGN KEY (conversation_id) REFERENCES agent_conversations(id) ON DELETE CASCADE"],
      ["task_delete_confirmations", "task_delete_confirmations_turn_id_fkey", "FOREIGN KEY (turn_id) REFERENCES agent_conversation_turns(id) ON DELETE CASCADE"],
    ],
    indexes: {
      agent_conversations_owner_updated_idx: index("agent_conversations", ["owner_id", "updated_at"]),
      agent_conversation_turns_conversation_idx: index("agent_conversation_turns", ["conversation_id", "id"]),
      agent_conversation_messages_turn_idx: index("agent_conversation_messages", ["turn_id", "id"]),
      task_delete_confirmations_conversation_idx: index("task_delete_confirmations", ["owner_id", "conversation_id", "expires_at"]),
    },
  },
  "010_agent_turn_idempotency.sql": {
    columns: {
      agent_conversation_turns: {
        request_id: column("uuid"),
      },
    },
    constraints: [],
    indexes: {
      agent_conversation_turns_request_idx: index(
        "agent_conversation_turns",
        ["conversation_id", "request_id"],
        { unique: true }
      ),
    },
  },
  "011_agent_turn_leases.sql": {
    columns: {
      agent_conversation_turns: {
        lease_token: column("uuid", { nullable: true }),
        lease_epoch: column("bigint", { default: "0" }),
        lease_expires_at: column("timestamp with time zone", { nullable: true }),
        lease_heartbeat_at: column("timestamp with time zone", { nullable: true }),
        failure_code: column("text", { nullable: true }),
      },
      agent_turn_tool_effects: {
        turn_id: column("bigint"),
        tool_call_id: column("text"),
        tool_name: column("text"),
        result: column("jsonb"),
        created_at: column("timestamp with time zone", { default: "now()" }),
      },
    },
    constraints: [
      ["agent_conversation_turns", "agent_conversation_turns_lease_epoch_check", "CHECK (lease_epoch >= 0)"],
      ["agent_conversation_turns", "agent_conversation_turns_lease_state_check", "CHECK (status <> 'in_progress'::text OR lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)"],
      ["agent_turn_tool_effects", "agent_turn_tool_effects_pkey", "PRIMARY KEY (turn_id, tool_call_id)"],
      ["agent_turn_tool_effects", "agent_turn_tool_effects_turn_id_fkey", "FOREIGN KEY (turn_id) REFERENCES agent_conversation_turns(id) ON DELETE CASCADE"],
    ],
    indexes: {
      agent_conversation_turns_expired_lease_idx: index(
        "agent_conversation_turns",
        ["conversation_id", "lease_expires_at"],
        { predicate: "status = 'in_progress'::text" }
      ),
    },
  },

  "012_delete_confirmation_task_version.sql": {
    columns: {
      task_delete_confirmations: {
        expected_updated_at: column("timestamp with time zone"),
      },
    },
    constraints: [],
    indexes: {},
  },
};


function normalizeSql(value) {
  return value
    .replace(/"/g, "")
    .replace(/::text\b/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([(),])\s*/g, "$1")
    .trim();
}

function expectedSchemaThrough(filename) {
  const expected = { columns: {}, constraints: new Map(), indexes: {} };
  for (const [migration, specification] of Object.entries(checks)) {
    if (migration > filename) break;

    for (const [table, columns] of Object.entries(specification.columns)) {
      expected.columns[table] = {
        ...expected.columns[table],
        ...columns,
      };
    }
    for (const [table, name, definition] of specification.constraints) {
      expected.constraints.set(`${table}.${name}`, [table, name, definition]);
    }
    Object.assign(expected.indexes, specification.indexes);
  }

  return {
    columns: expected.columns,
    constraints: [...expected.constraints.values()],
    indexes: expected.indexes,
  };
}

async function loadSchemaSnapshot(client) {
  const columnResult = await client.query(`
    SELECT table_name, column_name, data_type, is_nullable, is_identity,
           identity_generation, column_default
    FROM information_schema.columns
    WHERE table_schema = current_schema()
  `);
  const constraintResult = await client.query(`
    SELECT pg_class.relname AS table_name, conname AS name, convalidated,
           pg_get_constraintdef(pg_constraint.oid, true) AS definition
    FROM pg_constraint
    JOIN pg_class ON pg_class.oid = conrelid
    JOIN pg_namespace ON pg_namespace.oid = pg_class.relnamespace
    WHERE nspname = current_schema()
  `);
  const indexResult = await client.query(`
    SELECT index_class.relname AS name, table_class.relname AS table_name,
           index_info.indisunique AS is_unique, index_info.indisprimary AS is_primary,
           index_info.indisvalid AS is_valid,
           ARRAY(
             SELECT attribute.attname
             FROM unnest(index_info.indkey) WITH ORDINALITY AS key(attnum, ordinality)
             JOIN pg_attribute AS attribute
               ON attribute.attrelid = table_class.oid AND attribute.attnum = key.attnum
             WHERE key.ordinality <= index_info.indnkeyatts
             ORDER BY key.ordinality
           )::text[] AS columns,
           pg_get_expr(index_info.indpred, index_info.indrelid, true) AS predicate
    FROM pg_index AS index_info
    JOIN pg_class AS table_class ON table_class.oid = index_info.indrelid
    JOIN pg_namespace AS namespace ON namespace.oid = table_class.relnamespace
    JOIN pg_class AS index_class ON index_class.oid = index_info.indexrelid
    WHERE namespace.nspname = current_schema()
  `);

  return {
    columns: new Map(
      columnResult.rows.map((row) => [`${row.table_name}.${row.column_name}`, row])
    ),
    constraints: new Map(
      constraintResult.rows.map((row) => [`${row.table_name}.${row.name}`, row])
    ),
    indexes: new Map(indexResult.rows.map((row) => [row.name, row])),
  };
}

function findMissingColumns(expectedColumns, actualColumns) {
  const missing = [];
  for (const [table, tableColumns] of Object.entries(expectedColumns)) {
    for (const [name, spec] of Object.entries(tableColumns)) {
      const actual = actualColumns.get(`${table}.${name}`);
      if (
        !actual ||
        actual.data_type !== spec.type ||
        (actual.is_nullable === "YES") !== spec.nullable ||
        (actual.identity_generation ?? null) !== spec.identity ||
        normalizeSql(actual.column_default ?? "") !== normalizeSql(spec.default ?? "")
      ) {
        missing.push(`column ${table}.${name}`);
      }
    }
  }
  return missing;
}

function findMissingConstraints(expectedConstraints, actualConstraints) {
  const missing = [];
  for (const [table, name, definition] of expectedConstraints) {
    const actual = actualConstraints.get(`${table}.${name}`);
    if (
      !actual ||
      !actual.convalidated ||
      normalizeSql(actual.definition) !== normalizeSql(definition)
    ) {
      missing.push(`constraint ${table}.${name}`);
    }
  }
  return missing;
}

function findMissingIndexes(expectedIndexes, actualIndexes) {
  const missing = [];
  for (const [name, spec] of Object.entries(expectedIndexes)) {
    const actual = actualIndexes.get(name);
    if (
      !actual ||
      actual.table_name !== spec.table ||
      !actual.is_valid ||
      actual.is_unique !== spec.unique ||
      actual.is_primary !== spec.primary ||
      JSON.stringify(actual.columns) !== JSON.stringify(spec.columns) ||
      normalizeSql(actual.predicate ?? "") !== normalizeSql(spec.predicate ?? "")
    ) {
      missing.push(`index ${name}`);
    }
  }
  return missing;
}

export async function inspectMigration(client, filename) {
  if (!checks[filename]) {
    throw new Error(`No schema baseline checks are defined for migration ${filename}.`);
  }

  const expected = expectedSchemaThrough(filename);
  const actual = await loadSchemaSnapshot(client);
  const missing = [
    ...findMissingColumns(expected.columns, actual.columns),
    ...findMissingConstraints(expected.constraints, actual.constraints),
    ...findMissingIndexes(expected.indexes, actual.indexes),
  ];
  return { complete: missing.length === 0, missing };
}
