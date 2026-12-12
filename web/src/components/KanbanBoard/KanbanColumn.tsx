import { t, useLocale } from '@/i18n';
import { useDroppable } from '@dnd-kit/core';
import type React from 'react';
import type { Application, ApplicationStatus } from '@/types/application';
import KanbanCard from './KanbanCard';
import { Button } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import type { ScheduleEvent } from '@/types/event';
import { nextApplicationSchedule } from './nextSchedule';
import styles from './KanbanBoard.module.css';

interface KanbanColumnProps {
  status: ApplicationStatus;
  order: number;
  events: ScheduleEvent[];
  onAddApplication?: (status?: ApplicationStatus) => void;
  label: string;
  color: string;
  cards: Application[];
  activeId: number | null;
  onOpenDetail?: (app: Application) => void;
  onRequestStatusChange: (app: Application, status: ApplicationStatus) => void;
}

export default function KanbanColumn({
  status,
  order,
  events,
  onAddApplication,
  label,
  color,
  cards,
  activeId,
  onOpenDetail,
  onRequestStatusChange,
}: KanbanColumnProps) {
  useLocale();
  const { isOver, setNodeRef } = useDroppable({ id: status });

  return (
    <div
      ref={setNodeRef}
      data-kanban-column={status}
      className={`${styles.column} ${cards.length ? '' : styles.columnEmpty} ${isOver && activeId !== null ? styles.columnOver : ''}`}
      style={{ '--column-color': color, '--column-order': order } as React.CSSProperties}
    >
      <div className={styles.columnHeader}>
        <span className={styles.columnDot} style={{ background: color }} />
        <span className={styles.columnLabel}>{label}</span>
        <span className={styles.columnBadge}>{cards.length}</span>
        {onAddApplication && <Button type="text" size="small" icon={<PlusOutlined />} aria-label={t("添加投递")} onClick={() => onAddApplication(status)} />}
      </div>
      <div className={styles.columnBody} data-kanban-column-body>
        {cards.length === 0 ? (
          <div className={styles.emptyColumn}>{t("暂无{status}的投递", { status: label })}</div>
        ) : (
          cards.map((card) => (
            <KanbanCard
              key={card.id}
              record={card}
              nextEvent={nextApplicationSchedule(card.id, events)}
              isDragging={card.id === activeId}
              onOpenDetail={onOpenDetail}
              onRequestStatusChange={onRequestStatusChange}
            />
          ))
        )}
      </div>
    </div>
  );
}
