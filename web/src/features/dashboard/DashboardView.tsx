import { BellOutlined, ClockCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { EVENT_TYPE_LABELS } from '@/types/event';
import { pipelineActionId } from '@/lib/pipelineInsights';
import { t, useLocale, getLocale } from '@/i18n';
import TodayInboxSummary from './TodayInboxSummary';
import { useReminderCandidates } from '@/lib/useReminderCandidates';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Empty } from 'antd';
import dayjs from 'dayjs';
import { getApplicationMaterialKit } from '@/services/materialKits';
import {
  summarizePipelineHealth,
  type ActionCommand,
  type PipelineInsight,
} from '@/lib/pipelineInsights';
import { deriveActionHints } from '@/lib/actionHints';
import { deriveMissionControl } from '@/lib/missionControl';
import { computeKpis, computeFunnel, computeMomentum } from '@/lib/insights';
import type { ViewMode } from '@/layout/navigation';
import type { MaterialKitViewModel } from '@/types/materialKit';
import type { MissionMetricKind } from '@/lib/missionControl';
import ActionDetailDrawer from '@/features/pipeline/ActionDetailDrawer';
import KpiCards from './widgets/KpiCards';
import ConversionFunnel from './widgets/ConversionFunnel';
import MomentumChart from './widgets/MomentumChart';
import UpcomingSchedule from './widgets/UpcomingSchedule';
import WeeklyMissionPanel from './widgets/WeeklyMissionPanel';
import styles from './dashboard.module.css';
import OnboardingChecklist from '@/features/onboarding/OnboardingChecklist';
import type { OnboardingAction } from '@/features/onboarding/actionRouting';
import {
  getOnboarding,
  ONBOARDING_QUERY_KEY,
  setOnboardingForceOpen,
  shouldShowOnboarding,
} from '@/services/onboarding';
import { deriveTodayWorkspace, deriveWeeklyCompletedHighlight } from './todayWorkspace';
import type { Application } from '@/types/application';
import type { ScheduleEvent } from '@/types/event';
import type { EventCollectionEvidence } from '@/lib/eventCollectionEvidence';
import type { Offer } from '@/types/offer';
import type { PracticeStats } from '@/types/question';

type DetailAction = ActionCommand & { id?: string };
type DetailInsight = PipelineInsight & {
  primaryAction: DetailAction;
  secondaryActions?: DetailAction[];
};

const getActionId = pipelineActionId;
const StrategyReview = lazy(() => import('../strategyReview/StrategyReview'));

function findInsightAction(item: PipelineInsight, actionId: string): DetailAction {
  const detail = item as DetailInsight;
  const actions = [detail.primaryAction, ...(detail.secondaryActions ?? [])];
  return (
    actions.find((action, index) => getActionId(item, action, index === 0 ? 'primary' : 'secondary') === actionId) ??
    detail.primaryAction
  );
}

interface Props {
  pageAction?: React.ReactNode;
  onOpenEvent?: (event: ScheduleEvent) => void;
  applications: Application[];
  eventEvidence: EventCollectionEvidence;
  offers: Offer[];
  practiceStats?: PracticeStats;
  dataState?: {
    offersLoading?: boolean;
    offersError?: boolean;
    practiceLoading?: boolean;
    practiceError?: boolean;
  };
  onNavigate: (v: ViewMode) => void;
  onOpenDetailById: (id: number) => void;
  onOpenReviewReminder?: (item: PipelineInsight, action: ActionCommand, isCurrent: () => boolean) => void;
  onAddApplication: () => void;
  onOnboardingAction: (action: OnboardingAction) => void;
}

const NO_EVENTS: ScheduleEvent[] = [];

export default function DashboardView({
  pageAction, onOpenEvent,
  applications: apps,
  eventEvidence,
  offers,
  practiceStats,
  dataState,
  onNavigate,
  onOpenDetailById,
  onOpenReviewReminder,
  onAddApplication,
  onOnboardingAction,
}: Props) {
  useLocale();
  const queryClient = useQueryClient();
  const [analytics, setAnalytics] = useState(false);
  const [now, setNow] = useState(() => dayjs());
  const [selectedInsightId, setSelectedInsightId] = useState<string | null>(null);
  const reviewIntent = useRef(0);
  const selectInsight = (id: string | null) => {
    reviewIntent.current += 1;
    setSelectedInsightId(id);
  };

  useEffect(() => {
    const id = window.setInterval(() => setNow(dayjs()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const onboardingQ = useQuery({
    queryKey: ONBOARDING_QUERY_KEY,
    queryFn: getOnboarding,
    retry: false,
  });
  const collapseOnboarding = useMutation({
    mutationFn: () => setOnboardingForceOpen(false),
    onSuccess: (status) => queryClient.setQueryData(ONBOARDING_QUERY_KEY, status),
  });
  const activeApplications = useMemo(
    () => apps.filter((app) => ['pending', 'applied', 'written_test', 'interview', 'offer'].includes(app.status)),
    [apps],
  );
  const activeApplicationIds = useMemo(() => activeApplications.slice(0, 8).map((app) => app.id), [activeApplications]);

  const materialKitsQ = useQuery({
    queryKey: ['mission-control', 'material-kits', activeApplicationIds],
    queryFn: async () => {
      const kits = await Promise.all(activeApplicationIds.map((id) => getApplicationMaterialKit(id)));
      return kits.filter((kit): kit is MaterialKitViewModel => Boolean(kit));
    },
    enabled: activeApplicationIds.length > 0,
    retry: false,
  });
  const hasPartialMaterialKitCoverage = activeApplications.length > activeApplicationIds.length;
  const missionMaterialKits = hasPartialMaterialKitCoverage ? undefined : materialKitsQ.data;

  const kpis = useMemo(() => computeKpis(apps, now), [apps, now]);
  const funnel = useMemo(() => computeFunnel(apps), [apps, getLocale()]);
  const momentum = useMemo(() => computeMomentum(apps, 4, now), [apps, now, getLocale()]);
  const reminderCandidatesQ = useReminderCandidates();
  const { state: eventCollectionState, events: completeEvents } = eventEvidence;
  const events = completeEvents ?? NO_EVENTS;
  const insights = useMemo(
    () => deriveActionHints({ apps, events: completeEvents, offers, practiceStats, reminderCandidates: reminderCandidatesQ.isError ? [] : reminderCandidatesQ.data, now }),
    [apps, completeEvents, offers, practiceStats, reminderCandidatesQ.data, reminderCandidatesQ.isError, now, getLocale()],
  );
  const health = useMemo(() => summarizePipelineHealth(apps, insights, undefined, now), [apps, insights, now]);
  const mission = useMemo(
    () =>
      deriveMissionControl({
        apps,
        events,
        offers,
        materialKits: missionMaterialKits,
        practiceStats,
        insights,
        healthLabel: health.label,
        now,
      }),
    [apps, events, offers, missionMaterialKits, practiceStats, insights, health.label, now, getLocale()],
  );
  const missionUnavailableKinds = useMemo(() => {
    const kinds: MissionMetricKind[] = [];
    if (eventCollectionState !== 'ready') kinds.push('interviews');
    if (dataState?.offersLoading || dataState?.offersError) kinds.push('offers');
    if (dataState?.practiceLoading || dataState?.practiceError) kinds.push('practice');
    if (hasPartialMaterialKitCoverage || materialKitsQ.isLoading || materialKitsQ.isError) kinds.push('materials');
    return kinds;
  }, [eventCollectionState, hasPartialMaterialKitCoverage, materialKitsQ.isError, materialKitsQ.isLoading, dataState?.offersError, dataState?.offersLoading, dataState?.practiceError, dataState?.practiceLoading]);

  const todayWorkspace = useMemo(
    () => deriveTodayWorkspace({
      actions: mission.actions,
      events: events.filter(event => !['done', 'completed', 'cancelled', 'deleted', 'soft_deleted'].includes(event.status)),
      now,
    }),
    [events, mission.actions, now],
  );
  const completedHighlight = useMemo(
    () => deriveWeeklyCompletedHighlight({ applications: apps, offers, now }),
    [apps, offers, now, getLocale()],
  );
  const selectedInsight = useMemo(
    () => insights.find((item) => item.id === selectedInsightId) ?? null,
    [insights, selectedInsightId],
  );

  useEffect(() => {
    if (selectedInsightId && !selectedInsight) {
      selectInsight(null);
    }
  }, [selectedInsight, selectedInsightId]);

  const handleAction = (item: PipelineInsight) => {
    selectInsight(item.id);
  };

  const runInsightAction = (item: PipelineInsight, actionId: string) => {
    const action = findInsightAction(item, actionId);
    const appId = action.appId ?? item.appId;

    if (action.target === 'interview_review') {
      const intent = ++reviewIntent.current;
      onOpenReviewReminder?.(item, action, () => intent === reviewIntent.current);
      return;
    }
    selectInsight(null);
    if (action.target === 'board' && appId) {
      onOpenDetailById(appId);
      return;
    }
    onNavigate(action.target);
  };

  const onboarding = onboardingQ.isError ? (
    <Alert
      type="warning"
      showIcon
      message={t("新手引导暂时加载失败")}
      action={<Button onClick={() => onboardingQ.refetch()}>{t("重试")}</Button>}
      style={{ marginBottom: 16 }}
    />
  ) : onboardingQ.data && shouldShowOnboarding(onboardingQ.data) ? (
    <div style={{ marginBottom: 16 }}>
      <OnboardingChecklist
        status={onboardingQ.data}
        collapsing={collapseOnboarding.isPending}
        onCollapse={() => collapseOnboarding.mutate()}
        onAction={onOnboardingAction}
      />
      {collapseOnboarding.isError && <Alert type="warning" showIcon message={t("未能收起引导，请重试。")} />}
    </div>
  ) : null;

  if (apps.length === 0) {
    return (
      <div className={styles.grid}>
        {onboarding}
        <TodayInboxSummary onOpen={() => onNavigate('reminders')} />
        {(!onboardingQ.data || !shouldShowOnboarding(onboardingQ.data)) && <div className={styles.card} style={{ textAlign: 'center', padding: 48 }}>
          <div style={{ color: 'var(--op-ink)', fontSize: 18, fontWeight: 700, marginBottom: 8 }}>
            {t("从第一条投递开始建立求职节奏")}</div>
          <div style={{ color: 'var(--op-muted)', marginBottom: 16 }}>
            {t("添加投递后，OfferPilot 会自动生成跟进提醒、面试准备和 Offer 截止期行动。")}</div>
          <Button icon={<PlusOutlined />} type="primary" onClick={onAddApplication}>
            {t("添加第一个投递")}</Button>
        </div>}
      </div>
    );
  }

  if (selectedInsight) {
    return (
      <ActionDetailDrawer
        insight={selectedInsight}
        open={!!selectedInsight}
        onClose={() => selectInsight(null)}
        onRunAction={runInsightAction}
      />
    );
  }

  const primary = todayWorkspace.primaryAction;
  const nextEvent = todayWorkspace.upcomingEvents.find(event => event.id === (primary?.eventId ?? primary?.candidate?.event_id));
  const nextJob = nextEvent && apps.find(app => app.id === nextEvent.application_id);
  const time = nextEvent && dayjs(nextEvent.scheduled_at);
  const todayCount = todayWorkspace.upcomingEvents.filter(event => dayjs(event.scheduled_at).isSame(now, 'day')).length;
  return (
    <div className={styles.grid}>
      <header className="op-page-heading">
        <div>
          <h1>{analytics ? t('数据分析') : now.format(t('M 月 D 日，dddd'))}</h1>
          <small>{analytics ? now.format('YYYY/MM/DD HH:mm') : eventCollectionState === 'ready' ? t('今天还有 {count} 项安排', { count: todayCount }) : t('今日概览')}</small>
        </div>
        <div className={styles.headerActions}>
          <Button onClick={() => setAnalytics(!analytics)}>{analytics ? t('今日概览') : t('数据分析')}</Button>
          {analytics ? <Button onClick={() => onNavigate('applications-list')}>{t('打开投递列表')}</Button> : pageAction}
        </div>
      </header>
      {analytics ? (
      <div className={styles.analyticsBody}>
        <Suspense fallback={<div role="status">{t('正在整理复盘依据…')}</div>}>
          <StrategyReview apps={apps} openJob={onOpenDetailById} />
        </Suspense>
        <div className={styles.boardSummary}>
          <h2>{t('看板概览')}</h2>
          <span>{t('包含全部岗位，不受上方复盘筛选影响。')}</span>
        </div>
        <KpiCards kpis={kpis} />
        <div className={styles.row2b}>
          <ConversionFunnel stages={funnel} />
          <MomentumChart buckets={momentum} />
        </div>
      </div>
      ) : <>
      {onboarding}
      {reminderCandidatesQ.isError && <Alert type="warning" showIcon message={t('提醒暂时无法读取，请重试。')} action={<Button onClick={() => void reminderCandidatesQ.refetch()}>{t('重试')}</Button>} />}
      <div className={styles.day}>
      <div className={styles.stack}>
      <section className={styles.todayPrimary} aria-label={t("当前最重要的行动")}>
        {nextEvent && time && primary ? (
          <>
            <div className={styles.focus}>
              <div>
                <span className={styles.next}><ClockCircleOutlined /> {t('下一场')} · {EVENT_TYPE_LABELS[nextEvent.event_type]}</span>
                <h2 id="today-primary-title">{nextEvent.company_name || primary.title}</h2>
                <span>{nextEvent.position_name || nextEvent.location}</span>
              </div>
              <time dateTime={nextEvent.scheduled_at}>
                {time.format('HH:mm')}
                <small>{time.isSame(now, 'day') ? t('今天') : time.format('M/D')}{nextEvent.duration_minutes > 0 && <> · {t('{count} 分钟', { count: nextEvent.duration_minutes })}</>}</small>
              </time>
            </div>
            <div className={styles.nextAction}>
              <span><BellOutlined /> {nextEvent.notes || nextJob?.notes || nextEvent.location || primary.reason}</span>
              <Button size="large" type="primary" onClick={() => onOpenEvent ? onOpenEvent(nextEvent) : handleAction(primary)}>
                {primary.primaryAction.label}
              </Button>
            </div>
          </>
        ) : todayWorkspace.primaryAction ? (
          <div className={styles.todayPrimaryContent}>
            <div>
              <h2 id="today-primary-title" className={styles.todayPrimaryTitle}>{todayWorkspace.primaryAction.title}</h2>
              <p className={styles.todayPrimaryReason}>{todayWorkspace.primaryAction.reason}</p>
            </div>
            <Button size="large" onClick={() => handleAction(todayWorkspace.primaryAction!)}>
              {todayWorkspace.primaryAction.primaryAction.label}
            </Button>
          </div>
        ) : completedHighlight ? (
          <div className={styles.todayPrimaryContent}>
            <div>
              <h2 id="today-primary-title" className={styles.todayPrimaryTitle}>{completedHighlight.title}</h2>
              <p className={styles.todayPrimaryReason}>{completedHighlight.detail}</p>
            </div>
          </div>
        ) : reminderCandidatesQ.isPending ? <p role="status">{t('正在读取提醒')}</p>
          : reminderCandidatesQ.isError ? <p>{t('提醒状态待确认')}</p> : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("今天没有需要立即处理的行动。")} />
        )}
      </section>

      <TodayInboxSummary onOpen={() => onNavigate('reminders')} />
      <section className={styles.todaySecondary} aria-labelledby="today-secondary-title">
        <div className={styles.sectionHeaderLine}>
          <h2 id="today-secondary-title" className={styles.sectionHeading}>{t("今日其他待办")}</h2>
          <Button type="link" onClick={() => onNavigate('reminders')}>{t("查看全部")}</Button>
        </div>
        {todayWorkspace.otherActions.length ? (
          <div className={styles.todaySecondaryList}>
            {todayWorkspace.otherActions.map((item) => (
              <button key={item.id} type="button" className={styles.todaySecondaryRow} onClick={() => handleAction(item)}>
                <span><strong>{item.title}</strong><small>{item.reason}</small></span>
                <span>{item.primaryAction.label}</span>
              </button>
            ))}
          </div>
        ) : <div className={styles.empty}>{t("暂无其他待办")}</div>}
      </section>

      </div>
      <div className={styles.stack}>
        <section aria-label={t("未来 7 天日程")}>
          <UpcomingSchedule onOpenEvent={onOpenEvent} events={todayWorkspace.upcomingEvents} sourceState={eventCollectionState} onOpenCalendar={() => onNavigate('calendar')} />
        </section>
        <section aria-label={t("本周进度")}>
          <WeeklyMissionPanel metrics={mission.metrics} unavailableKinds={missionUnavailableKinds} onNavigate={onNavigate} />
        </section>
      </div>
      </div>

      </>}
    </div>
  );
}
