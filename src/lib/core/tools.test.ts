import { describe, expect, it } from 'vitest';
import { callTool, evaluate, tools } from './tools.ts';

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
});
