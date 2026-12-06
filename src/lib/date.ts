const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;
export const MIN_VALID_YEAR = 1970;
export const MAX_VALID_YEAR = 2100;
export const MAX_DATE_RANGE_DAYS = 3660;

export function parseYmd(ymd: string): { y: number; m: number; d: number } {
  const match = YMD_RE.exec(ymd);
  if (!match) {
    throw new Error(`Invalid YYYY-MM-DD date string: "${ymd}"`);
  }
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (y < MIN_VALID_YEAR || y > MAX_VALID_YEAR) {
    throw new Error(
      `Date year out of supported range (${MIN_VALID_YEAR}-${MAX_VALID_YEAR}): "${ymd}"`
    );
  }
  const utc = new Date(Date.UTC(y, m - 1, d));
  if (
    utc.getUTCFullYear() !== y ||
    utc.getUTCMonth() + 1 !== m ||
    utc.getUTCDate() !== d
  ) {
    throw new Error(`Calendar date does not exist: "${ymd}"`);
  }
  return { y, m, d };
}

export function isValidYmd(value: string): boolean {
  try {
    parseYmd(value);
    return true;
  } catch {
    return false;
  }
}

export function formatUtcYmd(date: Date): string {
  const y = String(date.getUTCFullYear()).padStart(4, "0");
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getLocalToday(): string {
  const now = new Date();
  const y = String(now.getFullYear()).padStart(4, "0");
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDays(ymd: string, delta: number): string {
  if (!Number.isInteger(delta)) {
    throw new Error(`Day delta must be an integer: ${delta}`);
  }
  const { y, m, d } = parseYmd(ymd);
  const utc = new Date(Date.UTC(y, m - 1, d + delta));
  const outYear = utc.getUTCFullYear();
  if (outYear < MIN_VALID_YEAR || outYear > MAX_VALID_YEAR) {
    throw new Error(`Resulting date year out of range: ${outYear}`);
  }
  return formatUtcYmd(utc);
}

export function daysBetween(startYmd: string, endYmd: string): number {
  const s = parseYmd(startYmd);
  const e = parseYmd(endYmd);
  const sMs = Date.UTC(s.y, s.m - 1, s.d);
  const eMs = Date.UTC(e.y, e.m - 1, e.d);
  return Math.round((eMs - sMs) / MS_PER_DAY);
}

export function dateRange(
  startYmd: string,
  endYmd: string,
  maxDays = MAX_DATE_RANGE_DAYS
): string[] {
  const s = parseYmd(startYmd);
  const e = parseYmd(endYmd);
  const startMs = Date.UTC(s.y, s.m - 1, s.d);
  const endMs = Date.UTC(e.y, e.m - 1, e.d);
  const span = Math.round((endMs - startMs) / MS_PER_DAY);
  if (span < 0) return [];
  if (span > maxDays) {
    throw new RangeError(
      `Date range exceeds maximum span of ${maxDays} days (got ${span})`
    );
  }
  const out: string[] = [];
  for (let i = 0; i <= span; i++) {
    out.push(formatUtcYmd(new Date(startMs + i * MS_PER_DAY)));
  }
  return out;
}

export function formatShortDate(ymd: string): string {
  const { y, m, d } = parseYmd(ymd);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function formatDisplayDate(
  ymd: string,
  todayYmd = getLocalToday()
): string {
  const diff = daysBetween(todayYmd, ymd);
  if (diff === 0) return "Today";
  if (diff === -1) return "Yesterday";
  if (diff === 1) return "Tomorrow";
  const { y, m, d } = parseYmd(ymd);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}
