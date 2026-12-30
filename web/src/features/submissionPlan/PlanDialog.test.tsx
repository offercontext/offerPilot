// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Resume } from '@/types/resume';
import { PlanError, type Plan } from '@/services/submissionPlan';
import PlanDialog, { type Mode } from './PlanDialog';
import SavedHandoff from './SavedHandoff';
import { usePlanWriter } from './usePlanWriter';
import { readPending } from './review';

const api = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn(), archives: vi.fn() }));
vi.mock('@/services/submissionPlan', async importOriginal => ({
  ...await importOriginal<typeof import('@/services/submissionPlan')>(), readPlan: api.read, writePlan: api.write,
}));
vi.mock('@/services/applicationOutcomes', () => ({ listSubmissionSnapshots: api.archives }));
const job = { appId: 5, company: '星河', position: '研发', jd: '熟悉 Java 和 Redis。Docker 加分。', jdVersion: 7 };
const resume = { id: 6, title: '通用版', content_json: { projects: [{ name: '订单', highlights: ['使用 Java 实现对账'] }] } } as Resume;
const identity = { resume_id: 6, resume_title: resume.title, jd_version_id: 7, jd_version_number: 3 };
const plan: Plan = {
  application_id: 5, company: job.company, position: job.position, status: 'pending',
  selection: { ...identity, id: 15, state: 'ready', reason: null, snapshot_id: null, submitted_at: null },
  candidate: { ...identity, review_hash: 'a'.repeat(64), content: resume.content_json, jd_text: job.jd,
    material: { state: 'ready', id: 9, content: { messages: [{ type: 'application_note', body: '对账说明' }],
      checklist: [{ label: '检查署名', done: true }], legacy: '<img src=x>' } } },
};
const when = '2026-10-01T02:40:00Z';
const archived = { ...plan, candidate: null, selection: { ...plan.selection, state: 'archived', snapshot_id: 18, submitted_at: when } };
let client: QueryClient;
let root: Root;
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addListener: vi.fn(), removeListener: vi.fn() });
  const getStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(node => getStyle(node));
  api.read.mockResolvedValue(plan);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(() => {
  act(() => root.unmount());
  client.clear();
  document.body.replaceChildren();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

function Surface({ mode, target = job }: { mode: Mode; target?: typeof job }) {
  const writer = usePlanWriter(job.appId);
  return <PlanDialog job={target} writer={writer} resumes={[resume, { ...resume, id: 12 }]} mode={mode}
    blocked={false} close={vi.fn()} />;
}
const render = (mode: Mode = 'current') => act(async () => {
  root.render(<QueryClientProvider client={client}><Surface mode={mode} /></QueryClientProvider>);
});
const btn = (text: string) => [...document.querySelectorAll('button')].find(node => node.textContent?.trim() === text)!;
const click = (text: string) => act(async () => btn(text).click());
const tick = (n: number) => act(async () => document.querySelectorAll<HTMLInputElement>('input[type=checkbox]')[n].click());
const choose = (id: number) => act(async () => {
  const select = document.querySelector('select')!;
  select.value = String(id);
  select.dispatchEvent(new Event('change', { bubbles: true }));
});

it('requires explicit confirmation, resets consent on kit edits and recovers an ambiguous write after reopening', async () => {
  await render();
  expect(btn('确认已投递并归档').disabled).toBe(true);
  expect(document.body.textContent).toContain('更新为已投递');
  expect(document.body.textContent).toContain('已完成');
  expect(document.body.textContent).toContain('投递备注');
  expect(document.body.textContent).not.toMatch(/application_note|checklist/);
  expect(document.body.textContent).toContain('<img src=x>');
  expect(document.body.querySelector('img')).toBeNull();
  await tick(1);
  expect(btn('确认已投递并归档').disabled).toBe(false);
  await tick(0);
  expect(btn('确认已投递并归档').disabled).toBe(true);
  await tick(1);
  api.write.mockRejectedValueOnce(new PlanError('unknown'));
  await click('确认已投递并归档');
  expect(api.write).toHaveBeenCalledTimes(1);
  const intent = api.write.mock.calls[0][1];
  expect(intent).toMatchObject({ action: 'confirm', body: { include_material: true, selection_id: 15, confirmed: true } });
  expect(readPending(5)).toEqual(intent);
  await act(async () => root.render(null));
  await render();
  expect(api.write).toHaveBeenCalledTimes(1);
  expect(btn('确认已投递并归档')).toBeUndefined();
  api.read.mockResolvedValue(archived);
  api.write.mockResolvedValue({ selection_id: 15, snapshot_id: 18 });
  api.archives.mockResolvedValue([
    { ...identity, application_id: 5, id: 19, resume_snapshot: { skills: ['另一份档案'] } },
    { ...identity, application_id: 5, id: 18, resume_snapshot: { projects: [{ highlights: ['已投递版本'] }] }, jd_snapshot: '投递时原文' },
  ]);
  await click('用原请求重试');
  expect(api.write.mock.calls[1]).toEqual([5, intent]);
  expect(readPending(5)).toBeUndefined();
  expect(document.body.textContent).toContain('已投递版本');
  expect(document.body.textContent).not.toContain('另一份档案');
  await click('用投递版练习');
  expect(document.querySelector('select')?.textContent).toContain('已投递版本');
  expect(document.querySelector('select')?.textContent).not.toContain('使用 Java 实现对账');
  expect(api.write).toHaveBeenCalledTimes(2);
});

it('does not select a sibling with the same title and requires a new review if the source changes', async () => {
  const other = { ...plan, candidate: { ...plan.candidate, resume_id: 12, material: { state: 'mismatch', id: 4 } } };
  api.read.mockResolvedValueOnce(plan).mockResolvedValue(other);
  await render('choose');
  expect(document.querySelector('select')!.value).toBe('');
  expect(btn('确认已投递并归档')).toBeUndefined();
  await choose(12);
  expect(api.write).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('材料包对应其他简历或岗位版本');
  expect(document.body.textContent).toContain('此前选用');
  api.write.mockRejectedValueOnce(new PlanError('changed'));
  await click('确认重新选用');
  expect(api.write).toHaveBeenCalledWith(5, expect.objectContaining({ body: expect.objectContaining({ resume_id: 12 }) }));
  expect(readPending(5)).toBeUndefined();
  expect(btn('确认重新选用')).toBeUndefined();
  expect(btn('重新读取')).toBeDefined();
});

it('keeps an archived handoff linked on return to the saved child and reopens only its archive', async () => {
  await act(async () => root.render(<QueryClientProvider client={client}>
    <SavedHandoff job={job} saved={resume} lock={vi.fn()} onExport={vi.fn()} />
  </QueryClientProvider>));
  await click('用于本次投递');
  expect(api.write).not.toHaveBeenCalled();
  await tick(1);
  api.write.mockResolvedValue({ selection_id: 15, snapshot_id: 18 });
  api.read.mockResolvedValue(archived);
  api.archives.mockResolvedValue([{ ...identity, application_id: 5, id: 18, resume_snapshot: { skills: ['已投递版本'] } }]);
  await click('确认已投递并归档');
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
  expect(document.body.textContent).toContain('已保存投递档案 #18');
  await click('查看档案');
  expect(document.body.textContent).toContain('已投递版本');
  expect(api.write).toHaveBeenCalledTimes(1);
});

it('leaves the kit out by default and refuses a different archive after a replay', async () => {
  await render();
  await tick(1);
  api.write.mockResolvedValue({ selection_id: 15, snapshot_id: 18 });
  api.read.mockResolvedValue({ ...archived, selection: { ...archived.selection, id: 16, snapshot_id: 21 } });
  api.archives.mockResolvedValue([]);
  await click('确认已投递并归档');
  expect(api.write.mock.calls[0][1].body.include_material).toBe(false);
  expect(document.body.textContent).toContain('当前选用版本随后又发生了变化');
  expect(document.body.textContent).not.toContain('已保存投递档案 #18');
  expect(api.archives).not.toHaveBeenCalled();
});

it.each([
  '有断点恢复、沙箱执行或运行链路追踪中的至少一项实践经验',
  '熟悉 LangChain/AutoGen 等至少一种主流 Agent 开发框架',
  '具备实际的 Agent 应用开发经验',
])('keeps unparsed practice requirements distinct from missing experience without changing the consent gate: %s', async clause => {
  const jd = '需要 Java。' + clause + '。';
  api.read.mockResolvedValue({ ...plan, candidate: { ...plan.candidate!, jd_text: jd } });
  await act(async () => root.render(<QueryClientProvider client={client}>
    <Surface mode="current" target={{ ...job, jd }} />
  </QueryClientProvider>));
  const row = [...document.querySelectorAll('details')].find(node => node.querySelector('summary')?.textContent?.includes(clause))!;
  expect(row.querySelector('summary')?.textContent).toContain('岗位要求待核对');
  expect(row.textContent).toContain('不代表缺少经历');
  expect(row.textContent).not.toContain('未找到回应');
  expect(btn('确认已投递并归档').disabled).toBe(true);
  expect(api.write).not.toHaveBeenCalled();
});

it('shows the real counted floor and progress without changing the confirmation gate', async () => {
  const clause = '精通 Java、Go、Python 中至少两种';
  const jd = clause + '。';
  api.read.mockResolvedValue({ ...plan, candidate: { ...plan.candidate!, jd_text: jd, content: { projects: [{ highlights: ['使用 Java 实现对账，Python 开发由同事负责'] }] } } });
  await act(async () => root.render(<QueryClientProvider client={client}>
    <Surface mode="current" target={{ ...job, jd }} />
  </QueryClientProvider>));
  const row = [...document.querySelectorAll('details')].find(node => node.querySelector('summary')?.textContent?.includes(clause))!;
  expect(row.querySelector('summary')?.textContent).toContain('至少 2 项 · 已有 1 项实践依据');
  expect(row.textContent).not.toContain('任选一项');
  expect(btn('确认已投递并归档').disabled).toBe(true);
  expect(api.write).not.toHaveBeenCalled();
});
