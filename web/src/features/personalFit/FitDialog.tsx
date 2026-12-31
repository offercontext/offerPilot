import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Modal, Select, Spin, Switch } from 'antd';
import {
  AimOutlined, ArrowLeftOutlined, ArrowRightOutlined, AuditOutlined, BulbOutlined,
  CheckCircleOutlined, CodeOutlined, CopyOutlined, ExclamationCircleOutlined, FileTextOutlined,
  HeartOutlined, MessageOutlined, ReadOutlined, RightOutlined, SafetyCertificateOutlined, WarningOutlined,
} from '@ant-design/icons';
import { ProfileLens } from '@/components/ProfileLens';
import { t, useLocale } from '@/i18n';
import { listConfirmedMemory, type ConfirmedMemory } from '@/services/confirmedMemory';
import { getContextPolicies } from '@/services/contextPolicies';
import { getApplicationCreationScope } from '@/services/applications';
import { getCurrentApplicationJd } from '@/services/applicationJdVersions';
import { getResume } from '@/services/resumes';
import { visibleResumes } from '@/lib/visibleResumes';
import { listOpportunityFitV2Reviews } from '@/services/opportunityFitReviews';
import type { Resume } from '@/types/resume';
import type { FitInputs } from './PersonalFitEntry';
import { analyzeFit, prepare, type Analysis, type Dimension, type Preparation } from './analysis';
import { projectCitations } from './reviewCitations';
import { currentPriorities } from './priorities';
import { Conditions, conditionStatus } from './Conditions';
import type { Marks } from './qualifications';
import { countChoiceLabel, type Citation, type Finding } from './evidence';
import { useTailoring } from './tailoring/TailoringHost';
import styles from './FitDialog.module.css';

const dimensions = ['goal', 'skills', 'preferences', 'experience', 'gaps'] as const;
const actions = ['resume', 'interview', 'hr'] as const;
type View = Dimension | Preparation | 'overview' | 'conditions';
type Props = FitInputs & { onClose: () => void };
const icons = {
  goal: AimOutlined, skills: CodeOutlined, preferences: HeartOutlined,
  experience: AuditOutlined, gaps: BulbOutlined,
  resume: FileTextOutlined, interview: ReadOutlined, hr: MessageOutlined,
};
const stateIcons = { match: CheckCircleOutlined, check: ExclamationCircleOutlined, conflict: WarningOutlined };

function optionalOnly(items: Finding[]) {
  return items.length > 0 && items.every(row => row.optional);
}
function titles(result: Analysis) {
  return {
    goal: t('求职目标'), skills: t('技能匹配'), preferences: t('个人偏好'), experience: t('经历支撑'),
    gaps: optionalOnly(result.nodes.gaps) ? t('加分或备选')
      : result.nodes.gaps.length && result.nodes.gaps.filter(row => !row.optional).every(row => row.unresolved)
        ? t('岗位要求待核对') : t('能力缺口'),
    conditions: t('任职条件'),
    resume: t('优化这份简历'), interview: t('准备这场面试'), hr: t('帮我问 HR'), overview: t('匹配概览'),
  };
}
function sourceLabel(source: Citation['source']) {
  return {
    position: t('岗位名称'), jd: t('岗位原文'), experience: t('工作经历'), projects: t('项目经历'),
    skills: t('简历技能栏'), raw_text: t('简历原文'), additional_text: t('补充信息'), memory: t('已确认记忆'),
  }[source];
}
function statusLabel(state: Finding['state']) {
  return { match: t('有依据'), check: t('待确认', undefined, 'personalFit.check'), conflict: t('有冲突') }[state];
}
function projected(key: Dimension, items: Finding[]) {
  if (key !== 'gaps' || optionalOnly(items)) return items;
  return items.filter(row => !row.optional);
}
function stateOf(rows: Finding[]) {
  if (optionalOnly(rows) && rows.every(row => row.state === 'check')) return 'action';
  return rows.some(row => row.state === 'conflict') ? 'conflict'
    : !rows.length || rows.some(row => row.state === 'check') ? 'check' : 'match';
}
function caption(key: Dimension, items: Finding[]) {
  if (!items.length) return key === 'gaps' ? t('暂无明确缺口') : t('待补充');
  if (key === 'experience') return t('{count} 段相关经历', { count: items.length });
  if (key === 'preferences') {
    const conflicts = items.filter(row => row.state === 'conflict');
    if (conflicts.length) return t('{topic}冲突', { topic: conflicts[0].label });
    return items.some(row => row.state === 'check') ? t('有条件待核对') : t('与偏好一致');
  }
  return items.slice(0, 2).map(item => item.label).join(' · ') + (items.length > 2 ? ' +' + (items.length - 2) : '');
}

function FitGraph({ result, position, view, change }: {
  result: Analysis; position: string; view: View; change: (view: View) => void;
}) {
  const names = titles(result);
  const role = /^(\p{Script=Han}{2,6})(工程师|设计师|架构师|分析师|经理|专员|总监|主管)$/u.exec(position);
  const hasConditions = result.conditions.length > 0;
  const checks = conditionStatus(result.conditions, result.marks);
  const paths = {
    goal: hasConditions ? 'M50 53 Q50 26 32 12' : 'M50 53 V11', skills: 'M50 53 C34 53 38 35 16 35', preferences: 'M50 53 C66 53 62 35 84 35',
    experience: 'M50 53 C34 53 38 76 16 76', gaps: 'M50 53 C66 53 62 76 84 76',
  };
  return <div className={styles.chart} data-conditions={hasConditions} role="group" aria-label={t('岗位匹配图谱')}>
    <svg className={styles.lines} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      {hasConditions && <g data-tone={checks.tone} data-active={view === 'conditions'}>
        <path d="M50 53 Q50 26 68 12" vectorEffect="non-scaling-stroke" />
        <path d="M50 53 Q50 26 68 12" className={styles.pulse} pathLength="100" vectorEffect="non-scaling-stroke" />
      </g>}
      {dimensions.map(key => <g key={key} data-tone={stateOf(result.nodes[key])} data-active={view === key}>
        <path d={paths[key]} vectorEffect="non-scaling-stroke" />
        <path d={paths[key]} className={styles.pulse} pathLength="100" vectorEffect="non-scaling-stroke" />
      </g>)}
    </svg>
    <button type="button" className={styles.hub} onClick={() => change('overview')}
      aria-label={names.overview + ' · ' + position} aria-pressed={view === 'overview'} title={position}>
      <ProfileLens />
      <b data-han={!role && /^\p{Script=Han}+$/u.test(position)}>
        {role ? <>{role[1]}<wbr />{role[2]}</> : position}
      </b>
      <small>{names.overview}</small>
    </button>
    {hasConditions && <button type="button" data-node="conditions" data-tone={checks.tone} className={styles.node}
      aria-pressed={view === 'conditions'} aria-label={names.conditions + ' · ' + checks.label} onClick={() => change('conditions')}>
      <span><SafetyCertificateOutlined aria-hidden />{names.conditions}</span><small>{checks.label}</small>
    </button>}
    {dimensions.map(key => {
      const Icon = icons[key];
      const items = projected(key, result.nodes[key]);
      const state = stateOf(items);
      const detail = caption(key, items);
      const compact = (key === 'skills' || key === 'gaps') && items.length > 1
        ? items[0].label + ' +' + (items.length - 1) : undefined;
      return <button key={key} type="button" data-node={key} data-tone={state} aria-pressed={view === key}
        aria-label={names[key] + ' · ' + (state === 'action' ? '' : statusLabel(state) + ' · ') + detail}
        className={styles.node} onClick={() => change(key)}>
        <span><Icon aria-hidden />{names[key]}</span>
        <small title={detail}>{compact ? <><span>{detail}</span><span>{compact}</span></> : detail}</small>
      </button>;
    })}
    <div className={styles.legend}>
      {(['match', 'check', 'conflict', 'action'] as const).map(key => <span key={key} data-tone={key}>
        {key === 'action' ? t('可行动') : statusLabel(key)}
      </span>)}
    </div>
  </div>;
}

function Summary({ result, change, onReview }: { result: Analysis; change: (key: View) => void; onReview?: () => void }) {
  const conditions = conditionStatus(result.conditions, result.marks);
  const { nodes, verdict, reason, hoursMissing } = result;
  const tone = verdict === 'caution' ? 'conflict' : verdict === 'advance' ? 'match' : 'check';
  const Icon = stateIcons[tone];
  const names = titles(result);
  return <>
    <div className={styles.verdict} data-tone={tone}>
      <h3><Icon aria-hidden />{verdict === 'advance' ? t('优先推进') : verdict === 'caution' ? t('谨慎考虑') : t('建议观望')}</h3>
      <p>{reason}</p>
    </div>
    <h4>{t('判断依据')}</h4>
    {result.conditions.length > 0 && <button type="button" className={styles.fact} data-tone={conditions.tone} onClick={() => change('conditions')}>
      <span>{names.conditions}</span><b>{conditions.label}</b><RightOutlined aria-hidden />
    </button>}
    {dimensions.filter(key => nodes[key].length > 0).map(key =>
      <button key={key} className={styles.fact} data-tone={stateOf(nodes[key])} type="button" onClick={() => change(key)}>
        <span>{names[key]}</span><b>{caption(key, projected(key, nodes[key]))}</b><RightOutlined aria-hidden />
      </button>)}
    {hoursMissing && <button className={styles.hint} type="button" onClick={() => change('hr')}>
      <MessageOutlined aria-hidden />{t('岗位描述未提到加班，问问 HR')}<RightOutlined aria-hidden />
    </button>}
    <p className={styles.fine}>{t('仅按原文线索对照，缺少经历片段不代表能力不足。')}</p>
    {onReview && <Button type="link" className={styles.link} onClick={onReview}>{t('打开岗位初筛与深入分析')} <ArrowRightOutlined aria-hidden /></Button>}
  </>;
}

function Evidence({ items, dimension, jd, change }: { items: Finding[]; dimension: Dimension; jd: string; change: (key: View) => void }) {
  const empty = {
    goal: t('没有可用的目标记忆。可在记忆画像中确认求职方向。'),
    preferences: t('没有可用的偏好记忆。可在记忆画像中确认办公地点或出差偏好。'),
    skills: t('暂未找到岗位和具体经历共同提及的技能。'),
    experience: t('可在简历的项目或工作经历里补充实际任务和贡献。'),
    gaps: t('未识别到明确缺口，请对照完整岗位描述核实。'),
  };
  return <>
    {items.length === 0 && <p>{empty[dimension]}</p>}
    {items.map(({ label, note, state, evidence, question, choice, countChoice, optional }, index) => {
      const extra = optional && dimension === 'gaps';
      const Icon = extra ? BulbOutlined : stateIcons[state];
      return <article key={index} className={styles.item} data-tone={extra ? 'action' : state}>
        <h4><Icon aria-hidden />{label}<small>{extra ? t('加分或备选') : statusLabel(state)}</small></h4>
        {countChoice && <p>{countChoiceLabel(countChoice)}</p>}
        {choice && <p>{t('任选一项')} · {choice}</p>}
        <p>{note}</p>
        {evidence.map((ref, i) => <blockquote key={i}>
          <cite>{sourceLabel(ref.source)}
            {ref.review && <span> · {ref.review === 'deep_review' ? t('深入分析引用') : t('初筛引用')}</span>}
          </cite>
          {ref.text}
        </blockquote>)}
        {question && <button type="button" className={styles.hint} onClick={() => change('hr')}>
          <MessageOutlined aria-hidden />{question}</button>}
      </article>;
    })}
    <details className={styles.original}><summary>{t('查看完整岗位描述')}</summary>{jd}</details>
  </>;
}

function Draft({ result, action, proceed }: { result: Analysis; action: Preparation; proceed?: () => void }) {
  const text = prepare(result, action);
  const [copied, setCopied] = useState<'ok' | 'failed'>();
  return <>
    <p className={styles.fine}>{action === 'hr' ? t('仅生成话术，不会发送消息或引用私人原话。')
      : action === 'interview' ? t('30 分钟练习计划，可按实际情况调整。') : t('这是改写建议，原简历保持不变。')}</p>
    <div className={styles.draft}>{text}</div>
    <div className={styles.buttons}>
      <Button icon={<CopyOutlined />} onClick={async () => {
        try { await navigator.clipboard.writeText(text); setCopied('ok'); }
        catch { setCopied('failed'); }
      }}>{action === 'hr' ? t('复制话术') : action === 'resume' ? t('复制建议') : t('复制计划')}</Button>
      {proceed && <Button type="primary" onClick={proceed}>{action === 'resume' ? t('打开投递材料') : t('打开本轮面试准备')}</Button>}
    </div>
    <span role="status" className={styles.fine}>{copied === 'ok' ? t('已复制') : copied === 'failed' ? t('复制失败，请手动选择文字复制。') : ''}</span>
  </>;
}

const emptyRows: ConfirmedMemory[] = [];

function FitWorkspace({ inputs, resume, rows, tailor }: {
  inputs: Props; resume: Resume; rows: ConfirmedMemory[]; tailor?: () => void;
}) {
  const locale = useLocale();
  const { application, jd, citations, onClose, onReview, onInterview, onMaterials } = inputs;
  const [view, setView] = useState<View>('overview');
  // Session decisions do not survive a different job, JD, or edited resume.
  const [review, setReview] = useState({ jd, content: resume.content_json, marks: new Map() as Marks });
  if (review.jd !== jd || review.content !== resume.content_json) {
    setReview({ jd, content: resume.content_json, marks: new Map() });
  }
  const panel = useRef<HTMLElement>(null);
  const [now, setNow] = useState(Date.now);
  // Invalidate the local projection even when the user keeps the dialog open.
  useEffect(() => {
    const next = currentPriorities(rows, now).reduce((end, row) =>
      row.metadata?.valid_until ? Math.min(end, Date.parse(row.metadata.valid_until)) : end, Infinity);
    if (next === Infinity) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(2_147_483_647, Math.max(1, next - Date.now() + 1)));
    return () => window.clearTimeout(timer);
  }, [now, rows]);
  const result = useMemo(() => analyzeFit({
    position: application.position_name, jd, content: resume.content_json, memories: rows, now: Math.max(now, Date.now()),
    citations: citations?.resumeId === resume.id ? citations : undefined, marks: review.marks,
  }), [application.position_name, jd, resume, rows, now, locale, citations, review]);

  function change(next: View) {
    setView(next);
    const element = panel.current;
    if (!element) return;
    element.scrollTop = 0;
    element.focus({ preventScroll: true });
    if (element.getBoundingClientRect().top >= window.innerHeight * .55) element.scrollIntoView?.({ block: 'start' });
  }
  function launch(fn?: () => void) {
    return fn ? () => { onClose(); fn(); } : undefined;
  }
  const names = titles(result);
  const tailorLink = tailor && <div className={styles.tailor}>
    <Button type="primary" onClick={tailor}>{t('定制岗位简历')} <ArrowRightOutlined aria-hidden /></Button>
    <span>{t('在本地查找历史简历和已确认故事，逐条核对后另存。')}</span>
  </div>;
  const proceed = view === 'resume' ? onMaterials : view === 'interview' ? onInterview : undefined;
  return <>
    <div className={styles.body}>
      <FitGraph result={result} view={view} position={application.position_name} change={change} />
      <section ref={panel} className={styles.inspector} tabIndex={-1} aria-label={names[view]}>
        {view === 'overview' ? <Summary result={result} change={change} onReview={launch(onReview && (() => onReview(resume.id)))} /> : <>
          <button type="button" className={styles.back} onClick={() => change('overview')}><ArrowLeftOutlined /> {names.overview}</button>
          <h3>{names[view]}</h3>
          {(view === 'resume' || view === 'gaps') && tailorLink}
          {view === 'conditions' ? <Conditions rows={result.conditions} marks={review.marks} ask={() => change('hr')}
            change={(key, value) => {
              const marks = new Map(review.marks);
              if (value) marks.set(key, value);
              else marks.delete(key);
              setReview({ ...review, marks });
            }} /> : view === 'resume' || view === 'interview' || view === 'hr'
            ? <Draft key={view} result={result} action={view} proceed={launch(proceed && (() => proceed(resume.id)))} />
            : <Evidence items={result.nodes[view]} dimension={view} jd={jd} change={change} />}
          {view === 'conditions' && tailorLink}
        </>}
      </section>
    </div>
    <div className={styles.actions} data-tone="action">
      {actions.map(key => {
        const Icon = icons[key];
        return <button type="button" key={key} aria-pressed={view === key} onClick={() => change(key)}>
          <Icon aria-hidden />{names[key]}<ArrowRightOutlined aria-hidden />
        </button>;
      })}
    </div>
  </>;
}

export default function FitDialog(props: Props) {
  useLocale();
  const { application, resumes, suggestedResumeId, onClose } = props;
  const [resumeId, setResumeId] = useState(() => resumes.find(row => row.id === suggestedResumeId)?.id
    ?? (resumes.length === 1 ? resumes[0].id : undefined));
  const resume = resumes.find(row => row.id === resumeId);
  const tailoring = useTailoring();
  const [include, setInclude] = useState(true);
  // The owner keeps an independent draft and may have finished another stage
  // since the detail page mounted. Refresh citations without changing which
  // task the application resolver offers or reading a confirmation token.
  const latest = useQuery({
    queryKey: ['opportunity-fit-v2-reviews', application.id, 'fit-map', props.jdVersionId],
    queryFn: async () => {
      const sessions = await listOpportunityFitV2Reviews(application.id);
      const session = sessions.filter(row => row?.application_id === application.id)
        .sort((a, b) => b.review_id - a.review_id)[0];
      if (!session?.latest_stage || session.latest_stage.review_id !== session.review_id) return null;
      return projectCitations(session.latest_stage, application.id, props.jdVersionId, props.jd) ?? null;
    },
    enabled: !props.citations, retry: false, gcTime: 0, refetchOnMount: 'always',
  });
  // A workspace token alone could bless stale graph props. Compare the
  // displayed source with fresh current rows, bracketing the read by scope.
  // The navigation hint contains IDs and scope only, never resume/memory text.
  const reviewScope = useQuery({
    queryKey: ['opportunity-fit-graph-scope', application.id, props.jdVersionId, resume?.id],
    queryFn: async () => {
      if (!resume) return null;
      const before = await getApplicationCreationScope();
      if (typeof before !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(before)) return null;
      const [candidate, current] = await Promise.all([getResume(resume.id), getCurrentApplicationJd(application.id)]);
      return await getApplicationCreationScope() === before
        ? { scope: before, candidate, jd: current.current } : null;
    },
    enabled: !!props.onReview && !!resume,
    retry: false, gcTime: 0, refetchOnMount: 'always',
  });
  const verified = reviewScope.isSuccess && !reviewScope.isFetching ? reviewScope.data : undefined;
  const candidate = verified?.candidate;
  const scope = verified && resume && candidate && visibleResumes([candidate]).length === 1
    && candidate.id === resume.id && typeof resume.created_at === 'string' && !!resume.created_at
    && candidate.created_at === resume.created_at && candidate.title === resume.title && candidate.name === resume.name
    && JSON.stringify(candidate.content_json) === JSON.stringify(resume.content_json)
    && verified.jd?.application_id === application.id && verified.jd.id === props.jdVersionId
    && verified.jd.jd_text === props.jd ? verified.scope : undefined;
  const citations = props.citations ?? (latest.isSuccess && !latest.isFetching ? latest.data ?? undefined : undefined);
  // Opened explicitly by the user. No memory text is added to a review, a
  // task handoff, a query key, or any persisted draft.
  const policy = useQuery({
    queryKey: ['context-policies'], queryFn: getContextPolicies, retry: false,
    refetchOnMount: 'always', refetchOnWindowFocus: 'always',
  });
  const allowed = policy.isSuccess && policy.fetchStatus === 'idle' && policy.data?.policies?.confirmed_memory?.enabled === true;
  const enabled = !!resume && allowed && include;
  const memory = useQuery({
    queryKey: ['confirmed-memory'], queryFn: listConfirmedMemory, enabled, retry: false,
    refetchOnMount: 'always', refetchOnWindowFocus: false, staleTime: 0,
  });
  const busy = include && (policy.isFetching || enabled && memory.isFetching);
  const policyError = policy.isError || policy.isPaused || !policy.isFetching && !policy.data?.policies?.confirmed_memory;
  const failed = policyError || enabled && (memory.isError || memory.isPaused || !busy && !Array.isArray(memory.data));
  const rows = enabled && !busy && !failed && Array.isArray(memory.data) ? memory.data : emptyRows;
  if (tailoring?.active) return null;
  return <Modal open centered width={1120} className={styles.dialog} footer={null} onCancel={onClose}
    title={<div className={styles.title}>{t('岗位匹配图谱')} <span>{application.company_name} · {application.position_name}</span></div>}>
    <div className={styles.workspace}>
      <div className={styles.toolbar}>
        <div className={styles.selector}>
          <FileTextOutlined aria-hidden />
          <Select aria-label={t('对照简历')} value={resume?.id} onChange={setResumeId}
            placeholder={t('选择一份简历')} popupMatchSelectWidth={false}
            options={resumes.map(row => ({ label: row.title || row.name || t('未命名简历'), value: row.id }))} />
        </div>
        {resume && props.onReviewResume && <Button onClick={() => {
          onClose();
          props.onReviewResume?.(resume);
        }}>{t('核对这份简历')}</Button>}
        <div className={styles.toggle}>
          <Switch aria-label={t('使用目标与偏好')} size="small" checked={allowed && include} disabled={!allowed} onChange={setInclude} />
          <span>{t('使用目标与偏好')}</span>
        </div>
      </div>
      {failed ? <div className={styles.notice} role="status">{t('个人资料暂时不可读，仅对照岗位和简历。')}
        <Button type="link" onClick={() => void (policyError ? policy.refetch() : memory.refetch())}>{t('重试')}</Button>
      </div> : !busy && !allowed && <div className={styles.notice}>{t('个人记忆已关闭，仅对照岗位和简历。')}</div>}
      {!resume ? <div className={styles.loading}>{t('选择一份简历，查看这份工作的匹配依据。')}</div>
        : busy ? <div className={styles.loading} role="status"><Spin />{t('正在核对目标与偏好')}</div>
          : <FitWorkspace key={[application.id, props.jdVersionId, resume.id].join('/')} inputs={{ ...props, citations, onReview: props.onReview && (id => props.onReview?.(id, scope)) }} resume={resume} rows={rows}
            tailor={tailoring ? () => tailoring.open({
              resumeId: resume.id, appId: application.id, jdVersion: props.jdVersionId, jd: props.jd,
              company: application.company_name, position: application.position_name, onClose,
            }) : undefined} />}
    </div>
  </Modal>;
}
