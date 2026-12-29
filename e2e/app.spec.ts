import { expect, test, type Page } from '@playwright/test';

let failedResponses: string[];
let consoleErrors: string[];
let offOriginRequests: string[];

test.beforeEach(({ page, baseURL }) => {
	const origin = new URL(baseURL ?? '').origin + '/';
	failedResponses = [];
	consoleErrors = [];
	offOriginRequests = [];
	page.on('response', (response) => {
		if (response.status() >= 400) failedResponses.push(`${response.status()} ${response.url()}`);
	});
	page.on('console', (message) => {
		if (message.type() === 'error') consoleErrors.push(message.text());
	});
	page.on('request', (request) => {
		if (!request.url().startsWith(origin)) offOriginRequests.push(request.url());
	});
});

test.afterEach(() => {
	expect(failedResponses).toEqual([]);
	expect(consoleErrors).toEqual([]);
	expect(offOriginRequests).toEqual([]);
});

// The form is marked ready once the page is interactive; typing before that would be lost.
async function ask(page: Page, question: string) {
	await page.locator('form[data-ready]').waitFor();
	const box = page.getByRole('textbox', { name: 'Your question' });
	await box.fill(question);
	await box.press('Enter');
}

test('answers an arithmetic question step by step', async ({ page }) => {
	await page.goto('./');
	await ask(page, 'What is 12 * (3 + 4)?');
	await expect(page.getByRole('status')).toContainText('Run finished.');
	const items = page.getByRole('list', { name: 'Agent steps' }).getByRole('listitem');
	await expect(items).toHaveCount(2);
	await expect(items.nth(0)).toContainText('calculator');
	await expect(items.nth(0)).toContainText('12 * (3 + 4)');
	await expect(items.nth(0)).toContainText('84');
	await expect(items.nth(1)).toContainText('Answer');
	await expect(items.nth(1)).toContainText('84');
	await expect(page.locator('main')).toContainText('Stopped: the agent gave an answer.');
	await expect(page.locator('main')).toContainText('rule-based policy, not a language model');
});

test('says when the step limit stopped the run', async ({ page }) => {
	await page.goto('./');
	await ask(page, 'What is 1+1, 2+2, 3+3, 4+4, 5+5, 6+6 and 7+7?');
	const list = page.getByRole('list', { name: 'Agent steps' });
	await expect(list.getByRole('listitem')).toHaveCount(6);
	const sentence = 'Stopped: reached the step limit of 6 steps.';
	await expect(page.getByRole('status')).toContainText(sentence);
	// The sentence right after the list, apart from the status region.
	await expect(list.locator('xpath=following-sibling::p[1]')).toContainText(sentence);
});

test('shows a failed tool call as an error step and carries on', async ({ page }) => {
	await page.goto('./');
	await ask(page, 'What is 5 / 0?');
	const items = page.getByRole('list', { name: 'Agent steps' }).getByRole('listitem');
	await expect(items.nth(0)).toContainText('Error');
	await expect(items.nth(0)).toContainText('division by zero');
	await expect(items.nth(1)).toContainText('I could not work that out');
	await expect(page.locator('main')).toContainText('Stopped: the agent gave an answer.');
});

test('shows the passages retrieved for a document question', async ({ page }) => {
	await page.goto('./');
	await ask(page, 'How long can I borrow a DVD?');
	await expect(page.getByRole('status')).toContainText('Run finished.');
	const steps = page.getByRole('list', { name: 'Agent steps' }).locator('> li');
	await expect(steps).toHaveCount(2);
	await expect(steps.nth(0)).toContainText('search_docs');
	await expect(steps.nth(0)).toContainText('Passages retrieved');
	const passages = steps.nth(0).getByRole('listitem');
	await expect(passages).toHaveCount(3);
	await expect(passages.nth(0)).toContainText('doc-02');
	await expect(passages.nth(0)).toContainText('score');
	await expect(steps.nth(1)).toContainText('7 days');
	await expect(steps.nth(1)).toContainText('doc-02');
});

test('validates tool arguments before running a tool', async ({ page }) => {
	await page.goto('./');
	const steps = page.getByRole('list', { name: 'Agent steps' }).locator('> li');
	await ask(page, 'How many days from 2026-01-01 to 2026-03-01?');
	await expect(page.getByRole('status')).toContainText('Run finished.');
	await expect(steps.nth(0)).toContainText('date_math');
	await expect(steps.nth(0)).toContainText('59');
	await expect(steps.nth(1)).toContainText('59 days');

	await ask(page, 'How many days from 2026-02-30 to 2026-03-05?');
	await expect(steps.nth(0)).toContainText('Error');
	await expect(steps.nth(0)).toContainText('invalid arguments');
	await expect(steps.nth(0)).toContainText('not a real calendar date');
	await expect(steps.nth(1)).toContainText('I could not work that out');
	await expect(page.locator('main')).toContainText('Stopped: the agent gave an answer.');
});

test('gives the same trace for the same question', async ({ page }) => {
	const list = page.getByRole('list', { name: 'Agent steps' });
	const trace = async () => {
		await ask(page, 'What is 12 * (3 + 4)?');
		await expect(page.getByRole('status')).toContainText('Run finished.');
		return list.innerText();
	};
	await page.goto('./');
	const first = await trace();
	await page.reload();
	expect(await trace()).toBe(first);
	expect(first).toContain('84');
});

test('works with the keyboard alone and keeps focus', async ({ page }) => {
	await page.goto('./');
	await page.locator('form[data-ready]').waitFor();
	const status = page.getByRole('status');
	await page.keyboard.press('Tab');
	await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(page.getByRole('link', { name: 'Ask', exact: true })).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(page.getByRole('link', { name: 'Evaluation', exact: true })).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(page.getByRole('textbox', { name: 'Your question' })).toBeFocused();
	await page.keyboard.type('What is 1+1, 2+2 and 3+3?');
	await page.keyboard.press('Tab');
	const button = page.getByRole('button', { name: 'Ask', exact: true });
	await expect(button).toBeFocused();
	const outline = await button.evaluate((element) => {
		const style = getComputedStyle(element);
		return { style: style.outlineStyle, width: parseFloat(style.outlineWidth) };
	});
	expect(outline.style).not.toBe('none');
	expect(outline.width).toBeGreaterThanOrEqual(2);

	await page.keyboard.press('Enter');
	await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeFocused();
	await expect(status).toContainText('Step 1: calculator');
	await expect(status).toContainText('Run finished.');
	await expect(button).toBeFocused();
	await expect(status).toContainText('Stopped: the agent gave an answer.');
});

test('cancels a run in progress', async ({ page }) => {
	await page.goto('./');
	const status = page.getByRole('status');
	await ask(page, 'What is 1+1, 2+2 and 3+3?');
	await page.getByRole('button', { name: 'Stop', exact: true }).click();
	await expect(status).toContainText('Stopped: cancelled.');
	const items = page.getByRole('list', { name: 'Agent steps' }).getByRole('listitem');
	expect(await items.count()).toBeLessThan(4);

	await ask(page, 'What is 2 + 2?');
	await expect(status).toContainText('Run finished. Stopped: the agent gave an answer.');
	await expect(items.last()).toContainText('2 + 2 = 4');
});

test('fills the question from an example without starting a run', async ({ page }) => {
	await page.goto('./');
	await page.locator('form[data-ready]').waitFor();
	await page.getByRole('button', { name: 'How long can I borrow a DVD?' }).click();
	await expect(page.getByRole('textbox', { name: 'Your question' })).toHaveValue(
		'How long can I borrow a DVD?'
	);
	await expect(page.getByRole('status')).toBeEmpty();
});

test('has one status region', async ({ page }) => {
	await page.goto('./');
	await ask(page, 'What is 5 / 0?');
	const main = page.locator('main#main');
	await expect(main.getByRole('status')).toContainText('Run finished.');
	await expect(main.locator('[role="status"]')).toHaveCount(1);
	await expect(main.locator('[role="alert"]')).toHaveCount(0);
	await expect(main.locator('[aria-live]')).toHaveCount(0);
	await expect(main.getByRole('list', { name: 'Agent steps' })).toHaveCount(1);
	await expect(main.locator('[role="status"] ol, [role="status"] li')).toHaveCount(0);
});

test('loads under the base path', async ({ page }) => {
	const response = await page.goto('./');
	expect(response?.status()).toBe(200);
	expect(page.url()).toMatch(/\/agentbench\/$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('agentbench');
	await expect(page.locator('meta[http-equiv="content-security-policy"]')).toHaveAttribute(
		'content',
		/connect-src 'self'/
	);
});

test('runs the suite and shows the pass rate', async ({ page }) => {
	await page.goto('./eval');
	await page.locator('button[data-ready]').waitFor();
	await page.getByRole('button', { name: 'Run suite', exact: true }).click();
	await expect(page.getByRole('status')).toContainText('Suite finished');
	const main = page.locator('main');
	await expect(main).toContainText(/Pass rate: \d+ of 30/);
	await expect(main).toContainText(/Tool-call accuracy: \d+ of 30/);
	await expect(main).toContainText(/Retrieval hit rate: \d+ of 14/);
	const rows = page.getByRole('table', { name: 'Results for each case' }).locator('tbody tr');
	await expect(rows).toHaveCount(30);
	// The built-in model really fails some cases, and the page says so.
	expect(await rows.getByRole('cell', { name: 'Fail', exact: true }).count()).toBeGreaterThan(0);
	expect(await rows.getByRole('cell', { name: 'Pass', exact: true }).count()).toBeGreaterThan(0);
});

test('defines each score one click away', async ({ page }) => {
	await page.goto('./eval');
	await page.locator('button[data-ready]').waitFor();
	await expect(page.getByText('in any order')).toBeHidden();
	await page.getByText('How scoring works').click();
	await expect(page.getByText('in any order')).toBeVisible();
	await expect(page.getByText('last number')).toBeVisible();
});

test('keeps focus and one status region during a suite run', async ({ page }) => {
	await page.goto('./eval');
	await page.locator('button[data-ready]').waitFor();
	const button = page.getByRole('button', { name: 'Run suite', exact: true });
	await button.focus();
	await page.keyboard.press('Enter');
	const main = page.locator('main#main');
	await expect(main.getByRole('status')).toContainText('Suite finished');
	await expect(button).toBeFocused();
	await expect(main.locator('[role="status"]')).toHaveCount(1);
	await expect(main.locator('[role="alert"]')).toHaveCount(0);
	await expect(main.locator('[aria-live]')).toHaveCount(0);
	await expect(main.locator('[role="status"] table')).toHaveCount(0);
});

test('moves between the Ask and Evaluation pages', async ({ page }) => {
	await page.goto('./');
	await page.locator('form[data-ready]').waitFor();
	await page.getByRole('link', { name: 'Evaluation', exact: true }).click();
	await expect(page).toHaveURL(/\/agentbench\/eval$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Evaluation suite');
	await page.getByRole('link', { name: 'Ask', exact: true }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('agentbench');
});
