export const DEFAULT_APPLICATION_TIME_ZONE = "Africa/Casablanca";

export function getApplicationTimeZone() {
  return process.env.APP_TIME_ZONE?.trim() || DEFAULT_APPLICATION_TIME_ZONE;
}

export function getCurrentDateInTimeZone(timeZone, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type) => parts.find((item) => item.type === type)?.value ?? "";

  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function getCurrentApplicationDate(now = new Date()) {
  return getCurrentDateInTimeZone(getApplicationTimeZone(), now);
}
