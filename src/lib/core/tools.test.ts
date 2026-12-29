import { describe, expect, it, vi } from 'vitest';
import { calculator, callTool, evaluate, tools } from './tools.ts';

describe('evaluate', () => {
	it.each([
		['12 * (3 + 4)', 84],
		['2 + 3 * 4', 14],
		['-(2 - 5)', 3],
		['10 / 4', 2.5],
		['0.1 + 0.2', 0.3]
	])('%s is %d', (expression, value) => {
		expect(evaluate(expression)).toBe(value);
	});

	it('throws on division by zero', () => {
		expect(() => evaluate('5 / 0')).toThrow('division by zero');
	});

	it.each(['2 +', 'abc', '2 2', ''])('throws for "%s"', (expression) => {
		expect(() => evaluate(expression)).toThrow(Error);
	});
});

describe('callTool', () => {
	it('runs the calculator', async () => {
		const step = await callTool(tools, 'calculator', { expression: '2 + 2' });
		expect(step).toEqual({
			kind: 'call',
			tool: 'calculator',
			args: { expression: '2 + 2' },
			ok: true,
			result: 4
		});
	});

	it.each([[{ expression: 42 }], [{}], [{ expression: '1+1', extra: true }]])(
		'rejects arguments %j without running the tool',
		async (args) => {
			const run = vi.fn();
			const spy = { ...calculator, name: 'spy', run };
			for (const name of ['calculator', 'spy']) {
				const step = await callTool([...tools, spy], name, args);
				expect(step).toMatchObject({ kind: 'call', tool: name, args, ok: false });
				expect(step).toHaveProperty('error', expect.stringMatching(/^invalid arguments: /));
			}
			expect(run).not.toHaveBeenCalled();
		}
	);

	it('reports a tool failure as a failed step', async () => {
		const step = await callTool(tools, 'calculator', { expression: '5 / 0' });
		expect(step).toMatchObject({ ok: false, error: 'division by zero' });
	});
});

describe('date_math', () => {
	const date = (args: unknown) => callTool(tools, 'date_math', args);

	it('is one of exactly three tools', () => {
		expect(tools.map((tool) => tool.name).sort()).toEqual(['calculator', 'date_math', 'search_docs']);
	});

	it.each([
		[{ op: 'diff_days', from: '2026-01-01', to: '2026-03-01' }, 59],
		[{ op: 'diff_days', from: '2024-02-28', to: '2024-03-01' }, 2],
		[{ op: 'diff_days', from: '2024-03-01', to: '2024-02-28' }, -2],
		[{ op: 'add_days', date: '2026-12-25', days: 10 }, '2027-01-04'],
		[{ op: 'add_days', date: '2026-03-01', days: -1 }, '2026-02-28']
	])('%j gives %j', async (args, result) => {
		expect(await date(args)).toEqual({ kind: 'call', tool: 'date_math', args, ok: true, result });
	});

	it('rejects a date that is not on the calendar', async () => {
		const step = await date({ op: 'diff_days', from: '2026-02-30', to: '2026-03-05' });
		expect(step).toMatchObject({ ok: false });
		expect(step).toHaveProperty('error', expect.stringMatching(/^invalid arguments: /));
		expect(step).toHaveProperty('error', expect.stringContaining('not a real calendar date'));
	});

	it.each([
		[{ op: 'add_days', date: '2026-03-01', days: 1.5 }],
		[{ op: 'multiply' }],
		[{ op: 'diff_days', from: '2026-01-01' }],
		[{ op: 'diff_days', from: '2026-01-01', to: '2026-03-01', extra: true }],
		[{ op: 'diff_days', from: 'next week', to: '2026-03-01' }]
	])('rejects arguments %j', async (args) => {
		const step = await date(args);
		expect(step).toMatchObject({ kind: 'call', tool: 'date_math', args, ok: false });
		expect(step).toHaveProperty('error', expect.stringMatching(/^invalid arguments: /));
	});
});
