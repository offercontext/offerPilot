import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { visibleResumes } from '@/lib/visibleResumes';
import { readPlan } from '@/services/submissionPlan';
import type { Application } from '@/types/application';
import type { Resume } from '@/types/resume';
import type { ApplicationJdVersion } from '@/types/applicationJdVersion';
import { matchesSource, type Job } from './review';

export function useSubmissionPlan(application: Application | null, jd: ApplicationJdVersion | null | undefined,
  resumes: Resume[], enabled: boolean, materialVersion: number) {
  const job = useMemo<Job | undefined>(() => enabled && application && jd?.application_id === application.id && jd.jd_text.trim()
    ? { appId: application.id, company: application.company_name, position: application.position_name,
      jdVersion: jd.id, jd: jd.jd_text } : undefined, [application, enabled, jd]);
  const query = useQuery({
    queryKey: ['submission-plan', job?.appId, job?.jdVersion, materialVersion],
    queryFn: ({ signal }) => readPlan(job!.appId, undefined, signal),
    enabled: !!job, retry: false, gcTime: 0, refetchOnWindowFocus: true,
  });
  const available = useMemo(() => visibleResumes(resumes), [resumes]);
  const plan = query.data;
  // Only the explicit, current choice can prefill a new workspace. An
  // archived copy never replaces the input selected for a live interview.
  const selected = useMemo(() => {
    if (!job || query.isError || query.isFetching || plan?.selection?.state !== 'ready' || !plan.candidate) return;
    const source = available.find(row => row.id === plan.selection?.resume_id);
    if (!source?.content_json) return;
    const { raw_text: _raw, import_review: _review, ...content_json } = source.content_json;
    return matchesSource(plan, job, { id: source.id, title: source.title, content_json }) ? source.id : undefined;
  }, [available, job, plan, query.isError, query.isFetching]);
  return { job, query, available, selected };
}
