// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TailoringError, type TailoringSource } from '@/services/resumeTailoring';
import type { Resume } from '@/types/resume';
import type { Application } from '@/types/application';
import FitDialog from '../FitDialog';
import { TailoringHost } from './TailoringHost';

const api = vi.hoisted(() => ({
  read: vi.fn(), save: vi.fn(), close: vi.fn(), readPlan: vi.fn(), writePlan: vi.fn(),
}));
vi.mock('@/services/submissionPlan', async importOriginal => ({
  ...await importOriginal<typeof import('@/services/submissionPlan')>(),
  readPlan: api.readPlan, writePlan: api.writePlan,
}));
vi.mock('@/services/resumeTailoring', async importOriginal => ({
  ...await importOriginal<typeof import('@/services/resumeTailoring')>(),
  getTailoringSource: api.read, saveTailoredResume: api.save,
}));
vi.mock('@/services/opportunityFitReviews', () => ({ listOpportunityFitV2Reviews: async () => [] }));
vi.mock('@/services/contextPolicies', () => ({ getContextPolicies: async () => ({
  policies: { confirmed_memory: { enabled: true } },
}) }));
vi.mock('@/services/confirmedMemory', () => ({ listConfirmedMemory: async () => [{
  id: 'm', current_version: 1, content: '不接受长期出差，因私人安排', state: 'active',
  metadata: { category: 'preference', evidence_status: 'user_confirmed' },
}] }));
vi.mock('@/components/ResumeExportModal', () => ({
  default: ({ resume }: { resume: Resume }) => <div>导出副本 {resume.id}</div>,
}));
const source: TailoringSource = {
  application_id: 4, jd_version_id: 8, resume_id: 7, jd: '需要 Redis、Kafka、Java。', empty: false,
  title: '通用简历', company: '星河', position: '后端开发', source_fingerprint: '1'.repeat(64),
  content: {
    projects: [{ name: '交易平台', highlights: ['用 Java 完成对账'] }],
    skills: ['Redis', 'Kafka'], raw_text: '私人原文',
  },
  hints: [{ kind: 'story', id: 22, title: '订单查询', fingerprint: '2'.repeat(64),
    lines: ['使用 Redis 优化订单读取'] }],
};
const original = { id: 7, content_json: source.content, title: source.title } as Resume;
const saved = {
  ...original, id: 9, parent_resume_id: 7, is_master: false, title: '星河 · 后端开发',
  content_json: { projects: source.content.projects, skills: source.content.skills, additional_text: '使用 Redis 优化订单读取' },
};
let root: Root;
let host: HTMLElement;
let client: QueryClient;
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  sessionStorage.clear();
  vi.resetAllMocks();
  api.read.mockResolvedValue(source);
  api.save.mockResolvedValue(saved);
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(),
  });
  const originalStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => originalStyle(element));
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  client.clear();
  vi.restoreAllMocks();
});
const button = (text: string) => Array.from(document.querySelectorAll('button')).find(item =>
  item.textContent?.trim() === text || item.getAttribute('aria-label') === text);
async function appear(text: string) {
  for (let i = 0; i < 80; i++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 25)); });
    if (document.body.textContent?.includes(text)) return;
  }
  expect(document.body.textContent).toContain(text);
}
async function click(text: string) {
  expect(button(text), text).toBeDefined();
  await act(async () => { button(text)!.click(); });
}
async function render(jd = source.jd) {
  await act(async () => root.render(<QueryClientProvider client={client}>
    <TailoringHost><FitDialog application={{ id: 4, company_name: '星河', position_name: '后端开发' } as Application}
      resumes={[original]} jd={jd} jdVersionId={8} onClose={api.close} />
    </TailoringHost>
  </QueryClientProvider>));
  await appear('优化这份简历');
  expect(api.read).not.toHaveBeenCalled();
  await click('优化这份简历');
  expect(api.read).not.toHaveBeenCalled();
  await click('定制岗位简历');
}
async function ready() {
  await render();
  await appear('订单查询');
  expect(document.body.textContent).not.toContain('私人安排');
  expect(api.read).toHaveBeenCalledWith(7, 4, 8, expect.any(AbortSignal));
  await click('采纳这条修改');
  await click('核对修改');
  await appear('我已核对修改');
  expect(button('保存为新版本')!.disabled).toBe(true);
  expect(api.save).not.toHaveBeenCalled();
  await act(async () => { document.querySelector<HTMLInputElement>('input[type=checkbox]')!.click(); });
}

it('reviews the exact selected source and exports only a confirmed new version', async () => {
  await ready();
  expect(document.body.textContent).toContain('保留原有提及 · Redis');
  await click('保存为新版本');
  await appear('已保存岗位简历');
  const [id, request] = api.save.mock.calls[0];
  expect(id).toBe(7);
  expect(request).toMatchObject({
    application_id: 4, jd_version_id: 8, confirmed: true, source_fingerprint: source.source_fingerprint,
    edits: [{ section: 'additional_text', line: null, text: '使用 Redis 优化订单读取',
      reference: { kind: 'story', id: 22, fingerprint: source.hints[0].fingerprint } }],
  });
  expect(request.edits).toHaveLength(1);
  expect(JSON.stringify(request)).not.toMatch(/私人|订单查询|Kafka|Java/);
  expect(document.body.textContent).toContain('新增回应');
  await click('预览与导出');
  await appear('导出副本 9');
  expect(original.content_json.additional_text).toBeUndefined();
});

it('uses only the saved child for the job and requires a separate click after saving', async () => {
  const candidate = {
    resume_id: saved.id, resume_title: saved.title, content: saved.content_json, jd_version_id: 8,
    jd_text: source.jd, review_hash: 'a'.repeat(64),
  };
  const plan = { application_id: 4, company: source.company, position: source.position, candidate, selection: null };
  api.readPlan.mockResolvedValueOnce(plan).mockResolvedValueOnce({ ...plan, selection: { id: 6 } });
  api.writePlan.mockResolvedValue({ selection_id: 6 });
  await ready();
  await click('保存为新版本');
  await appear('用于本次投递');
  expect(api.readPlan).not.toHaveBeenCalled();
  expect(api.writePlan).not.toHaveBeenCalled();
  await click('用于本次投递');
  await appear('已用于本次投递');
  expect(api.readPlan.mock.calls[0]).toEqual([4, 9]);
  expect(api.writePlan).toHaveBeenCalledTimes(1);
  expect(api.writePlan).toHaveBeenCalledWith(4, { action: 'select', body: {
    resume_id: 9, jd_version_id: 8, confirmed: true, review_hash: candidate.review_hash, idempotency_key: expect.any(String),
  } });
});

it('reuses one confirmed request on timeout and prevents edits while unresolved', async () => {
  api.save.mockRejectedValueOnce(new TailoringError('unknown'));
  await ready();
  await click('保存为新版本');
  await appear('保存结果待核对');
  // A failed resume/JD query or a new stage may remove the entry mid-retry.
  await act(async () => root.render(<QueryClientProvider client={client}>
    <TailoringHost><div>岗位已刷新</div></TailoringHost>
  </QueryClientProvider>));
  expect(button('保存为新版本')).toBeUndefined();
  expect(button('返回修改')).toBeUndefined();
  await click('重试本次保存');
  await appear('已保存岗位简历');
  expect(api.save.mock.calls[1]).toEqual(api.save.mock.calls[0]);
});

it('rejects a changed source, does not export, and asks before losing drafts', async () => {
  api.save.mockRejectedValueOnce(new TailoringError('stale'));
  await ready();
  await click('保存为新版本');
  await appear('来源已变化');
  expect(button('预览与导出')).toBeUndefined();
  await click('返回图谱');
  await appear('放弃本次修改');
  await click('继续核对');
  expect(api.save).toHaveBeenCalledTimes(1);
});

it('clears acceptance after text changes and keeps practice separate from resume edits', async () => {
  await render();
  await appear('订单查询');
  await click('采纳这条修改');
  await click('查看 Redis');
  const input = document.querySelector<HTMLTextAreaElement>('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, '使用 Redis 验证订单状态');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(button('核对修改')!.disabled).toBe(true);
  await click('查看 Kafka');
  await click('本次先练习');
  await appear('避免重复处理');
  expect(api.save).not.toHaveBeenCalled();
  expect(button('核对修改')!.disabled).toBe(true);
});

it('can compare and edit a literal JD term that is an object prototype name', async () => {
  const jd = '了解 constructor 的用法。';
  api.read.mockResolvedValueOnce({ ...source, jd });
  await render(jd);
  await appear('从岗位原文补充要求');
  await act(async () => {
    const field = document.querySelector<HTMLInputElement>('#tailor-phrase')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'constructor');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('加入对照');
  await appear('Pilot 追问');
  expect(button('查看 constructor')).toBeDefined();
  await act(async () => {
    const field = document.querySelector<HTMLTextAreaElement>('#tailor-line')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, '实现 constructor 入参校验');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('采纳这条修改');
  await click('核对修改');
  await appear('实现 constructor 入参校验');
  expect(api.save).not.toHaveBeenCalled();
});

it.each([
  '有断点恢复、沙箱执行或运行链路追踪中的至少一项实践经验',
  '熟悉 LangChain/AutoGen 等至少一种主流 Agent 开发框架',
  '具备实际的 Agent 应用开发经验',
])('shows a practice requirement awaiting clarification without a resume-edit action for that row: %s', async clause => {
  const jd = '需要 Java。' + clause + '。';
  api.read.mockResolvedValue({ ...source, jd });
  await render(jd);
  await appear('岗位要求待核对');
  await click('查看 ' + clause);
  expect(document.body.textContent).toContain('不代表缺少经历');
  expect(document.querySelector('#tailor-line')).toBeNull();
  expect(button('采纳这条修改')).toBeUndefined();
  await click('查看 Java');
  expect(document.querySelector('#tailor-line')).not.toBeNull();
  expect(api.save).not.toHaveBeenCalled();
});

it('shows the count group as read-only while retaining the actual option line for editing', async () => {
  const clause = '精通 Java、Go、Python 中至少两种';
  const jd = clause + '。';
  api.read.mockResolvedValue({ ...source, jd, content: { ...source.content,
    projects: [{ name: '交易平台', highlights: ['未使用Python，用 Java 完成对账'] }],
  } });
  await render(jd);
  await appear('至少 2 项 · 已有 1 项实践依据');
  await click('查看 ' + clause);
  expect(document.body.textContent).not.toContain('任选一项');
  expect(document.querySelector('#tailor-line')).toBeNull();
  await click('查看 Java');
  expect(document.querySelector('#tailor-line')).not.toBeNull();
  expect(document.body.textContent).toContain('用 Java 完成对账');
  expect(api.save).not.toHaveBeenCalled();
});
