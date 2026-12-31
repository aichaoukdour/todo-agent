import { z } from "zod";
import { TaskInput, TaskPatch } from "./model.ts";

const MAX_BIGINT = "9223372036854775807";

export const TaskId = z.string().refine(
  (value) =>
    /^[1-9]\d*$/.test(value) &&
    (value.length < MAX_BIGINT.length ||
      (value.length === MAX_BIGINT.length && value <= MAX_BIGINT)),
  "Task ID must be a valid positive BIGINT."
);

export const CreateTaskBody = TaskInput;

export const UpdateTaskBody = TaskPatch.refine(
  (patch) => Object.keys(patch).length > 0,
  "Provide at least one field to update."
);
