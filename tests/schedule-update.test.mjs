import assert from "node:assert/strict";
import test from "node:test";
import { resolveScheduleUpdate } from "../lib/tasks/schedule-update.mjs";

const today = "2026-12-27";

test("clearing due date while setting time schedules it for today", () => {
  assert.deepEqual(resolveScheduleUpdate("", "14:30", today), {
    due: today,
    time: "14:30",
  });
});

test("clearing due date without a new time clears both fields", () => {
  assert.deepEqual(resolveScheduleUpdate("", undefined, today), {
    due: "",
    time: "",
  });
});

test("explicit due date and time remain paired", () => {
  assert.deepEqual(resolveScheduleUpdate("2027-01-03", "09:00", today), {
    due: "2027-01-03",
    time: "09:00",
  });
});

test("time-only update preserves an existing due date and supplies today if absent", () => {
  assert.deepEqual(resolveScheduleUpdate(undefined, "08:45", today), {
    dueFallback: today,
    time: "08:45",
  });
});

test("clearing only the time does not change the due date", () => {
  assert.deepEqual(resolveScheduleUpdate(undefined, "", today), {
    dueFallback: undefined,
    time: "",
  });
});
