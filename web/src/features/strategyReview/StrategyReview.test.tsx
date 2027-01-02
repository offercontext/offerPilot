// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Application } from '@/types/application';
import StrategyReview from './StrategyReview';

const api = vi.hoisted(() => ({ review: vi.fn(), histories: vi.fn(), results: vi.fn(), advice: vi.fn(), scope: vi.fn(), open: vi.fn() }));
vi.mock('@/services/strategyReview', () => ({ readStrategyReview: api.review, requestFeedbackAdvice: api.advice }));
vi.mock('@/services/applications', () => ({ getApplicationCreationScope: api.scope }));
vi.mock('@/services/applicationOutcomes', () => ({
  listSubmissionSnapshots: api.histories, listApplicationOutcomes: api.results,
}));

const apps = [
  { id: 3, position_name: '后端工程师', company_name: '星河', status: 'interview' },
  { id: 4, position_name: '平台研发', company_name: '云端', status: 'closed' },
] as Application[];
const stamp = '2026-12-09T01:00:00Z';
const record = {
  id: 6, application_id: 3, resume_id: 2, jd_version_id: 5, in_period: true, submitted_at: stamp,
  outcomes: [{
    id: 9, occurred_at: stamp, stage: 'interview', result: 'rejected', has_external_feedback: true, feedback_tags: ['technical_depth'],
  }],
};
const archive = {
  ...record, jd_version_number: 1, jd_snapshot: '使用 Java 实现对账服务。',
  resume_snapshot: { projects: [{ highlights: ['使用 Java 开发订单查询服务'] }] },
};
const result = {
  ...record.outcomes[0], application_id: 3, submission_snapshot_id: 6, feedback_text: '需要解释测量过程。',
  next_action_text: '私人下一步', reflection_text: '个人复盘。',
};
const report = {
  period: '30d', since: '2026-11-10T17:00:00Z', as_of: '2026-12-10T17:00:00Z',
  interviews: [], archives: [record, { ...record, id: 8, application_id: 4, outcomes: [] }],
};
let root: Root;
let client: QueryClient;
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => {
  vi.resetAllMocks();
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addListener: vi.fn(), removeListener: vi.fn() });
  const getStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(node => getStyle(node));
  client = new QueryClient();
  root = createRoot(document.body.appendChild(document.createElement('div')));
  api.scope.mockResolvedValue('workspace-1');
  api.review.mockResolvedValue(report);
  api.results.mockResolvedValue([result]);
  api.histories.mockResolvedValue([archive]);
});
afterEach(() => {
  act(() => root.unmount());
  onlineManager.setOnline(true);
  client.clear();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});
const body = () => document.body.textContent!;
const button = (text: string) => Array.from(document.querySelectorAll('button')).find(item =>
  item.textContent?.replace(/\s+/g, '') === text.replace(/\s+/g, '') || item.getAttribute('aria-label')?.startsWith(text));
async function click(text: string) {
  expect(button(text), text).toBeDefined();
  await act(async () => { button(text)!.click(); });
}
async function waitFor(text: string) {
  for (let i = 0; i < 60 && !body().includes(text); i++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); });
  }
  expect(body()).toContain(text);
}
async function render(items = apps) {
  await act(async () => root.render(<QueryClientProvider client={client}>
    <StrategyReview apps={items} openJob={api.open} />
  </QueryClientProvider>));
  await waitFor('已归档投递');
}

it('reads only on drill-down, verifies the exact outcome and opens the right job', async () => {
  await render();
  expect(api.review.mock.calls.length).toBe(1);
  expect(api.results).not.toHaveBeenCalled();
  expect(api.histories).not.toHaveBeenCalled();
  await click('核对 1 条依据');
  expect(body()).toMatch(/结果 #9/);
  await click('核对原始反馈');
  expect(body()).toContain('需要解释测量过程。');
  expect(body()).not.toMatch(/个人复盘|私人下一步/);
  expect(api.results).toHaveBeenCalledWith(3, expect.any(AbortSignal));
  await click('返回复盘依据');
  await click('打开投递');
  expect(api.open.mock.calls).toEqual([[3]]);
});

it('rejects a substituted archive or outcome and discards a late source after navigating back', async () => {
  await render();
  await click('核对 1 条依据');
  api.histories.mockResolvedValueOnce([{ ...archive, resume_id: 33 }]);
  await click('查看投递版');
  expect(body()).toContain('这条来源暂时无法核实');
  expect(body()).not.toContain('用投递版练习');
  await click('返回复盘依据');
  api.results.mockResolvedValueOnce([{ ...result, submission_snapshot_id: 8 }]);
  await click('核对原始反馈');
  expect(body()).toContain('这条来源暂时无法核实');
  let finish!: (value: unknown) => void;
  api.results.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await click('重试');
  await click('返回复盘依据');
  expect(api.results.mock.calls[1][1].aborted).toBe(true);
  await act(async () => { finish([result]); });
  expect(body()).not.toContain('需要解释测量过程。');
});

it('checks the exact known interview event and sub-millisecond outcome time before showing feedback', async () => {
  const outcome = { ...record.outcomes[0], interview_event_id: 15, occurred_at: '2026-12-09T01:00:00.000002Z' };
  api.review.mockResolvedValue({ ...report, archives: [{ ...record, outcomes: [outcome] }] });
  const exact = { ...result, application_event_id: 15, occurred_at: '2026-12-09T01:00:00.000002' };
  api.results.mockResolvedValueOnce([{ ...exact, application_event_id: 16 }])
    .mockResolvedValueOnce([{ ...exact, occurred_at: '2026-12-09T01:00:00.000001' }])
    .mockResolvedValueOnce([exact]);
  await render();
  await click('核对 1 条依据');
  await click('核对原始反馈');
  expect(body()).toContain('这条来源暂时无法核实');
  expect(body()).not.toContain(exact.feedback_text);
  await click('重试');
  expect(body()).toContain('这条来源暂时无法核实');
  expect(body()).not.toContain(exact.feedback_text);
  await click('重试');
  expect(body()).toContain(exact.feedback_text);
  expect(api.histories).not.toHaveBeenCalled();
});

it('does not attach a late response from one selected outcome to another on the same archive', async () => {
  const first = { ...record.outcomes[0], interview_event_id: 15 };
  const second = { ...first, id: 10, interview_event_id: 16 };
  api.review.mockResolvedValue({ ...report, archives: [{ ...record, outcomes: [first, second] }] });
  let finish!: (value: unknown) => void;
  const rollback = { ...result, application_event_id: 15, feedback_text: '缺少回退决策和停止信号' };
  const queue = { ...result, id: 10, application_event_id: 16, feedback_text: '明确队列饱和与吞吐边界' };
  api.results.mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce([rollback, queue]);
  await render();
  await click('结果记录');
  const select = (id: number) => Array.from(document.querySelectorAll('article'))
    .find(node => node.textContent?.includes('结果 #' + id))!.querySelector('button')!;
  await act(async () => select(9).click());
  await click('返回复盘依据');
  expect(api.results.mock.calls[0][1].aborted).toBe(true);
  await act(async () => select(10).click());
  expect(body()).toContain(queue.feedback_text);
  expect(body()).not.toContain(rollback.feedback_text);
  await act(async () => finish([rollback, queue]));
  expect(body()).toContain(queue.feedback_text);
  expect(body()).not.toContain(rollback.feedback_text);
  expect(api.open).not.toHaveBeenCalled();
  expect(api.histories).not.toHaveBeenCalled();
});

it('does not lose a practice answer on network reconnect or a shell rerender', async () => {
  await render();
  await click('核对 1 条依据');
  await click('查看投递版');
  await click('用投递版练习');
  await click('开始追问');
  const area = document.querySelector('textarea')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, '未完成的回答');
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await render([...apps]);
  api.review.mockReturnValueOnce(new Promise(() => {}));
  await act(async () => {
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
    await new Promise(resolve => setTimeout(resolve, 20));
  });
  expect(document.querySelector('textarea')?.value).toBe('未完成的回答');
  expect(body()).toContain('第 1 / 5 问');
  expect(api.histories).toHaveBeenCalledTimes(1);
  expect(api.review).toHaveBeenCalledTimes(1);
  await act(async () => area.closest('.ant-modal')!.querySelector<HTMLButtonElement>('.ant-modal-close')!.click());
  expect(body()).toContain('结束这次练习');
  await click('继续练习');
  expect(document.querySelector('textarea')?.value).toBe('未完成的回答');
});

it('keeps the selected role across periods and hides conclusions on failure or when only other roles have data', async () => {
  await render();
  const select = document.querySelector('select')!;
  act(() => { select.value = '平台研发'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(body()).toContain('核对投递档案的后续进展');
  expect(body()).not.toContain('逐条核实未通过记录');
  api.review.mockRejectedValueOnce(new Error('private'));
  await click('刷新复盘');
  await waitFor('暂时无法读取复盘依据');
  expect(body()).not.toMatch(/核对投递档案的后续进展|private/);
  await click('重试');
  await waitFor('核对投递档案的后续进展');
  api.review.mockResolvedValueOnce({ ...report, period: '90d', archives: [record] });
  await click('近 90 天');
  await waitFor('这个范围内还没有可复盘的记录');
  expect(api.review).toHaveBeenLastCalledWith('90d', expect.any(AbortSignal));
  const roles = document.querySelector('select')!;
  expect(roles.value).toBe('平台研发');
  expect(body()).not.toContain('逐条核实未通过记录');
  act(() => { roles.value = ''; roles.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(body()).toContain('逐条核实未通过记录');
});

it('opens practice only from an explicitly selected supporting archive and rejects lookalikes', async () => {
  const other = {
    ...record, id: 8, application_id: 4,
    outcomes: [{ ...record.outcomes[0], id: 11 }, { ...record.outcomes[0], id: 12 }],
  };
  api.review.mockResolvedValue({ ...report, archives: [record, other] });
  await render();
  await click('选一份投递版练习');
  expect(api.histories).not.toHaveBeenCalled();
  expect(api.results).not.toHaveBeenCalled();
  const choices = Array.from(document.querySelectorAll('article')).filter(node => node.textContent?.includes('选这份档案'));
  expect(choices).toHaveLength(2);
  const target = choices.find(node => node.textContent?.includes('档案 #8'))!;
  const select = () => Array.from(document.querySelectorAll('article')).find(node =>
    node.textContent?.includes('档案 #8') && node.textContent?.includes('选这份档案'))!
    .querySelector('button')!;
  expect(target.textContent).toContain('云端');
  await act(async () => select().click());
  expect(api.histories).toHaveBeenCalledWith(4, expect.any(AbortSignal));
  expect(body()).toContain('这条来源暂时无法核实');
  expect(button('用投递版练习')).toBeUndefined();

  await click('返回选择档案');
  api.histories.mockResolvedValue([{ ...archive, application_id: 4, id: 77 }, { ...archive, ...other, jd_snapshot: '熟悉 Redis。',
    resume_snapshot: { projects: [{ highlights: ['使用 Redis 减少查询开销'] }] } },
  ]);
  await act(async () => select().click());
  expect(button('开始追问')).toBeUndefined();
  await click('用投递版练习');
  expect(body()).toContain('使用 Redis 减少查询开销');
  expect(body()).not.toContain('使用 Java 开发订单查询服务');
  expect(body()).toContain('按复盘重点练习：讲清怎么验证效果');
  await click('开始追问');
  const firstQuestion = document.querySelector('h3[aria-live="polite"]')?.textContent;
  expect(firstQuestion).toContain('使用 Redis 减少查询开销');
  expect(firstQuestion).toMatch(/基线.*观察了多久.*同时变化/);
  expect(firstQuestion).toContain('没有可核对的数据就直接说明');
  await act(async () => document.querySelector<HTMLTextAreaElement>('textarea')!.closest('.ant-modal')!
    .querySelector<HTMLButtonElement>('.ant-modal-close')!.click());
  await click('用投递版练习');
  const opt = document.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  expect(opt.checked).toBe(true);
  await act(async () => opt.click());
  await click('开始追问');
  expect(document.querySelector('h3[aria-live="polite"]')?.textContent).toContain('团队的目标');
  expect(api.results).not.toHaveBeenCalled();
  expect(api.open).not.toHaveBeenCalled();
});

it('turns repeated system-design feedback into practice on the explicitly chosen archived experience', async () => {
  const design = { ...record.outcomes[0], feedback_tags: ['system_design'] };
  const other = {
    ...record, id: 8, application_id: 4, resume_id: 7, jd_version_id: 12,
    outcomes: [{ ...design, id: 11 }],
  };
  api.review.mockResolvedValue({ ...report, archives: [{ ...record, outcomes: [design] }, other] });
  await render();
  expect(body()).toContain('先核对「系统设计」相关反馈');
  expect(body()).toContain('准备一个故障场景和回退条件');
  await click('选一份投递版练习');
  expect(api.histories).not.toHaveBeenCalled();
  const selectArchive = () => Array.from(document.querySelectorAll('article')).find(node =>
    node.textContent?.includes('档案 #8') && node.textContent?.includes('选这份档案'))!
    .querySelector('button')!;
  const frozen = {
    ...archive, ...other, jd_version_number: 2, jd_snapshot: '使用 Java 实现任务服务。',
    resume_snapshot: { projects: [{ highlights: ['使用 Java 开发账号管理', '使用 Java 实现 Agent 任务重试和状态恢复'] }] },
  };
  const current = {
    ...frozen, id: 77, resume_id: 77, jd_version_id: 77, jd_version_number: 3,
    submitted_at: '2026-12-10T01:00:00Z', jd_snapshot: '熟悉 Rust。',
    resume_snapshot: { projects: [{ highlights: ['当前简历的 Rust 项目'] }] },
  };
  // Even a matching archive ID cannot substitute a different frozen JD or time.
  api.histories.mockResolvedValue([current, { ...frozen, jd_version_id: 77 }]);
  await act(async () => selectArchive().click());
  expect(body()).toContain('这条来源暂时无法核实');
  expect(button('用投递版练习')).toBeUndefined();

  await click('返回选择档案');
  api.histories.mockResolvedValue([current, { ...frozen, submitted_at: current.submitted_at }]);
  await act(async () => selectArchive().click());
  expect(body()).toContain('这条来源暂时无法核实');
  expect(button('用投递版练习')).toBeUndefined();

  await click('返回选择档案');
  api.histories.mockResolvedValue([current, frozen]);
  await act(async () => selectArchive().click());
  expect(api.histories).toHaveBeenLastCalledWith(4, expect.any(AbortSignal));
  expect(button('开始追问')).toBeUndefined();
  await click('用投递版练习');
  expect(body()).toContain('按复盘重点练习：讲清关键路径、故障与恢复');
  const chooseExperience = Array.from(document.querySelectorAll('select')).find(select =>
    Array.from(select.options).some(option => option.text.includes('Agent 任务重试和状态恢复')))!;
  act(() => { chooseExperience.value = '1'; chooseExperience.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(body()).not.toContain('当前简历的 Rust 项目');
  const opt = document.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  expect(opt.checked).toBe(true);
  await click('开始追问');
  const firstQuestion = document.querySelector('h3[aria-live="polite"]')?.textContent;
  expect(firstQuestion).toContain('使用 Java 实现 Agent 任务重试和状态恢复');
  expect(firstQuestion).toMatch(/关键路径.*故障.*回退或恢复/);
  expect(firstQuestion).toContain('区分实际参与和假设');
  await act(async () => document.querySelector<HTMLTextAreaElement>('textarea')!.closest('.ant-modal')!
    .querySelector<HTMLButtonElement>('.ant-modal-close')!.click());
  await click('用投递版练习');
  const optOut = document.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  expect(optOut.checked).toBe(true);
  await act(async () => optOut.click());
  await click('开始追问');
  expect(document.querySelector('h3[aria-live="polite"]')?.textContent).toContain('团队的目标');
  expect(api.results).not.toHaveBeenCalled();
  expect(api.open).not.toHaveBeenCalled();
});

it.each([['technical_depth', '技术深度'], ['system_design', '系统设计']])('does not offer interview practice for screening-stage or single outcome suggestions: %s', async (tag, label) => {
  const tagged = { ...record, outcomes: [{ ...record.outcomes[0], feedback_tags: [tag] }] };
  api.review.mockResolvedValue({ ...report, archives: [tagged] });
  await render();
  expect(button('选一份投递版练习')).toBeUndefined();
  const rejected = { ...tagged.outcomes[0], stage: 'screening' };
  api.review.mockResolvedValue({ ...report, archives: [{ ...record, outcomes: [rejected] },
    { ...record, id: 8, application_id: 4, outcomes: [{ ...rejected, id: 10 }] }] });
  await click('刷新复盘');
  await waitFor('先核对「' + label + '」相关反馈');
  expect(button('选一份投递版练习')).toBeUndefined();
  expect(api.histories).not.toHaveBeenCalled();
});


it('does not recommend practice twice from duplicate records for the same saved posting', async () => {
  const other = { ...record, id: 8, application_id: 4, outcomes: [{ ...record.outcomes[0], id: 11 }] };
  const samePosting = { ...apps.find(app => app.id === record.application_id)!, job_url: 'https://jobs.example.org/postings/123' };
  api.review.mockResolvedValue({ ...report, archives: [record, other] });
  await render([samePosting, { ...samePosting, id: 4 }]);
  await waitFor('逐条核实未通过记录');
  expect(body()).toContain('涉及 1 个岗位');
  expect(button('选一份投递版练习')).toBeUndefined();
  expect(api.histories).not.toHaveBeenCalled();
  await click('核对 2 条依据');
  expect(body()).toContain('档案 #6');
  expect(body()).toContain('档案 #8');
});

it('retains the exact later-feedback practice sources when an older advance enters the selected window', async () => {
  const filed = '2026-10-10T01:00:00Z';
  const prior = '2026-11-01T01:00:00Z';
  const selected = [3, 4].map((app, index) => ({
    ...record, application_id: app, id: 6 + 2 * index,
    submitted_at: filed, outcomes: [{
      ...record.outcomes[0], id: 22 + index, interview_event_id: 200 + index,
    }],
  }));
  api.review.mockImplementation(async period => ({
    ...report, period,
    archives: selected.map((row, index) => ({
      ...row, in_period: period === '90d',
      outcomes: period === '30d' ? row.outcomes : [...row.outcomes, {
        ...record.outcomes[0], id: 12 + index, interview_event_id: 100 + index,
        occurred_at: prior, result: 'advanced', has_external_feedback: false,
      }],
    })),
  }));
  await render();
  for (const period of ['近 30 天', '近 90 天']) {
    if (period === '近 90 天') await click(period);
    await waitFor('先核对「技术深度」相关反馈');
    await click('选一份投递版练习');
    const options = Array.from(document.querySelectorAll('article')).filter(
      node => node.textContent?.includes('选这份档案'),
    );
    expect(options).toHaveLength(2);
    expect(options.map(node => node.textContent?.match(/档案 #\d+/)?.[0]).sort()).toEqual(['档案 #6', '档案 #8']);
    expect(api.histories).not.toHaveBeenCalled();
    expect(api.results).not.toHaveBeenCalled();
    await act(async () => document.querySelector<HTMLButtonElement>('.ant-modal-close')!.click());
  }
});

it('recommends the current waiting record while keeping older reports accessible in result history', async () => {
  const first = { ...record.outcomes[0], result: 'no_response', stage: 'screening' };
  const latest = { ...first, id: 12, occurred_at: '2026-12-10T09:00:00Z' };
  api.review.mockResolvedValue({ ...report, archives: [{ ...record, outcomes: [first, latest] }] });
  await render([ { ...apps[0], status: 'applied' } ]);
  await waitFor('核对历史等待记录');
  await click('核对 1 条依据');
  expect(body()).toContain('结果 #12');
  expect(body()).not.toContain('结果 #9');
  await act(async () => document.querySelector<HTMLButtonElement>('.ant-modal-close')!.click());
  const historical = document.querySelector<HTMLButtonElement>('[data-result="no_response"]')!;
  await act(async () => historical.click());
  expect(body()).toContain('结果 #12');
  expect(body()).toContain('结果 #9');
  expect(button('选一份投递版练习')).toBeUndefined();
});

it('generates only on explicit selected feedback and drops late advice for another round', async () => {
  const first = { ...record.outcomes[0], interview_event_id: 15, feedback_tags: ['system_design'] };
  const second = { ...first, id: 10, interview_event_id: 16 };
  const rollback = { ...result, application_event_id: 15, feedback_text: '超时后如何回退' };
  const verification = { ...result, id: 10, application_event_id: 16, feedback_text: '如何判定恢复完成' };
  api.review.mockResolvedValue({ ...report, archives: [{ ...record, outcomes: [first, second] }] });
  api.results.mockResolvedValue([rollback, verification]);
  let finish!: (value: unknown) => void;
  api.advice.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ evidence: verification.feedback_text, objective: '观察恢复信号', exercise: '定义恢复完成指标', check: '独立验证' });
  await render();
  await click('结果记录');
  const select = (id: number) => Array.from(document.querySelectorAll('article'))
    .find(node => node.textContent?.includes('结果 #' + id))!.querySelector('button')!;
  await act(async () => select(9).click());
  expect(api.advice).not.toHaveBeenCalled();
  await click('生成针对本轮反馈的学习建议');
  expect(api.advice).toHaveBeenCalledWith(3, 9, expect.objectContaining({ feedback_text: rollback.feedback_text, interview_event_id: 15 }), expect.any(AbortSignal));
  await click('返回复盘依据');
  expect(api.advice.mock.calls[0][3].aborted).toBe(true);
  await act(async () => select(10).click());
  await click('生成针对本轮反馈的学习建议');
  expect(api.advice).toHaveBeenLastCalledWith(3, 10, expect.objectContaining({ feedback_text: verification.feedback_text, interview_event_id: 16 }), expect.any(AbortSignal));
  await waitFor('定义恢复完成指标');
  await act(async () => finish({ evidence: rollback.feedback_text, objective: '超时回退', exercise: '旧回退题', check: '检查' }));
  expect(body()).not.toContain('旧回退题');
  expect(body()).toContain('学习建议（尚未保存）');
});

it('does not display or send feedback if verified workspace changes during its read', async () => {
  api.scope.mockResolvedValueOnce('workspace-a').mockResolvedValueOnce('workspace-b');
  await render();
  await click('核对 1 条依据');
  await click('核对原始反馈');
  await waitFor('这条来源暂时无法核实');
  expect(body()).not.toContain(result.feedback_text);
  expect(api.advice).not.toHaveBeenCalled();
});

it('opens only a source-verified local draft with the exact preview fields and no second AI call', async () => {
  api.advice.mockResolvedValue({ evidence: result.feedback_text, objective: '目标：测量依据', exercise: '练习：解释采样', check: '核对：展示原始日志' });
  await render();
  await click('核对 1 条依据');
  await click('核对原始反馈');
  await click('生成针对本轮反馈的学习建议');
  await waitFor('练习：解释采样');
  const assertFields = () => {
    const field = (label: string) => Array.from(document.querySelectorAll('p')).find(p => p.querySelector('strong')?.textContent === label + '：')?.textContent;
    expect(field('目标')).toBe('目标：目标：测量依据');
    expect(field('练习题')).toBe('练习题：练习：解释采样');
    expect(field('自我核对')).toBe('自我核对：核对：展示原始日志');
  };
  assertFields();
  expect(document.querySelector('#feedback-practice-answer')).toBeNull();
  expect(button('生成针对本轮反馈的学习建议')).toBeUndefined();
  await click('按此建议开始练习草稿');
  await waitFor('专项练习草稿（尚未保存）');
  assertFields();
  expect(api.results).toHaveBeenCalledTimes(2);
  expect(api.histories).toHaveBeenCalledTimes(1);
  expect(api.advice).toHaveBeenCalledTimes(1);
  expect(document.querySelector('#feedback-practice-answer')).not.toBeNull();
  await click('返回复盘依据');
  expect(document.querySelector('#feedback-practice-answer')).toBeNull();
});

it('does not open a draft when the selected original feedback has been changed', async () => {
  api.advice.mockResolvedValue({ evidence: result.feedback_text, objective: '目标', exercise: '原题目', check: '原核对' });
  await render();
  await click('核对 1 条依据');
  await click('核对原始反馈');
  await click('生成针对本轮反馈的学习建议');
  api.results.mockResolvedValue([{ ...result, feedback_text: '新反馈' }]);
  await click('按此建议开始练习草稿');
  await waitFor('无法确认原始反馈或工作区');
  expect(body()).not.toContain('原题目');
  expect(document.querySelector('#feedback-practice-answer')).toBeNull();
  expect(api.advice).toHaveBeenCalledTimes(1);
  expect(api.histories).not.toHaveBeenCalled();
});

it('offers a real source-reopen path instead of reposting unavailable feedback', async () => {
  api.advice.mockRejectedValue({ response: { status: 404 } });
  await render();
  await click('核对 1 条依据');
  await click('核对原始反馈');
  await click('生成针对本轮反馈的学习建议');
  await waitFor('无法确认原始反馈或工作区');
  expect(button('生成针对本轮反馈的学习建议')).toBeUndefined();
  await click('返回复盘依据');
  api.results.mockResolvedValue([]);
  await click('核对原始反馈');
  await waitFor('这条来源暂时无法核实');
  expect(api.advice).toHaveBeenCalledTimes(1);
});

it('permits an explicit retry after provider failure but refuses a handoff after scope change', async () => {
  api.advice.mockRejectedValueOnce({ response: { status: 502 } })
    .mockResolvedValueOnce({ evidence: result.feedback_text, objective: '目标', exercise: '原题目', check: '原核对' });
  await render();
  await click('核对 1 条依据');
  await click('核对原始反馈');
  await click('生成针对本轮反馈的学习建议');
  await waitFor('暂时无法生成学习建议，可主动重试。');
  expect(api.advice).toHaveBeenCalledTimes(1);
  await click('生成针对本轮反馈的学习建议');
  await waitFor('原题目');
  api.scope.mockResolvedValue('workspace-2');
  await click('按此建议开始练习草稿');
  await waitFor('无法确认原始反馈或工作区');
  expect(document.querySelector('#feedback-practice-answer')).toBeNull();
  expect(api.advice).toHaveBeenCalledTimes(2);
});
