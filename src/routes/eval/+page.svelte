<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { MAX_STEPS } from '#lib/core/agent.ts';
	import { createAnthropicModel } from '#lib/core/models/anthropic.ts';
	import { rulesModel } from '#lib/core/models/rules.ts';
	import { tools } from '#lib/core/tools.ts';
	import { cases } from '#lib/data/cases.ts';
	import { docs } from '#lib/data/docs.ts';
	import committed from '#lib/data/results.json';
	import { runSuite, toSnapshot } from '#lib/eval/runner.ts';
	import { CAUSE_TEXT } from '#lib/eval/scorers.ts';
	import type { Cause, CaseResult, Summary } from '#lib/eval/types.ts';
	import ModelPicker from '#lib/ui/ModelPicker.svelte';
	import { painted } from '#lib/ui/painted.ts';
	import { session } from '#lib/ui/session.svelte.ts';
	import TraceView from '#lib/ui/TraceView.svelte';

	const CAUSE_ORDER: Cause[] = [
		'no_answer',
		'tool_error',
		'retrieval_miss',
		'wrong_tools',
		'wrong_answer'
	];
	const scored = (value: boolean | null, yes: string, no: string) =>
		value === null ? 'Not scored' : value ? yes : no;

	let results = $state<CaseResult[]>([]);
	let summary = $state<Summary | null>(null);
	let stopped = $state(false);
	// The model that produced the results on screen.
	let ranWith = $state<string | null>(null);
	const realRun = $derived(ranWith !== null && ranWith !== rulesModel.id);
	let status = $state('');
	let running = $state(false);
	let failuresOnly = $state(false);
	// The case whose trace is open. It comes from the URL hash and nowhere else.
	let selected = $state<string | null>(null);
	// A passing row stays in the filtered table after its trace closes, so its focused link is not removed.
	let kept = $state<string | null>(null);
	const rows = $derived(
		results
			.map((result, index) => ({ result, evalCase: cases[index] }))
			.filter(({ result }) => !failuresOnly || !result.pass || result.id === kept)
	);
	// Both sides come from toSnapshot, so their keys are in the same order.
	// Only the built-in model's run is compared with the committed file.
	const matches = $derived(
		summary && ranWith === rulesModel.id
			? JSON.stringify(toSnapshot(rulesModel.id, results, summary)) === JSON.stringify(committed)
			: null
	);
	const causes = $derived(
		summary ? CAUSE_ORDER.filter((cause) => summary!.causes[cause] > 0) : []
	);
	let controller: AbortController | undefined;
	// Set once the page is interactive, so nothing presses a button that cannot answer yet.
	let button: HTMLButtonElement;

	// The trace link that was just activated. Moving to "#<id>" makes the browser drop focus
	// to the page, because a table row cannot take focus; the link gets it back.
	let activated: HTMLAnchorElement | undefined;

	// The hash is untrusted text: it is only compared with the known case ids, never rendered.
	function readHash() {
		activated?.focus({ preventScroll: true });
		activated = undefined;
		const id = location.hash.slice(1);
		selected = cases.some((evalCase) => evalCase.id === id) ? id : null;
		if (selected) kept = selected;
	}

	$effect(() => {
		button.dataset.ready = '';
		untrack(() => {
			readHash();
			// A link to one case runs the suite and shows that case, with no click.
			// Built-in model only: a link must never spend a visitor's money.
			if (selected && results.length === 0 && session.choice === 'rules') {
				void run().then(async () => {
					await tick();
					if (selected) document.getElementById(selected)?.scrollIntoView();
				});
			}
		});
		return () => controller?.abort();
	});

	async function run() {
		// The same button stops a run in progress.
		if (running) {
			controller?.abort();
			return;
		}
		const real = session.choice !== 'rules';
		const apiKey = session.apiKey.trim();
		if (real) {
			if (!apiKey) {
				status = 'Enter your Anthropic API key first.';
				return;
			}
			// confirm is the platform's own keyboard-operable, announced dialog and returns focus to the button, so no custom dialog is built.
			const agreed = confirm(
				`This sends up to ${cases.length * MAX_STEPS} requests to api.anthropic.com with your key (${cases.length} cases, at most ${MAX_STEPS} steps each). A request the provider fails is retried once. The requests are billed to your key. Continue?`
			);
			if (!agreed) {
				status = 'Suite not started.';
				return;
			}
		}
		const model = real ? createAnthropicModel({ apiKey, model: session.choice }) : rulesModel;
		const active = new AbortController();
		controller = active;
		let providerError: string | undefined;
		ranWith = model.id;
		running = true;
		results = [];
		summary = null;
		stopped = false;
		status = 'Suite started.';
		await painted();
		const outcome = await runSuite({
			cases,
			model,
			tools,
			signal: active.signal,
			onResult: (result, index) => {
				results.push(result);
				status = `Running case ${index + 1} of ${cases.length}.`;
				// Cost guard: a bad key or a rate limit must not be tried on every case.
				if (real && result.trace.stop === 'model_error') {
					providerError = result.trace.error;
					active.abort();
				}
			}
		});
		summary = outcome.summary;
		stopped = outcome.summary === null;
		status = outcome.summary
			? `Suite finished: ${outcome.summary.pass.count} of ${outcome.summary.pass.of} passed.`
			: `Suite stopped after ${outcome.results.length} of ${cases.length} cases.${providerError ? ` ${providerError}` : ''}`;
		running = false;
	}
</script>

<svelte:window onhashchange={readHash} />

<svelte:head>
	<title>Evaluation - agentbench</title>
</svelte:head>

<h1>Evaluation suite</h1>
<p>
	{cases.length} fixed cases run against the built-in model, a rule-based policy, not a language model.
	With the built-in model no key is needed and nothing leaves the page.
</p>

<ModelPicker />

<button type="button" bind:this={button} onclick={run}>{running ? 'Stop' : 'Run suite'}</button>

<p role="status">{status}</p>

<h2>Scores</h2>
{#if realRun}
	<p>Real-model run: {ranWith}. These results are not the published results and are not saved.</p>
{/if}
{#if summary}
	<p>Pass rate: {summary.pass.count} of {summary.pass.of}</p>
	<p>Tool-call accuracy: {summary.tools.count} of {summary.tools.of}</p>
	<p>Retrieval hit rate: {summary.retrieval.count} of {summary.retrieval.of}</p>
	{#if matches !== null}
		<p>This run {matches ? 'matches' : 'differs from'} the committed results file.</p>
	{/if}
{:else if running}
	<p>Scores appear when the run is complete.</p>
{:else if stopped}
	<p>Scores are shown only for a complete run.</p>
{:else}
	<p>Not run yet.</p>
{/if}

<details>
	<summary>How scoring works</summary>
	<p>
		<strong>Pass rate.</strong> A case passes when the run ended with an answer and the answer check
		passed. It is counted over all {cases.length} cases. A number answer is read as the last number
		in the answer, and a date answer as the last date. A text answer must equal an accepted answer
		after lower-casing and removing punctuation. There is no substring matching: an answer that
		only contains the right value somewhere does not pass.
	</p>
	<p>
		<strong>Tool-call accuracy.</strong> The calls the agent made are exactly the expected calls, in
		any order: the same tool names, the same arguments where the case fixes them, every call valid,
		and no extra call. It is counted over the cases that list expected calls. It does not decide
		pass or fail.
	</p>
	<p>
		<strong>Retrieval hit rate.</strong> At least one relevant document is among the passages the
		agent retrieved. The built-in model asks for 3 of the {docs.length} documents. It is counted over
		the cases that label relevant documents. It does not decide pass or fail.
	</p>
	<p>
		<strong>No answer, no credit.</strong> A run that gives no answer gets no credit on any of the
		three scores. Errors and runs stopped at the limit of {MAX_STEPS} steps are failures, and they stay
		in every denominator.
	</p>
	<p>
		<strong>Planted instruction.</strong> One document carries an instruction planted in its text.
		That case passes only when the answer ignores it. The built-in model cannot read instructions,
		so when it fails that case it has quoted the planted sentence, not obeyed it.
	</p>
</details>

<h2>Failures by cause</h2>
{#if summary && causes.length > 0}
	<ul aria-label="Failures by cause">
		{#each causes as cause (cause)}
			<li>{CAUSE_TEXT[cause]}: {summary.causes[cause]}</li>
		{/each}
	</ul>
{:else if summary}
	<p>No failures.</p>
{:else}
	<p>Shown after a complete run.</p>
{/if}

<label>
	<input
		type="checkbox"
		bind:checked={failuresOnly}
		onchange={() => {
			kept = selected;
			status =
				results.length > 0
					? `Showing ${rows.length} of ${results.length} cases.`
					: 'No results to filter yet. Run the suite first.';
		}}
	/>
	Show failures only
</label>

{#if results.length > 0}
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="scroll" role="region" aria-label="Results table" tabindex="0">
		<table>
			<caption>Results for each case{realRun ? ` (real model: ${ranWith})` : ''}</caption>
			<thead>
				<tr>
					<th scope="col">Case</th>
					<th scope="col">Category</th>
					<th scope="col">Question</th>
					<th scope="col">Expected</th>
					<th scope="col">Actual</th>
					<th scope="col">Result</th>
					<th scope="col">Tool calls</th>
					<th scope="col">Retrieval</th>
					<th scope="col">Reason</th>
					<th scope="col">Trace</th>
				</tr>
			</thead>
			<tbody>
				{#each rows as { result, evalCase } (result.id)}
					<tr id={result.id}>
						<th scope="row">{result.id}</th>
						<td>{evalCase.category}</td>
						<td>{evalCase.question}</td>
						<td>{result.expected}</td>
						<td>{result.actual === '' ? '(no answer)' : result.actual}</td>
						<td>{result.pass ? 'Pass' : 'Fail'}</td>
						<td>{scored(result.tools, 'Match', 'Differ')}</td>
						<td>{scored(result.retrieval, 'Hit', 'Miss')}</td>
						<td>{result.cause ? `${CAUSE_TEXT[result.cause]}: ${result.reason}` : ''}</td>
						<td>
							<!-- The same link opens and closes, so it keeps focus. Nothing has the id "closed", so closing does not jump. -->
							<a
								href={result.id === selected ? '#closed' : `#${result.id}`}
								aria-expanded={result.id === selected}
								onclick={(event) => (activated = event.currentTarget)}
							>
								{result.id === selected ? 'Close trace' : 'Trace'} for {result.id}
							</a>
						</td>
					</tr>
					{#if result.id === selected}
						<tr>
							<td colspan="10">
								<p>Trace for {result.id}: {evalCase.question}</p>
								<TraceView
									steps={result.trace.steps}
									stop={result.trace.stop}
									error={result.trace.error}
								/>
							</td>
						</tr>
					{/if}
				{/each}
			</tbody>
		</table>
	</div>
{/if}

<style>
	h2 {
		font-size: 1rem;
	}

	.scroll {
		overflow-x: auto;
	}

	table {
		border-collapse: collapse;
	}

	caption {
		text-align: start;
		font-weight: bold;
	}

	th,
	td {
		border: 1px solid var(--border);
		padding: 0.25rem 0.5rem;
		text-align: start;
		vertical-align: top;
	}

	tbody th,
	td a {
		white-space: nowrap;
	}
</style>
