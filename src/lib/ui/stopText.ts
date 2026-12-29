import type { StopReason } from '../core/types.ts';

export function stopText(stop: StopReason, steps: number): string {
	switch (stop) {
		case 'answer':
			return 'Stopped: the agent gave an answer.';
		case 'step_limit':
			// At the limit the loop has pushed exactly one step per turn, so the number of steps is the limit that run used.
			return `Stopped: reached the step limit of ${steps} steps.`;
		case 'aborted':
			return 'Stopped: cancelled.';
		case 'model_error':
			return 'Stopped: the model failed.';
		case 'repeated_call':
			return 'Stopped: the agent repeated a tool call.';
	}
}
