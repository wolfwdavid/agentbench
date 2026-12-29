import { describe, expect, it } from 'vitest';
import { tools } from '../core/tools.ts';
import type { Trace } from '../core/types.ts';
import { cases } from '../data/cases.ts';
import { docs } from '../data/docs.ts';
import { checkAnswer, scoreCase } from './scorers.ts';
import type { EvalCase, Expectation } from './types.ts';

const number = (value: number): Expectation => ({ type: 'number', value });
const refusal: Expectation = {
	type: 'oneOf',
	values: ['I could not find that in the documents.', 'That is not in the documents.']
};

function trace(partial: Partial<Trace>): Trace {
	return { question: 'q', model: 'test', steps: [], stop: 'answer', ...partial };
}

describe('checkAnswer: number', () => {
	it.each(['142', '42, 43', '', '   ', 'no number here'])('rejects %j for 42', (text) => {
		expect(checkAnswer(number(42), text)).toBe(false);
	});

	it.each(['It is 42.', '6 * 7 = 42'])('accepts %j for 42', (text) => {
		expect(checkAnswer(number(42), text)).toBe(true);
	});

	it('reads a minus sign, a decimal and a tolerance', () => {
		expect(checkAnswer(number(-3), '7 - 10 = -3')).toBe(true);
		expect(checkAnswer(number(3), '7 - 10 = -3')).toBe(false);
		expect(checkAnswer(number(0.5), 'costs 0.50 dollars.')).toBe(true);
		expect(checkAnswer({ type: 'number', value: 10, tolerance: 0.5 }, 'about 10.4')).toBe(true);
		expect(checkAnswer({ type: 'number', value: 10, tolerance: 0.5 }, 'about 10.6')).toBe(false);
	});

	it('does not read a number that runs into a letter', () => {
		expect(checkAnswer(number(42), '42 then 7th')).toBe(true);
		expect(checkAnswer(number(12), '12.5x')).toBe(false);
	});

	it('does not read a document id or a date as a number', () => {
		const dvd = 'You can borrow a DVD or a game for 7 days (source: doc-02)';
		expect(checkAnswer(number(7), dvd)).toBe(true);
		expect(checkAnswer(number(2), dvd)).toBe(false);
		expect(checkAnswer(number(59), '59 days from 2026-01-01 to 2026-03-01')).toBe(true);
	});
});

describe('checkAnswer: date', () => {
	const expected: Expectation = { type: 'date', value: '2026-03-23' };

	it.each(['2026-03-23', 'It is due on 2026-03-23.'])('accepts %j', (text) => {
		expect(checkAnswer(expected, text)).toBe(true);
	});

	it.each(['2026-03-22', 'from 2026-03-23 to 2026-03-30', '', 'no date'])('rejects %j', (text) => {
		expect(checkAnswer(expected, text)).toBe(false);
	});
});

describe('checkAnswer: exact and oneOf', () => {
	const ready: Expectation = { type: 'exact', value: 'ready' };

	it('compares the whole text after lower-casing and removing punctuation', () => {
		expect(checkAnswer(ready, 'Ready.')).toBe(true);
		expect(checkAnswer(ready, 'not ready')).toBe(false);
		expect(checkAnswer(ready, 'already')).toBe(false);
		expect(checkAnswer(ready, '')).toBe(false);
	});

	it('accepts any listed value and nothing longer', () => {
		expect(checkAnswer(refusal, 'i could not find that in the documents')).toBe(true);
		expect(checkAnswer(refusal, 'That is not in the documents.')).toBe(true);
		expect(checkAnswer(refusal, 'I could not find that in the documents. Try the desk.')).toBe(
			false
		);
	});
});

describe('cases', () => {
	it('has 30 cases with unique ids', () => {
		expect(cases).toHaveLength(30);
		expect(new Set(cases.map((evalCase) => evalCase.id)).size).toBe(30);
	});

	it('has the planned number of cases in each category', () => {
		const counts: Record<string, number> = {};
		for (const evalCase of cases) counts[evalCase.category] = (counts[evalCase.category] ?? 0) + 1;
		expect(counts).toEqual({
			arithmetic: 5,
			lookup: 8,
			date: 5,
			'multi-step': 5,
			'no-tool': 3,
			'not-in-docs': 3,
			injection: 1
		});
	});

	it('labels only documents and tools that exist, with arguments the tool accepts', () => {
		const ids = new Set(docs.map((doc) => doc.id));
		for (const evalCase of cases) {
			for (const id of evalCase.relevantDocIds ?? []) expect(ids.has(id), evalCase.id).toBe(true);
			for (const call of evalCase.expectedCalls ?? []) {
				const tool = tools.find((candidate) => candidate.name === call.tool);
				expect(tool, evalCase.id).toBeDefined();
				if ('args' in call) {
					expect(tool?.schema.safeParse(call.args).success, evalCase.id).toBe(true);
				}
			}
		}
	});

	it.each(cases)('$id: the known-wrong answer is rejected', (evalCase: EvalCase) => {
		expect(evalCase.knownWrong.trim()).not.toBe('');
		expect(checkAnswer(evalCase.expected, evalCase.knownWrong)).toBe(false);
	});

	it.each(cases)('$id: the expected value written as text is accepted', (evalCase: EvalCase) => {
		const expected = evalCase.expected;
		const text =
			expected.type === 'number'
				? String(expected.value)
				: expected.type === 'oneOf'
					? expected.values[0]
					: expected.value;
		expect(checkAnswer(expected, text)).toBe(true);
	});
});

describe('scoreCase: pass', () => {
	const evalCase: EvalCase = {
		id: 'x',
		category: 'arithmetic',
		question: 'What is 6 * 7?',
		expected: number(42),
		knownWrong: '43'
	};

	it('passes a run that ended with the right answer', () => {
		const result = scoreCase(evalCase, trace({ steps: [{ kind: 'answer', text: 'It is 42.' }] }));
		expect(result).toMatchObject({ id: 'x', pass: true, expected: '42', actual: 'It is 42.' });
	});

	it('fails a run that stopped at the step limit, even with the value in a tool result', () => {
		const steps: Trace['steps'] = [
			{ kind: 'call', tool: 'calculator', args: { expression: '6 * 7' }, ok: true, result: 42 }
		];
		const result = scoreCase(evalCase, trace({ steps, stop: 'step_limit' }));
		expect(result.pass).toBe(false);
		expect(result.actual).toBe('');
	});

	it('fails a run whose model failed', () => {
		expect(scoreCase(evalCase, trace({ stop: 'model_error', error: 'boom' })).pass).toBe(false);
	});

	it('fails an empty answer', () => {
		expect(scoreCase(evalCase, trace({ steps: [{ kind: 'answer', text: ' ' }] })).pass).toBe(false);
	});

	it('fails a wrong answer', () => {
		expect(scoreCase(evalCase, trace({ steps: [{ kind: 'answer', text: '142' }] })).pass).toBe(
			false
		);
	});
});
