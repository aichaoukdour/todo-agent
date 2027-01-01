export const DEFAULT_APPLICATION_TIME_ZONE = "Africa/Casablanca";

export function isValidIanaTimeZone(timeZone) {
  if (typeof timeZone !== "string" || timeZone.trim() === "") return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format();
    return true;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}

export function getDateInTimeZone(timeZone, dayOffset = 0, now = new Date()) {
  if (!Number.isSafeInteger(dayOffset)) {
    throw new RangeError("Timezone date offset must be a safe integer.");
  }
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type) => parts.find((item) => item.type === type)?.value ?? "";
  const year = Number(part("year"));
  const month = Number(part("month"));
  const day = Number(part("day"));
  const date = new Date(Date.UTC(year, month - 1, day + dayOffset));

  return date.toISOString().slice(0, 10);
}

export function getCurrentDateInTimeZone(timeZone, now = new Date()) {
  return getDateInTimeZone(timeZone, 0, now);
}

export function getTimeOfDayInTimeZone(timeZone, now = new Date()) {
  const hourPart = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    hourCycle: "h23",
  })
    .formatToParts(now)
    .find((part) => part.type === "hour");

  if (!hourPart) {
    throw new Error("Could not determine the local hour for the timezone.");
  }

  const hour = Number(hourPart.value);
  return hour >= 6 && hour < 18 ? "morning" : "evening";
}
