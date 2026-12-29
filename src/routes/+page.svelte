<script lang="ts">
	import { runAgent } from '#lib/core/agent.ts';
	import { rulesModel } from '#lib/core/models/rules.ts';
	import { tools } from '#lib/core/tools.ts';
	import type { Step, StopReason } from '#lib/core/types.ts';
	import TraceView, { STOP_TEXT } from '#lib/ui/TraceView.svelte';

	let question = $state('');
	let steps = $state<Step[]>([]);
	let stop = $state<StopReason | null>(null);
	let error = $state<string | undefined>();
	let status = $state('');
	// Set once the page is interactive, so nothing types into a form that cannot answer yet.
	let form: HTMLFormElement;

	$effect(() => {
		form.dataset.ready = '';
	});

	async function ask(event: SubmitEvent) {
		event.preventDefault();
		steps = [];
		stop = null;
		error = undefined;
		status = 'Run started.';
		const trace = await runAgent({
			question,
			model: rulesModel,
			tools,
			onStep: (step) => {
				steps.push(step);
				const what =
					step.kind === 'answer' ? 'answer' : `${step.tool}${step.ok ? '' : ' failed'}`;
				status = `Step ${steps.length}: ${what}`;
			}
		});
		stop = trace.stop;
		error = trace.error;
		status = `Run finished. ${STOP_TEXT[trace.stop]}`;
	}
</script>

<svelte:head>
	<title>agentbench</title>
</svelte:head>

<h1>agentbench</h1>
<p>A tool-using agent you can watch step by step.</p>
<p>
	Built-in model: rule-based policy, not a language model. It follows fixed rules and gives the
	same steps every time.
</p>

<form bind:this={form} onsubmit={ask}>
	<label for="question">Your question</label>
	<input id="question" bind:value={question} required maxlength="300" autocomplete="off" />
	<button type="submit">Ask</button>
</form>

<p role="status">{status}</p>

<TraceView {steps} {stop} {error} />

<style>
	label {
		display: block;
	}

	input {
		width: min(100%, 30rem);
		font: inherit;
	}

	button {
		font: inherit;
	}
</style>
