import { t, useLocale } from '@/i18n';
import { Button, Input, Select, Table, Tag } from 'antd';
import { applicationScheduleLabel, nextApplicationSchedule } from './KanbanBoard/nextSchedule';
import { RobotOutlined } from '@ant-design/icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import type { ColumnsType } from 'antd/es/table';
import type { Application, ApplicationStatus } from '@/types/application';
import { KANBAN_COLUMNS, STATUS_LABELS, STATUS_COLORS } from '@/types/application';
import type { ScheduleEvent } from '@/types/event';
import {
  filterAndSortApplications,
  formatNextApplicationEvent,
  DEFAULT_APPLICATION_VIEW_STATE,
  type ApplicationSortBy,
  type ApplicationViewState,
} from './KanbanBoard/applicationLifecycle';
import styles from './ApplicationListView.module.css';
import { createPilotAttachmentDragBinding } from './PilotAttachmentHandle';

interface ApplicationListViewProps {
  applications: Application[];
  events: ScheduleEvent[];
  onOpenDetail: (app: Application) => void;
  onAskPilot: (app: Application) => void;
  onAttachToPilot?: (attachment: import('@/types/chat').PilotContextAttachment) => void;
  viewState?: ApplicationViewState;
  onViewStateChange?: (state: ApplicationViewState) => void;
}



const SORT_OPTIONS: { value: ApplicationSortBy; label: string }[] = [
  { value: 'updated_desc', get label() { return t("最近更新优先"); } },
  { value: 'updated_asc', get label() { return t("最早更新优先"); } },
  { value: 'applied_desc', get label() { return t("最近投递优先"); } },
  { value: 'applied_asc', get label() { return t("最早投递优先"); } },
];

export default function ApplicationListView({
  applications,
  events,
  onOpenDetail,
  onAskPilot,
  onAttachToPilot,
  viewState,
  onViewStateChange,
}: ApplicationListViewProps) {
  const locale = useLocale();
  const tableRef = useRef<HTMLDivElement>(null);
  const [horizontalOverflow, setHorizontalOverflow] = useState(false);
  useEffect(() => {
    const content = tableRef.current?.querySelector<HTMLElement>('.ant-table-content');
    if (!content) return;
    const update = () => setHorizontalOverflow(content.scrollWidth > content.clientWidth);
    update();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update);
    observer?.observe(content);
    return () => observer?.disconnect();
  }, []);
  const STATUS_FILTERS = [
    { value: 'all', label: t("全部状态") },
    ...KANBAN_COLUMNS.map((status) => ({ value: status, label: STATUS_LABELS[status] })),
  ];
  const [localViewState, setLocalViewState] = useState<ApplicationViewState>(DEFAULT_APPLICATION_VIEW_STATE);
  const currentViewState = viewState ?? localViewState;
  const { keyword, status, sortBy } = currentViewState;
  const updateViewState = (patch: Partial<ApplicationViewState>) => {
    const next = { ...currentViewState, ...patch };
    if (onViewStateChange) onViewStateChange(next);
    else setLocalViewState(next);
  };

  const rows = useMemo(
    () => filterAndSortApplications(applications, { keyword, status, sortBy }),
    [applications, keyword, status, sortBy]
  );

  const columns: ColumnsType<Application> = [
    {
      title: t("投递"),
      key: 'application',
      width: 260,
      render: (_, row) => (
        <div className={styles.meta}>
          <span className={styles.company} title={row.company_name}>{row.company_name}</span>
          <span className={styles.position} title={row.position_name}>{row.position_name}</span>
        </div>
      ),
    },
    {
      title: t("状态"),
      dataIndex: 'status',
      width: 120,
      render: (value: ApplicationStatus) => (
        <Tag className="op-status" style={{ '--status-color': STATUS_COLORS[value] } as React.CSSProperties}>{STATUS_LABELS[value]}</Tag>
      ),
    },
    {
      title: t("来源"),
      dataIndex: 'source',
      width: 120,
      render: (value: string) => <span className={styles.muted} title={value}>{value || '-'}</span>,
    },
    {
      title: t("下一事件"),
      key: 'next_event',
      width: 220,
      render: (_, row) => <span className={styles.muted} title={formatNextApplicationEvent(row, events)}>{formatNextApplicationEvent(row, events)}</span>,
    },
    {
      title: t("更新时间"),
      dataIndex: 'updated_at',
      width: 150,
      render: (value: string) => <span className={styles.muted}>{dayjs(value).format('YYYY-MM-DD HH:mm')}</span>,
    },
    {
      title: 'Pilot',
      key: 'pilot',
      width: 112,
      render: (_, row) => (
        <div onClick={(event) => event.stopPropagation()}>
          <Button
            type="link"
            size="small"
            icon={<RobotOutlined />}
            onClick={() => onAskPilot(row)}
          >{t("问 Pilot")}</Button>
        </div>
      ),
    },
  ];

  return (
    <section className={styles.list} aria-label={t("投递列表")}>
      <div className={styles.toolbar} data-pilot-mascot-toolbar>
        <Input.Search
          className={styles.search}
          allowClear
          placeholder={t("搜索公司、岗位、备注")}
          value={keyword}
          onChange={(event) => updateViewState({ keyword: event.target.value })}
        />
        <Select
          aria-label={t("状态")}
          value={status}
          options={STATUS_FILTERS}
          onChange={(value) => updateViewState({ status: value })}
          style={{ width: 140 }}
        />
        <Select
          aria-label={t("排序")}
          value={sortBy}
          options={SORT_OPTIONS.map((option) => ({ ...option }))}
          onChange={(value) => updateViewState({ sortBy: value })}
          style={{ width: locale === 'en-US' ? 220 : 160, maxWidth: '100%' }}
        />
        <div className={styles.fallbackDock} data-pilot-mascot-fallback-dock />
      </div>
      {(keyword.trim() || status !== 'all') && <div className={styles.filterSummary}><Tag closable onClose={() => updateViewState({ keyword: '', status: 'all' })}>{keyword.trim() || STATUS_LABELS[status as ApplicationStatus]} · {rows.length} {t("条匹配")}</Tag></div>}
      <div className={styles.mobileList}>{rows.map(row => <article key={row.id} className={styles.mobileCard}>
        <button type="button" className={styles.mobileIdentity} onClick={() => onOpenDetail(row)}><span className={styles.mobileMark}>{Array.from(row.company_name)[0]}</span><span><strong>{row.company_name}</strong><small>{row.position_name}</small></span><Tag>{STATUS_LABELS[row.status]}</Tag></button>
        <p>{applicationScheduleLabel(row, nextApplicationSchedule(row.id, events))}</p>
        <div className={styles.mobileFoot}><span>{row.source || t("来源未填写")}</span><Button type="link" size="small" icon={<RobotOutlined />} onClick={() => onAskPilot(row)}>{t("问 Pilot")}</Button></div>
      </article>)}</div>
      <div className={styles.tableArea} data-pilot-mascot-safe-area data-pilot-table-min-width={982} ref={tableRef}
        role="region" aria-label={t("投递表格，可横向滚动")} tabIndex={horizontalOverflow ? 0 : undefined}
        aria-describedby={horizontalOverflow ? 'application-table-scroll-hint' : undefined}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
          event.preventDefault();
          tableRef.current?.querySelector('.ant-table-content')?.scrollBy({ left: event.key === 'ArrowRight' ? 240 : -240 });
        }}>
        {horizontalOverflow ? <p id="application-table-scroll-hint" data-pilot-mascot-scroll-hint className={styles.scrollHint}>{t("左右滚动查看其余列；聚焦表格后也可按 ← →")}</p> : null}
        <Table<Application>
          rowKey="id"
          tableLayout="fixed"
          scroll={{ x: 982 }}
          columns={columns}
          dataSource={rows}
          pagination={{ pageSize: 10, showSizeChanger: false }}
          onRow={(row) => ({
            ...(onAttachToPilot
              ? createPilotAttachmentDragBinding({
                  kind: 'application',
                  id: String(row.id),
                  label: `${row.company_name} · ${row.position_name}`,
                })
              : {}),
            onClick: () => onOpenDetail(row),
            style: { cursor: 'pointer' },
          })}
        />
      </div>
    </section>
  );
}
