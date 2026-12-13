import axios from 'axios';
import { createApiClient } from './http';
import type { Resume, ResumeContent } from '@/types/resume';

export interface Reference {
  kind: 'story' | 'history';
  id: number;
  fingerprint: string;
}

export interface TailoringSource {
  application_id: number;
  jd_version_id: number;
  resume_id: number;
  source_fingerprint: string;
  jd: string;
  company: string;
  position: string;
  title: string;
  content: ResumeContent;
  empty: boolean;
  hints: (Reference & { title: string; lines: string[] })[];
}

export interface ResumeEdit {
  section: 'projects' | 'experience' | 'additional_text';
  item: number | null;
  line: number | null;
  text: string;
  promote: boolean;
  reference: Reference | null;
}

export interface TailoringRequest {
  application_id: number;
  jd_version_id: number;
  source_fingerprint: string;
  idempotency_key: string;
  title: string;
  confirmed: true;
  edits: ResumeEdit[];
}

const http = createApiClient({ baseURL: '/api', timeout: 30000 });

export { newRequestId as newTailoringKey } from '@/lib/requestId';

export class TailoringError extends Error {
  constructor(readonly kind: 'stale' | 'changed' | 'unsupported' | 'characters' | 'invalid' | 'unknown' | 'offline') {
    super(kind);
  }
}

function failure(error: unknown, write: boolean): TailoringError {
  const response = axios.isAxiosError(error) ? error.response : undefined;
  const code = response?.data?.error_code;
  if (code === 'resume_export_unsupported_text') return new TailoringError('characters');
  if (code === 'resume_tailoring_result_changed' || code === 'resume_tailoring_key_conflict') return new TailoringError('changed');
  if (code === 'resume_tailoring_not_found' || response?.status === 409) return new TailoringError('stale');
  if (response?.status === 422) return new TailoringError(write ? 'invalid' : 'unsupported');
  return new TailoringError(write ? 'unknown' : 'offline');
}

export async function getTailoringSource(resumeId: number, appId: number, versionId: number, signal: AbortSignal) {
  const { data } = await http.get<TailoringSource>('/resumes/' + resumeId + '/tailoring', {
    params: { application_id: appId, jd_version_id: versionId }, signal,
  }).catch(error => { throw failure(error, false); });
  if (data?.application_id !== appId || data.jd_version_id !== versionId || data.resume_id !== resumeId
    || !data.content || typeof data.jd !== 'string' || !Array.isArray(data.hints)
    || !/^[a-f0-9]{64}$/.test(data.source_fingerprint)) {
    throw new TailoringError('stale');
  }
  return data;
}

export async function saveTailoredResume(resumeId: number, request: TailoringRequest) {
  const { data } = await http.post<Resume>('/resumes/' + resumeId + '/tailoring', request)
    .catch(error => { throw failure(error, true); });
  if (!Number.isSafeInteger(data?.id) || data.id <= 0 || data.id === resumeId || data.parent_resume_id !== resumeId
    || data.is_master !== false || data.deleted_at != null || data.title !== request.title || !data.content_json) {
    throw new TailoringError('unknown');
  }
  return data;
}
