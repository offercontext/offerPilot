import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Drawer, Empty, Input, Modal, Segmented, Select, Space, Tag, Tooltip } from 'antd';
import { ApartmentOutlined, InfoCircleOutlined, PlusOutlined, ReloadOutlined, RightOutlined, SearchOutlined, UnorderedListOutlined } from '@ant-design/icons';
import { t, useLocale, getLocale } from '@/i18n';
import { localizedModal } from '@/i18n/modal';
import { changeConfirmedMemory, getConfirmedMemory, listConfirmedMemory, type ConfirmedMemory, type MemoryMutation, type MemoryCategory } from '@/services/confirmedMemory';
import styles from './MemoryProfile.module.css';
import MemoryBudgetHint from './MemoryBudgetHint';
import MemoryGraph from './MemoryGraph';

import { MemoryReview, MemorySummary } from './MemoryReview';
import MemoryTrace, { expiryLabel } from './MemoryTrace';
import { categories, groups, memoryBranches, memoryGroup, memoryStatus, relatedMemories, reviewSuggestions, reviewWindow } from '@/lib/memoryOverview';

export { memoryGroup };
const noItems: ConfirmedMemory[] = [];

function useMemoryClock(records: ConfirmedMemory[]) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const current = Date.now();
    const next = Math.min(...records.flatMap(item => {
      if (!item.metadata?.valid_until || item.state !== 'active') return [];
      const end = Date.parse(item.metadata.valid_until);
      return [end - reviewWindow, end].filter(time => time > now);
    }));
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(2_147_483_647, Math.max(0, next - current)));
    return () => window.clearTimeout(timer);
  }, [records, now]);
  return now;
}
export function localExpiry(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export default function MemoryProfile({ embedded = false }: { embedded?: boolean }) {
  useLocale();
  const cache = useQueryClient();
  const query = useQuery({ queryKey: ['confirmed-memory'], queryFn: listConfirmedMemory });
  const [mode, setMode] = useState('graph');
  const [search, setSearch] = useState('');
  const [state, setState] = useState('all');
  const [group, setGroup] = useState<number>();
  const [selectedId, setSelectedId] = useState<string>();
  const [editing, setEditing] = useState<ConfirmedMemory | 'new'>();
  const [content, setContent] = useState('');
  const [category, setCategory] = useState<MemoryCategory>('unclassified');
  const [validUntil, setValidUntil] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [panel, setPanel] = useState<'summary' | 'review'>();
  const [skipped, setSkipped] = useState<string[]>([]);
  const [focusId, setFocusId] = useState<string>();
  const records = query.data ?? noItems;
  const now = useMemoryClock(records);
  const suggestions = useMemo(() => reviewSuggestions(records, now), [records, now]);
  const reviews = suggestions.filter(review => !skipped.includes(review.key));
  const reviewIds = new Set(reviews.flatMap(review => review.rows.map(row => row.id)));
  const status = (item: ConfirmedMemory) => memoryStatus(item, now);
  const available = records.filter(row => status(row) === 'active');
  const availableCount = available.length;
  const hasFilter = !!search.trim() || state !== 'all' || group !== undefined;
  const selected = records.find(item => item.id === selectedId);
  const focus = available.find(row => row.id === focusId);
  const related = relatedMemories(selected, records, now);
  const matches = relatedMemories(focus, records, now);
  const highlights = focus && matches.length ? new Set([focus.id, ...matches.map(({ row }) => row.id)]) : undefined;
  const history = useQuery({
    queryKey: ['confirmed-memory-history', selectedId, selected?.current_version],
    queryFn: () => getConfirmedMemory(selectedId!), enabled: historyOpen && !!selected, gcTime: 0, retry: false,
  });
  const items = records.filter(item => (state === 'all' || status(item) === state)
    && (group === undefined || memoryGroup(item) === group)
    && item.content.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  if (highlights) {
    const rank = (row: ConfirmedMemory) => row.id === focusId ? 2 : highlights.has(row.id) ? 1 : 0;
    items.sort((a, b) => rank(b) - rank(a));
  }
  function selectRow(row: ConfirmedMemory) {
    setPanel(undefined);
    setSelectedId(row.id);
    setHistoryOpen(false);
  }
  function focusOn(row: ConfirmedMemory) {
    setMode('graph'); setSearch(''); setState('all'); setGroup(undefined);
    setFocusId(row.id); setSelectedId(undefined);
  }
  const retry = useRef<{ key: string; command: MemoryMutation }>();
  function edit(item: ConfirmedMemory | 'new') {
    retry.current = undefined; setEditing(item); setContent(item === 'new' ? '' : item.content); setCategory(item === 'new' ? 'unclassified' : item.metadata?.category ?? 'unclassified'); setValidUntil(item === 'new' ? '' : localExpiry(item.metadata?.valid_until)); setError('');
  }
  async function apply(item: ConfirmedMemory | undefined, action: MemoryMutation['action'], value = '') {
    if (inFlight.current) return;
    let metadata: MemoryMutation['metadata'];
    if (action === 'confirm') {
      if (validUntil && (!Number.isFinite(new Date(validUntil).getTime()) || localExpiry(new Date(validUntil).toISOString()) !== validUntil)) {
        setError('请输入有效的截止时间'); return;
      }
      const savedExpiry = item?.metadata?.valid_until;
      const expiry = savedExpiry && validUntil === localExpiry(savedExpiry) ? savedExpiry : validUntil ? new Date(validUntil).toISOString() : null;
      metadata = { category, valid_until: expiry };
    }
    inFlight.current = true;
    const key = JSON.stringify([item?.id, item?.current_version ?? 0, action, value, metadata]);
    const command = retry.current?.key === key ? retry.current.command : { mutation_id: crypto.randomUUID(), action, expected_version: item?.current_version ?? 0, confirmed: true as const, content: value, ...(metadata ? { metadata } : {}) };
    retry.current = { key, command }; setBusy(true); setError('');
    try {
      const saved = await changeConfirmedMemory(item?.id, command);
      // Update the same authoritative query immediately; a failed refetch must not expose old text.
      cache.setQueryData<ConfirmedMemory[]>(['confirmed-memory'], current => saved.state === 'deleted' ? current?.filter(row => row.id !== saved.id) : [...(current ?? []).filter(row => row.id !== saved.id), saved]);
      cache.removeQueries({ queryKey: ['confirmed-memory-history'] });
      retry.current = undefined; setEditing(undefined); setHistoryOpen(false); setPanel(undefined);
      setSelectedId(saved.state === 'deleted' ? undefined : saved.id);
      setNotice(action === 'delete' ? '记忆及历史正文已删除' : action === 'withdraw' ? '记忆已撤回，后续回复不再使用' : '记忆已确认保存');
      await cache.invalidateQueries({ queryKey: ['confirmed-memory'] });
    } catch {
      setError('操作未确认。可重试原操作；若内容已变化，请取消并刷新后重新确认。');
      throw new Error('memory_mutation_unconfirmed');
    } finally { inFlight.current = false; setBusy(false); }
  }
  function confirmAction(item: ConfirmedMemory, action: 'withdraw' | 'delete') {
    localizedModal('confirm', () => ({ title: action === 'delete' ? t('删除这条记忆？') : t('撤回这条记忆？'), content: <div><blockquote className={styles.confirmText}>{item.content}</blockquote><p>{t('版本 {version}', { version: item.current_version })}</p><p>{action === 'delete' ? t('当前内容及所有历史版本正文都会删除，无法恢复。') : t('撤回后不再用于后续回复，历史版本保留。')}</p></div>, okText: action === 'delete' ? t('确认删除') : t('确认撤回'), cancelText: t('取消'), okButtonProps: { danger: action === 'delete' }, onOk: () => apply(item, action) }));
  }
  const branches = memoryBranches(items, !hasFilter);

  const renderItem = (item: ConfirmedMemory, compact = false) => {
    const current = status(item);
    const label = current === 'expired' ? t('已到期') : current === 'active' ? t('已确认') : t('已撤回');
    return <button type="button" key={item.id} className={compact ? styles.leaf : styles.node}
      aria-pressed={selectedId === item.id} data-state={current} title={compact ? item.content : undefined}
      data-highlight={highlights?.has(item.id)} data-review={reviewIds.has(item.id)}
      onClick={() => selectRow(item)}>
      <span>{item.content}</span>
      {(!compact || current !== 'active') && <small>
        {mode === 'list' && t(groups[memoryGroup(item)]) + ' · '}{label}
      </small>}
    </button>;
  };
  return <section className={styles.profile} aria-label={t('记忆画像')}>
    <header className={styles.header}>
      <div>
        <h1>{t('我的记忆画像')}</h1>
        <p>{t('{count} 条可用 · 仅收录你主动确认的内容', { count: availableCount })}
          <Tooltip title={t('仅展示用户明确确认的记忆，不自动导入 AI 推断。分组由你确认，旧记录保持未分类。')}>
            <button type="button" className={styles.info} aria-label={t('查看记忆说明')}><InfoCircleOutlined /></button>
          </Tooltip>
        </p>
      </div>
      <div className={styles.headerActions}>
        {!!reviews.length && <button className={styles.reviewButton} type="button"
          onClick={() => setPanel('review')}>{t('待整理 {count}', { count: reviews.length })}</button>}
        <Button type="primary" icon={<PlusOutlined aria-hidden />} disabled={busy} onClick={() => edit('new')}>{t('添加记忆')}</Button>
      </div>
    </header>
    {notice && <div role="status">{t(notice)}</div>}
    {(query.isError || error) && <Alert type="error" showIcon message={error ? t(error) : t('记忆读取失败，请刷新重试')} />}
    <div className={`${styles.workspace} ${embedded ? styles.embedded : ''}`}>
      <div className={styles.canvas}>
        <div className={styles.toolbar}>
          <Segmented aria-label={t('记忆视图')} value={mode} onChange={value => { setMode(String(value)); setFocusId(undefined); }} options={[
            { label: t('图谱'), value: 'graph', icon: <ApartmentOutlined aria-hidden /> },
            { label: t('列表'), value: 'list', icon: <UnorderedListOutlined aria-hidden /> },
          ]} />
          <Input allowClear prefix={<SearchOutlined />} aria-label={t('搜索记忆')} placeholder={t('搜索记忆')}
            value={search} onChange={event => { setFocusId(undefined); setSearch(event.target.value); }} />
          <Select aria-label={t('记忆状态')} value={state} onChange={value => { setFocusId(undefined); setState(value); }} options={[
            { value: 'all', label: t('全部状态') }, { value: 'active', label: t('当前可用') },
            { value: 'expired', label: t('已到期') }, { value: 'withdrawn', label: t('已撤回') },
          ]} />
          <Select aria-label={t('记忆分组')} value={group ?? -1}
            onChange={value => { setFocusId(undefined); setGroup(value < 0 ? undefined : value); }}
            options={[{ value: -1, label: t('全部分组') }, ...groups.map((label, value) => ({ value, label: t(label) }))]} />
          <Tooltip title={t('刷新')}>
            <Button type="text" icon={<ReloadOutlined aria-hidden />} aria-label={t('刷新')} disabled={busy} loading={query.isFetching}
              onClick={() => { setHistoryOpen(false); void query.refetch(); }}><span className={styles.srOnly}>{t('刷新')}</span></Button>
          </Tooltip>
        </div>
        {focus && highlights && <div className={styles.focusBar}>
          <span>{t('共同关键词')} · {[...new Set(matches.flatMap(match => match.common))].slice(0, 5).join(' / ')}</span>
          <button type="button" className={styles.textLink} onClick={() => setFocusId(undefined)}>{t('退出关联高亮')}</button>
        </div>}
        {query.isLoading ? <p className={styles.empty} role="status">{t('正在读取记忆…')}</p>
          : !items.length && (hasFilter || mode === 'list' || query.isError) ?
            <Empty className={styles.empty} description={hasFilter ? t('没有匹配的记忆') : t('还没有已确认的记忆')}>
              <p className={styles.explanation}>{hasFilter ? t('试试其他关键词，或清除筛选。') : t('你可以记录目标、经历、技能、偏好和近期准备，确认后供 Pilot 参考。')}</p>
              {hasFilter && <Button onClick={() => { setSearch(''); setState('all'); setGroup(undefined); }}>{t('清除筛选')}</Button>}
            </Empty>
          : mode === 'list' ? <div className={styles.list}>{items.map(item => renderItem(item))}</div>
          : <MemoryGraph groups={branches} busy={busy} filtered={hasFilter} focused={group} onFocusGroup={setGroup}
              highlights={highlights} reviewIds={reviewIds}
              onSummary={!hasFilter && available.length ? () => setPanel('summary') : undefined}
              onAdd={index => { edit('new'); setCategory(categories[index]); }} renderItem={renderItem} />}
      </div>
      <Drawer getContainer={false} rootStyle={{ position: 'fixed' }} open={!!panel} width={450}
        title={panel === 'summary' ? t('画像摘要') : t('整理记忆')} onClose={() => setPanel(undefined)}>
        {panel === 'summary' && <MemorySummary items={available} onSelect={selectRow} />}
        {panel === 'review' && <MemoryReview reviews={reviews} busy={busy} onSelect={selectRow}
          onEdit={edit} onWithdraw={row => confirmAction(row, 'withdraw')} onSnooze={key => setSkipped(old => [...old, key])} />}
      </Drawer>
      <Drawer getContainer={false} rootStyle={{ position: 'fixed' }} open={!!selected} title={t('记忆详情')} width={430}
        onClose={() => { setSelectedId(undefined); setHistoryOpen(false); }} className={styles.detailDrawer}>
        <aside className={styles.detail} aria-label={t('记忆详情')}>
        {selected && <>
          <Space wrap>
            <Tag color="purple">{t(groups[memoryGroup(selected)])}</Tag>
            <Tag color={status(selected) === 'active' ? 'green' : undefined}>
              {status(selected) === 'expired' ? t('已到期') : selected.state === 'active' ? t('用户已确认') : t('已撤回')}
            </Tag>
          </Space>
          <h3>{t('记忆内容')}</h3><p className={styles.body}>{selected.content}</p>
          <Space wrap className={styles.actions}>
            <Button type="primary" disabled={busy} onClick={() => edit(selected)}>{selected.state === 'active' ? t('编辑') : t('重新确认')}</Button>
            {selected.state === 'active' && <Button disabled={busy} onClick={() => confirmAction(selected, 'withdraw')}>{t('撤回')}</Button>}
            <Button danger disabled={busy} onClick={() => confirmAction(selected, 'delete')}>{t('删除')}</Button>
          </Space>
          {related.length > 0 && <section className={styles.summary}>
            <h3>{t('关联记忆')} · {related.length}</h3>
            {related.map(({ row, common }) => <button type="button" key={row.id} onClick={() => selectRow(row)}>
              <span><small>{t(groups[memoryGroup(row)])} · {common.slice(0, 3).join(' / ')}</small>{row.content}</span>
              <RightOutlined aria-hidden />
            </button>)}
            <Button onClick={() => focusOn(selected)}>{t('在图谱中高亮关联')}</Button>
          </section>}
          <h3>{t('来源与使用记录')}</h3>
          <p>{t('用户明确确认')} · {t('版本 {version}', { version: selected.current_version })}</p>
          <p className={styles.explanation}>{t('查看每次确认的来源和近期提供给 Pilot 的记录。')}</p>
          <Button className={styles.historyButton} disabled={busy} onClick={() => setHistoryOpen(true)}>{t('查看版本')}</Button>
          <h3>{t('有效期')}</h3><p>{expiryLabel(selected.metadata?.valid_until)}</p>
          {status(selected) === 'expired' && <Alert type="warning" message={t('已到期，不再召回')}
            description={t('记录和历史仍保留。编辑有效期并确认后可重新使用。')} />}
          <h3>{t('最近确认')}</h3><p>{selected.confirmed_at ? new Date(selected.confirmed_at).toLocaleString(getLocale()) : t('未记录')}</p>
        </>}
      </aside></Drawer>
    </div>
    <Modal className={styles.memoryDialog} open={editing !== undefined} title={editing === 'new' ? t('添加并确认记忆') : t('编辑并确认记忆')} okText={t('确认保存')} cancelText={t('取消')} confirmLoading={busy} okButtonProps={{ disabled: !content.trim() || busy }} onCancel={() => { if (!busy) { retry.current = undefined; setEditing(undefined); setError(''); void query.refetch(); } }} onOk={() => void apply(editing === 'new' ? undefined : editing, 'confirm', content.trim()).catch(() => undefined)}>
      {editing && editing !== 'new' ? <p className={styles.explanation}>{t('保存后生成版本 {version}，本次修改将作为后续回复的参考。', { version: editing.current_version + 1 })}</p> : null}
      <label htmlFor="memory-content">{t('你希望 Pilot 记住的内容')}</label><Input.TextArea id="memory-content" value={content} onChange={event => setContent(event.target.value)} maxLength={2000} showCount autoSize={{ minRows: 4, maxRows: 10 }} disabled={busy} />
      <MemoryBudgetHint content={content} category={category} hasExpiry={Boolean(validUntil)} />
      <div className={styles.metadataFields}>
        <label htmlFor="memory-category">{t('记忆分类')}</label><select id="memory-category" value={category} disabled={busy} onChange={event => setCategory(event.target.value as MemoryCategory)}>{categories.map((value, index) => <option key={value} value={value}>{t(groups[index])}</option>)}</select>
        <label htmlFor="memory-valid-until">{t('有效期截止（本地时间，可选）')}</label><Input id="memory-valid-until" type="datetime-local" value={validUntil} onChange={event => setValidUntil(event.target.value)} disabled={busy} />
        <p className={styles.explanation}>{t('留空表示未指定有效期，不代表永久有效；到期只停止召回，不删除历史。')}</p>
      </div>
      {error && <Alert type="error" message={t(error)} />}
    </Modal>
    <Modal className={styles.memoryDialog} open={historyOpen && !!selected} title={t('已确认的版本记录')} footer={<Button onClick={() => setHistoryOpen(false)}>{t('关闭')}</Button>} onCancel={() => setHistoryOpen(false)}>
      {historyOpen && selected && (history.isLoading || history.isFetching ? <p role="status">{t('正在读取记忆…')}</p>
        : history.isError || history.data?.id !== selected.id || history.data.current_version !== selected.current_version
          ? <Alert type="error" message={t('版本记录读取失败')} />
          : <MemoryTrace memory={history.data} />)}
    </Modal>
  </section>;
}
