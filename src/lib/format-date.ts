const DAY_MS = 86_400_000;

function plural(days: number, unit: string): string {
  return `${days} ${unit}${days === 1 ? '' : 's'}`;
}

/** Human label for a past (or future) timestamp, local timezone, day-granular. */
export function formatRelative(now: number, ts: number): string {
  const days = Math.floor((now - ts) / DAY_MS);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${plural(days, 'day')} ago`;
  if (days < 365) return `${plural(Math.floor(days / 30), 'month')} ago`;
  return `${plural(Math.floor(days / 365), 'year')} ago`;
}

/** Deadline copy: "Due today", "Due in 12 days", "Overdue by 2 days". */
export function formatDue(now: number, ts: number): string {
  const days = Math.round((ts - now) / DAY_MS);
  if (days === 0) return 'Due today';
  if (days > 0) return `Due in ${plural(days, 'day')}`;
  return `Overdue by ${plural(-days, 'day')}`;
}

/** Local calendar date, e.g. "Dec 3, 2026". English copy matches the rest of the UI. */
export function formatDateLocal(ts: number): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(ts));
}
