import type { z } from 'zod';

export type StopReason = 'answer' | 'step_limit' | 'aborted' | 'model_error' | 'repeated_call';

// args is unknown: the model is untrusted, tools validate before running.
export type ModelTurn =
	| { kind: 'call'; tool: string; args: unknown }
	| { kind: 'answer'; text: string };

export type Step =
	| { kind: 'call'; tool: string; args: unknown; ok: true; result: unknown }
	| { kind: 'call'; tool: string; args: unknown; ok: false; error: string }
	| { kind: 'answer'; text: string };

export type Trace = {
	question: string;
	model: string;
	steps: Step[];
	stop: StopReason;
	error?: string;
};

export type Tool = {
	name: string;
	description: string;
	schema: z.ZodType;
	run: (args: unknown) => unknown | Promise<unknown>;
};

export type Model = {
	id: string;
	next(input: {
		question: string;
		steps: Step[];
		tools: Tool[];
		signal?: AbortSignal;
	}): Promise<ModelTurn>;
};

export type Doc = { id: string; title: string; text: string };

export type Passage = { id: string; title: string; text: string; score: number };
