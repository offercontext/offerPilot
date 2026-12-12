import { RightOutlined } from '@ant-design/icons';
import { t } from '@/i18n';
import { type Review, memoryBranches, memoryGroup, groups } from '@/lib/memoryOverview';
import type { ConfirmedMemory } from '@/services/confirmedMemory';
import { expiryLabel } from './MemoryTrace';
import styles from './MemoryProfile.module.css';

export function MemorySummary({ items, onSelect }: {
  items: ConfirmedMemory[];
  onSelect: (item: ConfirmedMemory) => void;
}) {
  const sorted = [...items].sort((a, b) => (b.confirmed_at ?? '').localeCompare(a.confirmed_at ?? ''));
  return <>
    <p className={styles.explanation}>{t('按分组展示最近确认的可用记忆，每组最多两条。')}</p>
    {memoryBranches(sorted, false).map(group => <section className={styles.summary} key={group.index}>
      <h3>{group.name} <small>{group.rows.length}</small></h3>
      {group.rows.slice(0, 2).map(row => <button key={row.id} type="button" onClick={() => onSelect(row)}>
        <span>{row.content}</span><RightOutlined aria-hidden />
      </button>)}
    </section>)}
  </>;
}

export function MemoryReview({ reviews, onSelect, onSnooze, onWithdraw, onEdit, busy }: {
  reviews: Review[];
  onSelect: (row: ConfirmedMemory) => void;
  onSnooze: (key: string) => void;
  onWithdraw: (row: ConfirmedMemory) => void;
  onEdit: (row: ConfirmedMemory) => void;
  busy: boolean;
}) {
  return <>
    <p className={styles.explanation}>{t('按内容和有效期提示，可能有误。暂不处理只在本页隐藏建议。')}</p>
    {!reviews.length && <p role="status">{t('当前没有待整理的记忆')}</p>}
    {reviews.map(({ key, rows, kind }) => <section className={styles.review} key={key}>
      <h3>{kind === 'similar' ? t('表述可能重复') : kind === 'conflict' ? t('目标或偏好可能有变化')
        : kind === 'expired' ? t('已到期，不再召回') : t('将在 7 天内到期')}</h3>
      {rows.map(row => <div key={row.id}>
        <small>{t(groups[memoryGroup(row)])}{row.metadata?.valid_until && ' · ' + expiryLabel(row.metadata.valid_until)}</small>
        <button type="button" className={styles.openRow} onClick={() => onSelect(row)}>
          <span>{row.content}</span><RightOutlined aria-hidden />
        </button>
        <button type="button" className={styles.textLink} disabled={busy} onClick={() => onEdit(row)}>{t('编辑这条记忆')}</button>
        <button type="button" className={styles.textLink} disabled={busy} onClick={() => onWithdraw(row)}>{t('撤回这条记忆')}</button>
      </div>)}
      <button className={styles.later} type="button" onClick={() => onSnooze(key)}>{t('本次略过')}</button>
    </section>)}
  </>;
}
