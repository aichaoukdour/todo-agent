import assert from "node:assert/strict";
import test from "node:test";
import { startAgentTurnOnce } from "../lib/agent-idempotency.mjs";

test("does not create or execute a second turn when a request key already exists", async () => {
  let activeLookups = 0;
  let insertCount = 0;
  const turn = await startAgentTurnOnce(
    async () => ({ id: "turn-1", status: "in_progress" }),
    async () => {
      activeLookups += 1;
      return null;
    },
    async () => {
      insertCount += 1;
      return "turn-2";
    }
  );

  assert.deepEqual(turn, {
    kind: "duplicate",
    turnId: "turn-1",
    status: "in_progress",
  });
  assert.equal(activeLookups, 0);
  assert.equal(insertCount, 0);
});

test("does not create another turn for a previously failed request", async () => {
  let insertCount = 0;
  const turn = await startAgentTurnOnce(
    async () => ({ id: "turn-1", status: "failed" }),
    async () => null,
    async () => {
      insertCount += 1;
      return "turn-2";
    }
  );

  assert.deepEqual(turn, {
    kind: "duplicate",
    turnId: "turn-1",
    status: "failed",
  });
  assert.equal(insertCount, 0);
});

test("does not create a turn while another turn in the conversation is active", async () => {
  let insertCount = 0;
  const turn = await startAgentTurnOnce(
    async () => null,
    async () => ({ id: "turn-1" }),
    async () => {
      insertCount += 1;
      return "turn-2";
    }
  );

  assert.deepEqual(turn, {
    kind: "active",
    turnId: "turn-1",
    status: "in_progress",
  });
  assert.equal(insertCount, 0);
});

test("creates one in-progress turn for a new request key", async () => {
  let insertCount = 0;
  const turn = await startAgentTurnOnce(
    async () => null,
    async () => null,
    async () => {
      insertCount += 1;
      return "turn-1";
    }
  );

  assert.deepEqual(turn, {
    kind: "created",
    turnId: "turn-1",
    status: "in_progress",
  });
  assert.equal(insertCount, 1);
});
