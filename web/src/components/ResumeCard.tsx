import { t, useLocale } from '@/i18n';
import { Button, Dropdown, Progress, Tag, Tooltip } from 'antd';
import { CopyOutlined, DeleteOutlined, EditOutlined, FileTextOutlined, MoreOutlined, StarOutlined, SwapOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import type { Resume } from '@/types/resume';
import { formatResumeLineage, resumeDisplayTitle } from '@/features/materialSurfaces/materialLabels';
import { resolveResumeLineage } from '@/features/materialSurfaces/resumeLineage';
import { createPilotAttachmentDragBinding } from './PilotAttachmentHandle';
import styles from './ResumeLibraryView.module.css';

interface Props {
  resume: Resume;
  onEdit: (id: number) => void;
  onSetMaster: (id: number) => void;
  onCopy: (id: number) => void;
  onDelete: (id: number) => void;
  onCompare?: (id: number) => void;
  onAttachToPilot?: (attachment: import('@/types/chat').PilotContextAttachment) => void;
  resumes?: readonly Resume[];
}
const SECTION_LABELS: Record<string, string> = {
  get career_intent() { return t("求职意向"); }, get contact() { return t("联系方式"); },
  get education() { return t("教育经历"); }, get experience() { return t("工作经历"); },
  get projects() { return t("项目经历"); }, get skills() { return t("技能清单"); },
};
const SOURCE_LABELS: Record<string, string> = {
  get manual() { return t("手动创建"); }, get dialog() { return t("Pilot 对话"); },
  get upload() { return t("PDF 上传"); }, get sample() { return t("样例开始"); }, get sample_copy() { return t("样例副本"); },
};

export default function ResumeCard({ resume, onEdit, onSetMaster, onCopy, onDelete, onCompare, onAttachToPilot, resumes }: Props) {
  useLocale();
  const title = resumeDisplayTitle(resume);
  const lineage = resolveResumeLineage(resumes ?? [resume], resume.id);
  const isBase = lineage.kind === 'base';
  const canCreateLineage = lineage.kind !== 'relationship_unknown';
  const completion = Math.max(0, Math.min(100, resume.completion_percent ?? 0));
  const missing = (resume.missing_sections ?? []).map((key) => SECTION_LABELS[key] ?? key);
  const dragBinding = onAttachToPilot ? createPilotAttachmentDragBinding({ kind: 'resume', id: String(resume.id), label: title }) : undefined;
  const menu = [
    { key: 'copy', label: t("复制"), icon: <CopyOutlined />, disabled: !canCreateLineage, title: !canCreateLineage ? t("关系待确认，暂不能复制") : undefined, onClick: () => onCopy(resume.id) },
    ...(!isBase ? [{ key: 'base', label: t("设为基础简历"), icon: <StarOutlined />, disabled: !canCreateLineage, title: !canCreateLineage ? t("关系待确认，暂不能设为基础简历") : undefined, onClick: () => onSetMaster(resume.id) }] : []),
    { key: 'delete', label: t("删除"), icon: <DeleteOutlined />, danger: true, disabled: isBase, title: isBase ? t("基础简历不可删除") : undefined, onClick: () => onDelete(resume.id) },
  ];
  return <article className={styles.resumeRow} {...dragBinding}>
    <span className={styles.resumeIcon} data-upload={resume.source === 'upload'} aria-hidden="true"><FileTextOutlined /></span>
    <div className={styles.resumeIdentity}>
      <strong>{title}</strong>
      <small>{SOURCE_LABELS[resume.source] ?? t("来源待确认")} · {t("创建于 ")}{dayjs(resume.created_at).format('M/D')}</small>
      {lineage.kind === 'job_variant' && <small>{formatResumeLineage(lineage)}</small>}
    </div>
    <Tag className={styles.resumeKind} color={isBase ? 'purple' : lineage.kind === 'relationship_unknown' ? 'warning' : undefined}>
      {t(lineage.label)}
    </Tag>
    <div className={styles.resumeProgress}>
      <div><span>{resume.is_complete ? t("结构完整") : missing.length ? t("待补：") + missing.join('、') : t("待补全")}</span><strong>{completion}%</strong></div>
      <Progress percent={completion} showInfo={false} size="small" strokeColor={resume.is_complete ? 'var(--op-success)' : 'var(--op-primary)'} />
    </div>
    <div className={styles.resumeActions}>
      {onCompare && <Button autoInsertSpace={false} icon={<SwapOutlined />} onClick={() => onCompare(resume.id)}>{t("对比版本")}</Button>}
      <Button autoInsertSpace={false} type={resume.is_complete ? 'default' : 'primary'} icon={<EditOutlined aria-hidden="true" />} onClick={() => onEdit(resume.id)}>{resume.is_complete ? t("编辑") : t("补全")}</Button>
      <Dropdown trigger={['click']} menu={{ items: menu }}>
        <Tooltip title={t("更多操作")}><Button autoInsertSpace={false} type="text" icon={<MoreOutlined />} aria-label={t("更多操作")} /></Tooltip>
      </Dropdown>
    </div>
  </article>;
}
