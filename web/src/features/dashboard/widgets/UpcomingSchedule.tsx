import { t, useLocale } from '@/i18n';
import dayjs from 'dayjs';
import { Button } from 'antd';
import type { ScheduleEvent } from '@/types/event';
import type { EventCollectionState } from '@/lib/eventCollectionEvidence';
import { EVENT_TYPE_LABELS } from '@/types/event';
import styles from '../dashboard.module.css';

export default function UpcomingSchedule({
  events,
  sourceState,
  onOpenCalendar,
  onOpenEvent,
}: {
  events: ScheduleEvent[];
  sourceState: EventCollectionState;
  onOpenEvent?: (event: ScheduleEvent) => void;
  onOpenCalendar?: () => void;
}) {
  useLocale();
  const upcoming = events
    .filter((e) => e.scheduled_at && dayjs(e.scheduled_at).isAfter(dayjs()))
    .sort((a, b) => dayjs(a.scheduled_at).valueOf() - dayjs(b.scheduled_at).valueOf())
    .slice(0, 5);

  return (
    <div className={styles.card}>
      <div className={styles.sectionHeaderLine}>
        <div className={styles.cardTitle}>{t("近期日程")}</div>
        {onOpenCalendar ? <Button type="link" onClick={onOpenCalendar}>{t("打开日历")}</Button> : null}
      </div>
      {sourceState === 'loading' ? (
        <div className={styles.empty} role="status">{t("正在加载日程")}</div>
      ) : sourceState !== 'ready' ? (
        <div className={styles.empty} role="alert">{t("加载日程失败")}</div>
      ) : upcoming.length === 0 ? (
        <div className={styles.empty}>{t("暂无安排")}</div>
      ) : (
        upcoming.map((e) => {
          const d = dayjs(e.scheduled_at);
          return (
            <button type="button" key={e.id} className={styles.schedItem} onClick={() => onOpenEvent ? onOpenEvent(e) : onOpenCalendar?.()}>
              <time className={`${styles.schedDate} op-tnum`} dateTime={e.scheduled_at}>
                {!d.isSame(dayjs(), 'day') && d.format('M/D ')}{d.format('HH:mm')}
              </time>
              <span className={styles.schedText} data-event={e.event_type}>
                <strong>{e.company_name ?? t("安排")} · {EVENT_TYPE_LABELS[e.event_type]}</strong>
                <small>{[e.duration_minutes > 0 && t('{count} 分钟', { count: e.duration_minutes }), e.location || e.notes].filter(Boolean).join(' · ')}</small>
              </span>
            </button>
          );
        })
      )}
    </div>
  );
}
