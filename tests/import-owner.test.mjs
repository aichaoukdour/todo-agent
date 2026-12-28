import assert from "node:assert/strict";
import test from "node:test";
import {
  getVerifiedOwnerId,
  parseOwnerEmailArgument,
} from "../scripts/import-owner.mjs";

test("requires an explicit owner email for imports", () => {
  assert.equal(
    parseOwnerEmailArgument(["--owner-email", "  USER@example.com "]),
    "user@example.com"
  );
  assert.throws(() => parseOwnerEmailArgument([]), /--owner-email/);
  assert.throws(
    () => parseOwnerEmailArgument(["--owner-email", "user@example.com", "extra"]),
    /--owner-email/
  );
  assert.throws(
    () => parseOwnerEmailArgument(["unexpected", "--owner-email", "user@example.com"]),
    /--owner-email/
  );
});

test("only resolves a verified account as an import owner", async () => {
  const queries = [];
  const client = {
    async query(sql, values) {
      queries.push({ sql, values });
      return { rows: [{ id: "user-123" }] };
    },
  };

  assert.equal(await getVerifiedOwnerId(client, "user@example.com"), "user-123");
  assert.match(queries[0].sql, /"emailVerified" = TRUE/);
  assert.deepEqual(queries[0].values, ["user@example.com"]);

  await assert.rejects(
    getVerifiedOwnerId(
      { query: async () => ({ rows: [] }) },
      "missing@example.com"
    ),
    /No verified account found/
  );
  await assert.rejects(
    getVerifiedOwnerId(
      { query: async () => ({ rows: [{ id: "user-1" }, { id: "user-2" }] }) },
      "duplicate@example.com"
    ),
    /More than one verified account matches/
  );
});
