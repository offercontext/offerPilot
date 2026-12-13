import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Checkbox, Modal, Spin } from 'antd';
import { ArrowLeftOutlined, ArrowRightOutlined, FileDoneOutlined, FileTextOutlined } from '@ant-design/icons';
import SavedHandoff from '@/features/submissionPlan/SavedHandoff';
import { t, useLocale } from '@/i18n';
import { ConditionSummary } from '../Conditions';
import type { Resume } from '@/types/resume';
import {
  getTailoringSource, newTailoringKey, saveTailoredResume, TailoringError, type TailoringSource, type TailoringRequest,
} from '@/services/resumeTailoring';
import { termKey } from '../evidence';
import { compareRequirements } from './comparison';
import { Editor, RequirementList, type Choices } from './Editor';
import Review from './Review';
import fit from '../FitDialog.module.css';
import css from './Workspace.module.css';

const ResumeExportModal = lazy(() => import('@/components/ResumeExportModal'));

export interface WorkspaceProps {
  resumeId: number; appId: number; jdVersion: number; jd: string;
  company: string; position: string; onBack: () => void; onClose: () => void;
}

function message(kind: TailoringError['kind']) {
  return {
    stale: t('来源已变化，请返回图谱重新打开，核对岗位、简历和所选线索。'),
    changed: t('已保存的副本已变化或请求不一致，请到简历库核对。'),
    unsupported: t('这份简历含有无法导出的字段。请先在简历库整理并保存，再重新打开。'),
    characters: t('导出字体无法显示部分字符，请检查简历和新表述中的特殊符号。'),
    invalid: t('无法保存这些修改，请检查重复内容、单行长度和写入位置。'),
    unknown: t('保存结果待核对。重试会使用同一次确认，不会重复创建副本。'),
    offline: t('暂时无法读取简历和经历线索，请稍后重试。'),
  }[kind];
}

export default function Workspace(props: WorkspaceProps) {
  const { appId, jdVersion, resumeId, jd, company, position, onBack, onClose } = props;
  const locale = useLocale();
  const client = useQueryClient();
  const [source, setSource] = useState<TailoringSource>();
  const [error, setError] = useState<TailoringError['kind']>();
  const [attempt, setAttempt] = useState(0);
  const [extra, setExtra] = useState<string[]>([]);
  const [key, setKey] = useState('');
  const [choices, setChoices] = useState<Choices>(() => new Map());
  const [review, setReview] = useState(false);
  const [title, setTitle] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [frozen, setFrozen] = useState<TailoringRequest>();
  const [saved, setSaved] = useState<Resume | null>(null);
  const [exporting, setExporting] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [exit, setExit] = useState<'back' | 'close'>();
  const inFlight = useRef(false);
  const reader = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    void getTailoringSource(resumeId, appId, jdVersion, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      if (data.jd.trim() !== jd.trim() || data.company !== company || data.position !== position) {
        setError('stale');
        return;
      }
      setSource(data);
      setTitle(Array.from([data.company, data.position].filter(Boolean).join(' · ').replace(/\s+/g, ' '))
        .slice(0, 120).join('').trim());
    }).catch(cause => {
      if (!controller.signal.aborted) setError(cause instanceof TailoringError ? cause.kind : 'offline');
    });
    return () => controller.abort();
  }, [resumeId, appId, jdVersion, jd, company, position, attempt]);

  const dirty = !saved && (choices.size > 0 || extra.length > 0);
  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const rows = useMemo(() => source ? compareRequirements(source, extra) : [], [source, extra, locale]);
  const active = rows.find(row => row.key === key) ?? rows[0];
  const index = rows.indexOf(active);
  const edits = [...choices.values()].flatMap(item => item.accepted ? [item.draft] : []);
  const locked = saving || !!frozen || !!saved || error === 'changed' || error === 'stale';
  const total = edits.length;
  useLayoutEffect(() => {
    const pane = reader.current;
    if (!pane) return;
    pane.scrollTop = 0;
    // Narrow screens use the modal's single scrollbar. Reset it too so
    // "Next" shows the new requirement rather than the previous footer.
    const outer = pane.closest('.ant-modal-body');
    if (outer) outer.scrollTop = 0;
  }, [review, key, saved]);

  function leave(to: 'back' | 'close') {
    if (inFlight.current || selecting) return;
    if (dirty) setExit(to);
    else (to === 'back' ? onBack : onClose)();
  }

  async function save() {
    if (!source || inFlight.current || saved || !total || !title.trim() || !confirmed || (locked && !frozen)) return;
    const command: TailoringRequest = frozen ?? {
      application_id: appId, jd_version_id: jdVersion, source_fingerprint: source.source_fingerprint,
      confirmed: true, title: title.trim(), edits, idempotency_key: newTailoringKey(),
    };
    inFlight.current = true;
    setSaving(true);
    setError(undefined);
    try {
      const child = await saveTailoredResume(resumeId, command);
      setSaved(child);
      setFrozen(undefined);
      void client.invalidateQueries({ queryKey: ['resumes'] });
    } catch (cause) {
      const kind = cause instanceof TailoringError ? cause.kind : 'unknown';
      // Only replay the exact body if the outcome is uncertain. A new key
      // after a timeout could otherwise create a second copy.
      setFrozen(kind === 'unknown' ? command : undefined);
      setError(kind);
      if (kind !== 'invalid' && kind !== 'characters') void client.invalidateQueries({ queryKey: ['resumes'] });
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return <Modal open centered width={1080} className={fit.dialog} footer={null}
    closable={!saving && !selecting} keyboard={!saving && !selecting && !exporting && !exit} maskClosable={!saving && !selecting && !dirty}
    onCancel={() => leave('close')} title={<div className={fit.title}>{t('定制岗位简历')}<span>{company} · {position}</span></div>}>
    <div className={css.workspace}>
      <div className={css.bar}>
        <button className={css.back} type="button" disabled={saving || selecting} onClick={() => leave('back')}>
          <ArrowLeftOutlined aria-hidden />{t('返回图谱')}
        </button>
        {source && <span><FileTextOutlined aria-hidden />{source.title}</span>}
      </div>
      {!source ? <div className={css.loading}>{error ? <Alert type="warning" message={message(error)}
        action={error === 'offline' ? <Button onClick={() => { setError(undefined); setAttempt(n => n + 1); }}>{t('重试')}</Button> : undefined} />
        : <><Spin /> {t('正在本地核对经历')}</>}</div>
        : <>
          {source.empty && !saved && <Alert showIcon type="warning" message={t('原简历没有可导出的正文。新版本仅含你确认的补充内容，建议先整理原文。')} />}
          {!review ? <>
            <div className={css.split}>
              <RequirementList source={source} rows={rows} active={active} choices={choices}
                extra={extra} select={setKey} add={word => { setExtra([...extra, word]); setKey(termKey(word)); }} />
              <div className={css.reader} ref={reader}>
                <ConditionSummary jd={source.jd} content={source.content} />
                {active ? <Editor row={active} source={source} choices={choices}
                  onChange={value => { setChoices(new Map(choices).set(active.key, value)); setConfirmed(false); }}
                  next={index < rows.length - 1 ? () => setKey(rows[index + 1].key) : undefined} />
                  : <p className={css.empty}>{t('暂未识别出具体要求。请展开岗位原文，补充想对照的短语。')}</p>}
              </div>
            </div>
            <div className={css.footer}>
              <div><strong>{t('已采纳 {count} 条', { count: total })}</strong>
                <p>{t('仅对照可导出内容。线索来自上传原文、最近 20 份简历和 20 个已确认故事。')}</p></div>
              <Button type="primary" disabled={!total} onClick={() => setReview(true)}>
                {t('核对修改')}<ArrowRightOutlined aria-hidden />
              </Button>
            </div>
          </> : <>
            <div className={css.review} ref={reader}>
              <Review rows={rows} source={source} choices={choices} extra={extra} saved={saved} />
            </div>
            {error && <Alert type="warning" role="alert" showIcon message={message(error)} />}
            {saved ? <SavedHandoff job={{ appId, company, position, jdVersion, jd }} saved={saved}
              lock={setSelecting} onExport={() => setExporting(true)} /> : <div className={css.footer}>
              <div className={css.confirm}>
                <label>{t('新版本名称')}
                  <input disabled={locked} value={title} maxLength={120} onChange={e => {
                    setTitle(e.target.value); setConfirmed(false);
                  }} />
                </label>
                <Checkbox checked={confirmed} disabled={locked} onChange={e => setConfirmed(e.target.checked)}>
                  {t('我已核对修改，确认表述真实并另存为新版本。')}
                </Checkbox>
              </div>
              <div className={css.inline}>
                {!frozen && <Button disabled={saving} onClick={() => {
                  setReview(false); setConfirmed(false);
                  if (error === 'invalid' || error === 'characters') setError(undefined);
                }}>{t('返回修改')}</Button>}
                <Button type="primary" icon={<FileDoneOutlined aria-hidden />} loading={saving}
                  disabled={!confirmed || !title.trim() || (locked && !frozen)} onClick={() => void save()}>
                  {frozen ? t('重试本次保存') : t('保存为新版本')}
                </Button>
              </div>
            </div>}
          </>}
        </>}
    </div>
    {saved && exporting && <Suspense fallback={<Spin />}>
      <ResumeExportModal resume={saved} blocked={false} onClose={() => setExporting(false)} />
    </Suspense>}
    {exit && <Modal open centered title={frozen ? t('离开本次核对？') : t('放弃本次修改？')}
      okText={frozen ? t('离开核对') : t('放弃修改')} cancelText={t('继续核对')}
      onCancel={() => setExit(undefined)} onOk={exit === 'back' ? onBack : onClose}>
      {frozen ? t('保存结果尚未确认。离开后请先到简历库查看，避免重复创建。')
        : t('离开后不会保留未保存的表述和练习。')}
    </Modal>}
  </Modal>;
}
