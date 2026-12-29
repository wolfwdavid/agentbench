import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { rulesModel } from '../core/models/rules.ts';
import { tools } from '../core/tools.ts';
import { cases } from '../data/cases.ts';
import { docs } from '../data/docs.ts';
import { runSuite, toSnapshot } from './runner.ts';
import type { Snapshot } from './types.ts';

const file = fileURLToPath(new URL('../data/results.json', import.meta.url));
const readme = fileURLToPath(new URL('../../../README.md', import.meta.url));

async function fresh() {
	const { results, summary } = await runSuite({ cases, model: rulesModel, tools });
	if (!summary) throw new Error('the suite did not finish');
	return { results, snapshot: toSnapshot('rules', results, summary) };
}

const committed = () => JSON.parse(readFileSync(file, 'utf8')) as Snapshot;

describe('committed results file', () => {
	it('equals a fresh run of the built-in model', async () => {
		const { snapshot } = await fresh();
		// Regenerate with UPDATE_RESULTS=1 pnpm test. The file is never edited by hand.
		if (process.env.UPDATE_RESULTS) {
			writeFileSync(file, JSON.stringify(snapshot, null, '\t') + '\n');
		}
		expect(snapshot).toEqual(committed());
	});

	it('holds flags, document ids and tool calls, and no document or answer text', async () => {
		const { results, snapshot } = await fresh();
		expect(snapshot.cases.map((entry) => entry.id)).toEqual(cases.map((entry) => entry.id));
		for (const entry of snapshot.cases) {
			expect(Object.keys(entry)).toEqual([
				'id',
				'pass',
				'tools',
				'retrieval',
				'cause',
				'retrieved',
				'calls'
			]);
		}
		const text = JSON.stringify(snapshot);
		expect(text).not.toContain('Books are lent');
		for (const doc of docs) expect(text).not.toContain(doc.text);
		for (const result of results) {
			// Short answers such as "84" also occur as tool arguments; a sentence must not.
			if (result.actual.includes(' ')) expect(text).not.toContain(result.actual);
			if (result.reason !== '') expect(text).not.toContain(result.reason);
		}
	});

	it('gives the README its three counts', () => {
		const { summary } = committed();
		const text = readFileSync(readme, 'utf8');
		expect(text).toContain(`Pass rate: ${summary.pass.count} of ${summary.pass.of}`);
		expect(text).toContain(`Tool-call accuracy: ${summary.tools.count} of ${summary.tools.of}`);
		expect(text).toContain(
			`Retrieval hit rate: ${summary.retrieval.count} of ${summary.retrieval.of}`
		);
	});
});
