import { liveText } from '@/i18n/liveText';
import { t, useLocale } from '@/i18n';
import { useState } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { Select, message, Popconfirm, Button, Popover } from 'antd';
import { DeleteOutlined, MoreOutlined, ClockCircleOutlined, StopOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { applicationScheduleLabel } from './nextSchedule';
import { deleteApplication } from '@/services/applications';
import { STATUS_LABELS } from '@/types/application';
import type { ScheduleEvent } from '@/types/event';
import type { Application, ApplicationStatus } from '@/types/application';
import styles from './KanbanBoard.module.css';

interface KanbanCardProps {
  record: Application;
  nextEvent?: ScheduleEvent;
  isDragging?: boolean;
  overlay?: boolean;
  onOpenDetail?: (app: Application) => void;
  onRequestStatusChange?: (app: Application, status: ApplicationStatus) => void;
}
export default function KanbanCard({ record, nextEvent, isDragging, overlay, onOpenDetail, onRequestStatusChange }: KanbanCardProps) {
  useLocale();
  const queryClient = useQueryClient();
  const [selectOpen, setSelectOpen] = useState(false);
  const { attributes, listeners, setNodeRef } = useDraggable({ id: record.id, disabled: overlay });
  const handleDelete = async () => {
    try {
      await deleteApplication(record.id);
      void queryClient.invalidateQueries({ queryKey: ['applications'] });
      void queryClient.invalidateQueries({ queryKey: ['events'] });
      message.success(liveText(() => t("已删除")));
    } catch { message.error(liveText(() => t("删除失败"))); }
  };
  const cardContent = <>
    <div className={styles.cardHeading}>
      <span className={styles.monogram} aria-hidden="true">{Array.from(record.company_name)[0]}</span>
      <button type="button" className={styles.cardCompany} title={t("查看详情")} onPointerDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); onOpenDetail?.(record); }}>{record.company_name}</button>
    </div>
    <div className={styles.cardName}>{record.position_name}</div>
    {record.notes && <div className={styles.cardNotes}>{record.notes}</div>}
    <div className={`${styles.cardDate} ${nextEvent && ['written_test', 'deadline'].includes(nextEvent.event_type) ? styles.urgent : ''}`}>
      {record.status === 'closed' ? <StopOutlined /> : <ClockCircleOutlined />}
      {applicationScheduleLabel(record, nextEvent)}
    </div>
  </>;
  if (overlay) return <div className={`${styles.card} ${styles.cardOverlay}`}>{cardContent}</div>;
  return (
    <div ref={setNodeRef} data-kanban-card className={`${styles.card} ${isDragging ? styles.cardPlaceholder : ''}`} {...listeners} {...attributes}>
      {cardContent}
      <Popover trigger="click" placement="bottomRight" content={
        <div className={styles.cardMenu}>
          <strong>{record.company_name}</strong>
          <span>{t("调整投递阶段")}</span>
          <Select value={record.status} options={Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label }))}
            onChange={value => { if (value !== record.status) onRequestStatusChange?.(record, value as ApplicationStatus); }}
            open={selectOpen} onDropdownVisibleChange={setSelectOpen} popupMatchSelectWidth={false} aria-label={t("调整投递阶段")} />
          <Popconfirm title={t("确定删除这条投递？")} description={`${record.company_name} · ${record.position_name}`} onConfirm={handleDelete} okText={t("删除")} cancelText={t("取消")}>
            <Button danger type="text" icon={<DeleteOutlined />}>{t("删除")}</Button>
          </Popconfirm>
        </div>
      }>
        <Button className={styles.more} type="text" size="small" aria-label={t("调整投递阶段")} icon={<MoreOutlined />} onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()} />
      </Popover>
    </div>
  );
}
