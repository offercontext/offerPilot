import { expect, it, vi } from 'vitest';
import { readStrategyReview } from './strategyReview';

const http = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('./http', () => ({ createApiClient: () => http }));
const data = {
  period: '30d', since: '2026-11-10T08:00:00Z', as_of: '2026-12-10T08:00:00Z',
  archives: [{
    id: 10, application_id: 3, resume_id: 6, jd_version_id: 2, submitted_at: '2026-11-01T02:00:00Z', in_period: false,
    outcomes: [{
      id: 11, stage: 'interview', result: 'advanced', occurred_at: '2026-11-30T03:00:00Z',
      feedback_tags: ['collaboration'], has_external_feedback: true,
    }],
  }],
  interviews: [{ id: 4, round: 2, application_id: 3, scheduled_at: '2026-11-20T03:00:00Z', has_note: true }],
};
it('loads one projection scoped to the selected period and propagates cancellation', async () => {
  const signal = new AbortController().signal;
  http.get.mockResolvedValueOnce({ data });
  expect(await readStrategyReview('30d', signal)).toEqual(data);
  expect(http.get.mock.calls).toEqual([['/application-strategy/review', { params: { period: '30d' }, signal }]]);
});
it('rejects a stale scope, duplicate identities, unknown categories and impossible dates instead of undercounting', async () => {
  const archive = data.archives[0];
  const item = archive.outcomes[0];
  for (const change of [
    { period: 'all' }, { since: null }, { archives: [archive, archive] },
    { archives: [{ ...archive, id: 23 }, archive] },
    { archives: [{ ...archive, in_period: true }] },
    { archives: [{ ...archive, outcomes: [{ ...item, feedback_tags: ['constructor'] }] }] },
    { archives: [{ ...archive, outcomes: [{ ...item, stage: 'hidden' }] }] },
    { archives: [{ ...archive, outcomes: [{ ...item, occurred_at: '2026-10-15T08:00:00Z' }] }] },
    { interviews: [...data.interviews, ...data.interviews] },
    { interviews: [{ ...data.interviews[0], scheduled_at: '2026-11-31T00:00:00Z' }] },
    { interviews: [{ ...data.interviews[0], scheduled_at: '2026-12-11T00:00:00Z' }] },
  ]) {
    http.get.mockResolvedValueOnce({ data: { ...data, ...change } });
    await expect(readStrategyReview('30d')).rejects.toThrow();
  }
});
