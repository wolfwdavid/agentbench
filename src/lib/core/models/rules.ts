import type { Model, Step } from '../types.ts';

// shortcut: reads operators between numerals only, not arithmetic written in words; upgrade when word problems must work.
function findExpressions(question: string): string[] {
	const withoutDates = question.replace(/\d{4}-\d{2}-\d{2}/g, ' ');
	return (withoutDates.match(/[\d.+\-*/() ]+/g) ?? [])
		.map((run) => run.trim().replace(/\.+$/, '').trim())
		.filter((run) => /\d[ ()]*[+\-*/][ ()-]*\d/.test(run));
}

function expressionOf(step: Step): string | undefined {
	if (step.kind !== 'call' || step.tool !== 'calculator') return undefined;
	const args = step.args;
	return typeof args === 'object' &&
		args !== null &&
		'expression' in args &&
		typeof args.expression === 'string'
		? args.expression
		: undefined;
}

// A fixed policy, not a language model: the same question and steps always give the same turn.
export const rulesModel: Model = {
	id: 'rules',
	async next({ question, steps }) {
		const last = steps.at(-1);
		if (last?.kind === 'call' && !last.ok) {
			return { kind: 'answer', text: `I could not work that out: ${last.error}` };
		}

		const used = steps.map(expressionOf);
		const expression = findExpressions(question).find((found) => !used.includes(found));
		if (expression !== undefined) {
			return { kind: 'call', tool: 'calculator', args: { expression } };
		}

		const results = steps.flatMap((step) =>
			step.kind === 'call' && step.ok && step.tool === 'calculator'
				? [`${expressionOf(step)} = ${String(step.result)}`]
				: []
		);
		if (results.length > 0) return { kind: 'answer', text: results.join('; ') };

		return { kind: 'answer', text: 'I have no rule for that question.' };
	}
};
