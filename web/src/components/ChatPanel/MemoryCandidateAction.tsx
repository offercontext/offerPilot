import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import { Alert, Button, Input, Modal } from 'antd';
import { BookOutlined } from '@ant-design/icons';
import { t, useLocale } from '@/i18n';
import { changeConfirmedMemory, getConfirmedMemory, listConfirmedMemory, type ConfirmedMemory, type MemoryCategory, type MemoryMutation } from '@/services/confirmedMemory';
import { candidateMutationId, memoryLocalExpiry, memorySource, normalizedMemoryText, skipMemoryPrefix, suggestsPersonalMemory } from '@/lib/memoryCandidate';
import { compareMemories } from '@/lib/memoryInsights';
import MemoryBudgetHint from '@/components/MemoryBudgetHint';
import styles from './MemoryCandidateAction.module.css';

const categoryOptions: Array<[MemoryCategory, string]> = [['unclassified', '未分类'], ['goal', '目标'], ['experience', '经历'], ['skill', '技能'], ['preference', '偏好'], ['preparation', '近期准备']];

export interface MemoryCandidateEditorProps {
  open: boolean;
  sourceKey: string;
  sourceToken?: string;
  memoryId?: string;
  expectedVersion?: number;
  originalText?: string;
  initialContent?: string;
  onClose: () => void;
  onSaved?: (memory: ConfirmedMemory) => void;
}

function apiErrorCode(error: unknown): string | undefined {
  return (error as { response?: { data?: { error_code?: string } } })?.response?.data?.error_code;
}

function sameExpiry(first?: string | null, second?: string | null): boolean {
  if (!first || !second) return !first && !second;
  return new Date(first).getTime() === new Date(second).getTime();
}

/** Shared explicit confirmation form for user-message capture and recall corrections. */
export function MemoryCandidateEditor(props: MemoryCandidateEditorProps) {
  useLocale();
  const cache = useContext(QueryClientContext);
  const id = useId();
  const [items, setItems] = useState<ConfirmedMemory[]>([]);
  const [targetId, setTargetId] = useState(props.memoryId ?? '');
  const [content, setContent] = useState(props.initialContent ?? props.originalText ?? '');
  const [category, setCategory] = useState<MemoryCategory>('unclassified');
  const [validUntil, setValidUntil] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [reload, setReload] = useState(0);
  const [keepBothFor, setKeepBothFor] = useState('');
  const inFlight = useRef(false);
  const retry = useRef<{ key: string; command: MemoryMutation }>();
  const generation = useRef(0);
  const target = items.find(item => item.id === targetId);
  const duplicate = items.find(item => item.id !== targetId && item.state === 'active' && normalizedMemoryText(item.content) === normalizedMemoryText(content));
  const hints = useMemo(() => items.flatMap(item => {
    if (item.state !== 'active' || item.temporal_status === 'expired'
      || (item.metadata?.valid_until && Date.parse(item.metadata.valid_until) <= Date.now())
      || normalizedMemoryText(item.content) === normalizedMemoryText(content)) return [];
    const comparison = compareMemories(item.content, content);
    return comparison ? [{ item, comparison }] : [];
  }).sort((a, b) => Number(b.comparison === 'conflict') - Number(a.comparison === 'conflict')), [items, content]);
  const reviewKey = JSON.stringify([normalizedMemoryText(content), hints.map(({ item }) => [item.id, item.current_version])]);
  const keptBoth = keepBothFor === reviewKey;
  const needsReview = !props.memoryId && !targetId && hints.length > 0 && !keptBoth;
  const initialContent = props.initialContent ?? props.originalText ?? '';

  useEffect(() => {
    const current = ++generation.current;
    retry.current = undefined;
    if (!props.open) return;
    setLoading(true); setError(''); setConflict(false); setBlocked(false); setTargetId(props.memoryId ?? ''); setKeepBothFor('');
    setContent(initialContent); setCategory('unclassified'); setValidUntil(''); setItems([]);
    void Promise.all([props.memoryId ? Promise.resolve([]) : listConfirmedMemory(), props.memoryId ? getConfirmedMemory(props.memoryId) : Promise.resolve(undefined)]).then(([listed, selected]) => {
      if (generation.current !== current) return;
      if (selected && (selected.state !== 'active' || selected.temporal_status === 'expired' || (props.expectedVersion !== undefined && selected.current_version !== props.expectedVersion))) {
        setContent(''); setBlocked(true); setError('这条回复引用的记忆已变化或失效，请前往记忆画像查看。'); return;
      }
      const rows = selected ? [...listed.filter(row => row.id !== selected.id), selected] : listed;
      setItems(rows.filter(row => row.state !== 'deleted'));
      if (selected) {
        setContent(props.initialContent ?? selected.content);
        setCategory(selected.metadata?.category ?? 'unclassified');
        setValidUntil(memoryLocalExpiry(selected.metadata?.valid_until));
      }
    }).catch(() => { if (generation.current === current) setError('记忆读取失败，请刷新重试'); })
      .finally(() => { if (generation.current === current) setLoading(false); });
    return () => { generation.current++; };
  }, [props.open, props.sourceKey, props.sourceToken, props.memoryId, props.expectedVersion, props.initialContent, initialContent, reload]);

  useEffect(() => {
    if (!cache || !props.open) return;
    return cache.getQueryCache().subscribe(event => {
      if (inFlight.current || event.type !== 'updated' || event.query.queryKey[0] !== 'confirmed-memory') return;
      const current = cache.getQueryData<ConfirmedMemory[]>(['confirmed-memory']);
      if (!current) return;
      if (!targetId && !props.memoryId) { setItems(current); return; }
      const latest = current.find(row => row.id === targetId);
      if (target && (!latest || latest.state !== 'active' || latest.current_version !== target.current_version || (props.memoryId && latest.temporal_status === 'expired'))) {
        setItems([]); setContent(''); setBlocked(true); setError('这条回复引用的记忆已变化或失效，请前往记忆画像查看。');
      }
    });
  }, [cache, props.open, props.memoryId, targetId, target]);

  function selectTarget(value: string) {
    setTargetId(value); retry.current = undefined; setError(''); setConflict(false);
    const selected = items.find(item => item.id === value);
    setCategory(selected?.metadata?.category ?? 'unclassified');
    setValidUntil(memoryLocalExpiry(selected?.metadata?.valid_until));
  }

  function syncCache(saved: ConfirmedMemory) {
    if (cache) {
      cache.setQueryData<ConfirmedMemory[]>(['confirmed-memory'], current => saved.state === 'deleted' ? current?.filter(row => row.id !== saved.id) : [...(current ?? []).filter(row => row.id !== saved.id), saved]);
      cache.removeQueries({ queryKey: ['confirmed-memory-history'] });
      void cache.invalidateQueries({ queryKey: ['confirmed-memory'] });
    }
  }

  function finish(saved: ConfirmedMemory) {
    syncCache(saved);
    props.onSaved?.(saved);
    props.onClose();
  }

  async function save() {
    if (inFlight.current || loading || conflict || blocked || needsReview || error === '记忆读取失败，请刷新重试' || !content.trim() || content.length > 2000 || duplicate || (targetId && !target)) return;
    if (props.memoryId && target?.metadata?.valid_until && new Date(target.metadata.valid_until).getTime() <= Date.now()) {
      setContent(''); setItems([]); setBlocked(true); setError('这条回复引用的记忆已变化或失效，请前往记忆画像查看。'); return;
    }
    if (validUntil && (!Number.isFinite(new Date(validUntil).getTime()) || memoryLocalExpiry(new Date(validUntil).toISOString()) !== validUntil)) {
      setError('请输入有效的截止时间'); return;
    }
    const savedExpiry = target?.metadata?.valid_until;
    const expiry = savedExpiry && validUntil === memoryLocalExpiry(savedExpiry) ? savedExpiry : validUntil ? new Date(validUntil).toISOString() : null;
    const source = memorySource(props.sourceKey, props.sourceToken);
    const base = { action: 'confirm' as const, expected_version: target?.current_version ?? 0, confirmed: true as const, content: content.trim(), metadata: { category, valid_until: expiry }, ...(source ? { source } : {}) };
    const unchanged = target?.state === 'active' && target.content === base.content && (target.metadata?.category ?? 'unclassified') === category && (target.metadata?.valid_until ?? null) === expiry;
    const key = JSON.stringify([props.sourceKey, targetId, base]);
    inFlight.current = true; setBusy(true); setError('');
    try {
      if (unchanged && target) {
        const current = await getConfirmedMemory(target.id);
        if (current.current_version !== target.current_version || current.state !== 'active' || (props.expectedVersion !== undefined && current.temporal_status === 'expired')) {
          setConflict(true); setError('记忆已变化，请刷新后重新确认'); return;
        }
        // A detail read also contains old versions and linked messages. Keep
        // those out of the shared, longer-lived list cache.
        const { versions: _versions, recent_usage: _usage, ...currentRow } = current;
        finish(currentRow); return;
      }
      const command = retry.current?.key === key ? retry.current.command : { ...base, mutation_id: await candidateMutationId(props.sourceKey, targetId || undefined, base) };
      retry.current = { key, command };
      const saved = await changeConfirmedMemory(targetId || undefined, command);
      // A replay receipt returns today's state, including later withdrawal/deletion.
      if (saved.state !== 'active') {
        syncCache(saved); setItems([]); setContent(''); setConflict(true); setError('这条记忆已撤回或删除，请刷新后重新确认。'); return;
      }
      if (saved.current_version !== command.expected_version + 1 || saved.content !== command.content || (saved.metadata?.category ?? 'unclassified') !== category || !sameExpiry(saved.metadata?.valid_until, expiry)) {
        syncCache(saved); setItems([]); setContent(''); setConflict(true); setError('记忆已变化，请刷新后重新确认'); return;
      }
      retry.current = undefined;
      finish(saved);
    } catch (caught) {
      const code = apiErrorCode(caught);
      if (code === 'memory_source_unavailable') {
        setBlocked(true); setError('原对话消息已失效，请关闭后重新选择来源。');
      } else if (code === 'memory_version_conflict' || code === 'memory_gone' || code === 'mutation_id_conflict') {
        setItems([]); setContent(''); setConflict(true); setError('记忆已变化，请刷新后重新确认');
        cache?.removeQueries({ queryKey: ['confirmed-memory-history'] });
        void cache?.invalidateQueries({ queryKey: ['confirmed-memory'] });
      } else if (code === 'memory_capacity_exceeded' || code === 'memory_version_capacity_exceeded') {
        setError('记忆容量已满，请前往记忆画像整理后重试。');
      } else setError('操作未确认。可重试原操作；若内容已变化，请取消并刷新后重新确认。');
    } finally { inFlight.current = false; setBusy(false); }
  }

  return <Modal className={styles.dialog} open={props.open} title={t(props.memoryId ? '编辑并确认记忆' : '确认你希望记住的内容')} width={560} destroyOnHidden maskClosable={!busy} keyboard={!busy} closable={!busy} onCancel={() => { if (!busy) props.onClose(); }} footer={<>
    <Button disabled={busy} onClick={props.onClose}>{t('取消')}</Button>
    {(error || conflict) && <Button disabled={busy} onClick={() => setReload(value => value + 1)}>{t('刷新记忆')}</Button>}
    <Button type="primary" loading={busy} disabled={busy || loading || conflict || blocked || needsReview || !!duplicate || !content.trim() || content.length > 2000 || error === '记忆读取失败，请刷新重试' || !!(targetId && !target)} onClick={() => void save()}>{t('确认保存')}</Button>
  </>}>
    <div className={styles.form}>
      <p className={styles.help}>{t('保存前请核对内容。只有你确认后，Pilot 才会把它作为个人记忆。')}</p>
      {props.originalText && <div className={styles.field}><span>{t('你的原句')}</span><blockquote className={styles.source}>{props.originalText}</blockquote></div>}
      {loading && <p role="status">{t('正在读取记忆…')}</p>}
      {!props.memoryId && !targetId && !loading && !blocked && !conflict && hints.length > 0 && <section className={styles.review} aria-label={t('记忆整理建议')}>
        <p className={styles.help}>{t('以下是本地规则发现的可能变化或重复，请核对后选择。')}</p>
        {hints.slice(0, 3).map(({ item, comparison }) => <article key={item.id}>
          <strong>{t(comparison === 'conflict' ? '发现可能变化的记忆' : '发现可能重复的记忆')}</strong>
          <span>{t('原有记忆')} · {t('版本 {version}', { version: item.current_version })}</span>
          <blockquote className={styles.source}>{item.content}</blockquote>
          <Button disabled={busy} onClick={() => selectTarget(item.id)}>{t('更新原记忆')}</Button>
        </article>)}
        <div className={styles.reviewActions}>
          <Button disabled={busy || !!duplicate} onClick={() => setKeepBothFor(reviewKey)}>{t('两者都保留')}</Button>
          <Button disabled={busy} onClick={props.onClose}>{t('暂不处理')}</Button>
        </div>
        {keptBoth && <p className={styles.help} role="status">{t('已选择保留已有记忆，确认保存后才会新建。')}</p>}
      </section>}
      {!props.memoryId && <label className={styles.field}><span>{t('保存方式')}</span><select aria-label={t('保存方式')} value={targetId} disabled={loading || busy || conflict} onChange={event => selectTarget(event.target.value)}><option value="">{t('新建一条记忆')}</option>{items.map(item => <option key={item.id} value={item.id}>{t('替换已有记忆')} · {item.state === 'withdrawn' ? `${t('已撤回')} · ` : item.temporal_status === 'expired' ? `${t('已到期，不再召回')} · ` : ''}{item.content}</option>)}</select></label>}
      {target && <div className={styles.field}><span>{t('将替换的记忆')} · {t('版本 {version}', { version: target.current_version })}</span><blockquote className={styles.source}>{target.content}</blockquote><p className={styles.help}>{t('确认保存会更新这条记忆，旧版本保留。')}</p></div>}
      {target?.state === 'withdrawn' && <Alert type="warning" message={t('这条记忆已撤回，确认保存后将重新启用。')} />}
      {target?.temporal_status === 'expired' && <Alert type="warning" message={t('已到期，不再召回')} description={t('记录和历史仍保留。编辑有效期并确认后可重新使用。')} />}
      <label className={styles.field} htmlFor={`${id}-content`}><span>{t('你希望 Pilot 记住的内容')}</span><Input.TextArea id={`${id}-content`} value={content} onChange={event => setContent(event.target.value)} maxLength={2000} showCount autoSize={{ minRows: 3, maxRows: 7 }} disabled={busy || loading || conflict || blocked} /></label>
      {content.length > 2000 && <Alert type="warning" message={t('原句超过 2000 字，请缩短为一条清晰的记忆后保存。')} />}
      <div className={styles.metadata}>
        <label className={styles.field} htmlFor={`${id}-category`}><span>{t('记忆分类')}</span><select id={`${id}-category`} value={category} onChange={event => setCategory(event.target.value as MemoryCategory)} disabled={busy || loading || conflict || blocked}>{categoryOptions.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label>
        <label className={styles.field} htmlFor={`${id}-expiry`}><span>{t('有效期截止（本地时间，可选）')}</span><Input id={`${id}-expiry`} type="datetime-local" value={validUntil} onChange={event => setValidUntil(event.target.value)} disabled={busy || loading || conflict || blocked} /></label>
      </div>
      <p className={styles.help}>{t('留空表示未指定有效期，不代表永久有效；到期只停止召回，不删除历史。')}</p>
      <MemoryBudgetHint content={content} category={category} hasExpiry={!!validUntil} />
      {duplicate && <Alert type="info" message={t('已存在相同记忆，请选择该记忆后确认，避免重复新建。')} />}
      {error && <Alert type="error" showIcon message={t(error)} />}
    </div>
  </Modal>;
}

export interface MemoryCandidateActionProps {
  sourceKey: string;
  sourceToken?: string;
  originalText: string;
  disabled?: boolean;
  onSaved?: (memory: ConfirmedMemory) => void;
}

/** Parent only mounts this for a persisted plain-text user message. */
export default function MemoryCandidateAction({ sourceKey, sourceToken, originalText, disabled = false, onSaved }: MemoryCandidateActionProps) {
  useLocale();
  const [open, setOpen] = useState(false);
  const [ignored, setIgnored] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => { setOpen(false); setIgnored(false); setSaved(false); }, [sourceKey, sourceToken, originalText]);
  const suggested = !ignored && !saved && suggestsPersonalMemory(originalText);
  return <div className={styles.action}>
    <button type="button" className={styles.actionButton} disabled={disabled || saved} onClick={() => setOpen(true)}><BookOutlined /> {t(saved ? '已保存到记忆' : '记住这条')}</button>
    {suggested && <><span className={styles.suggestion}>{t('这条个人偏好或目标可以留作记忆')}</span><button type="button" className={styles.actionButton} onClick={() => setIgnored(true)}>{t('忽略建议')}</button></>}
    {open && <MemoryCandidateEditor open sourceKey={sourceKey} sourceToken={sourceToken} originalText={originalText}
      initialContent={originalText.replace(skipMemoryPrefix, '')}
      onClose={() => setOpen(false)} onSaved={memory => { setSaved(true); onSaved?.(memory); }} />}
  </div>;
}
