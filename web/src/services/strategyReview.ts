import type { ApplicationFeedbackTag, ApplicationOutcome } from '@/types/applicationOutcome';
import { RESULT_LABELS, STAGE_LABELS } from '@/lib/applicationCommunicationDraft';
import { createApiClient } from './http';
import { strategyReviewUtcMicros } from '@/lib/strategyReviewTime';

export type ReviewPeriod = '30d' | '90d' | 'all';
export type RecordedOutcome = Pick<ApplicationOutcome, 'id' | 'stage' | 'result' | 'occurred_at' | 'feedback_tags'>
  & { has_external_feedback: boolean; interview_event_id?: number | null };
export interface ReviewArchive {
  id: number;
  application_id: number;
  resume_id: number;
  jd_version_id: number;
  submitted_at: string;
  in_period: boolean;
  outcomes: RecordedOutcome[];
}
export interface ReviewInterview {
  id: number;
  application_id: number;
  round: number;
  scheduled_at: string;
  has_note: boolean;
}
export interface ReviewData {
  period: ReviewPeriod;
  since: string | null;
  as_of: string;
  archives: ReviewArchive[];
  interviews: ReviewInterview[];
}

const tags: ApplicationFeedbackTag[] = [
  'technical_depth', 'communication', 'system_design', 'domain_experience', 'leadership', 'collaboration', 'other',
];
const http = createApiClient({ baseURL: '/api', timeout: 20_000 });
const validId = (value: number) => Number.isSafeInteger(value) && value > 0;
function unique() {
  const ids = new Set<number>();
  return (id: number) => {
    if (!validId(id) || ids.has(id)) return false;
    ids.add(id);
    return true;
  };
}
function valid(data: ReviewData, period: ReviewPeriod) {
  if (data?.period !== period || !Array.isArray(data.archives) || !Array.isArray(data.interviews)) return false;
  const now = strategyReviewUtcMicros(data.as_of);
  const since = data.since === null ? -Infinity : strategyReviewUtcMicros(data.since);
  if (!Number.isFinite(now) || (period === 'all' ? data.since !== null
    : now - since !== (period === '30d' ? 30 : 90) * 86400_000_000)) return false;
  const archive = unique();
  const outcome = unique();
  const interview = unique();
  for (const row of data.archives) {
    const submitted = strategyReviewUtcMicros(row?.submitted_at);
    if (!archive(row?.id) || !validId(row.application_id) || !validId(row.resume_id) || !validId(row.jd_version_id)
      || !Number.isFinite(submitted) || submitted > now || row.in_period !== (submitted >= since)
      || !Array.isArray(row.outcomes) || (!row.in_period && !row.outcomes.length)) return false;
    for (const record of row.outcomes) {
      const time = strategyReviewUtcMicros(record?.occurred_at);
      if (!outcome(record?.id) || !(time >= Math.max(since, submitted) && time <= now)
        || (record.interview_event_id != null
          && (!validId(record.interview_event_id) || record.stage !== 'interview'))
        || typeof record.has_external_feedback !== 'boolean' || !Array.isArray(record.feedback_tags)
        || !record.feedback_tags.every(tag => tags.includes(tag))
        || typeof record.stage !== 'string' || typeof record.result !== 'string'
        || !Object.prototype.hasOwnProperty.call(STAGE_LABELS, record.stage)
        || !Object.prototype.hasOwnProperty.call(RESULT_LABELS, record.result)) return false;
    }
  }
  return data.interviews.every(item => interview(item?.id) && validId(item.application_id)
    && Number.isInteger(item.round) && typeof item.has_note === 'boolean'
    && strategyReviewUtcMicros(item.scheduled_at) >= since && strategyReviewUtcMicros(item.scheduled_at) <= now);
}

export async function readStrategyReview(period: ReviewPeriod, signal?: AbortSignal) {
  const { data } = await http.get<ReviewData>('/application-strategy/review', { params: { period }, signal });
  if (!valid(data, period)) throw new Error('Invalid strategy review');
  return data;
}

export type FeedbackAdvice = { evidence: string; objective: string; exercise: string; check: string };
export async function requestFeedbackAdvice(appId: number, outcomeId: number, source: {
  workspace_scope: string; archive_id: number; resume_id: number; jd_version_id: number; submitted_at: string;
  occurred_at: string; interview_event_id: number | null; result: string; feedback_text: string;
  language: 'zh-CN' | 'en-US';
}, signal: AbortSignal): Promise<FeedbackAdvice> {
  const { data } = await http.post<FeedbackAdvice>(
    '/applications/' + appId + '/outcomes/' + outcomeId + '/strategy/feedback-advice', source, { signal, timeout: 90_000 },
  );
  const limits = { evidence: 1000, objective: 500, exercise: 2000, check: 1000 } as const;
  if (!data || !Object.keys(limits).every(key => {
    const value = data[key as keyof FeedbackAdvice];
    return typeof value === 'string' && !!value.trim() && Array.from(value).length <= limits[key as keyof FeedbackAdvice];
  })
    || !source.feedback_text.includes(data.evidence)) throw new Error('Invalid feedback advice');
  return data;
}
