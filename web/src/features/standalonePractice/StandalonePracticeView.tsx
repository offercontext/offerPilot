import { useEffect, useId, useRef, useState } from 'react';
import { Alert, Button, Input, Typography } from 'antd';
import { t, useLocale } from '@/i18n';
import {
  type Action, type Command, type Outcome, type Snapshot,
  newPracticeCommand, readPractice, reconcilePractice,
} from './service';
import styles from './StandalonePracticeView.module.css';

const sourcePath = 'docs/learn/examples/README.md';
const sourcePrefix = 'https://github.com/offercontext/offerPilot/blob/';
const outcomes: Record<Outcome, string> = {
  supported: "所选方案符合本题规则",
  contradicted: "所选方案不符合本题规则",
  abstain: "你选择了暂不判断",
};
const statusText = {
  invalid: "这次没有保存，请核对输入或登录状态。",
  conflict: "练习已发生变化，已读取最新进度。",
  unsure: "保存结果还未确认。可用同一次请求恢复，不会重复写入。",
  needs_read: "当前进度暂时无法读取，请重新读取。",
} as const;

function Lesson({ reference }: { reference?: string }) {
  const commit = reference?.endsWith(':' + sourcePath) ? reference.split(':', 1)[0] : undefined;
  const url = commit && /^[a-f0-9]{40}$/.test(commit) ? sourcePrefix + commit + '/' + sourcePath : null;
  return <article className={styles.card}>
    <h2>{t("先做一个小实验")}</h2>
    <div className={styles.experiment} aria-label={t("先做一个小实验")}>{[t("待确认"), t("首次确认"), t("重复确认")].map((label,i)=><div key={label}><span>{label}</span><strong>{i === 0 ? 0 : 1}</strong></div>)}</div><p>{t("同一个新增日程请求：待确认时有 0 条；确认后有 1 条；重复同一次确认，仍是 1 条，返回原日程编号。")}</p>
    <p>{t("请求超时只说明你还没有收到结果。恢复前，先确认能否用原操作凭证查到它，以及去重保证的适用范围。")}</p>
    <p>{t("示范只在内存中运行，不代表真实服务的并发或持久化保证。")}</p>
    {url ? <a href={url} target="_blank" rel="noreferrer">{t("阅读固定版本的实验原文（中文）")}</a> : null}
  </article>;
}

export default function StandalonePracticeView({ onBack }: { onBack: () => void }) {
  useLocale();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [answer, setAnswer] = useState('');
  const [choice, setChoice] = useState('');
  const [showLesson, setShowLesson] = useState(false);
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState<keyof typeof statusText | null>(null);
  const [retry, setRetry] = useState<Command | null>(null);
  const active = useRef<AbortController>();
  const snapshotRef = useRef<Snapshot | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const choiceRef = useRef<HTMLLegendElement>(null);
  const lessonRef = useRef<HTMLDivElement>(null);
  const feedbackRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const answerId = useId();
  const optionName = useId();
  const attempt = snapshot?.attempt;
  const previous = snapshot?.comparison?.previous;
  const hasUnresolved = Boolean(retry || notice === 'needs_read');

  function apply(next: Snapshot) {
    if (snapshotRef.current?.attempt?.attempt_id !== next.attempt?.attempt_id) {
      setAnswer('');
      setChoice('');
      setShowLesson(false);
    }
    snapshotRef.current = next;
    setSnapshot(next);
  }

  async function refresh() {
    if (active.current) return;
    const operation = new AbortController();
    active.current = operation;
    setWorking(true);
    try {
      const next = await readPractice(operation.signal);
      if (operation.signal.aborted) return;
      apply(next);
      setRetry(null);
      setNotice(null);
    } catch {
      if (!operation.signal.aborted) setNotice('needs_read');
    } finally {
      if (active.current === operation) {
        active.current = undefined;
        if (!operation.signal.aborted) setWorking(false);
      }
    }
  }

  useEffect(() => {
    titleRef.current?.focus();
    void refresh();
    return () => {
      active.current?.abort();
      active.current = undefined;
    };
  }, []);

  useEffect(() => {
    if (attempt?.status !== 'available') return;
    if (attempt.phase === 'choice') choiceRef.current?.focus();
    if (attempt.phase === 'feedback') feedbackRef.current?.focus();
  }, [attempt?.attempt_id, attempt?.status, attempt?.phase]);

  async function run(command: Command) {
    if (active.current) return;
    const operation = new AbortController();
    active.current = operation;
    setWorking(true);
    setNotice(null);
    try {
      const result = await reconcilePractice(command, operation.signal);
      if (operation.signal.aborted) return;
      setRetry(result.kind === 'unsure' ? command : null);
      if (result.kind === 'current' || result.kind === 'conflict') {
        apply(result.snapshot);
        if (result.kind === 'conflict') setNotice('conflict');
        if (command.action === 'review_lesson' && result.snapshot.attempt?.attempt_id === command.attempt_id
            && result.snapshot.attempt.phase === 'prompt' && result.snapshot.attempt.reviewed_before_answer) {
          setShowLesson(true);
          window.requestAnimationFrame(() => lessonRef.current?.focus());
        }
      } else {
        setNotice(result.kind);
      }
    } finally {
      if (active.current === operation) {
        active.current = undefined;
        if (!operation.signal.aborted) setWorking(false);
      }
    }
  }

  function send(action: Action) {
    if (!hasUnresolved) void run(newPracticeCommand(action));
  }
  function explain() {
    if (attempt?.status === 'available' && attempt.phase === 'prompt' && !attempt.reviewed_before_answer) {
      send({ action: 'review_lesson', attempt_id: attempt.attempt_id, expected_revision: attempt.revision });
    } else {
      setShowLesson(!showLesson);
      if (!showLesson) window.requestAnimationFrame(() => lessonRef.current?.focus());
    }
  }
  const disabled = working || hasUnresolved;

  return <section data-testid="standalone-practice" className={styles.view} aria-labelledby={titleId} aria-busy={working}>
    <Button type="text" disabled={working} onClick={onBack}>{t("返回面试练习")}</Button>
    <h1 id={titleId} tabIndex={-1} ref={titleRef} className={styles.title}>{t("专项学习：幂等与重试")}</h1>
    <Typography.Paragraph type="secondary">{t("不需要岗位、简历或模型。先理解一个例子，写下你的判断，再用固定题目核对。")}</Typography.Paragraph>
    <ol className={styles.steps} aria-label={t("准备进度")}>{[t("示范"), t("首答"), t("选择"), t("反馈")].map((label, i) => <li key={label} aria-current={i === (!attempt ? 0 : attempt.phase === 'prompt' ? 1 : attempt.phase === 'choice' ? 2 : 3) ? 'step' : undefined}><span>{i + 1}</span>{label}</li>)}</ol>
    {notice ? <Alert type={notice === 'conflict' ? 'info' : 'warning'} showIcon message={t(statusText[notice])}
      action={retry ? <Button disabled={working} onClick={() => void run(retry)}>{t("恢复同一次保存")}</Button>
        : notice === 'needs_read' ? <Button disabled={working} onClick={() => void refresh()}>{t("重新读取进度")}</Button> : undefined} /> : null}
    {!snapshot && !notice ? <p role="status">{t("正在读取专项进度…")}</p> : null}
    {snapshot && !attempt ? <>
      <Lesson reference={snapshot.lesson.source_ref} />
      <Button type="primary" disabled={disabled} onClick={() => send({ action: 'start' })}>{t("开始专项练习")}</Button>
    </> : null}
    {attempt ? <article className={styles.card}>
      {attempt.status === 'version_unavailable' ? <>
        <h2>{t("原题版本不可用")}</h2>
        <p>{t("已保存的内容仍然保留。本轮不会套用新题重新判定。")}</p>
        {attempt.answer !== null ? <div><h3>{t("你的首答原文")}</h3><p className={styles.original}>{attempt.answer}</p></div> : null}
        {attempt.outcome ? <p>{t(outcomes[attempt.outcome])}</p> : null}
      </> : <>
        {attempt.phase === 'prompt' ? <>
          <h2>{t("先写下你的判断")}</h2>
          <p>{t(attempt.prompt)}</p>
          <form className={styles.layout} onSubmit={(event) => {
            event.preventDefault();
            if (!disabled && answer.trim() && new TextEncoder().encode(answer).length <= 8_000) {
              send({ action: 'save_answer', attempt_id: attempt.attempt_id, expected_revision: attempt.revision, answer });
            }
          }}>
            <div>
              <label htmlFor={answerId}>{t("用自己的话回答")}</label>
              <Input.TextArea id={answerId} rows={4} value={answer} disabled={disabled} maxLength={8_000}
                onChange={(event) => setAnswer(event.target.value)} />
              {new TextEncoder().encode(answer).length > 8_000 ? <p role="alert">{t("回答过长，请缩短后保存。")}</p> : null}
            </div>
            <div className={styles.actions}>
              <Button type="primary" htmlType="submit" disabled={disabled || !answer.trim()
                || new TextEncoder().encode(answer).length > 8_000}>{t("保存首答并查看选项")}</Button>
              <Button type="text" disabled={disabled} aria-expanded={showLesson} onClick={explain}>
                {showLesson ? t("收起示范") : t("回看示范")}</Button>
            </div>
          </form>
        </> : !previous ? <>
          <h2>{t("你的首答原文")}</h2>
          <p className={styles.original} data-testid="standalone-first-answer">{attempt.answer}</p>
        </> : null}
        {attempt.phase === 'choice' ? <form onSubmit={(event) => {
          event.preventDefault();
          if (choice && !disabled) send({ action: 'choose', attempt_id: attempt.attempt_id,
            expected_revision: attempt.revision, choice_id: choice });
        }}>
          <fieldset disabled={disabled}>
            <legend tabIndex={-1} ref={choiceRef}>{t("选择一个方案")}</legend>
            <p>{t(attempt.choice_prompt)}</p>
            {attempt.choices.map((item) => <label key={item.id} className={styles.option}>
              <input type="radio" name={optionName} checked={choice === item.id}
                onChange={() => setChoice(item.id)} />
              <span>{t(item.label)}</span>
            </label>)}
            <Button htmlType="submit" type="primary" disabled={disabled || !choice}>{t("确认选择并查看说明")}</Button>
          </fieldset>
        </form> : null}
        {attempt.phase === 'feedback' ? <section aria-labelledby={titleId + '-feedback'}>
          <h2 id={titleId + '-feedback'} tabIndex={-1} ref={feedbackRef}>{t(outcomes[attempt.outcome])}</h2>
          {!previous ? <p>{t("你的选择：{option}", { option: t(attempt.choices.find((item) => item.id === attempt.choice_id)?.label ?? '') })}</p> : null}
          <p>{t(attempt.reason)}</p>
          <p>{t("下一步：{step}", { step: t(attempt.next_step) })}</p>
          {previous ? <section aria-labelledby={titleId + '-comparison'} data-testid="standalone-comparison">
            <h3 id={titleId + '-comparison'}>{t("对照两次首答")}</h3>
            <div className={styles.comparison}>
              <section aria-labelledby={titleId + '-expired'} className={styles.comparisonItem}>
                <h4 id={titleId + '-expired'}>{t("上一题：回执已过期")}</h4>
                <p className={styles.original} data-testid="standalone-previous-answer">{previous.answer}</p>
                <p>{t("你的选择：{option}", { option: t(previous.selected) })}</p>
                <p>{t(outcomes[previous.outcome])}</p>
              </section>
              <section aria-labelledby={titleId + '-retained'} className={styles.comparisonItem}>
                <h4 id={titleId + '-retained'}>{t("本题：回执仍保留")}</h4>
                <p className={styles.original} data-testid="standalone-first-answer">{attempt.answer}</p>
                <p>{t("你的选择：{option}", { option: t(attempt.choices.find((item) => item.id === attempt.choice_id)?.label ?? '') })}</p>
              </section>
            </div>
          </section> : null}
          <p>{t("说明只针对所选方案；首答原文没有评分，也不代表掌握程度。")}</p>
          {attempt.reviewed_before_answer ? <p>{t("你在提交首答前回看了示范。")}</p> : null}
          <div className={styles.actions}>
            <Button type="text" disabled={disabled} aria-expanded={showLesson} onClick={explain}>
              {showLesson ? t("收起示范") : t("回看示范")}</Button>
            {attempt.transfer_available ? <Button type="primary" disabled={disabled} onClick={() => send({
              action: 'transfer', attempt_id: attempt.attempt_id, expected_revision: attempt.revision,
            })}>{t("换一个场景再测")}</Button> : null}
            <Button disabled={disabled} onClick={() => send({ action: 'retest', attempt_id: attempt.attempt_id,
              expected_revision: attempt.revision })}>{t("用同一道题再练一次")}</Button>
          </div>
        </section> : null}
      </>}
    </article> : null}
    {showLesson && attempt?.status === 'available' ? <div ref={lessonRef} tabIndex={-1}>
      <Lesson reference={attempt.source_ref || snapshot?.lesson.source_ref} />
    </div> : null}
  </section>;
}
