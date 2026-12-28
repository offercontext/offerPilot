import { lazy, Suspense, useMemo, useState } from 'react';
import { Button, Checkbox, Spin } from 'antd';
import { CheckCircleFilled, FilePdfOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import { t } from '@/i18n';
import { newRequestId } from '@/lib/requestId';
import type { Candidate, Intent, Plan } from '@/services/submissionPlan';
import { ArchivedResume, ArchivedMaterial } from '../interviewReadiness/SavedSubmissionMaterials';
import archiveStyles from '../interviewReadiness/InterviewReadinessCenter.module.css';
import { makeSelection, materialLabel, reviewRows } from './review';
import { ConditionSummary } from '../personalFit/Conditions';
import { countChoiceLabel } from '../personalFit/evidence';
import css from './Plan.module.css';

const ResumeExportModal = lazy(() => import('@/components/ResumeExportModal'));

function localMinute() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function Coverage({ item }: { item: Candidate }) {
  const rows = useMemo(() => reviewRows(item), [item]);
  if (!rows.length) return <p>{t('未识别出可对照的关键词，请自行核对岗位原文。')}</p>;
  return <section className={css.coverage}>
    {[false, true].map(optional => {
      const group = rows.filter(row => row.optional === optional);
      if (!group.length) return null;
      const count = group.filter(row => row.state === 'covered').length;
      return <div key={String(optional)}>
        <h4>{optional ? t('加分或可替代项') : t('主要要求')}
          <span>{t('有经历回应 {count}/{total}', { count, total: group.length })}</span></h4>
        <div className={css.track}><div style={{ width: (count / group.length * 100) + '%' }} /></div>
        {group.map(row => <details key={row.key} className={css.requirement}>
          <summary><strong>{row.choice ? t('任选一项') + ' · ' + row.choice : row.label}</strong>
            <span data-state={row.state}>{row.countChoice ? countChoiceLabel(row.countChoice) : row.state === 'covered' ? <><CheckCircleFilled aria-hidden /> {t('有经历回应')}</>
              : row.state === 'review' ? t('岗位要求待核对') : row.mention ? t('仅有提及') : t('未找到回应')}</span></summary>
          <p>{row.jd}</p>
          {row.countChoice && <p>{countChoiceLabel(row.countChoice)} · {t('只计有明确使用依据的不同选项；未核实不等于未掌握。')}</p>}
          {row.state === 'review' && !row.countChoice && <p>{t('这项实践要求暂不能自动判断，请核对原文，不代表缺少经历。')}</p>}
          {(row.current || row.mention) && <blockquote>{row.current?.text ?? row.mention}</blockquote>}
        </details>)}
      </div>;
    })}
  </section>;
}

interface CheckProps {
  item: Candidate; plan: Plan; busy: boolean; blocked: boolean;
  submit: (intent: Intent) => void;
  onExportChange: (visible: boolean) => void;
  onChangeResume?: () => void;
}

export default function Checks({ item, plan, busy, blocked, submit, onExportChange, onChangeResume }: CheckProps) {
  const [include, setInclude] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [when, setWhen] = useState(localMinute);
  const [preview, setPreview] = useState(false);
  const reference = useMemo(() => ({ id: item.resume_id }), [item.resume_id]);
  const row = plan.selection;
  const current = row?.state === 'ready' && item.resume_id === row.resume_id && item.jd_version_id === row.jd_version_id;
  const material = item.material;
  const validTime = Number.isFinite(Date.parse(when)) && Date.parse(when) <= Date.now();
  const disabled = busy || blocked || preview;

  function commit() {
    if (disabled) return;
    if (!current) return submit(makeSelection(item));
    if (!agreed || !validTime || (include && material.state !== 'ready')) return;
    submit({ action: 'confirm', body: {
      selection_id: row.id, review_hash: item.review_hash, confirmed: true,
      idempotency_key: newRequestId(), include_material: include, submitted_at: new Date(when).toISOString(),
    } });
  }

  return <>
    <div className={css.version}>
      <div><span>{current ? t('选用版本') : t('待选版本')} #{item.resume_id} · JD v{item.jd_version_number}</span>
        <strong>{item.resume_title}</strong></div>
      <Button disabled={disabled} icon={<FilePdfOutlined aria-hidden />}
        onClick={() => { setPreview(true); onExportChange(true); }}>{t('预览与导出')}</Button>
    </div>
    <div className={css.review}>
      <div>
        <ConditionSummary jd={item.jd_text} content={item.content} />
        <Coverage item={item} />
        <p className={css.note}>{t('根据岗位描述和简历可导出内容自动对照。展开查看依据，缺少关键词也可以投递。')}</p>
      </div>
      <section className={css.checklist}>
        <h4>{t('归档内容')}</h4>
        <div className={css.sources}>
          <details><summary>{t('核对简历正文')}</summary>
            <div className={archiveStyles.savedSubmission}><ArchivedResume resume={item.content} /></div></details>
          <details><summary>{t('岗位原文')} · JD v{item.jd_version_number}</summary><p>{item.jd_text}</p></details>
          {material.state === 'ready' ? <details><summary>{t('核对材料包')} #{material.id}</summary>
            <div className={archiveStyles.savedSubmission}><ArchivedMaterial value={material.content} /></div></details>
            : <span>{materialLabel(material.state)} · {t('仅归档简历和岗位描述')}</span>}
        </div>
        {current ? <div className={css.consent}>
          <label className={css.date}>{t('实际投递时间')}
            <input type="datetime-local" value={when} max={localMinute()} disabled={disabled}
              onChange={event => { setWhen(event.target.value); setAgreed(false); }} /></label>
          {!validTime && <span role="alert">{t('请填写不晚于现在的时间。')}</span>}
          {material.state === 'ready' && <Checkbox checked={include} disabled={disabled}
            onChange={event => { setInclude(event.target.checked); setAgreed(false); }}>
            {t('我实际使用了材料包 #{id}，一并归档', { id: material.id! })}</Checkbox>}
          <Checkbox checked={agreed} disabled={disabled || !validTime} onChange={event => setAgreed(event.target.checked)}>
            {t('我已实际投递上述版本，确认保存只读档案。')}</Checkbox>
          <p>{plan.status === 'pending'
            ? t('确认后将岗位更新为已投递，并在时间线记录此次投递。不会向企业发送材料。')
            : t('确认后保留当前岗位阶段，并在时间线记录此次投递。不会向企业发送材料。')}</p>
        </div> : <p className={css.note}>{row?.state === 'archived'
          ? t('将开始准备下一次投递，已归档的材料会保留。')
          : row ? t('将替换本次选用的版本，原简历和材料包保持不变。')
            : t('选用后可继续核对材料，岗位阶段保持不变。')}</p>}
        <div className={css.actions}>
          {onChangeResume && <Button type="link" className={css.change} disabled={disabled}
            onClick={onChangeResume}>{t('更换简历')}</Button>}
          <Button type="primary" loading={busy} icon={<SafetyCertificateOutlined aria-hidden />}
            disabled={disabled || (current && (!validTime || !agreed))} onClick={commit}>
            {current ? t('确认已投递并归档') : row?.state === 'archived' ? t('确认准备另一版')
              : row ? t('确认重新选用') : t('用于本次投递')}</Button>
        </div>
      </section>
    </div>
    {preview && <Suspense fallback={<Spin />}>
      <ResumeExportModal resume={reference} blocked={blocked}
        onClose={() => { setPreview(false); onExportChange(false); }} />
    </Suspense>}
  </>;
}
