import { t } from '@/i18n';
import { newRequestId } from '@/lib/requestId';
import { diffResumeContent } from '@/lib/resumeVersionDiff';
import type { Resume } from '@/types/resume';
import { positiveId, type Candidate, type Intent, type Plan, type Selection } from '@/services/submissionPlan';
import { compareRequirements } from '../personalFit/tailoring/comparison';

export type Job = { appId: number; company: string; position: string; jdVersion: number; jd: string };

export function matchesSource(plan: Plan, job: Job, saved?: Pick<Resume, 'id' | 'title' | 'content_json'>) {
  const item = plan.candidate;
  if (plan.application_id !== job.appId || plan.company !== job.company || plan.position !== job.position) return false;
  if (!item) return !saved;
  if (job.jdVersion !== item.jd_version_id || job.jd.trim() !== item.jd_text.trim()) return false;
  return !saved || (item.resume_id === saved.id && item.resume_title === saved.title
    && diffResumeContent(saved.content_json, item.content).identical);
}

export function reviewRows(item: Candidate) {
  return compareRequirements({ jd: item.jd_text, title: item.resume_title, content: item.content, hints: [] });
}

export function materialLabel(state: Candidate['material']['state']) {
  return {
    none: t('未准备材料包'), draft: t('材料包仍是草稿'), invalid: t('材料包内容不可用'),
    mismatch: t('材料包对应其他简历或岗位版本'), ready: t('材料包可选'),
    submitted: t('历史材料包未纳入本次核对'),
  }[state];
}

export function staleLabel(reason: Selection['reason']) {
  if (reason === 'missing') return t('原简历已移除，请选择另一份简历。');
  if (reason === 'jd') return t('岗位描述已更新，请核对新版要求。');
  return t('简历或岗位信息已变化，请重新核对。');
}

export function makeSelection(item: Candidate): Intent {
  return { action: 'select', body: {
    resume_id: item.resume_id, jd_version_id: item.jd_version_id, review_hash: item.review_hash,
    confirmed: true, idempotency_key: newRequestId(),
  } };
}

// Preserve the original key on a lost response, including across a tab reload.
// Only identifiers, hashes, time and consent flags ever enter session storage.
const fallback = new Map<number, Intent>();
const storageKey = (appId: number) => 'offerpilot:submission-plan:' + appId;
export function storePending(appId: number, intent?: Intent) {
  try {
    if (intent) sessionStorage.setItem(storageKey(appId), JSON.stringify({ appId, ...intent }));
    else sessionStorage.removeItem(storageKey(appId));
    fallback.delete(appId);
  } catch {
    if (intent) fallback.set(appId, intent);
    else fallback.delete(appId);
  }
}

export function readPending(appId: number): Intent | undefined {
  if (fallback.has(appId)) return fallback.get(appId);
  try {
    const stored = JSON.parse(sessionStorage.getItem(storageKey(appId)) ?? 'null');
    if (!stored || stored.appId !== appId) return;
    const { action, body } = stored;
    if (!body || body.confirmed !== true || !/^[0-9a-f]{64}$/.test(body.review_hash)
      || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(body.idempotency_key)) return;
    if (action === 'select' && Object.keys(body).length === 5
      && positiveId(body.resume_id) && positiveId(body.jd_version_id)) return { action, body };
    if (action === 'confirm' && Object.keys(body).length === 6 && positiveId(body.selection_id)
      && typeof body.include_material === 'boolean' && typeof body.submitted_at === 'string'
      && Number.isFinite(Date.parse(body.submitted_at))) return { action, body };
  } catch { /* Ignore an unreadable or malformed entry. */ }
}
