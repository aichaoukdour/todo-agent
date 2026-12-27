import assert from "node:assert/strict";
import test from "node:test";
import {
  isValidDateOnly,
  isValidDateRange,
} from "../lib/tasks/date-validation.mjs";

test("date validation accepts valid leap days", () => {
  assert.equal(isValidDateOnly("2024-02-29"), true);
});

test("date validation rejects impossible dates and non-date strings", () => {
  for (const value of ["2023-02-29", "2024-04-31", "2024-13-01", "0000-01-01", "2024-2-01"]) {
    assert.equal(isValidDateOnly(value), false, value);
  }
});

test("calendar date ranges must be ordered and at most 42 days", () => {
  assert.equal(isValidDateRange("2026-12-01", "2027-01-11"), true);
  assert.equal(isValidDateRange("2026-12-01", "2027-01-12"), false);
  assert.equal(isValidDateRange("2026-12-02", "2026-12-01"), false);
});
