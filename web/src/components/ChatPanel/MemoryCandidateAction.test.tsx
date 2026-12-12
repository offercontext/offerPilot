// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { webcrypto } from 'node:crypto';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { setLocale } from '@/i18n';
import type { ConfirmedMemory } from '@/services/confirmedMemory';
import { candidateMutationId, suggestsPersonalMemory } from '@/lib/memoryCandidate';
const api = vi.hoisted(() => ({ listConfirmedMemory: vi.fn(), getConfirmedMemory: vi.fn(), changeConfirmedMemory: vi.fn() }));
vi.mock('@/services/confirmedMemory', () => api);
import MemoryCandidateAction, { MemoryCandidateEditor, type MemoryCandidateEditorProps } from './MemoryCandidateAction';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const memory: ConfirmedMemory = { id: 'one', current_version: 4, content: '我优先考虑上海', state: 'active', confirmed_at: '2026-12-01T00:00:00Z', metadata: { category: 'preference', valid_until: '2027-01-02T12:34:56.123Z', evidence_status: 'user_confirmed' }, temporal_status: 'current' };
const sourceToken = 'a'.repeat(64);
let root: Root;
let host: HTMLDivElement;
const flush = async () => act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); });
function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent?.replace(/\s/g, '') === label.replace(/\s/g, ''));
  if (!found) throw new Error(`Missing button ${label}`);
  return found;
}
async function click(label: string) { act(() => button(label).click()); await flush(); }
function field(label: string, value: string) {
  const input = [...document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input,select,textarea')].find(node => node.getAttribute('aria-label') === label || [...document.querySelectorAll('label')].some(parent => parent.textContent?.startsWith(label) && (parent.contains(node) || (!!parent.htmlFor && parent.htmlFor === node.id))));
  if (!input) throw new Error(`Missing field ${label}`);
  act(() => {
    const prototype = input.tagName === 'SELECT' ? HTMLSelectElement.prototype : input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
}
function mountAction(originalText = '我希望从事 Agent 开发') {
  act(() => root.render(<MemoryCandidateAction sourceKey="42:7" sourceToken={sourceToken} originalText={originalText} />));
}
function mountEditor(extra: Partial<MemoryCandidateEditorProps> = {}, cache?: QueryClient) {
  const onClose = vi.fn(); const onSaved = vi.fn();
  const element = <MemoryCandidateEditor open sourceKey="42:7" sourceToken={sourceToken} originalText="我希望从事 Agent 开发" onClose={onClose} onSaved={onSaved} {...extra} />;
  act(() => root.render(cache ? <QueryClientProvider client={cache}>{element}</QueryClientProvider> : element));
  return { onClose, onSaved };
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('crypto', webcrypto);
  setLocale('zh-CN');
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() });
  const original = window.getComputedStyle.bind(window); vi.spyOn(window, 'getComputedStyle').mockImplementation(el => original(el));
  api.listConfirmedMemory.mockResolvedValue([]);
  api.getConfirmedMemory.mockResolvedValue(memory);
  api.changeConfirmedMemory.mockImplementation(async (id, command) => ({ ...memory, id: id ?? 'new', current_version: command.expected_version + 1, content: command.content, metadata: { ...command.metadata, evidence_status: 'user_confirmed' } }));
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); setLocale('zh-CN');
});

it('mounts without QueryClient and only reads after explicit opening, with dismiss and cancel never writing', async () => {
  mountAction();
  expect(api.listConfirmedMemory).not.toHaveBeenCalled();
  expect(host.textContent).toContain('这条个人偏好或目标可以留作记忆');
  await click('忽略建议'); expect(host.textContent).not.toContain('这条个人偏好或目标可以留作记忆');
  await click('记住这条'); expect(api.listConfirmedMemory).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).toContain('你的原句');
  await click('取消'); expect(api.changeConfirmedMemory).not.toHaveBeenCalled();
});

it.each([
  ['本轮不使用记忆。 我希望留在上海', '我希望留在上海'],
  ["Don't use saved memories this turn. I prefer remote work", 'I prefer remote work'],
])('keeps a one-turn opt-out out of suggested and manually saved memories: %s', async (original, body) => {
  mountAction(original);
  expect(host.textContent).not.toContain('这条个人偏好或目标可以留作记忆');
  await click('记住这条');
  expect(document.querySelector<HTMLTextAreaElement>('textarea[id$="-content"]')?.value).toBe(body);
  await click('确认保存');
  expect(api.changeConfirmedMemory.mock.calls[0][1].content).toBe(body);
});

it('offers conservative suggestions only for first-person preferences and goals', () => {
  expect(suggestsPersonalMemory('我希望从事 Agent 开发')).toBe(true);
  expect(suggestsPersonalMemory('I prefer remote work')).toBe(true);
  expect(suggestsPersonalMemory('请介绍 Agent 开发岗位')).toBe(false);
  expect(suggestsPersonalMemory('> 我希望从事 Agent 开发')).toBe(false);
  expect(suggestsPersonalMemory('```text\n我希望从事 Agent 开发\n```')).toBe(false);
});

it('requires confirmation and sends the edited text and explicit metadata without guessing classification', async () => {
  api.changeConfirmedMemory.mockImplementation(async (id, command) => ({ ...memory, id: id ?? 'new', current_version: 1, content: command.content, metadata: { ...command.metadata, valid_until: command.metadata.valid_until?.replace('Z', '+00:00'), evidence_status: 'user_confirmed' } }));
  const { onSaved } = mountEditor(); await flush();
  expect(document.querySelector<HTMLSelectElement>('select[id$="-category"]')?.value).toBe('unclassified');
  expect(api.changeConfirmedMemory).not.toHaveBeenCalled();
  field('你希望 Pilot 记住的内容', '求职目标为 AI 应用工程师');
  field('记忆分类', 'goal'); field('有效期截止（本地时间，可选）', '2027-01-02T15:30');
  await click('确认保存');
  expect(api.changeConfirmedMemory).toHaveBeenCalledTimes(1);
  expect(api.changeConfirmedMemory.mock.calls[0][0]).toBeUndefined();
  expect(api.changeConfirmedMemory.mock.calls[0][1]).toMatchObject({ action: 'confirm', expected_version: 0, confirmed: true, content: '求职目标为 AI 应用工程师', metadata: { category: 'goal', valid_until: new Date('2027-01-02T15:30').toISOString() } });
  expect(onSaved).toHaveBeenCalledTimes(1);
});

it('requires selecting an existing duplicate and rechecks it without creating another copy', async () => {
  api.listConfirmedMemory.mockResolvedValue([memory]);
  api.getConfirmedMemory.mockResolvedValueOnce({ ...memory, versions: [{ content: '历史内容' }], recent_usage: [{ message_id: 2 }] });
  const { onSaved } = mountEditor({ originalText: memory.content }); await flush();
  expect(button('确认保存').disabled).toBe(true);
  expect(document.body.textContent).toContain('已存在相同记忆');
  field('保存方式', memory.id); await click('确认保存');
  expect(api.getConfirmedMemory).toHaveBeenCalledWith(memory.id);
  expect(api.changeConfirmedMemory).not.toHaveBeenCalled(); expect(onSaved).toHaveBeenCalledWith(memory);
});

it('replaces only an explicitly selected item with its original CAS version and exact unchanged expiry', async () => {
  api.listConfirmedMemory.mockResolvedValue([memory]);
  mountEditor(); await flush(); field('保存方式', memory.id); await click('确认保存');
  expect(api.changeConfirmedMemory.mock.calls[0][0]).toBe(memory.id);
  expect(api.changeConfirmedMemory.mock.calls[0][1]).toMatchObject({ expected_version: 4, content: '我希望从事 Agent 开发', metadata: { category: 'preference', valid_until: memory.metadata!.valid_until } });
});

it('keeps an uncertain request identity across retries and remounts while changed metadata gets a new identity', async () => {
  api.changeConfirmedMemory.mockRejectedValue(new Error('response lost'));
  mountEditor(); await flush(); await click('确认保存');
  const first = api.changeConfirmedMemory.mock.calls[0][1];
  await click('确认保存'); expect(api.changeConfirmedMemory.mock.calls[1][1]).toEqual(first);
  await act(async () => root.unmount()); root = createRoot(host);
  mountEditor(); await flush(); await click('确认保存');
  expect(api.changeConfirmedMemory.mock.calls[2][1]).toEqual(first);
  field('记忆分类', 'goal'); await click('确认保存');
  expect(api.changeConfirmedMemory.mock.calls[3][1].mutation_id).not.toBe(first.mutation_id);
});

it('locks repeated confirms while a write is running', async () => {
  let resolve!: (value: ConfirmedMemory) => void;
  api.changeConfirmedMemory.mockImplementation(() => new Promise(r => { resolve = r; }));
  mountEditor(); await flush(); act(() => { button('确认保存').click(); button('确认保存').click(); }); await flush();
  expect(api.changeConfirmedMemory).toHaveBeenCalledTimes(1);
  await act(async () => resolve(memory)); await flush();
});

it('prevents stale reply corrections after a changed, withdrawn or expired memory', async () => {
  for (const changed of [{ ...memory, current_version: 5 }, { ...memory, state: 'withdrawn' as const }, { ...memory, temporal_status: 'expired' as const }]) {
    api.getConfirmedMemory.mockResolvedValue(changed);
    mountEditor({ memoryId: memory.id, expectedVersion: 4 }); await flush();
    expect(button('确认保存').disabled).toBe(true);
    expect(document.body.textContent).toContain('这条回复引用的记忆已变化或失效');
    expect(document.body.textContent).not.toContain(memory.content);
    expect(document.querySelector<HTMLTextAreaElement>('textarea[id$="-content"]')!.value).toBe('');
    await click('刷新记忆'); expect(button('确认保存').disabled).toBe(true);
    await act(async () => root.unmount()); root = createRoot(host);
  }
  expect(api.changeConfirmedMemory).not.toHaveBeenCalled();
});

it('locks a CAS conflict until explicit reload and still refuses a newly stale reply', async () => {
  api.listConfirmedMemory.mockResolvedValue([memory]);
  api.changeConfirmedMemory.mockRejectedValue({ response: { data: { error_code: 'memory_version_conflict' } } });
  mountEditor({ memoryId: memory.id, expectedVersion: 4 }); await flush();
  field('你希望 Pilot 记住的内容', '我现在优先考虑杭州'); await click('确认保存');
  expect(button('确认保存').disabled).toBe(true);
  api.getConfirmedMemory.mockResolvedValue({ ...memory, current_version: 5 }); await click('刷新记忆');
  expect(button('确认保存').disabled).toBe(true); expect(api.changeConfirmedMemory).toHaveBeenCalledTimes(1);
});

it('does not present a withdrawn replay receipt as saved', async () => {
  api.changeConfirmedMemory.mockResolvedValue({ ...memory, state: 'withdrawn' });
  const { onSaved } = mountEditor(); await flush(); await click('确认保存');
  expect(onSaved).not.toHaveBeenCalled(); expect(button('确认保存').disabled).toBe(true);
  expect(document.body.textContent).toContain('这条记忆已撤回或删除');
});

it('clears deleted replay text and cached history without claiming a successful capture', async () => {
  const cache = new QueryClient();
  cache.setQueryData(['confirmed-memory'], [memory]);
  cache.setQueryData(['confirmed-memory-history', memory.id, 4], { content: 'old private text' });
  api.changeConfirmedMemory.mockResolvedValue({ id: memory.id, current_version: 5, state: 'deleted' });
  const { onSaved } = mountEditor({ memoryId: memory.id, expectedVersion: 4 }, cache); await flush();
  field('你希望 Pilot 记住的内容', '我的更正'); await click('确认保存');
  expect(onSaved).not.toHaveBeenCalled();
  expect(cache.getQueryData(['confirmed-memory'])).toEqual([]);
  expect(cache.getQueryData(['confirmed-memory-history', memory.id, 4])).toBeUndefined();
  expect(document.querySelector<HTMLTextAreaElement>('textarea[id$="-content"]')!.value).toBe(''); cache.clear();
});

it('updates authoritative memory cache and erases cached versions immediately after correction', async () => {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  cache.setQueryData(['confirmed-memory'], [memory]); cache.setQueryData(['confirmed-memory-history', memory.id, 4], { versions: [{ content: 'old private text' }] });
  const saved = { ...memory, current_version: 5, content: '我优先考虑杭州' };
  api.changeConfirmedMemory.mockResolvedValue(saved);
  mountEditor({ memoryId: memory.id, expectedVersion: 4 }, cache); await flush();
  field('你希望 Pilot 记住的内容', saved.content); await click('确认保存');
  expect(cache.getQueryData(['confirmed-memory'])).toEqual([saved]);
  expect(cache.getQueryData(['confirmed-memory-history', memory.id, 4])).toBeUndefined(); cache.clear();
});

it('removes an open correction body when another editor updates the shared cache', async () => {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  cache.setQueryData(['confirmed-memory'], [memory]);
  mountEditor({ memoryId: memory.id, expectedVersion: 4, originalText: undefined }, cache); await flush();
  expect(document.querySelector<HTMLTextAreaElement>('textarea[id$="-content"]')!.value).toBe(memory.content);
  act(() => cache.setQueryData(['confirmed-memory'], [{ ...memory, current_version: 5, content: 'not visible from an old reply' }]));
  expect(button('确认保存').disabled).toBe(true);
  expect(document.querySelector<HTMLTextAreaElement>('textarea[id$="-content"]')!.value).toBe('');
  expect(document.body.textContent).not.toContain(memory.content);
  expect(document.body.textContent).not.toContain('not visible from an old reply'); cache.clear();
});

it('blocks unreadable and overlong candidates without truncating their original text', async () => {
  api.listConfirmedMemory.mockRejectedValue(new Error('offline'));
  mountEditor(); await flush(); expect(button('确认保存').disabled).toBe(true); await click('确认保存');
  expect(api.changeConfirmedMemory).not.toHaveBeenCalled();
  api.listConfirmedMemory.mockResolvedValue([]);
  await act(async () => root.unmount()); root = createRoot(host);
  const long = '我希望' + '目标'.repeat(1100); mountEditor({ originalText: long }); await flush();
  expect(document.querySelector<HTMLTextAreaElement>('textarea[id$="-content"]')!.value).toBe(long);
  expect(button('确认保存').disabled).toBe(true);
  expect(document.body.textContent).toContain('原句超过 2000 字');
});

it('uses translated copy while preserving user-authored text', async () => {
  setLocale('en-US'); mountAction('我希望从事 Agent 开发'); await click('Remember this');
  expect(document.body.textContent).toContain('Your original words');
  expect(document.querySelector<HTMLTextAreaElement>('textarea[id$="-content"]')!.value).toBe('我希望从事 Agent 开发');
  expect(button('Confirm and save')).toBeDefined();
});

it('derives receipt identity from the source, target version and the complete confirmed body', async () => {
  const body = { action: 'confirm' as const, expected_version: 4, confirmed: true as const, content: 'same', metadata: { category: 'goal' as const, valid_until: null } };
  const first = await candidateMutationId('42:7', 'one', body);
  expect(first).toMatch(/^[\da-f]{8}-[\da-f]{4}-5[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  expect(await candidateMutationId('42:7', 'one', body)).toBe(first);
  expect(await candidateMutationId('42:8', 'one', body)).not.toBe(first);
  expect(await candidateMutationId('42:7', 'one', { ...body, expected_version: 5 })).not.toBe(first);
  expect(await candidateMutationId('42:7', 'one', { ...body, source: { conversation_id: 42, message_id: 7, token: sourceToken } })).toBe(first);
  expect(await candidateMutationId('42:7', 'one', { ...body, source: { conversation_id: 42, message_id: 7, token: 'b'.repeat(64) } })).toBe(first);
});

it('reviews a changed city and only updates the chosen original after final confirmation', async () => {
  api.listConfirmedMemory.mockResolvedValue([memory]);
  mountAction('最近打算留在杭州');
  expect(api.listConfirmedMemory).not.toHaveBeenCalled();
  await click('记住这条');
  expect(document.body.textContent).toContain('发现可能变化的记忆');
  expect(document.body.textContent).toContain(memory.content);
  expect(button('确认保存').disabled).toBe(true);
  await click('更新原记忆');
  expect(api.changeConfirmedMemory).not.toHaveBeenCalled();
  expect(document.querySelector<HTMLSelectElement>('select[aria-label="保存方式"]')?.value).toBe(memory.id);
  expect(document.querySelector<HTMLTextAreaElement>('textarea[id$="-content"]')?.value).toBe('最近打算留在杭州');
  await click('确认保存');
  expect(api.changeConfirmedMemory).toHaveBeenCalledTimes(1);
  expect(api.changeConfirmedMemory.mock.calls[0]).toEqual([memory.id, expect.objectContaining({
    expected_version: 4, content: '最近打算留在杭州', source: { conversation_id: 42, message_id: 7, token: sourceToken },
    metadata: { category: 'preference', valid_until: memory.metadata!.valid_until },
  })]);
});

it('requires choosing keep both before creating a possibly repeated memory', async () => {
  api.listConfirmedMemory.mockResolvedValue([{ ...memory, content: '我想去上海工作' }]);
  mountEditor({ originalText: '我希望在上海工作' }); await flush();
  expect(document.body.textContent).toContain('发现可能重复的记忆');
  expect(button('确认保存').disabled).toBe(true);
  await click('两者都保留');
  expect(api.changeConfirmedMemory).not.toHaveBeenCalled();
  expect(button('确认保存').disabled).toBe(false);
  await click('确认保存');
  expect(api.changeConfirmedMemory.mock.calls[0][0]).toBeUndefined();
  expect(api.changeConfirmedMemory.mock.calls[0][1]).toMatchObject({ expected_version: 0, content: '我希望在上海工作' });
});

it('invalidates keep-both consent when the proposed content changes', async () => {
  api.listConfirmedMemory.mockResolvedValue([memory]);
  mountEditor({ originalText: '最近打算留在杭州' }); await flush(); await click('两者都保留');
  expect(button('确认保存').disabled).toBe(false);
  field('你希望 Pilot 记住的内容', '我只考虑北京'); await flush();
  expect(button('确认保存').disabled).toBe(true);
  expect(api.changeConfirmedMemory).not.toHaveBeenCalled();
});

it('defers review and excludes withdrawn and expired memories without a write', async () => {
  api.listConfirmedMemory.mockResolvedValue([memory]);
  const { onClose } = mountEditor({ originalText: '最近打算留在杭州' }); await flush();
  await click('暂不处理');
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(api.changeConfirmedMemory).not.toHaveBeenCalled();
  await act(async () => root.unmount()); root = createRoot(host);
  api.listConfirmedMemory.mockResolvedValue([{ ...memory, state: 'withdrawn' }, { ...memory, id: 'expired', temporal_status: 'expired' }]);
  mountEditor({ originalText: '最近打算留在杭州' }); await flush();
  expect(document.body.textContent).not.toContain('发现可能变化的记忆');
  expect(button('确认保存').disabled).toBe(false);
});

it('locks an unavailable message source instead of silently saving without provenance', async () => {
  api.changeConfirmedMemory.mockRejectedValue({ response: { data: { error_code: 'memory_source_unavailable' } } });
  mountEditor(); await flush(); await click('确认保存');
  expect(document.body.textContent).toContain('原对话消息已失效');
  expect(button('确认保存').disabled).toBe(true);
});

it('keeps legacy messages confirmable without inventing an unbound source', async () => {
  mountEditor({ sourceToken: undefined }); await flush(); await click('确认保存');
  expect(api.changeConfirmedMemory).toHaveBeenCalledTimes(1);
  expect(api.changeConfirmedMemory.mock.calls[0][1]).not.toHaveProperty('source');
});
