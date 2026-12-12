import { it, expect } from 'vitest';
import type { ConfirmedMemory } from '@/services/confirmedMemory';
import { reviewSuggestions, memoryStatus, relatedMemories, reviewWindow } from './memoryOverview';

const now = Date.parse('2026-12-12T06:00:00Z');
const memory = (id: string, content: string, until?: number): ConfirmedMemory => ({
  id, content, state: 'active', current_version: 1, confirmed_at: null,
  metadata: { category: 'goal', valid_until: until ? new Date(until).toISOString() : null, evidence_status: 'user_confirmed' },
});

it('suggests review at the declared boundary and never combines expired or withdrawn records', () => {
  const a = memory('a', '我想去上海工作', now + reviewWindow);
  const b = memory('b', '最近打算留在杭州');
  const other = { ...a, id: 'c', state: 'withdrawn' as const };
  const rows = [a, b, other];
  expect(reviewSuggestions(rows, now - 1).map(r => r.kind)).toEqual(['conflict']);
  expect(reviewSuggestions(rows, now).map(r => r.kind)).toEqual(['soon', 'conflict']);
  expect(reviewSuggestions(rows, now + reviewWindow).map(r => r.kind)).toEqual(['expired']);
  expect(memoryStatus(a, now + reviewWindow)).toBe('expired');
  expect(memoryStatus(other, now + reviewWindow)).toBe('withdrawn');
});

it('hides a suggestion only for that pair of versions', () => {
  const a = memory('a', '我想去上海工作');
  const b = memory('b', '我希望在上海工作。');
  const key = reviewSuggestions([a, b], now)[0].key;
  expect(reviewSuggestions([b, a], now)[0].key).toBe(key);
  expect(reviewSuggestions([a, { ...b, current_version: 2 }], now)[0].key).not.toBe(key);
  expect(key).not.toContain('上海');
});

it('uses visible shared terms, respecting word boundaries and current state', () => {
  const skill = memory('s', '主要用 Java 和 Redis');
  const match = memory('e', '用 JAVA 接入支付系统');
  const rows = [skill, match, memory('x', 'JavaScript'), memory('old', 'Java', now), { ...match, id: 'w', state: 'withdrawn' as const }];
  expect(relatedMemories(skill, rows, now)).toEqual([{ row: match, common: ['JAVA'] }]);
  expect(relatedMemories(rows[3], rows, now)).toEqual([]);
});
