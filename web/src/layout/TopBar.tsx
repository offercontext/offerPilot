import { t, useLocale } from '@/i18n';
import { Button } from 'antd';
import { BellOutlined, PlusOutlined, RobotOutlined, SearchOutlined, SettingOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import type { ReactNode } from 'react';
import styles from './TopBar.module.css';

export interface TopBarAction {
  label: string;
  onClick: () => void;
  icon?: ReactNode;
  ariaLabel?: string;
  disabled?: boolean;
}

export interface TopBarProps {
  compact?: boolean;
  summary?: string;
  title?: string;
  onReminders?: () => void;
  onPilot?: () => void;
  onSearch: () => void;
  onOpenSettings: () => void;
}

function greeting(): string {
  const h = dayjs().hour();
  if (h < 6) return t("夜深了，注意休息");
  if (h < 12) return t("早上好，继续加油");
  if (h < 18) return t("下午好，保持节奏");
  return t("晚上好，今天辛苦了");
}

export default function TopBar({ title, onPilot, onReminders, onSearch, onOpenSettings, summary, compact = false }: TopBarProps) {
  useLocale();
  return (
    <header className={`${styles.topbar} ${compact ? styles.compact : ''} op-topbar`}>
      {title ? <div className={styles.location}>
        <img width={27} height={27} src="/offerpilot.svg" alt="" />
        <strong>{title}</strong>
        {summary && <small>{summary}</small>}
      </div> : !compact ? <div className={styles.greetingBlock}>
        <div className={styles.greeting}>
          {greeting()}
        </div>
        <div className={styles.date}>
          {summary ? `${summary} · ` : ''}
          {dayjs().format(t("YYYY 年 M 月 D 日"))}
        </div>
      </div> : null}
      <div className={`${styles.actions} op-topbar-actions`}>
        <Button className={styles.actionButton} icon={<SearchOutlined />} onClick={onSearch} aria-label={t("快速打开")}>
          <span className={styles.search}>{t("快速打开")}</span><kbd>{typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd>
        </Button>
        {onReminders && <Button type="text" aria-label={t('打开今日待办')} icon={<BellOutlined />} onClick={onReminders} />}
        {onPilot && <Button type="text" aria-label={t('打开 Pilot 工作区')} icon={<RobotOutlined />} className={styles.desktop} onClick={onPilot} />}
        <Button
          type="text"
          className={styles.settings}
          icon={<SettingOutlined />}
          onClick={onOpenSettings}
          aria-label={t("设置")}
        />
        <div className={styles.fallbackDock} data-pilot-mascot-global-dock />
      </div>
    </header>
  );
}

export function PageAction({ primaryAction }: { primaryAction?: TopBarAction }) {
  if (!primaryAction) return null;
  return (
    <Button
      className={styles.primaryAction}
      type="primary"
      icon={primaryAction.icon ?? <PlusOutlined />}
      onClick={primaryAction.onClick}
      aria-label={primaryAction.ariaLabel ?? primaryAction.label}
      disabled={primaryAction.disabled}
    >
      {primaryAction.label}
    </Button>
  );
}
