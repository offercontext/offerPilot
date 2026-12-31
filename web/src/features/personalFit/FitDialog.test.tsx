// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Application } from '@/types/application';
import type { Resume } from '@/types/resume';
import { createOpportunityFitV2Draft, type OpportunityFitV2StageResponse } from '@/types/opportunityFitReview';
import OpportunityFitReviewDrawer from '@/components/OpportunityFitReviewDrawer';
import type { FitInputs } from './PersonalFitEntry';
import FitDialog from './FitDialog';
import PersonalFitEntry from './PersonalFitEntry';

const api = vi.hoisted(() => ({
  scope: vi.fn(), currentJd: vi.fn(), getResume: vi.fn(), getContextPolicies: vi.fn(), listConfirmedMemory: vi.fn(), reviews: vi.fn(), version: vi.fn(), resumes: vi.fn(),
}));
vi.mock('@/services/applications', () => ({ getApplicationCreationScope: api.scope }));
vi.mock('@/services/opportunityFitReviews', () => ({ listOpportunityFitV2Reviews: api.reviews, listOpportunityFitReviews: async () => [] }));
vi.mock('@/services/applicationJdVersions', () => ({ getApplicationJdVersion: api.version, getCurrentApplicationJd: api.currentJd }));
vi.mock('@/services/resumes', () => ({ listResumes: api.resumes, getResume: api.getResume }));
vi.mock('@/services/contextPolicies', () => ({ getContextPolicies: api.getContextPolicies }));
vi.mock('@/services/confirmedMemory', () => ({ listConfirmedMemory: api.listConfirmedMemory }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const resume = { id: 8, created_at: '2026-12-01T00:00:00Z', title: '后端简历', content_json: { projects: [{ bullets: ['用 Java 实现支付对账'] }] } } as Resume;
const props = {
  application: { id: 3, company_name: '测试', position_name: '后端开发' } as Application,
  jd: '需要 Java 和 Kafka。要求长期出差。', jdVersionId: 7, resumes: [resume],
  onClose: vi.fn(), onMaterials: vi.fn(), onInterview: vi.fn(), onReview: vi.fn(),
};
const preference = {
  id: 'one', current_version: 1, content: '不接受长期出差，因私人安排', state: 'active', confirmed_at: '2026-12-01',
  metadata: { category: 'preference', valid_until: null, evidence_status: 'user_confirmed' },
};
const policy = (enabled: boolean) => ({ revision: 1, policies: { confirmed_memory: { enabled, max_units: 5, version: 'v1' } } });
const write = vi.fn();
let root: Root;
let host: HTMLElement;
let client: QueryClient;

beforeEach(() => {
  vi.clearAllMocks();
  api.scope.mockResolvedValue('workspace-a');
  api.currentJd.mockResolvedValue({ current: { id: 7, application_id: 3, jd_text: props.jd } });
  api.getResume.mockImplementation(async (id: number) => ({ ...resume, id }));
  api.getContextPolicies.mockResolvedValue(policy(true));
  api.reviews.mockResolvedValue([]);
  api.listConfirmedMemory.mockResolvedValue([preference]);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true });
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(),
  });
  const original = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(el => original(el));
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
  Reflect.deleteProperty(navigator, 'clipboard');
});

const body = () => document.body.textContent;
const button = (text: string) => [...document.querySelectorAll('button')].find(row =>
  row.getAttribute('aria-label')?.startsWith(text) || row.textContent?.replace('↗', '').trim() === text);
async function waitFor(text: string) {
  for (let attempt = 0; attempt < 100; attempt++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 25)); });
    if (body()?.includes(text)) return;
  }
  expect(body()).toContain(text);
}
async function click(text: string) {
  expect(button(text), text).toBeDefined();
  await act(async () => { button(text)!.click(); });
}
async function render(overrides: Partial<FitInputs> = {}, entry = false) {
  await act(async () => root.render(<QueryClientProvider client={client}>
    {entry ? <PersonalFitEntry {...props} {...overrides} /> : <FitDialog {...props} {...overrides} />}
  </QueryClientProvider>));
}

it('passes the displayed resume for review only after an explicit click', async () => {
  const onReviewResume = vi.fn();
  await render({ onReviewResume, resumes: [resume, { ...resume, id: 23 }], suggestedResumeId: 23 });
  expect(onReviewResume).not.toHaveBeenCalled();
  await click('核对这份简历');
  expect(onReviewResume).toHaveBeenCalledWith(expect.objectContaining({ id: 23 }));
  expect(props.onClose).toHaveBeenCalled();
});

it('opens the opt-in AI review with only the selected resume identity', async () => {
  const onReview = vi.fn();
  await render({ onReview, resumes: [resume, { ...resume, id: 23 }], suggestedResumeId: 23 });
  await waitFor('打开岗位初筛与深入分析');
  expect(onReview).not.toHaveBeenCalled();
  await click('打开岗位初筛与深入分析');
  expect(onReview.mock.calls).toEqual([[23, 'workspace-a']]);
  expect(props.onClose).toHaveBeenCalled();
});

it('opens ordinary manual AI review when the displayed resume does not match the fresh source', async () => {
  const onReview = vi.fn();
  api.getResume.mockResolvedValue({ ...resume, content_json: { projects: [{ bullets: ['不同工作区的资料'] }] } });
  await render({ onReview });
  await waitFor('打开岗位初筛与深入分析');
  await click('打开岗位初筛与深入分析');
  expect(onReview.mock.calls).toEqual([[8, undefined]]);
});

it('only reads memory on explicit opening and refuses stale cached text when disabled', async () => {
  client.setQueryData(['context-policies'], policy(true));
  client.setQueryData(['confirmed-memory'], [preference]);
  api.getContextPolicies.mockResolvedValue(policy(false));
  await render({}, true);
  expect(api.getContextPolicies).not.toHaveBeenCalled();
  expect(api.listConfirmedMemory).not.toHaveBeenCalled();
  await click('查看匹配图谱');
  await waitFor('个人记忆已关闭');
  expect(api.listConfirmedMemory).not.toHaveBeenCalled();
  expect(body()).not.toContain('谨慎考虑');
  await click('个人偏好 ·');
  expect(body()).not.toContain('私人安排');
});

it('fails closed on refresh errors and rechecks the source on retry', async () => {
  api.listConfirmedMemory.mockRejectedValueOnce(new Error('offline'));
  client.setQueryData(['confirmed-memory'], [preference]);
  await render();
  await waitFor('个人资料暂时不可读');
  expect(body()).not.toContain('谨慎考虑');
  await click('重试');
  await waitFor('谨慎考虑');
  await click('个人偏好 ·');
  expect(body()).toContain('私人安排');
  await click('使用目标与偏好');
  expect(body()).not.toContain('私人安排');
  expect(body()).not.toContain('出差安排冲突');
});

it('shows the independent must-have separately from an already satisfied choice', async () => {
  api.listConfirmedMemory.mockResolvedValue([]);
  await render({ jd: '另需 Kafka，熟悉 Java，或 Python 任意一种。' });
  await waitFor('建议观望');
  await click('能力缺口 ·');
  const card = [...document.querySelectorAll('article')].find(node => node.querySelector('h4')?.textContent?.includes('Kafka'))!;
  expect(card.textContent).toContain('另需 Kafka');
  expect(card.textContent).not.toContain('任选一项');
  expect(card.textContent).not.toContain('加分或备选');
  expect(write).not.toHaveBeenCalled();
  await render({ jd: '另需 Kafka，熟悉 Java，或 Python 任意一种。', resumes: [{ ...resume,
    content_json: { projects: [{ highlights: ['用 Java 开发订单服务', '用 Kafka 实现消息投递'] }] } }] });
  await click('匹配概览 ·');
  await waitFor('优先推进');
});

it('shows one general language requirement rather than gaps for examples', async () => {
  api.listConfirmedMemory.mockResolvedValue([]);
  const jd = '掌握至少一门编程语言的基础使用，如 Python、JavaScript、Java 等。';
  await render({ jd });
  await waitFor('优先推进');
  await click('技能匹配 ·');
  expect(body()).toContain('至少一门编程语言');
  expect(body()).toContain('用 Java 实现支付对账');
  expect(body()).toContain('如 Python、JavaScript、Java 等');
  await render({ jd, resumes: [{ ...resume, content_json: { skills: ['Java'] } }] });
  await click('匹配概览 ·');
  await waitFor('建议观望');
  await click('能力缺口 ·');
  const cards = [...document.querySelectorAll('article')];
  const requirement = cards.find(node => node.querySelector('h4')?.textContent?.includes('至少一门编程语言'));
  expect(requirement?.textContent).toContain('如 Python、JavaScript、Java 等');
  expect(cards.some(node => /^(Python|JavaScript)/.test(node.querySelector('h4')?.textContent ?? ''))).toBe(false);
  expect(write).not.toHaveBeenCalled();
});

it('shows open suffix language evidence from the actual use, with Kafka independent', async () => {
  api.listConfirmedMemory.mockResolvedValue([]);
  const jd = '熟悉Go/Python/Java/JavaScript/TypeScript等至少一门语言；另需 Kafka';
  await render({ jd, resumes: [{ ...resume, content_json: { projects: [{ highlights: [
    '技术栈：Python（内部工具已上线）', '使用 Python 实现文件对账',
  ] }] } }] });
  await waitFor('建议观望');
  await click('技能匹配 ·');
  expect(body()).toContain('至少一门编程语言');
  expect(body()).toContain('使用 Python 实现文件对账');
  expect(body()).toContain('熟悉Go/Python/Java/JavaScript/TypeScript等至少一门语言');
  await click('能力缺口 ·');
  const cards = [...document.querySelectorAll('article')];
  expect(cards).toHaveLength(1);
  expect(cards[0].querySelector('h4')?.textContent).toContain('Kafka');
  expect(write).not.toHaveBeenCalled();
});

it('separates evidence and drafts, never hands personal text to another task, and copies only on request', async () => {
  await render();
  await waitFor('谨慎考虑');
  await click('经历支撑 ·');
  expect(body()).toContain('用 Java 实现支付对账');
  await click('能力缺口 ·');
  expect(body()).toContain('简历经历中未找到对应片段');
  await click('帮我问 HR');
  expect(body()).not.toContain('私人安排');
  expect(write).not.toHaveBeenCalled();
  await click('复制话术');
  expect(write).toHaveBeenCalledWith(expect.stringContaining('出差'));
  expect(write.mock.calls[0][0]).not.toMatch(/不接受|私人安排|用 Java/);
  await click('准备这场面试');
  expect(body()).toContain('消费 Kafka 消息');
  await click('优化这份简历');
  expect(body()).toContain('改写模板');
  expect(body()).toContain('用 Java 实现支付对账');
  expect(props.onClose).not.toHaveBeenCalled();
  expect(props.onInterview).not.toHaveBeenCalled();
  expect(props.onMaterials).not.toHaveBeenCalled();
  await click('打开投递材料');
  expect(props.onMaterials.mock.calls).toEqual([[8]]);
  expect(props.onClose).toHaveBeenCalledOnce();
});

it('lets a user verify or reopen a condition only for this comparison, keeping credential details out of HR drafts', async () => {
  api.listConfirmedMemory.mockResolvedValue([]);
  const jd = '要求 Java，硕士及以上学历。';
  const version = { ...resume, content_json: { ...resume.content_json, education: [{ degree: '本科' }] } };
  const input = { jd, resumes: [version] };
  await render(input);
  await waitFor('先核对学历要求');
  await click('任职条件 ·');
  expect(body()).toContain('教育经历 · 本科');
  await click('已核实');
  await click('匹配概览 ·');
  expect(body()).toContain('优先推进');
  await click('帮我问 HR');
  expect(body()).not.toContain('学历要求是否');
  await click('任职条件 ·');
  await click('已核实');
  await click('帮我问 HR');
  expect(body()).toContain('学历要求是否');
  expect(body()).not.toContain('本科');
  await click('任职条件 ·');
  await click('已核实');
  await render({ ...input, jdVersionId: 88 });
  await waitFor('先核对学历要求');
  expect(props.onMaterials).not.toHaveBeenCalled();
});

it('shows a supported degree lower bound and an optional doctorate rather than a phantom alternative', async () => {
  api.listConfirmedMemory.mockResolvedValue([]);
  const jd = '硕士或以上学历（博士优先）。需要 Java。';
  await render({ jd, resumes: [{ ...resume, content_json: { ...resume.content_json, education: [{ degree: '硕士' }] } }] });
  await waitFor('优先推进');
  await click('任职条件 ·');
  expect(body()).toContain('硕士或以上学历');
  expect(body()).toContain('教育经历 · 硕士');
  expect(body()).toContain('博士优先');
  expect(body()).not.toContain('可替代条件');
  await click('帮我问 HR');
  expect(body()).not.toContain('学历要求是否');
  expect(body()).not.toContain('这几项要求可以怎样互相替代');
  expect(write).not.toHaveBeenCalled();
});

it('does not present unused alternatives as shortcomings', async () => {
  api.listConfirmedMemory.mockResolvedValue([]);
  await render({ jd: '熟悉 Java 或 Go。Kafka 加分。' });
  await waitFor('优先推进');
  expect(body()).not.toContain('能力缺口');
  await click('加分或备选 ·');
  expect(body()).toContain('Kafka');
  expect(body()).toContain('Go');
  expect(body()).toContain('加分项或备选项');
});

it('shows an explicitly bounded language list as alternatives in the graph', async () => {
  api.listConfirmedMemory.mockResolvedValue([]);
  await render({ jd: '熟练掌握至少一门后端编程语言（java/rust/c++/c#/golang 均可）。' });
  await waitFor('优先推进');
  expect(body()).not.toContain('能力缺口');
  await click('加分或备选 ·');
  expect(body()).toContain('rust');
  expect(body()).toContain('golang');
  expect(body()).toContain('java/rust/c++/c#/golang 均可');
  expect(body()).toContain('加分项或备选项');
});

it('hands only the selected resume ID to interview preparation after an explicit action', async () => {
  await render();
  await waitFor('谨慎考虑');
  await click('准备这场面试');
  expect(props.onInterview).not.toHaveBeenCalled();
  await click('打开本轮面试准备');
  expect(props.onInterview.mock.calls).toEqual([[8]]);
  expect(props.onClose).toHaveBeenCalledOnce();
});

it('does not open a graph for hidden, deleted or ambiguous resume identities', async () => {
  const hidden = { ...resume, hidden: true };
  const removed = { ...resume, id: 9, deleted_at: '2026-01-01' };
  const duplicate = { ...resume, id: 10 };
  await render({ resumes: [hidden, removed, duplicate, { ...duplicate, title: '另一份' }] }, true);
  expect(button('查看匹配图谱')).toBeUndefined();
  expect(api.listConfirmedMemory).not.toHaveBeenCalled();
});

it('requires a resume choice when multiple versions exist and drops a removed version', async () => {
  const other = { ...resume, id: 9, title: '第二份', content_json: { experience: ['管理 Kafka 队列'] } };
  await render({ resumes: [resume, other] });
  await waitFor('选择一份简历，查看这份工作的匹配依据');
  expect(api.listConfirmedMemory).not.toHaveBeenCalled();
  await act(async () => {
    document.querySelector<HTMLInputElement>('[role=combobox]')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  });
  await waitFor('后端简历');
  await act(async () => {
    const item = [...document.querySelectorAll<HTMLElement>('[title]')].find(row => row.title === resume.title);
    item!.click();
  });
  await waitFor('谨慎考虑');
  await click('经历支撑 ·');
  expect(body()).toContain('用 Java 实现支付对账');
  await render({ resumes: [other] });
  expect(body()).not.toContain('用 Java 实现支付对账');
  expect(body()).toContain('选择一份简历，查看这份工作的匹配依据');
});

it('refreshes JD citations after deep review without replacing the task controller history', async () => {
  const taskKey = ['opportunity-fit-v2-reviews', props.application.id];
  client.setQueryData(taskKey, []);
  api.reviews.mockResolvedValue([{
    application_id: 3, review_id: 10,
    latest_stage: {
      application_id: 3, review_id: 10, resume_id: 8, jd_version_id: 7, stage_status: 'ready', stage: 'deep_review',
      proposal: { stage: 'deep_review', risks: [{ evidence_refs: [{ source: 'jd', path: '/jd_text', excerpt: 'Kafka' }] }] },
    },
  }]);
  await render();
  await waitFor('谨慎考虑');
  await click('能力缺口 ·');
  await waitFor('深入分析引用');
  expect(api.reviews).toHaveBeenCalledWith(3);
  expect(client.getQueryData(taskKey)).toEqual([]);
});

it('removes a withdrawn preference in an open panel and does not expose unavailable task buttons', async () => {
  await render({ onReview: undefined, onMaterials: undefined, onInterview: undefined });
  await waitFor('谨慎考虑');
  expect(button('打开岗位初筛与深入分析')).toBeUndefined();
  await click('个人偏好 ·');
  expect(body()).toContain('私人安排');
  act(() => { client.setQueryData(['confirmed-memory'], [{ ...preference, state: 'withdrawn' }]); });
  await waitFor('没有可用的偏好记忆');
  expect(body()).not.toContain('私人安排');
  await click('优化这份简历');
  expect(button('打开投递材料')).toBeUndefined();
  await click('准备这场面试');
  expect(button('打开本轮面试准备')).toBeUndefined();
});

it('stops showing a preference when its validity window ends while the panel is open', async () => {
  await render();
  await waitFor('谨慎考虑');
  await click('个人偏好 ·');
  vi.useFakeTimers();
  try {
    const metadata = { ...preference.metadata, valid_until: new Date(Date.now() + 5000).toISOString() };
    await act(async () => {
      client.setQueryData(['confirmed-memory'], [{ ...preference, metadata }]);
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(body()).toContain('私人安排');
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(body()).not.toContain('私人安排');
    expect(body()).not.toContain('出差安排冲突');
  } finally {
    vi.useRealTimers();
  }
});

it('only carries the frozen JD and the reviewed resume from an active deep review into material prep', async () => {
  api.resumes.mockResolvedValue([resume]);
  api.version.mockResolvedValue({ id: 7, application_id: 3, jd_text: props.jd });
  const triage = {
    application_id: 3, review_id: 11, stage_id: 14, resume_id: 8, jd_version_id: 7,
    stage_status: 'confirmed', stage: 'triage', idempotency_key: 'triage-example',
    proposal: { stage: 'triage', summary: { text: '初筛样例', evidence_refs: [] }, conditions: [], risks: [], questions: [], next_steps: [] },
  } as unknown as OpportunityFitV2StageResponse;
  const deep: OpportunityFitV2StageResponse = {
    ...triage, stage_id: 15, parent_triage_stage_id: 14, stage_status: 'ready', stage: 'deep_review',
    idempotency_key: 'deep-example', proposal: { ...triage.proposal!, stage: 'deep_review' },
  };
  const draft = {
    ...createOpportunityFitV2Draft(3), triage, deep, resumeId: 8, jdVersionId: 7, jdText: props.jd,
    triageKey: triage.idempotency_key, deepKey: deep.idempotency_key, assertionsText: '不应移交的断言',
  };
  const openDrawer = async (version: number) => act(async () => root.render(
    <QueryClientProvider client={client}>
      <OpportunityFitReviewDrawer open application={props.application} draft={draft} currentJdText={props.jd}
        jdVersionId={version} onClose={props.onClose} onPrepareMaterials={props.onMaterials} />
    </QueryClientProvider>,
  ));
  await openDrawer(7);
  await waitFor('查看匹配图谱');
  await click('查看匹配图谱');
  await waitFor('谨慎考虑');
  await click('优化这份简历');
  expect(props.onMaterials).not.toHaveBeenCalled();
  await click('打开投递材料');
  expect(props.onMaterials.mock.calls).toEqual([[8, props.jd, 7]]);
  await openDrawer(8);
  expect(button('查看匹配图谱')).toBeUndefined();
});

it('keeps an unrecognized practical choice visible and offers clarification rather than alleged skill gaps', async () => {
  api.listConfirmedMemory.mockResolvedValue([]);
  const clause = '有断点恢复、沙箱执行或运行链路追踪中的至少一项实践经验';
  const jd = '需要 Java。' + clause + '。';
  await render({ jd, resumes: [{ ...resume, content_json: {
    projects: [{ highlights: ['用 Java 开发订单服务'] }], skills: ['断点恢复', '沙箱执行'],
  } }] });
  await waitFor('建议观望');
  expect(body()).toContain('先核对岗位原文中的实践要求');
  await click('岗位要求待核对 ·');
  const cards = [...document.querySelectorAll('article')];
  expect(cards).toHaveLength(1);
  expect(cards[0].textContent).toContain(clause);
  expect(cards[0].textContent).toContain('不代表缺少经历');
  await click('帮我问 HR');
  expect(body()).toContain('具体认可哪些项目实践');
  expect(write).not.toHaveBeenCalled();
});

it('shows separate original Agent framework and application requirements as pending review after matching a language', async () => {
  api.listConfirmedMemory.mockResolvedValue([]);
  const framework = '熟悉 LangChain/AutoGen 等至少一种主流 Agent 开发框架';
  const experience = '具备实际的 Agent 应用开发经验';
  const jd = '精通 Python/TypeScript等至少一种编程语言，' + framework + '，' + experience;
  await render({ jd, resumes: [{ ...resume, content_json: {
    projects: [{ highlights: ['用 TypeScript 开发订单服务'] }], skills: ['LangChain', 'AutoGen'],
  } }] });
  await waitFor('建议观望');
  await click('岗位要求待核对 ·');
  const cards = [...document.querySelectorAll('article')];
  expect(cards).toHaveLength(2);
  for (const [card, source] of [[cards[0], framework], [cards[1], experience]] as const) {
    expect(card.textContent).toContain(source);
    expect(card.textContent).toContain('不代表缺少经历');
  }
  await click('帮我问 HR');
  expect(body()).toContain(framework);
  expect(body()).toContain(experience);
  expect(write).not.toHaveBeenCalled();
});

it('shows the counted floor and concrete evidence progress rather than a named missing option', async () => {
  api.listConfirmedMemory.mockResolvedValue([]);
  const jd = '精通 Java、Go、Python 中至少两种。';
  await render({ jd, resumes: [{ ...resume, content_json: {
    projects: [{ highlights: ['使用 Java 实现任务队列，未实际使用 Python'] }],
  } }] });
  await waitFor('建议观望');
  expect(body()).toContain('至少 2 项 · 已有 1 项实践依据');
  await click('能力缺口 ·');
  const cards = [...document.querySelectorAll('article')];
  const primary = cards.filter(card => !card.querySelector('h4 small')?.textContent?.includes('加分或备选'));
  expect(primary).toHaveLength(1);
  expect(primary[0].textContent).toContain('精通 Java、Go、Python 中至少两种');
  expect(primary[0].textContent).not.toContain('任选一项');
  await render({ jd, resumes: [{ ...resume, content_json: {
    projects: [{ highlights: ['使用 Java 实现任务队列，未实际使用 Python', '使用 Python 编写回归脚本'] }],
  } }] });
  await click('匹配概览 ·');
  await waitFor('优先推进');
  expect(write).not.toHaveBeenCalled();
});
