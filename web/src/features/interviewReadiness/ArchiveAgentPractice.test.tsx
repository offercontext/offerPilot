// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import ArchiveAgentPractice from './ArchiveAgentPractice';
import type { ApplicationSubmissionSnapshot } from '@/types/applicationOutcome';
import type { InterviewPracticeCase } from '@/types/interviewPracticeCase';

const mocks = vi.hoisted(() => ({ create: vi.fn(), get: vi.fn(), scope: vi.fn(), studio: vi.fn() }));
vi.mock('@/services/interviewPracticeCases', () => ({ createArchiveInterviewPracticeCase: mocks.create, getInterviewPracticeCase: mocks.get }));
vi.mock('@/services/applications', () => ({ getApplicationCreationScope: mocks.scope }));
vi.mock('../interviewStudio/InterviewStudio', () => ({ default: (props: { context: unknown }) => {
  mocks.studio(props.context); return <div data-testid="studio" />;
} }));
const row = { workspaceScope: 'workspaceA', application_id: 7, id: 71, resume_id: 11, jd_version_id: 4, jd_snapshot: 'archived JD', resume_snapshot_hash: 'a'.repeat(64), jd_snapshot_hash: 'b'.repeat(64) } as ApplicationSubmissionSnapshot;
function response(key: string): InterviewPracticeCase {
  return { id: 200, idempotency_key: key, position_name_snapshot: 'Role', jd_text_snapshot: row.jd_snapshot,
    resume_id: row.resume_id, source_status: 'current', status: 'active', archive_origin_status: 'verified',
    archive_origin: { schema_version: 'submission-practice-origin-v1', application_id: row.application_id, archive_id: row.id,
      resume_id: row.resume_id, jd_version_id: row.jd_version_id, resume_source_hash: 'a'.repeat(64), jd_source_hash: 'b'.repeat(64) }
  } as InterviewPracticeCase;
}
let root: Root; let host: HTMLDivElement;
async function mount(value = row) {
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  await act(async () => root.render(<ArchiveAgentPractice key={value.id} row={value} />));
}
async function leave() { await act(async () => root.unmount()); host.remove(); }
async function click(text: string) {
  const button = [...host.querySelectorAll('button')].find(x => x.textContent?.includes(text));
  if (!button) throw new Error(text);
  await act(async () => { button.click(); });
}
afterEach(async () => {
  if (host?.isConnected) await leave();
  sessionStorage.clear(); vi.resetAllMocks();
});
it('does not create or generate during preview; explicit start uses the exact case', async () => {
  mocks.scope.mockResolvedValue('workspaceA');
  mocks.create.mockImplementation(async ({ idempotencyKey }) => response(idempotencyKey));
  await mount();
  expect(mocks.create).not.toHaveBeenCalled(); expect(mocks.studio).not.toHaveBeenCalled();
  await click('开始档案 Agent 面试');
  expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ applicationId: 7, archiveId: 71 }));
  expect(mocks.studio).toHaveBeenCalledWith(expect.objectContaining({ caseId: 200, archiveOrigin: expect.objectContaining({ archive_id: 71 }), jdText: 'archived JD' }));
});
it('persists the case key before response, suppresses late A and recovers without mounting Studio', async () => {
  mocks.scope.mockResolvedValue('workspaceA');
  let finish!: (x: InterviewPracticeCase) => void;
  mocks.create.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await mount(); await click('开始档案 Agent 面试');
  const key = mocks.create.mock.calls[0][0].idempotencyKey;
  expect(Object.values(sessionStorage)).toContain(key);
  await leave(); await mount({ ...row, id: 72 });
  await act(async () => finish(response(key)));
  expect(mocks.studio).not.toHaveBeenCalled(); expect(mocks.create).toHaveBeenCalledTimes(1);
  await leave(); await mount(row);
  mocks.create.mockResolvedValueOnce(response(key));
  await click('进入或恢复档案 Agent 面试');
  expect(mocks.create.mock.calls[1][0].idempotencyKey).toBe(key);
  expect(mocks.studio).not.toHaveBeenCalled();
  mocks.get.mockResolvedValueOnce(response(key));
  await click('进入已核对的档案面试');
  expect(mocks.studio).toHaveBeenCalledWith(expect.objectContaining({ caseId: 200 }));
});
it('rejects an unverified or substituted archive response without fallback', async () => {
  mocks.scope.mockResolvedValue('workspaceA');
  mocks.create.mockImplementation(async ({ idempotencyKey }) => ({ ...response(idempotencyKey), archive_origin_status: undefined }));
  await mount(); await click('开始档案 Agent 面试');
  expect(host.querySelector('[role=alert]')).not.toBeNull();
  expect(mocks.studio).not.toHaveBeenCalled();
});

it('rechecks case provenance after recovery before opening the Studio', async () => {
  mocks.scope.mockResolvedValue('workspaceA');
  mocks.create.mockImplementationOnce(() => Promise.reject(new Error('response lost')));
  await mount(); await click('开始档案 Agent 面试');
  const key = mocks.create.mock.calls[0][0].idempotencyKey;
  mocks.create.mockResolvedValueOnce(response(key));
  await click('进入或恢复档案 Agent 面试');
  mocks.get.mockResolvedValueOnce({ ...response(key), source_status: 'source_changed', archive_origin: undefined });
  await click('进入已核对的档案面试');
  expect(mocks.get).toHaveBeenCalledWith(200, expect.objectContaining({scope: "workspaceA", case_key: key}));
  expect(mocks.studio).not.toHaveBeenCalled();
  expect(host.querySelector('[role=alert]')).not.toBeNull();
});

it('sends the selected exact hashes and rejects response with changed hashes', async () => {
  mocks.scope.mockResolvedValue('workspaceA');
  mocks.create.mockImplementation(async ({ idempotencyKey }) => {
    const exact = response(idempotencyKey);
    return {...exact, archive_origin: {...exact.archive_origin!, resume_source_hash: 'f'.repeat(64)}};
  });
  await mount();
  await click('开始档案 Agent 面试');
  expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ scope: 'workspaceA', origin: expect.objectContaining({
    resume_source_hash: row.resume_snapshot_hash, jd_source_hash: row.jd_snapshot_hash,
  }) }));
  expect(mocks.studio).not.toHaveBeenCalled();
  expect(host.querySelector('[role=alert]')).not.toBeNull();
});
