import { t, useLocale } from '@/i18n';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Tag } from 'antd';
import { ArrowLeftOutlined, CheckCircleOutlined, FileTextOutlined, MenuOutlined, SendOutlined } from '@ant-design/icons';
import VoiceAnswerComposer, { type VoiceAnswerActivity, type VoiceAnswerComposerCommand, type VoiceAnswerComposerEvent } from '@/features/mockInterviewVoice/VoiceAnswerComposer';
import {
  createContinuousVoiceSessionController,
  type ContinuousVoiceCommand,
  type ContinuousVoiceSessionController,
  type ContinuousVoiceState,
} from '@/features/mockInterviewVoice/continuousVoiceSessionController';
import type { VoiceDeliverySummary } from '@/features/mockInterviewVoice/voiceDeliverySummary';
import {
  finishInterviewStudio,
  generateInterviewStudioQuestion,
  discardInterviewStudioAttempt,
  startInterviewStudioAttempt,
  submitInterviewStudioAnswer,
  type InterviewStudioContext as InterviewApiContext,
} from '@/services/mockInterviews';
import { saveInterviewStudioVoiceCoachingSnapshot } from '@/services/voiceCoaching';
import type { ArchivePracticeOrigin } from '@/types/interviewPracticeCase';
import type { AnswerAcceptance, MockInterviewProposalResponse, MockInterviewTurn } from '@/types/mockInterview';
import { resolveErrorRecovery, type RecoveryDecision } from '@/lib/recoveryPolicy/recoveryPolicy';
import type { RecoveryAttemptRetention, RecoveryUserAction } from '@/lib/recoveryPolicy/generatedRecoveryPolicy';
import {
  createStudioState,
  reduceStudioState,
  shouldGenerateNextQuestion,
  type StudioState,
} from './interviewStudioController';
import { buildEvidenceEntries, evidenceKey, type StudioEvidenceEntry } from './evidenceLocator';
import styles from './InterviewStudio.module.css';
import { EvidenceTechnicalDetails } from '@/components/ui/EvidenceTechnicalDetails';
import ContinuousVoiceModePanel from './ContinuousVoiceModePanel';
import RealtimeVoicePanel from './RealtimeVoicePanel';
import { RealtimeVoiceController, initialRealtimeState, type RealtimeAnswer } from '@/features/mockInterviewVoice/realtimeVoiceController';

export interface InterviewStudioContext {
  kind: 'application_event';
  applicationId: number;
  eventId: number;
  resumeId: number;
  jdVersionId: number;
  jdText: string;
  companyName?: string;
  positionName?: string;
}

export interface QuickPracticeStudioContext {
  kind: 'quick_practice';
  caseId: number;
  resumeId: number;
  positionName: string;
  jdText: string;
  archiveOrigin?: ArchivePracticeOrigin;
  archiveWorkspaceScope?: string;
  archiveCaseKey?: string;
}

type Props = {
  context: InterviewStudioContext | QuickPracticeStudioContext;
  onClose: () => void;
  onContinueStandalonePractice?: () => void;
  suspended?: boolean;
  onActivityChange?: (activity: VoiceAnswerActivity) => void;
  onToggleHaru?: () => void;
  onEvidenceVisibilityChange?: (open: boolean) => void;
};

type TimelineEntry = MockInterviewTurn & { confirmed?: boolean };
type VoiceReview = {
  turnNo: number;
  summary: VoiceDeliverySummary;
  saveState: 'idle' | 'saving' | 'saved' | 'unknown' | 'conflict' | 'invalid';
  idempotencyKey: string;
  saveError?: string;
};
type VoiceReviewRecovery = { attemptKey: string; attemptId: number | null; voiceReview: VoiceReview };
type StudioBusinessRecovery = { attemptKey: string; attemptId: number; state: StudioState; timeline: TimelineEntry[] };
type StudioStartRecovery = { attemptKey: string; questionKey: string; message: string };
type TerminalDisposition = 'terminal_no_retry' | 'restart_new_attempt' | 'reload_source';
type StudioTerminalFailure = {
  message: string;
  attemptId: number | null;
  disposition: TerminalDisposition;
  userAction: RecoveryUserAction;
  attemptRetention: RecoveryAttemptRetention;
};
type WorkspaceTab = 'answer' | 'evidence';

const CONTINUOUS_VOICE_PREFERENCE_KEY = 'offerpilot:interview-studio:continuous-voice-preference';

function continuousActivity(status: ContinuousVoiceState['status']): VoiceAnswerActivity | undefined {
  if (status === 'reading_question') return 'speaking';
  if (status === 'waiting_for_speech') return 'waiting_for_speech';
  if (status === 'listening') return 'listening';
  if (status === 'end_candidate') return 'speech_paused';
  if (status === 'transcribing') return 'transcribing';
  if (status === 'reviewing_transcript') return 'reviewing_voice';
  if (status === 'fallback_standard') return 'idle';
  if (status === 'submitting_confirmed_answer' || status === 'generating_next_question') return 'preparing_voice';
  return undefined;
}

function key(prefix: string): string {
  return `${prefix}-${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Date.now()}`;
}

function toServiceContext(context: Props['context']): InterviewApiContext {
  return context.kind === 'quick_practice'
    ? { kind: 'quick_practice', caseId: context.caseId, ...(context.archiveOrigin && context.archiveWorkspaceScope && context.archiveCaseKey ? {archiveGuard: {scope: context.archiveWorkspaceScope, origin: context.archiveOrigin, case_key: context.archiveCaseKey}} : {}) }
    : { kind: 'application_event', applicationId: context.applicationId, eventId: context.eventId };
}

function isTurnResponse(value: Awaited<ReturnType<typeof startInterviewStudioAttempt>>): value is Extract<Awaited<ReturnType<typeof startInterviewStudioAttempt>>, { turn: MockInterviewTurn }> {
  return 'turn' in value;
}

function isBlockingFailure(decision: RecoveryDecision): decision is RecoveryDecision & { disposition: TerminalDisposition } {
  return decision.disposition === 'terminal_no_retry'
    || decision.disposition === 'restart_new_attempt'
    || decision.disposition === 'reload_source';
}

function terminalFailureOf(decision: RecoveryDecision, fallbackAttemptId: number | null): StudioTerminalFailure {
  return {
    message: decision.message,
    attemptId: decision.attemptId ?? fallbackAttemptId,
    disposition: decision.disposition as TerminalDisposition,
    userAction: decision.userAction,
    attemptRetention: decision.attemptRetention,
  };
}

function questionLabel(turn: TimelineEntry): string {
  if (turn.question_kind === 'follow_up') return t("追问");
  return t("新话题");
}

function previewText(value: string, length = 180): string {
  const trimmed = value.trim();
  return trimmed.length > length ? `${trimmed.slice(0, length)}…` : trimmed;
}

function archiveRecoverySuffix(context: Props['context']): string | undefined {
  return context.kind === 'quick_practice' && context.archiveOrigin && context.archiveWorkspaceScope
    ? ['archive', context.archiveWorkspaceScope, context.archiveOrigin.application_id, context.archiveOrigin.archive_id, context.caseId, context.archiveOrigin.resume_source_hash, context.archiveOrigin.jd_source_hash, context.archiveCaseKey].join(':') : undefined;
}

function voiceRecoveryStorageKey(context: Props['context']): string {
  const suffix = archiveRecoverySuffix(context);
  if (suffix) return 'offerpilot:interview-studio:voice-recovery:' + suffix;
  return context.kind === 'quick_practice'
    ? `offerpilot:interview-studio:voice-recovery:quick:${context.caseId}`
    : `offerpilot:interview-studio:voice-recovery:real:${context.applicationId}:${context.eventId}`;
}

function studioRecoveryStorageKey(context: Props['context']): string {
  const suffix = archiveRecoverySuffix(context);
  if (suffix) return 'offerpilot:interview-studio:business-recovery:' + suffix;
  return context.kind === 'quick_practice'
    ? `offerpilot:interview-studio:business-recovery:quick:${context.caseId}`
    : `offerpilot:interview-studio:business-recovery:real:${context.applicationId}:${context.eventId}`;
}

function studioStartRecoveryStorageKey(context: Props['context']): string {
  const suffix = archiveRecoverySuffix(context);
  if (suffix) return 'offerpilot:interview-studio:start-recovery:' + suffix;
  return context.kind === 'quick_practice'
    ? `offerpilot:interview-studio:start-recovery:quick:${context.caseId}`
    : `offerpilot:interview-studio:start-recovery:real:${context.applicationId}:${context.eventId}`;
}

function readVoiceReviewRecovery(storageKey: string): VoiceReviewRecovery | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<VoiceReviewRecovery>;
    return parsed && typeof parsed.attemptKey === 'string' && parsed.voiceReview
      ? parsed as VoiceReviewRecovery
      : null;
  } catch {
    return null;
  }
}

function readStudioBusinessRecovery(storageKey: string, allowReady = false): StudioBusinessRecovery | null {
  if (typeof window === 'undefined') return null;
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(storageKey) ?? 'null') as Partial<StudioBusinessRecovery> | null;
    return parsed
      && typeof parsed.attemptKey === 'string'
      && typeof parsed.attemptId === 'number'
      && (parsed.state?.phase === 'result_unknown' || (allowReady && parsed.state?.phase === 'question_ready'))
      && Array.isArray(parsed.timeline)
      ? parsed as StudioBusinessRecovery
      : null;
  } catch {
    return null;
  }
}

function readStudioStartRecovery(storageKey: string): StudioStartRecovery | null {
  if (typeof window === 'undefined') return null;
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(storageKey) ?? 'null') as Partial<StudioStartRecovery> | null;
    return parsed
      && typeof parsed.attemptKey === 'string'
      && typeof parsed.questionKey === 'string'
      && typeof parsed.message === 'string'
      ? parsed as StudioStartRecovery
      : null;
  } catch {
    return null;
  }
}

export default function InterviewStudio({ context, onClose, onContinueStandalonePractice, suspended = false, onActivityChange, onToggleHaru, onEvidenceVisibilityChange }: Props) {
  useLocale();
  const studioRef = useRef<HTMLDivElement>(null);
  const questionHeadingRef = useRef<HTMLHeadingElement>(null);
  const mobileWorkspaceTriggerRef = useRef<HTMLButtonElement>(null);
  const answerTabRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  const closeRequestRef = useRef<() => void>(() => undefined);
  onCloseRef.current = onClose;
  const serviceContext = useMemo(() => toServiceContext(context), [context]);
  const recoveryStorageKey = useMemo(() => voiceRecoveryStorageKey(context), [context]);
  const studioRecoveryKey = useMemo(() => studioRecoveryStorageKey(context), [context]);
  const studioStartRecoveryKey = useMemo(() => studioStartRecoveryStorageKey(context), [context]);
  const recoveryRef = useRef<VoiceReviewRecovery | null | undefined>(undefined);
  if (recoveryRef.current === undefined) recoveryRef.current = readVoiceReviewRecovery(recoveryStorageKey);
  const recovery = recoveryRef.current;
  const businessRecoveryRef = useRef<StudioBusinessRecovery | null | undefined>(undefined);
  if (businessRecoveryRef.current === undefined) businessRecoveryRef.current = readStudioBusinessRecovery(studioRecoveryKey, Boolean(archiveRecoverySuffix(context)));
  const businessRecovery = businessRecoveryRef.current;
  const startRecoveryRef = useRef<StudioStartRecovery | null | undefined>(undefined);
  if (startRecoveryRef.current === undefined) startRecoveryRef.current = readStudioStartRecovery(studioStartRecoveryKey);
  const startRecovery = startRecoveryRef.current;
  const attemptKeyRef = useRef(businessRecovery?.attemptKey ?? startRecovery?.attemptKey ?? recovery?.attemptKey ?? key('attempt'));
  const guardedContext = (): InterviewApiContext => serviceContext.kind === 'quick_practice' && serviceContext.archiveGuard
    ? {...serviceContext, archiveGuard: {...serviceContext.archiveGuard, attempt_key: attemptKeyRef.current}}
    : serviceContext;
  const archiveTextOnly = context.kind === 'quick_practice' && !!context.archiveOrigin;

  const initialQuestionKeyRef = useRef(startRecovery?.questionKey ?? key('question'));
  const startRetryTimerRef = useRef<number | null>(null);
  const startCleanupTimerRef = useRef<number | null>(null);
  const startEffectContextRef = useRef<InterviewApiContext | null>(null);
  const startRequestRef = useRef(0);
  const initialQuestionFocusedRef = useRef(false);
  const [state, setState] = useState<StudioState | null>(() => businessRecovery?.state ?? null);
  const [continuousState, setContinuousState] = useState<ContinuousVoiceState>({
    status: 'disabled',
    generation: 0,
    question: '',
    transcript: '',
    countdownSeconds: null,
    error: null,
  });
  const [continuousCommand, setContinuousCommand] = useState<VoiceAnswerComposerCommand>();
  const [attemptId, setAttemptId] = useState<number | null>(() => businessRecovery?.attemptId ?? recovery?.attemptId ?? null);
  const [timeline, setTimeline] = useState<TimelineEntry[]>(() => businessRecovery?.timeline ?? []);
  const [proposal, setProposal] = useState<MockInterviewProposalResponse | null>(null);
  const [voiceSubmitRevision, setVoiceSubmitRevision] = useState(0);
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>('answer');
  const [mobileWorkspaceOpen, setMobileWorkspaceOpen] = useState(false);
  const [selectedEvidenceKey, setSelectedEvidenceKey] = useState<string | null>(null);
  const [jdExpanded, setJdExpanded] = useState(false);
  const [working, setWorking] = useState(false);
  const [realtimeState, setRealtimeState] = useState(initialRealtimeState);
  const realtimeSubmitRef = useRef<(answer: RealtimeAnswer) => Promise<'saved' | 'unknown' | 'failed'>>();
  const answerInFlightRef = useRef(false);
  const realtimeControllerRef = useRef<RealtimeVoiceController>();
  if (!realtimeControllerRef.current) realtimeControllerRef.current = new RealtimeVoiceController({
    onState: setRealtimeState,
    onAnswer: (answer) => realtimeSubmitRef.current?.(answer) ?? Promise.resolve('failed'),
  });
  const realtimeController = realtimeControllerRef.current;
  const [startError, setStartError] = useState<string | null>(() => startRecovery?.message ?? null);
  const [terminalFailure, setTerminalFailure] = useState<StudioTerminalFailure | null>(null);
  const [voiceReview, setVoiceReview] = useState<VoiceReview | null>(() => recovery?.voiceReview ?? null);
  const [voiceDirty, setVoiceDirty] = useState(false);
  const studioStatusRef = useRef<HTMLDivElement>(null);
  const feedbackResultRef = useRef<HTMLElement>(null);
  const mobileWorkspaceOpenRef = useRef(mobileWorkspaceOpen);
  const voiceReviewRef = useRef<VoiceReview | null>(voiceReview);
  const continuousSubmitRef = useRef<(text: string) => void>();
  const continuousGenerateRef = useRef<() => void>();
  const continuousCommandIdRef = useRef(0);
  const continuousCleanupTimerRef = useRef<number | null>(null);
  const studioDisposedRef = useRef(false);
  const businessGenerationRef = useRef(0);
  const isBusinessRequestCurrent = (generation: number) => !studioDisposedRef.current && generation === businessGenerationRef.current;
  const onActivityChangeRef = useRef(onActivityChange);
  onActivityChangeRef.current = onActivityChange;
  voiceReviewRef.current = voiceReview;
  mobileWorkspaceOpenRef.current = mobileWorkspaceOpen;

  const continuousControllerRef = useRef<ContinuousVoiceSessionController>();
  if (!continuousControllerRef.current) {
    continuousControllerRef.current = createContinuousVoiceSessionController({
      onState: (next) => {
        if (studioDisposedRef.current) return;
        setContinuousState(next);
        const activity = continuousActivity(next.status);
        if (activity) onActivityChangeRef.current?.(activity);
      },
      onCommand: (command: ContinuousVoiceCommand) => {
        if (studioDisposedRef.current) return;
        if (command.type === 'submit_answer') {
          continuousSubmitRef.current?.(command.text);
          return;
        }
        if (command.type === 'generate_next_question') {
          continuousGenerateRef.current?.();
          return;
        }
        if (command.type === 'preflight' || command.type === 'read_question' || command.type === 'start_recording'
          || command.type === 'stop_recording' || command.type === 'start_transcription' || command.type === 'pause_capture' || command.type === 'resume_capture'
          || command.type === 'cleanup') {
          setContinuousCommand({ id: ++continuousCommandIdRef.current, type: command.type });
        }
      },
    });
  }
  const continuousController = continuousControllerRef.current;

  useEffect(() => {
    studioDisposedRef.current = false;
    if (continuousCleanupTimerRef.current !== null) {
      window.clearTimeout(continuousCleanupTimerRef.current);
      continuousCleanupTimerRef.current = null;
    }
    return () => {
      continuousCleanupTimerRef.current = window.setTimeout(() => {
        studioDisposedRef.current = true;
        businessGenerationRef.current += 1;
        continuousSubmitRef.current = undefined;
        continuousGenerateRef.current = undefined;
        continuousController.close();
        void realtimeController.pause();
        realtimeSubmitRef.current = undefined;
        continuousCleanupTimerRef.current = null;
      }, 0);
    };
    // The deferred cleanup survives React StrictMode's effect probe without creating a second controller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const hidden = () => {
      if (document.hidden && realtimeController.state.locked) void realtimeController.pause('页面已隐藏，麦克风和自动记录已暂停。');
    };
    const leaving = () => { if (realtimeController.state.locked) void realtimeController.pause(); };
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', leaving);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', leaving);
    };
  }, [realtimeController]);

  useEffect(() => {
    if (state?.phase === 'question_ready') realtimeController.questionReady(state.turnNo);
    if (state?.phase === 'completed' && realtimeController.state.locked) void realtimeController.pause('本场回答已完成，麦克风已关闭。');
    if (['result_unknown', 'contract_failed'].includes(state?.phase ?? '') && realtimeController.state.locked) void realtimeController.pause('业务状态待恢复，已停止实时对话；请使用原尝试恢复。');
  }, [realtimeController, state?.phase, state?.turnNo]);

  useEffect(() => {
    try {
      if (voiceReview?.saveState === 'unknown') {
        if (attemptId !== null) {
          window.sessionStorage.setItem(recoveryStorageKey, JSON.stringify({ attemptKey: attemptKeyRef.current, attemptId, voiceReview }));
        }
      } else if (voiceReview?.saveState === 'saved') {
        window.sessionStorage.removeItem(recoveryStorageKey);
      } else if (voiceReview?.saveState === 'conflict' || voiceReview?.saveState === 'invalid') {
        window.sessionStorage.removeItem(recoveryStorageKey);
      }
    } catch {
      // Session storage is only a best-effort recovery aid; the server remains authoritative.
    }
  }, [attemptId, recoveryStorageKey, voiceReview]);

  useEffect(() => {
    if (state?.phase !== 'result_unknown' || attemptId === null) return;
    try {
      window.sessionStorage.setItem(studioRecoveryKey, JSON.stringify({
        attemptKey: attemptKeyRef.current,
        attemptId,
        state,
        timeline,
      } satisfies StudioBusinessRecovery));
    } catch {
      // Session storage is only a best-effort recovery aid; the server remains authoritative.
    }
  }, [attemptId, state, studioRecoveryKey, timeline]);

  const clearStudioBusinessRecovery = () => {
    businessRecoveryRef.current = null;
    try { window.sessionStorage.removeItem(studioRecoveryKey); } catch { /* best effort */ }
  };

  const persistStudioStartRecovery = (message: string) => {
    try {
      window.sessionStorage.setItem(studioStartRecoveryKey, JSON.stringify({
        attemptKey: attemptKeyRef.current,
        questionKey: initialQuestionKeyRef.current,
        message,
      } satisfies StudioStartRecovery));
    } catch {
      // Session storage is only a best-effort recovery aid; the server remains authoritative.
    }
  };

  const clearStudioStartRecovery = () => {
    startRecoveryRef.current = null;
    try { window.sessionStorage.removeItem(studioStartRecoveryKey); } catch { /* best effort */ }
  };

  useEffect(() => {
    const studio = studioRef.current;
    if (!studio || suspended) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    const siblings = studio.parentElement
      ? Array.from(studio.parentElement.children)
        .filter((element) => element !== studio && !(element as HTMLElement).hasAttribute('data-interview-studio-companion'))
        .map((element) => ({ element: element as HTMLElement, inert: Boolean((element as HTMLElement & { inert?: boolean }).inert) }))
      : [];

    document.body.style.overflow = 'hidden';
    for (const sibling of siblings) (sibling.element as HTMLElement & { inert?: boolean }).inert = true;
    (feedbackResultRef.current ?? studio.querySelector<HTMLElement>('.topbar button') ?? studio).focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // Studio may be portaled from an archive dialog: its Escape must not close the parent.
        if (archiveRecoverySuffix(context)) event.stopPropagation();
        event.preventDefault();
        if (mobileWorkspaceOpenRef.current) {
          if (realtimeController.state.locked) void realtimeController.pause('回答工作台已关闭，实时对话已暂停。');
          setMobileWorkspaceOpen(false);
          window.requestAnimationFrame(() => mobileWorkspaceTriggerRef.current?.focus());
          return;
        }
        closeRequestRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      if (archiveRecoverySuffix(context)) event.stopPropagation();
      const focusable = Array.from(studio.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter((element) => !element.hidden);
      if (!focusable.length) {
        event.preventDefault();
        studio.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    studio.addEventListener('keydown', onKeyDown);
    return () => {
      studio.removeEventListener('keydown', onKeyDown);
      for (const sibling of siblings) (sibling.element as HTMLElement & { inert?: boolean }).inert = sibling.inert;
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
    // A suspended debrief keeps its data but releases the modal focus trap.
  }, [realtimeController, suspended]);

  useEffect(() => {
    onEvidenceVisibilityChange?.(workspaceTab === 'evidence');
  }, [onEvidenceVisibilityChange, workspaceTab]);

  useEffect(() => {
    setWorkspaceTab('answer');
    if (!realtimeController.state.locked) setMobileWorkspaceOpen(false);
  }, [realtimeController, state?.turnNo]);

  useEffect(() => {
    if (initialQuestionFocusedRef.current || !state || !timeline.length) return;
    const frame = window.requestAnimationFrame(() => {
      questionHeadingRef.current?.focus();
      initialQuestionFocusedRef.current = true;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [state, timeline.length]);

  useEffect(() => {
    const needsRecoveryFocus = Boolean(terminalFailure)
      || (state?.phase === 'result_unknown' && Boolean(state.error));
    if (!needsRecoveryFocus) return;
    const frame = window.requestAnimationFrame(() => studioStatusRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [state?.error, state?.phase, terminalFailure]);

  const revealFeedbackResult = useCallback(() => {
    const result = feedbackResultRef.current;
    if (!result) return;
    if (typeof result.scrollIntoView === 'function') result.scrollIntoView({ block: 'start' });
    result.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!proposal) return;
    const frame = window.requestAnimationFrame(revealFeedbackResult);
    return () => window.cancelAnimationFrame(frame);
  }, [proposal, revealFeedbackResult]);

  const update = (action: Parameters<typeof reduceStudioState>[1]) => {
    setState((current) => current ? reduceStudioState(current, action) : current);
  };

  const handleContinuousEvent = (event: VoiceAnswerComposerEvent) => {
    switch (event.type) {
      case 'preflight_succeeded':
        continuousController.preflightSucceeded();
        break;
      case 'preflight_failed':
        continuousController.preflightFailed(event.message);
        break;
      case 'question_read_finished':
        continuousController.questionReadFinished();
        break;
      case 'speech_detected':
        continuousController.speechDetected();
        break;
      case 'silence_detected':
        continuousController.silenceDetected();
        break;
      case 'page_hidden':
        continuousController.pause();
        break;
      case 'recording_stopped':
        continuousController.recordingStopped();
        break;
      case 'review_available':
        continuousController.transcriptReady('');
        break;
      case 'recording_reset':
        continuousController.recordingReset();
        break;
      case 'error':
        continuousController.fallback(event.message);
        break;
      case 'recording_started':
        break;
    }
  };

  const cancelStartRetry = () => {
    if (startRetryTimerRef.current !== null) {
      window.clearTimeout(startRetryTimerRef.current);
      startRetryTimerRef.current = null;
    }
  };

  const start = async () => {
    cancelStartRetry();
    const requestId = ++startRequestRef.current;
    const businessGeneration = businessGenerationRef.current;
    setStartError(null);
    setWorking(true);
    try {
      if (context.kind === 'quick_practice' && context.archiveOrigin) {
        // Save before the first response can be lost on navigation/reload.
        const receipt = { attemptKey: attemptKeyRef.current, questionKey: initialQuestionKeyRef.current,
          message: '第一题结果待确认，输入已冻结。请使用原尝试恢复。' } satisfies StudioStartRecovery;
        window.sessionStorage.setItem(studioStartRecoveryKey, JSON.stringify(receipt));
      }
      const result = await startInterviewStudioAttempt({
        context: guardedContext(),
        resumeId: context.kind === 'application_event' ? context.resumeId : undefined,
        jdVersionId: context.kind === 'application_event' ? context.jdVersionId : undefined,
        attemptKey: attemptKeyRef.current,
        questionKey: initialQuestionKeyRef.current,
      });
      if (requestId !== startRequestRef.current || !isBusinessRequestCurrent(businessGeneration)) return;
      if (!isTurnResponse(result)) {
        const message = '第一题结果待确认，输入已冻结。请使用原尝试恢复。';
        persistStudioStartRecovery(message);
        setStartError(message);
        const retryAfterMs = 'retry_after_ms' in result && typeof result.retry_after_ms === 'number'
          ? Math.max(250, Math.min(5000, result.retry_after_ms))
          : 1000;
        if (startRetryTimerRef.current === null) {
          startRetryTimerRef.current = window.setTimeout(() => {
            startRetryTimerRef.current = null;
            void start();
          }, retryAfterMs);
        }
        return;
      }
      if (startRetryTimerRef.current !== null) {
        window.clearTimeout(startRetryTimerRef.current);
        startRetryTimerRef.current = null;
      }
      if (context.kind === 'quick_practice' && context.archiveOrigin) {
        const expected = context.archiveOrigin;
        const actual = result.archive_origin;
        if (result.archive_origin_status !== 'frozen' || result.practice_case_id !== context.caseId
          || !actual || Object.keys(expected).some(k => actual[k as keyof ArchivePracticeOrigin] !== expected[k as keyof ArchivePracticeOrigin])) {
          throw new Error('Archive attempt origin could not be verified');
        }
      }
      const firstTimeline = [{ ...result.turn, confirmed: false }];
      const firstState = createStudioState({ turnNo: result.turn.turn_no, question: result.turn.question });
      if (context.kind === 'quick_practice' && context.archiveOrigin) {
        // Persist accepted first question synchronously before clearing the unknown-result receipt.
        // Otherwise reload between server success and React state update could start a second attempt.
        window.sessionStorage.setItem(studioRecoveryKey, JSON.stringify({
          attemptKey: attemptKeyRef.current, attemptId: result.attempt_id, state: firstState, timeline: firstTimeline,
        } satisfies StudioBusinessRecovery));
      }
      clearStudioStartRecovery();
      setStartError(null);
      setTerminalFailure(null);
      setAttemptId(result.attempt_id);
      setTimeline(firstTimeline);
      setState(firstState);
    } catch (error) {
      if (requestId !== startRequestRef.current || !isBusinessRequestCurrent(businessGeneration)) return;
      const failure = resolveErrorRecovery(error, 'start');
      if (isBlockingFailure(failure)) {
        clearStudioStartRecovery();
        setStartError(null);
        setTerminalFailure(terminalFailureOf(failure, null));
        return;
      }
      if (failure.disposition === 'edit_input') {
        clearStudioStartRecovery();
        if (!failure.preserveIdempotencyKey) {
          attemptKeyRef.current = key('attempt');
          initialQuestionKeyRef.current = key('question');
        }
        setStartError(failure.message);
        return;
      }
      const message = failure.message;
      persistStudioStartRecovery(message);
      setStartError(message);
    } finally {
      if (requestId === startRequestRef.current && isBusinessRequestCurrent(businessGeneration)) setWorking(false);
    }
  };

  useEffect(() => {
    if (businessRecoveryRef.current || startRecoveryRef.current) return;
    const scheduleStartCleanup = () => {
      startCleanupTimerRef.current = window.setTimeout(() => {
        if (startEffectContextRef.current === serviceContext) {
          startEffectContextRef.current = null;
          startRequestRef.current += 1;
          cancelStartRetry();
        }
        startCleanupTimerRef.current = null;
      }, 0);
    };
    if (startCleanupTimerRef.current !== null) {
      window.clearTimeout(startCleanupTimerRef.current);
      startCleanupTimerRef.current = null;
    }
    if (startEffectContextRef.current === serviceContext) return scheduleStartCleanup;
    startEffectContextRef.current = serviceContext;
    void start();
    return scheduleStartCleanup;
    // A Studio instance owns one frozen context and one attempt key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serviceContext]);

  const appendConfirmedAnswer = (answer: string, acceptance: AnswerAcceptance) => {
    setTimeline((current) => current.map((turn) => turn.turn_no === state?.turnNo ? {
      ...turn, answer, confirmed: true, input_source: acceptance.input_source,
      acceptance_method: acceptance.acceptance_method, voice_session_id: acceptance.voice_session_id,
      voice_session_epoch: acceptance.voice_session_epoch, voice_consent_revision: acceptance.voice_consent_revision,
    } : turn));
  };

  const saveVoiceReview = async (review: VoiceReview, currentAttemptId: number): Promise<boolean> => {
    const businessGeneration = businessGenerationRef.current;
    if (!isBusinessRequestCurrent(businessGeneration)) return false;
    try {
      window.sessionStorage.setItem(recoveryStorageKey, JSON.stringify({
        attemptKey: attemptKeyRef.current,
        attemptId: currentAttemptId,
        voiceReview: { ...review, saveState: 'unknown', saveError: undefined },
      } satisfies VoiceReviewRecovery));
    } catch {
      // Session storage is only a best-effort recovery aid; the server remains authoritative.
    }
    setVoiceReview((current) => current ? { ...current, saveState: 'saving' } : current);
    try {
      await saveInterviewStudioVoiceCoachingSnapshot({
        context: guardedContext(),
        attemptId: currentAttemptId,
        turnNo: review.turnNo,
        payload: {
          idempotency_key: review.idempotencyKey,
          total_duration_ms: review.summary.totalDurationMs,
          voiced_duration_ms: review.summary.voicedDurationMs,
          pause_count: review.summary.pauseCount,
          longest_pause_ms: review.summary.longestPauseMs,
          speech_rate_cpm: review.summary.speechRateCpm ?? null,
          filler_occurrences: review.summary.fillerOccurrences.map((item) => ({ text: item.text, count: item.count, transcript_offsets: item.transcriptOffsets })),
          reflection_text: '',
          focus_kind: null,
          origin_snapshot_id: null,
        },
      });
      if (!isBusinessRequestCurrent(businessGeneration)) return false;
      setVoiceReview((current) => current ? { ...current, saveState: 'saved' } : current);
      return true;
    } catch (error) {
      if (!isBusinessRequestCurrent(businessGeneration)) return false;
      const response = (error as { response?: { status?: number } } | null)?.response;
      if (response?.status === 409) {
        setVoiceReview((current) => current ? { ...current, saveState: 'conflict', saveError: '表达复盘已存在不同内容，原保存尝试无法覆盖历史快照。' } : current);
      } else if (response?.status === 422) {
        setVoiceReview((current) => current ? { ...current, saveState: 'invalid', saveError: '表达复盘数据未通过校验，回答已提交，可继续文本面试。' } : current);
      } else {
        setVoiceReview((current) => current ? { ...current, saveState: 'unknown', saveError: undefined } : current);
      }
      return false;
    }
  };

  const retryVoiceReview = async () => {
    if (!voiceReview || !attemptId || voiceReview.saveState !== 'unknown') return;
    await saveVoiceReview(voiceReview, attemptId);
  };

  const requestClose = () => {
    const hasUnconfirmedDraft = Boolean(state?.answer.trim())
      && state?.phase === 'answering'
      && !timeline.some((turn) => turn.turn_no === state?.turnNo && turn.confirmed);
    const hasPendingVoiceSave = Boolean(startError)
      || voiceReview?.saveState === 'unknown'
      || voiceReview?.saveState === 'saving'
      || voiceDirty
      || state?.phase === 'result_unknown'
      || ['preflight', 'reading_question', 'waiting_for_speech', 'listening', 'end_candidate', 'transcribing', 'reviewing_transcript', 'submitting_confirmed_answer', 'generating_next_question', 'paused', 'result_unknown'].includes(continuousState.status);
    if ((hasUnconfirmedDraft || hasPendingVoiceSave) && !window.confirm(t("当前还有未确认的回答或待恢复的语音复盘，确定退出工作台吗？"))) return;
    studioDisposedRef.current = true;
    startRequestRef.current += 1;
    cancelStartRetry();
    businessGenerationRef.current += 1;
    continuousSubmitRef.current = undefined;
    continuousGenerateRef.current = undefined;
    continuousController.close();
    void realtimeController.pause();
    onCloseRef.current();
  };
  closeRequestRef.current = requestClose;

  const generateNextQuestion = async (currentState: StudioState, currentAttemptId: number) => {
    const businessGeneration = businessGenerationRef.current;
    if (!isBusinessRequestCurrent(businessGeneration)) return;
    const questionKey = currentState.questionKey ?? key('question');
    if (continuousState.status === 'result_unknown') continuousController.retryNextQuestion();
    const generatingState = reduceStudioState(currentState, { type: 'question_submitting', questionKey });
    try {
      window.sessionStorage.setItem(studioRecoveryKey, JSON.stringify({
        attemptKey: attemptKeyRef.current, attemptId: currentAttemptId,
        state: { ...generatingState, phase: 'result_unknown', resultUnknown: true,
          error: '下一题生成结果待确认，请使用原尝试恢复。' },
        timeline: timeline.map((turn) => turn.turn_no === currentState.turnNo && currentState.answer
          ? { ...turn, answer: currentState.answer, confirmed: true,
            input_source: currentState.answerAcceptance?.input_source,
            acceptance_method: currentState.answerAcceptance?.acceptance_method }
          : turn),
      } satisfies StudioBusinessRecovery));
    } catch { /* Recovery storage can be unavailable; keep the same key in memory. */ }
    update({ type: 'question_submitting', questionKey });
    setWorking(true);
    try {
      const result = await generateInterviewStudioQuestion({
        context: guardedContext(),
        attemptId: currentAttemptId,
        turnNo: currentState.turnNo + 1,
        questionKey,
      });
      if (!isBusinessRequestCurrent(businessGeneration)) return;
      if (!isTurnResponse(result)) {
        continuousController.nextQuestionUnknown('下一题结果待确认，已保留原 question key。');
        update({ type: 'result_unknown', operation: 'question', message: '下一题结果待确认，已保留原 question key。' });
        return;
      }
      clearStudioBusinessRecovery();
      setTimeline((current) => [...current, { ...result.turn, confirmed: false }]);
      update({ type: 'question_succeeded', turnNo: result.turn.turn_no, question: result.turn.question });
      continuousController.nextQuestionReady(result.turn.question);
    } catch (error) {
      if (!isBusinessRequestCurrent(businessGeneration)) return;
      const failure = resolveErrorRecovery(error, 'question');
      if (failure.disposition === 'retry_same_key') {
        update({ type: 'result_unknown', operation: 'question', message: failure.message });
        continuousController.nextQuestionUnknown(failure.message);
      } else if (failure.disposition === 'edit_input') {
        update({
          type: 'edit_input',
          operation: 'question',
          preserveIdempotencyKey: failure.preserveIdempotencyKey,
          message: failure.message,
        });
        continuousController.fallback(failure.message);
      } else {
        clearStudioBusinessRecovery();
        setTerminalFailure(terminalFailureOf(failure, currentAttemptId));
        update({ type: 'contract_failed', message: failure.message });
        continuousController.fallback(failure.message);
      }
    } finally {
      if (isBusinessRequestCurrent(businessGeneration)) setWorking(false);
    }
  };

  continuousGenerateRef.current = () => {
    if (state && attemptId) void generateNextQuestion(state, attemptId);
  };

  // 排查链见 docs/architecture/code-map/interview-mock.md：回答提交和下一题是
  // 两个请求。先取得回答保存成功，再决定是否出题；连续语音由其控制器续接。
  const submitAnswer = async (answerOverride?: string, realtime?: RealtimeAnswer): Promise<'saved' | 'unknown' | 'failed'> => {
    const answer = (answerOverride ?? state?.answer ?? '').trim();
    const businessGeneration = businessGenerationRef.current;
    if (!state || !attemptId || !answer || working || answerInFlightRef.current || !isBusinessRequestCurrent(businessGeneration)) return 'failed';
    if (realtime && realtime.turnNo !== state.turnNo) return 'failed';
    if (!realtime && realtimeController.state.locked) return 'failed';
    const turnKey = state.turnKey ?? realtime?.turnKey ?? key('turn');
    const acceptance = state.answerAcceptance ?? realtime?.acceptance ?? {
      input_source: state.answerMode === 'voice' ? 'voice' : 'text', acceptance_method: 'manual',
    } as AnswerAcceptance;
    const submittingState = reduceStudioState(state, { type: 'answer_submitting', turnKey, answer, acceptance });
    // Persist the exact request before sending. Reloads recover the original capability/key/text,
    // even if the page disappears before the response arrives or the grant is then revoked.
    try {
      window.sessionStorage.setItem(studioRecoveryKey, JSON.stringify({
        attemptKey: attemptKeyRef.current, attemptId, timeline,
        state: { ...submittingState, phase: 'result_unknown', resultUnknown: true,
          error: '上次回答的保存结果待确认，请使用原尝试恢复。' },
      } satisfies StudioBusinessRecovery));
    } catch { /* Server idempotency remains authoritative; storage may be unavailable. */ }
    answerInFlightRef.current = true;
    if (continuousState.status === 'result_unknown') continuousController.retryAnswerSubmission();
    update({ type: 'answer_submitting', turnKey, answer, acceptance });
    setWorking(true);
    try {
      await submitInterviewStudioAnswer({ context: guardedContext(), attemptId, turnNo: state.turnNo, answerText: answer, turnKey, acceptance });
      if (!isBusinessRequestCurrent(businessGeneration)) return 'saved';
      appendConfirmedAnswer(answer, acceptance);
      const reviewForTurn = voiceReviewRef.current?.turnNo === state.turnNo ? voiceReviewRef.current : null;
      if (reviewForTurn) {
        void saveVoiceReview(reviewForTurn, attemptId);
      }
      clearStudioBusinessRecovery();
      update({ type: 'answer_succeeded' });
      setVoiceSubmitRevision((revision) => revision + 1);
      const confirmedState = { ...submittingState, phase: 'answer_confirmed' as const };
      const hasNextQuestion = shouldGenerateNextQuestion(confirmedState);
      if (continuousState.status !== 'disabled' && continuousState.status !== 'fallback_standard') {
        continuousController.answerSubmissionSucceeded(hasNextQuestion);
        if (!hasNextQuestion) setState((current) => current ? reduceStudioState(current, { type: 'answer_succeeded' }) : current);
      } else if (hasNextQuestion) await generateNextQuestion(confirmedState, attemptId);
      else setState((current) => current ? reduceStudioState(current, { type: 'answer_succeeded' }) : current);
      return 'saved';
    } catch (error) {
      if (!isBusinessRequestCurrent(businessGeneration)) return 'unknown';
      const failure = resolveErrorRecovery(error, 'answer');
      if (failure.disposition === 'retry_same_key') {
        update({ type: 'result_unknown', operation: 'answer', message: failure.message });
        continuousController.answerSubmissionUnknown(failure.message);
      } else if (failure.disposition === 'edit_input') {
        update({
          type: 'edit_input',
          operation: 'answer',
          preserveIdempotencyKey: failure.preserveIdempotencyKey,
          message: failure.message,
        });
      } else {
        clearStudioBusinessRecovery();
        setTerminalFailure(terminalFailureOf(failure, attemptId));
        update({ type: 'contract_failed', message: failure.message });
        continuousController.fallback(failure.message);
      }
      return failure.disposition === 'retry_same_key' ? 'unknown' : 'failed';
    } finally {
      answerInFlightRef.current = false;
      if (isBusinessRequestCurrent(businessGeneration)) setWorking(false);
    }
  };

  continuousSubmitRef.current = (answer) => { void submitAnswer(answer); };
  realtimeSubmitRef.current = (answer) => submitAnswer(answer.text, answer);

  const finish = async () => {
    const businessGeneration = businessGenerationRef.current;
    if (!state || !attemptId || working || realtimeController.state.locked || state.phase === 'answer_submitting' || state.phase === 'next_question_generating' || !isBusinessRequestCurrent(businessGeneration)) return;
    const feedbackKey = state.feedbackKey ?? key('feedback');
    if (context.kind === 'quick_practice' && context.archiveOrigin) {
      try {
        const submitting = reduceStudioState(state, { type: 'feedback_submitting', feedbackKey });
        window.sessionStorage.setItem(studioRecoveryKey, JSON.stringify({
          attemptKey: attemptKeyRef.current, attemptId, timeline,
          state: { ...submitting, phase: 'result_unknown', resultUnknown: true, error: '复盘结果待确认，已保留原 feedback key。' },
        } satisfies StudioBusinessRecovery));
      } catch { return; }
    }
    update({ type: 'feedback_submitting', feedbackKey });
    setWorking(true);
    try {
      const result = await finishInterviewStudio({ context: guardedContext(), attemptId, feedbackKey });
      if (!isBusinessRequestCurrent(businessGeneration)) return;
      if (!('proposal' in result)) {
        update({ type: 'result_unknown', operation: 'feedback', message: '复盘结果待确认，已保留原 feedback key。' });
        return;
      }
      clearStudioBusinessRecovery();
      setProposal(result);
      setState((current) => current ? { ...current, pendingOperation: null, resultUnknown: false, phase: 'completed' } : current);
    } catch (error) {
      if (!isBusinessRequestCurrent(businessGeneration)) return;
      const failure = resolveErrorRecovery(error, 'feedback');
      if (failure.disposition === 'retry_same_key') {
        update({ type: 'result_unknown', operation: 'feedback', message: failure.message });
      } else if (failure.disposition === 'edit_input') {
        update({
          type: 'edit_input',
          operation: 'feedback',
          preserveIdempotencyKey: failure.preserveIdempotencyKey,
          message: failure.message,
        });
      } else {
        clearStudioBusinessRecovery();
        setTerminalFailure(terminalFailureOf(failure, attemptId));
        update({ type: 'contract_failed', message: failure.message });
      }
    } finally {
      if (isBusinessRequestCurrent(businessGeneration)) setWorking(false);
    }
  };

  const retry = () => {
    if (startError) {
      void start();
      return;
    }
    if (!state || !attemptId) return;
    if (state.pendingOperation === 'answer') void submitAnswer();
    else if (state.pendingOperation === 'question') void generateNextQuestion(state, attemptId);
    else if (state.pendingOperation === 'feedback') void finish();
    else if (state.pendingOperation === 'start') void start();
  };

  const title = context.kind === 'quick_practice'
    ? context.archiveOrigin ? t("{position} · 投递档案 Agent 面试", { position: context.positionName }) : t("{position} · 快速练习", { position: context.positionName })
    : t("{company} · {position}", { company: context.companyName ?? t('真实投递'), position: context.positionName ?? t('模拟面试') });
  const currentQuestion = state?.question ?? t("正在准备第一题…");
  const enableContinuous = () => {
    try { window.localStorage.setItem(CONTINUOUS_VOICE_PREFERENCE_KEY, 'true'); } catch { /* preference is best effort */ }
    continuousController.enable(currentQuestion);
  };

  const restartAfterTerminalFailure = async () => {
    if (!terminalFailure || working) return;
    const failed = terminalFailure;
    const generation = ++businessGenerationRef.current;
    startRequestRef.current += 1;
    cancelStartRetry();
    setWorking(true);
    try {
      if (failed.attemptId !== null && failed.attemptRetention === 'absent') {
        try {
          await discardInterviewStudioAttempt({ context: guardedContext(), attemptId: failed.attemptId });
        } catch (error) {
          const status = (error as { response?: { status?: number } } | null)?.response?.status;
          if (status !== 404) throw error;
        }
      }
      if (!isBusinessRequestCurrent(generation)) return;
      clearStudioBusinessRecovery();
      clearStudioStartRecovery();
      try { window.sessionStorage.removeItem(recoveryStorageKey); } catch { /* best effort */ }
      attemptKeyRef.current = key('attempt');
      initialQuestionKeyRef.current = key('question');
      initialQuestionFocusedRef.current = false;
      setAttemptId(null);
      setTimeline([]);
      setState(null);
      setProposal(null);
      setVoiceReview(null);
      setVoiceDirty(false);
      setTerminalFailure(null);
      setStartError(null);
      continuousController.disable();
      await start();
    } catch {
      if (!isBusinessRequestCurrent(generation)) return;
      setTerminalFailure({ ...failed, message: '旧练习清理结果待确认，暂未创建新的练习。请稍后重试。' });
    } finally {
      if (isBusinessRequestCurrent(generation)) setWorking(false);
    }
  };
  const disableContinuous = () => {
    if (working) return;
    businessGenerationRef.current += 1;
    try { window.localStorage.setItem(CONTINUOUS_VOICE_PREFERENCE_KEY, 'false'); } catch { /* preference is best effort */ }
    continuousController.disable();
  };
  const fallbackContinuous = () => {
    continuousController.fallback('连续语音不可用，已保留标准回答。');
  };
  const continuousInProgress = !['disabled', 'fallback_standard', 'closed'].includes(continuousState.status);
  const feedbackGenerating = working && state?.pendingOperation === 'feedback';
  const feedbackIsSafeEmpty = proposal?.proposal_status === 'safe_empty';
  const feedbackItems = proposal
    ? [...proposal.proposal.strengths, ...proposal.proposal.practice_points, ...proposal.proposal.next_practice_steps].slice(0, 4)
    : [];
  const canSubmit = Boolean(state?.answer.trim()) && !working && !state?.resultUnknown && state?.phase !== 'completed' && !continuousInProgress && !realtimeState.locked;
  const hasConfirmedAnswer = Boolean(state && timeline.some((turn) => turn.turn_no === state.turnNo && turn.confirmed));
  const currentTimelineTurn = timeline.find((turn) => turn.turn_no === state?.turnNo) ?? timeline[timeline.length - 1];
  const currentEvidence = buildEvidenceEntries(currentTimelineTurn?.basis_refs);
  const contextJdReference = {
    source: 'jd',
    path: '/jd/text',
    excerpt: previewText(context.jdText),
  };

  const focusEvidence = (entry: StudioEvidenceEntry) => {
    if (realtimeController.state.locked) void realtimeController.pause('已切换到依据，实时对话已暂停。');
    setWorkspaceTab('evidence');
    setMobileWorkspaceOpen(true);
    setSelectedEvidenceKey(entry.key);
  };

  const openAnswerWorkspace = () => {
    setWorkspaceTab('answer');
    setMobileWorkspaceOpen(true);
    window.requestAnimationFrame(() => answerTabRef.current?.focus());
  };

  useEffect(() => {
    if (!selectedEvidenceKey || workspaceTab !== 'evidence') return;
    const frame = window.requestAnimationFrame(() => {
      const target = Array.from(document.querySelectorAll<HTMLElement>('[data-evidence-key]'))
        .find((element) => element.dataset.evidenceKey === selectedEvidenceKey);
      if (typeof target?.scrollIntoView === 'function') {
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [selectedEvidenceKey, workspaceTab]);

  return (
    <div ref={studioRef} className={styles.studio} data-testid="interview-studio" data-interview-studio style={suspended ? { display: 'none' } : undefined} role="dialog" tabIndex={-1} aria-modal="true" aria-labelledby="interview-studio-title">
      <header className={styles.topbar}>
        <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => closeRequestRef.current()}>{t("退出工作台")}</Button>
        <div className={styles.titleBlock}>
          <span className={styles.kicker}>{context.kind === 'quick_practice' ? context.archiveOrigin ? t("投递档案 Agent 面试") : t("快速练习") : t("真实投递")}</span>
          <h1 id="interview-studio-title">{title}</h1>
          {context.kind === 'quick_practice' && context.archiveOrigin && <small>{t("冻结档案 #{archive} · 简历 #{resume} · JD #{jd}", { archive: context.archiveOrigin.archive_id, resume: context.archiveOrigin.resume_id, jd: context.archiveOrigin.jd_version_id })}</small>}
        </div>
        <div className={styles.topActions}>
          <span className={styles.round}>{state ? t("第 {round} / {total} 轮", { round: state.turnNo, total: state.maxTurns }) : t("准备中")}</span>
          <Tag color={startError || terminalFailure || state?.phase === 'result_unknown' ? 'orange' : 'green'}>{terminalFailure ? t("需要重新开始") : startError || state?.phase === 'result_unknown' ? t("结果待确认") : t("来源已冻结")}</Tag>
          {onToggleHaru ? <Button type="text" icon={<MenuOutlined />} onClick={onToggleHaru}>{t("显示 Haru")}</Button> : null}
          <Button
            onClick={() => void finish()}
            loading={feedbackGenerating}
            aria-busy={feedbackGenerating}
            disabled={!attemptId || !state || working || realtimeState.locked || Boolean(proposal) || state?.phase === 'result_unknown' || state?.phase === 'contract_failed' || ['preflight', 'reading_question', 'waiting_for_speech', 'listening', 'end_candidate', 'transcribing', 'reviewing_transcript', 'submitting_confirmed_answer', 'generating_next_question', 'paused', 'result_unknown'].includes(continuousState.status)}
          >
            {feedbackGenerating ? t("正在生成复盘…") : t("结束并生成复盘")}
          </Button>
        </div>
      </header>

      <main className={styles.main}>
        <section className={`${styles.timeline} ${styles.conversationPane}`} aria-label={t('面试对话时间线')}>
          <div className={styles.timelineHeader}><div><span className={styles.kicker}>{t('面试对话')}</span><h2>{proposal ? t('练习复盘') : realtimeState.locked ? t('实时对话，回答自动记录') : t('保持对话，答案由你确认')}</h2></div><span className={styles.livePill}><i /> {proposal ? t('已完成') : state?.phase === 'contract_failed' ? t('需要重新开始') : state?.phase === 'result_unknown' ? t('需要对账') : t('本轮进行中')}</span></div>
          {feedbackGenerating ? (
            <div className={`${styles.studioStatus} ${styles.feedbackProgress}`} data-interview-studio-status role="status" aria-live="polite">
              <span className={styles.loader} />
              <div><strong>{t("正在生成复盘，通常需要几十秒")}</strong><span>{t("请保持当前页面打开；系统只会提交一次，完成后会在这里显示结果。")}</span></div>
            </div>
          ) : startError ? (
            <div className={styles.studioStatus} data-interview-studio-status>
              <Alert className={styles.alert} type="warning" showIcon message={t(startError)} action={<Button size="small" onClick={retry} disabled={working}>{t("使用原尝试恢复")}</Button>} />
            </div>
          ) : terminalFailure ? (
            <div ref={studioStatusRef} className={styles.studioStatus} data-interview-studio-status tabIndex={-1}>
              <Alert
                className={styles.alert}
                type="warning"
                showIcon
                message={t(terminalFailure.message)}
                action={terminalFailure.userAction === 'reload_source' ? (
                  <Button size="small" onClick={() => requestClose()} disabled={working}>{t("退出并重新加载")}</Button>
                ) : terminalFailure.userAction === 'restart_new_attempt' ? (
                  <Button size="small" onClick={() => void restartAfterTerminalFailure()} disabled={working}>{t("重新开始练习")}</Button>
                ) : (
                  <Button size="small" onClick={() => requestClose()} disabled={working}>{t("关闭")}</Button>
                )}
              />
            </div>
          ) : state?.phase === 'result_unknown' && state.error ? (
            <div ref={studioStatusRef} className={styles.studioStatus} data-interview-studio-status tabIndex={-1}>
              <Alert className={styles.alert} type="warning" showIcon message={t(state.error)} action={<Button size="small" onClick={retry} disabled={working}>{t("使用原尝试恢复")}</Button>} />
            </div>
          ) : state?.error ? (
            <div className={styles.studioStatus} data-interview-studio-status>
              <Alert className={styles.alert} type="warning" showIcon message={t(state.error)} />
            </div>
          ) : proposal ? (
            <div className={styles.studioStatus} data-interview-studio-status role="status" aria-live="polite">
              <Alert className={styles.alert} type="success" showIcon message={feedbackIsSafeEmpty ? t("复盘已完成，暂无可验证建议") : t("复盘已生成")} action={<Button size="small" onClick={revealFeedbackResult}>{t("查看复盘")}</Button>} />
            </div>
          ) : null}
          <div className={styles.conversationScroll} data-interview-conversation-scroll>
            <div className={styles.turnList} aria-live="polite">
              {timeline.map((turn) => (
                <article key={turn.turn_no} className={`${styles.turn} ${turn.turn_no === state?.turnNo ? styles.activeTurn : ''}`}>
                  <div className={styles.turnMarker}>{String(turn.turn_no).padStart(2, '0')}</div>
                  <div className={styles.turnBody}>
                    <div className={styles.turnMeta}><span>{t('面试官')}</span>{turn.turn_no > 1 ? <Tag>{questionLabel(turn)}</Tag> : null}<span className={styles.turnState}>{turn.confirmed ? (turn.acceptance_method === 'session_auto' ? t('语音自动记录 · 未人工校对') : turn.acceptance_method === 'manual' ? t('人工提交 · 已保存') : t('回答已保存 · 来源未知')) : turn.turn_no === state?.turnNo && !proposal ? t('等待回答') : ''}</span></div>
                    <h3 ref={turn.turn_no === state?.turnNo ? questionHeadingRef : undefined} tabIndex={turn.turn_no === state?.turnNo ? -1 : undefined} data-interview-studio-question>{turn.question}</h3>
                    {buildEvidenceEntries(turn.basis_refs).length ? (
                      <div className={styles.turnEvidence} aria-label={t("提问依据")} data-interview-studio-evidence-trigger>
                        <span className={styles.evidenceLabel}>{t("提问依据")}</span>
                        {buildEvidenceEntries(turn.basis_refs).map((entry) => (
                          <button key={entry.key} type="button" className={styles.evidenceLink} onClick={() => focusEvidence(entry)}>{entry.label}</button>
                        ))}
                      </div>
                    ) : null}
                    {turn.question_kind === 'follow_up' && turn.parent_turn_no ? (
                      <button type="button" className={styles.followUpLink} data-interview-studio-follow-up onClick={() => {
                        const entry = buildEvidenceEntries(turn.basis_refs)[0];
                        if (entry) focusEvidence(entry);
                      }}>{t("上一轮回答 → 当前追问")}</button>
                    ) : null}
                    {turn.turn_no === state?.turnNo && !turn.confirmed && !proposal ? <span className={styles.questionHint}>{realtimeState.locked ? t('当前问题 · 本场已授权自动记录') : t('当前问题 · 先回答，再由你确认提交')}</span> : null}
                    {turn.answer && turn.confirmed ? (
                      <div className={styles.candidateMessage} data-interview-speaker="candidate">
                        <span>{t("你")}</span>
                        <p className={styles.answerBubble}>{turn.answer}</p>
                      </div>
                    ) : null}
                  </div>
                </article>
              ))}
              {!timeline.length ? <div className={styles.loadingTurn}><span className={styles.loader} />{t("正在创建冻结 Attempt…")}</div> : null}
            </div>
            {state?.phase === 'next_question_generating' ? <div className={styles.generating} role="status" aria-live="polite"><span className={styles.loader} />{t("正在根据已确认回答准备下一题…")}</div> : null}
            {voiceReview?.saveState === 'unknown' ? <Alert className={styles.alert} type="warning" showIcon message={t("表达复盘保存结果待确认，原保存尝试已保留。")} action={<Button size="small" onClick={() => void retryVoiceReview()} disabled={working}>{t("使用原尝试恢复")}</Button>} /> : null}
            {voiceReview?.saveError ? <Alert className={styles.alert} type="warning" showIcon message={t(voiceReview.saveError)} /> : null}
            {state?.phase === 'completed' && !proposal ? <div className={styles.completeCard}><CheckCircleOutlined /><div><strong>{t("本轮已完成")}</strong><span>{t("你可以结束并生成复盘，或退出保留已确认的回答。")}</span></div></div> : null}
            {proposal ? <section ref={feedbackResultRef} tabIndex={-1} data-interview-feedback-result className={styles.feedbackCard} aria-label={t("复盘建议")}><span className={styles.kicker}>{t("复盘建议")}</span><h2>{feedbackIsSafeEmpty ? t("复盘已完成") : t("复盘建议已准备好")}</h2><p>{feedbackIsSafeEmpty ? t("本轮没有生成可验证的复盘建议；已确认回答仍然保留。") : t("建议只来自本次已确认回答与冻结来源。正式投递和快速练习会保持各自的来源边界。")}</p>{feedbackItems.length ? <ul>{feedbackItems.map((item) => <li key={item.id}>{item.text}</li>)}</ul> : null}
              {context.kind === 'quick_practice' && onContinueStandalonePractice
                ? <Button onClick={onContinueStandalonePractice}>{t("继续专项学习")}</Button> : null}</section> : null}
          </div>
          <Button
            hidden={Boolean(proposal)}
            ref={mobileWorkspaceTriggerRef}
            className={styles.mobileWorkspaceTrigger}
            type="primary"
            aria-expanded={mobileWorkspaceOpen}
            aria-controls="interview-answer-workspace"
            onClick={openAnswerWorkspace}
          >
            {t("打开回答工作台")}</Button>
        </section>

        <aside hidden={Boolean(proposal)} id="interview-answer-workspace" className={`${styles.answerWorkspace} ${mobileWorkspaceOpen ? styles.mobileWorkspaceOpen : ''}`} aria-label={t("回答与依据工作台")}>
          <div className={styles.workspaceHeader}>
            <div className={styles.workspaceTabs} role="tablist" aria-label={t('回答工作台视图')}>
              <button ref={answerTabRef} type="button" role="tab" aria-selected={workspaceTab === 'answer'} aria-controls="interview-answer-panel" className={workspaceTab === 'answer' ? styles.activeWorkspaceTab : ''} onClick={() => setWorkspaceTab('answer')}>{t('回答')}</button>
              <button type="button" role="tab" aria-selected={workspaceTab === 'evidence'} aria-controls="interview-evidence-panel" className={workspaceTab === 'evidence' ? styles.activeWorkspaceTab : ''} onClick={() => {
                if (realtimeController.state.locked) void realtimeController.pause('已切换到依据，实时对话已暂停。');
                setWorkspaceTab('evidence');
              }}>{t('依据')}</button>
            </div>
            <Button className={styles.mobileWorkspaceClose} type="text" onClick={() => {
              if (realtimeController.state.locked) void realtimeController.pause('回答工作台已关闭，实时对话已暂停。');
              setMobileWorkspaceOpen(false);
              window.requestAnimationFrame(() => mobileWorkspaceTriggerRef.current?.focus());
            }}>{t("关闭回答工作台")}</Button>
          </div>

          <div className={styles.workspaceQuestion} aria-label={t("本题回答")}><span>{t("面试官")}</span><p>{currentQuestion}</p></div>
          {workspaceTab === 'answer' ? (
            <div id="interview-answer-panel" role="tabpanel" className={styles.answerWorkspacePanel} data-interview-studio-answer aria-label={t("回答工作台")}>
              <div className={styles.answerWorkspaceBody}>
                {archiveTextOnly ? <textarea
                  aria-label={t("本题回答")}
                  value={state?.answer ?? ''}
                  disabled={!state || working || !!startError || !!terminalFailure || ['result_unknown', 'contract_failed', 'completed', 'next_question_generating'].includes(state.phase)}
                  onChange={event => update({ type: 'draft_changed', answer: event.target.value })}
                /> : <>
                <RealtimeVoicePanel
                  state={realtimeState}
                  disabled={!state || !attemptId || working || continuousInProgress || Boolean(startError) || Boolean(terminalFailure) || !['question_ready', 'answering', 'transcript_review'].includes(state?.phase ?? '') || Boolean(state?.answer.trim()) || voiceDirty}
                  onStart={(consentRevision, takeover) => {
                    setMobileWorkspaceOpen(true);
                    if (state && attemptId) void realtimeController.start({ context: guardedContext(), attemptId, turnNo: state.turnNo, consentRevision, takeover });
                  }}
                  onPause={() => void realtimeController.pause()}
                  onStop={() => realtimeController.stopForReview()}
                  onRepeat={() => realtimeController.repeat()}
                  onDiscard={() => realtimeController.discardTranscript()}
                  onManual={(text) => { update({ type: 'answer_mode', mode: 'voice' }); update({ type: 'transcript_ready', answer: text }); }}
                />
                <ContinuousVoiceModePanel
                  status={continuousState.status}
                  countdownSeconds={continuousState.countdownSeconds}
                  error={continuousState.error}
                  disabled={realtimeState.locked || !state || working || Boolean(startError) || Boolean(terminalFailure) || ['result_unknown', 'contract_failed', 'completed', 'next_question_generating', 'answer_submitting', 'feedback_submitting'].includes(state?.phase ?? '')}
                  onEnable={enableContinuous}
                  onDisable={disableContinuous}
                  onSkipReading={() => continuousController.skipReading()}
                  onCancelCountdown={() => continuousController.cancelEndCandidate()}
                  onPause={() => continuousController.pause()}
                  onResume={() => continuousController.resume()}
                  onStop={() => continuousController.manualStop()}
                  onFallback={fallbackContinuous}
                />
                <VoiceAnswerComposer
                  question={currentQuestion}
                  disabled={realtimeState.locked || !state || Boolean(startError) || Boolean(terminalFailure) || working || state?.phase === 'result_unknown' || state?.phase === 'contract_failed' || state?.phase === 'completed' || state?.phase === 'next_question_generating'}
                  textValue={state?.answer ?? ''}
                  onTextChange={(answer) => update({ type: 'draft_changed', answer })}
                  submitRevision={voiceSubmitRevision}
                  onConfirmTranscript={(answer) => {
                    update({ type: 'transcript_ready', answer });
                    update({ type: 'transcript_confirmed' });
                  }}
                  onVoiceReviewConfirmed={(answer, summary) => {
                    update({ type: 'transcript_ready', answer });
                    update({ type: 'transcript_confirmed' });
                    const review = { turnNo: state?.turnNo ?? 1, summary, saveState: 'idle' as const, idempotencyKey: key('voice') };
                    voiceReviewRef.current = review;
                    setVoiceReview(review);
                    if (continuousState.status === 'reviewing_transcript') {
                      continuousController.confirmTranscript(answer);
                      return;
                    }
                  }}
                  onAnswerModeChange={(mode) => update({ type: 'answer_mode', mode })}
                  continuous
                  compact
                  continuousCommand={continuousCommand}
                  onContinuousEvent={handleContinuousEvent}
                  onDirtyChange={setVoiceDirty}
                  onActivityChange={onActivityChange}
                />
                </>}
              </div>
              <div className={styles.workspaceActions}>
                <span>{state?.answerMode === 'voice' ? t("语音必须先核对文字，再进入同一个提交流程。") : t("提交后回答会冻结，系统自动准备下一题。")}</span>
                <Button type="primary" size="large" icon={<SendOutlined />} disabled={!canSubmit} onClick={() => void submitAnswer()}>{t("确认并提交回答")}</Button>
                {hasConfirmedAnswer && state?.phase === 'answering' ? <span className={styles.confirmedHint}>{t("回答已经发送，正在准备下一步…")}</span> : null}
              </div>
            </div>
          ) : (
            <section id="interview-evidence-panel" role="tabpanel" className={`${styles.evidence} ${styles.evidenceWorkspaceBody}`} aria-label={t("本轮依据")}>
              <div className={styles.evidenceHeader}><div><span className={styles.kicker}>{t("本轮来源")}</span><h2>{t("提问依据")}</h2></div><Button type="text" onClick={() => setWorkspaceTab('answer')}>{t("返回回答")}</Button></div>
              <div className={styles.sourceCard} data-evidence-key={evidenceKey(contextJdReference)} data-evidence-active={selectedEvidenceKey === evidenceKey(contextJdReference)} data-evidence-expanded={jdExpanded}>
                <FileTextOutlined />
                <div><strong>{t("JD · 冻结版本")}</strong><p>{jdExpanded ? context.jdText : previewText(context.jdText)}</p>{context.jdText.length > 180 ? <button type="button" className={styles.expandEvidence} onClick={() => setJdExpanded((expanded) => !expanded)}>{jdExpanded ? t("收起全文") : t("展开全文")}</button> : null}</div>
              </div>
              <div className={styles.sourceCard}><FileTextOutlined /><div><strong>{t("简历 · 已选快照")}</strong><p>{t("已使用候选人确认的第 {resumeId} 份简历快照；原始内容不会在 Studio 中编辑。", { resumeId: context.resumeId })}</p></div></div>
              <div className={styles.evidenceList} aria-label={t("当前问题引用")}><strong>{t("当前问题引用")}</strong>{currentEvidence.length ? currentEvidence.map((entry) => (
                <div key={entry.key}><button type="button" className={styles.evidenceExcerpt} data-evidence-key={entry.key} data-evidence-active={selectedEvidenceKey === entry.key} onClick={() => focusEvidence(entry)}><span>{entry.label}</span><q>{entry.excerpt}</q></button><EvidenceTechnicalDetails path={entry.path} /></div>
              )) : <p className={styles.emptyEvidence}>{t("当前问题的来源正在整理，旧历史仍保持只读。")}</p>}</div>
              <div className={styles.sourceNote}>{t("快速练习只关联 Practice Case，不会写入投递、日程、Knowledge、Memory、Story 或 Offer。")}</div>
            </section>
          )}
        </aside>
      </main>
    </div>
  );
}
