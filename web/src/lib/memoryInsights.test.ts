import { describe, expect, it } from 'vitest';
import { compareMemories } from './memoryInsights';
import { memorySource, suggestsPersonalMemory } from './memoryCandidate';

describe('local memory review hints', () => {
  it.each([
    ['我想去上海工作', '最近打算留在杭州', 'conflict'],
    ['我优先考虑上海', '我现在只考虑杭州', 'conflict'],
    ['I want to work in Shanghai.', 'I am looking for a job in Hangzhou', 'conflict'],
    ['我希望在上海工作', 'I want to work in Hangzhou', 'conflict'],
    ['我想去上海工作', '我希望在上海工作。', 'similar'],
    ['我希望在上海工作', 'I prefer jobs in Shanghai', 'similar'],
    ['I prefer remote work', '我更喜欢远程办公', 'similar'],
    ['我希望远程办公', '我现在不接受远程工作', 'conflict'],
    ['I prefer remote work', "I don't want remote work", 'conflict'],
    ['I only consider remote roles', 'I only consider onsite roles', 'conflict'],
    ['我优先考虑远程工作', '我只考虑线下办公', 'conflict'],
    ['我会使用 SQL。', ' 我会使用 SQL ', 'similar'],
  ] as const)('compares %s and %s symmetrically', (a, b, expected) => {
    expect(compareMemories(a, b)).toBe(expected);
    expect(compareMemories(b, a)).toBe(expected);
  });

  it.each([
    ['我想去上海工作', '我在杭州做过实习'],
    ['我想去上海工作', '我想去杭州旅游'],
    ['我想去上海工作', '我希望在上海或杭州工作'],
    ['我想去上海工作', '假如我想去杭州工作'],
    ['我想去上海工作', '我不考虑杭州'],
    ['我想去上海工作', '我希望在上海工作，月薪至少两万'],
    ['我希望远程办公', '我有远程办公经验'],
    ['I prefer remote work', 'I prefer remote work two days a week'],
    ['I prefer remote work', 'I prefer hybrid work'],
    ['我只考虑线下办公', '我不接受远程工作'],
    ['我会使用 C++', '我会使用 C'],
    ['我会使用 C#', '我会使用 C'],
    ['目标月薪 20000 元', '目标月薪 30000 元'],
    ['我期望月薪 1.5 万', '我期望月薪 15 万'],
    ['我希望参加一个非常重视团队协作和工程质量的公司', '我不希望参加一个非常重视团队协作和工程质量的公司'],
    ['我想去上海工作', '我想去杭州工作？'],
    ['我想去上海工作', '> 我想去杭州工作'],
    ['I want to work in Paris', 'I want to work in London'],
    ['', ''],
  ])('leaves uncertain or complementary statements for the user', (a, b) => {
    expect(compareMemories(a, b)).toBeUndefined();
    expect(compareMemories(b, a)).toBeUndefined();
  });

  it('recognizes an explicit change without suggesting skipped or quoted messages', () => {
    expect(suggestsPersonalMemory('最近打算留在杭州')).toBe(true);
    expect(suggestsPersonalMemory('我想去上海工作')).toBe(true);
    expect(suggestsPersonalMemory('I now prefer remote work')).toBe(true);
    expect(suggestsPersonalMemory('本轮不使用记忆。最近打算留在杭州')).toBe(false);
    expect(suggestsPersonalMemory('> 最近打算留在杭州')).toBe(false);
  });

  it('only binds provenance to positive, safe persisted message IDs', () => {
    const token = 'a'.repeat(64);
    expect(memorySource('42:7', token)).toEqual({ conversation_id: 42, message_id: 7, token });
    expect(memorySource('9007199254740991:7', token)).toEqual({ conversation_id: Number.MAX_SAFE_INTEGER, message_id: 7, token });
    for (const value of ['42:0', '0:7', '-1:7', '42:7:1', '42:7x', '42.1:7', '9007199254740993:7', 'source', '01:7']) {
      expect(memorySource(value, token)).toBeUndefined();
    }
    for (const missingOrMalformed of [undefined, '', 'a'.repeat(63), 'z'.repeat(64)]) expect(memorySource('42:7', missingOrMalformed)).toBeUndefined();
  });
});
