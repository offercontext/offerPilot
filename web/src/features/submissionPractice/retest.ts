import { t } from '@/i18n';
import { getApplicationCreationScope } from '@/services/applications';
import { newRequestId } from '@/lib/requestId';
import type { Turn } from './practice';

const fieldLimit = 3000;
const keyPrefix = 'offerpilot.retest.v1.';
const foci = ['contribution', 'measurement', 'tradeoff', 'transfer'] as const;
type Focus = typeof foci[number];
export type Retest = {
  id: string;
  archive: number;
  focus: Focus;
  question: string;
  nextQuestion: string;
  first: string;
  second?: string;
};

export function focusFor(kind: Turn['kind']): Focus {
  if (['measurement', 'reconcile', 'impact'].includes(kind)) return 'measurement';
  if (['tradeoff', 'pressure'].includes(kind)) return 'tradeoff';
  if (kind === 'transfer') return 'transfer';
  return 'contribution';
}

export function focusLabel(focus: Focus) {
  return {
    contribution: t('区分个人贡献与团队成果'),
    measurement: t('说明指标和验证方法'),
    tradeoff: t('解释取舍与验证标准'),
    transfer: t('区分可复用做法与待验证假设'),
  }[focus];
}

export function retestQuestion(focus: Focus) {
  return {
    contribution: t('你和两位同事一起缩短了服务请求的处理时间。面试官问你具体做了什么。请分开说团队成果、你负责的一步，以及如何确认这一步有效。'),
    measurement: t('新流程上线后，团队说处理效率提高了 20%。你会如何定义这个指标、选基线，并排除业务量变化的影响？'),
    tradeoff: t('上线日期提前一周，两种方案分别更快但难回滚、较慢但可分批验证。你会怎么取舍？什么证据会让你改主意？'),
    transfer: t('你曾在小团队改进交接流程，新岗位要把流程推广到三个团队。什么做法能直接复用，什么假设要先验证？'),
  }[focus];
}

const validText = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= fieldLimit;
function decode(raw: string | null) {
  if (raw === null) return null;
  if (raw.length > 40000) throw new Error('retest_storage');
  const v: unknown = JSON.parse(raw);
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('retest_storage');
  const r = v as Record<string, unknown>;
  if (Object.keys(r).some(k => !['id', 'archive', 'focus', 'question', 'nextQuestion', 'first', 'second'].includes(k))
    || typeof r.id !== 'string' || !/^[0-9a-f-]{36}$/.test(r.id)
    || typeof r.archive !== 'number' || !Number.isSafeInteger(r.archive) || r.archive < 1
    || !foci.includes(r.focus as Focus) || !validText(r.question) || !validText(r.nextQuestion) || !validText(r.first)
    || (r.second !== undefined && !validText(r.second))) throw new Error('retest_storage');
  return r as Retest;
}

export class RetestWorkspaceChanged extends Error {}

const validScope = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);

async function currentKey() {
  // Existing workspace identity distinguishes separate data stores. Never use
  // an unscoped fallback, or a stale modal, to read another workspace's card.
  const scope = await getApplicationCreationScope();
  if (!validScope(scope)) throw new Error('retest_workspace');
  return keyPrefix + scope;
}

export async function readRetest() {
  const key = await currentKey();
  return decode(localStorage.getItem(key));
}

async function update<T>(apply: (key: string, existing: Retest | null) => T) {
  const key = await currentKey();
  const change = () => apply(key, decode(localStorage.getItem(key)));
  return navigator.locks ? navigator.locks.request(key, change) : change();
}

export async function saveRetest(input: Omit<Retest, 'id' | 'second'>, sourceScope: string | undefined) {
  if (!validScope(sourceScope)) throw new RetestWorkspaceChanged();
  const key = keyPrefix + sourceScope;
  const json = JSON.stringify({ ...input, id: newRequestId() });
  decode(json);
  const change = async () => {
    // A caller may have waited for another tab to release the lock.
    if (await currentKey() !== key) throw new RetestWorkspaceChanged();
    if (decode(localStorage.getItem(key))) return false;
    localStorage.setItem(key, json);
    return true;
  };
  return navigator.locks ? navigator.locks.request(key, change) : change();
}

export function submitRetest(id: string, reply: string) {
  if (!validText(reply)) return Promise.reject(new Error('retest_reply'));
  return update((key, existing) => {
    if (!existing || existing.id !== id || existing.second !== undefined) throw new Error('retest_stale');
    const card = { ...existing, second: reply };
    localStorage.setItem(key, JSON.stringify(card));
    return card;
  });
}

export function deleteRetest(id: string) {
  return update((key, existing) => {
    if (!existing || existing.id !== id) throw new Error('retest_stale');
    localStorage.removeItem(key);
  });
}
