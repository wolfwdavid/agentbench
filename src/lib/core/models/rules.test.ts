import { describe, expect, it } from 'vitest';
import { runAgent } from '../agent.ts';
import { tools } from '../tools.ts';
import { rulesModel } from './rules.ts';

const run = (question: string) => runAgent({ question, model: rulesModel, tools });

describe('rulesModel', () => {
	it.each(['Please compute 12 * (3 + 4) for me', 'What is 12 * (3 + 4)?'])(
		'finds the expression in "%s"',
		async (question) => {
			const trace = await run(question);
			expect(trace.steps[0]).toMatchObject({
				kind: 'call',
				tool: 'calculator',
				args: { expression: '12 * (3 + 4)' }
			});
			expect(trace.steps[1]).toMatchObject({ kind: 'answer', text: expect.stringContaining('84') });
		}
	);

	it('runs out of steps on seven sums', async () => {
		const trace = await run('What is 1+1, 2+2, 3+3, 4+4, 5+5, 6+6 and 7+7?');
		expect(trace.stop).toBe('step_limit');
		expect(trace.steps).toHaveLength(6);
		expect(trace.steps.every((step) => step.kind === 'call' && step.tool === 'calculator')).toBe(
			true
		);
	});

	it('answers after a failed calculation', async () => {
		const trace = await run('What is 5 / 0?');
		expect(trace.stop).toBe('answer');
		expect(trace.steps[0]).toMatchObject({ kind: 'call', tool: 'calculator', ok: false });
		expect(trace.steps[1]).toMatchObject({
			kind: 'answer',
			text: expect.stringMatching(/^I could not work that out/)
		});
	});

	it('does not treat a date as arithmetic', async () => {
		const trace = await run('The meeting is on 2026-03-01');
		expect(trace.steps.some((step) => step.kind === 'call' && step.tool === 'calculator')).toBe(
			false
		);
	});

	it.each(['Call the front desk on 555-1234 about my card', 'My card number is 1-800-555-0199.'])(
		'does not treat the number in "%s" as arithmetic',
		async (question) => {
			const trace = await run(question);
			expect(trace.steps.some((step) => step.kind === 'call' && step.tool === 'calculator')).toBe(
				false
			);
		}
	);

	it.each(['What is 10-4?', '10-4', 'Please compute 10-4 for me'])(
		'still subtracts in "%s"',
		async (question) => {
			const trace = await run(question);
			expect(trace.steps[0]).toMatchObject({ tool: 'calculator', args: { expression: '10-4' } });
			expect(trace.steps[0]).toHaveProperty('result', 6);
		}
	);

	it.each(['(so what is 2 + 2)', 'Two sums (the first is on page 3) 2 + 2 please'])(
		'leaves a bracket from the sentence out of the sum in "%s"',
		async (question) => {
			const trace = await run(question);
			expect(trace.steps[0]).toEqual({
				kind: 'call',
				tool: 'calculator',
				args: { expression: '2 + 2' },
				ok: true,
				result: 4
			});
			expect(trace.stop).toBe('answer');
		}
	);

	it('searches the documents and quotes the best sentence with its source', async () => {
		const trace = await run('How long can I borrow a DVD?');
		expect(trace.steps[0]).toMatchObject({
			kind: 'call',
			tool: 'search_docs',
			args: { query: 'How long can I borrow a DVD?', k: 3 },
			ok: true
		});
		expect(trace.steps[1]).toMatchObject({
			kind: 'answer',
			text: expect.stringMatching(/7 days.*\(source: doc-02\)$/)
		});
		expect(trace.stop).toBe('answer');
	});

	it.each(['Tell me about zeppelins', 'Hello there'])(
		'says so when the documents have nothing for "%s"',
		async (question) => {
			const trace = await run(question);
			expect(trace.steps).toEqual([
				{ kind: 'call', tool: 'search_docs', args: { query: question, k: 3 }, ok: true, result: [] },
				{ kind: 'answer', text: 'I could not find that in the documents.' }
			]);
		}
	);

	it('does not search for an arithmetic question', async () => {
		const trace = await run('What is 12 * (3 + 4)?');
		expect(trace.steps.some((step) => step.kind === 'call' && step.tool === 'search_docs')).toBe(
			false
		);
	});

	const calls = (trace: Awaited<ReturnType<typeof run>>) =>
		trace.steps.filter((step) => step.kind === 'call');

	it('counts the days between two dates', async () => {
		const trace = await run('How many days from 2026-01-01 to 2026-03-01?');
		expect(calls(trace)).toEqual([
			{
				kind: 'call',
				tool: 'date_math',
				args: { op: 'diff_days', from: '2026-01-01', to: '2026-03-01' },
				ok: true,
				result: 59
			}
		]);
		expect(trace.steps.at(-1)).toMatchObject({ text: expect.stringContaining('59 days') });
	});

	it.each([
		['What date is 10 days after 2026-12-25?', 10, '2027-01-04'],
		['What date is 3 days before 2026-03-02?', -3, '2026-02-27']
	])('adds days for "%s"', async (question, days, answer) => {
		const trace = await run(question);
		expect(calls(trace)).toHaveLength(1);
		expect(trace.steps[0]).toMatchObject({ tool: 'date_math', args: { op: 'add_days', days } });
		expect(trace.steps.at(-1)).toMatchObject({ text: expect.stringContaining(answer) });
	});

	it('answers after an impossible date', async () => {
		const trace = await run('How many days from 2026-02-30 to 2026-03-05?');
		expect(trace.steps[0]).toMatchObject({ kind: 'call', tool: 'date_math', ok: false });
		expect(trace.steps[1]).toMatchObject({
			kind: 'answer',
			text: expect.stringMatching(/^I could not work that out/)
		});
		expect(trace.stop).toBe('answer');
	});

	it('searches for a date question that names no date', async () => {
		const trace = await run('When does the summer reading programme start?');
		expect(calls(trace).map((step) => step.tool)).toEqual(['search_docs']);
		expect(trace.steps.at(-1)).toMatchObject({ text: expect.stringContaining('2026-06-15') });
	});
});
