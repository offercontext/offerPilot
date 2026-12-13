// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { deleteRetest, focusFor, readRetest, saveRetest, submitRetest } from './retest';

const workspace = vi.hoisted(() => vi.fn());
vi.mock('@/services/applications', () => ({ getApplicationCreationScope: workspace }));

beforeEach(() => {
  workspace.mockReset().mockResolvedValue('workspace-A');
  localStorage.clear();
});

const picked = {
  archive: 53, focus: 'contribution' as const,
  question: '原始问题', first: '我整理了取样记录', nextQuestion: '新场景问题',
};

it('saves only one explicit question and its two independent answers, never overwrites silently', async () => {
  expect(await readRetest()).toBeNull();
  expect(await saveRetest(picked)).toBe(true);
  expect(await saveRetest({ ...picked, archive: 54, first: '别的回答' })).toBe(false);
  const card = (await readRetest())!;
  expect(card).toEqual({ ...picked, id: expect.any(String) });
  expect(await submitRetest(card.id, '我分别记录了前后指标')).toEqual({
    ...card, second: '我分别记录了前后指标',
  });
  await expect(submitRetest(card.id, '不可覆盖')).rejects.toThrow();
  await deleteRetest(card.id);
  expect(await readRetest()).toBeNull();
});

it('fails closed on stale workspace, stale identity, malformed content and storage errors', async () => {
  await saveRetest(picked);
  const card = (await readRetest())!;
  workspace.mockResolvedValue('workspace-B');
  expect(await readRetest()).toBeNull();
  await expect(submitRetest(card.id, '不属于 B')).rejects.toThrow();
  await expect(deleteRetest(card.id)).rejects.toThrow();
  workspace.mockResolvedValue('workspace-A');
  expect(await readRetest()).toEqual(card);
  await expect(saveRetest({ ...picked, payload: 'never store this' } as typeof picked)).rejects.toThrow();
  expect(await readRetest()).toEqual(card);
  const key = localStorage.key(0)!;
  localStorage.setItem(key, JSON.stringify({ ...card, unexpected: 'private' }));
  await expect(readRetest()).rejects.toThrow();
  workspace.mockResolvedValue(undefined);
  await expect(readRetest()).rejects.toThrow('retest_workspace');
  workspace.mockRejectedValue(new Error('offline'));
  await expect(readRetest()).rejects.toThrow();
});

it('uses a new scenario for the feedback type rather than emitting a score', () => {
  expect(focusFor('reconcile')).toBe('measurement');
  expect(focusFor('pressure')).toBe('tradeoff');
  expect(focusFor('transfer')).toBe('transfer');
  expect(focusFor('opening')).toBe('contribution');
});
