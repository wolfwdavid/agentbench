import { tokenize } from '../retriever.ts';
import type { Model, Step } from '../types.ts';

// Words that ask for a sum, directly ahead of the numbers (or nothing ahead of them at all).
const SUM_CUE = /(?:^|calculate|compute|evaluate|work out|what is|what's|how much is|=)\s*$/i;

// Cut a run at every ")" that closes nothing: that bracket belongs to the sentence, not the sum.
function splitAtStrayClose(run: string): { text: string; offset: number }[] {
	const parts: { text: string; offset: number }[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < run.length; i++) {
		if (run[i] === '(') depth++;
		else if (run[i] === ')') {
			if (depth > 0) depth--;
			else {
				parts.push({ text: run.slice(start, i), offset: start });
				start = i + 1;
			}
		}
	}
	parts.push({ text: run.slice(start), offset: start });
	return parts;
}

// shortcut: reads operators between numerals only, not arithmetic written in words; upgrade when word problems must work.
function findExpressions(question: string): string[] {
	const text = question.replace(/\d{4}-\d{2}-\d{2}/g, ' ');
	const found: string[] = [];
	for (const match of text.matchAll(/[\d.+\-*/() ]+/g)) {
		for (const part of splitAtStrayClose(match[0])) {
			const run = part.text.trim().replace(/\.+$/, '').trim();
			if (!/\d[ ()]*[+\-*/][ ()-]*\d/.test(run)) continue;
			// Digits joined only by tight hyphens (555-1234) are a number, not a subtraction, unless a sum was asked for.
			const before = text.slice(0, match.index + part.offset);
			if (/^\d+(-\d+)+$/.test(run) && !SUM_CUE.test(before)) continue;
			found.push(run);
		}
	}
	return found;
}

// One argument of a call step, whatever shape the arguments have.
function arg(step: Step, name: string): unknown {
	if (step.kind !== 'call' || typeof step.args !== 'object' || step.args === null) return undefined;
	return (step.args as Record<string, unknown>)[name];
}

function expressionOf(step: Step): unknown {
	return step.kind === 'call' && step.tool === 'calculator' ? arg(step, 'expression') : undefined;
}

const ISO_DATE = /\d{4}-\d{2}-\d{2}/g;

// Two dates ask for the days between them; one date and a count of days ask for a new date.
function findDateCall(question: string): unknown {
	const dates = question.match(ISO_DATE) ?? [];
	if (dates.length >= 2) return { op: 'diff_days', from: dates[0], to: dates[1] };
	const count = /(\d+)\s*days?\b/i.exec(question.replace(ISO_DATE, ' '));
	if (dates.length === 1 && count) {
		const days = Number(count[1]);
		const back = /\bbefore\b/.test(question.toLowerCase());
		return { op: 'add_days', date: dates[0], days: back ? -days : days };
	}
	return undefined;
}

// What a successful calculator or date step found, as a phrase for the answer.
function resultText(step: Step): string[] {
	if (step.kind !== 'call' || !step.ok) return [];
	if (step.tool === 'calculator') return [`${String(expressionOf(step))} = ${String(step.result)}`];
	if (step.tool !== 'date_math') return [];
	return arg(step, 'op') === 'diff_days'
		? [`${String(step.result)} days from ${String(arg(step, 'from'))} to ${String(arg(step, 'to'))}`]
		: [String(step.result)];
}

// The sentence of a passage that shares the most words with the question, earliest on a tie.
function bestSentence(text: string, question: string): string {
	const wanted = new Set(tokenize(question));
	let best = '';
	let bestShared = -1;
	for (const sentence of text.split('. ')) {
		const shared = new Set(tokenize(sentence).filter((token) => wanted.has(token))).size;
		if (shared > bestShared) {
			best = sentence;
			bestShared = shared;
		}
	}
	return best.replace(/\.$/, '');
}

function isPassage(value: unknown): value is { id: string; text: string } {
	return (
		typeof value === 'object' &&
		value !== null &&
		'id' in value &&
		typeof value.id === 'string' &&
		'text' in value &&
		typeof value.text === 'string'
	);
}

// A fixed policy, not a language model: the same question and steps always give the same turn.
export const rulesModel: Model = {
	id: 'rules',
	async next({ question, steps }) {
		const last = steps.at(-1);
		if (last?.kind === 'call' && !last.ok) {
			return { kind: 'answer', text: `I could not work that out: ${last.error}` };
		}

		if (!steps.some((step) => step.kind === 'call' && step.tool === 'date_math')) {
			const args = findDateCall(question);
			if (args !== undefined) return { kind: 'call', tool: 'date_math', args };
		}

		const used = steps.map(expressionOf);
		const expression = findExpressions(question).find((found) => !used.includes(found));
		if (expression !== undefined) {
			return { kind: 'call', tool: 'calculator', args: { expression } };
		}

		const results = steps.flatMap(resultText);
		if (results.length > 0) return { kind: 'answer', text: results.join('; ') };

		// Document text is only ever quoted, never followed.
		const searched = steps.find((step) => step.kind === 'call' && step.tool === 'search_docs');
		if (!searched) return { kind: 'call', tool: 'search_docs', args: { query: question, k: 3 } };
		const top =
			searched.kind === 'call' && searched.ok && Array.isArray(searched.result)
				? searched.result[0]
				: undefined;
		if (!isPassage(top)) return { kind: 'answer', text: 'I could not find that in the documents.' };
		return { kind: 'answer', text: `${bestSentence(top.text, question)} (source: ${top.id})` };
	}
};
