export function resolveScheduleUpdate(due, time, today) {
  if (due !== undefined) {
    return {
      due: due || (time ? today : ""),
      time: time ?? (due ? undefined : ""),
    };
  }

  if (time !== undefined) {
    return {
      dueFallback: time ? today : undefined,
      time,
    };
  }

  return {};
}
