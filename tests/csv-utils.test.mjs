import assert from "node:assert/strict";
import test from "node:test";
import { getCsvFormat, getCsvTask, parseCsv } from "../scripts/csv-utils.mjs";

test("dashboard CSV exports preserve scheduled times on import", () => {
  const rows = parseCsv(
    '"Task","Priority","Due","Time","Status","Category","Notes"\r\n' +
      '"Call, review","High","2026-12-27","09:30","To do","Work","Bring notes"'
  );
  const format = getCsvFormat(rows[0]);

  assert.deepEqual(getCsvTask(rows[1], format), {
    title: "Call, review",
    priority: "High",
    due: "2026-12-27",
    time: "09:30",
    status: "To do",
    tag: "Work",
    notes: "Bring notes",
  });
});

test("legacy CSV formats remain supported", () => {
  const legacy = getCsvFormat(["Task", "Priority", "Due", "Status", "Category", "Notes"]);
  assert.equal(getCsvTask(["Task", "", "", "To do", "", ""], legacy).time, "");

  const timestamped = getCsvFormat([
    "Task",
    "Priority",
    "Due",
    "Status",
    "Category",
    "Notes",
    "Created At",
    "Updated At",
    "Completed At",
  ]);
  assert.equal(
    getCsvTask(["Task", "", "", "Done", "", "", "a", "b", "c"], timestamped)
      .completedAt,
    "c"
  );
});
