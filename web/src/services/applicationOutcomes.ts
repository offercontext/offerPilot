import type {
  ApplicationOutcome,
  ApplicationOutcomeSummary,
  ApplicationSubmissionSnapshot,
  CreateApplicationOutcomeInput,
  CreateApplicationSubmissionSnapshotInput,
} from '@/types/applicationOutcome';
import { createApiClient } from './http';

const http = createApiClient({ baseURL: '/api', timeout: 20_000 });

export async function listSubmissionSnapshots(applicationId: number, signal?: AbortSignal): Promise<ApplicationSubmissionSnapshot[]> {
  const path = `/applications/${applicationId}/submission-snapshots`;
  const { data } = signal
    ? await http.get<ApplicationSubmissionSnapshot[]>(path, { signal })
    : await http.get<ApplicationSubmissionSnapshot[]>(path);
  return data;
}

export async function createSubmissionSnapshot(applicationId: number, input: CreateApplicationSubmissionSnapshotInput): Promise<ApplicationSubmissionSnapshot> {
  const { data } = await http.post<ApplicationSubmissionSnapshot>(`/applications/${applicationId}/submission-snapshots`, input);
  return data;
}

export async function listApplicationOutcomes(applicationId: number, signal?: AbortSignal): Promise<ApplicationOutcome[]> {
  const path = '/applications/' + applicationId + '/outcomes';
  const { data } = signal
    ? await http.get<ApplicationOutcome[]>(path, { signal })
    : await http.get<ApplicationOutcome[]>(path);
  return data;
}

export async function createApplicationOutcome(applicationId: number, input: CreateApplicationOutcomeInput): Promise<ApplicationOutcome> {
  const { data } = await http.post<ApplicationOutcome>(`/applications/${applicationId}/outcomes`, input);
  return data;
}

export async function getApplicationOutcomeSummary(applicationId: number): Promise<ApplicationOutcomeSummary> {
  const { data } = await http.get<ApplicationOutcomeSummary>(`/applications/${applicationId}/outcome-summary`);
  return data;
}
