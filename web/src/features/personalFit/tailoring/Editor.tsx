import { useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowUpOutlined, CheckCircleFilled, CheckOutlined, EditOutlined, FileSearchOutlined,
  PlusOutlined, ReadOutlined, RightOutlined, SearchOutlined,
} from '@ant-design/icons';
import { Button, Checkbox } from 'antd';
import { t } from '@/i18n';
import type { ResumeEdit, TailoringSource } from '@/services/resumeTailoring';
import { practiceQuestion } from '../analysis';
import { countChoiceLabel, termKey } from '../evidence';
import {
  compareRequirements, describeDraft, resolveEdits, sections, type Clue, type Destination, type Requirement,
} from './comparison';
import css from './Workspace.module.css';

export interface Choice {
  draft: ResumeEdit;
  clue?: Clue;
  accepted: boolean;
  practice: boolean;
}
// Keys can be literal JD phrases such as "constructor" or numeric skills.
// Map keeps them separate from object built-ins and preserves selection order.
export type Choices = Map<string, Choice>;

function stateName(row: Requirement) {
  return {
    covered: t('已有经历'), clue: t('发现线索'), mention: t('仅有提及'), missing: t('待补充经历'), review: t('岗位要求待核对'),
  }[row.state];
}
export function clueName(clue: Clue) {
  return { story: t('已确认故事'), history: t('历史简历'), raw: t('上传原文') }[clue.kind];
}

export function destination(content: TailoringSource['content'], target: Destination) {
  if (target.section === 'additional_text') return t('补充信息');
  const row = sections(content).find(group => group.section === target.section && group.item === target.item);
  return (target.section === 'projects' ? t('项目经历') : t('工作经历')) + ' · ' + (row?.name || String((target.item ?? 0) + 1));
}

function ManualTerm({ source, extra, add }: { source: TailoringSource; extra: string[]; add: (word: string) => void }) {
  const panel = useRef<HTMLDetailsElement>(null);
  const [word, setWord] = useState('');
  const [error, setError] = useState(false);
  function submit() {
    if (extra.length >= 12) return;
    const value = word.trim();
    const changed = [...extra, value];
    const rows = compareRequirements(source, extra);
    const next = compareRequirements(source, changed);
    if (!value || !source.jd.includes(value) || !next.some(row => row.key === termKey(value))
      || rows.some(row => row.key === termKey(value) || !next.some(item => item.key === row.key))) {
      setError(true);
      return;
    }
    add(value);
    if (panel.current) panel.current.open = false;
    setWord('');
    setError(false);
  }
  return <details className={css.manual} ref={panel}>
    <summary><PlusOutlined aria-hidden />{t('从岗位原文补充要求')}</summary>
    <p>{source.jd}</p>
    <label htmlFor="tailor-phrase">{t('输入原文中的短语，限 2 至 32 个字')}</label>
    <div className={css.inline}>
      <input id="tailor-phrase" value={word} maxLength={32} onChange={e => { setWord(e.target.value); setError(false); }}
        onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }} />
      <Button onClick={submit} disabled={!word.trim() || extra.length >= 12}>{t('加入对照')}</Button>
    </div>
    {error && <span role="alert">{t('请换一个与现有要求不重复的原文短语。')}</span>}
    {extra.length >= 12 && <small>{t('本次已补充 12 项。')}</small>}
  </details>;
}

export function RequirementList({ source, rows, active, choices, extra, select, add }: {
  source: TailoringSource; rows: Requirement[]; active?: Requirement; choices: Choices;
  extra: string[]; select: (key: string) => void; add: (word: string) => void;
}) {
  const status = (row: Requirement) => choices.get(row.key)?.accepted ? t('已采纳')
    : choices.get(row.key)?.practice ? t('留作练习') : stateName(row);
  const count = rows.filter(row => row.state === 'covered').length;
  const selected = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const item = selected.current;
    if (item?.offsetHeight) item.scrollIntoView({ block: 'nearest' });
  }, [active?.key]);
  return <aside className={css.sidebar}>
    <header className={css.sideHeading}>
      <strong>{t('岗位要求')}</strong>
      <span>{t('已有经历 {count} / {total}', { count, total: rows.length })}</span>
    </header>
    {rows.length > 0 && <select className={css.shortList} value={active?.key} aria-label={t('切换岗位要求')}
      onChange={e => select(e.target.value)}>
      {rows.map(row => <option key={row.key} value={row.key}>{row.label} · {status(row)}</option>)}
    </select>}
    <div className={css.items}>
      {rows.map(row => <button type="button" key={row.key} aria-label={t('查看 {skill}', { skill: row.label })}
        ref={row.key === active?.key ? selected : undefined}
        aria-pressed={row.key === active?.key} data-state={choices.get(row.key)?.accepted ? 'accepted' : row.state}
        onClick={() => select(row.key)}>
        <span className={css.dot} />
        <div><strong>{row.label}</strong><small>{status(row)}{row.optional ? ' · ' + t('加分或备选') : ''}</small></div>
        {choices.get(row.key)?.accepted ? <CheckCircleFilled aria-hidden /> : <RightOutlined aria-hidden />}
      </button>)}
    </div>
    <ManualTerm source={source} extra={extra} add={add} />
  </aside>;
}

function question(row: Requirement, clue?: Clue) {
  const skill = row.label;
  if (clue) return t('这段经历提到了 {skill}。你具体做了哪一步，如何验证结果？', { skill });
  if (row.state === 'covered') return t('这段 {skill} 经历中，哪些取舍和结果能体现你的贡献？', { skill });
  if (row.state === 'mention') return t('你提过 {skill}，能补一个实际用过它的项目吗？', { skill });
  return t('有实际使用 {skill} 的经历吗？没有做过，可以先练习面试回答。', { skill });
}

export function Editor({ row, source, choices, onChange, next }: {
  row: Requirement; source: TailoringSource; choices: Choices; onChange: (choice: Choice) => void; next?: () => void;
}) {
  if (row.countChoice) return <section className={css.editor} aria-label={t('逐条定制')}>
    <header className={css.requirement} data-state={row.state}>
      <h3>{row.label}</h3><span>{stateName(row)}</span>
    </header>
    <p className={css.quote}><span>{t('岗位原文')}</span>{row.jd}</p>
    <p>{countChoiceLabel(row.countChoice)}</p>
    <p>{t('只计有明确使用依据的不同选项；未核实不等于未掌握。')}</p>
    <p>{t('如需补充，请选择有真实经历的具体选项。')}</p>
  </section>;
  if (row.state === 'review') return <section className={css.editor} aria-label={t('逐条定制')}>
    <header className={css.requirement} data-state="review">
      <h3>{row.label}</h3><span>{stateName(row)}</span>
    </header>
    <p className={css.quote}><span>{t('岗位原文')}</span>{row.jd}</p>
    <p>{t('这项实践要求暂不能自动判断，请核对原文，不代表缺少经历。')}</p>
  </section>;
  const choice = choices.get(row.key) ?? {
    draft: describeDraft(row), clue: row.clues[0], accepted: false, practice: false,
  };
  const { draft, clue, accepted, practice } = choice;
  const targets = sections(source.content);
  const index = targets.findIndex(item => item.section === draft.section && item.item === draft.item);
  const text = draft.text.trim();
  const length = Array.from(text).length;
  const others = [...choices].flatMap(([key, item]) => key !== row.key && item.accepted ? [item.draft] : []);
  const conflict = resolveEdits([...others, { ...draft, text }]);
  const duplicate = conflict === 'duplicate' || targets[index].lines.some((line, i) => line === text && draft.line !== i);
  const canApprove = length >= 2 && length <= 400 && !/[\r\n]/.test(text) && !conflict && !duplicate
    && (text !== row.current?.text || draft.promote);
  function update(change: Partial<ResumeEdit>) {
    onChange({ ...choice, draft: { ...draft, ...change }, accepted: false, practice: false });
  }
  function choose(selected?: Clue) {
    onChange({ draft: describeDraft(row, selected ?? null), clue: selected, accepted: false, practice: false });
  }
  return <section className={css.editor} aria-label={t('逐条定制')}>
    <header className={css.requirement} data-state={row.state}>
      <h3>{row.label}</h3><span>{stateName(row)}</span>
      {row.optional && <small>{t('加分或备选')}</small>}
    </header>
    <p className={css.quote}><span>{t('岗位原文')}</span>{row.jd}</p>
    {row.choice && <p>{t('任选一项')} · {row.choice}</p>}
    <div className={css.prompt}>
      <FileSearchOutlined aria-hidden />
      <div><strong>{t('Pilot 追问')}</strong><p>{question(row, clue)}</p></div>
    </div>
    <div className={css.pair}>
      <div className={css.original}>
        <strong>{t('原简历')}</strong>
        {row.current ? <><small>{destination(source.content, row.current)}</small><p>{row.current.text}</p></>
          : <p>{row.mention || t('可导出内容中还没找到对应经历。')}</p>}
        {!!row.clues.length && <div className={css.clue}>
          <label htmlFor="tailor-source"><SearchOutlined aria-hidden /> {t('参考线索')}</label>
          <select id="tailor-source" value={clue ? row.clues.findIndex(item => item.text === clue.text) : -1}
            onChange={e => choose(row.clues[Number(e.target.value)])}>
            {row.clues.map((item, i) => <option key={i} value={i}>{clueName(item)} · {item.title} · {i + 1}</option>)}
            <option value="-1">{t('不引用，自己填写')}</option>
          </select>
          {clue && <p>{clue.text}</p>}
        </div>}
      </div>
      <div className={css.revision}>
        <label htmlFor="tailor-line"><EditOutlined aria-hidden /> {t('新版本表述')}</label>
        {row.current ? <small>{destination(source.content, draft)}</small> :
          <select aria-label={t('写入位置')} value={index} onChange={e => {
            const target = targets[Number(e.target.value)];
            update({ section: target.section, item: target.item });
          }}>
            {targets.map((group, i) => <option key={i} value={i}>{destination(source.content, group)}</option>)}
          </select>}
        <textarea id="tailor-line" rows={3} value={draft.text}
          placeholder={t('写下实际工作、你的贡献和可核实的结果。')} onChange={e => update({ text: e.target.value })} />
        <div className={css.lineOptions}>
          {row.current && row.current.line > 0 && draft.section !== 'additional_text' &&
            <Checkbox checked={draft.promote} onChange={e => update({ promote: e.target.checked })}>
              <ArrowUpOutlined aria-hidden /> {t('移到本段开头')}
            </Checkbox>}
          <small>{length} / 400</small>
        </div>
        {duplicate && <small role="alert">{t('这句或这个位置已被使用，请核对其他修改。')}</small>}
        {conflict === 'limit' && <small role="alert">{t('单个版本最多采纳 32 条。')}</small>}
        {(length > 400 || /[\r\n]/.test(text) || length === 1) &&
          <small role="alert">{t('请填写 2 至 400 字的单行表述。')}</small>}
      </div>
    </div>
    <div className={css.controls}>
      {!row.current && !accepted && <Button type="text" icon={<ReadOutlined aria-hidden />} onClick={() =>
        onChange({ ...choice, accepted: false, practice: !practice })}>
        {practice ? t('取消练习') : t('本次先练习')}
      </Button>}
      {accepted ? <Button onClick={() => onChange({ ...choice, accepted: false })}>{t('撤销采纳')}</Button>
        : <Button type="primary" disabled={!canApprove} icon={<CheckOutlined aria-hidden />} onClick={() => {
          onChange({ ...choice, draft: { ...draft, text }, accepted: true, practice: false });
        }}>{t('采纳这条修改')}</Button>}
      {next && <Button onClick={next}>{t('下一项')}<RightOutlined aria-hidden /></Button>}
    </div>
    {accepted && <p className={css.accepted} role="status"><CheckCircleFilled aria-hidden /> {t('已采纳，修改文字后需重新采纳。')}</p>}
    {!accepted && !draft.promote && text === row.current?.text && !duplicate &&
      <p className={css.advice}>{t('原句会保留。修改后可采纳，也可以直接查看下一项。')}</p>}
    {practice && <p className={css.practice} role="status">{practiceQuestion(row.label)}</p>}
  </section>;
}
