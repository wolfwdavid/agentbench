import { describe, expect, it } from 'vitest';
import { stopText } from './stopText.ts';

describe('stopText', () => {
	it('names the number of steps a run stopped at the limit took', () => {
		expect(stopText('step_limit', 6)).toBe('Stopped: reached the step limit of 6 steps.');
		expect(stopText('step_limit', 3)).toContain('3 steps');
		expect(stopText('step_limit', 3)).not.toContain('6');
	});

	it('keeps the other four sentences', () => {
		expect(stopText('answer', 2)).toBe('Stopped: the agent gave an answer.');
		expect(stopText('aborted', 0)).toBe('Stopped: cancelled.');
		expect(stopText('model_error', 1)).toBe('Stopped: the model failed.');
		expect(stopText('repeated_call', 4)).toBe('Stopped: the agent repeated a tool call.');
	});
});
