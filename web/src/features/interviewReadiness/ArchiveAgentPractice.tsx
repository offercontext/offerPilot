import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from 'antd';
import { t } from '@/i18n';
import { newRequestId } from '@/lib/requestId';
import { getApplicationCreationScope } from '@/services/applications';
import { createArchiveInterviewPracticeCase, getInterviewPracticeCase } from '@/services/interviewPracticeCases';
import type { ApplicationSubmissionSnapshot } from '@/types/applicationOutcome';
import type { InterviewPracticeCase } from '@/types/interviewPracticeCase';
import InterviewStudio, { type QuickPracticeStudioContext } from '../interviewStudio/InterviewStudio';

function creationKey(row: ApplicationSubmissionSnapshot) {
  return ['offerpilot:archive-practice', row.workspaceScope, row.application_id, row.id, row.resume_id, row.jd_version_id, row.resume_snapshot_hash, row.jd_snapshot_hash].join(':');
}

function verified(row: ApplicationSubmissionSnapshot, result: InterviewPracticeCase, key: string) {
  const origin = result.archive_origin;
  return result.archive_origin_status === 'verified' && result.source_status === 'current'
    && result.status === 'active' && result.idempotency_key === key && Number.isSafeInteger(result.id) && result.id > 0
    && result.resume_id === row.resume_id && result.jd_text_snapshot === row.jd_snapshot
    && origin?.schema_version === 'submission-practice-origin-v1'
    && origin.application_id === row.application_id && origin.archive_id === row.id
    && origin.resume_id === row.resume_id && origin.jd_version_id === row.jd_version_id
    && origin.resume_source_hash === row.resume_snapshot_hash && origin.jd_source_hash === row.jd_snapshot_hash;
}

// Preview is deliberately outside Studio, which starts the first question on mount.
export default function ArchiveAgentPractice({ row }: { row: ApplicationSubmissionSnapshot }) {
  const scope = row.workspaceScope;
  const resumeHash = row.resume_snapshot_hash;
  const jdHash = row.jd_snapshot_hash;
  const validHashes = !!resumeHash && !!jdHash && /^[a-f0-9]{64}$/.test(resumeHash) && /^[a-f0-9]{64}$/.test(jdHash);
  const storageKey = creationKey(row);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [studio, setStudio] = useState<QuickPracticeStudioContext>();
  const [verifiedCase, setVerifiedCase] = useState<QuickPracticeStudioContext>();
  const generation = useRef(0);
  const inFlight = useRef(false);
  const [recovering, setRecovering] = useState(() => {
    try { return !!window.sessionStorage.getItem(storageKey); } catch { return false; }
  });
  useEffect(() => () => { generation.current += 1; }, []);
  const start = async () => {
    if (inFlight.current || !scope || !validHashes || !resumeHash || !jdHash || !/^[a-zA-Z0-9_-]{1,128}$/.test(scope)) return;
    inFlight.current = true;
    const request = ++generation.current;
    const current = () => request === generation.current;
    setPending(true); setError(false); setVerifiedCase(undefined);
    try {
      if (await getApplicationCreationScope() !== scope || !current()) throw new Error('workspace');
      const original = window.sessionStorage.getItem(storageKey);
      const key = original ?? newRequestId();
      // Durable operation identity before dispatch; refuse unsafe start if storage is unavailable.
      window.sessionStorage.setItem(storageKey, key);
      setRecovering(true);
      const result = await createArchiveInterviewPracticeCase({ applicationId: row.application_id, archiveId: row.id, idempotencyKey: key, scope,
        origin: {schema_version: "submission-practice-origin-v1", application_id: row.application_id, archive_id: row.id,
          resume_id: row.resume_id, jd_version_id: row.jd_version_id, resume_source_hash: resumeHash, jd_source_hash: jdHash} });
      if (!current()) return;
      if (await getApplicationCreationScope() !== scope || !current() || !verified(row, result, key)) throw new Error('source');
      const context: QuickPracticeStudioContext = { kind: 'quick_practice', caseId: result.id, resumeId: result.resume_id, jdText: result.jd_text_snapshot,
        positionName: t("档案 #") + row.id, archiveOrigin: result.archive_origin!, archiveWorkspaceScope: scope, archiveCaseKey: key };
      if (original) setVerifiedCase(context);
      else setStudio(context);
    } catch { if (current()) setError(true); }
    finally { if (current()) { inFlight.current = false; setPending(false); } }
  };
  return <section aria-label={t('投递档案 Agent 面试')}>
    <h4>{t('投递档案 Agent 面试')}</h4>
    <p>{t('开始后将向已配置的模型发送档案中的结构化工作或项目经历、岗位描述和后续文本回答。独立联系方式字段及导入原文字段不会发送，但所选字段或回答中的文本仍会发送。同一标签页可恢复待确认的操作，没有待恢复操作则开始新的面试。本地规则练习仍可单独使用。')}</p>
    <Button disabled={!scope || !validHashes || pending || !!studio} loading={pending} onClick={() => void start()}>
      {recovering ? t('进入或恢复档案 Agent 面试') : t('开始档案 Agent 面试')}
    </Button>
    {verifiedCase && !studio && <Button disabled={pending} onClick={() => {
      if (inFlight.current) return;
      inFlight.current = true;
      const original = verifiedCase;
      setPending(true); setError(false); setVerifiedCase(undefined);
      const request = ++generation.current;
      const current = () => request === generation.current;
      void (async () => {
        try {
          const key = window.sessionStorage.getItem(storageKey);
          if (!key || await getApplicationCreationScope() !== scope || !current()) throw new Error('workspace');
          if (!original.archiveOrigin) throw new Error("source");
          const result = await getInterviewPracticeCase(original.caseId, {scope, origin: original.archiveOrigin, case_key: key});
          if (await getApplicationCreationScope() !== scope || !current() || !verified(row, result, key)
            || result.id !== original.caseId || result.archive_origin?.resume_source_hash !== original.archiveOrigin?.resume_source_hash
            || result.archive_origin?.jd_source_hash !== original.archiveOrigin?.jd_source_hash) throw new Error('source');
          setStudio(original);
        } catch { if (current()) setError(true); }
        finally { if (current()) { inFlight.current = false; setPending(false); } }
      })();
    }}>{t('进入已核对的档案面试')}</Button>}
    {error && <p role="alert">{t('无法确认原档案或请求结果。请重新打开档案或使用原尝试恢复，不会改用其他资料。')}</p>}
    {studio && createPortal(<InterviewStudio context={studio} onClose={() => setStudio(undefined)} />, document.body)}
  </section>;
}
