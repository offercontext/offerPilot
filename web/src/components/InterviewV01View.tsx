import { t, useLocale, getLocale } from '@/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Empty, List, Space, Spin, Tabs, Tag, Typography } from 'antd';
import { SoundOutlined } from '@ant-design/icons';
import { listInterviews } from '@/services/interviews';
import type { InterviewIndexItem } from '@/types/interviewIndex';
import { normalizeInterviewIndexItem } from '@/features/interviewEvents/interviewIndexContract';
import {
  compareInterviewEventCards,
  projectInterviewEventCard,
  type InterviewEventCardModel,
} from '@/features/interviewEvents/interviewEventCard';
import type { TaskLaunchRequest } from '@/features/coreTaskSurface/contracts';
import type { Application } from '@/types/application';
import type { ScheduleEvent } from '@/types/event';
import type { Resume } from '@/types/resume';
import type { PracticeStats } from '@/types/question';
import InterviewPracticeHome, { type InterviewPracticeHomeFocus, type InterviewPracticeMode } from './InterviewPracticeHome';
import styles from './InterviewV01View.module.css';

const { Paragraph, Title } = Typography;

type InterviewTabKey = 'upcoming' | 'completed';
type TaskLauncher = (request: TaskLaunchRequest) => unknown;

export interface InterviewV01ViewProps {
  onOpenApplication?: (applicationId: number) => void;
  /** Canonical task launcher supplied by the single workspace controller. */
  onOpenTask?: TaskLauncher;
  /** Explicit alias used by controller hosts that name the boundary launch. */
  onLaunchTask?: TaskLauncher;
  /** Transitional exact preparation adapter; it must already target the canonical owner. */
  onOpenPreparation?: (applicationId: number, eventId: number) => void;
  onOpenEventEditor?: (applicationId: number, eventId: number) => void;
  onOpenStandalonePractice?: () => void;
  onOpenFreePractice?: (mode?: InterviewPracticeMode) => void;
  onOpenReadinessPractice?: (focus: InterviewPracticeHomeFocus) => void;
  onOpenQuestionPractice?: () => void;
  practiceStats?: PracticeStats;
  practiceLoading?: boolean;
  practiceError?: boolean;
  /** Navigation-only story library entry; event cards never pass a note id. */
  onOpenStoryLibrary?: (reviewNoteId?: number) => void;
  onOpenVoiceCoachingGrowth?: () => void;
  /** Increases when the root workspace asks the interview page to focus practice. */
  practiceRequestToken?: number;
  /** Retained as read-only composition inputs for hosts that already load them. */
  applications?: Application[];
  events?: ScheduleEvent[];
  eventsLoading?: boolean;
  eventsError?: boolean;
  onRetryEvents?: () => void;
  resumes?: Resume[];
}

type InterviewListProps = {
  cards: readonly InterviewEventCardModel[];
  bucket: 'upcoming' | 'completed';
  loading: boolean;
  error: boolean;
  onOpenApplication?: (applicationId: number) => void;
  onOpenTask?: TaskLauncher;
  onLaunchTask?: TaskLauncher;
  onOpenPreparation?: (applicationId: number, eventId: number) => void;
  onOpenEventEditor?: (applicationId: number, eventId: number) => void;
  onRetryEvents?: () => void;
};

const PRIMARY_LABELS: Readonly<Partial<Record<InterviewEventCardModel['primaryAction'], string>>> = Object.freeze({
  get prepare() { return t("准备面试"); },
  get enter_preparation() { return t("进入面试准备"); },
  get record_review() { return t("记录复盘"); },
  get view_review() { return t("查看复盘"); },
  get update_status() { return t("更新事件状态"); },
});

const LIFECYCLE_LABELS: Readonly<Record<InterviewEventCardModel['lifecycle'], string>> = Object.freeze({
  get scheduled() { return t("待进行"); },
  get in_progress() { return t("进行中"); },
  get completed() { return t("已完成"); },
  get cancelled() { return t("已取消"); },
  get unknown() { return t("状态待确认"); },
});

const BUCKET_LABELS: Readonly<Record<InterviewEventCardModel['bucket'], string>> = Object.freeze({
  get upcoming() { return t("即将进行"); },
  get completed() { return t("已完成"); },
  get cancelled() { return t("已取消"); },
  get needs_status_update() { return t("状态待更新"); },
  get unavailable() { return t("暂不可用"); },
});

function eventSourceMap(events: readonly ScheduleEvent[] | undefined): {
  readonly values: ReadonlyMap<number, ScheduleEvent | null>;
  readonly unavailable: boolean;
} {
  const byId = new Map<number, ScheduleEvent | null>();
  let unavailable = false;
  try {
    for (const event of events ?? []) {
      try {
        const eventId = event.id;
        if (typeof eventId === 'number' && Number.isSafeInteger(eventId) && eventId > 0) {
          if (byId.has(eventId)) byId.set(eventId, null);
          else byId.set(eventId, event);
        } else unavailable = true;
      } catch {
        unavailable = true;
      }
    }
  } catch {
    unavailable = true;
  }
  return { values: byId, unavailable };
}

/**
 * Projects and orders the read-only interview index in one place. Duplicate
 * application/event identities are collapsed after the central card
 * projector has selected the deterministic representation.
 */
export function projectInterviewEventCards(
  items: readonly InterviewIndexItem[],
  now = Date.now(),
  events?: readonly ScheduleEvent[],
): readonly InterviewEventCardModel[] {
  const sources = eventSourceMap(events);
  const projected: InterviewEventCardModel[] = [];
  let length = 0;
  try {
    length = items.length;
  } catch {
    return Object.freeze(projected);
  }
  for (let index = 0; index < length; index += 1) {
    try {
      if (!(index in items)) continue;
      const item = items[index];
      let source: ScheduleEvent | null | undefined;
      try {
        source = sources.unavailable
          ? null
          : sources.values.has(item.event_id)
            ? sources.values.get(item.event_id)
            : events === undefined
              ? undefined
              : null;
      } catch {
        source = null;
      }
      const normalized = normalizeInterviewIndexItem(item, source);
      // Collection rows without a trustworthy identity cannot be rendered or
      // focused safely. Keep the single-row projector fail-closed for direct
      // diagnostics, but never synthesize an application/event identity (0)
      // inside the canonical list.
      if (normalized.application_id === null || normalized.event_id === null) continue;
      projected.push(projectInterviewEventCard(normalized, now));
    } catch {
      // One hostile row must not hide other valid Event cards or escape the
      // read-only projection boundary.
    }
  }
  projected.sort(compareInterviewEventCards);
  const seen = new Set<string>();
  const unique = projected.filter((card) => {
    const identity = `${card.applicationId}:${card.eventId}`;
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
  return Object.freeze(unique);
}

function formatCardTime(card: InterviewEventCardModel): string {
  return Number.isFinite(card.scheduledAtTimestamp)
    ? new Intl.DateTimeFormat(getLocale(), { month: 'short', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(card.scheduledAtTimestamp)
    : t("时间待确认");
}

function taskRequestFor(card: InterviewEventCardModel): TaskLaunchRequest | null {
  if (card.primaryAction === 'prepare' || card.primaryAction === 'enter_preparation') {
    return {
      ref: {
        taskId: 'application.interview_prepare',
        applicationId: card.applicationId,
        eventId: card.eventId,
      },
      source: 'interview_event_card',
      focus: 'current',
    };
  }
  if (card.primaryAction === 'record_review' || card.primaryAction === 'view_review') {
    return {
      ref: {
        taskId: 'application.interview_review',
        applicationId: card.applicationId,
        eventId: card.eventId,
      },
      source: 'interview_event_card',
      focus: 'current',
    };
  }
  return null;
}

function primaryCanExecute(
  card: InterviewEventCardModel,
  props: Pick<InterviewListProps, 'onOpenTask' | 'onLaunchTask' | 'onOpenPreparation' | 'onOpenEventEditor'>,
): boolean {
  if (card.primaryAction === 'update_status') return Boolean(props.onOpenEventEditor);
  if (card.primaryAction === 'prepare' || card.primaryAction === 'enter_preparation') {
    return Boolean(props.onOpenTask || props.onLaunchTask || props.onOpenPreparation);
  }
  if (card.primaryAction === 'record_review' || card.primaryAction === 'view_review') {
    return Boolean(props.onOpenTask || props.onLaunchTask);
  }
  return false;
}

function InterviewList({
  cards,
  bucket,
  loading,
  error,
  onOpenApplication,
  onOpenTask,
  onLaunchTask,
  onOpenPreparation,
  onOpenEventEditor,
  onRetryEvents,
}: InterviewListProps) {
  useLocale();
  if (loading) return <Spin aria-label={t("正在加载面试列表")} />;
  if (error) return <Alert type="error" showIcon message={t("面试列表暂时无法加载，请稍后重试。")} />;
  if (cards.length === 0) {
    return (
      <div className="op-empty-state">
        <Empty
          description={bucket === 'upcoming' ? t("暂无即将进行的面试") : t("暂无已完成或已取消的面试")}
          image={Empty.PRESENTED_IMAGE_SIMPLE}
        />
      </div>
    );
  }

  return (
    <List
      dataSource={[...cards]}
      rowKey={(card) => `${card.applicationId}:${card.eventId}`}
      renderItem={(card, index) => {
        const primaryLabel = PRIMARY_LABELS[card.primaryAction];
        const request = taskRequestFor(card);
        const canExecute = primaryCanExecute(card, {
          onOpenTask,
          onLaunchTask,
          onOpenPreparation,
          onOpenEventEditor,
        });
        const launch = onOpenTask ?? onLaunchTask;
        const actions: React.ReactNode[] = [];
        if (primaryLabel) {
          actions.push(
            <Button
              key="primary"
              type="primary"
              data-interview-primary="true"
              disabled={!canExecute}
              onClick={() => {
                if (card.primaryAction === 'update_status') {
                  onOpenEventEditor?.(card.applicationId, card.eventId);
                } else if (request && launch) {
                  launch(request);
                } else if (card.primaryAction === 'prepare' || card.primaryAction === 'enter_preparation') {
                  onOpenPreparation?.(card.applicationId, card.eventId);
                }
              }}
            >
              {primaryLabel}
            </Button>,
          );
        }
        for (const secondary of card.secondaryActions) {
          if (secondary === 'retry' && onRetryEvents) {
            actions.push(<Button key="retry" type="link" onClick={onRetryEvents}>{t("重试")}</Button>);
          }
          if (secondary === 'view_application' && onOpenApplication) {
            actions.push(<Button key="application" type="link" onClick={() => onOpenApplication(card.applicationId)}>{t("查看投递详情")}</Button>);
          }
        }
        const statusLabel = card.bucket === 'upcoming' || card.bucket === 'unavailable'
          ? BUCKET_LABELS[card.bucket] : LIFECYCLE_LABELS[card.lifecycle];
        return (
          <List.Item
            className={`${styles.eventCard} ${bucket === 'upcoming' && index === 0 && card.bucket === 'upcoming' ? styles.nextEvent : ''}`}
            data-testid={`interview-event-card-${card.eventId}`}
            data-interview-card-bucket={card.bucket}
            actions={actions}
          >
            <List.Item.Meta
              avatar={<span className={styles.companyIcon} aria-hidden="true">{card.companyName.slice(0, 1)}</span>}
              title={<div className={styles.companyTitle}>{card.companyName}<span>{card.positionName}</span></div>}
              description={(
                <Space wrap className="op-long-text">
                  <span>{formatCardTime(card)}</span>
                  {card.durationMinutes !== null ? <span>{t("{count} 分钟", { count: card.durationMinutes })}</span> : null}
                  <Tag color={card.bucket === 'upcoming' ? 'purple' : card.lifecycle === 'completed' ? 'green' : undefined}>{statusLabel}</Tag>
                  {card.noteId !== null && card.lifecycle === 'completed' ? <span>{t("已有复盘")}</span> : null}
                  {card.contractReasons.length > 0 ? <span>{t("部分状态待确认")}</span> : null}
                </Space>
              )}
            />
          </List.Item>
        );
      }}
    />
  );
}

export async function listAllInterviews(): Promise<InterviewIndexItem[]> {
  const items: InterviewIndexItem[] = [];
  const seenCursors = new Set<string>();
  let cursor = '';
  while (true) {
    const result = await listInterviews(50, cursor);
    items.push(...result.items);
    const nextCursor = result.next_cursor ?? '';
    if (!nextCursor || seenCursors.has(nextCursor)) return items;
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }
}

export default function InterviewV01View({
  onOpenApplication,
  onOpenTask,
  onLaunchTask,
  onOpenPreparation,
  onOpenEventEditor,
  onOpenFreePractice,
  onOpenStandalonePractice,
  onOpenReadinessPractice,
  onOpenQuestionPractice,
  practiceStats,
  practiceLoading,
  practiceError,
  onOpenStoryLibrary,
  onOpenVoiceCoachingGrowth,
  practiceRequestToken,
  events,
  eventsLoading,
  eventsError,
  onRetryEvents,
}: InterviewV01ViewProps) {
  useLocale();
  const [items, setItems] = useState<InterviewIndexItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [activeTab, setActiveTab] = useState<InterviewTabKey>('upcoming');
  const [currentTime, setCurrentTime] = useState(() => Date.now());
  const practiceHomeRef = useRef<HTMLDivElement>(null);
  const lastPracticeRequestTokenRef = useRef<number | undefined>(practiceRequestToken);

  useEffect(() => {
    if (practiceRequestToken === undefined) return;
    const previous = lastPracticeRequestTokenRef.current;
    lastPracticeRequestTokenRef.current = practiceRequestToken;
    if (practiceRequestToken > 0 && previous !== undefined && practiceRequestToken > previous) {
      practiceHomeRef.current?.scrollIntoView?.({ block: 'start' });
      practiceHomeRef.current?.focus();
    }
  }, [practiceRequestToken]);

  useEffect(() => {
    let active = true;
    listAllInterviews().then((result) => {
      if (active) setItems(result);
    }).catch(() => {
      if (active) setError(true);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const cards = useMemo(
    () => projectInterviewEventCards(items, currentTime, events),
    [currentTime, events, items],
  );
  const upcomingCards = useMemo(
    () => cards.filter((card) => card.bucket === 'upcoming' || card.bucket === 'needs_status_update' || card.bucket === 'unavailable'),
    [cards],
  );
  const completedCards = useMemo(
    () => cards.filter((card) => card.bucket === 'completed' || card.bucket === 'cancelled'),
    [cards],
  );

  const practiceTarget = !eventsLoading && !eventsError
    ? upcomingCards.find((card) => card.bucket === 'upcoming')
    : undefined;

  const eventStateNotice = eventsLoading ? (
    <Spin aria-label={t("正在确认面试状态")} />
  ) : eventsError ? (
    <Alert
      type="error"
      showIcon
      message={t("面试状态暂时无法确认，请重试后查看。")}
      action={onRetryEvents ? <Button size="small" aria-label={t("重试面试状态")} onClick={onRetryEvents}>{t("重试")}</Button> : undefined}
    />
  ) : null;

  return (
    <div data-testid="interview-surface" className={`${styles.page} op-view-enter`}>
      <div className="op-section-heading" style={{ marginBottom: 18 }}>
        <div>
          <Title level={2} style={{ margin: 0 }}>{t("面试安排")}</Title>
          <Paragraph type="secondary" style={{ margin: '6px 0 0' }}>
            {t("围绕真实面试准备，也可以直接开始独立练习。")}</Paragraph>
        </div>
      </div>
      <div className={styles.layout}>
      <aside className={styles.practice} ref={practiceHomeRef} tabIndex={-1}>
        <InterviewPracticeHome
          target={practiceTarget ? { applicationId: practiceTarget.applicationId, eventId: practiceTarget.eventId, label: `${practiceTarget.companyName} · ${practiceTarget.positionName}` } : undefined}
          onOpenPractice={onOpenFreePractice}
          onOpenStandalonePractice={onOpenStandalonePractice}
          onOpenFocus={onOpenReadinessPractice}
          onOpenQuestions={onOpenQuestionPractice}
          dueCount={practiceStats?.due}
          dueLoading={practiceLoading}
          dueError={practiceError}
        />
      </aside>
      <div className={styles.schedule}>
      <Tabs
        activeKey={activeTab}
        onChange={(key) => setActiveTab(key as InterviewTabKey)}
        items={[
          { key: 'upcoming', label: t("即将进行") },
          { key: 'completed', label: t("已完成") },
        ]}
      />

      {activeTab === 'upcoming' ? (
        eventStateNotice ?? (
          <section aria-labelledby="upcoming-interviews-title">
            <h3 id="upcoming-interviews-title" className={styles.sectionTitle}>{t("即将进行")}</h3>
            <InterviewList
              cards={upcomingCards}
              bucket="upcoming"
              loading={loading}
              error={error}
              onOpenApplication={onOpenApplication}
              onOpenTask={onOpenTask}
              onLaunchTask={onLaunchTask}
              onOpenPreparation={onOpenPreparation}
              onOpenEventEditor={onOpenEventEditor}
              onRetryEvents={onRetryEvents}
            />
          </section>
        )
      ) : null}

      {activeTab === 'completed' ? (
        eventStateNotice ?? (
          <section aria-labelledby="completed-interviews-title">
            <div className="op-section-heading" style={{ marginBottom: 20 }}>
              <div>
                <Title id="completed-interviews-title" level={3} style={{ margin: 0 }}>{t("已完成")}</Title>
                <Paragraph type="secondary" style={{ margin: '6px 0 0' }}>{t("查看本次面试的复盘和来源状态。")}</Paragraph>
              </div>
              <Space wrap>
                {onOpenVoiceCoachingGrowth ? <Button icon={<SoundOutlined />} onClick={onOpenVoiceCoachingGrowth}>{t("表达成长")}</Button> : null}
                {onOpenStoryLibrary ? <Button data-story-audit="ui-library" onClick={() => onOpenStoryLibrary()}>{t("我的经历")}</Button> : null}
              </Space>
            </div>
            <InterviewList
              cards={completedCards}
              bucket="completed"
              loading={loading}
              error={error}
              onOpenApplication={onOpenApplication}
              onOpenTask={onOpenTask}
              onLaunchTask={onLaunchTask}
              onOpenPreparation={onOpenPreparation}
              onOpenEventEditor={onOpenEventEditor}
              onRetryEvents={onRetryEvents}
            />
          </section>
        )
      ) : null}


      </div>
      </div>
    </div>
  );
}
