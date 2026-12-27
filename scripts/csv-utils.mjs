const legacyTaskHeaders = ["Task", "Priority", "Due", "Status", "Category", "Notes"];
const exportedTaskHeaders = [
  "Task",
  "Priority",
  "Due",
  "Time",
  "Status",
  "Category",
  "Notes",
];
const timestampHeaders = ["Created At", "Updated At", "Completed At"];

export function parseCsv(input) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const source = input.replace(/^\uFEFF/, "");

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index += 1;
      row.push(field);
      if (row.some((value) => value.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error("CSV has an unterminated quoted field.");
  if (field.length || row.length) {
    row.push(field);
    if (row.some((value) => value.length > 0)) rows.push(row);
  }
  return rows;
}

export function getCsvFormat(headers) {
  if (!Array.isArray(headers)) {
    throw new Error("CSV is empty or does not contain a header row.");
  }

  const isHeader = (expected) =>
    expected.length === headers.length &&
    expected.every((value, index) => headers[index] === value);

  if (isHeader(exportedTaskHeaders)) {
    return { scheduledTime: true, timestamps: false };
  }
  if (isHeader(legacyTaskHeaders)) {
    return { scheduledTime: false, timestamps: false };
  }
  if (isHeader([...legacyTaskHeaders, ...timestampHeaders])) {
    return { scheduledTime: false, timestamps: true };
  }
  throw new Error(
    `CSV header must be ${legacyTaskHeaders.join(",")}, ` +
      `${exportedTaskHeaders.join(",")}, or ${legacyTaskHeaders.join(",")} ` +
      `with optional ${timestampHeaders.join(",")}`
  );
}

export function getCsvTask(row, format) {
  if (format.scheduledTime) {
    const [title, priority, due, time, status, tag, notes] = row;
    return { title, priority, due, time, status, tag, notes };
  }

  const [title, priority, due, status, tag, notes, createdAt, updatedAt, completedAt] =
    row;
  return {
    title,
    priority,
    due,
    time: "",
    status,
    tag,
    notes,
    createdAt: createdAt ?? "",
    updatedAt: updatedAt ?? "",
    completedAt: completedAt ?? "",
  };
}
