import assert from "node:assert/strict";
import test from "node:test";
import {
  formatInterruptedAgentFailure,
  formatPartialTaskFailure,
  getCompletedTaskMutation,
  getStoredAgentFailureState,
  shouldRefreshDashboardAfterAgentFailure,
} from "../lib/agent-partial-completion.mjs";

test("extracts successful add and update results, but not tool errors", () => {
  assert.deepEqual(
    getCompletedTaskMutation("add_task", { id: "13", title: "Buy a notebook" }),
    { action: "added", taskId: "13", title: "Buy a notebook" }
  );
  assert.deepEqual(
    getCompletedTaskMutation("update_task", {
      updated: { id: "6", title: "Review Python code" },
    }),
    { action: "updated", taskId: "6", title: "Review Python code" }
  );
  assert.equal(
    getCompletedTaskMutation("update_task", { error: "Task not found" }),
    null
  );
  assert.equal(
    getCompletedTaskMutation("list_tasks", { id: "13", title: "Notebook" }),
    null
  );
});

test("reports saved task changes and confirms the failed request will not replay", () => {
  const message = formatPartialTaskFailure(
    [
      { action: "added", taskId: "13", title: "Buy a notebook" },
      { action: "updated", taskId: "6", title: "Review Python code" },
    ],
    "The AI assistant is temporarily unavailable."
  );

  assert.match(message, /Partial completion: 2 task changes were saved/);
  assert.match(message, /added "Buy a notebook" \(task ID 13\)/);
  assert.match(message, /updated "Review Python code" \(task ID 6\)/);
  assert.match(message, /will not be automatically repeated/);
  assert.match(message, /AI assistant is temporarily unavailable/);
});

test("uses the ordinary failure message when no task changes completed", () => {
  assert.equal(
    formatPartialTaskFailure([], "The AI assistant is unavailable."),
    "The AI assistant is unavailable."
  );
});

test("reports committed effects when recovering an interrupted turn", () => {
  const message = formatInterruptedAgentFailure([
    {
      tool_name: "add_task",
      result: {
        result: { id: "21", title: "Review lease recovery" },
      },
    },
  ]);

  assert.match(message, /^Partial completion: 1 task change was saved/);
  assert.match(message, /Review lease recovery/);
  assert.match(message, /will not be automatically repeated/);
});

test("does not claim task changes when no committed effects exist", () => {
  const message = formatInterruptedAgentFailure([]);

  assert.match(message, /No committed task changes were found/);
  assert.match(message, /will not be automatically repeated/);
});

test("detects a stored partial failure for the matching request", () => {
  assert.deepEqual(
    getStoredAgentFailureState(
      [
        {
          role: "user",
          content: "Add a task",
          requestId: "request-1",
        },
        {
          role: "assistant",
          content: 'Partial completion: 1 task change was saved (added "Read").',
        },
      ],
      "request-1",
      "Add a task"
    ),
    { requestWasStored: true, hasPartialCompletion: true }
  );
});

test("does not signal a task refresh for an ordinary stored failure", () => {
  assert.deepEqual(
    getStoredAgentFailureState(
      [
        { role: "user", content: "Show tasks", requestId: "request-2" },
        { role: "assistant", content: "The AI assistant is unavailable." },
      ],
      "request-2",
      "Show tasks"
    ),
    { requestWasStored: true, hasPartialCompletion: false }
  );
});

test("refreshes the dashboard for a lease-interrupted request", () => {
  assert.equal(
    shouldRefreshDashboardAfterAgentFailure(
      null,
      "request-lease-lost",
      "Add a task",
      "AGENT_TURN_INTERRUPTED"
    ),
    true
  );
});

test("does not treat a different request's partial failure as the current result", () => {
  assert.deepEqual(
    getStoredAgentFailureState(
      [
        { role: "user", content: "Add a task", requestId: "other-request" },
        {
          role: "assistant",
          content: 'Partial completion: 1 task change was saved (added "Read").',
        },
      ],
      "request-3",
      "Add a task"
    ),
    { requestWasStored: false, hasPartialCompletion: false }
  );
});

test("returns no stored failure state when the conversation could not be loaded", () => {
  assert.deepEqual(
    getStoredAgentFailureState(null, "request-4", "Add a task"),
    { requestWasStored: false, hasPartialCompletion: false }
  );
});
