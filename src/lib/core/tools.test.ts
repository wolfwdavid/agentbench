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
