import { runAgent } from '../core/agent.ts';
import type { Model, Passage, Tool } from '../core/types.ts';
import { scoreCase, summarize } from './scorers.ts';
import type { CaseResult, EvalCase, Snapshot, Summary } from './types.ts';

// Runs the cases in order. The model is given the question and nothing else from the case.
export async function runSuite(opts: {
	cases: EvalCase[];
	model: Model;
	tools: Tool[];
	signal?: AbortSignal;
	onResult?: (result: CaseResult, index: number) => void;
}): Promise<{ results: CaseResult[]; summary: Summary | null }> {
	const { cases, model, tools, signal, onResult } = opts;
	const results: CaseResult[] = [];
	for (const [index, evalCase] of cases.entries()) {
		if (signal?.aborted) break;
		const trace = await runAgent({ question: evalCase.question, model, tools, signal });
		if (trace.stop === 'aborted') break;
		const result = scoreCase(evalCase, trace);
		results.push(result);
		onResult?.(result, index);
		// Give the page a turn to repaint and to hear a Stop press.
		await new Promise<void>((resolve) => setTimeout(resolve, 0));
	}
	// Scores for part of the suite would not be comparable, so a run cut short has none.
	return { results, summary: results.length === cases.length ? summarize(results) : null };
}

export function toSnapshot(model: string, results: CaseResult[], summary: Summary): Snapshot {
	return {
		model,
		summary,
		cases: results.map(({ id, pass, tools, retrieval, cause, trace }) => {
			const calls = trace.steps.filter((step) => step.kind === 'call');
			return {
				id,
				pass,
				tools,
				retrieval,
				cause,
				retrieved: calls.flatMap((step) =>
					step.ok && step.tool === 'search_docs' && Array.isArray(step.result)
						? (step.result as Passage[]).map((passage) => passage.id)
						: []
				),
				calls: calls.map(({ tool, args }) => ({ tool, args }))
			};
		})
	};
}
