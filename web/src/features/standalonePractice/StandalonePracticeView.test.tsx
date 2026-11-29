// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@/i18n';
import type { Attempt, Snapshot } from './service';

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/services/http', () => ({ createApiClient: () => http }));
import StandalonePracticeView from './StandalonePracticeView';

const source_ref = '13227d3b099ff13b054f9f7a71512d27a7d01041:docs/learn/examples/README.md';
const lesson = { id: 'idempotency-retry', version: 1, source_ref };
const first: Attempt = {
  status: 'available', attempt_id: 12, phase: 'prompt', revision: 0,
  reviewed_before_answer: false, source_ref,
  identity: ['idempotency-retry', 1, 'idempotency_retry.v1', 'expired_receipt.v1'],
  prompt: 'What survives a retry?',
};
const original = '  我还不确定\n';
const choices = [{ id: 'uncertain', label: '我还不确定' }];
const saved: Attempt = {
  ...first, phase: 'choice', revision: 1, answer: original, choices, choice_prompt: 'What next?',
};
const feedback: Attempt = {
  ...saved, phase: 'feedback', revision: 2, choice_id: 'uncertain', outcome: 'abstain',
  reason: '你选择了不确定，尚不判断方案是否符合本题规则。',
  next_step: '先核对 24 小时去重承诺，再想想过期后怎样核对原操作的业务结果。',
  text_assessment: 'not_evaluated',
};

let host: HTMLDivElement;
let root: Root;
const response = (attempt: Attempt | null): { data: Snapshot } => ({ data: { lesson, attempt } });
const button = (label: string) => {
  const node = [...host.querySelectorAll('button')].find((b) => b.textContent === label);
  if (!node) throw Error('No button: ' + label);
  return node;
};
const click = async (label: string) => { await act(async () => button(label).click()); };
const mount = async () => { await act(async () => root.render(<StandalonePracticeView onBack={vi.fn()} />)); };
const fill = async (answer: string) => {
  const field = host.querySelector('textarea')!;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(field, answer);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await setLocale('zh-CN');
  http.get.mockReset();
  http.post.mockReset().mockResolvedValue({ data: {} });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('standalone exercise workspace', () => {
  it('does not reveal choices or feedback early, keeps original answer across locale, and records explicit uncertainty', async () => {
    http.get.mockResolvedValueOnce(response(null)).mockResolvedValueOnce(response(first))
      .mockResolvedValueOnce(response(saved)).mockResolvedValueOnce(response(feedback));
    await mount();
    expect(http.post).not.toHaveBeenCalled();
    expect(host.querySelector('textarea,input[type=radio]')).toBeNull();
    await click('开始专项练习');
    expect(host.querySelector('input[type=radio]')).toBeNull();
    await fill(original);
    await click('保存首答并查看选项');
    expect(http.post.mock.calls[1][1]).toMatchObject({ action: 'save_answer', answer: original });
    expect(host.querySelector('[data-testid=standalone-first-answer]')?.textContent).toBe(original);
    expect(button('确认选择并查看说明').disabled).toBe(true);
    expect(host.textContent).not.toContain(feedback.reason);
    await act(async () => { await setLocale('en-US'); });
    expect(host.textContent).toContain('I am not sure yet');
    expect(host.querySelector('[data-testid=standalone-first-answer]')?.textContent).toBe(original);
    expect(http.post).toHaveBeenCalledTimes(2);
    await act(async () => host.querySelector<HTMLInputElement>('input[type=radio]')!.click());
    expect(host.textContent).not.toContain('You chose not to make a judgment yet');
    await click('Confirm your choice and see the explanation');
    expect(host.textContent).toContain('You chose not to make a judgment yet');
    expect(host.textContent).toContain('Your original answer was not graded');
    expect(http.post.mock.calls[2][1]).toMatchObject({ action: 'choose', choice_id: 'uncertain' });
  });

  it('recovers the exact command, reads current retest B and never paints the replayed old answer', async () => {
    const current: Attempt = { ...first, attempt_id: 13, prompt: 'B: currently running' };
    http.get.mockResolvedValueOnce(response(saved)).mockResolvedValueOnce(response(current));
    http.post.mockRejectedValueOnce(new Error('reply lost after commit'))
      .mockResolvedValueOnce({ data: { attempt: feedback, replayed: true, is_current: false } });
    await mount();
    await act(async () => host.querySelector<HTMLInputElement>('input[type=radio]')!.click());
    await click('确认选择并查看说明');
    expect(http.get).toHaveBeenCalledTimes(1);
    await click('恢复同一次保存');
    expect(http.post).toHaveBeenCalledTimes(2);
    expect(http.post.mock.calls[0][1]).toEqual(http.post.mock.calls[1][1]);
    expect(http.get).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain('B: currently running');
    expect(host.querySelector('textarea')?.value).toBe('');
    expect(host.querySelector('[data-testid=standalone-first-answer]')).toBeNull();
    expect(host.textContent).not.toContain(feedback.reason);
  });

  it('resolves a known save with GET only if first readback fails', async () => {
    http.get.mockResolvedValueOnce(response(first)).mockRejectedValueOnce(new Error('read failed'))
      .mockResolvedValueOnce(response(saved));
    await mount();
    await fill(original);
    await click('保存首答并查看选项');
    expect(button('保存首答并查看选项').disabled).toBe(true);
    await click('重新读取进度');
    expect(http.post).toHaveBeenCalledOnce();
    expect(host.querySelector('[data-testid=standalone-first-answer]')?.textContent).toBe(original);
  });
});
