import { liveText } from '@/i18n/liveText';
import { t, useLocale } from '@/i18n';
import { useMemo, useState } from 'react';
import {
  DragOverlay,
  type DragEndEvent,
  type DragStartEvent,
  useDndMonitor,
} from '@dnd-kit/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Empty, Input, Modal, Typography, message } from 'antd';
import type { ScheduleEvent } from '@/types/event';
import { nextApplicationSchedule } from './nextSchedule';
import { readPlan } from '@/services/submissionPlan';
import { updateApplication } from '@/services/applications';
import {
  KANBAN_COLUMNS,
  STATUS_COLORS,
  STATUS_LABELS,
} from '@/types/application';
import type { Application, ApplicationStatus } from '@/types/application';
import KanbanColumn from './KanbanColumn';
import KanbanCard from './KanbanCard';
import {
  buildApplicationStatusPayload,
  requiresClosedReason,
  resolveKanbanDropDestination,
  willRecordFirstStatusTimestamp,
  filterAndSortApplications,
  DEFAULT_APPLICATION_VIEW_STATE,
  type ApplicationViewState,
} from './applicationLifecycle';
import styles from './KanbanBoard.module.css';

interface KanbanBoardProps {
  applications: Application[];
  events?: ScheduleEvent[];
  onAddApplication?: (status?: ApplicationStatus) => void;
  onArchive?: (app: Application) => void;
  onOpenDetail?: (app: Application) => void;
  onAttachToPilot?: (attachment: import('@/types/chat').PilotContextAttachment) => void;
  viewState?: ApplicationViewState;
}

export default function KanbanBoard({ applications, events = [], onAddApplication, onOpenDetail, onArchive, onAttachToPilot, viewState }: KanbanBoardProps) {
  useLocale();
  const queryClient = useQueryClient();
  const [activeId, setActiveId] = useState<number | null>(null);
  const [pendingMove, setPendingMove] = useState<{ app: Application; status: ApplicationStatus } | null>(null);
  const [closedReason, setClosedReason] = useState('');
  const [saving, setSaving] = useState(false);

  const move = pendingMove?.app.status === 'pending' && pendingMove.status === 'applied' && onArchive
    ? pendingMove.app : undefined;
  // Preview only. The detail view will re-read the JD and plan before confirmation.
  const preview = useQuery({
    queryKey: ['submission-plan', move?.id, 'kanban-preview'],
    queryFn: ({ signal }) => readPlan(move!.id, undefined, signal),
    enabled: !!move, retry: false, gcTime: 0, refetchOnMount: 'always',
  });
  const plan = preview.data;
  const choice = move && !preview.isFetching && !preview.isError && plan?.application_id === move.id
    && plan.company === move.company_name && plan.position === move.position_name && plan.status === move.status
    && plan.selection?.state === 'ready' ? plan.selection : undefined;

  const columns = useMemo(() => {
    const grouped = {} as Record<ApplicationStatus, Application[]>;
    for (const s of KANBAN_COLUMNS) grouped[s] = [];
    filterAndSortApplications(applications, viewState ?? DEFAULT_APPLICATION_VIEW_STATE).forEach((app) => {
      if (grouped[app.status]) grouped[app.status].push(app);
    });
    return grouped;
  }, [applications, viewState]);

  const activeRecord = applications.find((a) => a.id === activeId) ?? null;

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(event.active.id as number);
  };

  const requestStatusChange = (app: Application, newStatus: ApplicationStatus) => {
    if (newStatus === app.status) return;
    setPendingMove({ app, status: newStatus });
    setClosedReason('');
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveId(null);
    if (!over) return;

    const appId = active.id as number;
    const app = applications.find((item) => item.id === appId);
    if (!app) return;

    const destination = resolveKanbanDropDestination(String(over.id));
    if (!destination) return;
    if (destination.kind === 'pilot') {
      onAttachToPilot?.({
        kind: 'application',
        id: String(app.id),
        label: `${app.company_name} · ${app.position_name}`,
      });
      return;
    }
    if (app.status !== destination.status) requestStatusChange(app, destination.status);
  };

  const confirmStatusChange = async () => {
    if (!pendingMove || saving) return;
    if (requiresClosedReason(pendingMove.app.status, pendingMove.status) && !closedReason.trim()) {
      message.error(liveText(() => t("请填写关闭原因")));
      return;
    }
    setSaving(true);
    try {
      await updateApplication(
        pendingMove.app.id,
        buildApplicationStatusPayload(pendingMove.app, pendingMove.status, closedReason)
      );
      queryClient.invalidateQueries({ queryKey: ['applications'] });
      queryClient.invalidateQueries({ queryKey: ['events'] });
      queryClient.invalidateQueries({ queryKey: ['calendar'] });
      message.success(liveText(() => t("已移至「{value1}」", { value1: STATUS_LABELS[pendingMove.status] })));
      setPendingMove(null);
      setClosedReason('');
    } catch {
      message.error(liveText(() => t("状态更新失败，请重试")));
    } finally {
      setSaving(false);
    }
  };

  const handleDragCancel = () => {
    setActiveId(null);
  };

  useDndMonitor({
    onDragStart: handleDragStart,
    onDragEnd: handleDragEnd,
    onDragCancel: handleDragCancel,
  });

  const orderedColumns = [...KANBAN_COLUMNS].sort((a, b) => {
    const first = (status: ApplicationStatus) => Math.min(...columns[status].map(app => nextApplicationSchedule(app.id, events)?.scheduled_at).filter(Boolean).map(date => new Date(date!).getTime()));
    return first(a) - first(b);
  });
  return (
    <>
      {applications.filter(app => !app.deleted_at).length === 0 ? <div className={styles.emptyBoard}><Empty description={t("还没有投递记录")} /><p>{t("输入公司与岗位即可保存，之后可按阶段查看进展。")}</p>{onAddApplication && <Button type="primary" onClick={() => onAddApplication()}>{t("添加第一条投递")}</Button>}</div> : <div className={styles.board} data-kanban-board>
        {orderedColumns.map((status) => (
          <KanbanColumn
            key={status}
            status={status}
            order={KANBAN_COLUMNS.indexOf(status)}
            events={events}
            onAddApplication={onAddApplication}
            label={STATUS_LABELS[status]}
            color={STATUS_COLORS[status]}
            cards={columns[status]}
            activeId={activeId}
            onOpenDetail={onOpenDetail}
            onRequestStatusChange={requestStatusChange}
          />
        ))}
      </div>}
      <DragOverlay dropAnimation={null}>
        {activeRecord ? <KanbanCard record={activeRecord} overlay /> : null}
      </DragOverlay>
      <Modal
        title={t("确认更新投递状态")}
        open={!!pendingMove}
        okText={move ? t('仅更新进度') : t("确认更新")}
        okButtonProps={{ type: move ? 'default' : 'primary' }}
        cancelText={t("取消")}
        confirmLoading={saving}
        onOk={confirmStatusChange}
        onCancel={() => {
          setPendingMove(null);
          setClosedReason('');
        }}
      >
        {pendingMove && (
          <div className={styles.confirmBody}>
            <Typography.Paragraph>
              {pendingMove.app.company_name} · {pendingMove.app.position_name}
            </Typography.Paragraph>
            <Typography.Paragraph type="secondary">{t("从「")}{STATUS_LABELS[pendingMove.app.status]}{t("」移动到「")}{STATUS_LABELS[pendingMove.status]}」。
              {willRecordFirstStatusTimestamp(pendingMove.app, pendingMove.status)
                ? t("首次进入该状态，将记录对应时间。")
                : t("该状态已有首次时间记录，本次不会覆盖。")}
            </Typography.Paragraph>
            {move && onArchive && <div className={styles.archiveMove}>
              <strong>{choice ? t('已选简历：{name} · JD v{version}', { name: choice.resume_title, version: choice.jd_version_number })
                : t('保留实际投递的版本')}</strong>
              <p>{t('仅更新进度不会保存材料。也可先核对简历和岗位原文，确认归档时一并更新进度。')}</p>
              <Button type="primary" disabled={saving} onClick={() => {
                setPendingMove(null);
                onArchive(move);
              }}>{t('先核对投递材料')}</Button>
            </div>}
            {requiresClosedReason(pendingMove.app.status, pendingMove.status) && (
              <Input.TextArea
                rows={3}
                value={closedReason}
                onChange={(event) => setClosedReason(event.target.value)}
                placeholder={t("填写关闭原因，例如：岗位关闭、主动放弃、已接受其他 offer")}
              />
            )}
          </div>
        )}
      </Modal>
    </>
  );
}
