import { useEffect, useState } from 'react';
import { Alert, Button, Modal, Spin } from 'antd';
import { CheckCircleFilled } from '@ant-design/icons';
import { getLocale, t, useLocale } from '@/i18n';
import { applicationEvidenceTime } from '@/lib/applicationCommunicationDraft';
import type { Resume } from '@/types/resume';
import { PlanError, readPlan, type Intent, type Plan, type Selection } from '@/services/submissionPlan';
import { listSubmissionSnapshots } from '@/services/applicationOutcomes';
import type { ApplicationSubmissionSnapshot } from '@/types/applicationOutcome';
import { ArchiveContent, visibleRows } from '../interviewReadiness/SavedSubmissionMaterials';
import archiveStyles from '../interviewReadiness/InterviewReadinessCenter.module.css';
import Checks from './Checks';
import { matchesSource, staleLabel, type Job } from './review';
import { planMessage, type usePlanWriter } from './usePlanWriter';
import css from './Plan.module.css';

export type Mode = 'current' | 'choose' | 'saved';

function Archive({ appId, row }: { appId: number; row: Selection }) {
  const [record, setRecord] = useState<ApplicationSubmissionSnapshot>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void listSubmissionSnapshots(appId, controller.signal).then(records => {
      if (controller.signal.aborted) return;
      const item = visibleRows(records, appId).find(record => record.id === row.snapshot_id);
      if (!item || item.resume_id !== row.resume_id || item.jd_version_id !== row.jd_version_id) throw new PlanError('changed');
      setRecord(item);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [appId, row.snapshot_id, row.resume_id, row.jd_version_id, attempt]);
  return <>
    <div className={css.version}>
      <div><span>{t('已归档')} #{row.snapshot_id} · {applicationEvidenceTime(row.submitted_at!,
        Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', 'archive_utc') ?? t('时间不可用')}</span>
        <strong>{row.resume_title} #{row.resume_id} · JD v{row.jd_version_number}</strong></div>
      <CheckCircleFilled aria-hidden />
    </div>
    {row.reason && <p>{t('当前来源已变化，以下仍是当时归档的内容。')}</p>}
    {error ? <Alert type="warning" message={t('暂时无法读取已保存的投递材料。')}
      action={<Button onClick={() => { setError(false); setAttempt(n => n + 1); }}>{t('重试')}</Button>} />
      : record ? <div className={archiveStyles.savedSubmission}><ArchiveContent row={record} /></div> : <Spin />}
  </>;
}

export default function PlanDialog({ job, resumes, mode, saved, writer, blocked, close, initialArchive }: {
  job: Job; resumes: Resume[]; mode: Mode; saved?: Resume; writer: ReturnType<typeof usePlanWriter>;
  blocked: boolean; close: (selection?: Selection | null) => void; initialArchive?: number;
}) {
  useLocale();
  const { appId, company, position, jdVersion, jd } = job;
  const { busy, pending, write } = writer;
  const [resumeId, setResumeId] = useState(mode === 'saved' ? saved?.id : undefined);
  const [choosing, setChoosing] = useState(mode === 'choose');
  const [plan, setPlan] = useState<Plan>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [preview, setPreview] = useState(false);
  const [expected, setExpected] = useState<{ selection?: number; archive?: number } | undefined>(
    initialArchive ? { archive: initialArchive } : undefined);
  const [notice, setNotice] = useState('');
  const [checking, setChecking] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    if (pending) return;
    setChecking(true);
    setError(undefined);
    setPlan(undefined);
    void readPlan(appId, resumeId, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      if (!matchesSource(data, { appId, company, position, jdVersion, jd }, resumeId ? saved : undefined)) {
        throw new PlanError('changed');
      }
      // Idempotent replays can describe an older selection. Never silently
      // transfer that write's success to a different version.
      if ((expected?.selection && data.selection?.id !== expected.selection)
        || (expected?.archive && data.selection?.snapshot_id !== expected.archive)) {
        setNotice('');
        setError(expected?.selection ? t('这次操作已记录，当前选用版本随后又发生了变化。')
          : planMessage(new PlanError('changed')));
        return;
      }
      setPlan(data);
    }).catch(cause => { if (!controller.signal.aborted) setError(planMessage(cause)); })
      .finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, [appId, company, position, jdVersion, jd, resumeId, saved, attempt, pending, expected]);

  async function submit(intent: Intent) {
    if (busy || blocked || preview) return;
    setNotice('');
    setError(undefined);
    try {
      const result = await write(intent);
      setChecking(true);
      setPlan(undefined);
      setExpected({ selection: result.selection_id, archive: result.snapshot_id ?? undefined });
      setResumeId(undefined);
      setChoosing(false);
      setNotice(result.snapshot_id ? t('已保存投递档案 #{id}', { id: result.snapshot_id }) : t('已用于本次投递'));
      setAttempt(n => n + 1);
    } catch (cause) {
      setPlan(undefined);
      setError(planMessage(cause));
    }
  }

  const row = plan?.selection;
  const archive = !choosing && !resumeId && row?.state === 'archived';
  const showPicker = !saved && (choosing || (!row && !checking && !error) || row?.state === 'stale');
  const item = choosing && !resumeId ? null : plan?.candidate;
  const options = resumes;
  function choose(id?: number) {
    setNotice('');
    setPlan(undefined);
    setError(undefined);
    setExpected(undefined);
    setChecking(true);
    setChoosing(true);
    setResumeId(id);
    setAttempt(n => n + 1);
  }
  return <Modal open centered className={css.dialog} width={archive ? 760 : 930}
    footer={null} keyboard={!busy && !preview} closable={!busy} maskClosable={false}
    onCancel={() => { if (!busy && !preview) close(row); }}
    title={<div className={css.title}>{archive ? t('本次投递档案') : plan?.status === 'applied' ? t('核对实际使用的材料') : t('投递前核对')}
      <span>{company} · {position}</span></div>}>
    <div className={css.content}>
      {blocked && <Alert type="warning" message={t('请先完成当前操作，再核对投递材料。')} />}
      {pending ? <Alert type="warning" showIcon message={planMessage(new PlanError('unknown'))}
        description={pending.action === 'confirm'
          ? t('确认投递 · 选用记录 #{id} · {date}', { id: pending.body.selection_id, date: new Date(pending.body.submitted_at).toLocaleString(getLocale()) })
          : t('选用简历 #{id}', { id: pending.body.resume_id })}
        action={<Button loading={busy} disabled={blocked} onClick={() => void submit(pending)}>{t('用原请求重试')}</Button>} />
        : <>
          {notice && !archive && <div className={css.notice} role="status">{notice}</div>}
          {row?.state === 'stale' && <Alert type="warning" showIcon message={staleLabel(row.reason)} />}
          {showPicker && <label className={css.picker}>{t('选择本次投递的简历')}
            <select value={resumeId ?? ''} disabled={busy || blocked} onChange={e => choose(Number(e.target.value) || undefined)}>
              <option value="">{options.length ? t('请选择一份简历') : t('请先添加简历')}</option>
              {options.map(r => <option key={r.id} value={r.id}>{r.title || r.name} · #{r.id}</option>)}
            </select></label>}
          {row && (choosing || row.state === 'stale' || (resumeId && (row.state !== 'ready' || row.resume_id !== resumeId))) && <p className={css.note}>
            {row.state === 'archived' ? t('上次投递') : t('此前选用')} · {row.resume_title} #{row.resume_id} · JD v{row.jd_version_number}
          </p>}
          {error ? <Alert showIcon type="warning" role="alert" message={error}
            action={<Button onClick={() => { setExpected(undefined); setAttempt(n => n + 1); }}>{t('重新读取')}</Button>} />
            : checking ? <Spin /> : archive ? <Archive appId={appId} row={row} key={row.snapshot_id} />
              : plan && item ? <Checks key={item.review_hash} item={item} plan={plan} submit={submit}
                busy={busy} blocked={blocked} onExportChange={setPreview}
                onChangeResume={!saved && !showPicker ? () => choose() : undefined} />
                : saved && <p>{t('请在岗位概览中重新选择简历。')}</p>}
          {!saved && archive && <Button type="link" className={css.change}
            disabled={busy || blocked} onClick={() => choose()}>{t('准备另一版')}</Button>}
        </>}
    </div>
  </Modal>;
}
