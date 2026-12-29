<script lang="ts">
	import { MAX_STEPS } from '#lib/core/agent.ts';
	import { rulesModel } from '#lib/core/models/rules.ts';
	import { tools } from '#lib/core/tools.ts';
	import { cases } from '#lib/data/cases.ts';
	import { docs } from '#lib/data/docs.ts';
	import { runSuite } from '#lib/eval/runner.ts';
	import { CAUSE_TEXT } from '#lib/eval/scorers.ts';
	import type { Cause, CaseResult, Summary } from '#lib/eval/types.ts';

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
	let status = $state('');
	let running = $state(false);
	let failuresOnly = $state(false);
	const rows = $derived(
		results
			.map((result, index) => ({ result, evalCase: cases[index] }))
			.filter(({ result }) => !failuresOnly || !result.pass)
	);
	const causes = $derived(
		summary ? CAUSE_ORDER.filter((cause) => summary!.causes[cause] > 0) : []
	);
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
	<p>Tool-call accuracy: {summary.tools.count} of {summary.tools.of}</p>
	<p>Retrieval hit rate: {summary.retrieval.count} of {summary.retrieval.of}</p>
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
		onchange={() => (status = `Showing ${rows.length} of ${results.length} cases.`)}
	/>
	Show failures only
</label>

{#if results.length > 0}
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="scroll" role="region" aria-label="Results table" tabindex="0">
		<table>
			<caption>Results for each case</caption>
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
