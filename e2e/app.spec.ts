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
