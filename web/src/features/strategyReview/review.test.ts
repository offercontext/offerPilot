import { describe, expect, it } from 'vitest';
import dayjs from 'dayjs';
import { computeFunnel, computeKpis, computeMomentum } from '@/lib/insights';
import type { Application } from '@/types/application';
import type { RecordedOutcome, ReviewArchive, ReviewData, ReviewInterview } from '@/services/strategyReview';
import { deriveReview, directions, rehearsalSources } from './review';

const time = '2026-11-19T10:00:00Z';
export const apps = [
  { id: 1, company_name: '甲公司', position_name: '工程师', status: 'closed' },
  { id: 2, company_name: '乙公司', position_name: '工程师', status: 'applied' },
  { id: 3, company_name: '丙公司', position_name: '产品经理', status: 'offer' },
  { id: 4, company_name: '丁公司', position_name: '市场', deleted_at: time },
] as Application[];
export const outcome = (id: number, extra: Partial<RecordedOutcome> = {}): RecordedOutcome => ({
  id, stage: 'interview', result: 'rejected', occurred_at: time, feedback_tags: ['technical_depth'],
  has_external_feedback: true, ...extra,
});
export const archive = (id: number, appId: number, ...results: RecordedOutcome[]): ReviewArchive => ({
  id, application_id: appId, resume_id: 8, jd_version_id: appId, submitted_at: '2026-11-17T10:00:00Z',
  in_period: true, outcomes: results,
});
export const interview = (id: number, appId: number, noted = false): ReviewInterview => ({
  id, round: 1, application_id: appId, scheduled_at: time, has_note: noted,
});
export const sample = (archives: ReviewArchive[], interviews: ReviewInterview[] = []): ReviewData => ({
  as_of: '2026-12-01T16:30:00Z', period: '30d', since: '2026-11-01T16:30:00Z', archives, interviews,
});
describe('next experiment based only on attributable history', () => {
  it('does not turn pending jobs, closed jobs or future dates into completed actions', () => {
    const board: Application[] = [
      { ...apps[0], status: 'closed', applied_at: '2026-11-19T10:00:00' },
      { ...apps[1], status: 'pending', applied_at: '2026-11-20T10:00:00Z' },
    ];
    const report = deriveReview(sample([]), board, '');
    expect(report.step).toBeUndefined();
    expect(report.submissions).toHaveLength(0);
    expect(report.outcomes).toHaveLength(0);
    expect(computeKpis(board, dayjs(time))).toMatchObject({ total: 2, progressedOrClosedShare: 0.5, weeklyDelta: 1 });
    expect(computeMomentum(board, 1, dayjs(time))[0].count).toBe(1);
    expect(computeKpis(board, dayjs(time).subtract(1, 'minute')).weeklyDelta).toBe(0);
    expect(computeFunnel(board).map(stage => stage.ratio)).toEqual([1, 0, 0, 0]);
  });
  it('counts distinct jobs, archive IDs, outcomes and interview appointments independently', () => {
    const data = sample([
      archive(1, 1, outcome(1)), archive(2, 1, outcome(2)), archive(3, 2),
      { ...archive(4, 3, outcome(3)), in_period: false }, archive(5, 4), archive(6, 99),
    ], [interview(5, 1), interview(6, 1, true), interview(7, 4), interview(8, 99)]);
    const result = deriveReview(data, apps, '');
    expect(result.jobs).toBe(2);
    expect(result.submissions).toHaveLength(3);
    expect(result.missing.map(row => row.archive.id)).toEqual([3]);
    expect(result.interviews).toHaveLength(2);
    expect(result.outcomes).toHaveLength(3);
    expect(result.outcomes.find(row => row.result.id === 3)?.archive.id).toBe(4);
    expect(result.earlier).toBe(1);
    expect(directions(data, apps)).toEqual(expect.arrayContaining(['工程师', '产品经理']));
    expect(directions(data, apps)).not.toContain('市场');
    const scoped = deriveReview(data, apps, '产品经理');
    expect(scoped.outcomes.map(row => row.app.id)).toEqual([3]);
    expect(scoped.submissions).toHaveLength(0);
    expect(scoped.interviews).toHaveLength(0);
    expect(scoped.step?.kind).toBe('inspect');
  });
  it('requires the same stage and tag on at least two different jobs with feedback', () => {
    const one = archive(1, 1, outcome(1), outcome(2));
    const another = archive(2, 2, outcome(3));
    const select = (rows: ReviewArchive[]) => deriveReview(sample(rows), apps, '').step!;
    expect(select([one, archive(5, 1, outcome(4))]).kind).toBe('inspect');
    expect(select([one, archive(3, 2, outcome(4, { stage: 'written_test' }))]).kind).toBe('inspect');
    expect(select([one, archive(3, 2, outcome(4, { has_external_feedback: false }))]).kind).toBe('stage');
    const focus = select([one, another]);
    expect(focus.kind).toBe('theme');
    expect(focus.basis).toContain('2 个岗位');
    expect(focus.title).toContain('技术深度');
    expect(focus.facts).toHaveLength(3);
    expect(focus.action).toContain('指标');
    expect(focus.check).not.toMatch(/能力不足|成功率|一定|导致/);
  });
  it('keeps separate archives without treating the same saved posting as independent evidence', () => {
    const records = [archive(8, 1, outcome(1)), archive(9, 2, outcome(2))];
    const first = { ...apps[0], job_url: 'https://jobs.example.org/postings/123' };
    const same = { ...first, id: 2 };
    const replay = (second: Application) => deriveReview(sample(records), [first, second], '');
    const duplicate = replay(same);
    expect(duplicate.jobs).toBe(1);
    expect(duplicate.step?.kind).toBe('inspect');
    expect(rehearsalSources(duplicate.step)).toEqual([]);
    expect(duplicate.outcomes.map(row => row.archive.id)).toEqual([9, 8]);
    expect(duplicate.submissions.map(row => row.archive.id)).toEqual([8, 9]);

    const distinct = replay({ ...same, job_url: 'https://jobs.example.org/postings/124' });
    expect(distinct.step).toMatchObject({ kind: 'theme', basis: expect.stringContaining('2 个岗位') });
    expect(rehearsalSources(distinct.step).map(row => 'archive' in row && row.archive.id)).toEqual([9, 8]);
    expect(replay({ ...same, job_url: '' }).step?.kind).toBe('theme');
    expect(replay({ ...same, position_name: '设计师' }).step?.kind).toBe('theme');
  });

  it('does not count a known duplicate with a contradictory result toward a recurring issue', () => {
    const first = { ...apps[0], job_url: 'https://jobs.example.org/postings/123' };
    const records = [archive(8, 1, outcome(1)), archive(9, 2, outcome(2, { result: 'advanced' })),
      archive(10, 3, outcome(3))];
    const summary = deriveReview(sample(records), [first, { ...first, id: 2 }, apps[2]], '');
    expect(summary.outcomes).toHaveLength(3);
    expect(summary.step?.kind).toBe('inspect');
    expect(rehearsalSources(summary.step)).toEqual([]);
  });

  it('prefers the more recent feedback when two themes have equal job coverage', () => {
    const old: Partial<RecordedOutcome> = { stage: 'screening', feedback_tags: ['domain_experience'] };
    const data = sample([
      archive(1, 1, outcome(1, old), outcome(3)),
      archive(2, 2, outcome(2, old), outcome(4, { occurred_at: '2026-11-28T10:00:00Z' })),
    ]);
    const focus = deriveReview(data, apps, '').step;
    expect(focus?.title).toContain('技术深度');
    expect(focus?.facts.map(row => row.kind === 'outcome' && row.result.id)).toEqual([4, 3]);
  });
  it('does not infer a recurring failure from contradictory or corrected results', () => {
    const data = sample([archive(1, 1, outcome(1), outcome(2, { result: 'advanced' })), archive(2, 2, outcome(3))]);
    const result = deriveReview(data, apps, '');
    expect(result.step?.kind).toBe('inspect');
    expect(result.outcomes).toHaveLength(3);
  });
  it('keeps a missing outcome separate from a recorded lack of reply or subsequent progress', () => {
    const none = archive(1, 1);
    const waiting = archive(2, 2, outcome(1, { result: 'no_response' }));
    const review = (list: ReviewArchive[]) => deriveReview(sample(list), apps, '');
    expect(review([none]).step?.kind).toBe('missing');
    expect(review([none]).outcomes).toHaveLength(0);
    expect(review([none, waiting]).step?.kind).toBe('follow');
    expect(review([none, waiting]).missing).toHaveLength(1);
    const resolved = { ...waiting, outcomes: [...waiting.outcomes, outcome(3, { result: 'advanced', occurred_at: '2026-11-20T04:00:00Z' })] };
    expect(review([resolved]).step?.kind).toBe('progress');
    expect(review([resolved]).outcomes).toHaveLength(2);
    expect(review([archive(2, 2, outcome(4, { result: 'withdrawn' }))]).step?.kind).toBe('inspect');
  });
  it('does not suggest follow-up for an earlier stage once the application progressed', () => {
    const data = sample([archive(2, 2, outcome(3, { result: 'no_response', stage: 'screening' }))]);
    const current = apps.map(app => ({ ...app, status: 'interview' as const }));
    const result = deriveReview(data, current, '');
    expect(result.step?.kind).not.toBe('follow');
    expect(result.outcomes).toHaveLength(1);
  });
  it('surfaces an unreviewed interview without assuming a resume or a failed outcome', () => {
    const review = deriveReview(sample([], [interview(9, 1), interview(10, 2, true)]), apps, '');
    expect(review.step?.kind).toBe('notes');
    expect(review.step?.facts).toHaveLength(1);
    expect(review.step?.facts[0]).not.toHaveProperty('archive');
    expect(deriveReview(sample([]), apps, '').step).toBeUndefined();
  });
});
