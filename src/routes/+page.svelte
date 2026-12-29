<script lang="ts">
	import { runAgent } from '#lib/core/agent.ts';
	import { createAnthropicModel } from '#lib/core/models/anthropic.ts';
	import { rulesModel } from '#lib/core/models/rules.ts';
	import { tools } from '#lib/core/tools.ts';
	import type { Model, Step, StopReason } from '#lib/core/types.ts';
	import ModelPicker from '#lib/ui/ModelPicker.svelte';
	import { painted } from '#lib/ui/painted.ts';
	import { session } from '#lib/ui/session.svelte.ts';
	import { stopText } from '#lib/ui/stopText.ts';
	import TraceView from '#lib/ui/TraceView.svelte';

	const STEP_DELAY_MS = 600;

	const examples = [
		'What is 12 * (3 + 4)?',
		'How long can I borrow a DVD?',
		'How many days from 2026-01-01 to 2026-03-01?',
		'What is 1+1, 2+2, 3+3, 4+4, 5+5, 6+6 and 7+7?'
	];

	let question = $state('');
	let steps = $state<Step[]>([]);
	let stop = $state<StopReason | null>(null);
	let error = $state<string | undefined>();
	let status = $state('');
	let answeredBy = $state('');
	let running = $state(false);
	let controller: AbortController | undefined;
	// Set once the page is interactive, so nothing types into a form that cannot answer yet.
	let form: HTMLFormElement;

	$effect(() => {
		form.dataset.ready = '';
		return () => controller?.abort();
	});

	// A pause that ends early, by rejecting, when the run is cancelled.
	function wait(ms: number, signal?: AbortSignal): Promise<void> {
		return new Promise((resolve, reject) => {
			const cancel = () => {
				clearTimeout(timer);
				reject(new Error('cancelled'));
			};
			const timer = setTimeout(() => {
				signal?.removeEventListener('abort', cancel);
				resolve();
			}, ms);
			if (signal?.aborted) cancel();
			else signal?.addEventListener('abort', cancel, { once: true });
		});
	}

	// The built-in model, slowed down so each step can be seen and announced.
	const pacedModel: Model = {
		id: rulesModel.id,
		async next(input) {
			const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
			await wait(still ? 0 : STEP_DELAY_MS, input.signal);
			return rulesModel.next(input);
		}
	};

	function stopRun(event: MouseEvent) {
		if (!running) return;
		// The run ends, and the button is a submit button again, before the browser acts on this
		// click; without this the same click would start a new run.
		event.preventDefault();
		controller?.abort();
	}

	async function ask(event: SubmitEvent) {
		event.preventDefault();
		// Enter in the question box must not stop a run; only the Stop button does.
		if (running) return;
		const real = session.choice !== 'rules';
		const apiKey = session.apiKey.trim();
		if (real && !apiKey) {
			status = 'Enter your Anthropic API key first.';
			return;
		}
		// No pacing for a real model: the network is the pace.
		const model = real ? createAnthropicModel({ apiKey, model: session.choice }) : pacedModel;
		controller = new AbortController();
		running = true;
		steps = [];
		stop = null;
		error = undefined;
		status = 'Run started.';
		await painted();
		const trace = await runAgent({
			question,
			model,
			tools,
			signal: controller.signal,
			onStep: (step) => {
				steps.push(step);
				const what =
					step.kind === 'answer' ? 'answer' : `${step.tool}${step.ok ? '' : ' failed'}`;
				status = `Step ${steps.length}: ${what}`;
			}
		});
		stop = trace.stop;
		error = trace.error;
		answeredBy = real ? `real model ${trace.model}` : 'built-in rule-based policy';
		const detail = trace.stop === 'model_error' && trace.error ? ` ${trace.error}` : '';
		status = `Run finished. ${stopText(trace.stop, trace.steps.length)}${detail}`;
		running = false;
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
	<!-- Not required during a run, so Enter in an emptied box shows no validation message. -->
	<input id="question" bind:value={question} required={!running} maxlength="300" autocomplete="off" />
	<!-- One element, so focus stays on it: it submits when idle and only stops while a run is in progress. -->
	<button type={running ? 'button' : 'submit'} onclick={stopRun}>
		{running ? 'Stop' : 'Ask'}
	</button>
</form>

<h2>Try one of these</h2>
<ul>
	{#each examples as example (example)}
		<li><button type="button" onclick={() => (question = example)}>{example}</button></li>
	{/each}
</ul>

<!-- Outside the form: a password field in a submitted form makes browsers offer to save it, and the form's Tab order stays as it was. -->
<ModelPicker />

<p role="status">{status}</p>

{#if answeredBy}
	<p>Answered by: {answeredBy}</p>
{/if}

<TraceView {steps} {stop} {error} />

<style>
	label {
		display: block;
	}

	input {
		width: min(100%, 30rem);
	}

	h2 {
		font-size: 1rem;
	}

	ul {
		list-style: none;
		padding: 0;
	}

	li {
		margin-block: 0.25rem;
	}
</style>
