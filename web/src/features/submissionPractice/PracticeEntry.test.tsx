// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LOCALE_STORAGE_KEY, setLocale } from '@/i18n';
import type { ApplicationSubmissionSnapshot } from '@/types/applicationOutcome';
import { getApplicationCreationScope } from '@/services/applications';
import PracticeEntry from './PracticeEntry';
import InterviewPracticeHome from '@/components/InterviewPracticeHome';

vi.mock('@/services/applications', () => ({ getApplicationCreationScope: vi.fn(async () => 'synthetic-workspace') }));
vi.mock('@/services/adaptiveInterviewPractice', () => ({ listAdaptivePracticePlans: vi.fn(async () => []) }));

const snapshot = {
  workspaceScope: 'synthetic-workspace',
  id: 11, application_id: 12, jd_version_id: 17, resume_id: 21, jd_version_number: 1,
  jd_snapshot: '管理销售渠道。熟悉 Redis。',
  resume_snapshot: {
    projects: [{ name: '投递版项目', highlights: ['使用 Redis 降低延迟至 90ms。', '走访客户并收集意见'] }],
    raw_text: '不可用于练习', contact: { name: '私人姓名' },
  }, note: '不可引用的笔记', material_snapshot: { messages: [{ body: '不应带入的草稿' }] },
} as unknown as ApplicationSubmissionSnapshot;
let root: Root;
const write = vi.fn();
const network = vi.fn();
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(getApplicationCreationScope).mockResolvedValue('synthetic-workspace');
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addListener: vi.fn(), removeListener: vi.fn() });
  const getStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(node => getStyle(node));
  vi.stubGlobal('fetch', network);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  Reflect.deleteProperty(navigator, 'clipboard');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const body = () => document.body.textContent!;
function render(row = snapshot) {
  act(() => root.render(<PracticeEntry key={row.id} row={row} />));
}
const button = (name: string) => Array.from(document.querySelectorAll('button')).find(node => node.textContent?.trim() === name);
async function click(name: string) {
  expect(button(name), name).toBeDefined();
  await act(async () => button(name)!.click());
}
function input(text: string) {
  const element = document.querySelector('textarea')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(element, text);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('runs a five-question exchange entirely in memory and replays from the selected answer only after confirmation', async () => {
  render();
  await click('用投递版练习');
  expect(body()).toContain('投递版项目');
  expect(body()).not.toMatch(/不可用于|私人姓名|草稿|不可引用/);
  await click('开始追问');
  expect(button('回答并继续')!.disabled).toBe(true);
  input('我们组优化了查询');
  await click('回答并继续');
  expect(body()).toContain('团队成果拆开');
  input('我把延迟降到了 70ms');
  await click('回答并继续');
  expect(body()).toContain('口径分别是什么');
  await click('跳过这题');
  expect(body()).toContain('缓存集中失效');
  await click('跳过这题');
  expect(body()).toContain('这份岗位要求「熟悉 Redis」');
  input('我会重新做压力测试');
  await click('查看练习复盘');
  expect(body()).toContain('数字口径待核对');
  expect(write).not.toHaveBeenCalled();
  await click('复制本次复盘');
  expect(write.mock.calls[0][0]).toContain('我把延迟降到了 70ms');
  expect(write.mock.calls[0][0]).not.toMatch(/不可用于|私人姓名|不应带入|不可引用/);
  act(() => { document.querySelector<HTMLElement>('details summary')!.click(); });
  await click('从这题重练');
  await click('确认重练');
  expect(document.querySelector('textarea')!.value).toBe('我们组优化了查询');
  expect(body()).not.toContain('我把延迟降到了 70ms');
  expect(network).not.toHaveBeenCalled();
  expect(JSON.stringify(localStorage) + JSON.stringify(sessionStorage)).not.toContain('我们组');
});

it('asks about integration validation and failure handling from a frozen colleague-owned component', async () => {
  render({ ...snapshot, jd_snapshot: '熟悉 Redis', resume_snapshot: {
    projects: [{ name: '合成项目', highlights: ['我负责接入同事用 Redis 开发的组件'] }],
  } });
  await click('用投递版练习');
  if (button('开始追问')!.disabled) {
    const requirement = document.querySelectorAll('select')[1];
    act(() => { requirement.selectedIndex = 1; requirement.dispatchEvent(new Event('change', { bubbles: true })); });
  }
  await click('开始追问');
  input('我负责调用对方提供的接口');
  await click('回答并继续');
  expect(body()).toContain('核对接口契约和交付结果');
  input('我用回归日志核对响应');
  await click('回答并继续');
  input('我保留原接口方案');
  await click('回答并继续');
  expect(body()).toContain('哪些信息需要向组件维护者核实');
  expect(body()).not.toContain('缓存集中失效');
  await click('跳过这题');
  input('我会重新验证接口');
  await click('查看练习复盘');
  expect(body()).toContain('练习复盘');
  expect(network).not.toHaveBeenCalled();
});

it('requires a job clause for an unrelated example, protects replies on close and clears them across archives', async () => {
  render();
  await click('用投递版练习');
  const topic = document.querySelector('select')!;
  act(() => {
    topic.selectedIndex = 1;
    topic.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(button('开始追问')!.disabled).toBe(true);
  const requirement = document.querySelectorAll('select')[1];
  act(() => {
    requirement.selectedIndex = 1;
    requirement.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click('开始追问');
  input('只属于第一份档案');
  await act(async () => document.querySelector<HTMLButtonElement>('.ant-modal-close')!.click());
  expect(body()).toContain('结束这次练习');
  await click('继续练习');
  expect(document.querySelector('textarea')!.value).toBe('只属于第一份档案');
  render({ ...snapshot, id: 28, jd_snapshot: '另一份 JD' });
  expect(document.querySelector('textarea')).toBeNull();
  await click('用投递版练习');
  expect(body()).toContain('另一份 JD');
  expect(body()).not.toContain('只属于第一份档案');
});

it('does not let missing frozen evidence fall back to a current version', () => {
  render({ ...snapshot, jd_snapshot: ' ' });
  expect(button('用投递版练习')).toBeUndefined();
  render({ ...snapshot, resume_snapshot: { skills: ['Redis'], raw_text: '项目经历' } });
  expect(button('用投递版练习')).toBeUndefined();
  expect(body()).toContain('缺少可追问的项目或工作经历');
});


it('saves exactly the confirmed answer and resumes a new scenario from independent practice after remount', async () => {
  render();
  await click('用投递版练习');
  await click('开始追问');
  input('原答：我们组优化了查询');
  await click('回答并继续');
  input('另一题的答案：延迟 70ms');
  await click('回答并继续');
  for (let i = 0; i < 3; i++) await click('跳过这题');
  expect(body()).toContain('练习复盘');
  expect(localStorage.length).toBe(0);
  const answered = Array.from(document.querySelectorAll('details')).filter(node => node.querySelector('button'));
  await act(async () => { answered[0].open = true; });
  const selected = Array.from(answered[0].querySelectorAll('button')).find(el => el.textContent === '留作下次复测');
  expect(selected).toBeDefined();
  await act(async () => selected!.click());
  expect(body()).toContain('把这题留作下次复测？');
  expect(body()).toContain('工作区备份不包含这项复测。');
  expect(localStorage.length).toBe(0);
  try {
    await act(async () => setLocale('en-US'));
    expect(body()).toContain('Workspace backups do not include this retest.');
  } finally {
    await act(async () => setLocale('zh-CN'));
    localStorage.removeItem(LOCALE_STORAGE_KEY);
  }
  expect(localStorage.length).toBe(0);
  await click('保存这一题');
  expect(body()).toContain('已保存。可在「自主练习」中继续。');
  expect(JSON.stringify(localStorage)).toContain('原答：我们组优化了查询');
  expect(JSON.stringify(localStorage)).not.toMatch(/另一题的答案|私人姓名|不可用于练习|草稿|不可引用/);

  await act(async () => root.unmount());
  document.body.replaceChildren();
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<InterviewPracticeHome />));
  await click('打开复测');
  expect(body()).toContain('先独立回答');
  expect(body()).not.toContain('原答：我们组优化了查询');
  expect(body()).not.toContain('使用 Redis 降低延迟');
  expect(body()).toContain('虚构情境');
  expect(body()).not.toContain('选一个下次要补的点');
  expect(button('复制下次练习动作')).toBeUndefined();
  input('新答：我负责记录基线，每天核对一轮');
  await click('保存复测并对照');
  expect(body()).toContain('上次原答');
  expect(body()).toContain('原答：我们组优化了查询');
  expect(body()).toContain('新答：我负责记录基线，每天核对一轮');
  expect(body()).toContain('选一个下次要补的点');
  expect(button('复制下次练习动作')!.disabled).toBe(true);
  const saved = localStorage.getItem('offerpilot.retest.v1.synthetic-workspace');
  const choice = document.querySelector<HTMLInputElement>('fieldset input[type=radio]')!;
  await act(async () => choice.click());
  expect(body()).toContain('个人交付物');
  expect(write).not.toHaveBeenCalled();
  await click('复制下次练习动作');
  expect(write).toHaveBeenCalledTimes(1);
  expect(write.mock.calls[0][0]).toContain('个人交付物');
  expect(write.mock.calls[0][0]).not.toMatch(/原答|订单|Redis|档案 #|新答/);
  expect(body()).toContain('已复制练习动作。');
  const other = document.querySelectorAll<HTMLInputElement>('fieldset input[type=radio]')[1];
  await act(async () => other.click());
  expect(body()).not.toContain('已复制练习动作。');
  write.mockRejectedValueOnce(new Error('clipboard denied'));
  await click('复制下次练习动作');
  expect(body()).toContain('未能复制。可以重试');
  expect(other.checked).toBe(true);
  try {
    await act(async () => setLocale('en-US'));
    expect(body()).toContain('Choose one thing to work on next');
    await click('Copy next practice step');
    expect(write.mock.calls[2][0]).toContain('team result');
    expect(body()).toContain('Practice step copied.');
  } finally {
    await act(async () => setLocale('zh-CN'));
    localStorage.removeItem(LOCALE_STORAGE_KEY);
  }
  expect(localStorage.getItem('offerpilot.retest.v1.synthetic-workspace')).toBe(saved);
  expect(network).not.toHaveBeenCalled();
});


it.each(['before selection', 'after selection'])('does not rebind an open workspace A review to B when scope changes %s', async timing => {
  render();
  await click('用投递版练习');
  await click('开始追问');
  input('仅工作区 A 的虚构回答');
  await click('回答并继续');
  for (let i = 0; i < 4; i++) await click('跳过这题');
  if (timing === 'before selection') vi.mocked(getApplicationCreationScope).mockResolvedValue('unrelated-workspace');
  await click('留作下次复测');
  if (timing === 'after selection') vi.mocked(getApplicationCreationScope).mockResolvedValue('unrelated-workspace');
  await click('保存这一题');
  expect(localStorage.getItem('offerpilot.retest.v1.unrelated-workspace')).toBeNull();
  expect(localStorage.getItem('offerpilot.retest.v1.synthetic-workspace')).toBeNull();
  expect(body()).toContain('仅工作区 A 的虚构回答');
  expect(body()).toContain('无法确认原工作区，未保存。');
  expect(body()).not.toContain('已保存。可在「自主练习」中继续。');
});

it.each([
  ['我不确定是否保留了基线。我会查相同流量在发布前后的日志。', '哪一步是自己参与的', '有待核实'],
  ['我用发布前 120ms 作基线，发布后是 90ms，看了两周日志。', '当时还有哪条路可走', '提及验证线索'],
])('keeps the same archived measurement prompt through save and reopening: %s', async (answer, followUp, signal) => {
  act(() => root.render(<PracticeEntry row={snapshot} objective="verify_impact" />));
  await click('用投递版练习');
  await click('开始追问');
  const question = document.querySelector('h3[aria-live="polite"]')!.textContent;
  input(answer);
  await click('回答并继续');
  expect(body()).toContain(followUp);
  for (let i = 0; i < 4; i++) await click('跳过这题');
  expect(body()).toContain(signal);
  expect(body()).not.toContain('数字口径待核对');
  const first = [...document.querySelectorAll('details')].find(node => node.textContent?.includes(answer))!;
  await act(async () => { first.open = true; });
  await click('留作下次复测');
  expect(body()).toContain('说明指标和验证方法');
  expect(localStorage.length).toBe(0);
  await click('保存这一题');
  expect(JSON.parse(localStorage.getItem('offerpilot.retest.v1.synthetic-workspace')!)).toMatchObject({
    archive: snapshot.id, focus: 'measurement', question, first: answer,
  });
  await act(async () => root.unmount());
  document.body.replaceChildren();
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<InterviewPracticeHome />));
  await click('打开复测');
  expect(body()).toContain('选基线');
  expect(body()).not.toContain(answer);
  expect(network).not.toHaveBeenCalled();
});

// A target is not an observation even when the user reports a matching number.
it.each(['95ms', '90ms'])('keeps an archived target as measurement practice: %s', async (measured) => {
  const line = '使用 Redis 改造缓存，上线后目标 P95 为90ms。';
  const row = { ...snapshot, resume_snapshot: { projects: [{ name: '合成项目', highlights: [line] }] } };
  act(() => root.render(<PracticeEntry row={row} objective="verify_impact" />));
  await click('用投递版练习');
  await click('开始追问');
  expect(body()).toContain(line.replace(/[。.]$/, ''));
  const answer = `我核对了日志，同一口径上线后 P95 实测为 ${measured}。`;
  input(answer);
  await click('回答并继续');
  expect(body()).toContain('目标和实际结果');
  for (let i = 0; i < 4; i++) await click('跳过这题');
  expect(body()).toContain('有待核实');
  expect(body()).not.toContain('数字口径待核对');
  const first = [...document.querySelectorAll('details')].find(node => node.textContent?.includes(answer))!;
  await act(async () => { first.open = true; });
  await click('留作下次复测');
  expect(body()).toContain('说明指标和验证方法');
  expect(localStorage.length).toBe(0);
  expect(network).not.toHaveBeenCalled();
});

// Answer the clarification too: skipping it cannot catch a fallback to the
// generic unit-only numeric comparison on subsequent turns.
it.each([undefined, 'verify_impact'] as const)('never reconciles a target as an observation across turns: %s', async (objective) => {
  const line = '使用 Redis 改造缓存，上线后目标 P95 为90ms。';
  const row = { ...snapshot, resume_snapshot: { projects: [{ name: '合成项目', highlights: [line] }] } };
  act(() => root.render(<PracticeEntry row={row} objective={objective} />));
  await click('用投递版练习');
  await click('开始追问');
  const answer = '我核对了日志，同一口径上线后 P95 实测为95ms。';
  input(answer);
  await click('回答并继续');
  expect(document.querySelector('h3[aria-live="polite"]')!.textContent).toContain('目标和实际结果');
  const clarification = '目标是90ms；同一口径上线后日志实测为95ms。';
  input(clarification);
  await click('回答并继续');
  const third = document.querySelector('h3[aria-live="polite"]')!.textContent;
  expect(third).not.toContain('投递版写的是');
  expect(third).not.toContain('目标和实际结果'); // don't repeat the same clarification indefinitely
  for (let i = 0; i < 3; i++) await click('跳过这题');
  expect(body()).not.toContain('数字口径待核对');
  const second = [...document.querySelectorAll('details')].find(node => node.textContent?.includes(clarification))!;
  expect(second.textContent).toContain(clarification);
  await act(async () => { second.open = true; });
  await click('留作下次复测');
  expect(body()).toContain('说明指标和验证方法');
  expect(localStorage.length).toBe(0);
  expect(network).not.toHaveBeenCalled();
});
