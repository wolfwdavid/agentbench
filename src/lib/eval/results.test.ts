import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ANTHROPIC_MODELS } from '../core/models/anthropic.ts';
import { rulesModel } from '../core/models/rules.ts';
import { tools } from '../core/tools.ts';
import { cases } from '../data/cases.ts';
import { docs } from '../data/docs.ts';
import { runSuite, toSnapshot } from './runner.ts';
import { CAUSE_TEXT } from './scorers.ts';
import type { Cause, Snapshot } from './types.ts';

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

// The README is checked against the results file, so its failure list cannot drift from the suite.
describe('README', () => {
	const text = () => readFileSync(readme, 'utf8').replace(/\r\n/g, '\n');
	// From a heading line to the next heading that matches `until`.
	const from = (whole: string, heading: string, until: RegExp): string => {
		const start = whole.split('\n').indexOf(heading);
		expect(start, `heading "${heading}"`).toBeGreaterThanOrEqual(0);
		const rest = whole.split('\n').slice(start + 1);
		const end = rest.findIndex((line) => until.test(line));
		return rest.slice(0, end === -1 ? undefined : end).join('\n');
	};

	it('has every section', () => {
		const lines = text().split('\n');
		for (const heading of [
			'## What it is',
			'## Run it',
			'## Results',
			'## Failing cases',
			'## Real-model mode',
			'## Accessibility',
			'## What these scores do not show'
		]) {
			expect(lines).toContain(heading);
		}
	});

	it('lists every failing case under its cause, with that cause\'s count', () => {
		const { summary, cases: entries } = committed();
		const failing = from(text(), '## Failing cases', /^## /);
		for (const [cause, count] of Object.entries(summary.causes) as [Cause, number][]) {
			const heading = `### ${CAUSE_TEXT[cause]} (${count})`;
			if (count === 0) {
				expect(failing).not.toContain(`### ${CAUSE_TEXT[cause]}`);
				continue;
			}
			const block = from(failing, heading, /^#/);
			const ids = entries.filter((entry) => entry.cause === cause).map((entry) => entry.id);
			expect(ids).toHaveLength(count);
			for (const id of ids) expect(block, `${id} under "${heading}"`).toContain(`\`${id}\``);
		}
		for (const entry of entries) {
			if (entry.pass) expect(failing, `passing case ${entry.id}`).not.toContain(entry.id);
		}
		const listed = entries.filter((entry) => failing.includes(entry.id));
		expect(listed).toHaveLength(summary.pass.of - summary.pass.count);
		expect(failing).toContain(`${summary.pass.of - summary.pass.count} of ${summary.pass.of}`);
	});

	it('says what was not verified and publishes no real-model score', () => {
		const whole = text();
		for (const id of ANTHROPIC_MODELS) expect(whole).toContain(id);
		const flat = whole.replace(/\s+/g, ' ');
		expect(flat).toContain('has not been verified against the live API by the author');
		expect(flat).toContain('No automated accessibility scanner and no screen reader was used');
		expect(flat).toContain('Chromium');
		expect(flat).toContain('not a language model');
		for (const line of whole.split('\n')) {
			if (line.includes('claude-')) expect(line).not.toMatch(/\bof \d+\b/);
		}
	});
});
