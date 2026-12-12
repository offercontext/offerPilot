import dayjs from 'dayjs';
import { t } from '@/i18n';
import type { Application } from '@/types/application';
import type { ScheduleEvent } from '@/types/event';
import { EVENT_TYPE_LABELS } from '@/types/event';
export function nextApplicationSchedule(applicationId: number, events: ScheduleEvent[], now = Date.now()) {
  return events.filter((event) => event.application_id === applicationId
    && !['done', 'completed', 'cancelled', 'deleted', 'soft_deleted'].includes(event.status)
    && dayjs(event.scheduled_at).isValid()
    && dayjs(event.scheduled_at).valueOf() + Math.max(event.duration_minutes || 0, 0) * 60_000 >= now)
    .sort((a, b) => dayjs(a.scheduled_at).valueOf() - dayjs(b.scheduled_at).valueOf())[0];
}
export function scheduleLabel(event: ScheduleEvent) {
  const date = dayjs(event.scheduled_at);
  const prefix = date.isSame(dayjs(), 'day') ? t("今天") : date.isSame(dayjs().add(1, 'day'), 'day') ? t("明天") : date.format('MM/DD');
  return `${prefix} ${date.format('HH:mm')} · ${EVENT_TYPE_LABELS[event.event_type]}`;
}
export function applicationScheduleLabel(app: Application, event?: ScheduleEvent) {
  if (app.status === 'closed') return app.closed_reason || t("已结束");
  if (event) return scheduleLabel(event);
  return app.status === 'pending' ? t("待完善材料") : t("待安排");
}
