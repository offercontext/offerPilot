import { lazy, Suspense, useMemo, useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { Button, Spin } from 'antd';
import { t, useLocale } from '@/i18n';
import { applicationEvidenceTime } from '@/lib/applicationCommunicationDraft';
import type { Resume } from '@/types/resume';
import type { Plan } from '@/services/submissionPlan';
import { matchesSource, materialLabel, reviewRows, staleLabel, type Job } from './review';
import { usePlanWriter } from './usePlanWriter';
import type { Mode } from './PlanDialog';
import css from './Plan.module.css';

const PlanDialog = lazy(() => import('./PlanDialog'));

export default function SubmissionCard({ job, available, blocked, query }: {
  job: Job; available: Resume[]; blocked: boolean; query: UseQueryResult<Plan>;
}) {
  useLocale();
  const [dialog, setDialog] = useState<{ mode: Mode; archive?: number }>();
  const writer = usePlanWriter(job.appId);
  const plan = query.data;
  const row = plan?.selection;
  const item = plan?.candidate;
  const evidence = useMemo(() => item ? reviewRows(item).filter(r => !r.optional) : [], [item]);
  const count = evidence.filter(r => r.current).length;
  const missing = !available.length;
  const stale = row?.state === 'stale' || (plan?.application_id === job.appId && !matchesSource(plan, job));
  const archived = row?.state === 'archived';
  const failed = query.isError || (plan && plan.application_id !== job.appId);
  const summary = failed ? t('暂时无法读取投递材料，请稍后重试。')
    : query.isLoading ? t('读取中') : !row ? missing ? t('请先添加简历') : t('选定这次使用的简历，投递后可保存当时的版本。')
      : archived ? t('已归档') + ' #' + row.snapshot_id + ' · ' + (applicationEvidenceTime(row.submitted_at!,
        Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', 'archive_utc') ?? t('时间不可用'))
        : stale ? staleLabel(row.reason)
          : [evidence.length ? t('有经历回应 {count}/{total}', { count, total: evidence.length }) : t('请核对岗位原文'),
            item && materialLabel(item.material.state)].filter(Boolean).join(' · ');
  const action = writer.pending ? t('核对操作结果') : failed ? t('重试')
    : archived ? t('查看档案') : stale ? t('重新核对') : row ? t('投递前核对') : t('选择简历');
  return <section className={css.card} aria-label={t('本次投递材料')}>
    <div className={css.icon}>
      <svg aria-hidden="true" width="1.1em" height="1.1em" viewBox="0 0 24 24"
        stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" fill="none">
        <path d="M3 19V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Zm0-10h18" />
        <path d={archived ? 'm9 15 2 2 4-4' : 'M8 13h8M8 17h5'} />
      </svg>
    </div>
    <div className={css.description}>
      <strong>{t('本次投递材料')}</strong>
      {row && !failed && <span>{row.resume_title} #{row.resume_id} · JD v{row.jd_version_number}</span>}
      <p data-state={archived ? 'archived' : stale ? 'stale' : undefined}>{summary}</p>
    </div>
    <Button disabled={blocked || query.isLoading || (!row && missing && !failed && !writer.pending)} onClick={() => {
      if (failed && !writer.pending) void query.refetch();
      else setDialog({ mode: row ? 'current' : 'choose', archive: row?.snapshot_id ?? undefined });
    }}>{action}</Button>
    {dialog && <Suspense fallback={<Spin />}>
      <PlanDialog job={job} resumes={available} writer={writer} mode={dialog.mode} initialArchive={dialog.archive} blocked={blocked} close={() => {
        setDialog(undefined);
        void query.refetch();
      }} />
    </Suspense>}
  </section>;
}
