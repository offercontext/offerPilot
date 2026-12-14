import { t, useLocale } from '@/i18n';
import { formatPipelineHealthLabel, type PipelineHealth } from '@/lib/pipelineInsights';
import styles from '../dashboard.module.css';

interface Props {
  health: PipelineHealth;
}

function rhythmCopy(health: PipelineHealth): string {
  if (health.label === 'critical') return t("优先处理高风险推荐，再安排投递和复盘。");
  if (health.label === 'watch') return t("当前有需要关注的风险，建议把最靠前的推荐先推进。");
  return t("当前节奏稳定，继续保持投递、复盘和练习的闭环。");
}

export default function WeeklyRhythm({ health }: Props) {
  useLocale();
  return (
    <div className={styles.rhythmCard}>
      <div className={styles.cardTitle}>{t("本周节奏")}</div>
      <div className={styles.rhythmTrack} aria-hidden="true">
        <div className={styles.rhythmBar} style={{ width: `${health.score}%` }} />
      </div>
      <div className={styles.rhythmMeta}>
        <span className="op-tnum">
          {t("本周标记已投递：{weeklyApplications}/{weeklyTarget}", { weeklyApplications: health.weeklyApplications, weeklyTarget: health.weeklyTarget })}</span>
        <span>{formatPipelineHealthLabel(health.label)}</span>
      </div>
      <p className={styles.rhythmText}>{rhythmCopy(health)}</p>
    </div>
  );
}
