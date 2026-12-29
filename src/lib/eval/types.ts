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

// The first thing that went wrong in a failing case.
export type Cause = 'no_answer' | 'tool_error' | 'retrieval_miss' | 'wrong_tools' | 'wrong_answer';

export type CaseResult = {
	id: string;
	pass: boolean;
	// null: the case does not take part in that score.
	tools: boolean | null;
	retrieval: boolean | null;
	cause: Cause | null;
	expected: string;
	actual: string;
	reason: string;
	trace: Trace;
};

export type Count = { count: number; of: number };

export type Summary = {
	pass: Count;
	tools: Count;
	retrieval: Count;
	causes: Record<Cause, number>;
};

// What the committed results file holds: flags, document ids and tool calls. No tool result,
// passage, answer or reason text, and no timing.
export type Snapshot = {
	model: string;
	summary: Summary;
	cases: {
		id: string;
		pass: boolean;
		tools: boolean | null;
		retrieval: boolean | null;
		cause: Cause | null;
		retrieved: string[];
		calls: { tool: string; args: unknown }[];
	}[];
};
