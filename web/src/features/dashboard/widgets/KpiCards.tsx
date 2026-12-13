import { t, useLocale } from '@/i18n';
import type { Kpis } from '@/lib/insights';
import styles from '../dashboard.module.css';

export default function KpiCards({ kpis }: { kpis: Kpis }) {
  useLocale();
  const cards = [
    { label: t("岗位总数"), value: kpis.total, hint: kpis.weeklyDelta > 0 ? t("近 7 天 +{value0}", { value0: kpis.weeklyDelta }) : t("近 7 天无新增"), up: kpis.weeklyDelta > 0 },
    { label: t("面试中"), value: kpis.interviewing, hint: t("进行中"), up: false },
    { label: 'Offer', value: kpis.offers, hint: kpis.offers > 0 ? t("已到手") : t("继续冲"), up: kpis.offers > 0 },
    { label: t("推进或结束占比"), value: `${Math.round(kpis.progressedOrClosedShare * 100)}%`, hint: t("笔试、面试、Offer 或结束"), up: false },
  ];
  return (
    <div className={styles.kpiRow}>
      {cards.map((c) => (
        <div key={c.label} className={styles.card}>
          <div className={styles.kpiLabel}>{c.label}</div>
          <div className={`${styles.kpiValue} op-tnum`}>{c.value}</div>
          <div className={`${styles.kpiHint} ${c.up ? styles.up : styles.muted}`}>{c.hint}</div>
        </div>
      ))}
    </div>
  );
}
