import type { Trace } from '../core/types.ts';
import type { CaseResult, EvalCase, Expectation, Summary } from './types.ts';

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

// A run that did not end with an answer has no answer, whatever its tool results say.
export function scoreCase(evalCase: EvalCase, trace: Trace): CaseResult {
	const last = trace.steps.at(-1);
	const actual = trace.stop === 'answer' && last?.kind === 'answer' ? last.text : '';
	const answered = actual.trim() !== '';
	return {
		id: evalCase.id,
		pass: answered && checkAnswer(evalCase.expected, actual),
		expected: expectedText(evalCase.expected),
		actual,
		trace
	};
}

export function summarize(results: CaseResult[]): Summary {
	return {
		pass: { count: results.filter((result) => result.pass).length, of: results.length }
	};
}
