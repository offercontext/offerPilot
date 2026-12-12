import { beforeEach, expect, it, vi } from 'vitest';
import { readPlan, writePlan, type Candidate, type Plan } from '@/services/submissionPlan';
import { makeSelection, readPending, storePending, reviewRows, matchesSource } from './review';

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/services/http', () => ({ createApiClient: () => http }));
export const candidate: Candidate = {
  resume_id: 9, resume_title: '通用版', jd_version_id: 3, jd_version_number: 1,
  jd_text: '熟悉 Java 和 Redis。Docker 加分。', review_hash: 'a'.repeat(64),
  content: { projects: [{ name: '订单', highlights: ['用 Java 完成订单核对'] }], skills: ['Redis'] },
  material: { state: 'none', id: null },
};
const preview: Plan = { application_id: 5, company: '星河', position: '研发', status: 'pending', candidate, selection: null };
beforeEach(() => vi.clearAllMocks());

it('rejects wrong owners, wrong resume versions and ambiguous write receipts', async () => {
  http.get.mockResolvedValue({ data: preview });
  await expect(readPlan(6, 9)).rejects.toMatchObject({ kind: 'changed' });
  await expect(readPlan(5, 8)).rejects.toMatchObject({ kind: 'changed' });
  await expect(readPlan(5, 9)).resolves.toEqual(preview);
  http.post.mockResolvedValue({ data: { application_id: 5, selection_id: 8, resume_id: 10, jd_version_id: 3, snapshot_id: null } });
  await expect(writePlan(5, makeSelection(candidate))).rejects.toMatchObject({ kind: 'unknown' });
});

it('retains only a validated intent, never copies text into retry storage or reuses another owner', () => {
  const store = new Map<string, string>();
  vi.stubGlobal('sessionStorage', { setItem: (key: string, s: string) => store.set(key, s),
    getItem: (key: string) => store.get(key), removeItem: (key: string) => store.delete(key) });
  try {
    const intent = makeSelection(candidate);
    storePending(5, intent);
    expect(readPending(6)).toBeUndefined();
    expect(readPending(5)).toEqual(intent);
    expect([...store.values()].join('')).not.toMatch(/通用版|Redis|订单/);
    const key = [...store.keys()][0];
    store.set(key, JSON.stringify({ appId: 5, ...intent, body: { ...intent.body, confirmed: false } }));
    expect(readPending(5)).toBeUndefined();
    storePending(5);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('separates evidence, mentions and optional gaps and binds a saved handoff to its exact contents', () => {
  const job = { appId: 5, company: '星河', position: '研发', jdVersion: 3, jd: candidate.jd_text };
  const saved = { id: 9, title: '通用版', content_json: candidate.content };
  expect(reviewRows(candidate).map(row => [row.label, row.state, row.optional])).toEqual([
    ['Redis', 'mention', false], ['Java', 'covered', false], ['Docker', 'missing', true],
  ]);
  expect(matchesSource(preview, job, saved)).toBe(true);
  expect(matchesSource(preview, { ...job, jdVersion: 4 }, saved)).toBe(false);
  expect(matchesSource(preview, job, { ...saved, content_json: { skills: ['Java'] } })).toBe(false);
});
