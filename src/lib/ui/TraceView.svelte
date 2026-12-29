<script lang="ts" module>
	import { MAX_STEPS } from '#lib/core/agent.ts';
	import type { Passage, Step, StopReason } from '#lib/core/types.ts';

	export const STOP_TEXT: Record<StopReason, string> = {
		answer: 'Stopped: the agent gave an answer.',
		step_limit: `Stopped: reached the step limit of ${MAX_STEPS} steps.`,
		aborted: 'Stopped: cancelled.',
		model_error: 'Stopped: the model failed.',
		repeated_call: 'Stopped: the agent repeated a tool call.'
	};
</script>

<script lang="ts">
	let { steps, stop, error }: { steps: Step[]; stop: StopReason | null; error?: string } =
		$props();
</script>

<ol aria-label="Agent steps">
	{#each steps as step, index (index)}
		<li>
			{#if step.kind === 'answer'}
				<p>Answer: {step.text}</p>
			{:else}
				<p>Step {index + 1}: {step.tool}</p>
				<p>Arguments</p>
				<pre>{JSON.stringify(step.args, null, 2)}</pre>
				{#if step.ok && step.tool === 'search_docs' && Array.isArray(step.result)}
					<p>Passages retrieved</p>
					<ol class="passages">
						{#each step.result as Passage[] as passage (passage.id)}
							<li>
								<p>{passage.id}: {passage.title} (score {passage.score})</p>
								<p>{passage.text}</p>
							</li>
						{:else}
							<li>No passages matched.</li>
						{/each}
					</ol>
				{:else if step.ok}
					<p>Result</p>
					<pre>{JSON.stringify(step.result, null, 2)}</pre>
				{:else}
					<p>Error: {step.error}</p>
				{/if}
			{/if}
		</li>
	{/each}
</ol>

{#if stop}
	<p>{STOP_TEXT[stop]}{error ? ` ${error}` : ''}</p>
{/if}

<style>
	ol {
		list-style: none;
		padding: 0;
	}

	ol.passages {
		list-style: decimal;
		padding-left: 2rem;
	}

	pre {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
</style>
