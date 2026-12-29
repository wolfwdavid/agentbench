import type { Step, Trace } from '../core/types.ts';
import type {
	CaseResult,
	Cause,
	Count,
	EvalCase,
	ExpectedCall,
	Expectation,
	Summary
} from './types.ts';

export const CAUSE_TEXT: Record<Cause, string> = {
	no_answer: 'No answer',
	tool_error: 'A tool call failed',
	retrieval_miss: 'Relevant document not retrieved',
	wrong_tools: 'Tool calls differ from expected',
	wrong_answer: 'Wrong answer'
};

const ISO_DATE = /\d{4}-\d{2}-\d{2}/g;
const DOC_ID = /doc-\d+/g;
const NUMBER = /-?\d+(?:\.\d+)?/g;
const LETTER_OR_DIGIT = /[a-z0-9]/i;

// shortcut: numbers with thousands separators are not read, upgrade when a case needs a value of 1000 or more.
function lastNumber(text: string): number | undefined {
	const plain = text.replace(ISO_DATE, ' ').replace(DOC_ID, ' ');
	let last: number | undefined;
	for (const match of plain.matchAll(NUMBER)) {
		// "7th" and "12.5x" are not numbers.
		if (LETTER_OR_DIGIT.test(plain.charAt(match.index + match[0].length))) continue;
		const before = plain.charAt(match.index - 1);
		// In "10-3" and "a-3" the hyphen joins two things; it is not a minus sign.
		const joined = match[0].startsWith('-') && (before === '.' || LETTER_OR_DIGIT.test(before));
		last = Number(joined ? match[0].slice(1) : match[0]);
	}
	return last;
}

function normalise(text: string): string {
	return text
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, ' ')
		.trim();
}

// Whole-answer comparisons only: no test here asks whether the answer merely contains the value.
export function checkAnswer(expected: Expectation, text: string): boolean {
	if (text.trim() === '') return false;
	switch (expected.type) {
		case 'number': {
			const found = lastNumber(text);
			return found !== undefined && Math.abs(found - expected.value) <= (expected.tolerance ?? 1e-9);
		}
		case 'date':
			return text.match(ISO_DATE)?.at(-1) === expected.value;
		case 'exact':
			return normalise(text) === normalise(expected.value);
		case 'oneOf': {
			const given = normalise(text);
			return expected.values.some((value) => normalise(value) === given);
		}
	}
}

function expectedText(expected: Expectation): string {
	if (expected.type === 'number') return String(expected.value);
	return expected.type === 'oneOf' ? expected.values.join(' | ') : expected.value;
}

type Call = Extract<Step, { kind: 'call' }>;

// JSON with object keys sorted, so two argument objects compare equal whatever their key order.
function canonical(value: unknown): string | undefined {
	return JSON.stringify(value, (_key, inner: unknown) =>
		typeof inner === 'object' && inner !== null && !Array.isArray(inner)
			? Object.fromEntries(
					Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
				)
			: inner
	);
}

// Exactly the expected calls, in any order: no extra call, no missing call, no failed call.
function callsMatch(expected: ExpectedCall[], calls: Call[]): boolean {
	if (calls.length !== expected.length || calls.some((call) => !call.ok)) return false;
	const free = [...calls];
	const take = (matches: (call: Call) => boolean): boolean => {
		const position = free.findIndex(matches);
		if (position === -1) return false;
		free.splice(position, 1);
		return true;
	};
	// Calls with fixed arguments first, so a name-only call cannot use up the step they need.
	const fixed = expected.filter((want) => 'args' in want);
	const named = expected.filter((want) => !('args' in want));
	return (
		fixed.every((want) =>
			take((call) => call.tool === want.tool && canonical(call.args) === canonical(want.args))
		) && named.every((want) => take((call) => call.tool === want.tool))
	);
}

// The ids of every passage a successful search returned.
function retrievedIds(calls: Call[]): string[] {
	return calls.flatMap((call) =>
		call.tool === 'search_docs' && call.ok && Array.isArray(call.result)
			? call.result.flatMap((passage: unknown) =>
					typeof passage === 'object' &&
					passage !== null &&
					'id' in passage &&
					typeof passage.id === 'string'
						? [passage.id]
						: []
				)
			: []
	);
}

const list = (items: string[], none: string): string => (items.length > 0 ? items.join(', ') : none);

// Reads the case and the trace only. A run that did not end with an answer gets no credit on any score.
export function scoreCase(evalCase: EvalCase, trace: Trace): CaseResult {
	const last = trace.steps.at(-1);
	const actual = trace.stop === 'answer' && last?.kind === 'answer' ? last.text : '';
	const answered = actual.trim() !== '';
	const calls = trace.steps.filter((step) => step.kind === 'call');
	const retrieved = retrievedIds(calls);
	const { expectedCalls, relevantDocIds } = evalCase;
	const expected = expectedText(evalCase.expected);

	const pass = answered && checkAnswer(evalCase.expected, actual);
	const tools = expectedCalls === undefined ? null : answered && callsMatch(expectedCalls, calls);
	const found = new Set(retrieved);
	const retrieval =
		relevantDocIds === undefined ? null : answered && relevantDocIds.some((id) => found.has(id));

	let cause: Cause | null = null;
	let reason = '';
	const failedCall = calls.find((call) => !call.ok);
	if (pass) {
		// Nothing went wrong that changed the outcome.
	} else if (!answered) {
		cause = 'no_answer';
		reason =
			trace.stop === 'answer'
				? 'The answer was empty.'
				: `The run ended without an answer (${trace.stop}).`;
	} else if (failedCall && !failedCall.ok) {
		cause = 'tool_error';
		reason = `A tool call failed: ${failedCall.error}`;
	} else if (retrieval === false) {
		cause = 'retrieval_miss';
		reason = `Retrieved ${list(retrieved, 'nothing')}; a relevant document is ${(relevantDocIds ?? []).join(', ')}.`;
	} else if (tools === false) {
		cause = 'wrong_tools';
		const called = calls.map((call) => call.tool);
		const wanted = (expectedCalls ?? []).map((want) => want.tool);
		reason = `Called ${list(called, 'no tool')}; expected ${list(wanted, 'no tool')}.`;
	} else {
		cause = 'wrong_answer';
		reason = `Expected ${expected}; the answer does not give it.`;
	}

	return { id: evalCase.id, pass, tools, retrieval, cause, expected, actual, reason, trace };
}

// Counts true over the results that take part in a score (those where it is not null).
function count(flags: (boolean | null)[]): Count {
	return {
		count: flags.filter((flag) => flag === true).length,
		of: flags.filter((flag) => flag !== null).length
	};
}

export function summarize(results: CaseResult[]): Summary {
	const causes: Record<Cause, number> = {
		no_answer: 0,
		tool_error: 0,
		retrieval_miss: 0,
		wrong_tools: 0,
		wrong_answer: 0
	};
	for (const result of results) if (result.cause !== null) causes[result.cause]++;
	return {
		pass: count(results.map((result) => result.pass)),
		tools: count(results.map((result) => result.tools)),
		retrieval: count(results.map((result) => result.retrieval)),
		causes
	};
}
