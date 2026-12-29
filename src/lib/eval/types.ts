import type { Trace } from '../core/types.ts';

export type Category =
	| 'arithmetic'
	| 'lookup'
	| 'date'
	| 'multi-step'
	| 'no-tool'
	| 'not-in-docs'
	| 'injection';

export type Expectation =
	| { type: 'number'; value: number; tolerance?: number }
	| { type: 'date'; value: string }
	| { type: 'exact'; value: string }
	| { type: 'oneOf'; values: string[] };

// Without args, any arguments match: the wording of a query or a sum is the agent's choice.
export type ExpectedCall = { tool: string; args?: unknown };

export type EvalCase = {
	id: string;
	category: Category;
	question: string;
	expected: Expectation;
	// An absent key means the case is left out of that score; an empty list means no call is expected.
	expectedCalls?: ExpectedCall[];
	relevantDocIds?: string[];
	// An answer the check must reject.
	knownWrong: string;
};

export type CaseResult = {
	id: string;
	pass: boolean;
	expected: string;
	actual: string;
	trace: Trace;
};

export type Count = { count: number; of: number };

export type Summary = { pass: Count };
