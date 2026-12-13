import { appliedThisWeek } from '@/lib/applicationTime';
import { t } from '@/i18n';
import dayjs, { type ConfigType } from 'dayjs';

interface TodayAction {
  id: string;
}

interface TodayEvent {
  id: number;
  scheduled_at: string;
}

interface CompletedApplication {
  id: number;
  company_name: string;
  position_name: string;
  first_applied_at?: string | null;
}

interface CompletedOffer {
  id: number;
  company_name: string;
  position_name: string;
  created_at: string;
}

export function deriveWeeklyCompletedHighlight({
  applications,
  offers,
  now,
}: {
  applications: readonly CompletedApplication[];
  offers: readonly CompletedOffer[];
  now: ConfigType;
}) {
  const current = dayjs(now);
  const weekStart = current.locale('en').startOf('week');
  const inCurrentWeek = (value?: string) => {
    if (!value) return false;
    const timestamp = dayjs(value);
    return timestamp.isValid()
      && (timestamp.isAfter(weekStart) || timestamp.isSame(weekStart))
      && !timestamp.isAfter(current);
  };
  const latestOffer = offers
    .filter((offer) => inCurrentWeek(offer.created_at))
    .sort((left, right) => dayjs(right.created_at).valueOf() - dayjs(left.created_at).valueOf())[0];
  if (latestOffer) {
    return {
      kind: 'offer' as const,
      id: latestOffer.id,
      title: t("本周已完成：收到{value0} Offer", { value0: latestOffer.company_name }),
      detail: t("{value0} · 已记录 Offer", { value0: latestOffer.position_name }),
    };
  }

  const latestApplication = appliedThisWeek(applications, current)
    .sort((left, right) => right.at.valueOf() - left.at.valueOf())[0]?.job;
  return latestApplication ? {
    kind: 'application' as const,
    id: latestApplication.id,
    title: t("本周标记已投递：{value0}", { value0: latestApplication.company_name }),
    detail: latestApplication.position_name,
  } : null;
}

export function deriveTodayWorkspace<TAction extends TodayAction, TEvent extends TodayEvent>({
  actions,
  events,
  now,
}: {
  actions: readonly TAction[];
  events: readonly TEvent[];
  now: ConfigType;
}) {
  const current = dayjs(now);
  const windowEnd = current.add(7, 'day');
  const upcomingEvents = events
    .filter((event) => {
      const scheduled = dayjs(event.scheduled_at);
      return scheduled.isValid() && scheduled.isAfter(current) && !scheduled.isAfter(windowEnd);
    })
    .sort((left, right) => dayjs(left.scheduled_at).valueOf() - dayjs(right.scheduled_at).valueOf());

  return {
    primaryAction: actions[0] ?? null,
    otherActions: actions.slice(1, 4),
    upcomingEvents,
  };
}
