import { t, useLocale, getLocale } from '@/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Input, Button, type InputRef } from 'antd';
import type { Application } from '@/types/application';
import type { PipelineInsight } from '@/lib/pipelineInsights';
import { SearchOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import type { Resume } from '@/types/resume';
import { EVENT_TYPE_LABELS, type ScheduleEvent } from '@/types/event';
import styles from './CommandPalette.module.css';
import { MODULE_NAV, type ViewMode } from './navigation';

export interface Command {
  key: string;
  label: string;
  hint?: string;
  destination?: ViewMode;
  aliases?: string[];
  run: () => void;
}

export function mergeDestinationCommands(commands: Command[]): Command[] {
  const merged: Command[] = [];
  for (const command of commands) {
    const existing = command.destination && merged.find((item) => item.destination === command.destination);
    if (existing) existing.aliases = [...new Set([...(existing.aliases ?? []), command.label, ...(command.aliases ?? [])])];
    else merged.push({ ...command });
  }
  return merged;
}

export function matchesCommand(command: Command, keyword: string): boolean {
  return [command.label, ...(command.aliases ?? [])].some((text) => text.toLowerCase().includes(keyword.trim().toLowerCase()));
}

function commandOptionId(key: string): string {
  return `command-palette-option-${key.replace(/[^A-Za-z0-9_-]/g, '-')}`;
}

function pipelineInsightMatches(item: PipelineInsight, keyword: string): boolean {
  if (!keyword) return true;

  const hint = t("流程提醒 - {value0}", { value0: item.priority.toUpperCase() });
  return [
    item.title,
    hint,
    item.kind,
    item.reason,
    item.primaryAction.label,
    ...item.evidence,
  ]
    .join(' ')
    .toLowerCase()
    .includes(keyword);
}

export function buildApplicationSearchCommands(
  applications: Application[],
  keyword: string,
  onOpenDetail: (app: Application) => void,
  onClose: () => void
): Command[] {
  const kw = keyword.trim().toLowerCase();
  if (!kw) return [];

  return applications
    .filter((a) => !a.deleted_at)
    .filter(
      (a) =>
        a.company_name.toLowerCase().includes(kw) ||
        a.position_name.toLowerCase().includes(kw)
    )
    .slice(0, 6)
    .map((a) => ({
      key: `app-${a.id}`,
      label: `${a.company_name} · ${a.position_name}`,
      hint: t("投递"),
      run: () => {
        onOpenDetail(a);
        onClose();
      },
    }));
}

export function buildPipelineNavigationCommands(
  onNavigate: (v: ViewMode) => void,
  onClose: () => void
): Command[] {
  return [
    { key: 'pipeline-board', label: t("打开投递看板"), hint: t("投递"), view: 'board' },
    { key: 'pipeline-list', label: t("打开投递列表"), hint: t("投递"), view: 'applications-list' },
    { key: 'pipeline-calendar', label: t("打开事件日历"), hint: t("今日"), view: 'calendar' },
    { key: 'pipeline-reminders', label: t("打开今日提醒"), hint: t("今日"), view: 'reminders' },
    { key: 'pipeline-offers', label: t("打开 Offer 中心"), hint: 'Offer', view: 'offers' },
  ].map((item) => ({
    key: item.key,
    label: item.label,
    hint: item.hint,
    destination: item.view as ViewMode,
    run: () => {
      onNavigate(item.view as ViewMode);
      onClose();
    },
  }));
}

interface Props {
  events?: ScheduleEvent[];
  resumes?: Resume[];
  onOpenEvidence?: (target: { kind: 'event'; id: number; scheduledAt: string } | { kind: 'resume'; id: number }) => void;
  open: boolean;
  onClose: () => void;
  applications: Application[];
  onNavigate: (v: ViewMode) => void;
  onOpenDetail: (app: Application) => void;
  onAddApplication: () => void;
  onOpenResume: () => void;
  onUploadResume?: () => void;
  onOpenChat: () => void;
  onOpenPilot?: () => void;
  onOpenSettings: () => void;
  pipelineActions: PipelineInsight[];
  onRunPipelineAction: (item: PipelineInsight) => void;
}

export default function CommandPalette({
  events = [], resumes = [], onOpenEvidence,
  open,
  onClose,
  applications,
  onNavigate,
  onOpenDetail,
  onAddApplication,
  onOpenResume,
  onUploadResume,
  onOpenChat,
  onOpenPilot,
  onOpenSettings,
  pipelineActions,
  onRunPipelineAction,
}: Props) {
  useLocale();
  const searchRef = useRef<InputRef>(null);
  const [q, setQ] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!open) setQ('');
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [open, q]);

  const actions: Command[] = useMemo(
    () => mergeDestinationCommands([
      { key: 'add', label: t("添加投递"), hint: t("动作"), run: () => { onAddApplication(); onClose(); } },
      { key: 'resume-library', label: t("打开简历库"), hint: t("简历"), destination: 'resumes', aliases: [t("新建简历")], run: () => { onOpenResume(); onClose(); } },
      ...(onUploadResume ? [{ key: 'uploadResume', label: t("上传简历"), hint: t("PDF 到简历库"), run: () => { onUploadResume(); onClose(); } }] : []),
      { key: 'haru', label: t("问 Haru"), hint: t("助手"), run: () => { onOpenChat(); onClose(); } },
      ...(onOpenPilot ? [{ key: 'pilot', label: t("打开 Pilot 工作区"), hint: t("助手"), run: () => { onOpenPilot(); onClose(); } }] : []),
      { key: 'settings', label: t("打开设置"), hint: t("设置"), destination: 'settings', run: () => { onOpenSettings(); onClose(); } },
      ...buildPipelineNavigationCommands(onNavigate, onClose),
      ...MODULE_NAV.map((item) => ({
        key: `nav-${item.key}`,
        label: t("前往 {value0}", { value0: item.label }),
        hint: t("导航"),
        destination: item.defaultView,
        run: () => {
          onNavigate(item.defaultView);
          onClose();
        },
      })),
    ]),
    [onAddApplication, onOpenResume, onUploadResume, onOpenChat, onOpenPilot, onOpenSettings, onNavigate, onClose, getLocale()]
  );

  const kw = q.trim().toLowerCase();
  const pipelineCommands: Command[] = useMemo(
    () =>
      pipelineActions
        .filter((item) => pipelineInsightMatches(item, kw))
        .slice(0, 5)
        .map((item) => ({
          key: `pipeline-${item.id}`,
          label: item.title,
          hint: item.candidate?.due_at ? dayjs.unix(item.candidate.due_at).format('M/D HH:mm') : item.primaryAction.label,
          run: () => {
            onRunPipelineAction(item);
            onClose();
          },
        })),
    [pipelineActions, kw, onRunPipelineAction, onClose, getLocale()]
  );
  const appMatches = buildApplicationSearchCommands(applications, kw, onOpenDetail, onClose);

  const actionMatches = kw
    ? actions.filter((c) => matchesCommand(c, kw))
    : actions;

  const companies = new Map(applications.filter(a => !a.deleted_at).map(a => [a.id, a]));
  const eventMatches: Command[] = !kw || !onOpenEvidence ? [] : events.flatMap(event => {
    const app = companies.get(event.application_id);
    if (!app || ['deleted', 'soft_deleted', 'cancelled'].includes(event.status)) return [];
    const label = [app.company_name, EVENT_TYPE_LABELS[event.event_type], event.subtype].filter(Boolean).join(' · ');
    if (![label, app.position_name, event.location].some(text => text?.toLowerCase().includes(kw))) return [];
    return [{
      key: 'event-' + event.id, label, hint: dayjs(event.scheduled_at).format('M/D HH:mm'),
      run: () => { onOpenEvidence({ kind: 'event', id: event.id, scheduledAt: event.scheduled_at }); onClose(); },
    }];
  }).slice(0, 6);
  const resumeMatches: Command[] = !kw || !onOpenEvidence ? [] : resumes
    .filter(r => !r.deleted_at && [r.name, r.title].some(text => text?.toLowerCase().includes(kw)))
    .slice(0, 6)
    .map(r => ({ key: 'resume-' + r.id, label: r.title || r.name,
      hint: r.is_master ? t('主简历') : dayjs(r.created_at).format('YYYY/MM/DD'),
      run: () => { onOpenEvidence({ kind: 'resume', id: r.id }); onClose(); },
    }));
  const groups = [
    { title: t('投递'), results: appMatches },
    { title: t('日程'), results: eventMatches },
    { title: t('简历'), results: resumeMatches },
    { title: t('今日待办'), results: pipelineCommands },
    { title: t('常用操作'), results: actionMatches },
  ].filter(group => group.results.length);
  const items = groups.flatMap(group => group.results);
  const activeItem = items[activeIndex];

  useEffect(() => {
    if (!open || !activeItem) return;
    document.getElementById(commandOptionId(activeItem.key))?.scrollIntoView({ block: 'nearest' });
  }, [open, activeItem?.key]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || !items.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, items.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      items[activeIndex]?.run();
    }
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      afterOpenChange={visible => { if (visible) searchRef.current?.focus({ preventScroll: true }); }}
      footer={null}
      closable={false}
      width={590}
      className={styles.palette}
      styles={{ body: { padding: 0 } }}
    >
      <div className={styles.search}>
        <Input
          ref={searchRef}
          prefix={<SearchOutlined />}
          aria-label={t('快速打开')}
          autoFocus
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls="command-palette-listbox"
          aria-activedescendant={activeItem ? commandOptionId(activeItem.key) : undefined}
          size="large"
          variant="borderless"
          placeholder={t("快速打开页面、投递或助手…")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
          style={{ padding: '14px 16px' }}
        />
        <Button type="text" onClick={onClose}>{t('关闭')}</Button>
      </div>
      <div
        id="command-palette-listbox"
        role="listbox"
        aria-label={t("命令结果")}
        data-testid="command-palette-results"
        className={styles.results}
      >
        {!items.length && <p role="status">{t("无匹配结果")}</p>}
        {groups.map(group => <div key={group.title} role="group" aria-label={group.title}>
          <h3>{group.title}</h3>
          {group.results.map(c => (
            <div key={c.key} id={commandOptionId(c.key)} role="option"
              aria-selected={activeItem === c} tabIndex={-1}
              onClick={c.run} onMouseMove={() => setActiveIndex(items.indexOf(c))}>
              <span>{c.label}</span><small>{c.hint}</small>
            </div>
          ))}
        </div>)}
      </div>
    </Modal>
  );
}
