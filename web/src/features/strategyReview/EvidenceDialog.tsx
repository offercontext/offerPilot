import { useEffect, useRef, useState } from 'react';
import { Button, Modal, Spin } from 'antd';
import { ArrowLeftOutlined, ArrowRightOutlined } from '@ant-design/icons';
import { getLocale, t } from '@/i18n';
import { requestFeedbackAdvice, type FeedbackAdvice } from '@/services/strategyReview';
import { getApplicationCreationScope } from '@/services/applications';
import { applicationEvidenceInstant, applicationEvidenceTime, RESULT_LABELS, STAGE_LABELS } from '@/lib/applicationCommunicationDraft';
import { listApplicationOutcomes, listSubmissionSnapshots } from '@/services/applicationOutcomes';
import type { ApplicationSubmissionSnapshot } from '@/types/applicationOutcome';
import { ArchiveContent, visibleRows } from '../interviewReadiness/SavedSubmissionMaterials';
import archiveStyles from '../interviewReadiness/InterviewReadinessCenter.module.css';
import type { PracticeObjective } from '../submissionPractice/practice';
import { tagNames, type Fact } from './review';
import css from './Review.module.css';

type ArchiveFact = Exclude<Fact, { kind: 'interview' }>;
type Source = { kind: 'archive'; fact: ArchiveFact; objective?: PracticeObjective } | { kind: 'feedback'; fact: Extract<Fact, { kind: 'outcome' }> };
type Read = { status: 'loading' | 'failed' } | { status: 'feedback'; text: string; eventId: number | null; scope: string | null }
  | { status: 'archive'; row: ApplicationSubmissionSnapshot };

const keyFor = (fact: Fact) => fact.kind + '/' + fact.app.id + '/' +
  (fact.kind === 'interview' ? fact.event.id : fact.kind === 'submission' ? fact.archive.id : fact.result.id);

// The review API keeps microseconds; Date.parse alone drops the last three
// digits. Compare the validated instant plus the full fractional precision.
function sameArchiveInstant(left: string, right: string) {
  const a = applicationEvidenceInstant(left, 'archive_utc');
  const b = applicationEvidenceInstant(right, 'archive_utc');
  const fraction = (value: string) => (value.match(/\.(\d+)/)?.[1] ?? '').padEnd(9, '0');
  return a !== null && a === b && fraction(left) === fraction(right);
}

function matchesSelection(item: Fact, active: Source) {
  if (item.kind === 'interview' || keyFor(item) !== keyFor(active.fact)
    || item.archive.id !== active.fact.archive.id || item.archive.resume_id !== active.fact.archive.resume_id
    || item.archive.jd_version_id !== active.fact.archive.jd_version_id
    || !sameArchiveInstant(item.archive.submitted_at, active.fact.archive.submitted_at)) return false;
  if (active.kind !== 'feedback') return true;
  if (item.kind !== 'outcome') return false;
  const { result } = active.fact;
  return item.result.stage === result.stage && item.result.result === result.result
    && item.result.interview_event_id === result.interview_event_id
    && item.result.has_external_feedback && sameArchiveInstant(item.result.occurred_at, result.occurred_at);
}

export function momentLabel(when: string) {
  return applicationEvidenceTime(when, Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', 'archive_utc')
    ?? t('时间不可用');
}

// Only the explicitly opened source is projected into the dialog. Never
// substitute a newer archive or select by position in the history list.
async function read(source: Source, signal: AbortSignal): Promise<Read> {
  const { app, archive } = source.fact;
  if (source.kind === 'archive') {
    const data = await listSubmissionSnapshots(app.id, signal);
    const row = visibleRows(data, app.id).find(item => item.id === archive.id);
    if (row && row.resume_id === archive.resume_id && row.jd_version_id === archive.jd_version_id
      && sameArchiveInstant(row.submitted_at, archive.submitted_at)) {
      return { status: 'archive', row };
    }
  } else {
    const scope = await getApplicationCreationScope().catch(() => null);
    const data = await listApplicationOutcomes(app.id, signal);
    const { result } = source.fact;
    const matches = data.filter(item => item?.id === result.id);
    const row = matches[0];
    if (matches.length === 1 && row.application_id === app.id && row.submission_snapshot_id === archive.id
      && row.result === result.result && row.stage === result.stage
      && sameArchiveInstant(row.occurred_at, result.occurred_at)
      && (result.interview_event_id == null || row.application_event_id === result.interview_event_id)
      && typeof row.feedback_text === 'string' && row.feedback_text.trim()) {
      const verifiedScope = await getApplicationCreationScope().catch(() => null);
      if (scope && verifiedScope && scope !== verifiedScope) return { status: 'failed' };
      return { status: 'feedback', text: row.feedback_text, eventId: row.application_event_id ?? null,
        scope: !!scope && scope === verifiedScope ? scope : null };
    }
  }
  return { status: 'failed' };
}

function FeedbackLearning({ source, feedback }: {
  source: Extract<Source, { kind: 'feedback' }>;
  feedback: Extract<Read, { status: 'feedback' }>;
}) {
  const [status, setStatus] = useState<'idle' | 'pending' | 'failed'>('idle');
  const [advice, setAdvice] = useState<FeedbackAdvice>();
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => pending.current?.abort(), []);
  const { app, archive, result } = source.fact;
  const generate = async () => {
    if (pending.current && !pending.current.signal.aborted) return;
    const controller = new AbortController();
    pending.current = controller;
    setStatus('pending');
    setAdvice(undefined);
    try {
      const scope = await getApplicationCreationScope();
      if (controller.signal.aborted) return;
      if (!scope || scope !== feedback.scope) throw new Error('Workspace changed');
      const data = await requestFeedbackAdvice(app.id, result.id, {
        workspace_scope: scope, archive_id: archive.id, resume_id: archive.resume_id, jd_version_id: archive.jd_version_id,
        submitted_at: archive.submitted_at, occurred_at: result.occurred_at,
        interview_event_id: feedback.eventId, result: result.result,
        feedback_text: feedback.text, language: getLocale(),
      }, controller.signal);
      if (controller.signal.aborted) return;
      if (await getApplicationCreationScope() !== scope) throw new Error('Workspace changed');
      if (!controller.signal.aborted) {
        setAdvice(data);
        setStatus('idle');
      }
    } catch {
      if (!controller.signal.aborted) setStatus('failed');
    } finally {
      if (pending.current === controller) pending.current = undefined;
    }
  };
  return <section>
    <p>{t('仅在你主动请求后，将这条原始面试反馈交给已配置的 AI，生成一项学习建议。不会保存练习或更改求职记录。')}</p>
    <Button onClick={() => void generate()} loading={status === 'pending'} disabled={status === 'pending' || !feedback.scope}>{t('生成针对本轮反馈的学习建议')}</Button>
    {status === 'failed' && <p role="alert">{t('暂时无法生成学习建议。原反馈仍保留，可重新核对后再试。')}</p>}
    {advice && <div aria-live="polite">
      <h4>{t('学习建议（尚未保存）')}</h4>
      <blockquote>{advice.evidence}</blockquote>
      <p><strong>{t('目标')}：</strong>{advice.objective}</p>
      <p><strong>{t('练习题')}：</strong>{advice.exercise}</p>
      <p><strong>{t('自我核对')}：</strong>{advice.check}</p>
    </div>}
  </section>;
}

function Detail({ source }: { source: Source }) {
  const [state, setState] = useState<Read>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });
    void read(source, controller.signal).then(value => {
      if (!controller.signal.aborted) setState(value);
    }).catch(() => { if (!controller.signal.aborted) setState({ status: 'failed' }); });
    return () => controller.abort();
  }, [source, attempt]);
  const { app, archive } = source.fact;
  return <>
    <h3>{app.company_name} · {app.position_name}</h3>
    <p>{t('档案 #')}{archive.id} · {t('简历 #{id}', { id: archive.resume_id })} · {momentLabel(archive.submitted_at)}</p>
    {state.status === 'loading' && <Spin />}
    {state.status === 'failed' && <div role="alert">
      {t('这条来源暂时无法核实，请重试或刷新复盘。')}
      <Button type="link" onClick={() => setAttempt(value => value + 1)}>{t('重试')}</Button>
    </div>}
    {state.status === 'feedback' && source.kind === 'feedback' && <>
      <strong>{t('原始反馈')} · {t('结果 #')}{source.fact.result.id}</strong>
      <blockquote>{state.text}</blockquote>
      {source.fact.result.stage === 'interview' && <FeedbackLearning source={source} feedback={state} />}
    </>}
    {state.status === 'archive' && <div className={archiveStyles.savedSubmission}>
      <ArchiveContent row={state.row} objective={source.kind === 'archive' ? source.objective : undefined} />
    </div>}
  </>;
}

function Line({ fact, open, go, practice }: { fact: Fact; open: (source: Source) => void; go: () => void; practice: boolean }) {
  const names = tagNames();
  return <article className={css.fact}>
    <strong>{fact.app.company_name} · {fact.app.position_name}</strong>
    {fact.kind === 'interview' ? <>
      <p>{momentLabel(fact.event.scheduled_at)} · {t('日程 #')}{fact.event.id}
        {fact.event.round > 0 && ' · ' + t('第 {round} 轮面试', { round: fact.event.round })}</p>
      <span>{fact.event.has_note ? t('已关联面试笔记') : t('未关联面试笔记')}</span>
    </> : <>
      <p>{momentLabel(fact.archive.submitted_at)} · {t('档案 #')}{fact.archive.id} · {t('简历 #{id}', { id: fact.archive.resume_id })}
        {!fact.archive.in_period && ' · ' + t('更早投递')}</p>
      {fact.kind === 'outcome' ? <>
        <span>{momentLabel(fact.result.occurred_at)} · {t('结果 #')}{fact.result.id} · {STAGE_LABELS[fact.result.stage]} · {RESULT_LABELS[fact.result.result]}</span>
        {fact.result.feedback_tags.length > 0 && <p>{fact.result.feedback_tags.map(tag => names[tag]).join(' · ')}</p>}
      </> : <span>{fact.archive.outcomes.length ? t('已关联 {n} 条结果', { n: fact.archive.outcomes.length }) : t('未记录结果')}</span>}
    </>}
    <div className={css.factLinks}>
      {fact.kind === 'outcome' && fact.result.has_external_feedback &&
        <Button onClick={() => open({ kind: 'feedback', fact })}>{t('核对原始反馈')}</Button>}
      {fact.kind !== 'interview' && <Button onClick={() => open({ kind: 'archive', fact })}>{practice ? t('选这份档案') : t('查看投递版')}</Button>}
      <Button type="link" onClick={go}>{t('打开投递')} <ArrowRightOutlined aria-hidden /></Button>
    </div>
  </article>;
}

export default function EvidenceDialog({ title, facts, close, openJob, practice = false, objective }: {
  title: string; facts: Fact[]; practice?: boolean; objective?: PracticeObjective; close: () => void; openJob: (id: number) => void;
}) {
  const [active, setActive] = useState<Source>();
  const [count, setCount] = useState(8);
  const top = useRef<HTMLDivElement>(null);
  const source = active && facts.some(item => matchesSelection(item, active)) ? active : null;
  useEffect(() => { if (active && !source) setActive(undefined); }, [active, source]);
  useEffect(() => { top.current?.scrollIntoView?.({ block: 'nearest' }); }, [active]);
  return <Modal open centered width={760} footer={null} title={title} onCancel={close} maskClosable={!source}>
    <div className={css.evidence}>
      <div ref={top} />
      {source ? <>
        <Button type="link" icon={<ArrowLeftOutlined />} onClick={() => setActive(undefined)}>{practice ? t('返回选择档案') : t('返回复盘依据')}</Button>
        <Detail key={keyFor(source.fact)} source={source} />
      </> : <>
        <p>{practice ? t('只列出支撑这条建议的历史档案。先选一份，再由你决定是否开始练习。')
          : t('共 {n} 条，可逐条核对来源。', { n: facts.length })}</p>
        {facts.slice(0, count).map(item => <Line key={keyFor(item)} fact={item} practice={practice}
          open={next => setActive(next.kind === 'archive' && practice ? { ...next, objective } : next)}
          go={() => { close(); openJob(item.app.id); }} />)}
        {count < facts.length && <Button onClick={() => setCount(count + 8)}>{t('查看更多记录')}</Button>}
      </>}
    </div>
  </Modal>;
}
