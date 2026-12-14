import dayjs from 'dayjs';
import type { Application } from '@/types/application';

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?$/;

function isRealCalendarDate(yearText: string, monthText: string, dayText: string): boolean {
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const utc = new Date(Date.UTC(year, month - 1, day));

  return utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === day;
}

function isStrictDateOnly(value: string): boolean {
  const match = DATE_ONLY_PATTERN.exec(value);
  return Boolean(match && match[0] === value && isRealCalendarDate(match[1], match[2], match[3]));
}

function isStrictDateTimeLike(value: string): boolean {
  const match = DATE_TIME_PATTERN.exec(value);
  return Boolean(match && match[0] === value && isRealCalendarDate(match[1], match[2], match[3]));
}

export function parseStrictDate(value?: string): dayjs.Dayjs | null {
  if (!value) return null;
  if (!isStrictDateOnly(value) && !isStrictDateTimeLike(value)) return null;

  const parsed = dayjs(value);
  return parsed.isValid() ? parsed : null;
}

// applied_at is populated even for newly saved leads. Only first_applied_at
// records entering the applied stage. A snapshot has its own submitted_at.
export function firstAppliedTime(job: Pick<Application, 'first_applied_at'>) {
  const value = job.first_applied_at;
  if (!value) return null;
  const bareUtc = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?$/.test(value);
  return parseStrictDate(bareUtc ? value + 'Z' : value);
}

export function appliedThisWeek<T extends Pick<Application, 'first_applied_at'>>(jobs: readonly T[], now: dayjs.Dayjs) {
  const start = now.locale('en').startOf('week');
  return jobs.flatMap(job => {
    const at = firstAppliedTime(job);
    return at && !at.isBefore(start) && !at.isAfter(now) ? [{ job, at }] : [];
  });
}
