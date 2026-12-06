export const WEEKDAY_NAMES = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;

export function formatLocalDate(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function formatLocalDateTime(d: Date = new Date()): string {
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}000`;
}

export function startOfTodayLocalIso(now: Date = new Date()): string {
  return `${formatLocalDate(now)}T00:00:00`;
}

export function addDays(d: Date, days: number): Date {
  const next = new Date(d.getTime());
  next.setDate(next.getDate() + days);
  return next;
}

export function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.slice(0, 10).split("-").map((x) => Number(x));
  return new Date(y!, (m ?? 1) - 1, d ?? 1);
}

export function daysBetween(startDateStr: string, endDateStr: string): number {
  const [sy, sm, sd] = startDateStr.slice(0, 10).split("-").map(Number);
  const [ey, em, ed] = endDateStr.slice(0, 10).split("-").map(Number);
  const utcStart = Date.UTC(sy!, (sm ?? 1) - 1, sd ?? 1);
  const utcEnd = Date.UTC(ey!, (em ?? 1) - 1, ed ?? 1);
  return Math.trunc((utcEnd - utcStart) / 86_400_000);
}

export function weeksBetween(startDateStr: string, endDateStr: string): number {
  return Math.trunc(daysBetween(startDateStr, endDateStr) / 7);
}

export function weekdayName(dateStr: string): string {
  const d = parseLocalDate(dateStr);
  return WEEKDAY_NAMES[d.getDay()] ?? "周一";
}

export function mondayOfWeek(now: Date = new Date()): string {
  const day = now.getDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  return formatLocalDate(addDays(now, diff));
}
