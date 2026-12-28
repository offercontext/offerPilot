import { useMemo } from 'react';
import { ArrowRightOutlined, ArrowUpOutlined, CheckCircleFilled, ReadOutlined } from '@ant-design/icons';
import { t } from '@/i18n';
import type { Resume } from '@/types/resume';
import type { TailoringSource } from '@/services/resumeTailoring';
import { practiceQuestion } from '../analysis';
import { ConditionSummary } from '../Conditions';
import { countChoiceLabel } from '../evidence';
import { compareRequirements, previewEdits, type Requirement } from './comparison';
import { clueName, destination, type Choices } from './Editor';
import css from './Workspace.module.css';

interface Props {
  rows: Requirement[];
  source: TailoringSource;
  choices: Choices;
  extra: string[];
  saved: Resume | null;
}

export default function Review({ source, rows, choices, extra, saved }: Props) {
  const content = useMemo(() => {
    // After saving, use the returned version. The preview has no authority
    // over what is actually on disk, even on a successful retry.
    return saved?.content_json ?? previewEdits(source.content,
      [...choices.values()].flatMap(item => item.accepted ? [item.draft] : []));
  }, [source, choices, saved]);
  const compared = useMemo(() => compareRequirements({ ...source, content, hints: [] }, extra), [source, content, extra]);
  const primary = compared.filter(row => !row.optional);
  const prior = rows.filter(row => row.state === 'covered' && (!primary.length || !row.optional)).length;
  const covered = compared.filter(row => row.state === 'covered');
  const current = primary.length ? primary.filter(row => row.state === 'covered').length : covered.length;
  const gained = covered.filter(row => rows.some(old => old.key === row.key && old.state !== 'covered'));
  const open = compared.filter(row => row.state !== 'covered');
  const verify = open.filter(row => row.state === 'review');
  const pending = open.filter(row => !row.optional && row.state !== 'review');
  const optional = open.filter(row => row.optional);
  const lost = rows.filter(row => row.state === 'covered' && !covered.some(item => item.key === row.key));
  const practice = rows.filter(row => choices.get(row.key)?.practice);
  const labels = (items: Requirement[]) => items.map(row => row.label).join(' · ');
  return <>
    <section className={css.summary}>
      <div>
        <div className={css.kicker}>{saved ? <><CheckCircleFilled aria-hidden /> {t('已保存岗位简历')}</> : t('修改后预览')}</div>
        <h3>{saved ? saved.title : t('核对将写入新版本的内容')}</h3>
        <p>{saved ? t('已按新版本重新匹配。原简历和投递材料保持不变。')
          : t('仅保存已采纳的表述。未采纳的线索、原文和练习不会写入。')}</p>
      </div>
      <div className={css.response}>
        <small>{primary.length ? t('主要要求') : t('加分或备选')} · {t('有经历回应')}</small>
        <div><span>{prior}</span><ArrowRightOutlined aria-hidden /> <strong>{current}</strong> / {primary.length || compared.length}</div>
      </div>
    </section>
    <ConditionSummary jd={source.jd} content={content} />
    <div className={css.outcome}>
      {compared.filter(row => row.countChoice).map(row => <p key={row.key}><strong>{countChoiceLabel(row.countChoice!)}</strong>{row.jd}</p>)}
      {!!gained.length && <p className={css.accepted}><strong>{t('新增回应')}</strong>{labels(gained)}</p>}
      {!!lost.length && <p role="alert"><strong>{t('修改后不再体现')}</strong>{labels(lost)}</p>}
      {!!verify.length && <p><strong>{t('岗位要求待核对')}</strong>{labels(verify)}</p>}
      {!!pending.length && <p><strong>{t('仍需准备')}</strong>{labels(pending)}</p>}
      {!!optional.length && <p><strong>{t('加分或备选')}</strong>{labels(optional)}</p>}
      {!open.length && <p>{t('已识别的要求都有对应经历，仍请对照岗位原文核实。')}</p>}
    </div>
    {rows.map(row => {
      const item = choices.get(row.key);
      if (!item?.accepted) return null;
      return <article key={row.key} className={css.diff}>
        <header><strong>{row.label}</strong><span>{destination(source.content, item.draft)}</span>
          {item.draft.promote && <small><ArrowUpOutlined aria-hidden /> {t('移到本段开头')}</small>}</header>
        <div className={css.pair}>
          <div className={css.original}>
            <strong>{t('原简历')}</strong>
            <p>{row.current?.text ?? t('本次新增')}</p>
            {row.mention && <small>{t('保留原有提及 · {text}', { text: row.mention })}</small>}
          </div>
          <div className={css.revision}><strong>{t('新版本表述')}</strong><p>{item.draft.text}</p></div>
        </div>
        <p className={css.basis}>{t('岗位原文')} · {row.jd}</p>
        {item.clue && <p className={css.basis}>{t('参考线索')} · {clueName(item.clue)} · {item.clue.title} · {item.clue.text}</p>}
      </article>;
    })}
    {practice.length > 0 && <section className={css.practice}>
      <strong><ReadOutlined aria-hidden /> {t('本次练习，仅在此处显示')}</strong>
      {practice.map(row => <p key={row.key}>{practiceQuestion(row.label)}</p>)}
    </section>}
  </>;
}
