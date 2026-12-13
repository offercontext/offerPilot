import { useMemo } from 'react';
import { CheckCircleOutlined, QuestionCircleOutlined, RightOutlined } from '@ant-design/icons';
import { t, useLocale } from '@/i18n';
import type { ResumeContent } from '@/types/resume';
import { assessConditions, conditionId, needsReview, type Condition, type Mark, type Marks } from './qualifications';
import styles from './Conditions.module.css';

export function conditionStatus(conditions: Condition[], marks: Marks) {
  const count = conditions.filter(row => needsReview(row, marks.get(conditionId(row)))).length;
  return {
    tone: count ? 'check' : 'match',
    label: count ? t('{count} 项待核对', { count }) : conditions.every(row => row.optional) ? t('仅加分项') : t('暂无待核对项'),
  };
}

function Details({ row }: { row: Condition }) {
  return <>
    <p className={styles.source}>{row.source}</p>
    <div className={styles.evidence}>
      {row.supported ? <CheckCircleOutlined aria-hidden /> : <QuestionCircleOutlined aria-hidden />}
      <span>{row.evidence.length
        ? (row.kind === 'years' ? t('工作经历') : t('教育经历')) + ' · ' + row.evidence.join(' / ')
        : t('需要本人核实，未列出也可能具备。')}</span>
    </div>
  </>;
}

export function ConditionSummary({ jd, content }: { jd: string; content: ResumeContent }) {
  const locale = useLocale();
  const rows = useMemo(() => assessConditions(jd, content), [jd, content, locale]);
  if (!rows.length) return null;
  const status = conditionStatus(rows, new Map());
  return <details className={styles.summary}>
    <summary>{t('任职条件')} · {status.label}</summary>
    <div className={styles.rows}>{rows.map(row => <article key={conditionId(row)} className={styles.record}>
      <strong>{row.label}</strong> · {row.optional ? t('加分项') : row.supported ? t('有依据') : t('待确认', undefined, 'personalFit.check')}
      <Details row={row} />
    </article>)}</div>
    <p>{t('仅核对本版材料，年限和资格请以实际情况为准。')}</p>
  </details>;
}

export function Conditions({ rows, marks, change, ask }: {
  rows: Condition[]; marks: Marks; change: (key: string, next?: Mark) => void; ask: () => void;
}) {
  const options = { verified: t('已核实'), prepare: t('需准备'), ask: t('待确认', undefined, 'personalFit.check') };
  return <>
    <p className={styles.help}>{t('标记只影响本次图谱判断。再次点选可撤销，不会修改简历或记忆。')}</p>
    <div className={styles.rows}>
      {rows.map(row => {
        const id = conditionId(row);
        const mark = marks.get(id);
        const pending = needsReview(row, mark);
        return <article key={id} className={styles.record} data-tone={pending ? 'check' : 'match'}>
          <h4>{row.label}<small>{mark ? options[mark] : row.optional ? t('加分项') : row.supported ? t('有依据') : t('待确认', undefined, 'personalFit.check')}</small></h4>
          <Details row={row} />
          <div className={styles.marks} role="group" aria-label={row.label + ' · ' + row.source}>
            {(Object.keys(options) as Mark[]).map(value => <button key={value} type="button"
              aria-pressed={mark === value} onClick={() => change(id, mark === value ? undefined : value)}>{options[value]}</button>)}
          </div>
          {pending && mark !== 'prepare' && <button type="button" className={styles.ask} onClick={ask}>
            {row.question}<RightOutlined aria-hidden /></button>}
        </article>;
      })}
    </div>
  </>;
}
