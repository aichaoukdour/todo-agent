import assert from "node:assert/strict";
import test from "node:test";
import {
  escapeCsvCell,
  sortTasksForDisplay,
} from "../app/dashboard-utils.ts";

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

test("escapes CSV quotes and wraps normal values", () => {
  assert.equal(escapeCsvCell('hello "world"'), '"hello ""world"""');
});

test("neutralizes spreadsheet formula prefixes", () => {
  for (const value of [
    "=1+1",
    "+SUM(A1:A2)",
    "-1+2",
    "@SUM(A1:A2)",
    "  =1+1",
    "\t=1+1",
    "\r=1+1",
    "\n=1+1",
  ]) {
    assert.equal(escapeCsvCell(value), `"\'${value}"`);
  }
});

test("leaves ordinary values unchanged apart from CSV quoting", () => {
  assert.equal(escapeCsvCell("Write a report"), '"Write a report"');
});
