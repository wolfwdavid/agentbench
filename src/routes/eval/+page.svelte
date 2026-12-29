<script lang="ts">
	import { rulesModel } from '#lib/core/models/rules.ts';
	import { tools } from '#lib/core/tools.ts';
	import { cases } from '#lib/data/cases.ts';
	import { runSuite } from '#lib/eval/runner.ts';
	import type { CaseResult, Summary } from '#lib/eval/types.ts';

	let results = $state<CaseResult[]>([]);
	let summary = $state<Summary | null>(null);
	let stopped = $state(false);
	let status = $state('');
	let running = $state(false);
	let controller: AbortController | undefined;
	// Set once the page is interactive, so nothing presses a button that cannot answer yet.
	let button: HTMLButtonElement;

	$effect(() => {
		button.dataset.ready = '';
		return () => controller?.abort();
	});

	async function run() {
		// The same button stops a run in progress.
		if (running) {
			controller?.abort();
			return;
		}
		controller = new AbortController();
		running = true;
		results = [];
		summary = null;
		stopped = false;
		status = 'Suite started.';
		const outcome = await runSuite({
			cases,
			model: rulesModel,
			tools,
			signal: controller.signal,
			onResult: (result, index) => {
				results.push(result);
				status = `Running case ${index + 1} of ${cases.length}.`;
			}
		});
		summary = outcome.summary;
		stopped = outcome.summary === null;
		status = outcome.summary
			? `Suite finished: ${outcome.summary.pass.count} of ${outcome.summary.pass.of} passed.`
			: `Suite stopped after ${outcome.results.length} of ${cases.length} cases.`;
		running = false;
	}
</script>

<svelte:head>
	<title>Evaluation - agentbench</title>
</svelte:head>

<h1>Evaluation suite</h1>
<p>
	{cases.length} fixed cases run against the built-in model, a rule-based policy, not a language model.
	No key is needed and nothing leaves the page.
</p>

<button type="button" bind:this={button} onclick={run}>{running ? 'Stop' : 'Run suite'}</button>

<p role="status">{status}</p>

<h2>Scores</h2>
{#if summary}
	<p>Pass rate: {summary.pass.count} of {summary.pass.of}</p>
{:else if running}
	<p>Scores appear when the run is complete.</p>
{:else if stopped}
	<p>Scores are shown only for a complete run.</p>
{:else}
	<p>Not run yet.</p>
{/if}

{#if results.length > 0}
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="scroll" role="region" aria-label="Results table" tabindex="0">
		<table>
			<caption>Results for each case</caption>
			<thead>
				<tr>
					<th scope="col">Case</th>
					<th scope="col">Question</th>
					<th scope="col">Expected</th>
					<th scope="col">Actual</th>
					<th scope="col">Result</th>
				</tr>
			</thead>
			<tbody>
				{#each results as result, index (result.id)}
					<tr>
						<th scope="row">{result.id}</th>
						<td>{cases[index].question}</td>
						<td>{result.expected}</td>
						<td>{result.actual === '' ? '(no answer)' : result.actual}</td>
						<td>{result.pass ? 'Pass' : 'Fail'}</td>
					</tr>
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
		border: 1px solid;
		padding: 0.25rem 0.5rem;
		text-align: start;
		vertical-align: top;
	}

	tbody th {
		white-space: nowrap;
	}
</style>
