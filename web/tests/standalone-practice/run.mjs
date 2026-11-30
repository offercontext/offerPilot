import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const out = path.resolve(process.argv[2] || 'artifacts/standalone-practice-browser');
const data = await mkdtemp(path.join(tmpdir(), 'standalone-practice-synthetic-'));
const audit = path.join(data, 'model-audit');
const python = process.env.PYTHON || path.join(repo, '.venv/bin/python');
const port = 18778;
const origin = 'http://127.0.0.1:' + port;
const api = '/api/standalone-practice/idempotency-retry';
const token = 'fixture-practice-only';
const lessonUrl = origin + '/?view=interview&standalone-practice=idempotency-retry';
const headers = { 'X-OfferPilot-Token': token };
const report = { commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(),
  assertions: [], pageErrors: [], externalRequests: [], httpActions: [], failures: [] };
const check = (name, condition) => { assert.ok(condition, name); report.assertions.push(name); };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
await mkdir(out, { recursive: true });
let server, browser, page;
async function current() {
  const response = await fetch(origin + api, { headers });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return (await response.json()).attempt;
}
async function until(predicate) {
  for (let i = 0; i < 200; i++) {
    if (await predicate()) return;
    await sleep(100);
  }
  throw new Error('Timed out waiting for synthetic app');
}
try {
  server = spawn(python, ['web/tests/standalone-practice/serve.py', data, String(port), audit],
    { cwd: repo, env: { ...process.env, PYTHONPATH: 'src:.' }, stdio: ['ignore', 'inherit', 'inherit'] });
  let spawnError;
  server.on('error', (e) => { spawnError = e; });
  await until(async () => {
    if (spawnError || server.exitCode !== null) throw spawnError || new Error('App exited ' + server.exitCode);
    try { return (await fetch(origin + '/api/health')).ok; } catch { return false; }
  });
  check('authentication is required for reads and writes',
    (await fetch(origin + api)).status === 401 &&
    (await fetch(origin + api, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'start', idempotency_key: 'browser-denied-start' }) })).status === 401);
  check('same-origin API rejects a foreign origin', (await fetch(origin + api,
    { headers: { ...headers, Origin: 'https://example.test' } })).status === 403);
  check('new workspace is empty', await current() === null);
  browser = await chromium.launch({ headless: true, args: ['--disable-background-networking'] });
  report.browser = browser.version();
  const context = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  await context.addInitScript((t) => localStorage.setItem('offerpilot.auth_token', t), token);
  let drop = false, lost, replay;
  const quickWrites = [];
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin && url.pathname.startsWith('/api/interview-practice-cases') &&
        ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method())) quickWrites.push(url.pathname);
    if (url.origin !== origin) {
      report.externalRequests.push(url.origin);
      await route.abort();
    } else if (url.pathname === api && request.method() === 'POST') {
      const action = request.postDataJSON();
      report.httpActions.push(action.action);
      if (drop && action.action === 'choose') {
        drop = false;
        const result = await route.fetch();
        lost = { action, result: await result.json() };
        await route.abort('failed');
      } else if (lost?.action.idempotency_key === action.idempotency_key) {
        const result = await route.fetch();
        replay = { same: JSON.stringify(action) === JSON.stringify(lost.action), data: await result.json() };
        await route.fulfill({ response: result });
      } else {
        await route.continue();
      }
    } else {
      await route.continue();
    }
  });
  page = await context.newPage();
  const other = await context.newPage();
  for (const tab of [page, other]) tab.on('pageerror', (err) => report.pageErrors.push(String(err)));
  const btn = (tab, name) => tab.getByRole('button', { name, exact: true });
  const area = (tab) => tab.getByTestId('standalone-practice');
  await page.goto(origin + '/?view=interview');
  await btn(page, '打开专项学习').click();
  await area(page).getByRole('heading', { name: '先做一个小实验' }).waitFor();
  check('source link is pinned to a commit; visiting the lesson does not create a record',
    /\/blob\/[0-9a-f]{40}\/docs\/learn\/examples\/README\.md$/.test(
      await area(page).getByRole('link', { name: '阅读固定版本的实验原文（中文）' }).getAttribute('href'))
    && await current() === null && report.httpActions.length === 0);
  await btn(page, '开始专项练习').click();
  await area(page).getByRole('textbox').waitFor();
  check('start shows the prompt only', await area(page).getByRole('radio').count() === 0);
  await btn(page, '回看示范').click();
  await area(page).getByRole('heading', { name: '先做一个小实验' }).waitFor();
  check('explicit pre-answer review records only the review flag', (await current()).reviewed_before_answer);
  await btn(page, '收起示范').click();
  const text = '  我还不确定\n先核对原业务结果。  ';
  await area(page).getByRole('textbox').fill(text);
  await btn(page, '保存首答并查看选项').click();
  await area(page).getByRole('group', { name: '选择一个方案' }).waitFor();
  const saved = await current();
  check('first answer stored verbatim and no choice defaults', saved.answer === text
    && saved.phase === 'choice' && saved.outcome === undefined
    && await btn(page, '确认选择并查看说明').isDisabled());
  await page.reload();
  await area(page).getByTestId('standalone-first-answer').waitFor();
  check('refresh reopens same activity without a write', report.httpActions.length === 3
    && await area(page).getByTestId('standalone-first-answer').textContent() === text);

  await other.goto(origin + '/?view=settings');
  const language = other.getByRole('combobox', { name: '界面语言' });
  await language.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " ant-select ")][1]')
    .locator('.ant-select-selector').click();
  const listId = await language.getAttribute('aria-controls');
  assert.ok(listId);
  await other.locator('.ant-select-dropdown:visible').filter({
    has: other.locator(`[id=${JSON.stringify(listId)}]`),
  }).getByText('English', { exact: true }).click();
  await area(page).getByRole('radio', { name: 'I am not sure yet' }).waitFor();
  check('using Settings in the other tab translates fixed options, never the original',
    await area(page).getByTestId('standalone-first-answer').textContent() === text
    && report.httpActions.length === 3);

  await area(page).getByRole('radio', { name: 'I am not sure yet' }).check();
  check('selecting an option without confirmation does not submit',
    report.httpActions.length === 3 && (await current()).phase === 'choice');
  drop = true;
  await btn(page, 'Confirm your choice and see the explanation').click();
  await btn(page, 'Recover the same save').waitFor();
  check('dropped response really committed the exact explicit choice for attempt A',
    lost?.result?.attempt?.outcome === 'abstain' && (await current()).attempt_id === saved.attempt_id);
  await other.goto(lessonUrl);
  await area(other).getByRole('heading', { name: 'You chose not to make a judgment yet' }).waitFor();
  check('feedback describes the chosen option without grading original text',
    (await area(other).textContent()).includes('Your original answer was not graded'));
  await other.screenshot({ path: path.join(out, 'english-feedback.png'), fullPage: true });

  await btn(other, 'Try the same question again').click();
  await area(other).getByRole('textbox').waitFor();
  const b = await current();
  check('explicit same-question retest has a different identity', b.attempt_id !== saved.attempt_id
    && b.identity.join('/') === saved.identity.join('/') && b.phase === 'prompt');
  await btn(page, 'Recover the same save').click();
  await area(page).getByRole('textbox').waitFor();
  check('replayed A readback loads B with no extra write or old original text',
    replay?.same && replay.data.replayed && replay.data.is_current === false
    && await area(page).getByTestId('standalone-first-answer').count() === 0
    && (await current()).attempt_id === b.attempt_id
    && report.httpActions.join(',') === 'start,review_lesson,save_answer,choose,retest,choose');
  await page.screenshot({ path: path.join(out, 'retest-prompt.png'), fullPage: true });

  const finish = async (tab, answer, option) => {
    await area(tab).getByRole('textbox').fill(answer);
    await btn(tab, 'Save your answer and show choices').click();
    await area(tab).getByRole('radio', { name: option }).waitFor();
    assert.equal(await area(tab).getByTestId('standalone-comparison').count(), 0);
    await area(tab).getByRole('radio', { name: option }).check();
    await btn(tab, 'Confirm your choice and see the explanation').click();
    await area(tab).getByRole('heading', { name: 'The selected option follows this question’s rule' }).waitFor();
  };
  const previousText = '  先找原记录 / verify the existing record.\n\n最后再决定。';
  await finish(page, previousText, /business facts/);
  await btn(page, 'Try a different scenario').click();
  await area(page).getByRole('textbox').waitFor();
  const c = await current();
  check('explicit scenario switch presents a different question without the prior answer or choices',
    c.identity[3] === 'retry_timeout.v1' && c.attempt_id !== b.attempt_id && c.phase === 'prompt'
    && await area(page).getByRole('radio').count() === 0
    && await area(page).getByTestId('standalone-first-answer').count() === 0);
  await page.reload();
  await area(page).getByRole('textbox').waitFor();
  check('refresh retains the new scenario', (await current()).attempt_id === c.attempt_id);
  const retainedText = '  查原回执 / check the original key.\nrequest-' + 'a'.repeat(280) + '  ';
  await finish(page, retainedText, /Look up the receipt for the original key/);
  check('contrast uses its own rule, preserves the first answer, and does not offer a fake fresh scenario',
    (await current()).answer === retainedText && (await current()).outcome === 'supported'
    && await btn(page, 'Try a different scenario').count() === 0);
  const comparison = area(page).getByTestId('standalone-comparison');
  const oldAnswer = comparison.getByRole('region', { name: 'Previous scenario: receipt expired' });
  const newAnswer = comparison.getByRole('region', { name: 'Current scenario: receipt retained' });
  check('comparison shows exactly one copy of each original under its scenario and keeps earlier practice separate',
    await oldAnswer.getByTestId('standalone-previous-answer').textContent() === previousText
    && await newAnswer.getByTestId('standalone-first-answer').textContent() === retainedText
    && await area(page).getByTestId('standalone-first-answer').count() === 1
    && !(await oldAnswer.textContent()).includes('我还不确定'));
  await page.setViewportSize({ width: 1000, height: 820 });
  check('mixed bilingual multiline answers with long request IDs wrap at narrowed desktop width',
    await comparison.evaluate((el) => el.scrollWidth <= el.clientWidth + 1
      && [...el.querySelectorAll('p')].every((p) => p.scrollWidth <= p.clientWidth + 1)));
  await page.evaluate(() => localStorage.setItem('offerpilot.locale', 'zh-CN'));
  await page.reload();
  await comparison.getByRole('heading', { name: '对照两次首答' }).waitFor();
  check('reload and locale change keep both originals unchanged and do not save again',
    await comparison.getByTestId('standalone-previous-answer').textContent() === previousText
    && await comparison.getByTestId('standalone-first-answer').textContent() === retainedText);
  await page.screenshot({ path: path.join(out, 'contrast-feedback.png'), fullPage: true });
  await page.setViewportSize({ width: 1360, height: 1000 });

  report.database = JSON.parse(execFileSync(python, ['-c', `
import json, sqlite3, sys
c = sqlite3.connect(sys.argv[1])
tables = ('applications', 'application_events', 'resumes', 'mock_interview_attempts',
          'interview_practice_cases', 'adaptive_practice_plans',
          'standalone_practice_attempts', 'standalone_practice_receipts')
print(json.dumps({table: c.execute('SELECT count(*) FROM ' + table).fetchone()[0] for table in tables}))
`, path.join(data, 'data.db')], { encoding: 'utf8' }));
  check('three attempts and exactly ten committed receipts; no unrelated business data',
    Object.entries(report.database).every(([key, value]) => value === (
      key.endsWith('practice_attempts') ? 3 : key.endsWith('practice_receipts') ? 10 : 0)));
  check('no model call for direct standalone practice', await readFile(audit).then(() => false, (err) => err.code === 'ENOENT'));

  await writeFile(path.join(data, 'enable-quick-mock-fixture'), '');
  const resume = await fetch(origin + '/api/resumes', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: '专项往返验收简历', text: 'Python FastAPI 接口自动化测试' }),
  });
  assert.equal(resume.status, 201);
  await page.evaluate(() => localStorage.setItem('offerpilot.locale', 'zh-CN'));
  await page.goto(origin + '/?view=interview');
  await btn(page, '快速模拟').click();
  const quick = page.getByTestId('quick-practice-panel');
  await quick.getByRole('textbox', { name: '岗位名称' }).fill('合成测试开发工程师');
  await quick.getByRole('textbox', { name: '粘贴 JD' }).fill('负责 Python 服务与接口自动化测试，验证服务稳定性。');
  await quick.getByRole('checkbox', { name: '已核对，本次按此岗位资料练习' }).check();
  const resumeSelect = quick.getByRole('combobox');
  await resumeSelect.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " ant-select ")][1]')
    .locator('.ant-select-selector').click();
  const resumeListId = await resumeSelect.getAttribute('aria-controls');
  assert.ok(resumeListId);
  await page.locator('.ant-select-dropdown:visible').filter({
    has: page.locator(`[id=${JSON.stringify(resumeListId)}]`),
  }).getByText(/^专项往返验收简历/).click();
  await btn(page, '进入快速练习').click();
  const studio = page.getByTestId('interview-studio');
  const studioAnswer = studio.getByRole('textbox', { name: '回答', exact: true });
  const original = '我会先拆解接口，再用指标验证稳定性。';
  await studioAnswer.fill(original);
  // Ant Design's Send icon participates in the button's accessible name.
  await studio.getByRole('button', { name: /确认并提交回答$/ }).click();
  await studio.getByText('你如何验证稳定性？', { exact: true }).waitFor();
  await btn(page, '结束并生成复盘').click();
  const feedback = studio.getByRole('region', { name: '复盘建议' });
  await feedback.getByText('回答有清晰的拆解顺序。', { exact: true }).waitFor();
  const beforeQuickWrites = [...quickWrites];
  const beforeModelCalls = await readFile(audit, 'utf8');
  const beforePracticeWrites = [...report.httpActions];
  assert.equal(beforeQuickWrites.length, 5);
  assert.equal(beforeModelCalls, 'initial\nfollow-up\nfeedback\n');
  const exactFeedback = await feedback.textContent();
  for (const method of ['lesson button', 'browser Back']) {
    await btn(page, '继续专项学习').click();
    await area(page).getByTestId('standalone-first-answer').waitFor();
    assert.equal(await studio.isVisible(), false);
    if (method === 'lesson button') await btn(page, '返回面试练习').click();
    else await page.goBack();
    await feedback.waitFor();
    check(method + ' restores the same debrief and confirmed answer, without a write or model call',
      await feedback.textContent() === exactFeedback &&
      await studio.getByText(original, { exact: true }).isVisible() &&
      await feedback.evaluate((element) => document.activeElement === element) &&
      JSON.stringify(quickWrites) === JSON.stringify(beforeQuickWrites) &&
      JSON.stringify(report.httpActions) === JSON.stringify(beforePracticeWrites) &&
      await readFile(audit, 'utf8') === beforeModelCalls);
  }
  report.quickMockWrites = quickWrites;
  report.quickMockModelCalls = beforeModelCalls.trim().split('\n');
  await page.screenshot({ path: path.join(out, 'quick-mock-debrief-return.png'), fullPage: true });
  check('no browser errors or outbound requests', !report.pageErrors.length && !report.externalRequests.length);
} catch (error) {
  report.failures.push(error.stack || String(error));
  await page?.screenshot({ path: path.join(out, 'failure.png'), fullPage: true }).catch(() => undefined);
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    const exited = new Promise((resolve) => server.once('exit', resolve));
    server.kill();
    await Promise.race([exited, sleep(5000)]);
  }
  await rm(data, { force: true, recursive: true });
  report.passed = !report.failures.length;
  await writeFile(path.join(out, 'result.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.passed) process.exitCode = 1;
}
