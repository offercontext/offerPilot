// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { mergePresentationTurns } from '@/features/actionPresentation/model';
import { buildTurns, type UITurn } from './model';
import MessageBubble from './MessageBubble';
import Composer from './Composer';

const api = vi.hoisted(() => ({ listConfirmedMemory: vi.fn(), getConfirmedMemory: vi.fn(), changeConfirmedMemory: vi.fn() }));
vi.mock('@/services/confirmedMemory', () => api);
vi.mock('./ChatImagePreview', () => ({ default: () => null }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root;
let host: HTMLDivElement;
let client: QueryClient;
const receipt = { refs: [{ id: 'm', version: 3 }], irrelevant: 4, budget_omitted: 2, opted_out: false, unavailable: false };
const item = { id: 'm', content: '上海优先', state: 'active', current_version: 3 };
const messages = buildTurns([
  { id: 1, conversation_id: 8, created_at: '', role: 'user', content: '我只考虑上海' },
  { id: 2, conversation_id: 8, created_at: '', role: 'assistant', content: '收到', memory_receipt: receipt },
]);
function render(turn: UITurn) {
  act(() => root.render(<QueryClientProvider client={client}><MessageBubble index={0} turn={turn} /></QueryClientProvider>));
}
function clickToggle() {
  act(() => host.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click());
}
async function settle() { await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); }); }
beforeEach(() => {
  vi.clearAllMocks();
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  client = new QueryClient();
});
afterEach(() => { act(() => root.unmount()); client.clear(); host.remove(); vi.restoreAllMocks(); });

it('associates chat controls only with authorized messages in the same conversation', () => {
  const snapshot = { schema_version: 1, conversation_id: 8, items: [
    { schema_version: 1, item_id: 'message:1', timeline_item_id: 'display-a', kind: 'user_message' as const,
      message_id: 1, operation_id: null, action: null, content: '我只考虑上海' },
    { schema_version: 1, item_id: 'message:2', timeline_item_id: 'display-b', kind: 'assistant_message' as const,
      message_id: 2, operation_id: null, action: null, content: '收到' },
  ] };
  const projected = mergePresentationTurns(messages, snapshot);
  render(projected[0]); expect(host.textContent).toContain('记住这条');
  render(projected[1]); expect(host.textContent).toContain('已向 Pilot 提供 1 条记忆');
  expect(api.listConfirmedMemory).not.toHaveBeenCalled();
  render(mergePresentationTurns(messages, { ...snapshot, conversation_id: 99 })[1]);
  expect(host.textContent).not.toContain('记忆');
  render({ ...messages[0], image_attachments: [{ id: 'photo' } as never] });
  expect(host.textContent).not.toContain('记住这条');
  render({ role: 'user', id: 'transient:1', content: '我只考虑上海' });
  expect(host.textContent).not.toContain('记住这条');
});

it('revalidates on open, shows counts and never reuses obsolete text', async () => {
  client.setQueryData(['confirmed-memory'], [item]);
  api.listConfirmedMemory.mockResolvedValue([item]);
  render(messages[1]); clickToggle();
  expect(host.textContent).not.toContain(item.content);
  await settle();
  expect(host.textContent).toContain('上海优先');
  expect(host.textContent).toContain('更正记忆');
  expect(host.textContent).toContain('省略 2 条');
  expect(host.textContent).toContain('另有 4 条');
  act(() => client.setQueryData(['confirmed-memory'], [{ ...item, current_version: 4, content: '新正文' }]));
  await settle();
  expect(host.textContent).not.toMatch(/上海优先|新正文|更正记忆/);
  clickToggle();
  api.listConfirmedMemory.mockResolvedValue([{ ...item, state: 'withdrawn' }]);
  clickToggle(); await settle();
  expect(host.textContent).not.toContain(item.content);
  expect(host.textContent).toContain('撤回');
});

it('skips memory on one explicit request and keeps the next draft unchanged', async () => {
  const send = vi.fn().mockResolvedValue(true);
  act(() => root.render(<Composer capabilities={[]} onSend={send} />));
  const toggle = host.querySelector<HTMLButtonElement>('button[aria-pressed]')!;
  act(() => toggle.click());
  const area = host.querySelector('textarea')!;
  expect(area.value).toContain('本轮不使用记忆。');
  const sendButton = host.querySelector<HTMLButtonElement>('button[aria-label="发送"]')!;
  expect(sendButton.disabled).toBe(true);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, area.value + '帮我谈薪');
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => sendButton.click());
  expect(send).toHaveBeenCalledWith('本轮不使用记忆。 帮我谈薪');
  expect(area.value).toBe('');
  expect(toggle.getAttribute('aria-pressed')).toBe('false');
});

it('highlights only the provided, current version and removes the graph on invalidation', async () => {
  const computed = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(el => computed(el));
  const unrelated = { ...item, id: 'other', content: '不在这次请求中' };
  api.listConfirmedMemory.mockResolvedValue([item, unrelated]);
  render(messages[1]); clickToggle(); await settle();
  const button = [...host.querySelectorAll('button')].find(el => el.textContent?.includes('在图谱中查看'))!;
  act(() => button.click()); await settle();
  const modal = document.querySelector('[role="dialog"]')!;
  expect(modal.querySelectorAll('[data-highlight=true]')).toHaveLength(1);
  expect(modal.textContent).toContain(item.content);
  expect(modal.textContent).not.toContain(unrelated.content);
  act(() => client.setQueryData(['confirmed-memory'], [{ ...item, current_version: 4 }, unrelated]));
  await settle();
  expect(document.body.textContent).not.toContain(item.content);
  expect(api.changeConfirmedMemory).not.toHaveBeenCalled();
});
