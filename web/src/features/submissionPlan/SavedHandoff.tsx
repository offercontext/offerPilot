import { lazy, Suspense, useRef, useState } from 'react';
import { Alert, Button, Spin } from 'antd';
import { FilePdfOutlined, LinkOutlined } from '@ant-design/icons';
import { t } from '@/i18n';
import type { Resume } from '@/types/resume';
import { PlanError, readPlan, type Selection } from '@/services/submissionPlan';
import { makeSelection, matchesSource, type Job } from './review';
import { planMessage, usePlanWriter } from './usePlanWriter';
import type { Mode } from './PlanDialog';
import css from '../personalFit/tailoring/Workspace.module.css';

const PlanDialog = lazy(() => import('./PlanDialog'));

export default function SavedHandoff({ job, saved, onExport, lock }: {
  job: Job; saved: Resume; onExport: () => void; lock: (active: boolean) => void;
}) {
  const writer = usePlanWriter(job.appId);
  const [mode, setMode] = useState<Mode>();
  const [linked, setLinked] = useState<Selection>();
  const archive = linked?.snapshot_id ?? undefined;
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(false);

  async function open() {
    if (active.current) return;
    active.current = true;
    lock(true);
    setReading(true);
    setError('');
    try {
      if (writer.pending || linked) {
        setMode(writer.pending || archive ? 'current' : 'saved');
        return;
      }
      const plan = await readPlan(job.appId, saved.id);
      if (!plan.candidate || !matchesSource(plan, job, saved)) throw new PlanError('changed');
      // The explicit one-click handoff only fills an empty slot. Replacing a
      // prior selection or starting another submission always gets a review.
      if (plan.selection) {
        setMode('saved');
        return;
      }
      const result = await writer.write(makeSelection(plan.candidate));
      const current = await readPlan(job.appId);
      if (current.selection?.id !== result.selection_id || !matchesSource(current, job, saved)) throw new PlanError('changed');
      setLinked(current.selection);
      lock(false);
    } catch (cause) {
      setError(planMessage(cause));
      lock(false);
    } finally {
      active.current = false;
      setReading(false);
    }
  }

  return <>
    {error && <Alert role="alert" type="warning" showIcon message={error} />}
    <div className={css.footer}>
      <p>{archive ? t('已保存投递档案 #{id}', { id: archive })
        : linked ? t('已用于本次投递') : t('新版本已加入简历库，未自动关联投递。')}</p>
      <div className={css.inline}>
        <Button disabled={reading || !!mode} icon={<FilePdfOutlined aria-hidden />} onClick={onExport}>{t('预览与导出')}</Button>
        <Button type="primary" icon={<LinkOutlined aria-hidden />} loading={reading} disabled={!!mode} onClick={() => void open()}>
          {writer.pending ? t('核对操作结果') : archive ? t('查看档案') : linked ? t('投递前核对') : t('用于本次投递')}
        </Button>
      </div>
    </div>
    {mode && <Suspense fallback={<Spin />}>
      <PlanDialog job={job} resumes={[saved]} mode={mode} saved={saved} writer={writer} initialArchive={archive}
        blocked={false} close={row => {
          setMode(undefined);
          lock(false);
          if (row !== undefined) setLinked(row && row.resume_id === saved.id && row.jd_version_id === job.jdVersion
            && row.state !== 'stale' ? row : undefined);
        }} />
    </Suspense>}
  </>;
}
