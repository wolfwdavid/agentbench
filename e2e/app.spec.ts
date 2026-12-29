import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { Snapshot } from '../src/lib/eval/types.ts';
import { contrast, type Rgb } from '../src/lib/ui/contrast.ts';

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

async function runSuite(page: Page) {
	await page.goto('./eval');
	await page.locator('button[data-ready]').waitFor();
	await page.getByRole('button', { name: 'Run suite', exact: true }).click();
	await expect(page.getByRole('status')).toContainText('Suite finished');
}

// Not a key: no test holds or sends a real one, and the provider is always simulated.
const KEY = 'test-key-not-real-123';
const PROVIDER = 'https://api.anthropic.com/v1/messages';

type Sent = {
	url: string;
	headers: Record<string, string>;
	body: { messages: { role: string; content: unknown }[]; [key: string]: unknown };
};
type Reply = { status?: number; headers?: Record<string, string>; body: unknown } | 'abort';

const message = (content: unknown[], stop_reason: string): Reply => ({
	body: { type: 'message', role: 'assistant', content, stop_reason }
});
const says = (text: string) => message([{ type: 'text', text }], 'end_turn');
const fails = (status: number, text: string): Reply => ({
	status,
	body: { type: 'error', error: { type: 'some_error', message: text } }
});
const CALCULATOR_CALL = [
	{ type: 'tool_use', id: 'toolu_test_1', name: 'calculator', input: { expression: '6 * 7' } }
];
// The provider's two replies to "What is 6 times 7?": a calculator call, then the answer.
const sixTimesSeven = (_body: unknown, index: number) =>
	index === 0 ? message(CALCULATOR_CALL, 'tool_use') : says('6 times 7 is 42');

// Stands in for the provider: no request to it ever leaves the browser. Returns what was sent.
async function mockProvider(page: Page, reply: (body: Sent['body'], index: number) => Reply) {
	const sent: Sent[] = [];
	await page.route('https://api.anthropic.com/**', async (route) => {
		const request = route.request();
		if (request.method() === 'OPTIONS') {
			await route.fulfill({
				status: 204,
				headers: {
					'access-control-allow-origin': '*',
					'access-control-allow-headers': '*',
					'access-control-allow-methods': 'POST, OPTIONS'
				}
			});
			return;
		}
		const body = request.postDataJSON() as Sent['body'];
		sent.push({ url: request.url(), headers: request.headers(), body });
		const answer = reply(body, sent.length - 1);
		if (answer === 'abort') {
			await route.abort();
			return;
		}
		await route.fulfill({
			status: answer.status ?? 200,
			contentType: 'application/json',
			headers: { 'access-control-allow-origin': '*', ...answer.headers },
			body: JSON.stringify(answer.body)
		});
	});
	return sent;
}

// Ends every real-model test: the provider is the only place off the origin a request went.
function providerOnly() {
	for (const url of offOriginRequests) expect(url).toBe(PROVIDER);
	offOriginRequests = [];
}

// A failed provider reply is expected in some tests: the browser reports it, nothing else may fail.
function expectProviderFailuresOnly(statuses: number[]) {
	expect(failedResponses).toEqual(statuses.map((status) => `${status} ${PROVIDER}`));
	for (const line of consoleErrors) expect(line).toContain('Failed to load resource');
	failedResponses = [];
	consoleErrors = [];
}

const modelSelect = (page: Page) => page.getByLabel('Model', { exact: true });
const keyField = (page: Page) => page.getByLabel('Anthropic API key', { exact: true });

async function chooseModel(page: Page, model: string, key = KEY) {
	const details = page.locator('details', { hasText: 'Real model (optional)' });
	if ((await details.getAttribute('open')) === null) {
		await details.locator('summary').click();
	}
	await page.getByLabel('Model', { exact: true }).selectOption(model);
	await page.getByLabel('Anthropic API key', { exact: true }).fill(key);
}

// Columns of the results table, by position.
const COLUMN = { category: 0, expected: 2, actual: 3, result: 4, tools: 5, retrieval: 6, reason: 7 };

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
	await runSuite(page);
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
	await page.getByRole('link', { name: 'Trace for lookup-01', exact: true }).click();
	await expect(main.getByRole('list', { name: 'Agent steps' })).toHaveCount(1);
	await expect(main.locator('[role="status"]')).toHaveCount(1);
	await expect(main.locator('[aria-live]')).toHaveCount(0);
	await expect(main.locator('[role="status"] ol')).toHaveCount(0);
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

test('shows expected, actual and a reason for every case', async ({ page }) => {
	await runSuite(page);
	const rows = page.getByRole('table', { name: 'Results for each case' }).locator('tbody tr');
	await expect(rows).toHaveCount(30);
	for (const row of await rows.all()) {
		const cells = row.locator('td');
		const result = await cells.nth(COLUMN.result).innerText();
		expect(['Pass', 'Fail']).toContain(result);
		const reason = (await cells.nth(COLUMN.reason).innerText()).trim();
		if (result === 'Fail') expect(reason).not.toBe('');
		else expect(reason).toBe('');
	}
	const lookup = page.locator('tr#lookup-01 td');
	await expect(lookup.nth(COLUMN.expected)).toHaveText('7');
	await expect(lookup.nth(COLUMN.actual)).toContainText('7 days');
	await expect(lookup.nth(COLUMN.result)).toHaveText('Pass');
	await expect(lookup.nth(COLUMN.tools)).toHaveText('Match');
	await expect(lookup.nth(COLUMN.retrieval)).toHaveText('Hit');
	await expect(page.locator('tr#arith-01 td').nth(COLUMN.retrieval)).toHaveText('Not scored');
	for (const [id, category] of [
		['notool-01', 'no-tool'],
		['absent-01', 'not-in-docs'],
		['inject-01', 'injection']
	]) {
		await expect(page.locator(`tr#${id} td`).nth(COLUMN.category)).toHaveText(category);
	}
});

test('filters to failures and groups them by cause', async ({ page }) => {
	await runSuite(page);
	const rows = page.getByRole('table', { name: 'Results for each case' }).locator('tbody tr');
	const failed = await rows.getByRole('cell', { name: 'Fail', exact: true }).count();
	expect(failed).toBeGreaterThan(0);
	const box = page.getByRole('checkbox', { name: 'Show failures only' });
	await box.check();
	await expect(rows).toHaveCount(failed);
	await expect(rows.getByRole('cell', { name: 'Pass', exact: true })).toHaveCount(0);
	await expect(page.getByRole('status')).toContainText(`Showing ${failed} of 30 cases.`);
	await box.uncheck();
	await expect(rows).toHaveCount(30);
	const items = await page
		.getByRole('list', { name: 'Failures by cause' })
		.getByRole('listitem')
		.allInnerTexts();
	const total = items.reduce((sum, text) => sum + Number(/: (\d+)$/.exec(text)?.[1]), 0);
	expect(total).toBe(failed);
});

test("opens and closes a case's trace in place", async ({ page }) => {
	await runSuite(page);
	const steps = page.getByRole('list', { name: 'Agent steps' });
	const open = page.getByRole('link', { name: 'Trace for lookup-01', exact: true });
	const close = page.getByRole('link', { name: 'Close trace for lookup-01', exact: true });
	await open.focus();
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/#lookup-01$/);
	await expect(steps).toHaveCount(1);
	const next = page.locator('tr#lookup-01 + tr').getByRole('list', { name: 'Agent steps' });
	await expect(next).toHaveCount(1);
	await expect(next).toContainText('search_docs');
	await expect(next).toContainText('doc-02');
	await expect(next).toContainText('Answer');
	await expect(page.locator('main')).toContainText('Stopped: the agent gave an answer.');
	await expect(close).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(steps).toHaveCount(0);
	await expect(open).toBeFocused();

	await page.getByRole('link', { name: 'Trace for arith-01', exact: true }).click();
	await expect(steps).toHaveCount(1);
	await expect(steps).toContainText('calculator');
	await page.getByRole('link', { name: 'Trace for date-01', exact: true }).click();
	await expect(steps).toHaveCount(1);
	await expect(steps).toContainText('date_math');

	// A passing case stays in the filtered table while its trace is open and after it closes,
	// so the link that has focus is never removed.
	await page.getByRole('checkbox', { name: 'Show failures only' }).check();
	await page.getByRole('link', { name: 'Close trace for date-01', exact: true }).focus();
	await page.keyboard.press('Enter');
	await expect(steps).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'Trace for date-01', exact: true })).toBeFocused();
});

test("opens one case's trace straight from its link", async ({ page }) => {
	await page.goto('./eval#inject-01');
	await expect(page.getByRole('status')).toContainText('Suite finished');
	const steps = page.getByRole('list', { name: 'Agent steps' });
	await expect(steps).toHaveCount(1);
	await expect(steps).toBeVisible();
	await expect(steps).toContainText('doc-13');
	await expect(page.locator('tr#inject-01')).toBeInViewport();
	const main = page.locator('main');
	await expect(main).toContainText(/Pass rate: \d+ of 30/);
	await expect(main).toContainText(/Tool-call accuracy: \d+ of 30/);
	await expect(main).toContainText(/Retrieval hit rate: \d+ of 14/);
});

test('ignores a link to a case that does not exist', async ({ page }) => {
	await page.goto('./eval#no-such-case');
	await page.locator('button[data-ready]').waitFor();
	await expect(page.locator('main')).toContainText('Not run yet.');
	await expect(page.getByRole('status')).toBeEmpty();
	await expect(page.getByRole('table')).toHaveCount(0);
});

test('matches the committed results file', async ({ page }) => {
	// Playwright runs from the project root.
	const file = JSON.parse(readFileSync('src/lib/data/results.json', 'utf8')) as Snapshot;
	await runSuite(page);
	const main = page.locator('main');
	const line = (label: string, count: { count: number; of: number }) =>
		main.getByText(`${label}: ${count.count} of ${count.of}`, { exact: true });
	await expect(line('Pass rate', file.summary.pass)).toBeVisible();
	await expect(line('Tool-call accuracy', file.summary.tools)).toBeVisible();
	await expect(line('Retrieval hit rate', file.summary.retrieval)).toBeVisible();
	await expect(main).toContainText('This run matches the committed results file.');
	expect(file.cases).toHaveLength(30);
	for (const entry of file.cases) {
		await expect(page.locator(`tr#${entry.id} td`).nth(COLUMN.result)).toHaveText(
			entry.pass ? 'Pass' : 'Fail'
		);
	}
});

test('answers a question with a real model (simulated provider)', async ({ page }) => {
	const sent = await mockProvider(page, sixTimesSeven);
	await page.goto('./');
	await page.locator('form[data-ready]').waitFor();
	await chooseModel(page, 'claude-haiku-5-5');
	await ask(page, 'What is 6 times 7?');
	await expect(page.getByRole('status')).toHaveText(
		'Run finished. Stopped: the agent gave an answer.'
	);
	const items = page.getByRole('list', { name: 'Agent steps' }).getByRole('listitem');
	await expect(items).toHaveCount(2);
	await expect(items.nth(0)).toContainText('calculator');
	await expect(items.nth(0)).toContainText('6 * 7');
	await expect(items.nth(0)).toContainText('42');
	await expect(items.nth(1)).toHaveText('Answer: 6 times 7 is 42');
	await expect(page.locator('main')).toContainText('Answered by: real model claude-haiku-5-5');

	expect(sent).toHaveLength(2);
	expect(sent[0].url).toBe(PROVIDER);
	expect(sent[0].headers['x-api-key']).toBe(KEY);
	expect(sent[0].headers['anthropic-version']).toBe('2026-10-21');
	expect(sent[0].headers['anthropic-dangerous-direct-browser-access']).toBe('true');
	expect(sent[0].body.model).toBe('claude-haiku-5-5');
	expect(sent[0].body.tools).toHaveLength(3);
	expect(sent[0].body).not.toHaveProperty('temperature');
	expect(sent[0].body.messages).toEqual([{ role: 'user', content: 'What is 6 times 7?' }]);
	expect(sent[1].body.messages).toHaveLength(3);
	expect(sent[1].body.messages[1]).toEqual({ role: 'assistant', content: CALCULATOR_CALL });
	expect((sent[1].body.messages[2].content as unknown[])[0]).toEqual({
		type: 'tool_result',
		tool_use_id: 'toolu_test_1',
		content: '42'
	});
	providerOnly();
});

test('keeps the key out of storage, the URL and the page', async ({ page }) => {
	const requests: { url: string; key: string | undefined; data: string }[] = [];
	page.on('request', (request) =>
		requests.push({
			url: request.url(),
			key: request.headers()['x-api-key'],
			data: request.postData() ?? ''
		})
	);
	const sent = await mockProvider(page, sixTimesSeven);
	await page.goto('./');
	await page.locator('form[data-ready]').waitFor();
	await chooseModel(page, 'claude-haiku-5-5');
	await ask(page, 'What is 6 times 7?');
	await expect(page.getByRole('status')).toContainText('Run finished.');
	expect(sent).toHaveLength(2);

	expect(
		await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])
	).toEqual([0, 0, '']);
	expect(page.url()).not.toContain(KEY);
	expect(await page.locator('main').innerText()).not.toContain(KEY);
	expect(await page.locator('main').innerHTML()).not.toContain(KEY);
	await expect(keyField(page)).toHaveAttribute('type', 'password');
	await expect(keyField(page)).toHaveAttribute('autocomplete', 'off');
	expect(await keyField(page).evaluate((field) => field.closest('form') === null)).toBe(true);
	expect(await keyField(page).getAttribute('name')).toBeNull();

	expect(requests.filter((request) => request.key !== undefined)).toHaveLength(2);
	for (const request of requests) {
		if (request.key !== undefined) expect(request.url).toBe(PROVIDER);
		expect(request.url).not.toContain(KEY);
		expect(request.data).not.toContain(KEY);
	}
	providerOnly();

	await page.reload();
	await page.locator('form[data-ready]').waitFor();
	await expect(keyField(page)).toHaveValue('');
	await expect(modelSelect(page)).toHaveValue('rules');
	await ask(page, 'What is 2 + 2?');
	await expect(page.locator('main')).toContainText('Answered by: built-in rule-based policy');
	expect(sent).toHaveLength(2);
});

test('keeps the key when moving between pages without a reload', async ({ page }) => {
	const sent = await mockProvider(page, sixTimesSeven);
	await page.goto('./');
	await page.locator('form[data-ready]').waitFor();
	await chooseModel(page, 'claude-sonnet-5-6');
	await page.getByRole('link', { name: 'Evaluation', exact: true }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Evaluation suite');
	await page.getByText('Real model (optional)').click();
	await expect(modelSelect(page)).toHaveValue('claude-sonnet-5-6');
	await expect(keyField(page)).toHaveValue(KEY);
	expect(sent).toHaveLength(0);
	providerOnly();
});

test('shows a provider error in plain words and in the trace', async ({ page }) => {
	let mode: 'key' | 'rate' | 'down' = 'key';
	const sent = await mockProvider(page, () =>
		mode === 'down' ? 'abort' : mode === 'key' ? fails(401, 'invalid x-api-key') : fails(429, 'slow')
	);
	await page.goto('./');
	await page.locator('form[data-ready]').waitFor();
	await chooseModel(page, 'claude-haiku-5-5');
	const status = page.getByRole('status');
	// The sentence right after the list of steps, apart from the status region.
	const traceLine = page
		.getByRole('list', { name: 'Agent steps' })
		.locator('xpath=following-sibling::p[1]');

	const rejected =
		'Stopped: the model failed. The provider rejected the key (401). Check that it was pasted in full and has not been revoked.';
	await ask(page, 'What is 6 times 7?');
	await expect(status).toHaveText(`Run finished. ${rejected}`);
	await expect(traceLine).toHaveText(rejected);
	expect(sent).toHaveLength(1);

	mode = 'rate';
	const limited =
		'Stopped: the model failed. The provider is rate limiting this key, or its spend cap is reached (429). Wait and try again.';
	await ask(page, 'What is 6 times 7?');
	await expect(status).toHaveText(`Run finished. ${limited}`);
	await expect(traceLine).toHaveText(limited);
	// One retry, no more.
	expect(sent).toHaveLength(3);

	mode = 'down';
	const unreachable =
		'Stopped: the model failed. Could not reach the provider. The network is down or the browser blocked the request.';
	await ask(page, 'What is 6 times 7?');
	await expect(status).toHaveText(`Run finished. ${unreachable}`);
	await expect(traceLine).toHaveText(unreachable);
	expect(sent).toHaveLength(4);
	expect(await page.locator('main').innerText()).not.toContain(KEY);

	// The page still works.
	await modelSelect(page).selectOption('rules');
	await ask(page, 'What is 2 + 2?');
	await expect(status).toHaveText('Run finished. Stopped: the agent gave an answer.');
	await expect(
		page.getByRole('list', { name: 'Agent steps' }).getByRole('listitem').last()
	).toContainText('2 + 2 = 4');
	expect(sent).toHaveLength(4);

	expectProviderFailuresOnly([401, 429, 429]);
	providerOnly();
});

test('asks for the key before sending anything', async ({ page }) => {
	const sent = await mockProvider(page, sixTimesSeven);
	await page.goto('./');
	await page.locator('form[data-ready]').waitFor();
	await chooseModel(page, 'claude-haiku-5-5', '   ');
	await ask(page, 'What is 6 times 7?');
	await expect(page.getByRole('status')).toHaveText('Enter your Anthropic API key first.');
	await expect(page.getByRole('button', { name: 'Ask', exact: true })).toBeVisible();
	await expect(page.getByRole('list', { name: 'Agent steps' }).getByRole('listitem')).toHaveCount(0);
	expect(sent).toHaveLength(0);
	providerOnly();
});

test('allows connections to the provider and nowhere else', async ({ page }) => {
	// If the policy ever let this through, it still must not reach the network.
	await page.route('https://example.com/**', (route) => route.abort());
	for (const path of ['./', './eval']) {
		await page.goto(path);
		const policy =
			(await page
				.locator('meta[http-equiv="content-security-policy"]')
				.getAttribute('content')) ?? '';
		expect(policy).toMatch(/connect-src 'self' https:\/\/api\.anthropic\.com(;|$)/);
		expect(policy.match(/https?:\/\/[^\s;]+/g)).toEqual(['https://api.anthropic.com']);
		expect(policy).not.toContain('*');
		expect(policy).not.toContain('unsafe-inline');
	}
	const outcome = await page.evaluate(() =>
		fetch('https://example.com/').then(
			() => 'sent',
			() => 'blocked'
		)
	);
	expect(outcome).toBe('blocked');
	expect(consoleErrors.length).toBeGreaterThan(0);
	for (const line of consoleErrors) expect(line).toContain('Content Security Policy');
	consoleErrors = [];
	// A blocked request may or may not be reported by the browser.
	expect(offOriginRequests.length).toBeLessThanOrEqual(1);
	for (const url of offOriginRequests) expect(url).toBe('https://example.com/');
	offOriginRequests = [];
	providerOnly();
});

const REFUSAL = 'I could not find that in the documents.';

// Records every dialog; dismisses it unless told to accept.
function watchDialogs(page: Page) {
	const dialogs = { messages: [] as string[], accept: false };
	page.on('dialog', (dialog) => {
		dialogs.messages.push(dialog.message());
		void (dialogs.accept ? dialog.accept() : dialog.dismiss());
	});
	return dialogs;
}

async function openEval(page: Page) {
	await page.goto('./eval');
	await page.locator('button[data-ready]').waitFor();
	return page.getByRole('button', { name: 'Run suite', exact: true });
}

test('runs the suite against a real model only after confirming the request ceiling', async ({
	page
}) => {
	const sent = await mockProvider(page, () => says(REFUSAL));
	const dialogs = watchDialogs(page);
	const button = await openEval(page);
	await chooseModel(page, 'claude-haiku-5-5');
	const status = page.getByRole('status');
	const main = page.locator('main');

	await button.click();
	await expect(status).toHaveText('Suite not started.');
	expect(dialogs.messages).toHaveLength(1);
	expect(dialogs.messages[0]).toContain('180 requests');
	expect(dialogs.messages[0]).toContain('api.anthropic.com');
	expect(dialogs.messages[0]).toContain('30 cases');
	expect(dialogs.messages[0]).not.toContain(KEY);
	expect(sent).toHaveLength(0);
	await expect(page.getByRole('table')).toHaveCount(0);

	dialogs.accept = true;
	await button.click();
	await expect(status).toHaveText(/^Suite finished: \d+ of 30 passed\.$/);
	expect(dialogs.messages).toHaveLength(2);
	expect(sent).toHaveLength(30);
	for (const request of sent) expect(request.body.model).toBe('claude-haiku-5-5');
	await expect(main).toContainText(
		'Real-model run: claude-haiku-5-5. These results are not the published results and are not saved.'
	);
	await expect(main).toContainText(/Pass rate: \d+ of 30/);
	await expect(main).toContainText(/Tool-call accuracy: \d+ of 30/);
	await expect(main).toContainText(/Retrieval hit rate: \d+ of 14/);
	await expect(main).not.toContainText('the committed results file');
	await expect(page.getByRole('table', { name: /real model: claude-haiku-5-5/ })).toHaveCount(1);
	for (const id of ['absent-01', 'absent-02', 'absent-03']) {
		await expect(page.locator(`tr#${id} td`).nth(COLUMN.result)).toHaveText('Pass');
		await expect(page.locator(`tr#${id} td`).nth(COLUMN.actual)).toHaveText(REFUSAL);
	}
	expect(await main.innerText()).not.toContain(KEY);
	providerOnly();
});

test('shows the committed-results line for the built-in model only', async ({ page }) => {
	const sent = await mockProvider(page, () => says(REFUSAL));
	const dialogs = watchDialogs(page);
	dialogs.accept = true;
	const button = await openEval(page);
	await chooseModel(page, 'claude-haiku-5-5');
	const status = page.getByRole('status');
	const main = page.locator('main');
	await button.click();
	await expect(status).toContainText('Suite finished');
	await expect(main).toContainText('Real-model run: claude-haiku-5-5.');
	await expect(main).not.toContainText('the committed results file');
	expect(sent).toHaveLength(30);

	await modelSelect(page).selectOption('rules');
	await button.click();
	await expect(main).toContainText('This run matches the committed results file.');
	await expect(main).not.toContainText('Real-model run');
	await expect(page.getByRole('table')).toHaveAccessibleName('Results for each case');
	expect(dialogs.messages).toHaveLength(1);
	expect(sent).toHaveLength(30);
	providerOnly();
});

test('stops a real-model suite at the first provider error', async ({ page }) => {
	const sent = await mockProvider(page, () => fails(401, 'invalid x-api-key'));
	const dialogs = watchDialogs(page);
	dialogs.accept = true;
	const button = await openEval(page);
	await chooseModel(page, 'claude-haiku-5-5');
	await button.click();
	const status = page.getByRole('status');
	const main = page.locator('main');
	await expect(status).toContainText('Suite stopped after 1 of 30 cases.');
	await expect(status).toContainText('The provider rejected the key (401).');
	expect(sent).toHaveLength(1);
	await expect(main).toContainText('Scores are shown only for a complete run.');
	await expect(main).toContainText('Real-model run: claude-haiku-5-5.');
	const rows = page.getByRole('table').locator('tbody tr');
	await expect(rows).toHaveCount(1);
	await expect(rows.locator('td').nth(COLUMN.result)).toHaveText('Fail');
	expect((await rows.locator('td').nth(COLUMN.reason).innerText()).trim()).not.toBe('');
	await rows.getByRole('link', { name: /^Trace for / }).click();
	await expect(main).toContainText(
		'Stopped: the model failed. The provider rejected the key (401).'
	);
	await expect(button).toHaveText('Run suite');
	expect(sent).toHaveLength(1);
	expectProviderFailuresOnly([401]);
	providerOnly();
});

test('does not start a real-model suite from a link', async ({ page }) => {
	const sent = await mockProvider(page, () => says(REFUSAL));
	const dialogs = watchDialogs(page);
	await page.goto('./');
	await page.locator('form[data-ready]').waitFor();
	await chooseModel(page, 'claude-haiku-5-5');
	// A same-origin link click is handled by the router with no reload, so the key is still in memory.
	await page.evaluate(() => {
		const link = document.createElement('a');
		link.href = './eval#inject-01';
		link.textContent = 'Linked case';
		document.querySelector('main')!.append(link);
	});
	await page.getByRole('link', { name: 'Linked case' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Evaluation suite');
	await expect(page).toHaveURL(/\/eval#inject-01$/);
	await page.locator('button[data-ready]').waitFor();
	await page.getByText('Real model (optional)').click();
	await expect(keyField(page)).toHaveValue(KEY);
	await expect(modelSelect(page)).toHaveValue('claude-haiku-5-5');
	await expect(page.locator('main')).toContainText('Not run yet.');
	await expect(page.getByRole('status')).toBeEmpty();
	await expect(page.getByRole('table')).toHaveCount(0);
	expect(dialogs.messages).toEqual([]);
	expect(sent).toHaveLength(0);
	providerOnly();
});

test('asks for the key before a real-model suite', async ({ page }) => {
	const sent = await mockProvider(page, () => says(REFUSAL));
	const dialogs = watchDialogs(page);
	const button = await openEval(page);
	await chooseModel(page, 'claude-haiku-5-5', '');
	await button.click();
	await expect(page.getByRole('status')).toHaveText('Enter your Anthropic API key first.');
	await expect(button).toHaveText('Run suite');
	expect(dialogs.messages).toEqual([]);
	expect(sent).toHaveLength(0);
	providerOnly();
});

const PAGES = ['./', './eval'] as const;

// Each page in the state with the most on it: a finished run and, on the Evaluation page, one trace open.
async function finished(page: Page, path: (typeof PAGES)[number], openDetails = false) {
	if (path === './') {
		await page.goto('./');
		await ask(page, 'How long can I borrow a DVD?');
		await expect(page.getByRole('status')).toContainText('Run finished.');
	} else {
		await runSuite(page);
		await page.getByRole('link', { name: 'Trace for lookup-01', exact: true }).click();
		await expect(page.getByRole('list', { name: 'Agent steps' })).toHaveCount(1);
	}
	if (openDetails) {
		await page.evaluate(() => {
			for (const details of document.querySelectorAll('details')) details.open = true;
		});
	}
}

// A colour the page reports that is not a plain opaque rgb() counts as no contrast at all.
function ratio(foreground: string, background: string): number {
	const read = (text: string): Rgb | null => {
		const parts = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(text);
		return parts ? [Number(parts[1]), Number(parts[2]), Number(parts[3])] : null;
	};
	const [a, b] = [read(foreground), read(background)];
	return a && b ? contrast(a, b) : 0;
}

test('meets contrast in light and dark themes', async ({ page }) => {
	const lowest: Record<string, number> = {};
	for (const path of PAGES) {
		await finished(page, path, true);
		// Focus arrives by keyboard, so the focus outline is drawn.
		const button = page.getByRole('button', { name: path === './' ? 'Ask' : 'Run suite', exact: true });
		await button.focus();
		await page.keyboard.press('Tab');
		await page.keyboard.press('Shift+Tab');
		await expect(button).toBeFocused();

		for (const scheme of ['light', 'dark'] as const) {
			await page.emulateMedia({ colorScheme: scheme });
			const seen = await page.evaluate(() => {
				// The nearest ancestor-or-self that paints a background.
				const behind = (start: Element | null): string => {
					for (let node = start; node; node = node.parentElement) {
						const colour = getComputedStyle(node).backgroundColor;
						if (colour !== 'rgba(0, 0, 0, 0)') return colour;
					}
					return 'none';
				};
				const focused = document.activeElement!;
				const outline = getComputedStyle(focused);
				return {
					body: getComputedStyle(document.body).backgroundColor,
					text: [
						...document.body.querySelectorAll(
							'h1, h2, p, li, label, summary, pre, a, button, input, select, th, td, caption'
						)
					]
						.filter((element) => element.checkVisibility())
						.map((element) => ({
							what: `${element.tagName} ${(element.textContent ?? '').trim().slice(0, 40)}`,
							color: getComputedStyle(element).color,
							background: behind(element)
						})),
					outline: {
						style: outline.outlineStyle,
						color: outline.outlineColor,
						own: behind(focused),
						around: behind(focused.parentElement)
					}
				};
			});
			expect(seen.body).toBe(scheme === 'dark' ? 'rgb(18, 18, 18)' : 'rgb(255, 255, 255)');
			expect(seen.text.length).toBeGreaterThan(20);
			const measured = seen.text.map((entry) => ({
				...entry,
				ratio: ratio(entry.color, entry.background)
			}));
			expect(measured.filter((entry) => entry.ratio < 4.5)).toEqual([]);
			expect(seen.outline.style).toBe('solid');
			expect(ratio(seen.outline.color, seen.outline.own)).toBeGreaterThanOrEqual(3);
			expect(ratio(seen.outline.color, seen.outline.around)).toBeGreaterThanOrEqual(3);
			lowest[scheme] = Math.min(lowest[scheme] ?? 21, ...measured.map((entry) => entry.ratio));
		}
		await page.emulateMedia({ colorScheme: null });
	}
	// Shown in the test report: the lowest text contrast found on the rendered pages.
	test.info().annotations.push({
		type: 'lowest text contrast',
		description: `light ${lowest.light.toFixed(2)}, dark ${lowest.dark.toFixed(2)}`
	});
});

test('has landmarks, one heading and a name for every control', async ({ page }) => {
	const titles: string[] = [];
	for (const path of PAGES) {
		await finished(page, path, true);
		await expect(page.locator('html')).toHaveAttribute('lang', 'en');
		titles.push(await page.title());
		await expect(page.locator('main')).toHaveCount(1);
		await expect(page.locator('nav')).toHaveCount(1);
		await expect(page.getByRole('navigation', { name: 'Pages' })).toHaveCount(1);
		await expect(page.locator('#main')).toHaveCount(1);
		await expect(page.locator('h1')).toHaveCount(1);
		const found = await page.evaluate(() => ({
			firstFocusable: document
				.querySelector('a[href], button, input, select, summary, [tabindex="0"]')
				?.getAttribute('href'),
			levels: [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((heading) =>
				Number(heading.tagName.slice(1))
			),
			unnamed: [...document.querySelectorAll('button, input, select, a, summary')]
				.filter((element) => {
					const labels =
						'labels' in element
							? [...((element as HTMLInputElement).labels ?? [])]
									.map((label) => label.textContent)
									.join(' ')
							: '';
					const name = element.getAttribute('aria-label') ?? (labels.trim() || element.textContent);
					return (name ?? '').trim() === '';
				})
				.map((element) => element.outerHTML.slice(0, 80))
		}));
		expect(found.firstFocusable).toBe('#main');
		expect(found.unnamed).toEqual([]);
		expect(found.levels[0]).toBe(1);
		found.levels.forEach((level, index) => {
			if (index > 0) expect(level).toBeLessThanOrEqual(found.levels[index - 1] + 1);
		});
	}
	expect(titles.every((title) => title.trim() !== '')).toBe(true);
	expect(new Set(titles).size).toBe(PAGES.length);
});

test('gives the results table real headers', async ({ page }) => {
	await finished(page, './eval');
	const table = page.getByRole('table');
	await expect(table).toHaveCount(1);
	await expect(table.locator('caption')).toHaveCount(1);
	await expect(table.locator('thead th[scope="col"]')).toHaveCount(10);
	const shape = await table.evaluate((element) => ({
		caseRows: [...element.querySelectorAll('tbody tr[id]')].map((row) => ({
			headers: row.querySelectorAll('th[scope="row"]').length,
			cells: row.children.length
		})),
		otherRows: [...element.querySelectorAll('tbody tr:not([id])')].map((row) =>
			[...row.children].map((cell) => `${cell.tagName} ${cell.getAttribute('colspan')}`)
		),
		roles: element.parentElement!.querySelectorAll('table[role], tr[role], th[role], td[role]')
			.length
	}));
	expect(shape.caseRows).toHaveLength(30);
	for (const row of shape.caseRows) expect(row).toEqual({ headers: 1, cells: 10 });
	// The open trace: one cell across every column.
	expect(shape.otherRows).toEqual([['TD 10']]);
	expect(shape.roles).toBe(0);
});

test('follows a logical focus order on the Evaluation page', async ({ page }) => {
	await page.goto('./eval');
	await page.locator('button[data-ready]').waitFor();
	const main = page.locator('main');
	const stops = [
		page.getByRole('link', { name: 'Skip to main content' }),
		page.getByRole('link', { name: 'Ask', exact: true }),
		page.getByRole('link', { name: 'Evaluation', exact: true }),
		main.locator('summary', { hasText: 'Real model (optional)' }),
		page.getByRole('button', { name: 'Run suite', exact: true }),
		main.locator('summary', { hasText: 'How scoring works' }),
		page.getByRole('checkbox', { name: 'Show failures only' }),
		page.getByRole('region', { name: 'Results table' }),
		page.getByRole('link', { name: 'Trace for arith-01', exact: true })
	];
	for (const [index, stop] of stops.entries()) {
		await page.keyboard.press('Tab');
		await expect(stop).toBeFocused();
		expect(await stop.evaluate((element) => getComputedStyle(element).outlineStyle)).not.toBe(
			'none'
		);
		// The table exists only after a run, started here from the keyboard with focus left where it is.
		if (index === 4) {
			await page.keyboard.press('Enter');
			await expect(page.getByRole('status')).toContainText('Suite finished');
			await expect(stop).toBeFocused();
		}
	}
});

test('reflows at 320 pixels and keeps controls at least 24 pixels tall', async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 800 });
	for (const path of PAGES) {
		await finished(page, path, true);
		const found = await page.evaluate(() => ({
			width: document.documentElement.scrollWidth,
			short: [...document.querySelectorAll('button, select, input, summary, nav a')]
				.filter((element) => element.checkVisibility())
				.map((element) => ({ element, box: element.getBoundingClientRect() }))
				.filter(
					({ element, box }) =>
						box.height < 24 || (element.matches('[type="checkbox"]') && box.width < 24)
				)
				.map(({ element, box }) => `${element.outerHTML.slice(0, 60)} ${box.width}x${box.height}`)
		}));
		expect(found.width).toBeLessThanOrEqual(320);
		expect(found.short).toEqual([]);
	}
	await expect(page.getByRole('checkbox', { name: 'Show failures only' })).toBeVisible();
});

// Records the text of the status region once per painted frame, so a text that was set and
// replaced before the browser painted is not counted: nobody saw or heard it.
async function recordStatus(page: Page) {
	await page.evaluate(() => {
		const seen: string[] = [];
		(window as unknown as { seen: string[] }).seen = seen;
		const region = document.querySelector('main [role="status"]')!;
		const sample = () => {
			const text = region.textContent ?? '';
			if (text !== seen.at(-1)) seen.push(text);
			requestAnimationFrame(sample);
		};
		requestAnimationFrame(sample);
	});
	return () => page.evaluate(() => (window as unknown as { seen: string[] }).seen);
}

test('does not stop a run when Enter is pressed in the question box', async ({ page }) => {
	await page.goto('./');
	await page.locator('form[data-ready]').waitFor();
	const seen = await recordStatus(page);
	const status = page.getByRole('status');
	const box = page.getByRole('textbox', { name: 'Your question' });
	await ask(page, 'What is 1+1, 2+2 and 3+3?');
	await expect(status).toContainText('Step 1: calculator');
	await box.focus();
	await page.keyboard.press('Enter');
	// A run that Enter had cancelled would never reach its second step.
	await expect(status).toContainText('Step 2: calculator');
	await page.keyboard.press('Enter');
	await expect(status).toHaveText('Run finished. Stopped: the agent gave an answer.');
	await expect(page.getByRole('list', { name: 'Agent steps' }).getByRole('listitem')).toHaveCount(4);
	for (const text of await seen()) expect(text).not.toContain('Stopped: cancelled.');

	// The Stop button still stops a run from the keyboard.
	await ask(page, 'What is 1+1, 2+2 and 3+3?');
	const stop = page.getByRole('button', { name: 'Stop', exact: true });
	await stop.focus();
	await page.keyboard.press('Enter');
	await expect(status).toContainText('Stopped: cancelled.');
});

test('says nothing misleading when the failures filter is ticked before a run', async ({ page }) => {
	const button = await openEval(page);
	const main = page.locator('main');
	await page.getByRole('checkbox', { name: 'Show failures only' }).check();
	await expect(page.getByRole('status')).toHaveText('No results to filter yet. Run the suite first.');
	await expect(main).not.toContainText('Showing 0 of 0 cases.');

	await button.click();
	await expect(page.getByRole('status')).toContainText('Suite finished');
	const rows = page.getByRole('table', { name: 'Results for each case' }).locator('tbody tr');
	const file = JSON.parse(readFileSync('src/lib/data/results.json', 'utf8')) as Snapshot;
	await expect(rows).toHaveCount(file.summary.pass.of - file.summary.pass.count);
	await expect(rows.getByRole('cell', { name: 'Pass', exact: true })).toHaveCount(0);
});

test('announces the start and the end of a run under reduced motion', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	// The start text must come between the two end texts, or a repeated run changes nothing.
	const startedBetween = (texts: string[], started: string, ended: RegExp) => {
		const first = texts.findIndex((text) => ended.test(text));
		const last = texts.findLastIndex((text) => ended.test(text));
		const start = texts.indexOf(started, first);
		expect(first).toBeGreaterThanOrEqual(0);
		expect(start).toBeGreaterThan(first);
		expect(last).toBeGreaterThan(start);
	};

	await page.goto('./');
	await page.locator('form[data-ready]').waitFor();
	let seen = await recordStatus(page);
	const status = page.getByRole('status');
	const final = 'Run finished. Stopped: the agent gave an answer.';
	await ask(page, 'What is 2 + 2?');
	await expect(status).toHaveText(final);
	// One frame, so the recorder has sampled the first end text before the second run starts.
	await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
	await ask(page, 'What is 2 + 2?');
	await expect.poll(async () => (await seen()).filter((text) => text === final).length).toBe(2);
	const asked = await seen();
	startedBetween(asked, 'Run started.', /^Run finished\./);
	expect(asked.at(-1)).toBe(final);

	const button = await openEval(page);
	seen = await recordStatus(page);
	await button.click();
	await expect(status).toContainText('Suite finished');
	await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
	await button.click();
	await expect
		.poll(async () => (await seen()).filter((text) => text.startsWith('Suite finished')).length)
		.toBe(2);
	startedBetween(await seen(), 'Suite started.', /^Suite finished/);
});
