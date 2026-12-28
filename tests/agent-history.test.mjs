import assert from "node:assert/strict";
import test from "node:test";
import {
  buildActiveTurnQuery,
  buildExistingTurnQuery,
  buildRecentTurnsQuery,
  RECENT_TURN_LIMIT,
  toAgentMessage,
} from "../lib/agent-history.mjs";

const stored = (role, content, options = {}) => ({
  role,
  content,
  tool_calls: options.tool_calls ?? null,
  tool_call_id: options.tool_call_id ?? null,
});

test("replays the assistant question needed to understand a follow-up", () => {
  const history = [
    stored("user", "Add a task to study Python."),
    stored("assistant", "What deadline should I use?"),
    stored("user", "Tomorrow."),
  ].map(toAgentMessage);

  assert.deepEqual(
    history.map(({ role, content }) => [role, content]),
    [
      ["user", "Add a task to study Python."],
      ["assistant", "What deadline should I use?"],
      ["user", "Tomorrow."],
    ]
  );
});

test("keeps assistant tool calls, results, and replies in transcript order", () => {
  const toolCall = {
    id: "call_1",
    type: "function",
    function: { name: "list_tasks", arguments: "{}" },
  };
  const history = [
    stored("assistant", null, { tool_calls: [toolCall] }),
    stored("tool", '{"tasks":[]}', { tool_call_id: "call_1" }),
    stored("assistant", "You have no tasks yet."),
  ].map(toAgentMessage);

  assert.deepEqual(history, [
    { role: "assistant", content: null, tool_calls: [toolCall] },
    { role: "tool", content: '{"tasks":[]}', tool_call_id: "call_1" },
    { role: "assistant", content: "You have no tasks yet." },
  ]);
});

test("rejects incomplete stored tool results instead of sending malformed history", () => {
  assert.throws(
    () => toAgentMessage(stored("tool", null)),
    /Stored tool result is incomplete/
  );
});

test("limits history to completed turns older than the active turn", () => {
  const query = buildRecentTurnsQuery("conversation-1", "owner-1", "42");

  assert.match(query.text, /conversation\.id = \$1/);
  assert.match(query.text, /conversation\.owner_id = \$2/);
  assert.match(query.text, /turn\.status = 'completed'/);
  assert.match(query.text, /turn\.id < \$3/);
  assert.match(query.text, /ORDER BY turn\.id DESC\s+LIMIT \$4/);
  assert.deepEqual(query.values, [
    "conversation-1",
    "owner-1",
    "42",
    RECENT_TURN_LIMIT,
  ]);
  assert.equal(RECENT_TURN_LIMIT, 6);
});

test("looks up duplicate requests only within the authenticated conversation", () => {
  const query = buildExistingTurnQuery("conversation-1", "owner-1", "request-1");

  assert.match(query.text, /conversation\.id = \$1/);
  assert.match(query.text, /conversation\.owner_id = \$2/);
  assert.match(query.text, /turn\.request_id = \$3/);
  assert.match(query.text, /FOR UPDATE OF turn/);
  assert.deepEqual(query.values, ["conversation-1", "owner-1", "request-1"]);
});

test("looks up active turns only within the authenticated conversation", () => {
  const query = buildActiveTurnQuery("conversation-1", "owner-1");

  assert.match(query.text, /conversation\.id = \$1/);
  assert.match(query.text, /conversation\.owner_id = \$2/);
  assert.match(query.text, /turn\.status = 'in_progress'/);
  assert.match(query.text, /LIMIT 1/);
  assert.deepEqual(query.values, ["conversation-1", "owner-1"]);
});
