import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ApartmentOutlined, BookOutlined, DownOutlined } from '@ant-design/icons';
import { Modal } from 'antd';
import { memoryBranches } from '@/lib/memoryOverview';
import MemoryGraph from '../MemoryGraph';
import profile from '../MemoryProfile.module.css';
import { t, useLocale } from '@/i18n';
import type { MemoryReceipt } from '@/types/chat';
import { listConfirmedMemory, type ConfirmedMemory } from '@/services/confirmedMemory';
import { MemoryCandidateEditor } from './MemoryCandidateAction';
import styles from './MemoryFeedback.module.css';

type Props = {
  sourceKey: string;
  sourceToken?: string;
  receipt: MemoryReceipt;
  disabled?: boolean;
};

function ReplyGraph({ records, count, onClose }: { records: ConfirmedMemory[]; count: number; onClose: () => void }) {
  const [focused, setFocused] = useState<number>();
  const [expanded, setExpanded] = useState<string>();
  const groups = memoryBranches(records, true);
  const branch = groups.find(group => group.index === focused && group.rows.length);
  return <Modal open title={t('本次回复的记忆图谱')} width={1060} footer={null} onCancel={onClose}>
    <p className={profile.explanation}>{t('仅高亮本轮提供给模型、当前仍有效的相同版本。')}</p>
    {count > records.length && <p>{t('有 {count} 条记忆已变化或不可用', { count: count - records.length })}</p>}
    <div className={profile.replyGraph}>
      <MemoryGraph groups={branch ? [branch] : groups} busy={false} filtered focused={branch?.index}
        highlights={new Set(records.map(row => row.id))} onFocusGroup={value => { setExpanded(undefined); setFocused(value); }}
        renderItem={(row, compact) => <button type="button" key={row.id} className={compact ? profile.leaf : profile.node}
          data-state="active" data-highlight="true" aria-pressed={expanded === row.id}
          onClick={() => setExpanded(expanded === row.id ? undefined : row.id)}><span>{row.content}</span></button>} />
      {expanded && <div className={profile.quote}>{records.find(row => row.id === expanded)?.content}</div>}
    </div>
  </Modal>;
}

function CurrentReferences({ receipt, sourceKey, disabled, sourceToken }: Props) {
  const [graph, setGraph] = useState(false);
  const [editing, setEditing] = useState<MemoryReceipt['refs'][number]>();
  const query = useQuery({
    queryKey: ['confirmed-memory'], queryFn: listConfirmedMemory, refetchOnMount: 'always', retry: false,
  });
  const [now, setNow] = useState(Date.now);
  const rows = receipt.refs.map(ref => query.data?.find(item => item.id === ref.id
    && item.current_version === ref.version && item.state === 'active' && item.temporal_status !== 'expired'
    && (!item.metadata?.valid_until || Date.parse(item.metadata.valid_until) > Math.max(now, Date.now()))));
  const deadline = Math.min(...rows.map(item => item?.metadata?.valid_until
    ? Date.parse(item.metadata.valid_until) : Infinity));
  useEffect(() => {
    if (!Number.isFinite(deadline)) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(2_147_483_647, Math.max(0, deadline - Date.now())));
    return () => window.clearTimeout(timer);
  }, [deadline, now]);

  // Never paint cached text while revalidating a historical reference.
  if (query.isError) return <button type="button" onClick={() => void query.refetch()}>{t('记忆读取失败，请刷新重试')}</button>;
  if (query.isFetching || !query.data) return <span role="status">{t('正在读取记忆…')}</span>;
  const visible = rows.filter((row): row is ConfirmedMemory => !!row);
  return <>
    {visible.length > 0 && <button className={styles.graphLink} type="button"
      onClick={() => { setGraph(true); void query.refetch(); }}><ApartmentOutlined /> {t('在图谱中查看')}</button>}
    {graph && visible.length > 0 && <ReplyGraph records={visible} count={rows.length} onClose={() => setGraph(false)} />}
    <ul>{receipt.refs.map((ref, index) => {
      const item = rows[index];
      return <li key={ref.id}>
        {item ? <>
          <span>{item.content}</span>
          <button type="button" disabled={disabled} onClick={() => setEditing(ref)}>{t('更正记忆')}</button>
        </> : <span>{t('原记忆已更新、撤回、删除或到期')}</span>}
      </li>;
    })}</ul>
    {editing && rows.some(row => row?.id === editing.id) && <MemoryCandidateEditor
      open sourceKey={sourceKey} sourceToken={sourceToken} memoryId={editing.id} expectedVersion={editing.version}
      onClose={() => setEditing(undefined)} />}
  </>;
}

export default function MemoryFeedback(props: Props) {
  useLocale();
  const [open, setOpen] = useState(false);
  const { receipt } = props;
  const count = receipt.refs.length;
  if (receipt.opted_out || receipt.unavailable) return <div className={styles.feedback}>
    {t(receipt.opted_out ? '本轮已跳过已保存的记忆' : '本轮无法读取记忆，未带入')}
  </div>;
  return <div className={styles.feedback}>
    <button className={styles.toggle} type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      <BookOutlined /> {count ? t('已向 Pilot 提供 {count} 条记忆', { count }) : t('本次未带入记忆')}
      <DownOutlined aria-hidden />
    </button>
    {open && <div className={styles.details}>
      {count > 0 && <>
        <span>{t('以下记忆已随本次请求提供给模型，回复可能只参考其中一部分。')}</span>
        <CurrentReferences key={props.sourceKey} {...props} />
      </>}
      {receipt.budget_omitted > 0 && <div>{t('因上下文长度限制，省略 {count} 条记忆。', { count: receipt.budget_omitted })}</div>}
      {receipt.irrelevant > 0 && <div>{t('另有 {count} 条与本次问题关联较弱，已跳过。', { count: receipt.irrelevant })}</div>}
    </div>}
  </div>;
}
