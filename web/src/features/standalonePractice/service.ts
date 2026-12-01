import { isAxiosError } from 'axios';
import { createApiClient } from '@/services/http';

export interface LessonLink { id: string; version: number; source_ref: string }
export type Phase = 'prompt' | 'choice' | 'feedback';
export type Outcome = 'supported' | 'contradicted' | 'abstain';
interface AttemptBase {
  attempt_id: number;
  phase: Phase;
  revision: number;
  reviewed_before_answer: boolean;
}
interface Scenario extends AttemptBase {
  status: 'available';
  identity: [string, number, string, string];
  source_ref: string;
  prompt: string;
}
interface ChoiceFields {
  answer: string;
  choice_prompt: string;
  choices: { id: string; label: string }[];
}
export type Attempt = (AttemptBase & {
  status: 'version_unavailable';
  answer: string | null;
  outcome: Outcome | null;
  choice_id: string | null;
}) | (Scenario & (
  { phase: 'prompt' }
  | (ChoiceFields & { phase: 'choice' })
  | (ChoiceFields & {
    phase: 'feedback'; choice_id: string; outcome: Outcome; reason: string;
    next_step: string; text_assessment: 'not_evaluated'; transfer_available?: boolean;
  })
));

export type Snapshot = {
  lesson: LessonLink;
  attempt: Attempt | null;
  comparison?: { previous: { answer: string; selected: string; outcome: Outcome } };
};
type Target = { attempt_id: number; expected_revision: number };
export type Action = { action: 'start' } | (Target & (
  { action: 'review_lesson' | 'retest' | 'transfer' }
  | { action: 'save_answer'; answer: string }
  | { action: 'choose'; choice_id: string }
));
export type Command = Action & { idempotency_key: string };

const path = '/standalone-practice/idempotency-retry';
const http = createApiClient({ baseURL: '/api', timeout: 15_000 });
export async function readPractice(signal?: AbortSignal): Promise<Snapshot> {
  return (await http.get<Snapshot>(path, { signal })).data;
}

export async function sendPractice(command: Command): Promise<void> {
  // Never render the write result as the current view. An old replay can return A
  // after a retest created B; even a first success can arrive later than B.
  await http.post(path, command);
}

export function practiceErrorStatus(error: unknown): number | undefined {
  return isAxiosError(error) ? error.response?.status : undefined;
}

export function newPracticeCommand(action: Action): Command {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const key = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return { ...action, idempotency_key: key };
}

export async function reconcilePractice(
  command: Command,
  signal?: AbortSignal,
): Promise<{ kind: 'current' | 'conflict'; snapshot: Snapshot } | { kind: 'invalid' | 'unsure' | 'needs_read' }> {
  let kind: 'current' | 'conflict' = 'current';
  try {
    await sendPractice(command);
  } catch (error) {
    const status = practiceErrorStatus(error);
    if (status === 409) kind = 'conflict';
    else if (status === 422 || status === 401 || status === 403) return { kind: 'invalid' };
    else return { kind: 'unsure' };
  }
  try {
    return { kind, snapshot: await readPractice(signal) };
  } catch {
    return { kind: 'needs_read' };
  }
}
