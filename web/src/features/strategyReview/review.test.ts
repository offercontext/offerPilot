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
    expect(focus.action).toContain('没有数据就说明还能查什么');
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
  it('uses only the latest same-stage waiting record as action evidence, but retains all history', () => {
    const first = outcome(1, { result: 'no_response', stage: 'screening' });
    const newer = outcome(2, { result: 'no_response', stage: 'screening', occurred_at: '2026-11-20T04:00:00Z' });
    const other = outcome(3, { result: 'no_response', stage: 'screening' });
    const result = deriveReview(sample([archive(1, 2, first, newer), archive(2, 5, other)]),
      [...apps, { ...apps[1], id: 5 }], '');
    expect(result.outcomes.map(row => row.result.id)).toEqual([2, 3, 1]);
    expect(result.step?.kind).toBe('follow');
    expect(result.step?.facts.flatMap(row => row.kind === 'outcome' ? [row.result.id] : [])).toEqual([2, 3]);
  });
  it('selects one stable same-instant wait representative, retaining all history', () => {
    const first = outcome(1, { result: 'no_response', stage: 'screening' });
    const sameInstant = outcome(2, { result: 'no_response', stage: 'screening' });
    for (const rows of [[first, sameInstant], [sameInstant, first]]) {
      const report = deriveReview(sample([archive(1, 2, ...rows)]), apps, '');
      expect(report.outcomes.map(row => row.result.id)).toEqual([2, 1]);
      expect(report.step?.facts.flatMap(row => row.kind === 'outcome' ? [row.result.id] : [])).toEqual([2]);
    }
    // The API retains microseconds. Row IDs are not event chronology.
    const later = { ...first, occurred_at: '2026-11-20T04:00:00.000002Z' };
    const earlier = { ...sameInstant, occurred_at: '2026-11-20T04:00:00.000001Z' };
    const report = deriveReview(sample([archive(1, 2, earlier, later)]), apps, '');
    expect(report.step?.facts.flatMap(row => row.kind === 'outcome' ? [row.result.id] : [])).toEqual([1]);
    expect(report.outcomes).toHaveLength(2);
  });

  it('suggests achievable offline practice without assuming shared feedback or a timer', () => {
    for (const stage of ['interview', 'written_test'] as const) {
      const records = [archive(1, 1, outcome(1, { stage, has_external_feedback: false, feedback_tags: [] })),
        archive(2, 2, outcome(2, { stage, has_external_feedback: false, feedback_tags: [] }))];
      const report = deriveReview(sample(records), apps, '');
      expect(report.step?.kind).toBe('stage');
      expect(report.step?.facts).toHaveLength(2);
      if (stage === 'interview') {
        expect(report.step?.action).toContain('选一份投递档案');
        expect(report.step?.action).toContain('两次追问都有记录时');
        expect(rehearsalSources(report.step)).toHaveLength(2);
      } else {
        expect(report.step?.action).toContain('先回忆一道笔试题');
        expect(report.step?.action).toContain('如果记录了原时间限制');
        expect(rehearsalSources(report.step)).toHaveLength(0);
      }
    }
  });

  it('does not recommend following an old wait after a newer submission already has a wait record', () => {
    const older = archive(1, 2, outcome(1, { stage: 'screening', result: 'no_response' }));
    const latest = { ...archive(2, 2, outcome(2, { stage: 'screening', result: 'no_response', occurred_at: '2026-11-23T10:00:00Z' })),
      submitted_at: '2026-11-21T10:00:00Z' };
    const result = deriveReview(sample([older, latest]), apps, '');
    expect(result.outcomes.map(row => row.result.id)).toEqual([2, 1]);
    expect(result.submissions.map(row => row.archive.id)).toEqual([1, 2]);
    expect(result.step?.kind).toBe('follow');
    expect(result.step?.facts.flatMap(row => row.kind === 'outcome' ? [row.archive.id] : [])).toEqual([2]);
    expect(rehearsalSources(result.step)).toEqual([]);
  });
  it('supersedes an old wait when a new submission occurs later in the same millisecond', () => {
    const before = '2026-11-20T04:00:00.000001Z';
    const after = '2026-11-20T04:00:00.000002Z';
    const older = archive(1, 2, outcome(1, { result: 'no_response', stage: 'screening', occurred_at: before }));
    const newer = { ...archive(2, 2), submitted_at: after };
    const report = deriveReview(sample([older, newer]), apps, '');
    expect(report.step?.kind).toBe('missing');
    expect(report.outcomes.map(row => row.result.id)).toEqual([1]);
    expect(report.step?.facts.flatMap(row => row.kind === 'submission' ? [row.archive.id] : [])).toEqual([2]);
  });

  it('does not suppress a wait after earlier activity in the same millisecond, but suppresses it at the same or later instant', () => {
    const at = '2026-11-20T04:00:00.000002Z';
    const wait = outcome(1, { result: 'no_response', stage: 'screening', occurred_at: at });
    for (const [activityAt, expected] of [
      ['2026-11-20T04:00:00.000001Z', 'follow'],
      [at, 'progress'],
      ['2026-11-20T04:00:00.000003Z', 'progress'],
    ] as const) {
      const activity = outcome(2, { result: 'advanced', stage: 'applied', occurred_at: activityAt });
      const report = deriveReview(sample([archive(1, 2, wait, activity)]), apps, '');
      expect(report.step?.kind).toBe(expected);
      expect(report.outcomes).toHaveLength(2);
    }
  });

  it('does not treat a later wait at a different stage as proof that the earlier record was updated', () => {
    const first = outcome(1, { result: 'no_response', stage: 'screening' });
    const later = outcome(2, { result: 'no_response', stage: 'interview', occurred_at: '2026-11-20T04:00:00Z' });
    const result = deriveReview(sample([archive(1, 2, first, later)]), apps, '');
    expect(result.step?.facts.flatMap(row => row.kind === 'outcome' ? [row.result.id] : [])).toEqual([2, 1]);
  });
  it('keeps independent interview waits when the round differs or is unknown', () => {
    const first = outcome(1, { result: 'no_response', interview_event_id: 10 });
    const newer = outcome(2, { result: 'no_response', interview_event_id: 10, occurred_at: '2026-11-20T04:00:00Z' });
    const different = outcome(3, { result: 'no_response', interview_event_id: 11 });
    const unknown = outcome(4, { result: 'no_response', interview_event_id: null });
    const result = deriveReview(sample([archive(1, 2, first, newer, different, unknown)]), apps, '');
    expect(result.step?.facts.flatMap(row => row.kind === 'outcome' ? [row.result.id] : [])).toEqual([2, 4, 3]);
    expect(result.outcomes).toHaveLength(4);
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

const firstRound = '2026-10-28T10:00:00Z';
const secondRound = '2026-11-19T10:00:00Z';
const advanced = (id: number, eventId: number | null, when = firstRound) => ({
  ...outcome(id, { result: 'advanced', occurred_at: when, has_external_feedback: false }),
  interview_event_id: eventId,
});
const rejected = (id: number, eventId: number) => ({
  ...outcome(id, { occurred_at: secondRound }),
  interview_event_id: eventId,
});

it('keeps the same later interview evidence and exact archived practice in 30 and 90 days', () => {
  const mine = rejected(17, 123);
  const theirs = rejected(18, 456);
  const recent = sample([
    { ...archive(71, 1, mine), in_period: false },
    { ...archive(72, 2, theirs), in_period: false },
  ]);
  const extended: ReviewData = {
    ...recent, period: '90d', since: '2026-09-02T16:30:00Z',
    archives: [
      { ...archive(71, 1, mine, advanced(9, 122)), submitted_at: '2026-10-10T10:00:00Z' },
      { ...archive(72, 2, theirs, advanced(10, 455)), submitted_at: '2026-10-11T10:00:00Z' },
    ],
  };
  const outcomes = recent.archives.map((row, index) => ({ ...row, submitted_at: extended.archives[index].submitted_at }));
  const short = deriveReview({ ...recent, archives: outcomes }, apps, '');
  const long = deriveReview(extended, apps, '');
  expect(long.outcomes).toHaveLength(4);
  for (const report of [short, long]) {
    expect(report.step?.kind).toBe('theme');
    expect(report.step?.title).toContain('技术深度');
    expect(report.step?.facts.flatMap(f => f.kind === 'outcome' ? [f.result.id] : [])).toEqual([18, 17]);
    expect(rehearsalSources(report.step).flatMap(f => f.kind === 'submission' ? [f.archive.id] : [])).toEqual([72, 71]);
  }
});

it('recognises a distinct prior round earlier within the same millisecond without using record ID as chronology', () => {
  const earlier = advanced(19, 122, '2026-11-19T10:00:00.000001Z');
  const later = { ...rejected(17, 123), occurred_at: '2026-11-19T10:00:00.000002Z' };
  const other = rejected(18, 456);
  const report = deriveReview(sample([archive(71, 1, later, earlier), archive(72, 2, other)]), apps, '');
  expect(report.step?.kind).toBe('theme');
  expect(report.step?.facts.flatMap(row => row.kind === 'outcome' ? [row.result.id] : [])).toEqual([17, 18]);
  expect(report.outcomes).toHaveLength(3);
});

it.each([
  ['same interview', advanced(9, 123)],
  ['unknown event', advanced(9, null)],
  ['invalid event', advanced(9, -1)],
  ['reversed chronology', advanced(9, 122, '2026-11-20T10:00:00Z')],
  ['same recorded instant', advanced(9, 122, secondRound)],
  ['different kind of result', { ...advanced(9, 122), result: 'withdrawn' as const }],
] as const)('retains conservative review for %s', (_label, conflicting) => {
  const data = sample([archive(71, 1, rejected(17, 123), conflicting), archive(72, 2, rejected(18, 456))]);
  const report = deriveReview(data, apps, '');
  expect(report.outcomes).toHaveLength(3);
  expect(report.step?.kind).toBe('inspect');
  expect(rehearsalSources(report.step)).toEqual([]);
});
