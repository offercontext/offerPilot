import { t, useLocale, getLocale } from '@/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createInterviewPreparationProposal,
  getInterviewPreparationProposal,
  listInterviewPreparationProposals,
  InterviewPreparationProposalError,
} from '@/services/interviewPreparationProposals';
import type {
  CreateInterviewPreparationProposalInput,
  InterviewPreparationItem,
  InterviewPreparationProposal,
} from '@/types/interviewPreparationProposal';
import { ReadinessFeedbackAdvisory } from '@/features/reviewReadiness/ReadinessFeedbackAdvisory';
import type { ReadinessPracticeLaunch } from '@/features/reviewReadiness/contracts';
import { SourceStateTag } from './ui/SourceStateTag';
import workflowStyles from './ui/WorkflowSurface.module.css';
import { evidenceLocationLabel, evidenceSourceLabel } from '@/lib/evidencePresentation';
import { EvidenceTechnicalDetails } from './ui/EvidenceTechnicalDetails';
import styles from './InterviewForms.module.css';

export interface InterviewPreparationDrawerContext {
  applicationId: number;
  eventId: number;
  resumeId: number;
  jdText: string;
  jdVersionId?: number | null;
  knowledgeSelections: Array<Record<string, unknown>>;
  userAssertions: string[];
}

export interface InterviewPreparationAttemptState {
  key: string;
  result_unknown: boolean;
}

export interface InterviewPreparationKnowledgeOption {
  note_version_id: number;
  evidence_id: string;
  label?: string;
  excerpt: string;
}

export interface InterviewPreparationDraft {
  attemptState: InterviewPreparationAttemptState;
  resumeId: number;
  jdText: string;
  jdVersionId?: number | null;
  assertionsText: string;
  knowledgeSelections: Array<Record<string, unknown>>;
  readinessFeedbackSelection?: { present: true; orderedVersionIds: number[] };
}

interface Props {
  open: boolean;
  context: InterviewPreparationDrawerContext;
  onClose: () => void;
  onAttemptStateChange?: (state: { key: string; result_unknown: boolean } | null) => void;
  attemptState?: InterviewPreparationAttemptState;
  initialProposal?: InterviewPreparationProposal | null;
  resumeOptions?: Array<{ id: number; title?: string; name?: string }>;
  knowledgeOptions?: InterviewPreparationKnowledgeOption[];
  draft?: InterviewPreparationDraft;
  onDraftChange?: (draft: InterviewPreparationDraft | null) => void;
  onOpenPractice?: (launch: ReadinessPracticeLaunch) => void;
  ownerGeneration?: number;
}

const SECTION_LABELS: Array<[keyof InterviewPreparationProposal['proposal'], string]> = [
  ['preparation_directions', '准备方向'],
  ['story_prompts', '经历故事提示'],
  ['review_points', '建议复习的知识点'],
  ['interviewer_questions', '可以向面试官确认的问题'],
  ['items_to_clarify', '当前资料不足，需要确认的信息'],
];

function newAttemptKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `interview-preparation-${Date.now()}`;
}

function safeErrorMessage(error: unknown): string {
  const typedError = error instanceof InterviewPreparationProposalError ? error : null;
  const errorRecord = typeof error === 'object' && error !== null ? error as Record<string, unknown> : null;
  const code = typedError?.code ?? (typeof errorRecord?.code === 'string' ? errorRecord.code : null);
  const status = typedError?.status ?? (typeof errorRecord?.status === 'number' ? errorRecord.status : 0);
  if (typedError || errorRecord) {
    if (code === 'interview_preparation_provider_error' || status === 502) {
      return 'AI 服务暂不可用，请稍后重试。';
    }
    if (code === 'interview_preparation_application_not_found') {
      return '该投递已不可见，请重新打开。';
    }
    if (code === 'interview_preparation_source_conflict') {
      return '准备依据已变化，请重新确认输入。';
    }
    if (status === 422) return '面试准备输入无法验证，请检查后重试。';
    if (status === 409) return '本次面试准备尝试已冲突，请重新开始。';
  }
  return '面试准备建议暂时不可用，请稍后重试。';
}

function aiDisclosureCopy(hasSelectedReadinessFeedback: boolean): string {
  const providerInputs = hasSelectedReadinessFeedback
    ? t("JD、所选简历、已确认 Knowledge Evidence，以及所选复盘准备重点会发送给 AI。所选复盘准备重点包含准备重点正文、用户备注、证据片段和来源轮次/类型")
    : t("仅 JD、所选简历和已确认 Knowledge Evidence 会发送给 AI");
  return t("{inputs}；用户断言仅保存于本次快照，不会发送给 AI，也不作为建议依据。", { inputs: providerInputs });
}

function Evidence({ item }: { item: InterviewPreparationItem }) {
  useLocale();
  return (
    <details className={styles.evidence}>
      <summary>{t("查看依据")}</summary>
      {item.evidence_refs.map((ref, index) => (
        <div key={`${ref.source}-${ref.path}-${index}`}>
          <strong>{evidenceSourceLabel(ref.source)} · {evidenceLocationLabel(ref.source, ref.path)}</strong>
          <blockquote>{ref.excerpt}</blockquote>
          <EvidenceTechnicalDetails path={ref.path} />
        </div>
      ))}
    </details>
  );
}

export default function InterviewPreparationProposalDrawer({
  open,
  context,
  onClose,
  onAttemptStateChange,
  attemptState,
  initialProposal = null,
  resumeOptions = [],
  knowledgeOptions = [],
  draft,
  onDraftChange,
  onOpenPractice,
  ownerGeneration = 1,
}: Props) {
  useLocale();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<InterviewPreparationProposal | null>(initialProposal);
  const [attemptKey, setAttemptKey] = useState(() => draft?.attemptState.key ?? attemptState?.key ?? newAttemptKey());
  const [resumeId, setResumeId] = useState(draft?.resumeId ?? context.resumeId);
  const [{ jdText, jdVersionId }, setJdSource] = useState(() => ({
    jdText: draft?.jdText ?? context.jdText,
    // A draft's text and version are one source, including legacy/unknown
    // drafts with no version. Never pair that text with the current version.
    jdVersionId: draft ? draft.jdVersionId ?? null : context.jdVersionId ?? null,
  }));
  const [assertionsText, setAssertionsText] = useState(draft?.assertionsText ?? context.userAssertions.join('\n'));
  const [history, setHistory] = useState<InterviewPreparationProposal[]>([]);
  const [selectedEvidenceIds, setSelectedEvidenceIds] = useState<string[]>(() =>
    (draft?.knowledgeSelections ?? context.knowledgeSelections).flatMap((selection) =>
      Array.isArray(selection.evidence_ids)
        ? selection.evidence_ids.filter((value): value is string => typeof value === 'string')
        : [],
    ),
  );
  const [readinessSelectionPresent, setReadinessSelectionPresent] = useState(
    () => draft?.readinessFeedbackSelection?.present === true,
  );
  const [selectedReadinessVersionIds, setSelectedReadinessVersionIds] = useState<number[]>(
    () => draft?.readinessFeedbackSelection?.orderedVersionIds ?? [],
  );
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const suppressDraftPersistence = useRef(false);
  const mountedRef = useRef(false);
  const activeAttemptKeyRef = useRef<string | null>(null);
  const activeAttemptGenerationRef = useRef(0);
  const activeAttemptDraftRef = useRef<InterviewPreparationDraft | null>(null);
  const readinessContractReadyRef = useRef(readinessSelectionPresent);
  const resultUnknownRef = useRef(false);
  const onAttemptStateChangeRef = useRef(onAttemptStateChange);
  const onDraftChangeRef = useRef(onDraftChange);
  onAttemptStateChangeRef.current = onAttemptStateChange;
  onDraftChangeRef.current = onDraftChange;
  const hasInput = Boolean(resumeId && jdVersionId);
  const resultUnknown = attemptState?.result_unknown ?? draft?.attemptState.result_unknown ?? false;
  resultUnknownRef.current = resultUnknown;
  const isSafeEmpty = proposal?.proposal_status === 'safe_empty';

  useEffect(() => {
    // The owner may mount before its current-JD query resolves. Fill only a
    // missing source; selected versions and unknown attempts stay frozen.
    if (!open || busy || resultUnknown || jdText !== '' || jdVersionId !== null) return;
    if (!context.jdText.trim() || !context.jdVersionId) return;
    setJdSource({ jdText: context.jdText, jdVersionId: context.jdVersionId });
  }, [busy, context.jdText, context.jdVersionId, jdText, jdVersionId, open, resultUnknown]);

  useEffect(() => {
    if (!open) return;
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frame = window.requestAnimationFrame(() => headingRef.current?.focus());
    return () => {
      window.cancelAnimationFrame(frame);
      const target = returnFocusRef.current;
      if (target?.isConnected) target.focus();
    };
  }, [context.applicationId, context.eventId, open]);
  const setJdText = (value: string) => {
    if (!jdVersionId) setJdSource({ jdText: value, jdVersionId: null });
  };
  const input = useMemo<CreateInterviewPreparationProposalInput>(() => {
    const base = {
      application_id: context.applicationId,
      event_id: context.eventId,
      resume_id: resumeId,
      jd_version_id: jdVersionId ?? 0,
      knowledge_selections: knowledgeOptions.length > 0
      ? knowledgeOptions
        .filter((option) => selectedEvidenceIds.includes(option.evidence_id))
        .reduce<Array<{ note_version_id: number; evidence_ids: string[] }>>((groups, option) => {
          const group = groups.find((item) => item.note_version_id === option.note_version_id);
          if (group) group.evidence_ids.push(option.evidence_id);
          else groups.push({ note_version_id: option.note_version_id, evidence_ids: [option.evidence_id] });
          return groups;
        }, [])
        : context.knowledgeSelections,
      user_assertions: assertionsText.split('\n').map((value) => value.trim()).filter(Boolean),
      idempotency_key: attemptKey,
    };
    return readinessSelectionPresent
      ? { ...base, readiness_feedback_version_ids: [...selectedReadinessVersionIds] }
      : base;
  }, [assertionsText, attemptKey, context, jdVersionId, knowledgeOptions, readinessSelectionPresent, resumeId, selectedEvidenceIds, selectedReadinessVersionIds]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const key = activeAttemptKeyRef.current;
      if (!key) return;
      activeAttemptGenerationRef.current += 1;
      activeAttemptKeyRef.current = null;
      onAttemptStateChangeRef.current?.({ key, result_unknown: true });
      const activeDraft = activeAttemptDraftRef.current;
      if (activeDraft) {
        onDraftChangeRef.current?.({
          ...activeDraft,
          attemptState: { key, result_unknown: true },
        });
      }
    };
  }, []);

  const previousOpenRef = useRef(open);
  useEffect(() => {
    const wasOpen = previousOpenRef.current;
    previousOpenRef.current = open;
    if (wasOpen && !open) {
      const key = activeAttemptKeyRef.current;
      if (!key) return;
      activeAttemptGenerationRef.current += 1;
      activeAttemptKeyRef.current = null;
      setBusy(false);
      onAttemptStateChangeRef.current?.({ key, result_unknown: true });
      const activeDraft = activeAttemptDraftRef.current;
      if (activeDraft) {
        onDraftChangeRef.current?.({
          ...activeDraft,
          attemptState: { key, result_unknown: true },
        });
      }
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    void listInterviewPreparationProposals(context.applicationId)
      .then((items) => setHistory(items.filter((item) => item.event_id === context.eventId)))
      .catch(() => undefined);
  }, [context.applicationId, open]);

  useEffect(() => {
    if (!open || !onDraftChange || suppressDraftPersistence.current) {
      suppressDraftPersistence.current = false;
      return;
    }
    onDraftChange({
      attemptState: { key: attemptKey, result_unknown: resultUnknown },
      resumeId,
      jdText,
      jdVersionId,
      assertionsText,
      knowledgeSelections: input.knowledge_selections,
      ...(readinessSelectionPresent
        ? { readinessFeedbackSelection: { present: true as const, orderedVersionIds: [...selectedReadinessVersionIds] } }
        : {}),
    });
  }, [assertionsText, attemptKey, input.knowledge_selections, jdText, jdVersionId, onDraftChange, open, readinessSelectionPresent, resultUnknown, resumeId, selectedReadinessVersionIds]);

  if (!open) return null;

  const generate = async () => {
    // 业务地图：docs/architecture/code-map/interview.md（准备建议）。
    // unknown/pending 要带原 key 和冻结草稿恢复，不能把未确认结果当成新生成。
    // 回归入口：InterviewPreparationProposalDrawer.interaction.test.tsx。
    if (!hasInput || busy) return;
    const frozenUnknownDraft = resultUnknown
      ? activeAttemptDraftRef.current ?? draft ?? null
      : null;
    // 字段缺省（V1）与显式空选择（V2）是不同契约；恢复时不能被晚到的选项查询升级。
    const selectionPresentForRequest = frozenUnknownDraft
      ? frozenUnknownDraft.readinessFeedbackSelection?.present === true
      : readinessSelectionPresent || readinessContractReadyRef.current;
    const selectionForRequest = frozenUnknownDraft?.readinessFeedbackSelection?.orderedVersionIds
      ?? selectedReadinessVersionIds;
    if (!window.confirm(t("{disclosure}是否继续？", { disclosure: aiDisclosureCopy(
      selectionPresentForRequest && selectionForRequest.length > 0,
    ) }))) return;
    const requestInput = selectionPresentForRequest
      ? { ...input, readiness_feedback_version_ids: [...selectionForRequest] }
      : Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'readiness_feedback_version_ids')) as CreateInterviewPreparationProposalInput;
    const requestKey = attemptKey;
    const requestGeneration = activeAttemptGenerationRef.current + 1;
    // key 标识后端尝试，generation 标识本次组件请求；同 key 的重试也要隔离迟到响应。
    activeAttemptGenerationRef.current = requestGeneration;
    activeAttemptKeyRef.current = requestKey;
    const requestDraft: InterviewPreparationDraft = {
      attemptState: { key: requestKey, result_unknown: false },
      resumeId,
      jdText,
      jdVersionId,
      assertionsText,
      knowledgeSelections: input.knowledge_selections,
      ...(selectionPresentForRequest
        ? { readinessFeedbackSelection: { present: true as const, orderedVersionIds: [...selectionForRequest] } }
        : {}),
    };
    activeAttemptDraftRef.current = requestDraft;
    onAttemptStateChangeRef.current?.({ key: requestKey, result_unknown: false });
    onDraftChangeRef.current?.(requestDraft);
    setBusy(true);
    setError(null);
    suppressDraftPersistence.current = false;
    try {
      const result = await createInterviewPreparationProposal(requestInput);
      // 关闭、卸载或已发起新一代请求后，旧响应不得清掉新草稿或替换当前结果。
      if (
        !mountedRef.current
        || activeAttemptGenerationRef.current !== requestGeneration
        || activeAttemptKeyRef.current !== requestKey
      ) return;
      if ('proposal' in result) {
        setProposal(result);
        onAttemptStateChangeRef.current?.(null);
        suppressDraftPersistence.current = true;
        onDraftChangeRef.current?.(null);
        activeAttemptDraftRef.current = null;
        setAttemptKey(newAttemptKey());
        if (readinessContractReadyRef.current) setReadinessSelectionPresent(true);
      } else {
        onAttemptStateChangeRef.current?.({ key: requestKey, result_unknown: true });
        const unknownDraft = { ...requestDraft, attemptState: { key: requestKey, result_unknown: true } };
        activeAttemptDraftRef.current = unknownDraft;
        onDraftChangeRef.current?.(unknownDraft);
      }
    } catch (caught) {
      if (
        !mountedRef.current
        || activeAttemptGenerationRef.current !== requestGeneration
        || activeAttemptKeyRef.current !== requestKey
      ) return;
      const typedError = caught instanceof InterviewPreparationProposalError ? caught : null;
      // 网络/Provider/5xx 无法证明后端没有受理，保留原尝试供重试；确定失败才清理。
      const unknown =
        !typedError
        || typedError.code === null
        || typedError.code === 'interview_preparation_provider_error'
        || typedError.status >= 500;
      if (unknown) {
        onAttemptStateChangeRef.current?.({ key: requestKey, result_unknown: true });
        const unknownDraft = { ...requestDraft, attemptState: { key: requestKey, result_unknown: true } };
        activeAttemptDraftRef.current = unknownDraft;
        onDraftChangeRef.current?.(unknownDraft);
      } else {
        onAttemptStateChangeRef.current?.(null);
        suppressDraftPersistence.current = true;
        onDraftChangeRef.current?.(null);
        activeAttemptDraftRef.current = null;
        setAttemptKey(newAttemptKey());
        if (readinessContractReadyRef.current) setReadinessSelectionPresent(true);
      }
      setError(safeErrorMessage(caught));
    } finally {
      if (
        mountedRef.current
        && activeAttemptGenerationRef.current === requestGeneration
        && activeAttemptKeyRef.current === requestKey
      ) {
        activeAttemptKeyRef.current = null;
        setBusy(false);
      }
    }
  };

  const handleClose = () => {
    // 关闭抽屉只放弃本次 UI 响应所有权，不代表后端生成已取消；把在途草稿保存为未知。
    const key = activeAttemptKeyRef.current;
    if (key) {
      activeAttemptGenerationRef.current += 1;
      activeAttemptKeyRef.current = null;
      setBusy(false);
      onAttemptStateChangeRef.current?.({ key, result_unknown: true });
      const activeDraft = activeAttemptDraftRef.current;
      if (activeDraft) {
        onDraftChangeRef.current?.({
          ...activeDraft,
          attemptState: { key, result_unknown: true },
        });
      }
      activeAttemptDraftRef.current = null;
    }
    onClose();
  };

  return (
    <section aria-label={t("面试准备建议")} className={styles.proposal}>
      <header className={workflowStyles.sectionHeader}>
        <div>
          <h2 ref={headingRef} tabIndex={-1}>{t("面试准备建议")}</h2>
          <p className={workflowStyles.mutedText}>{t("围绕当前面试事件，生成可审阅、可引用的准备建议。")}</p>
          <p className={workflowStyles.mutedText}>{aiDisclosureCopy(
            readinessSelectionPresent && selectedReadinessVersionIds.length > 0,
          )}</p>
        </div>
      </header>
      <div data-testid="interview-preparation-source-panel" className={workflowStyles.section}>
      {jdText.trim() && jdVersionId && (
        <div className={workflowStyles.metaRow}>
          {jdText.trim() ? <SourceStateTag state="current" detail={t("本次输入的岗位描述")} /> : null}
          {resumeId > 0 ? <SourceStateTag state="current" detail={t("本次选定的简历")} /> : null}
        </div>
      )}
      {resultUnknown && (
        <p role="status">{t("上次请求结果待确认，请使用原尝试重试；请不要修改输入。")}</p>
      )}
      <dl>
        <dt>{t("岗位描述")}</dt><dd>{jdText || t("尚未填写")}</dd>
        <dt>{t("选定简历")}</dt><dd>{resumeOptions.find((resume) => resume.id === resumeId)?.title || resumeOptions.find((resume) => resume.id === resumeId)?.name || (resumeId ? t("简历 {resumeId}", { resumeId }) : t("尚未选择"))}</dd>
        <dt>{t("已确认 Knowledge Evidence")}</dt><dd>{selectedEvidenceIds.length} {t("条")}</dd>
      </dl>
      </div>
      {knowledgeOptions.length > 0 && (
        <fieldset className={workflowStyles.section}>
          <legend>{t("选择已确认 Knowledge Evidence")}</legend>
          {knowledgeOptions.map((option) => (
            <label key={option.evidence_id} className="op-long-text">
              <input
                type="checkbox"
                className={workflowStyles.nativeCheckbox}
                disabled={resultUnknown}
                checked={selectedEvidenceIds.includes(option.evidence_id)}
                onChange={() => setSelectedEvidenceIds((current) => current.includes(option.evidence_id)
                  ? current.filter((id) => id !== option.evidence_id)
                  : [...current, option.evidence_id])}
              />
              {option.label || option.evidence_id}: {option.excerpt}
            </label>
          ))}
        </fieldset>
      )}
      <label className={workflowStyles.stack}>
        {t("选择简历")}<select data-testid="interview-preparation-resume-select" className={workflowStyles.nativeControl} disabled={resultUnknown} value={resumeId} onChange={(event) => setResumeId(Number(event.target.value))}>
          <option value={0}>{t("请选择简历")}</option>
          {resumeOptions.map((resume) => (
            <option key={resume.id} value={resume.id}>{resume.title || resume.name || t("简历 {resumeId}", { resumeId: resume.id })}</option>
          ))}
        </select>
      </label>
      <ReadinessFeedbackAdvisory
        applicationId={context.applicationId}
        eventId={context.eventId}
        selectedVersionIds={selectedReadinessVersionIds}
        onSelectionChange={setSelectedReadinessVersionIds}
        onContractReady={() => {
          readinessContractReadyRef.current = true;
          if (!activeAttemptKeyRef.current && !resultUnknownRef.current) {
            setReadinessSelectionPresent(true);
          }
        }}
        onOpenPractice={onOpenPractice}
        ownerGeneration={ownerGeneration}
        frozen={busy || resultUnknown}
      />
      <label className={workflowStyles.stack}>
        {t("粘贴 JD")}<textarea
          className={workflowStyles.nativeControl}
          disabled={resultUnknown}
          readOnly
          aria-readonly="true"
          value={jdText}
          onChange={(event) => setJdText(event.target.value)}
          placeholder={t("仅粘贴岗位描述文本，不会抓取链接。")}
        />
      </label>
      <label className={workflowStyles.stack}>
        {t("可选用户断言（不会发送给 AI）")}<textarea className={workflowStyles.nativeControl} disabled={resultUnknown} value={assertionsText} onChange={(event) => setAssertionsText(event.target.value)} placeholder={t("每行一条本次准备的补充信息")} />
      </label>
      {history.length > 0 && (
        <aside aria-label={t("历史面试准备建议")} className={workflowStyles.section}>
          <h3>{t("历史面试准备建议")}</h3>
          {history.map((item) => (
            <div key={item.id} className={workflowStyles.listRow}>
              {item.source_status === 'source_changed' && (
                <p role="status">{t("历史资料来源已变化，本提案仍保持冻结，可查看但不作为当前来源。")}</p>
              )}
              <button
                type="button"
                className={workflowStyles.nativeButton}
                onClick={() => {
                  void getInterviewPreparationProposal(context.applicationId, item.id)
                    .then(setProposal)
                    .catch((caught) => setError(safeErrorMessage(caught)));
                }}
              >
                {t("查看")}{" "}{new Date(item.created_at).toLocaleString(getLocale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}
              </button>
            </div>
          ))}
        </aside>
      )}
      {error && <p role="alert" className="op-inline-status" data-tone="danger">{t(error)}</p>}
      {isSafeEmpty && <p className="op-empty-state">{t("暂无可验证的面试准备建议")}</p>}
      {proposal && !isSafeEmpty && SECTION_LABELS.map(([field, label]) => (
        <section key={field} className={workflowStyles.section}>
          <h3>{t(label)}</h3>
          {proposal.proposal[field].map((item) => (
            <article key={item.id} className={workflowStyles.evidenceBlock}>
              <p>{item.text}</p>
              <Evidence item={item} />
            </article>
          ))}
        </section>
      ))}
      <div className={workflowStyles.actionGroup}>
        <button data-testid="interview-preparation-generate" className={`${workflowStyles.nativeButton} ${workflowStyles.nativeButtonPrimary}`} type="button" disabled={!hasInput || busy} onClick={() => void generate()}>
          {busy ? t("正在生成…") : resultUnknown ? t("使用原尝试重试") : t("生成面试准备建议")}
        </button>
        <button className={workflowStyles.nativeButton} type="button" onClick={handleClose}>{t("关闭")}</button>
      </div>
    </section>
  );
}
