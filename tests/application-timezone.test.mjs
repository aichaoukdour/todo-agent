import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_APPLICATION_TIME_ZONE,
  getCurrentDateInTimeZone,
  getDateInTimeZone,
  getTimeOfDayInTimeZone,
  isValidIanaTimeZone,
} from "../lib/application-timezone.mjs";

test("uses the documented default timezone for users without a configured timezone", () => {
  assert.equal(
    getCurrentDateInTimeZone(DEFAULT_APPLICATION_TIME_ZONE, new Date("2026-07-01T23:30:00.000Z")),
    "2026-07-02"
  );
});

test("the same instant has different local dates for users in different timezones", () => {
  const now = new Date("2026-06-01T00:30:00.000Z");

  assert.equal(getCurrentDateInTimeZone("Africa/Casablanca", now), "2026-06-01");
  assert.equal(getCurrentDateInTimeZone("America/Los_Angeles", now), "2026-05-31");
});

test("selects the morning and evening theme using local time boundaries", () => {
  assert.equal(
    getTimeOfDayInTimeZone("UTC", new Date("2026-06-01T05:59:00.000Z")),
    "evening"
  );
  assert.equal(
    getTimeOfDayInTimeZone("UTC", new Date("2026-06-01T06:00:00.000Z")),
    "morning"
  );
  assert.equal(
    getTimeOfDayInTimeZone("UTC", new Date("2026-06-01T17:59:00.000Z")),
    "morning"
  );
  assert.equal(
    getTimeOfDayInTimeZone("UTC", new Date("2026-06-01T18:00:00.000Z")),
    "evening"
  );
});

test("selects the background using the configured timezone", () => {
  assert.equal(
    getTimeOfDayInTimeZone("America/Los_Angeles", new Date("2026-06-01T12:30:00.000Z")),
    "evening"
  );
});

test("relative calendar dates remain correct across the spring DST transition", () => {
  const beforeTransition = new Date("2026-03-08T09:30:00.000Z");

  assert.equal(getCurrentDateInTimeZone("America/Los_Angeles", beforeTransition), "2026-03-08");
  assert.equal(getDateInTimeZone("America/Los_Angeles", 1, beforeTransition), "2026-03-09");
  assert.equal(getDateInTimeZone("America/Los_Angeles", -1, beforeTransition), "2026-03-07");
});

test("relative calendar dates remain correct across the fall DST transition", () => {
  const beforeTransition = new Date("2026-11-01T08:30:00.000Z");

  assert.equal(getCurrentDateInTimeZone("America/Los_Angeles", beforeTransition), "2026-11-01");
  assert.equal(getDateInTimeZone("America/Los_Angeles", 1, beforeTransition), "2026-11-02");
});

test("validates IANA timezone identifiers", () => {
  assert.equal(isValidIanaTimeZone("Africa/Casablanca"), true);
  assert.equal(isValidIanaTimeZone("Not/A_Timezone"), false);
  assert.equal(isValidIanaTimeZone(""), false);
  assert.throws(
    () => getCurrentDateInTimeZone("Not/A_Timezone", new Date("2026-07-01T23:30:00.000Z")),
    RangeError
  );
});
