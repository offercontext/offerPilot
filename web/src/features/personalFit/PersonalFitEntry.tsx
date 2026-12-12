import { lazy, Suspense, useState } from 'react';
import { t, useLocale } from '@/i18n';
import type { Application } from '@/types/application';
import type { Resume } from '@/types/resume';
import type { ReviewCitations } from './reviewCitations';
import styles from './PersonalFitEntry.module.css';

const FitDialog = lazy(() => import('./FitDialog'));

export interface FitInputs {
  application: Application;
  jd: string;
  jdVersionId: number;
  resumes: Resume[];
  suggestedResumeId?: number;
  citations?: ReviewCitations;
  onReview?: () => void;
  onMaterials?: (resumeId: number) => void;
  onInterview?: (resumeId: number) => void;
}

export default function PersonalFitEntry(props: FitInputs) {
  useLocale();
  const [open, setOpen] = useState(false);
  // A selection and any later handoff must identify exactly one visible CV.
  const counts = new Map<number, number>();
  for (const row of props.resumes) {
    if (row) counts.set(row.id, (counts.get(row.id) ?? 0) + 1);
  }
  const resumes = props.resumes.filter((row: Resume & { deleted?: boolean; hidden?: boolean; visible?: boolean }) =>
    row && Number.isSafeInteger(row.id) && row.id > 0 && counts.get(row.id) === 1
    && row.deleted_at == null && !row.deleted && !row.hidden && row.visible !== false && row.content_json);
  const ready = resumes.length > 0;
  return <div className={styles.entry}>
    <svg viewBox="0 0 48 48" aria-hidden="true">
      {[0, 60, 120].map(angle => <ellipse key={angle} cx="24" cy="24" rx="21" ry="9.5"
        transform={'rotate(' + angle + ' 24 24)'} stroke="currentColor" fill="none" strokeWidth="1.35" />)}
      <circle cx="24" cy="24" r="4" fill="currentColor" />
    </svg>
    <div>
      <strong>{t('与你的匹配情况')}</strong>
      <p>{ready ? t('在本页对照当前岗位、简历和已确认的目标与偏好。') : t('添加简历后，可对照岗位要求与个人偏好。')}</p>
    </div>
    {ready && <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {t('查看匹配图谱')} <span aria-hidden>↗</span>
    </button>}
    {open && ready && <Suspense fallback={<span role="status">{t('正在加载图谱')}</span>}>
      <FitDialog {...props} resumes={resumes} onClose={() => setOpen(false)} />
    </Suspense>}
  </div>;
}
