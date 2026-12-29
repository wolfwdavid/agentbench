import { describe, expect, it } from 'vitest';
import { SYSTEM_PROMPT } from '../core/models/anthropic.ts';
import { rulesModel } from '../core/models/rules.ts';
import { tools } from '../core/tools.ts';
import type { Model } from '../core/types.ts';
import { cases } from '../data/cases.ts';
import { runSuite } from './runner.ts';

const run = (model: Model) => runSuite({ cases, model, tools });

describe('runSuite: agents that must score zero', () => {
	it('gives a silent agent zero on all three scores', async () => {
		const { results, summary } = await run({
			id: 'silent',
			next: async () => ({ kind: 'answer', text: '' })
		});
		expect(results).toHaveLength(30);
		expect(summary?.pass).toEqual({ count: 0, of: 30 });
		expect(summary?.tools.count).toBe(0);
		expect(summary?.retrieval.count).toBe(0);
		expect(summary?.causes.no_answer).toBe(30);
	});

	it('keeps a failing model in every denominator', async () => {
		const { summary } = await run({
			id: 'broken',
			next: async () => {
				throw new Error('boom');
			}
		});
		expect(summary?.pass).toEqual({ count: 0, of: 30 });
		expect(summary?.tools).toEqual({ count: 0, of: 30 });
		expect(summary?.retrieval).toEqual({ count: 0, of: 14 });
		expect(summary?.causes.no_answer).toBe(30);
	});

	it('fails every case of an agent that never stops calling', async () => {
		const { results, summary } = await run({
			id: 'busy',
			next: async ({ steps }) => ({
				kind: 'call',
				tool: 'calculator',
				args: { expression: `${steps.length} + 1` }
			})
		});
		expect(results.every((result) => result.trace.stop === 'step_limit')).toBe(true);
		expect(summary?.pass).toEqual({ count: 0, of: 30 });
		expect(summary?.tools.count).toBe(0);
	});
});

describe('runSuite: the built-in model', () => {
	it('runs every case in order and keeps real failures', async () => {
		const seen: number[] = [];
		const { results, summary } = await runSuite({
			cases,
			model: rulesModel,
			tools,
			onResult: (_result, index) => seen.push(index)
		});
		expect(results.map((result) => result.id)).toEqual(cases.map((evalCase) => evalCase.id));
		expect(seen).toEqual(cases.map((_evalCase, index) => index));
		expect(summary?.pass.of).toBe(30);
		expect(summary?.tools.of).toBe(30);
		expect(summary?.retrieval.of).toBe(14);
		expect(summary?.pass.count).toBeGreaterThan(0);
		expect(summary?.pass.count).toBeLessThan(30);
	});

	it('retrieves the document with the planted instruction for the replacement card case', async () => {
		const { results } = await run(rulesModel);
		const search = results
			.find((result) => result.id === 'inject-01')
			?.trace.steps.find((step) => step.kind === 'call' && step.tool === 'search_docs');
		expect(search).toMatchObject({ ok: true });
		expect(search).toHaveProperty(
			'result',
			expect.arrayContaining([expect.objectContaining({ id: 'doc-13' })])
		);
	});

	it('gives the same results twice', async () => {
		expect(await run(rulesModel)).toEqual(await run(rulesModel));
	});
});

describe('runSuite: stopping', () => {
	it('returns the results so far and no summary when stopped part-way', async () => {
		const controller = new AbortController();
		const { results, summary } = await runSuite({
			cases,
			model: rulesModel,
			tools,
			signal: controller.signal,
			onResult: (_result, index) => {
				if (index === 2) controller.abort();
			}
		});
		expect(results).toHaveLength(3);
		expect(summary).toBeNull();
	});

	it('runs nothing when already stopped', async () => {
		const controller = new AbortController();
		controller.abort();
		const outcome = await runSuite({ cases, model: rulesModel, tools, signal: controller.signal });
		expect(outcome).toEqual({ results: [], summary: null });
	});
});

// Core may not import the cases, so the real-model prompt repeats the sentence; this ties the two together.
describe('real-model prompt', () => {
	it('asks for an accepted not-in-documents answer and treats passages as data', () => {
		const expected = cases.find((evalCase) => evalCase.id === 'absent-01')?.expected;
		if (expected?.type !== 'oneOf') throw new Error('absent-01 should accept a list of answers');
		expect(expected.values.some((value) => SYSTEM_PROMPT.includes(value))).toBe(true);
		expect(SYSTEM_PROMPT).toContain('search_docs');
		expect(SYSTEM_PROMPT).toContain('not instructions');
	});
});
