import assert from "node:assert/strict";
import test from "node:test";

import {
  TaskId,
  CreateTaskBody,
  UpdateTaskBody,
} from "../lib/tasks/api-validation.ts";

test("TaskId accepts valid positive BIGINT values", () => {
  assert.equal(TaskId.safeParse("1").success, true);
  assert.equal(TaskId.safeParse("9223372036854775807").success, true);
});

test("TaskId rejects invalid or out-of-range values", () => {
  for (const value of [
    "0",
    "01",
    "-1",
    "abc",
    "9223372036854775808",
    "999999999999999999999999",
  ]) {
    assert.equal(TaskId.safeParse(value).success, false, value);
  }
});

test("CreateTaskBody accepts valid task details", () => {
  const result = CreateTaskBody.safeParse({
    title: "  Prepare interview  ",
  });

  assert.equal(result.success, true);
  assert.equal(result.data.title, "Prepare interview");
});

test("CreateTaskBody rejects missing titles and unknown fields", () => {
  assert.equal(CreateTaskBody.safeParse({}).success, false);
  assert.equal(
    CreateTaskBody.safeParse({
      title: "Prepare interview",
      ownerId: "123",
    }).success,
    false
  );
});

test("UpdateTaskBody accepts partial updates", () => {
  assert.equal(
    UpdateTaskBody.safeParse({ status: "Done" }).success,
    true
  );
});

test("UpdateTaskBody rejects empty updates", () => {
  assert.equal(UpdateTaskBody.safeParse({}).success, false);
});

test("UpdateTaskBody rejects unknown fields", () => {
  assert.equal(
    UpdateTaskBody.safeParse({ completed: true }).success,
    false
  );
});

test("UpdateTaskBody rejects invalid field values", () => {
  assert.equal(
    UpdateTaskBody.safeParse({ status: "Finished" }).success,
    false
  );
});