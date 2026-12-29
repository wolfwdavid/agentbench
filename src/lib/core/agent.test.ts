import { describe, expect, it } from 'vitest';
import { runAgent } from './agent.ts';
import { rulesModel } from './models/rules.ts';
import { tools } from './tools.ts';
import type { Model, ModelTurn, Step } from './types.ts';

// A model that plays back fixed turns and records what it was given.
function scripted(turn: (call: number) => ModelTurn) {
	const inputs: Step[][] = [];
	const model: Model = {
		id: 'scripted',
		async next({ steps }) {
			inputs.push([...steps]);
			return turn(inputs.length);
		}
	};
	return { model, inputs };
}

const sum = (n: number): ModelTurn => ({
	kind: 'call',
	tool: 'calculator',
	args: { expression: `${n} + 1` }
});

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

	it('stops at the step limit', async () => {
		const { model, inputs } = scripted(sum);
		const trace = await runAgent({ question: 'q', model, tools });
		expect(trace.stop).toBe('step_limit');
		expect(trace.steps).toHaveLength(6);
		expect(trace.steps.every((step) => step.kind === 'call')).toBe(true);
		expect(inputs).toHaveLength(6);
	});

	it('stops when the model repeats a call', async () => {
		const { model } = scripted(() => sum(1));
		const trace = await runAgent({ question: 'q', model, tools });
		expect(trace.stop).toBe('repeated_call');
		expect(trace.steps).toHaveLength(1);
	});

	it('resolves with model_error when the model throws', async () => {
		const { model } = scripted(() => {
			throw new Error('boom');
		});
		const trace = await runAgent({ question: 'q', model, tools });
		expect(trace.stop).toBe('model_error');
		expect(trace.error).toContain('boom');
	});

	it('does nothing when the signal is already aborted', async () => {
		const { model, inputs } = scripted(sum);
		const trace = await runAgent({ question: 'q', model, tools, signal: AbortSignal.abort() });
		expect(trace.stop).toBe('aborted');
		expect(trace.steps).toHaveLength(0);
		expect(inputs).toHaveLength(0);
	});

	it('stops after the current step when aborted during the run', async () => {
		const { model } = scripted(sum);
		const controller = new AbortController();
		const trace = await runAgent({
			question: 'q',
			model,
			tools,
			signal: controller.signal,
			onStep: () => controller.abort()
		});
		expect(trace.stop).toBe('aborted');
		expect(trace.steps).toHaveLength(1);
	});

	it('turns an unknown tool into an error step and carries on', async () => {
		const { model, inputs } = scripted((call) =>
			call === 1 ? { kind: 'call', tool: 'nope', args: {} } : { kind: 'answer', text: 'done' }
		);
		const trace = await runAgent({ question: 'q', model, tools });
		const failed = { kind: 'call', tool: 'nope', args: {}, ok: false, error: 'unknown tool: nope' };
		expect(trace.steps).toEqual([failed, { kind: 'answer', text: 'done' }]);
		expect(trace.stop).toBe('answer');
		expect(inputs[1]).toEqual([failed]);
	});

	it('resolves with the full trace when the step callback throws', async () => {
		const trace = await runAgent({
			question: 'What is 2 + 2?',
			model: rulesModel,
			tools,
			onStep: () => {
				throw new Error('listener broke');
			}
		});
		expect(trace.stop).toBe('answer');
		expect(trace.steps).toHaveLength(2);
		expect(trace.error).toBe('step callback failed: listener broke');
	});

	it('gives the same trace for the same question', async () => {
		const run = () => runAgent({ question: 'What is 12 * (3 + 4)?', model: rulesModel, tools });
		const first = await run();
		const second = await run();
		expect(second).toEqual(first);
		expect(JSON.stringify(second)).toBe(JSON.stringify(first));
	});
});
