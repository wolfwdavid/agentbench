import { callTool } from './tools.ts';
import type { Model, ModelTurn, Step, StopReason, Tool, Trace } from './types.ts';

export const MAX_STEPS = 6;

// Resolves with a trace for every outcome; a failing model or tool is a stop reason or a step, not a rejection.
export async function runAgent(opts: {
	question: string;
	model: Model;
	tools: Tool[];
	maxSteps?: number;
	signal?: AbortSignal;
	onStep?: (step: Step) => void;
}): Promise<Trace> {
	const { question, model, tools, maxSteps = MAX_STEPS, signal, onStep } = opts;
	const steps: Step[] = [];
	let callbackError: string | undefined;
	const end = (stop: StopReason, error = callbackError): Trace => ({
		question,
		model: model.id,
		steps,
		stop,
		...(error === undefined ? {} : { error })
	});
	const push = (step: Step) => {
		steps.push(step);
		try {
			onStep?.(step);
		} catch (error) {
			// A failing listener must not lose the run: note the first failure and carry on.
			callbackError ??= `step callback failed: ${error instanceof Error ? error.message : String(error)}`;
		}
	};

	for (let count = 0; count < maxSteps; count++) {
		if (signal?.aborted) return end('aborted');

		let turn: ModelTurn;
		let key: string;
		try {
			turn = await model.next({ question, steps, tools, signal });
			// Inside the try: arguments that cannot be serialised are the model's fault.
			key = turn.kind === 'call' ? JSON.stringify(turn.args) : '';
		} catch (error) {
			if (signal?.aborted) return end('aborted');
			return end('model_error', error instanceof Error ? error.message : String(error));
		}

		if (turn.kind === 'answer') {
			push({ kind: 'answer', text: turn.text });
			return end('answer');
		}

		const tool = turn.tool;
		if (
			steps.some(
				(step) => step.kind === 'call' && step.tool === tool && JSON.stringify(step.args) === key
			)
		) {
			return end('repeated_call');
		}
		push(await callTool(tools, tool, turn.args));
	}

	return end('step_limit');
}
