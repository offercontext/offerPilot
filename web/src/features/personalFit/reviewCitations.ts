import type { OpportunityFitV2StageResponse } from '@/types/opportunityFitReview';

// Only exact JD excerpts may leave the review owner. The confirmation token,
// user assertions and any model interpretation stay outside this projection.
export type ReviewCitations = {
  resumeId: number;
  stage: 'triage' | 'deep_review';
  excerpts: string[];
};

export function projectCitations(stage: OpportunityFitV2StageResponse | null | undefined,
  applicationId: number, jdVersionId: number, jd: string): ReviewCitations | undefined {
  if (!stage?.resume_id || stage.application_id !== applicationId || stage.jd_version_id !== jdVersionId
    || (stage.stage_status !== 'ready' && stage.stage_status !== 'confirmed')
    || (stage.stage !== 'triage' && stage.stage !== 'deep_review')
    || !stage.proposal || stage.proposal.stage !== stage.stage) return;
  const proposal = stage.proposal;
  const excerpts = new Set<string>();
  for (const rows of [[proposal.summary], proposal.conditions, proposal.risks, proposal.questions, proposal.next_steps]) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (!Array.isArray(row?.evidence_refs)) continue;
      for (const ref of row.evidence_refs) {
        if (ref?.source === 'jd' && ref.path === '/jd_text' && typeof ref.excerpt === 'string'
          && ref.excerpt.trim() && jd.includes(ref.excerpt)) excerpts.add(ref.excerpt);
      }
    }
  }
  return { resumeId: stage.resume_id, stage: stage.stage, excerpts: [...excerpts] };
}
