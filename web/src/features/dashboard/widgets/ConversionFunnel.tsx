import { t, useLocale } from '@/i18n';
import type { FunnelStage } from '@/lib/insights';
import styles from '../dashboard.module.css';

const COLORS = ['var(--op-primary)', 'var(--op-info)', 'var(--op-accent)', 'var(--op-success)'];

export default function ConversionFunnel({ stages }: { stages: FunnelStage[] }) {
  useLocale();
  return (
    <div className={styles.card}>
      <div className={styles.cardTitle}>{t("转化漏斗")}</div>
      {stages.map((s, i) => (
        <div key={s.key} className={styles.funnelRow}>
          <span className={styles.funnelLabel}>{s.label}</span>
          <div className={styles.funnelBarWrap}>
            <div
              className={styles.funnelBar}
              style={{ width: `${Math.max(s.ratio * 100, 3)}%`, background: COLORS[i] }}
            />
          </div>
          <span className={`${styles.funnelCount} op-tnum`} style={{ color: COLORS[i] }}>
            {s.count}
          </span>
        </div>
      ))}
    </div>
  );
}
