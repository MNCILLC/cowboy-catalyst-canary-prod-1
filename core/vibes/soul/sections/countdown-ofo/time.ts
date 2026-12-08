export interface CountdownOfoTime {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

// Construct local wall-clock time explicitly; Date.parse treats date-only ISO strings as UTC.
export function parseLocalTarget(date: string, time: string): number | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  const timeMatch = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(time.trim());

  if (!dateMatch || !timeMatch) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hours = Number(timeMatch[1]);
  const minutes = Number(timeMatch[2]);
  const seconds = Number(timeMatch[3] ?? 0);

  if (year < 1000 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hours > 23 || minutes > 59 || seconds > 59) return null;

  const target = new Date(year, month - 1, day, hours, minutes, seconds);

  // Reject invalid calendar dates and local times skipped by daylight saving time.
  if (
    target.getFullYear() !== year ||
    target.getMonth() !== month - 1 ||
    target.getDate() !== day ||
    target.getHours() !== hours ||
    target.getMinutes() !== minutes ||
    target.getSeconds() !== seconds
  ) {
    return null;
  }

  return target.getTime();
}

export function getRemainingTime(target: number, now: number): CountdownOfoTime {
  const total = Math.max(0, Math.ceil((target - now) / 1000));

  return {
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}
