import assert from "node:assert/strict";
import test from "node:test";
import { sortTasksForDisplay } from "../app/dashboard-utils.ts";

function task(id, priority, time) {
  return {
    id,
    title: id,
    priority,
    due: "",
    time,
    status: "To do",
    tag: "",
    notes: "",
    createdAt: "",
    updatedAt: "",
    completedAt: "",
  };
}

test("sorts tasks by priority, then by time", () => {
  const tasks = [
    task("low", "Low", "08:00"),
    task("medium-late", "Medium", "14:00"),
    task("urgent", "Urgent", "16:00"),
    task("high", "High", "09:00"),
    task("medium-early", "Medium", "08:00"),
  ];

  assert.deepEqual(
    sortTasksForDisplay(tasks).map(({ id }) => id),
    ["urgent", "high", "medium-early", "medium-late", "low"]
  );
});

test("does not mutate the original task array", () => {
  const tasks = [
    task("low", "Low", "08:00"),
    task("urgent", "Urgent", "09:00"),
  ];
  const originalOrder = tasks.map(({ id }) => id);

  sortTasksForDisplay(tasks);

  assert.deepEqual(tasks.map(({ id }) => id), originalOrder);
});

