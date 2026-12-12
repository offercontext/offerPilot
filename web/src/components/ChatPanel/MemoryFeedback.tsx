import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BookOutlined, DownOutlined } from '@ant-design/icons';
import { t, useLocale } from '@/i18n';
import type { MemoryReceipt } from '@/types/chat';
import { listConfirmedMemory } from '@/services/confirmedMemory';
import { MemoryCandidateEditor } from './MemoryCandidateAction';
import styles from './MemoryFeedback.module.css';

type Props = {
  sourceKey: string;
  receipt: MemoryReceipt;
  disabled?: boolean;
};

function CurrentReferences({ receipt, sourceKey, disabled }: Props) {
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
  return <>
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
      open sourceKey={sourceKey} memoryId={editing.id} expectedVersion={editing.version}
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
        <CurrentReferences {...props} />
      </>}
      {receipt.budget_omitted > 0 && <div>{t('因上下文长度限制，省略 {count} 条记忆。', { count: receipt.budget_omitted })}</div>}
      {receipt.irrelevant > 0 && <div>{t('另有 {count} 条与本次问题关联较弱，已跳过。', { count: receipt.irrelevant })}</div>}
    </div>}
  </div>;
}
