import { z } from 'zod';
import { docs } from '../data/docs.ts';
import { buildIndex, search } from './retriever.ts';
import type { Step, Tool } from './types.ts';

export function defineTool<S extends z.ZodType>(tool: {
	name: string;
	description: string;
	schema: S;
	run: (args: z.infer<S>) => unknown | Promise<unknown>;
}): Tool {
	// Safe because callTool only passes run what this tool's own schema parsed.
	return tool as Tool;
}

// Never throws: every way a call can go wrong becomes a failed step the model can read.
export async function callTool(tools: Tool[], name: string, args: unknown): Promise<Step> {
	const fail = (error: string): Step => ({ kind: 'call', tool: name, args, ok: false, error });
	const tool = tools.find((candidate) => candidate.name === name);
	if (!tool) return fail(`unknown tool: ${name}`);
	const parsed = tool.schema.safeParse(args);
	if (!parsed.success) {
		const issues = parsed.error.issues.map(
			(issue) => `${issue.path.join('.') || 'arguments'}: ${issue.message}`
		);
		return fail(`invalid arguments: ${issues.join('; ')}`);
	}
	try {
		return { kind: 'call', tool: name, args, ok: true, result: await tool.run(parsed.data) };
	} catch (error) {
		return fail(error instanceof Error ? error.message : String(error));
	}
}

// Decimal numbers, + - * /, parentheses and unary minus, with the usual precedence.
export function evaluate(expression: string): number {
	let pos = 0;

	function fail(): never {
		throw new Error(
			pos < expression.length
				? `unexpected "${expression[pos]}" at position ${pos + 1}`
				: 'unexpected end of expression'
		);
	}

	function eat(char: string): boolean {
		while (expression[pos] === ' ') pos++;
		if (expression[pos] !== char) return false;
		pos++;
		return true;
	}

	function sum(): number {
		let value = product();
		for (;;) {
			if (eat('+')) value += product();
			else if (eat('-')) value -= product();
			else return value;
		}
	}

	function product(): number {
		let value = unary();
		for (;;) {
			if (eat('*')) value *= unary();
			else if (eat('/')) {
				const divisor = unary();
				if (divisor === 0) throw new Error('division by zero');
				value /= divisor;
			} else return value;
		}
	}

	function unary(): number {
		return eat('-') ? -unary() : atom();
	}

	function atom(): number {
		if (eat('(')) {
			const value = sum();
			if (!eat(')')) fail();
			return value;
		}
		const number = /\d+(\.\d+)?/y;
		number.lastIndex = pos;
		const match = number.exec(expression);
		if (!match) return fail();
		pos += match[0].length;
		return Number(match[0]);
	}

	const value = sum();
	while (expression[pos] === ' ') pos++;
	if (pos < expression.length) fail();
	const rounded = Math.round(value * 1e10) / 1e10;
	if (!Number.isFinite(rounded)) throw new Error('result is too large');
	return rounded;
}

export const calculator = defineTool({
	name: 'calculator',
	description: 'Work out an arithmetic expression with + - * / and parentheses.',
	schema: z.strictObject({ expression: z.string().min(1).max(200) }),
	run: ({ expression }) => evaluate(expression)
});

const index = buildIndex(docs);

export const searchDocs = defineTool({
	name: 'search_docs',
	description: 'Find the passages of the library handbook that best match a query.',
	schema: z.strictObject({
		query: z.string().min(1).max(300),
		k: z.number().int().min(1).max(5).default(3)
	}),
	run: ({ query, k }) => search(index, query, k)
});

const DAY_MS = 86400000;

// UTC midnight of an ISO date, or NaN when the calendar has no such day.
function utc(iso: string): number {
	const [year, month, day] = iso.split('-').map(Number);
	const time = Date.UTC(year, month - 1, day);
	return !Number.isNaN(time) && isoDate(time) === iso ? time : NaN;
}

function isoDate(time: number): string {
	return new Date(time).toISOString().slice(0, 10);
}

const date = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/, 'expected a date as YYYY-MM-DD')
	.refine((iso) => !Number.isNaN(utc(iso)), 'not a real calendar date');

export const dateMath = defineTool({
	name: 'date_math',
	description: 'Count the days between two dates, or add days to a date. Dates are YYYY-MM-DD.',
	schema: z.discriminatedUnion('op', [
		z.strictObject({ op: z.literal('diff_days'), from: date, to: date }),
		z.strictObject({
			op: z.literal('add_days'),
			date,
			days: z.number().int().min(-36500).max(36500)
		})
	]),
	run: (args) =>
		args.op === 'diff_days'
			? (utc(args.to) - utc(args.from)) / DAY_MS
			: isoDate(utc(args.date) + args.days * DAY_MS)
});

export const tools: Tool[] = [searchDocs, calculator, dateMath];
