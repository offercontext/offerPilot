import { t, getLocale, formatNumber, translateKnownLabel } from '@/i18n';
import { parseTurnPresentation, type TurnPresentation } from '@/lib/pilotReplyPresentation';
export { parseTurnPresentation } from '@/lib/pilotReplyPresentation';
export type { TurnPresentation } from '@/lib/pilotReplyPresentation';
import type { ChatMessage, Conversation, PendingAction, PilotPageContext } from '@/types/chat';
import type { ConfirmationInput } from '@/services/chat';
import { STATUS_LABELS, type ApplicationStatus } from '@/types/application';
import { OFFER_STATUS_LABELS, type OfferStatus } from '@/types/offer';
import dayjs from 'dayjs';
import { toolMeta } from './capabilities';

export type EvidenceKind =
  | 'application'
  | 'event'
  | 'jd'
  | 'note'
  | 'knowledge'
  | 'offer'
  | 'resume'
  | 'unknown';

export type EvidenceTarget =
  | { kind: 'application'; id: number }
  | { kind: 'offer'; id: number }
  | { kind: 'resume'; id: number }
  | { kind: 'event'; id: number; scheduledAt: string };

export interface EvidenceItem {
  /** Display-only authored labels, evaluated without changing evidence identity. */
  localization?: { title?: () => string; meta?: () => string | undefined };
  id: string;
  kind: EvidenceKind;
  target?: EvidenceTarget;
  title: string;
  meta?: string;
  snippet?: string;
  source: string;
  /** Number of identical source records collapsed into this entry. */
  occurrences?: number;
}

export interface EvidenceSelection {
  /** Distinct records selected for the bounded default view. */
  visible: EvidenceItem[];
  /** Omitted records that share a normalized cluster with a visible record. */
  similar: EvidenceItem[];
  /** Every omitted distinct record, including records in other clusters. */
  remainingCount: number;
}

export interface ToolStep {
  /** Keep authored labels live while preserving the stored tool result and disclosure state. */
  localization?: { detail?: () => string | undefined; resultText?: () => string | undefined };
  /** Backend tool name, e.g. list_offers. */
  name: string;
  /** Backend tool call id used to associate result messages. */
  toolCallId?: string;
  /** Optional short detail extracted from the call arguments or result. */
  detail?: string;
  /** Verifiable records returned by the tool. */
  evidence?: EvidenceItem[];
  /** Plain text returned by the tool when it is not structured evidence. */
  resultText?: string;
  /** True when the tool returned a result that could not be parsed for evidence. */
  evidenceUnavailable?: boolean;
}

export interface UITurn {
  persistedConversationId?: number;
  persistedMessageId?: number;
  memorySourceToken?: string;
  memoryReceipt?: ChatMessage['memory_receipt'];
  image_attachments?: import('@/services/chatImages').ChatImageReference[];
  /** True only for an authored fallback, never a user-supplied task title. */
  taskTitleIsFallback?: boolean;
  id?: string;
  action?: import('@/features/actionPresentation/contracts').ActionPresentationV1;
  role: 'user' | 'assistant';
  content: string;
  /** Tool steps the assistant ran before producing this answer. */
  steps?: ToolStep[];
  /** Short label reconstructed from the most recent user request. */
  taskTitle?: string;
  /** Structured Pilot conclusion and actions reconstructed from persisted Markdown. */
  presentation?: TurnPresentation;
}

const TASK_TITLE_MAX_LENGTH = 36;
export interface ChatRequestContext {
  context_type?: 'workspace' | 'application';
  context_ref?: string | number;
  mode?: 'general' | 'nego_coach';
  page_context?: PilotPageContext;
}

export type PendingAutoSelectAction = 'suppress' | 'allow';

export function pendingAutoSelectReducer(
  _suppressed: boolean,
  action: PendingAutoSelectAction,
): boolean {
  return action === 'suppress';
}

export function shouldApplyConversationRequest(
  requestId: number,
  currentRequestId: number,
  autoSelectSuppressed: boolean,
): boolean {
  return requestId === currentRequestId && !autoSelectSuppressed;
}

export function isCurrentVisibleConversationRequest(
  requestGeneration: number,
  currentGeneration: number,
): boolean {
  return requestGeneration === currentGeneration;
}

export interface ActiveConversationRequestOwner {
  kind: 'chat' | 'confirmation' | 'undo';
  conversationId?: number;
  confirmationToken?: string;
}

export function shouldAbortActiveRequestOnClose(
  _request: ActiveConversationRequestOwner | null,
): boolean {
  return false;
}

export function shouldAbortActiveRequestOnReplacement(
  request: ActiveConversationRequestOwner | null,
): boolean {
  return request !== null && request.kind !== 'confirmation';
}

export function clearOwnedConfirmationLock<T>(
  locks: Map<number, T>,
  conversationId: number,
  owner: T,
): boolean {
  if (locks.get(conversationId) !== owner) return false;
  return locks.delete(conversationId);
}

export function hasConfirmationSettled(
  pending: PendingAction | null | undefined,
  expectedConfirmationToken: string,
): boolean {
  return (
    pending === null ||
    (pending !== undefined && pending.confirmation_token !== expectedConfirmationToken)
  );
}

export function shouldConsumeConfirmationSettlement(
  pending: PendingAction | null | undefined,
  expectedConfirmationToken: string,
  viewIsCurrent: boolean,
): boolean {
  return viewIsCurrent && hasConfirmationSettled(pending, expectedConfirmationToken);
}

export function confirmationInputForRetry(
  input: ConfirmationInput | null,
): ConfirmationInput | null {
  if (input === null) return null;
  if (input.approved) {
    return {
      approved: true,
      ...(input.operation_id ? { operation_id: input.operation_id } : {}),
      confirmation_token: input.confirmation_token,
      ...(input.edited_args ? { edited_args: { ...input.edited_args } } : {}),
    };
  }
  return {
    approved: false,
    ...(input.operation_id ? { operation_id: input.operation_id } : {}),
    confirmation_token: input.confirmation_token,
    ...(input.rejection_feedback !== undefined
      ? { rejection_feedback: input.rejection_feedback }
      : {}),
  };
}

export function confirmationErrorRequiresSync(code: unknown): boolean {
  return code === 'stale_pending_action' || code === 'confirmation_in_progress';
}

/** A pre-execution validation rejection leaves the reviewed action safely retryable. */
export function confirmationErrorAllowsImmediateRetry(code: unknown): boolean {
  return code === 'http_422';
}

export function shouldRestoreConfirmationRetryFocus(
  restoreRequested: boolean,
  confirmError: string | null,
  loading: boolean,
): boolean {
  return restoreRequested && confirmError !== null && !loading;
}

interface BuildChatRequestContextOptions {
  conversationId?: number;
  offerApplicationId?: number;
  offerId?: number;
  pageContext?: PilotPageContext;
}

export function buildChatRequestContext({
  conversationId,
  offerApplicationId,
  offerId,
  pageContext,
}: BuildChatRequestContextOptions): ChatRequestContext {
  if (conversationId !== undefined) {
    return pageContext ? { page_context: pageContext } : {};
  }

  if (offerApplicationId !== undefined) {
    return {
      context_type: 'application',
      context_ref: offerApplicationId,
      mode: 'nego_coach',
      ...(pageContext ? { page_context: pageContext } : {}),
    };
  }

  if (pageContext?.entity?.kind === 'application') {
    return {
      context_type: 'application',
      context_ref: pageContext.entity.id,
      mode: 'general',
      page_context: pageContext,
    };
  }

  return {
    context_type: 'workspace',
    context_ref: '',
    mode: offerId !== undefined ? 'nego_coach' : 'general',
    ...(pageContext ? { page_context: pageContext } : {}),
  };
}

const EVIDENCE_SNIPPET_MAX = 180;
const APPLICATION_EVIDENCE_SOURCES = new Set(['list_applications', 'get_application']);
const OFFER_EVIDENCE_SOURCES = new Set(['list_offers', 'get_offer', 'compare_offers']);
const RESUME_EVIDENCE_SOURCES = new Set(['list_resumes', 'get_resume']);
const RESUME_MATCH_EVIDENCE_SOURCES = new Set(['list_resume_matches']);
const EVENT_EVIDENCE_SOURCES = new Set(['list_application_events', 'get_application_event']);

interface RawToolCall {
  id?: string;
  function?: { name?: string; arguments?: string };
  name?: string;
  arguments?: string;
  args?: string | Record<string, unknown>;
}

/** Parse the stored tool_calls JSON into normalized {name, detail} steps. */
function parseToolCalls(raw?: string): ToolStep[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  const calls: RawToolCall[] = Array.isArray(parsed) ? parsed : [parsed as RawToolCall];
  const steps: ToolStep[] = [];
  for (const c of calls) {
    const name = c?.function?.name ?? c?.name;
    if (!name) continue;
    const argsStr = c?.function?.arguments ?? c?.arguments ?? stringifyArgs(c?.args);
    steps.push({ name, toolCallId: c?.id, detail: extractDetail(argsStr, name), localization: { detail: () => extractDetail(argsStr, name) } });
  }
  return steps;
}

/** Best-effort short label from a JSON arguments string (status / query / id). */
function extractDetail(argsStr?: string, toolName?: string): string | undefined {
  if (!argsStr) return undefined;
  try {
    const args = JSON.parse(argsStr) as Record<string, unknown>;
    for (const key of ['status', 'query', 'event_type', 'title', 'company_name']) {
      const v = args[key];
      if (typeof v === 'string' && v.trim()) {
        const statusLabel = toolName === 'create_offer' || toolName === 'update_offer'
          || OFFER_EVIDENCE_SOURCES.has(toolName ?? '') ? offerStatusLabel : applicationStatusLabel;
        const label = key === 'status' ? statusLabel(v) ?? v.trim() : v.trim();
        return label.slice(0, 24);
      }
    }
    const ids = args['ids'] ?? args['offer_ids'];
    if (Array.isArray(ids)) return t("{count} 项", { count: ids.length });
  } catch {
    /* ignore malformed args */
  }
  return undefined;
}

function stringifyArgs(args?: string | Record<string, unknown>): string | undefined {
  if (!args) return undefined;
  if (typeof args === 'string') return args;
  return JSON.stringify(args);
}

function parseToolResult(
  content: string,
  source: string,
): Pick<ToolStep, 'detail' | 'evidence' | 'resultText' | 'evidenceUnavailable' | 'localization'> {
  const trimmed = content.trim();
  if (!trimmed) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      return { evidenceUnavailable: true };
    }
    return { resultText: trimmed.slice(0, 160) };
  }
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  if (Array.isArray(parsed) && parsed.length === 0) {
    return { resultText: t("没有匹配结果"), localization: { resultText: () => t("没有匹配结果") } };
  }
  const evidence = rows.flatMap((row, index) => evidenceFromRecord(row, source, index));
  const resultText = evidence.length ? undefined : plainResultText(parsed);
  return {
    detail: evidence[0]?.title,
    localization: { detail: () => evidence[0]?.localization?.title?.() ?? evidence[0]?.title },
    evidence: evidence.length ? evidence : undefined,
    resultText,
    evidenceUnavailable: evidence.length || resultText ? undefined : true,
  };
}

function evidenceFromRecord(row: unknown, source: string, index: number): EvidenceItem[] {
  if (!row || typeof row !== 'object') return [];
  const record = row as Record<string, unknown>;
  const id = String(
    record.id ?? record.resume_match_id ?? record.search_result_id ?? record.chunk_id ?? record.document_id ?? `${source}-${index}`,
  );
  const recordType = text(record.record_type);
  const isResumeMatch = source.includes('resume_match') || recordType === 'resume_match';
  if (isResumeMatch) {
    const target = hasCompatibleRecordType(recordType, source, ['resume_match'], RESUME_MATCH_EVIDENCE_SOURCES)
      ? resumeTarget(record.resume_id)
      : undefined;
    return [
      {
        localization: { title: () => t("简历匹配 #{id}", { id: id }), meta: () => compact([numericMeta(record.resume_id, t("简历")), numericMeta(record.application_id, t("投递"))]).join(' · ') },
        id: `${source}-${id}`,
        kind: 'resume',
        ...(target ? { target } : {}),
        title: t("简历匹配 #{id}", { id: id }),
        meta: compact([numericMeta(record.resume_id, t("简历")), numericMeta(record.application_id, t("投递"))]).join(' · '),
        snippet: previewText(jdSummary(record.result) || text(record.jd_text)),
        source,
      },
    ];
  }
  const isResume = source.includes('resume') || recordType === 'resume';
  if (isResume) {
    const title = text(record.name) || t("简历 #{id}", { id: id });
    const target = hasCompatibleRecordType(recordType, source, ['resume'], RESUME_EVIDENCE_SOURCES)
      ? resumeTarget(record.id)
      : undefined;
    return [
      {
        localization: { title: () => text(record.name) || t("简历 #{id}", { id: id }), meta: () => text(record.parse_status) },
        id: `${source}-${id}`,
        kind: 'resume',
        ...(target ? { target } : {}),
        title,
        meta: text(record.parse_status),
        snippet: previewText(record.parsed_data),
        source,
      },
    ];
  }
  const isJD = source.includes('jd') || recordType === 'jd_analysis';
  if (isJD) {
    return [
      {
        localization: { title: () => t("JD 分析 #{id}", { id: id }), meta: () => compact([text(record.jd_source), numericMeta(record.application_id, t("投递"))]).join(' \u00b7 ') },
        id: `${source}-${id}`,
        kind: 'jd',
        title: t("JD 分析 #{id}", { id: id }),
        meta: compact([text(record.jd_source), numericMeta(record.application_id, t("投递"))]).join(' \u00b7 '),
        snippet: previewText(jdSummary(record.result) || text(record.jd_text)),
        source,
      },
    ];
  }
  const isEvent = source.includes('event') || recordType === 'event' || recordType === 'application_event';
  if (isEvent) {
    const title = text(record.company_name) || text(record.title) || t("日程 #{id}", { id: id });
    const target = hasCompatibleRecordType(recordType, source, ['event', 'application_event'], EVENT_EVIDENCE_SOURCES)
      ? eventTarget(record)
      : undefined;
    return [
      {
        localization: { title: () => text(record.company_name) || text(record.title) || t("日程 #{id}", { id: id }), meta: () => compact([
          text(record.position_name),
          text(record.event_type),
          text(record.subtype),
          text(record.scheduled_at),
        ]).join(' \u00b7 ') },
        id: `${source}-${id}`,
        kind: 'event',
        ...(target ? { target } : {}),
        title,
        meta: compact([
          text(record.position_name),
          text(record.event_type),
          text(record.subtype),
          text(record.scheduled_at),
        ]).join(' \u00b7 '),
        snippet: previewText(record.notes),
        source,
      },
    ];
  }
  const company = text(record.company_name);
  const position = text(record.position_name);
  if (company) {
    if ('total_cash' in record || 'deadline' in record) {
      const amount = typeof record.total_cash === 'number' ? `${Math.round(record.total_cash / 10000)}w` : '';
      const target = hasCompatibleRecordType(recordType, source, ['offer'], OFFER_EVIDENCE_SOURCES)
        ? offerTarget(record.id)
        : undefined;
      return [
        {
        localization: { title: () => company, meta: () => compact([position, getLocale() === 'en-US' && typeof record.total_cash === 'number' ? formatNumber(record.total_cash, { maximumFractionDigits: 0 }) : amount, text(record.deadline), offerStatusLabel(record.status)]).join(' \u00b7 ') },
          id: `offer-${id}`,
          kind: 'offer',
          ...(target ? { target } : {}),
          title: company,
          meta: compact([position, amount, text(record.deadline), offerStatusLabel(record.status)]).join(' \u00b7 '),
          snippet: previewText(text(record.assessment) || text(record.notes)),
          source,
        },
      ];
    }
    const target = hasCompatibleRecordType(recordType, source, ['application'], APPLICATION_EVIDENCE_SOURCES)
      ? applicationTarget(record.id)
      : undefined;
    return [
      {
        localization: { title: () => company, meta: () => compact([position, applicationStatusLabel(record.status), text(record.first_applied_at)]).join(' \u00b7 ') },
        id: `application-${id}`,
        kind: 'application',
        ...(target ? { target } : {}),
        title: company,
        meta: compact([position, applicationStatusLabel(record.status), text(record.first_applied_at)]).join(' \u00b7 '),
        snippet: previewText(record.notes),
        source,
      },
    ];
  }
  const title = text(record.title) || text(record.document_title) || text(record.round) || text(record.name);
  if (title) {
    const isKnowledge = source.includes('knowledge') || recordType?.startsWith('knowledge');
    const rawSnippet = isKnowledge
      ? text(record.snippet) || text(record.summary) || text(record.content) || text(record.weak_points)
      : text(record.snippet) || text(record.content) || text(record.summary) || text(record.weak_points);
    return [
      {
        localization: { title: () => title, meta: () => compact([
          text(record.source_name),
          text(record.event_type),
          text(record.subtype),
          text(record.scheduled_at),
          text(record.date),
        ]).join(' \u00b7 ') },
        id: `${source}-${id}`,
        kind: isKnowledge ? 'knowledge' : source.includes('event') ? 'event' : 'note',
        title,
        meta: compact([
          text(record.source_name),
          text(record.event_type),
          text(record.subtype),
          text(record.scheduled_at),
          text(record.date),
        ]).join(' \u00b7 '),
        snippet: previewText(rawSnippet),
        source,
      },
    ];
  }
  return [];
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function safePositiveRecordId(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function hasCompatibleRecordType(
  recordType: string | undefined,
  source: string,
  expected: string[],
  supportedSources: Set<string>,
): boolean {
  return expected.includes(recordType ?? '') || (recordType === undefined && supportedSources.has(source));
}

function applicationTarget(value: unknown): EvidenceTarget | undefined {
  const id = safePositiveRecordId(value);
  return id === undefined ? undefined : { kind: 'application', id };
}

function offerTarget(value: unknown): EvidenceTarget | undefined {
  const id = safePositiveRecordId(value);
  return id === undefined ? undefined : { kind: 'offer', id };
}

function resumeTarget(value: unknown): EvidenceTarget | undefined {
  const id = safePositiveRecordId(value);
  return id === undefined ? undefined : { kind: 'resume', id };
}

function eventTarget(record: Record<string, unknown>): EvidenceTarget | undefined {
  const id = safePositiveRecordId(record.application_event_id) ?? safePositiveRecordId(record.id);
  const scheduledAt = text(record.scheduled_at);
  if (id === undefined || !scheduledAt || !isValidEvidenceTimestamp(scheduledAt)) return undefined;
  return { kind: 'event', id, scheduledAt };
}

function isApplicationStatus(value: unknown): value is ApplicationStatus {
  return typeof value === 'string' && value in STATUS_LABELS;
}

function offerStatusLabel(value: unknown): string | undefined {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(OFFER_STATUS_LABELS, value)
    ? OFFER_STATUS_LABELS[value as OfferStatus]
    : undefined;
}

function applicationStatusLabel(value: unknown): string | undefined {
  if (!isApplicationStatus(value)) return text(value);
  return STATUS_LABELS[value];
}

function previewText(value: unknown, maxLength = EVIDENCE_SNIPPET_MAX): string | undefined {
  const raw = text(value);
  if (!raw) return undefined;
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(0, maxLength - 3)).trimEnd()}...`;
}

function numericMeta(value: unknown, label: string): string | undefined {
  return typeof value === 'number' && value > 0 ? `${label} #${value}` : undefined;
}

function jdSummary(value: unknown): string | undefined {
  const raw = text(value);
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return text(parsed.summary);
  } catch {
    return raw.slice(0, 160);
  }
}

function compact(values: Array<string | undefined>): string[] {
  return values.filter((value): value is string => Boolean(value));
}

function plainResultText(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 160);
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  return text(record.error) || text(record.message);
}

/**
 * Rebuild displayable turns from the full stored message list, attaching the
 * tool steps that preceded each assistant answer so ProcessTimeline can render
 * "what the AI did". Tool-result turns and empty tool-call turns are folded in.
 */
export function buildTurns(stored: ChatMessage[]): UITurn[] {
  const turns: UITurn[] = [];
  let pending: ToolStep[] = [];
  let nextFallbackToolIndex = 0;
  let assignedToolIndexes = new Set<number>();
  let latestUserContent: string | undefined;
  let pendingMessageId: number | undefined;
  for (const m of stored) {
    if (m.role === 'user') {
      turns.push({ id: `message:${m.id}`, persistedConversationId: m.conversation_id, persistedMessageId: m.id,
        memorySourceToken: m.memory_source_token,
        role: 'user', content: m.content, image_attachments: m.image_attachments });
      latestUserContent = m.content;
      pending = [];
      nextFallbackToolIndex = 0;
      assignedToolIndexes = new Set();
    } else if (m.role === 'assistant') {
      const steps = parseToolCalls(m.tool_calls);
      if (steps.length) {
        pending = pending.concat(steps);
        pendingMessageId = m.id;
      }
      if (m.content.trim()) {
        const hasPendingToolResults = pending.length > 0 && steps.length === 0;
        const isFinalAssistantReply = steps.length === 0;
        const presentation = isFinalAssistantReply ? parseTurnPresentation(m.content) : undefined;
        turns.push({
          id: `message:${m.id}`,
          persistedConversationId: m.conversation_id, persistedMessageId: m.id,
          memoryReceipt: m.memory_receipt,
          memorySourceToken: m.memory_source_token,
          role: 'assistant',
          content: presentation?.detailMarkdown ?? m.content,
          steps: hasPendingToolResults ? pending : undefined,
          taskTitle: isFinalAssistantReply ? taskTitleFor(latestUserContent) : undefined,
          taskTitleIsFallback: isFinalAssistantReply && !latestUserContent?.trim(),
          presentation,
        });
        if (hasPendingToolResults) {
          pending = [];
          nextFallbackToolIndex = 0;
          assignedToolIndexes = new Set();
        }
      }
    } else if (m.role === 'tool') {
      const toolIndex = resolveToolResultIndex(pending, assignedToolIndexes, m.tool_call_id, nextFallbackToolIndex);
      const step = pending[toolIndex];
      if (step) {
        if (!m.tool_call_id) nextFallbackToolIndex = toolIndex + 1;
        assignedToolIndexes.add(toolIndex);
        const parsed = parseToolResult(m.content, step.name);
        pending[toolIndex] = {
          ...step,
          detail: parsed.detail ?? step.detail,
          localization: {
            detail: () => parsed.localization?.detail?.() ?? step.localization?.detail?.() ?? parsed.detail ?? step.detail,
            resultText: () => parsed.localization?.resultText?.() ?? parsed.resultText,
          },
          evidence: parsed.evidence,
          resultText: parsed.resultText,
          evidenceUnavailable: parsed.evidenceUnavailable,
        };
      }
    }
  }
  if (pending.length) {
    turns.push({ id: `tool_group:${pendingMessageId}`, role: 'assistant', content: '', steps: pending });
  }
  return turns;
}

function taskTitleFor(content: string | undefined): string {
  const normalized = content?.replace(/\s+/g, ' ').trim() ?? '';
  if (!normalized) return t("本轮任务");
  const codePoints = Array.from(normalized);
  if (codePoints.length <= TASK_TITLE_MAX_LENGTH) return normalized;
  return `${codePoints.slice(0, TASK_TITLE_MAX_LENGTH - 1).join('')}…`;
}

function resolveToolResultIndex(
  pending: ToolStep[],
  assignedIndexes: Set<number>,
  toolCallId: string | undefined,
  fallbackIndex: number,
): number {
  if (toolCallId) {
    const match = pending.findIndex((step) => step.toolCallId === toolCallId);
    if (match >= 0) return match;
  }
  const unfilled = pending.findIndex((_step, index) => index >= fallbackIndex && !assignedIndexes.has(index));
  if (unfilled >= 0) return unfilled;
  return pending.findIndex((_step, index) => !assignedIndexes.has(index));
}

function normalizeEvidenceValue(value?: string): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Stable exact-record identity. Display metadata prevents conflicting records from being collapsed. */
export function evidenceIdentity(item: EvidenceItem): string {
  return JSON.stringify([
    normalizeEvidenceValue(item.source),
    item.id,
    item.kind,
    normalizeEvidenceValue(item.title),
    normalizeEvidenceValue(item.meta),
    normalizeEvidenceValue(item.snippet),
  ]);
}

function distinctEvidenceWithOccurrences(items: EvidenceItem[]): EvidenceItem[] {
  const indexByIdentity = new Map<string, number>();
  const distinct: EvidenceItem[] = [];
  for (const item of items) {
    const identity = evidenceIdentity(item);
    const existingIndex = indexByIdentity.get(identity);
    if (existingIndex === undefined) {
      indexByIdentity.set(identity, distinct.length);
      distinct.push({ ...item, occurrences: item.occurrences ?? 1 });
      continue;
    }
    const existing = distinct[existingIndex];
    distinct[existingIndex] = {
      ...existing,
      occurrences: (existing.occurrences ?? 1) + (item.occurrences ?? 1),
    };
  }
  return distinct;
}

/** Stable identity for timeline expansion state across MessageBubble reuse. */
export function toolStepSetIdentity(steps: ToolStep[]): string {
  return JSON.stringify(
    steps.map((step) => ({
      name: step.name,
      toolCallId: step.toolCallId,
      detail: step.detail,
      resultText: step.resultText,
      evidenceUnavailable: step.evidenceUnavailable,
      evidence: step.evidence?.map((item) => ({
        identity: evidenceIdentity(item),
        kind: item.kind,
        title: item.title,
        meta: item.meta,
        snippet: item.snippet,
      })),
    })),
  );
}

/** Stable evidence-set identity used to reset local disclosure state on a conversation change. */
export function evidenceSetIdentity(
  items: EvidenceItem[],
  similar: EvidenceItem[] = [],
  remaining: EvidenceItem[] = [],
): string {
  const identityWithOccurrences = (item: EvidenceItem) =>
    `${evidenceIdentity(item)}:${item.occurrences ?? 1}`;
  return `visible:${items.map(identityWithOccurrences).join('\u001f')}|similar:${similar.map(identityWithOccurrences).join('\u001f')}|remaining:${remaining.map(identityWithOccurrences).join('\u001f')}`;
}

/** Return the distinct records omitted from a bounded view in their original encounter order. */
export function remainingEvidence(items: EvidenceItem[], visible: EvidenceItem[]): EvidenceItem[] {
  const visibleIdentities = new Set(visible.map(evidenceIdentity));
  return distinctEvidenceWithOccurrences(items).filter(
    (item) => !visibleIdentities.has(evidenceIdentity(item)),
  );
}

function evidenceClusterKey(item: EvidenceItem): string {
  const normalizedTitle = item.title
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\s*#\d+\s*$/, '')
    .trim();
  return `${item.kind}:${normalizedTitle}`;
}

/**
 * Select bounded evidence without conflating exact records with title clusters.
 * A first pass gives each encountered cluster one representative; a second pass
 * fills remaining space with other distinct records in stable encounter order.
 */
export function selectEvidence(items: EvidenceItem[], limit: number): EvidenceSelection {
  const distinct = distinctEvidenceWithOccurrences(items);

  const maximum = Math.max(0, Math.floor(limit));
  const visible: EvidenceItem[] = [];
  const selectedIdentities = new Set<string>();
  const visibleClusters = new Set<string>();

  for (const item of distinct) {
    if (visible.length >= maximum) break;
    const cluster = evidenceClusterKey(item);
    if (visibleClusters.has(cluster)) continue;
    visible.push(item);
    selectedIdentities.add(evidenceIdentity(item));
    visibleClusters.add(cluster);
  }

  for (const item of distinct) {
    if (visible.length >= maximum) break;
    const identity = evidenceIdentity(item);
    if (selectedIdentities.has(identity)) continue;
    visible.push(item);
    selectedIdentities.add(identity);
  }

  const omitted = distinct.filter((item) => !selectedIdentities.has(evidenceIdentity(item)));
  return {
    visible,
    similar: omitted.filter((item) => visibleClusters.has(evidenceClusterKey(item))),
    remainingCount: omitted.length,
  };
}

const EVIDENCE_TIMESTAMP = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?(?![\w:+-]|\.(?=[A-Za-z0-9]))/g;

function isValidEvidenceTimestamp(timestamp: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(timestamp);
  if (!match) return false;

  const [, yearValue, monthValue, dayValue, hourValue, minuteValue, secondValue, timezone] = match;
  const year = Number(yearValue);
  const month = Number(monthValue);
  const day = Number(dayValue);
  const hour = Number(hourValue);
  const minute = Number(minuteValue);
  const second = secondValue === undefined ? 0 : Number(secondValue);
  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarDate.getUTCFullYear() !== year ||
    calendarDate.getUTCMonth() !== month - 1 ||
    calendarDate.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return false;
  }

  if (!timezone || timezone === 'Z') return true;
  const timezoneDigits = timezone.slice(1).replace(':', '');
  return Number(timezoneDigits.slice(0, 2)) <= 23 && Number(timezoneDigits.slice(2)) <= 59;
}

/** Format embedded ISO/RFC3339 timestamps in local time while preserving other metadata. */
export function formatEvidenceMeta(meta?: string): string | undefined {
  if (!meta) return meta;
  return meta.replace(EVIDENCE_TIMESTAMP, (timestamp) => {
    if (!isValidEvidenceTimestamp(timestamp)) return timestamp;
    const parsed = dayjs(timestamp);
    return parsed.isValid() ? parsed.format('YYYY-MM-DD HH:mm') : timestamp;
  });
}

/** Gather newest thread evidence, then apply bounded diversified selection. */
export function collectEvidence(turns: UITurn[], limit = 8): EvidenceItem[] {
  const out: EvidenceItem[] = [];
  for (const turn of [...turns].reverse()) {
    for (const step of [...(turn.steps ?? [])].reverse()) {
      for (const item of step.evidence ?? []) {
        out.push(item);
      }
    }
  }
  return selectEvidence(out, limit).visible;
}

export async function reloadConversationTurns(
  conversationId: number,
  loadConversation: (id: number) => Promise<ChatMessage[]>,
): Promise<UITurn[] | null> {
  try {
    return buildTurns(await loadConversation(conversationId));
  } catch {
    return null;
  }
}

export function pendingActionForConversation(
  conversations: Conversation[],
  conversationId: number,
): PendingAction | null {
  return conversations.find((conversation) => conversation.id === conversationId)?.pending_action ?? null;
}

export function hydrateMissingPendingAction(
  current: PendingAction | null,
  conversations: Conversation[],
  conversationId: number | undefined,
): PendingAction | null {
  if (current || conversationId === undefined) return current;
  return pendingActionForConversation(conversations, conversationId);
}

export const resolveActivePendingAction = hydrateMissingPendingAction;

export function pendingComposerDisabledReason(action: PendingAction | null): string {
  if (!action) return t("请先确认或取消上面的写入操作");
  const label = action.workflow?.current_label || toolMeta(action.tool_name).label;
  if (action.workflow?.next_label) {
    return t("请先确认“{label}”，确认后我会继续{next_label}。", { label: label, next_label: action.workflow.next_label });
  }
  return t("请先确认或取消“{label}”。", { label: label });
}

export { toolMeta };

/** Localize UI state copy without rewriting dynamic tool summaries or reply content. */
export function displayPilotUiMessage(message: string): string {
  // Only fixed authored service failures; never scan reply or user content.
  for (const source of ["当前操作的任务身份不可用，请刷新确认状态。", "对话连接中断，请稍后重试。", "对话没有返回完整结果，请重试。", "连接已断开，任务仍可能在运行。重新打开对话可查看已保存的结果。", "任务执行失败，请查看已保存的记录。", "任务已停止，已提交的更改仍保留。", "执行已中断，请查看已保存的记录。", "执行结果待核对，请查看已保存的记录。", "任务已完成，请查看已保存的结果。", "任务正在等待确认，请刷新确认状态。", "任务状态已变化，请重新读取已保存的记录。"]) {
    const localized = translateKnownLabel(source, message);
    if (localized !== message) return localized;
  }
  if (message.startsWith('正在处理：')) return t('正在处理：{summary}', { summary: message.slice('正在处理：'.length) });
  if (message.startsWith('正在执行：')) return t('正在执行：{label}', { label: t(message.slice('正在执行：'.length)) });
  return t(message);
}
