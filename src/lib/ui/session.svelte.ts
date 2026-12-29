import type { ANTHROPIC_MODELS } from '#lib/core/models/anthropic.ts';

// Module memory only: this keeps the key across the Ask and Evaluation pages and loses it on reload.
export const session = $state<{
	choice: 'rules' | (typeof ANTHROPIC_MODELS)[number];
	apiKey: string;
}>({ choice: 'rules', apiKey: '' });
