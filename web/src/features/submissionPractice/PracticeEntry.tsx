import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Checkbox, Modal } from 'antd';
import {
  ArrowRightOutlined, CheckOutlined, CopyOutlined, FileTextOutlined, MessageOutlined,
  ReadOutlined, RedoOutlined, RightOutlined, ThunderboltOutlined,
} from '@ant-design/icons';
import { t, useLocale } from '@/i18n';
import type { ApplicationSubmissionSnapshot } from '@/types/applicationOutcome';
import {
  ask, jobLines, labels, linkedRequirement, metrics, notes, rounds, short, topics, transcript,
  type PracticeObjective, type Session, type Turn,
} from './practice';
import css from './Practice.module.css';
import { focusFor, focusLabel, retestQuestion, RetestWorkspaceChanged, saveRetest, type Retest } from './retest';

type Row = ApplicationSubmissionSnapshot;
type Topic = Session['topic'];

function sectionName(topic: Topic) {
  return topic.section === 'projects' ? t('项目经历') : t('工作经历');
}

function Picker({ items, lines, objective, start }: {
  items: Topic[]; lines: string[]; objective?: PracticeObjective; start: (session: Session) => void;
}) {
  const [useObjective, setUseObjective] = useState(Boolean(objective));
  const [index, setIndex] = useState(0);
  const [jd, setJd] = useState(() => linkedRequirement(items[0], lines));
  const topic = items[index];
  const data = metrics(topic.line);
  const objectiveLabels: Record<PracticeObjective, string> = {
    verify_impact: t('按复盘重点练习：讲清怎么验证效果'),
    explain_system_design: t('按复盘重点练习：讲清关键路径、故障与恢复'),
  };
  return <div className={css.picker}>
    <h3>{t('从一句真实经历开始')}</h3>
    <p>{t('选好经历和岗位要求，接下来会根据回答连续追问 5 轮。')}</p>
    <label>{t('投递时的经历')}
      <select value={index} onChange={event => {
        const i = Number(event.target.value);
        setIndex(i);
        setJd(linkedRequirement(items[i], lines));
      }}>
        {items.map((item, i) => <option key={i} value={i}>{i + 1}. {item.title || sectionName(item)} · {short(item.line)}</option>)}
      </select>
    </label>
    <blockquote>{topic.line}
      {data.length > 0 && <small>{t('可核对的数据')} · {data.join(' / ')}</small>}
    </blockquote>
    <label>{t('对照投递时的岗位要求')}
      <select value={jd} onChange={event => setJd(event.target.value)}>
        <option value="">{t('选择一条岗位原文')}</option>
        {lines.map((line, i) => <option value={line} key={i}>{i + 1}. {short(line, 120)}</option>)}
      </select>
    </label>
    {jd && <p>{jd}</p>}
    {objective && <Checkbox checked={useObjective} onChange={event => setUseObjective(event.target.checked)}>
      {objectiveLabels[objective]}
    </Checkbox>}
    <div className={css.bottom}>
      <span>{t('本地规则追问，回答仅在本次窗口保留。')}</span>
      <Button type="primary" disabled={!jd} onClick={() => start({ topic, jd, objective: useObjective ? objective : undefined })}>{t('开始追问')} <ArrowRightOutlined aria-hidden /></Button>
    </div>
  </div>;
}

function Source({ session }: { session: Session }) {
  const { topic, jd } = session;
  return <aside className={css.source}>
    <div className={css.kicker}><FileTextOutlined aria-hidden /> {t('投递时的经历')}</div>
    <h3>{topic.title || sectionName(topic)}</h3>
    <p>{topic.line}</p>
    <div className={css.kicker}><ReadOutlined aria-hidden /> {t('投递时的要求')}</div>
    <p>{jd}</p>
    <small>{t('仅用这两段原文和本次回答，不写入面试记录。')}</small>
  </aside>;
}

function Review({ row, session, turns, replay, reset }: {
  row: Row; session: Session; turns: Turn[]; replay: (index: number) => void; reset: () => void;
}) {
  const [copied, setCopied] = useState<'ok' | 'failed'>();
  const [pick, setPick] = useState<Omit<Retest, 'id' | 'second'>>();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<'saved' | 'existing' | 'workspace' | 'error'>();
  const names = labels();
  const review = notes(session, turns);
  const active = review.findIndex(item => item.revisit);
  return <section className={css.review}>
    <div className={css.kicker}><CheckOutlined aria-hidden />{t('本轮结束')} · {t('回答 {count} 题', { count: turns.filter(turn => turn.answer).length })}</div>
    <h3 tabIndex={-1}>{t('练习复盘')}</h3>
    <p>{t('按回答中的字面线索整理，供你核实。这里不评价能力或预测面试结果。')}</p>
    {review.map(({ index, advice, signal, retestKind }) => {
      const turn = turns[index];
      return <details key={index} open={index === Math.max(0, active)}>
        <summary><span>{index + 1}. {names[turn.kind]}</span><small>{signal}</small><RightOutlined aria-hidden /></summary>
        <div className={css.reviewBody}>
          <strong>{turn.question}</strong>
          {turn.answer && <p>{turn.answer}</p>}
          <div>{advice}</div>
          <Button type="link" icon={<RedoOutlined />} onClick={() => replay(index)}>{t('从这题重练')}</Button>
          {turn.answer && <Button type="link" onClick={() => {
            const focus = focusFor(retestKind);
            setMessage(undefined);
            setPick({ focus, archive: row.id, question: turn.question, first: turn.answer!, nextQuestion: retestQuestion(focus) });
          }}>{t('留作下次复测')}</Button>}
        </div>
      </details>;
    })}
    <div className={css.bottom}>
      <Button onClick={reset}>{t('换一段经历')}</Button>
      <Button icon={<CopyOutlined />} type="primary" onClick={async () => {
        try { await navigator.clipboard.writeText(transcript(row, session, turns)); setCopied('ok'); }
        catch { setCopied('failed'); }
      }}>{t('复制本次复盘')}</Button>
    </div>
    <span role="status">{copied === 'ok' ? t('已复制') : copied === 'failed' ? t('复制失败，请手动选择文字复制。') : ''}</span>
    {message === 'saved' && <p role="status">{t('已保存。可在「自主练习」中继续。')}</p>}
    {!!pick && <Modal open centered maskClosable={false} title={t('把这题留作下次复测？')}
      okText={t('保存这一题')} cancelText={t('取消')} confirmLoading={saving}
      onCancel={() => { if (!saving) { setPick(undefined); setMessage(undefined); } }}
      onOk={async () => {
        if (saving) return;
        setSaving(true); setMessage(undefined);
        try {
          if (await saveRetest(pick, row.workspaceScope)) { setPick(undefined); setMessage('saved'); }
          else setMessage('existing');
        } catch (error) { setMessage(error instanceof RetestWorkspaceChanged ? 'workspace' : 'error'); }
        finally { setSaving(false); }
      }}>
      <p>{t('只在当前浏览器和工作区保存这道题及其回答，不保存其他问答或写入面试记录。工作区备份不包含这项复测。')}</p>
      <p><strong>{focusLabel(pick.focus)}</strong></p>
      <p>{pick.question}</p>
      <blockquote className={css.retestAnswer}>{pick.first}</blockquote>
      {message === 'existing' && <p role="alert">{t('已有一项复测。请先到「自主练习」查看，或移除后再保存。')}</p>}
      {message === 'workspace' && <p role="alert">{t('无法确认原工作区，未保存。原回答仍在本窗口。请回到原工作区重新打开投递材料。')}</p>}
      {message === 'error' && <p role="alert">{t('保存失败，原回答仍在本窗口。')}</p>}
    </Modal>}
  </section>;
}

function Exercise({ row, items, lines, objective, close }: {
  row: Row; items: Topic[]; lines: string[]; objective?: PracticeObjective; close: () => void;
}) {
  const locale = useLocale();
  const [session, setSession] = useState<Session>();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<'exit' | 'reset' | number>();
  const panel = useRef<HTMLDivElement>(null);
  const prompt = useMemo(() => session && ask(session, turns), [session, turns, locale]);
  const names = labels();
  const dirty = !!turns.length || !!draft.trim();
  const final = turns.length + 1 === rounds;
  useEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
    if (session) panel.current?.querySelector<HTMLElement>('h3[tabindex]')?.focus({ preventScroll: true });
  }, [session, turns]);
  function answer(value: string | null) {
    if (!prompt) return;
    setTurns([...turns, { ...prompt, answer: value }]);
    setDraft('');
  }
  function confirm() {
    if (pending === 'exit') return close();
    if (pending === 'reset') { setSession(undefined); setTurns([]); setDraft(''); }
    if (typeof pending === 'number') {
      setDraft(turns[pending].answer ?? '');
      setTurns(turns.slice(0, pending));
    }
    setPending(undefined);
  }
  return <Modal open centered width={920} className={css.modal} footer={null} maskClosable={false}
    keyboard={pending === undefined} onCancel={() => dirty ? setPending('exit') : close()}
    title={<div className={css.title}>{t('投递版模拟面试')} <span>{t('档案 #')}{row.id} · {t('简历 #{id}', { id: row.resume_id })} · JD v{row.jd_version_number}</span></div>}>
    <div className={css.panel} ref={panel}>
      {!session ? <Picker items={items} lines={lines} objective={objective} start={setSession} />
        : <div className={css.layout}>
          <Source session={session} />
          {prompt ? <section className={css.interview}>
            <div className={css.progress} aria-hidden>
              {Array.from({ length: rounds }, (_, i) => <span key={i} data-state={i < turns.length ? 'done' : i === turns.length ? 'active' : ''} />)}
            </div>
            <div className={css.kicker}><MessageOutlined aria-hidden /> {t('第 {index} / {total} 问', { index: turns.length + 1, total: rounds })} · {names[prompt.kind]}</div>
            {prompt.quote && <blockquote>{t('上一问你说')} · {prompt.quote}</blockquote>}
            <h3 key={turns.length} tabIndex={-1} aria-live="polite">{prompt.question}</h3>
            <textarea aria-label={t('本题回答')} placeholder={t('说说你实际做了什么。记不清的地方可以直接说明。')}
              value={draft} maxLength={3000} rows={5} onChange={event => setDraft(event.target.value)} />
            <div className={css.bottom}>
              <Button type="text" disabled={!!draft.trim()} onClick={() => answer(null)}>{t('跳过这题')}</Button>
              <Button type="primary" disabled={!draft.trim()} onClick={() => answer(draft.trim())}>
                {final ? t('查看练习复盘') : t('回答并继续')} <ArrowRightOutlined aria-hidden />
              </Button>
            </div>
            {turns.length > 0 && <details className={css.history}>
              <summary>{t('回看前 {count} 问', { count: turns.length })}</summary>
              {turns.map((turn, i) => <div key={i}><strong>{i + 1}. {turn.question}</strong><p>{turn.answer ?? t('已跳过')}</p></div>)}
            </details>}
          </section> : <Review session={session} turns={turns} row={row} replay={setPending} reset={() => setPending('reset')} />}
        </div>}
    </div>
    {pending !== undefined && <Modal open centered maskClosable={false} onOk={confirm} onCancel={() => setPending(undefined)}
      title={typeof pending === 'number' ? t('从这题重新开始？') : t('结束这次练习？')}
      okText={typeof pending === 'number' ? t('确认重练') : t('结束练习')} cancelText={t('继续练习')}>
      {typeof pending === 'number' ? t('本题回答将放回输入框，后续问答会清除。') : t('关闭后本次回答和复盘会清除。')}
    </Modal>}
  </Modal>;
}

export default function PracticeEntry({ row, objective }: { row: Row; objective?: PracticeObjective }) {
  useLocale();
  const [open, setOpen] = useState(false);
  const items = useMemo(() => topics(row), [row]);
  const lines = useMemo(() => jobLines(row), [row]);
  if (!items.length || !lines.length) return <p className={css.empty}>
    {!items.length ? t('投递版缺少可追问的项目或工作经历。') : t('投递版缺少可对照的岗位原文。')}
  </p>;
  return <>
    <div className={css.entry}>
      <ThunderboltOutlined aria-hidden />
      <div><strong>{t('投递版模拟面试')}</strong><span>{t('围绕本次简历里的职责、数据和取舍，连续追问 5 轮。')}</span></div>
      <Button onClick={() => setOpen(true)}>{t('用投递版练习')} <ArrowRightOutlined aria-hidden /></Button>
    </div>
    {open && <Exercise row={row} items={items} lines={lines} objective={objective} close={() => setOpen(false)} />}
  </>;
}
