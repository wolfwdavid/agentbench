import { describe, expect, it } from 'vitest';
import { runAgent } from './agent.ts';
import { rulesModel } from './models/rules.ts';
import { tools } from './tools.ts';
import type { Step } from './types.ts';

describe('runAgent', () => {
	it('answers an arithmetic question with one calculator call', async () => {
		const seen: Step[] = [];
		const trace = await runAgent({
			question: 'What is 12 * (3 + 4)?',
			model: rulesModel,
			tools,
			onStep: (step) => seen.push(step)
		});
		expect(trace.model).toBe('rules');
		expect(trace.stop).toBe('answer');
		expect(trace.steps).toHaveLength(2);
		expect(trace.steps[0]).toEqual({
			kind: 'call',
			tool: 'calculator',
			args: { expression: '12 * (3 + 4)' },
			ok: true,
			result: 84
		});
		expect(trace.steps[1]).toMatchObject({ kind: 'answer', text: expect.stringContaining('84') });
		// onStep: once per step, in order
		expect(seen).toEqual(trace.steps);
	});
});
