import { describe, expect, it } from 'vitest';
import { tools } from '../core/tools.ts';
import type { Step, Trace } from '../core/types.ts';
import { cases } from '../data/cases.ts';
import { docs } from '../data/docs.ts';
import { CAUSE_TEXT, checkAnswer, scoreCase, summarize } from './scorers.ts';
import type { EvalCase, ExpectedCall, Expectation } from './types.ts';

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

const answer = (text: string): Step => ({ kind: 'answer', text });
const call = (tool: string, args: unknown): Step => ({
	kind: 'call',
	tool,
	args,
	ok: true,
	result: 0
});
const failed = (tool: string, args: unknown, error: string): Step => ({
	kind: 'call',
	tool,
	args,
	ok: false,
	error
});
const searched = (...ids: string[]): Step => ({
	kind: 'call',
	tool: 'search_docs',
	args: { query: 'q', k: 3 },
	ok: true,
	result: ids.map((id) => ({ id, title: 't', text: 'x', score: 1 }))
});
const sum = (expression: string): Step => call('calculator', { expression });

const S: ExpectedCall = { tool: 'search_docs' };
const C: ExpectedCall = { tool: 'calculator' };
const calc = (expression: string): ExpectedCall => ({ tool: 'calculator', args: { expression } });

const base: EvalCase = {
	id: 'x',
	category: 'multi-step',
	question: 'q',
	expected: number(42),
	knownWrong: '43'
};

// Scores a run that made these calls and then answered.
function score(extra: Partial<EvalCase>, calls: Step[], text = '42') {
	return scoreCase({ ...base, ...extra }, trace({ steps: [...calls, answer(text)] }));
}

describe('scoreCase: tool calls', () => {
	it('matches the same calls in another order', () => {
		const result = score({ expectedCalls: [S, calc('6 * 7')] }, [sum('6 * 7'), searched('doc-01')]);
		expect(result.tools).toBe(true);
	});

	it('does not match with an extra call', () => {
		expect(score({ expectedCalls: [S] }, [searched('doc-01'), sum('6 * 7')]).tools).toBe(false);
	});

	it('does not match with a missing call', () => {
		expect(score({ expectedCalls: [S, C] }, [searched('doc-01')]).tools).toBe(false);
	});

	it('does not match a call that failed', () => {
		const calls = [failed('calculator', { expression: '6 * 7' }, 'boom')];
		expect(score({ expectedCalls: [calc('6 * 7')] }, calls).tools).toBe(false);
		expect(score({ expectedCalls: [C] }, calls).tools).toBe(false);
	});

	it('matches arguments whose keys come in another order', () => {
		const expectedCalls = [
			{ tool: 'date_math', args: { op: 'diff_days', from: '2026-01-01', to: '2026-03-01' } }
		];
		const calls = [call('date_math', { to: '2026-03-01', from: '2026-01-01', op: 'diff_days' })];
		expect(score({ expectedCalls }, calls).tools).toBe(true);
	});

	it('does not match different arguments', () => {
		expect(score({ expectedCalls: [calc('6 * 7')] }, [sum('7 * 6')]).tools).toBe(false);
	});

	it('matches any arguments when the expected call names only the tool', () => {
		expect(score({ expectedCalls: [C] }, [sum('7 * 6')]).tools).toBe(true);
	});

	it('pairs the calls that fix arguments before the name-only ones', () => {
		const calls = [sum('1 + 1'), sum('2 + 2')];
		expect(score({ expectedCalls: [C, calc('1 + 1')] }, calls).tools).toBe(true);
		expect(score({ expectedCalls: [C, calc('3 + 3')] }, calls).tools).toBe(false);
	});

	it('does not match two expected calls to one call', () => {
		expect(score({ expectedCalls: [C, C] }, [sum('1 + 1'), searched('doc-01')]).tools).toBe(false);
	});

	it('treats an empty list as no call expected', () => {
		expect(score({ expectedCalls: [] }, []).tools).toBe(true);
		expect(score({ expectedCalls: [] }, [searched('doc-01')]).tools).toBe(false);
	});

	it('gives null when the case lists no expected calls', () => {
		expect(score({}, [sum('6 * 7')]).tools).toBeNull();
	});
});

describe('scoreCase: retrieval', () => {
	it('is true when a relevant document was retrieved', () => {
		const result = score({ relevantDocIds: ['doc-02'] }, [searched('doc-05', 'doc-02')]);
		expect(result.retrieval).toBe(true);
	});

	it('is false when the agent never searched or retrieved other documents', () => {
		expect(score({ relevantDocIds: ['doc-02'] }, []).retrieval).toBe(false);
		expect(score({ relevantDocIds: ['doc-02'] }, [searched('doc-05')]).retrieval).toBe(false);
		const failedSearch = [failed('search_docs', { query: 'doc-02' }, 'boom')];
		expect(score({ relevantDocIds: ['doc-02'] }, failedSearch).retrieval).toBe(false);
	});

	it('gives null when the case labels no relevant document', () => {
		expect(score({}, [searched('doc-02')]).retrieval).toBeNull();
	});
});

describe('scoreCase: a run with no answer', () => {
	const evalCase: EvalCase = { ...base, expectedCalls: [S], relevantDocIds: ['doc-02'] };

	it('gets no credit when it did not end with an answer', () => {
		const result = scoreCase(evalCase, trace({ steps: [searched('doc-02')], stop: 'step_limit' }));
		expect(result).toMatchObject({ pass: false, tools: false, retrieval: false });
	});

	it('gets no credit for an empty answer', () => {
		const result = scoreCase(evalCase, trace({ steps: [searched('doc-02'), answer('  ')] }));
		expect(result).toMatchObject({ pass: false, tools: false, retrieval: false });
	});

	it('gets credit on all three with the same calls and an answer', () => {
		const result = scoreCase(evalCase, trace({ steps: [searched('doc-02'), answer('42')] }));
		expect(result).toMatchObject({ pass: true, tools: true, retrieval: true, cause: null });
		expect(result.reason).toBe('');
	});
});

describe('scoreCase: cause of a failure', () => {
	const evalCase: EvalCase = { ...base, expectedCalls: [S], relevantDocIds: ['doc-02'] };

	it('is no_answer first, even when a tool call failed', () => {
		const steps = [failed('calculator', { expression: '1 / 0' }, 'division by zero')];
		const result = scoreCase(evalCase, trace({ steps, stop: 'step_limit' }));
		expect(result.cause).toBe('no_answer');
		expect(result.reason).toBe('The run ended without an answer (step_limit).');
		const empty = scoreCase(evalCase, trace({ steps: [answer('')] }));
		expect(empty.cause).toBe('no_answer');
		expect(empty.reason).toBe('The answer was empty.');
	});

	it('is tool_error before retrieval_miss', () => {
		const calls = [failed('calculator', { expression: '1 / 0' }, 'division by zero')];
		const result = score(evalCase, calls, 'I could not work that out');
		expect(result.retrieval).toBe(false);
		expect(result.cause).toBe('tool_error');
		expect(result.reason).toBe('A tool call failed: division by zero');
	});

	it('is retrieval_miss before wrong_tools', () => {
		const result = score(evalCase, [searched('doc-05', 'doc-06'), sum('1 + 1')], '2');
		expect(result).toMatchObject({ tools: false, retrieval: false, cause: 'retrieval_miss' });
		expect(result.reason).toBe('Retrieved doc-05, doc-06; a relevant document is doc-02.');
		expect(score(evalCase, [], '2').reason).toBe(
			'Retrieved nothing; a relevant document is doc-02.'
		);
	});

	it('is wrong_tools before wrong_answer', () => {
		const result = score(evalCase, [searched('doc-02'), sum('1 + 1')], '2');
		expect(result).toMatchObject({ tools: false, retrieval: true, cause: 'wrong_tools' });
		expect(result.reason).toBe('Called search_docs, calculator; expected search_docs.');
		expect(score({ expectedCalls: [] }, [sum('1 + 1')], '2').reason).toBe(
			'Called calculator; expected no tool.'
		);
		expect(score({ expectedCalls: [C] }, [], '2').reason).toBe('Called no tool; expected calculator.');
	});

	it('is wrong_answer when only the answer is wrong', () => {
		const result = score(evalCase, [searched('doc-02')], '43');
		expect(result).toMatchObject({ tools: true, retrieval: true, cause: 'wrong_answer' });
		expect(result.reason).toBe('Expected 42; the answer does not give it.');
	});

	it('is null for a pass, even when the tool calls differ', () => {
		const result = score(evalCase, [searched('doc-02'), sum('6 * 7')]);
		expect(result).toMatchObject({ pass: true, tools: false, cause: null, reason: '' });
	});

	it('has a label for every cause', () => {
		expect(CAUSE_TEXT).toEqual({
			no_answer: 'No answer',
			tool_error: 'A tool call failed',
			retrieval_miss: 'Relevant document not retrieved',
			wrong_tools: 'Tool calls differ from expected',
			wrong_answer: 'Wrong answer'
		});
	});
});

describe('summarize', () => {
	it('counts each score over the cases that have it', () => {
		const results = [
			score({ expectedCalls: [S], relevantDocIds: ['doc-02'] }, [searched('doc-02')]),
			score({ expectedCalls: [C] }, [sum('6 * 7')], '41'),
			score({}, [], '42'),
			score({ expectedCalls: [] }, [searched('doc-01')], '40')
		];
		expect(summarize(results)).toEqual({
			pass: { count: 2, of: 4 },
			tools: { count: 2, of: 3 },
			retrieval: { count: 1, of: 1 },
			causes: { no_answer: 0, tool_error: 0, retrieval_miss: 0, wrong_tools: 1, wrong_answer: 1 }
		});
	});

	it('gives zeros for no results', () => {
		expect(summarize([])).toEqual({
			pass: { count: 0, of: 0 },
			tools: { count: 0, of: 0 },
			retrieval: { count: 0, of: 0 },
			causes: { no_answer: 0, tool_error: 0, retrieval_miss: 0, wrong_tools: 0, wrong_answer: 0 }
		});
	});
});
