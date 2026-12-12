import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { HistoryOutlined, MessageOutlined } from '@ant-design/icons';
import { getLocale, t } from '@/i18n';
import type { ConfirmedMemory, MemorySource, MemoryUsage } from '@/services/confirmedMemory';
import { getConversation } from '@/services/chat';
import { groups, categories } from '@/lib/memoryOverview';
import styles from './MemoryProfile.module.css';

function changedText(text: string, previous?: string) {
  if (!previous || text === previous) return text;
  let start = 0, suffix = 0;
  while (start < Math.min(text.length, previous.length) && text[start] === previous[start]) start++;
  while (suffix < Math.min(text.length, previous.length) - start && text[text.length - suffix - 1] === previous[previous.length - suffix - 1]) suffix++;
  return <>{text.slice(0, start)}<mark>{text.slice(start, suffix ? -suffix : undefined)}</mark>{suffix ? text.slice(-suffix) : ''}</>;
}

export function expiryLabel(value: string | null | undefined): string {
  return value ? new Date(value).toLocaleString(getLocale()) : t('未指定有效期');
}

// SQLite chat timestamps without a timezone are UTC. A reused integer ID must
// never be enough to display a different message after deletion or restore.
function messageTime(value: string) {
  return Date.parse(/(?:Z|[+-]\d\d:\d\d)$/i.test(value) ? value : value + 'Z');
}

function MessagePreview({ reference, memoryId }: { reference: MemorySource | MemoryUsage; memoryId: string }) {
  const [open, setOpen] = useState(false);
  const role = 'role' in reference ? reference.role : 'assistant';
  const message = useQuery({
    queryKey: ['confirmed-memory-history', memoryId, 'message', reference],
    enabled: open, retry: false, gcTime: 0,
    queryFn: async () => {
      const messages = await getConversation(reference.conversation_id);
      const match = messages.find(row => row.id === reference.message_id && row.conversation_id === reference.conversation_id
        && row.role === role && messageTime(row.created_at) === messageTime(reference.created_at));
      if (!match?.content || !reference.token || reference.token !== match.memory_source_token) return null;
      if ('version' in reference && !match.memory_receipt?.refs.some(ref => ref.id === memoryId && ref.version === reference.version)) return null;
      return match.content;
    },
  });
  return <>
    <button className={styles.textLink} type="button" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      {open ? t('收起消息') : role === 'user' ? t('查看原消息') : t('查看当时的回复')}
    </button>
    {open && (message.isFetching ? <p role="status">{t('正在读取消息…')}</p>
      : message.isError || !message.data ? <p>{t('消息已不可用，或对话读取失败。')}</p>
        : <blockquote className={styles.quote}>{message.data}</blockquote>)}
  </>;
}

export default function MemoryTrace({ memory }: { memory: ConfirmedMemory }) {
  const versions = [...(memory.versions ?? [])].reverse();
  return <div className={styles.trace}>
    <h3><MessageOutlined /> {t('近期提供给 Pilot 的记录')}</h3>
    {memory.recent_usage?.length ? <>
      <p className={styles.explanation}>{t('最多显示最近 10 次。提供给模型不代表回复一定采用。')}</p>
      {memory.recent_usage.map(ref => <div key={ref.message_id} className={styles.usage}>
        <span>{new Date(ref.created_at).toLocaleString(getLocale())} · {t('版本 {version}', { version: ref.version })}</span>
        <MessagePreview reference={ref} memoryId={memory.id} />
      </div>)}
    </> : <p className={styles.explanation}>{t('暂无可追溯的回复记录')}</p>}
    <h3><HistoryOutlined /> {t('确认时间线')}</h3>
    {versions.map((version, i) => <div key={version.version} className={styles.version}>
      <strong>{t('版本 {version}', { version: version.version })}</strong>
      <time>{new Date(version.confirmed_at).toLocaleString(getLocale())}</time>
      <p className={styles.body}>{changedText(version.content, versions[i + 1]?.content)}</p>
      <p>{t(groups[categories.indexOf(version.metadata?.category ?? 'unclassified')])} · {expiryLabel(version.metadata?.valid_until)}</p>
      {version.source ? <>
        <span>{version.source.role === 'user' ? t('从对话确认') : t('从回复更正')}</span>{' · '}
        <MessagePreview reference={version.source} memoryId={memory.id} />
      </> : <span>{t('用户确认，未关联可用消息')}</span>}
    </div>)}
  </div>;
}
