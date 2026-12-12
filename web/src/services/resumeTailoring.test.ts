// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { getTailoringSource, newTailoringKey, saveTailoredResume, type TailoringRequest } from './resumeTailoring';
import { setStoredAuthToken } from './authToken';

const adapter = vi.hoisted(() => vi.fn());
vi.mock('axios', async (importOriginal) => {
  const original = await importOriginal<typeof import('axios')>();
  return { ...original, default: { ...original.default, create: (config: object) => original.default.create({ ...config, adapter }) } };
});
const command: TailoringRequest = {
  confirmed: true, application_id: 5, jd_version_id: 3, source_fingerprint: '1'.repeat(64),
  title: 'Job copy', idempotency_key: newTailoringKey(),
  edits: [{ section: 'projects', item: 0, line: null, text: 'Implemented Kafka consumers', promote: false, reference: null }],
};
afterEach(() => { adapter.mockReset(); vi.restoreAllMocks(); localStorage.clear(); });

it('uses the workspace token and refuses mismatched review and copy identities', async () => {
  setStoredAuthToken('synthetic-token');
  const response = { ...command, resume_id: 7, content: {}, jd: 'Kafka', hints: [] };
  adapter.mockResolvedValueOnce({ data: response });
  const signal = new AbortController().signal;
  await expect(getTailoringSource(8, 5, 3, signal)).rejects.toMatchObject({ kind: 'stale' });
  expect(adapter.mock.calls[0][0].headers.get('X-OfferPilot-Token')).toBe('synthetic-token');
  expect(adapter.mock.calls[0][0].params).toEqual({ application_id: 5, jd_version_id: 3 });
  adapter.mockResolvedValueOnce({ data: { id: 9, parent_resume_id: 7, title: command.title, is_master: false, content_json: {} } });
  await expect(saveTailoredResume(8, command)).rejects.toMatchObject({ kind: 'unknown' });
  const sent = adapter.mock.calls[1][0];
  expect(sent.headers.get('X-OfferPilot-Token')).toBe('synthetic-token');
  expect(sent.headers.get('Content-Type')).toContain('application/json');
  expect(JSON.parse(sent.data)).toEqual(command);
});

it.each([
  [409, 'resume_tailoring_result_changed', 'changed'],
  [409, 'resume_tailoring_reference_changed', 'stale'],
  [422, 'resume_export_unsupported_text', 'characters'],
  [500, 'resume_tailoring_failed', 'unknown'],
])('classifies a rejected save %s / %s without echoing private data', async (status, error_code, kind) => {
  adapter.mockRejectedValueOnce({ isAxiosError: true, response: { status, data: { error_code, error: 'private' } } });
  await expect(saveTailoredResume(7, command)).rejects.toMatchObject({ kind, message: kind });
  expect(adapter).toHaveBeenCalledOnce();
});

it('can create different request identities on LAN HTTP without randomUUID', () => {
  const random = crypto.getRandomValues.bind(crypto);
  vi.stubGlobal('crypto', { getRandomValues: random });
  try {
    const key = newTailoringKey();
    expect(key).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    expect(newTailoringKey()).not.toEqual(key);
  } finally {
    vi.unstubAllGlobals();
  }
});
