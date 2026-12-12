import type { MemoryMutation } from '@/services/confirmedMemory';

// The composer adds a visible instruction for this turn. Keep it out of saved text.
export const skipMemoryPrefix = /^(?:本轮不使用记忆。|Don't use saved memories this turn\.)\s*/i;

/** Only suggests reviewing the user's own words. It never creates a memory. */
export function suggestsPersonalMemory(text: string): boolean {
  if (skipMemoryPrefix.test(text) || text.length > 2000 || /```|^\s*>/m.test(text)) return false;
  return /(?:我(?:的)?(?:求职)?(?:目标|偏好|期望|希望|想要|想去|倾向|只考虑|不考虑|不接受|优先考虑|更喜欢|习惯)|(?:我)?(?:最近|现在|目前)打算(?:留在|去|在)|请记住|记住我)/.test(text)
    || /\b(?:I (?:now |currently )?(?:prefer|only consider|am looking for|want to work|plan to work|do not want|no longer want)|my (?:career goal|job preference)|remember that I)\b/i.test(text);
}

/** Provenance requires a server-issued token for the persisted chat message. */
export function memorySource(sourceKey: string, sourceToken?: string): { conversation_id: number; message_id: number; token: string } | undefined {
  if (!sourceToken || !/^[a-f0-9]{64}$/.test(sourceToken) || !/^[1-9]\d{0,15}:[1-9]\d{0,15}$/.test(sourceKey)) return;
  const [conversation_id, message_id] = sourceKey.split(':').map(Number);
  if (Number.isSafeInteger(conversation_id) && Number.isSafeInteger(message_id)) return { conversation_id, message_id, token: sourceToken };
}

export function normalizedMemoryText(text: string): string {
  return text.normalize('NFKC').trim().replace(/\s+/g, ' ');
}

export function memoryLocalExpiry(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

/** The same persisted message and exact command replay the same server receipt. */
export async function candidateMutationId(sourceKey: string, memoryId: string | undefined, command: Omit<MemoryMutation, 'mutation_id'>): Promise<string> {
  // Provenance was added after v1. Preserve IDs for previously confirmed chat
  // messages so reopening them cannot create a second memory under a new ID.
  const identityCommand = { ...command };
  delete identityCommand.source;
  const identity = JSON.stringify(['memory-candidate-v1', sourceKey, memoryId ?? null, identityCommand]);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity)));
  const bytes = hash.slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
