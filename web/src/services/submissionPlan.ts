import axios from 'axios';
import type { ResumeContent } from '@/types/resume';
import { createApiClient } from './http';

export interface Candidate {
  resume_id: number;
  resume_title: string;
  jd_version_id: number;
  jd_version_number: number;
  jd_text: string;
  content: ResumeContent;
  material: { state: 'none' | 'draft' | 'submitted' | 'invalid' | 'mismatch' | 'ready'; id: number | null; content?: Record<string, unknown> };
  review_hash: string;
}

export type Selection = Pick<Candidate, 'resume_id' | 'resume_title' | 'jd_version_id' | 'jd_version_number'> & {
  id: number;
  state: 'ready' | 'stale' | 'archived';
  reason: 'missing' | 'jd' | 'source' | null;
  snapshot_id: number | null;
  submitted_at: string | null;
};

export interface Plan {
  application_id: number;
  company: string;
  position: string;
  status: string;
  selection: Selection | null;
  candidate: Candidate | null;
}

type Reviewed = { idempotency_key: string; review_hash: string; confirmed: true };
export type Intent =
  | { action: 'select'; body: Reviewed & { resume_id: number; jd_version_id: number } }
  | { action: 'confirm'; body: Reviewed & { selection_id: number; submitted_at: string; include_material: boolean } };

interface Receipt {
  application_id: number; selection_id: number; resume_id: number; jd_version_id: number; snapshot_id: number | null;
}
export class PlanError extends Error {
  constructor(readonly kind: 'changed' | 'invalid' | 'unexportable' | 'offline' | 'unknown') { super(kind); }
}

function failure(error: unknown, write: boolean) {
  const response = axios.isAxiosError(error) ? error.response : undefined;
  if (response?.data?.error_code === 'submission_plan_unexportable') return new PlanError('unexportable');
  if (response?.status === 409 || response?.status === 404) return new PlanError('changed');
  if (response?.status === 422) return new PlanError('invalid');
  return new PlanError(write ? 'unknown' : 'offline');
}

const http = createApiClient({ baseURL: '/api', timeout: 30000 });
const endpoint = (appId: number) => '/applications/' + appId + '/submission-plan';
export const positiveId = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
const record = (obj: unknown) => !!obj && typeof obj === 'object' && !Array.isArray(obj);

export async function readPlan(appId: number, resumeId?: number, signal?: AbortSignal) {
  const { data } = await http.get<Plan>(endpoint(appId), { params: { resume_id: resumeId }, signal })
    .catch(error => { throw failure(error, false); });
  if (data?.application_id !== appId || typeof data.company !== 'string' || typeof data.position !== 'string'
    || typeof data.status !== 'string') throw new PlanError('changed');
  const { selection: row, candidate: item } = data;
  const expected = resumeId ?? (row?.state === 'ready' ? row.resume_id : null);
  if (row !== null && (!positiveId(row?.id) || !positiveId(row.resume_id) || !positiveId(row.jd_version_id)
    || !positiveId(row.jd_version_number) || typeof row.resume_title !== 'string'
    || !['ready', 'stale', 'archived'].includes(row.state)
    || (row.state === 'archived' ? !positiveId(row.snapshot_id) || !Number.isFinite(Date.parse(row.submitted_at ?? '')) : row.snapshot_id !== null))) {
    throw new PlanError('changed');
  }
  if (expected === null ? item !== null : (!item || item.resume_id !== expected || !positiveId(item.jd_version_id)
    || !positiveId(item.jd_version_number) || typeof item.resume_title !== 'string'
    || typeof item.jd_text !== 'string' || !record(item.content) || !/^[a-f0-9]{64}$/.test(item.review_hash)
    || !['none', 'draft', 'submitted', 'invalid', 'mismatch', 'ready'].includes(item.material?.state)
    || (item.material.state === 'ready' && (!positiveId(item.material.id) || !record(item.material.content))))) {
    throw new PlanError('changed');
  }
  if (row?.state === 'ready' && item?.resume_id === row.resume_id
    && (item.jd_version_id !== row.jd_version_id || item.resume_title !== row.resume_title)) throw new PlanError('changed');
  return data;
}

export async function writePlan(appId: number, intent: Intent) {
  const { data } = await http.post<Receipt>(endpoint(appId) + '/' + intent.action, intent.body)
    .catch(error => { throw failure(error, true); });
  if (data?.application_id !== appId || !positiveId(data.selection_id) || !positiveId(data.resume_id) || !positiveId(data.jd_version_id)
    || (intent.action === 'select'
      ? data.resume_id !== intent.body.resume_id || data.jd_version_id !== intent.body.jd_version_id || data.snapshot_id !== null
      : data.selection_id !== intent.body.selection_id || !positiveId(data.snapshot_id))) throw new PlanError('unknown');
  return data;
}
