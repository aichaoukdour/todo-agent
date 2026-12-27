import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_APPLICATION_TIME_ZONE,
  getApplicationTimeZone,
  getCurrentApplicationDate,
} from "../lib/application-timezone.mjs";

const originalTimeZone = process.env.APP_TIME_ZONE;

test.afterEach(() => {
  if (originalTimeZone === undefined) {
    delete process.env.APP_TIME_ZONE;
  } else {
    process.env.APP_TIME_ZONE = originalTimeZone;
  }
});

test("defaults to Africa/Casablanca", () => {
  delete process.env.APP_TIME_ZONE;

  assert.equal(getApplicationTimeZone(), DEFAULT_APPLICATION_TIME_ZONE);
  assert.equal(
    getCurrentApplicationDate(new Date("2026-07-01T23:30:00.000Z")),
    "2026-07-02"
  );
});

test("uses APP_TIME_ZONE when configured", () => {
  process.env.APP_TIME_ZONE = "UTC";

  assert.equal(getApplicationTimeZone(), "UTC");
  assert.equal(
    getCurrentApplicationDate(new Date("2026-07-01T23:30:00.000Z")),
    "2026-07-01"
  );
});

test("rejects an invalid configured timezone", () => {
  process.env.APP_TIME_ZONE = "Not/A_Timezone";

  assert.throws(
    () => getCurrentApplicationDate(new Date("2026-07-01T23:30:00.000Z")),
    RangeError
  );
});
