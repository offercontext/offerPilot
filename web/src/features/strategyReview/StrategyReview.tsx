import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Spin } from 'antd';
import {
  AimOutlined, ArrowRightOutlined, CheckCircleOutlined, FileDoneOutlined, MessageOutlined,
  ReadOutlined, ReloadOutlined, RightOutlined,
} from '@ant-design/icons';
import { t, useLocale } from '@/i18n';
import { RESULT_LABELS } from '@/lib/applicationCommunicationDraft';
import { readStrategyReview, type ReviewData, type ReviewPeriod } from '@/services/strategyReview';
import type { Application } from '@/types/application';
import type { ApplicationOutcomeResult } from '@/types/applicationOutcome';
import { deriveReview, directions, rehearsalSources, type Fact } from './review';
import EvidenceDialog, { momentLabel } from './EvidenceDialog';
import css from './Review.module.css';

type Props = { apps: Application[]; openJob: (id: number) => void };
type Group = 'basis' | 'practice' | 'submissions' | 'interviews' | 'outcomes' | 'missing' | ApplicationOutcomeResult;
const periods: ReviewPeriod[] = ['30d', '90d', 'all'];
const outcomes: ApplicationOutcomeResult[] = ['advanced', 'offer_received', 'rejected', 'no_response', 'withdrawn', 'other'];

function Report({ apps, data, direction, openJob }: Props & { data: ReviewData; direction: string }) {
  const locale = useLocale();
  const report = useMemo(() => deriveReview(data, apps, direction), [data, apps, direction, locale]);
  const [show, setShow] = useState<Group>();
  const { step, submissions, interviews, missing, jobs, earlier } = report;
  if (!step) return <div className={css.empty}>
    <h3>{t('这个范围内还没有可复盘的记录')}</h3>
    <p>{t('实际投递后，可在投递详情的「本次投递材料」中归档。只调整看板阶段不会生成投递档案。')}</p>
  </div>;

  const counters = [
    { key: 'submissions', title: t('已归档投递'), rows: submissions, Icon: FileDoneOutlined,
      hint: t('涉及 {n} 个岗位', { n: jobs }) },
    { key: 'interviews', title: t('已完成面试'), rows: interviews, Icon: MessageOutlined,
      hint: t('{n} 场已关联笔记', { n: interviews.filter(row => row.event.has_note).length }) },
    { key: 'outcomes', title: t('结果记录'), rows: report.outcomes, Icon: ReadOutlined,
      hint: t('{n} 条有反馈原文', { n: report.outcomes.filter(row => row.result.has_external_feedback).length }) },
  ] as const;
  const groups = outcomes.map(key => ({
    key, title: RESULT_LABELS[key], rows: report.outcomes.filter(row => row.result.result === key),
  })).filter(group => group.rows.length);
  const practice = rehearsalSources(step);
  const all: { key: Group; title: string; rows: Fact[] }[] = [
    ...counters, ...groups, { key: 'basis', title: t('复盘依据'), rows: step.facts },
    { key: 'practice', title: t('选择一份投递版练习'), rows: practice },
    { key: 'missing', title: t('未记录结果的档案'), rows: missing },
  ];
  const current = all.find(group => group.key === show && group.rows.length);
  return <>
    <div className={css.stats}>
      {counters.map(({ key, title, rows, hint, Icon }) =>
        <button key={key} disabled={!rows.length} onClick={() => setShow(key)} type="button" aria-haspopup="dialog"
          aria-label={title + ' · ' + rows.length + ' · ' + hint}>
          <Icon aria-hidden /><span>{title}<b>{rows.length}</b></span>
          <small>{hint}</small>{!!rows.length && <RightOutlined aria-hidden />}
        </button>)}
    </div>
    <div className={css.main}>
      <section className={css.step}>
        <span className={css.kicker}><AimOutlined aria-hidden />{t('下一步建议')}</span>
        <h3>{step.title}</h3>
        <p>{step.basis}</p>
        <div className={css.action}><strong>{t('这次试试')}</strong><span>{step.action}</span></div>
        <div className={css.action}><strong>{t('下次观察')}</strong><span>{step.check}</span></div>
        <button type="button" className={css.open} aria-haspopup="dialog" onClick={() => setShow('basis')}>
          {t('核对 {n} 条依据', { n: step.facts.length })} <ArrowRightOutlined aria-hidden />
        </button>
        {!!practice.length && <button type="button" className={css.open} aria-haspopup="dialog"
          onClick={() => setShow('practice')}>{t('选一份投递版练习')} <ArrowRightOutlined aria-hidden /></button>}
      </section>
      <section className={css.results}>
        <h3>{t('已记录的结果')}</h3>
        {groups.length ? <div className={css.bars}>{groups.map(group =>
          <button className={css.bar} key={group.key} type="button" aria-haspopup="dialog"
            onClick={() => setShow(group.key)} data-result={group.key}>
            <span>{group.title}</span>
            <i aria-hidden><i style={{ width: (100 * group.rows.length / report.outcomes.length) + '%' }} /></i>
            <strong>{group.rows.length}</strong><RightOutlined aria-hidden />
          </button>)}</div> : <p>{t('暂无结果记录。投递后还在等待，可以暂时留空。')}</p>}
        <p>{t('按记录条数统计，同一岗位可有多条结果。')}
          {earlier > 0 && ' ' + t('其中 {n} 条来自更早的投递。', { n: earlier })}</p>
        {missing.length > 0 && <button type="button" className={css.unrecorded} aria-haspopup="dialog" onClick={() => setShow('missing')}>
          <span>{t('另有 {n} 份档案未记录结果', { n: missing.length })}</span><RightOutlined aria-hidden />
        </button>}
      </section>
    </div>
    {current && <EvidenceDialog key={current.key} title={current.title} facts={current.rows} practice={current.key === 'practice'}
      objective={current.key === 'practice' ? step.objective : undefined} close={() => setShow(undefined)} openJob={openJob} />}
  </>;
}

export default function StrategyReview({ apps, openJob }: Props) {
  useLocale();
  const [period, setPeriod] = useState<ReviewPeriod>('30d');
  const [direction, setDirection] = useState('');
  const labels: Record<ReviewPeriod, string> = { '30d': t('近 30 天'), '90d': t('近 90 天'), all: t('全部时间') };
  // The report may own an in-progress archive rehearsal. Automatically
  // replacing it on focus or reconnect would discard an unsaved reply.
  const query = useQuery({
    queryKey: ['application-strategy-review', period],
    queryFn: ({ signal }) => readStrategyReview(period, signal),
    retry: false, gcTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const data = query.isSuccess && query.fetchStatus === 'idle' && query.data.period === period ? query.data : null;
  const roles = useMemo(() => data ? directions(data, apps) : [], [apps, data]);
  return <section className={css.review} aria-label={t('求职策略复盘')}>
    <div className={css.header}>
      <h2>{t('求职策略复盘')}</h2>
      <div className={css.filters}>
        <div role="group" aria-label={t('复盘时间')}>
          {periods.map(key => <button key={key} type="button" aria-pressed={period === key}
            onClick={() => setPeriod(key)}>{labels[key]}</button>)}
        </div>
        {(roles.length > 0 || direction) && <select aria-label={t('按岗位名称筛选')} value={direction}
          onChange={event => setDirection(event.target.value)}>
          <option value="">{t('全部岗位')}</option>
          {direction && !roles.includes(direction) && <option value={direction}>{direction}</option>}
          {roles.map(role => <option key={role}>{role}</option>)}
        </select>}
        <button type="button" className={css.refresh} title={t('刷新复盘')} aria-label={t('刷新复盘')}
          disabled={query.isFetching} onClick={() => void query.refetch()}><ReloadOutlined aria-hidden /></button>
      </div>
    </div>
    {query.isFetching ? <div className={css.empty} role="status"><Spin /> {t('正在整理复盘依据…')}</div>
      : !data ? <div className={css.empty} role="alert">
        {t('暂时无法读取复盘依据。')} <button className={css.retry} type="button" onClick={() => void query.refetch()}>{t('重试')}</button>
      </div> : <>
        <Report key={period + '/' + direction} apps={apps} data={data} direction={direction} openJob={openJob} />
        <div className={css.footer}>
          <span><CheckCircleOutlined aria-hidden />{data.since ? momentLabel(data.since) + ' – ' : t('截至')} {momentLabel(data.as_of)}</span>
          <details><summary>{t('查看统计口径')}</summary>
            <p>{t('时间段和岗位筛选仅影响本次复盘。岗位名称精确匹配；同公司、同岗位且保存了完全相同的招聘链接时，只算一个岗位。投递档案和结果仍分别保留。')}</p>
            <p>{t('投递按档案的实际投递时间计数。面试仅计已标记完成且安排时间已到的场次，不凭阶段推断，也不自动归到某份简历。')}</p>
            <p>{t('结果按发生时间计数，须关联同一投递的档案且不早于投递。未记录结果与明确记录的暂无回复分开计算。')}</p>
            <p>{t('反馈标签来自记录者。同一阶段至少两个岗位的未通过记录都有反馈原文和相同标签，才提示重复主题。优先展示涉及岗位多的主题，数量相同时优先展示近期反馈。')}</p>
          </details>
        </div>
      </>}
  </section>;
}
