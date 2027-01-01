import { useRef, useState } from 'react';
import { Button, Modal } from 'antd';
import { t, useLocale } from '@/i18n';
import { deleteRetest, focusLabel, readRetest, submitRetest, type Retest } from './retest';
import css from './Practice.module.css';
import RetestNextStep from './RetestNextStep';

export default function RetestEntry() {
  useLocale();
  const [open, setOpen] = useState(false);
  const [card, setCard] = useState<Retest | null>(null);
  const [answer, setAnswer] = useState('');
  const [pending, setPending] = useState<'close' | 'remove'>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'read' | 'write'>();
  const saving = useRef(false);

  async function load() {
    if (saving.current) return;
    saving.current = true; setBusy(true); setError(undefined); setCard(null);
    try { setCard(await readRetest()); }
    catch { setError('read'); }
    finally { saving.current = false; setBusy(false); }
  }
  async function change(remove: boolean) {
    if (!card || saving.current) return;
    saving.current = true; setBusy(true); setError(undefined);
    try {
      if (remove) { await deleteRetest(card.id); setCard(null); }
      else setCard(await submitRetest(card.id, answer.trim()));
      setAnswer(''); setPending(undefined);
    } catch { setError('write'); }
    finally { saving.current = false; setBusy(false); }
  }
  function close() {
    setOpen(false); setCard(null); setAnswer(''); setPending(undefined); setError(undefined);
  }
  return <article data-practice-entry="submission-retest">
    <h4>{t('投递版复盘复测')}</h4>
    <p>{t('从上次留下的一题换个场景练，不用再找岗位或简历。')}</p>
    <Button onClick={() => { setOpen(true); void load(); }}>{t('打开复测')}</Button>
    {open && <Modal open centered width={740} title={t('投递版复盘复测')} footer={null}
      maskClosable={false} keyboard={!pending && !busy}
      onCancel={() => { if (!busy && !pending) { if (answer.trim()) setPending('close'); else close(); } }}>
      <section className={css.retestBody}>
        {busy && !card && <p role="status">{t('正在读取练习记录…')}</p>}
        {error === 'read' && <p role="alert">{t('无法读取本地复测。')} <Button onClick={() => void load()}>{t('重试')}</Button></p>}
        {!busy && !card && !error && <p>{t('没有待复测的题目。可从投递版模拟面试的复盘里留一题。')}</p>}
        {card && <>
          <p>{t('档案 #')}{card.archive} · {focusLabel(card.focus)}</p>
          <p>{t('以下是虚构情境，其中的数字不代表你的实际成果。')}</p>
          <h3>{card.nextQuestion}</h3>
          {card.second === undefined ? <>
            <p>{t('先独立回答，提交后再看上次的原答。')}</p>
            <textarea aria-label={t('复测回答')} className={css.retestInput} maxLength={3000} rows={6}
              value={answer} onChange={event => setAnswer(event.target.value)} disabled={busy} />
            <div className={css.bottom}>
              <Button type="primary" loading={busy} disabled={!answer.trim()}
                onClick={() => void change(false)}>{t('保存复测并对照')}</Button>
            </div>
          </> : <>
            <div className={css.retestCompare}>
              <section><h4>{t('上次原答')}</h4><p>{card.question}</p><blockquote className={css.retestAnswer}>{card.first}</blockquote></section>
              <section><h4>{t('本次换题原答')}</h4><blockquote className={css.retestAnswer}>{card.second}</blockquote></section>
            </div>
            <p>{t('两题场景不同，供你检查是否讲得更具体，不当作能力评分。')}</p>
            <RetestNextStep key={card.id} focus={card.focus} />
          </>}
          <Button danger type="text" disabled={busy} onClick={() => { setError(undefined); setPending('remove'); }}>{t('移除这项复测')}</Button>
        </>}
        {!pending && error === 'write' && <p role="alert">{t('未能保存复测。可以重试，或先复制当前回答。')}</p>}
      </section>
    </Modal>}
    {pending && <Modal open centered maskClosable={false} title={pending === 'remove' ? t('移除本地复测？') : t('关闭并放弃未提交的复测回答？')}
      okText={pending === 'remove' ? t('确认移除') : t('放弃回答')} cancelText={t('继续练习')}
      confirmLoading={busy} onCancel={() => { if (!busy) { setPending(undefined); setError(undefined); } }}
      onOk={() => { if (pending === 'remove') void change(true); else close(); }}>
      {pending === 'remove' ? t('只移除这项复测及所选答案，不改变投递、档案或面试记录。') : t('已留存的题目不会删除，下次可以重新回答。')}
      {pending === 'remove' && error === 'write' && <p role="alert">{t('未能移除复测，请重试。')}</p>}
    </Modal>}
  </article>;
}
