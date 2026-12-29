<script lang="ts">
	import type { Passage, Step, StopReason } from '#lib/core/types.ts';
	import { stopText } from './stopText.ts';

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
	<p>{stopText(stop, steps.length)}{error ? ` ${error}` : ''}</p>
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
