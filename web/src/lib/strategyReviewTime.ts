import { applicationEvidenceInstant } from './applicationCommunicationDraft';

export function strategyReviewUtcMicros(value: string) {
  const instant = applicationEvidenceInstant(value, 'event_rfc3339');
  if (instant === null || !value.endsWith('Z')) return NaN;
  // SQLite and the review API retain microseconds, including at the period boundary.
  const fraction = value.split('.')[1]?.slice(0, -1) ?? '';
  return fraction.length > 6 ? NaN : instant * 1000 + Number(fraction.padEnd(6, '0').slice(3));
}
