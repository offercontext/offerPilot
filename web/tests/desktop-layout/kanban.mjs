import assert from 'node:assert/strict';
import path from 'node:path';

const boardSelector = '[data-kanban-board]';
const bodySelector = '[data-kanban-column="pending"] [data-kanban-column-body]';

async function measure(page) {
  return page.locator(boardSelector).evaluate(board => {
    const columns = [...board.children];
    const bodies = columns.map(column => column.lastElementChild);
    const cards = [...bodies[0].querySelectorAll('[aria-roledescription="draggable"]')];
    return {
      board: { width: board.clientWidth, scrollWidth: board.scrollWidth, overflowX: getComputedStyle(board).overflowX },
      pageFits: document.documentElement.scrollWidth <= innerWidth + 1,
      columns: bodies.map(body => ({ width: body.clientWidth, scrollWidth: body.scrollWidth, height: body.clientHeight, scrollHeight: body.scrollHeight })),
      cards: cards.map(card => {
        const bounds = card.getBoundingClientRect();
        const controls = [...card.querySelectorAll('.ant-select, button, [aria-label="delete"]')];
        const text = [...card.children].slice(0, 2);
        return {
          width: card.clientWidth, scrollWidth: card.scrollWidth,
          controlsFit: controls.every(control => {
            const rect = control.getBoundingClientRect();
            return rect.left >= bounds.left + 1 && rect.right <= bounds.right - 1 && rect.top >= bounds.top && rect.bottom <= bounds.bottom;
          }),
          textFits: text.every(node => {
            const range = document.createRange(); range.selectNodeContents(node);
            return [...range.getClientRects()].every(rect => rect.left >= bounds.left + 1 && rect.right <= bounds.right - 1);
          }),
        };
      }),
    };
  });
}

async function checkControls(page) {
  const first = page.locator(bodySelector).locator('[aria-roledescription="draggable"]').first();
  await first.getByTitle('查看详情', { exact: true }).click();
  const detail = page.getByRole('dialog', { name: '投递详情', exact: true });
  await detail.waitFor();
  await detail.getByRole('button', { name: 'Close', exact: true }).click();
  await detail.waitFor({ state: 'hidden' });

  // The status and delete actions now live in the card's real popup.
  const menuButton = first.getByRole('button', { name: '调整投递阶段' });
  await menuButton.click();
  const menu = page.locator('.ant-popover:visible').filter({ has: page.getByRole('combobox', { name: '调整投递阶段' }) });
  await menu.locator('.ant-select-selector').click();
  await page.locator('.ant-select-item-option:visible').filter({ hasText: '面试' }).click();
  const confirmation = page.getByRole('dialog', { name: '确认更新投递状态', exact: true });
  await confirmation.waitFor();
  await confirmation.getByRole('button', { name: /取\s*消/ }).click();
  await confirmation.waitFor({ state: 'hidden' });
  if (!(await menu.isVisible())) await menuButton.click();
  assert.equal(await menu.locator('.ant-select-selection-item').textContent(), '待投递');

  await menu.getByRole('button', { name: /删除$/ }).click();
  const deletePrompt = page.locator('.ant-popconfirm:visible');
  await deletePrompt.getByText('确定删除这条投递？', { exact: true }).waitFor();
  await deletePrompt.getByRole('button', { name: /取\s*消/ }).click();
  await deletePrompt.waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: '我的投递', exact: true }).click();
  await menu.waitFor({ state: 'hidden' });

  // The menu and modal may scroll their ancestors to focus a control. Start
  // the next gesture from an actually visible, non-button part of the card.
  await page.locator(boardSelector).evaluate(board => { board.scrollLeft = 0; });
  await page.locator(bodySelector).evaluate(body => { body.scrollTop = 0; });
  const dragSurface = first.getByText('合成岗位 12', { exact: true });
  await dragSurface.hover();
  const card = await dragSurface.boundingBox();
  const target = await page.locator('[data-kanban-column="applied"] [data-kanban-column-body]').boundingBox();
  assert.ok(card && target);
  const start = { x: card.x + card.width / 2, y: card.y + card.height / 2 };
  assert.equal(await first.evaluate((node, point) => node.contains(document.elementFromPoint(point.x, point.y)), start),
    true, 'pointer starts on the real card');
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 8, start.y, { steps: 3 });
  await first.and(page.locator('[aria-pressed="true"]')).waitFor();
  await page.mouse.move(target.x + target.width / 2, target.y + 100, { steps: 12 });
  await page.mouse.up();
  await confirmation.waitFor();
  assert.match(await confirmation.textContent(), /已投递/);
  await confirmation.getByRole('button', { name: /取\s*消/ }).click();
  await confirmation.waitFor({ state: 'hidden' });

  // Long unbroken labels remain fully available in the existing detail dialog.
  const english = page.locator(bodySelector).locator('[aria-roledescription="draggable"]').nth(1);
  await english.getByTitle('查看详情', { exact: true }).click();
  await detail.waitFor();
  assert.match(await detail.textContent(), /InternationalCompanyWithAnExtremelyLongUnbrokenEnglishNameForLayoutRegression/);
  assert.match(await detail.textContent(), /SeniorPlatformEngineerWithAnUnbrokenTitleAndAdditionalResponsibilities/);
  await detail.getByRole('button', { name: 'Close', exact: true }).click();
  await detail.waitFor({ state: 'hidden' });
}

export async function runKanbanCases(browser, output, results) {
  for (const width of [900, 1008, 1280, 1440]) {
    for (const theme of ['dark', 'light']) {
      for (const count of [0, 12]) {
        const name = `${width}x689-kanban-${count}-${theme}`;
        const page = await browser.newPage({ viewport: { width, height: 689 }, colorScheme: theme });
        page.setDefaultTimeout(15_000);
        const requests = [];
        await page.route('**/api/**', async route => {
          requests.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
          await route.fulfill({ status: 403, contentType: 'application/json', body: '{}' });
        });
        let geometry;
        let stage = 'load';
        try {
          await page.goto(`http://127.0.0.1:5174/tests/desktop-layout/kanban.html?theme=${theme}&count=${count}`);
          if (count === 0) {
            await page.getByText('还没有投递记录', { exact: true }).waitFor();
            assert.equal(await page.locator(boardSelector).count(), 0, 'do not render an unusable empty board');
            await page.getByRole('button', { name: '添加第一条投递', exact: true }).click();
            const create = page.getByRole('dialog', { name: '新建投递', exact: true });
            await create.waitFor();
            await create.getByRole('button', { name: 'Close', exact: true }).click();
            await create.waitFor({ state: 'hidden' });
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
            assert.deepEqual(requests, [], 'opening and cancelling first application must not write');
            await page.screenshot({ path: path.join(output, `${name}.png`), animations: 'disabled' });
            results.push({ name, status: 'passed' });
            continue;
          }
          await page.locator(`${boardSelector} > div`).nth(5).waitFor({ state: 'attached' });
          await page.screenshot({ path: path.join(output, `${name}.png`), animations: 'disabled' });
          stage = 'layout';
          geometry = await measure(page);
          assert.equal(geometry.pageFits, true, 'only the board, not the page, may scroll sideways');
          assert.equal(geometry.board.overflowX, 'auto', 'preserve horizontal access to all six status columns');
          assert.equal(geometry.columns.length, 6, 'keep all six status columns available');
          const needsSideScroll = geometry.board.scrollWidth > geometry.board.width;
          if (width <= 1008) assert.equal(needsSideScroll, true, 'compact desktop must exercise board scrolling');
          for (const column of geometry.columns) assert.ok(column.scrollWidth <= column.width + 1, 'columns must not have an inner horizontal scrollbar');
          assert.equal(geometry.cards.length, count);
          for (const card of geometry.cards) {
            assert.ok(card.scrollWidth <= card.width + 1, 'card content must fit without hiding overflow');
            assert.equal(card.controlsFit, true, 'status, detail and delete controls must remain inside each card');
            assert.equal(card.textFits, true, 'Chinese and unbroken English labels must wrap inside each card');
          }
          if (count) {
            assert.ok(geometry.columns[0].scrollHeight > geometry.columns[0].height, '12 cards must exercise vertical scrolling');
            stage = 'controls-and-drag';
            await checkControls(page);
            stage = 'last-card';
            const last = page.locator(bodySelector).locator('[aria-roledescription="draggable"]').last();
            await last.getByTitle('查看详情', { exact: true }).click();
            await page.getByRole('dialog', { name: '投递详情', exact: true }).waitFor();
            await page.getByRole('dialog', { name: '投递详情', exact: true }).getByRole('button', { name: 'Close', exact: true }).click();
            await page.getByRole('dialog', { name: '投递详情', exact: true }).waitFor({ state: 'hidden' });
            assert.ok(await page.locator(bodySelector).evaluate(node => node.scrollTop > 0), 'vertical scroll must reach the last card');
            await page.screenshot({ path: path.join(output, `${name}-last-card.png`), animations: 'disabled' });
          }
          stage = 'board-scroll';
          if (needsSideScroll) {
            await page.locator(boardSelector).hover({ position: { x: 20, y: 20 } });
            await page.mouse.wheel(1600, 0);
            await page.waitForFunction(selector => document.querySelector(selector).scrollLeft > 0, boardSelector);
            await page.screenshot({ path: path.join(output, `${name}-right.png`), animations: 'disabled' });
          } else {
            assert.equal(await page.locator(boardSelector).evaluate(board => {
              const r = board.getBoundingClientRect();
              return [...board.children].every(column => {
                const c = column.getBoundingClientRect();
                return c.left >= r.left - 1 && c.right <= r.right + 1;
              });
            }), true, 'all six columns must fit when the board does not scroll');
          }
          assert.deepEqual(requests, [], 'cancelled controls and drag must not call the backend');
          results.push({ name, status: 'passed', geometry });
        } catch (error) {
          await page.screenshot({ path: path.join(output, `${name}-failed.png`), animations: 'disabled' });
          results.push({ name, status: 'failed', stage, error: String(error), geometry });
        } finally { await page.close(); }
      }
    }
  }
}
