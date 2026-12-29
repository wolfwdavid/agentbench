import { describe, expect, it } from 'vitest';
import { runAgent } from '../agent.ts';
import { tools } from '../tools.ts';
import type { Step } from '../types.ts';
import {
	ANTHROPIC_MODELS,
	ANTHROPIC_URL,
	ANTHROPIC_VERSION,
	createAnthropicModel,
	SYSTEM_PROMPT,
	toInputSchema
} from './anthropic.ts';

// Not a key: no test in this project holds or sends a real one.
const KEY = 'test-key-not-real-123';
const MODEL = 'claude-haiku-5-5';
const QUESTION = 'What is 6 times 7?';

type Body = {
	messages: { role: string; content: unknown }[];
	tools: { name: string; description: string; input_schema: Record<string, unknown> }[];
	[key: string]: unknown;
};
type Call = { url: string; init: RequestInit; body: Body };
type Handler = (index: number, init: RequestInit) => Response | Promise<Response>;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
	new Response(JSON.stringify(body), { status, headers });
const reply = (content: unknown[], stop_reason: string | null = 'end_turn') =>
	json({ type: 'message', role: 'assistant', content, stop_reason });
const text = (value: string) => reply([{ type: 'text', text: value }]);
const use = (id: string, expression: string) => ({
	type: 'tool_use',
	id,
	name: 'calculator',
	input: { expression }
});
const failure = (status: number, message: string, headers: Record<string, string> = {}) =>
	json({ type: 'error', error: { type: 'some_error', message }, request_id: 'req_1' }, status, headers);
// A request that never gets an answer and ends only when its signal aborts, as fetch does.
const hang = (_index: number, init: RequestInit) =>
	new Promise<Response>((_resolve, reject) => {
		const signal = init.signal!;
		if (signal.aborted) reject(signal.reason);
		signal.addEventListener('abort', () => reject(signal.reason));
	});

function setup(handler: Handler, options: { timeoutMs?: number } = {}) {
	const calls: Call[] = [];
	const fetch = (async (url: string, init: RequestInit) => {
		calls.push({ url, init, body: JSON.parse(String(init.body)) as Body });
		return handler(calls.length - 1, init);
	}) as unknown as typeof globalThis.fetch;
	const model = createAnthropicModel({
		apiKey: KEY,
		model: MODEL,
		fetch,
		retryDelayMs: 0,
		...options
	});
	return { model, calls };
}

// Every run goes through the agent loop, and no trace may ever hold the key.
async function run(handler: Handler, options: { timeoutMs?: number; signal?: AbortSignal } = {}) {
	const { model, calls } = setup(handler, options);
	const trace = await runAgent({ question: QUESTION, model, tools, signal: options.signal });
	expect(JSON.stringify(trace)).not.toContain(KEY);
	return { trace, calls };
}

const okStep: Step = {
	kind: 'call',
	tool: 'calculator',
	args: { expression: '6 * 7' },
	ok: true,
	result: 42
};

describe('anthropic adapter: request', () => {
	it('lists the models cheapest first', () => {
		expect(ANTHROPIC_MODELS).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6']);
	});

	it('posts the question to the one provider URL with the required headers', async () => {
		const { model, calls } = setup(() => text('42'));
		await model.next({ question: QUESTION, steps: [], tools });
		expect(calls).toHaveLength(1);
		const { url, init, body } = calls[0];
		expect(url).toBe('https://api.anthropic.com/v1/messages');
		expect(url).toBe(ANTHROPIC_URL);
		expect(init.method).toBe('POST');
		expect(init.headers).toEqual({
			'x-api-key': KEY,
			'anthropic-version': '2026-10-21',
			'anthropic-dangerous-direct-browser-access': 'true',
			'content-type': 'application/json'
		});
		expect(ANTHROPIC_VERSION).toBe('2026-10-21');
		expect(init.credentials).toBe('omit');
		expect(init.referrerPolicy).toBe('no-referrer');
		expect(Object.keys(body).sort()).toEqual(
			['max_tokens', 'messages', 'model', 'system', 'tool_choice', 'tools'].sort()
		);
		expect(body.model).toBe(MODEL);
		expect(body.max_tokens).toBe(4096);
		expect(body.system).toBe(SYSTEM_PROMPT);
		expect(body.tool_choice).toEqual({ type: 'auto', disable_parallel_tool_use: true });
		expect(body.messages).toEqual([{ role: 'user', content: QUESTION }]);
		for (const banned of ['temperature', 'top_p', 'top_k', 'thinking']) {
			expect(body).not.toHaveProperty(banned);
		}
		expect(model.id).toBe(MODEL);
	});

	it('describes the three tools with an object schema each', async () => {
		const { model, calls } = setup(() => text('42'));
		await model.next({ question: QUESTION, steps: [], tools });
		const sent = calls[0].body.tools;
		expect(sent.map((tool) => tool.name)).toEqual(['search_docs', 'calculator', 'date_math']);
		for (const [index, tool] of sent.entries()) {
			expect(tool.description).toBe(tools[index].description);
			expect(tool.input_schema.type).toBe('object');
			expect(tool.input_schema).not.toHaveProperty('$schema');
			expect(tool.input_schema).toEqual(toInputSchema(tools[index].schema));
		}
		expect(sent[0].input_schema.required).toEqual(['query']);
		const dates = sent[2].input_schema as {
			properties: Record<string, { enum?: string[] }>;
			required: string[];
		};
		expect(dates.properties.op).toEqual({ type: 'string', enum: ['diff_days', 'add_days'] });
		expect(Object.keys(dates.properties).sort()).toEqual(['date', 'days', 'from', 'op', 'to']);
		expect(dates.required).toEqual(['op']);
		expect(dates).not.toHaveProperty('oneOf');
		expect(dates).not.toHaveProperty('anyOf');
		expect(dates).not.toHaveProperty('additionalProperties');
	});
});

describe('anthropic adapter: turns', () => {
	it('turns a tool_use reply into a call with the arguments as sent', async () => {
		const input = { expression: 7, extra: [1] };
		const { model } = setup(() =>
			reply(
				[
					{ type: 'text', text: 'Let me work that out.' },
					{ type: 'tool_use', id: 'toolu_1', name: 'calculator', input }
				],
				'tool_use'
			)
		);
		const turn = await model.next({ question: QUESTION, steps: [], tools });
		expect(turn).toEqual({ kind: 'call', tool: 'calculator', args: input });
	});

	it('joins the text blocks of an answer and leaves thinking out', async () => {
		const { model } = setup(() =>
			reply([
				{ type: 'thinking', thinking: 'six sevens', signature: 'sig' },
				{ type: 'text', text: ' 6 times 7 ' },
				{ type: 'text', text: 'is 42 ' }
			])
		);
		const turn = await model.next({ question: QUESTION, steps: [], tools });
		expect(turn).toEqual({ kind: 'answer', text: '6 times 7 is 42' });
	});

	it('treats stop_sequence as an answer', async () => {
		const { model } = setup(() => reply([{ type: 'text', text: '42' }], 'stop_sequence'));
		expect(await model.next({ question: QUESTION, steps: [], tools })).toEqual({
			kind: 'answer',
			text: '42'
		});
	});

	it('sends the earlier reply back unchanged with the tool result', async () => {
		const first = [
			{ type: 'thinking', thinking: 'use the calculator', signature: 'sig-abc' },
			{ type: 'text', text: 'Working it out.' },
			use('toolu_1', '6 * 7')
		];
		const { model, calls } = setup((index) =>
			index === 0 ? reply(first, 'tool_use') : text('42')
		);
		await model.next({ question: QUESTION, steps: [], tools });
		await model.next({ question: QUESTION, steps: [okStep], tools });
		expect(calls[1].body.messages).toEqual([
			{ role: 'user', content: QUESTION },
			{ role: 'assistant', content: first },
			{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '42' }] }
		]);
		expect(calls[1].body.tools).toEqual(calls[0].body.tools);
	});

	it('marks a failed step as an error result', async () => {
		const { model, calls } = setup((index) =>
			index === 0 ? reply([use('toolu_1', '5 / 0')], 'tool_use') : text('I cannot.')
		);
		await model.next({ question: QUESTION, steps: [], tools });
		const failed: Step = {
			kind: 'call',
			tool: 'calculator',
			args: { expression: '5 / 0' },
			ok: false,
			error: 'division by zero'
		};
		await model.next({ question: QUESTION, steps: [failed], tools });
		expect(calls[1].body.messages[2].content).toEqual([
			{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'division by zero', is_error: true }
		]);
	});

	it('runs the first of two tool calls and tells the model about the second', async () => {
		const { model, calls } = setup((index) =>
			index === 0
				? reply([use('toolu_1', '6 * 7'), use('toolu_2', '1 + 1')], 'tool_use')
				: text('42')
		);
		const turn = await model.next({ question: QUESTION, steps: [], tools });
		expect(turn).toEqual({ kind: 'call', tool: 'calculator', args: { expression: '6 * 7' } });
		await model.next({ question: QUESTION, steps: [okStep], tools });
		expect(calls[1].body.messages[2].content).toEqual([
			{ type: 'tool_result', tool_use_id: 'toolu_1', content: '42' },
			{
				type: 'tool_result',
				tool_use_id: 'toolu_2',
				content: 'Only one tool call is run per turn. Call this tool again if it is still needed.',
				is_error: true
			}
		]);
	});

	it('starts a fresh conversation for a new question', async () => {
		const { model, calls } = setup((index) =>
			index === 0 ? reply([use('toolu_1', '6 * 7')], 'tool_use') : text('42')
		);
		await model.next({ question: QUESTION, steps: [], tools });
		await model.next({ question: QUESTION, steps: [okStep], tools });
		await model.next({ question: 'Another question', steps: [], tools });
		expect(calls[2].body.messages).toEqual([{ role: 'user', content: 'Another question' }]);
	});

	it('gives a whole run through the agent loop', async () => {
		const { trace, calls } = await run((index) =>
			index === 0 ? reply([use('toolu_1', '6 * 7')], 'tool_use') : text('6 times 7 is 42')
		);
		expect(trace.model).toBe(MODEL);
		expect(trace.stop).toBe('answer');
		expect(trace.steps).toEqual([okStep, { kind: 'answer', text: '6 times 7 is 42' }]);
		expect(calls).toHaveLength(2);
	});
});

describe('anthropic adapter: failures', () => {
	const RATE =
		'The provider is rate limiting this key, or its spend cap is reached (429). Wait and try again.';

	it.each([
		[
			401,
			'invalid x-api-key',
			'The provider rejected the key (401). Check that it was pasted in full and has not been revoked.'
		],
		[
			401,
			'CORS requests are not allowed for this Organization because of its settings',
			"The provider does not allow browser requests for this key's organization (401). This is an account setting, not a wrong key."
		],
		[
			400,
			'messages: field required',
			'The provider rejected the request (400). messages: field required'
		],
		[400, '', 'The provider rejected the request (400).'],
		[402, 'billing', 'The provider reports a billing problem on this account (402).'],
		[403, 'forbidden', 'This key is not allowed to use this model (403).'],
		[404, 'model: nope', 'The provider does not know this model id (404).'],
		[413, 'too large', 'The provider answered with an unexpected status (413).']
	])('maps %i (%s) to one sentence without a retry', async (status, message, sentence) => {
		const { trace, calls } = await run(() => failure(status, message));
		expect(trace.stop).toBe('model_error');
		expect(trace.error).toBe(sentence);
		expect(trace.steps).toEqual([]);
		expect(calls).toHaveLength(1);
	});

	it('cuts a long provider message on a 400 to 200 characters', async () => {
		const { trace } = await run(() => failure(400, 'x'.repeat(500)));
		expect(trace.error).toBe(`The provider rejected the request (400). ${'x'.repeat(200)}`);
	});

	it('retries a 429 once and carries on', async () => {
		const { trace, calls } = await run((index) =>
			index === 0 ? failure(429, 'slow down', { 'retry-after': '0' }) : text('42')
		);
		expect(calls).toHaveLength(2);
		expect(trace.stop).toBe('answer');
		expect(trace.steps).toEqual([{ kind: 'answer', text: '42' }]);
		expect(calls[1].init.body).toBe(calls[0].init.body);
	});

	it('gives up after one retry of a 429', async () => {
		const { trace, calls } = await run(() => failure(429, 'slow down'));
		expect(calls).toHaveLength(2);
		expect(trace.error).toBe(RATE);
	});

	it('gives up after one retry of a 529 and names the status', async () => {
		const { trace, calls } = await run(() => failure(529, 'overloaded'));
		expect(calls).toHaveLength(2);
		expect(trace.error).toBe('The provider had a problem (529). Try again later.');
	});

	it('does not retry when the provider says not to', async () => {
		const { trace, calls } = await run(() => failure(500, 'no', { 'x-should-retry': 'false' }));
		expect(calls).toHaveLength(1);
		expect(trace.error).toBe('The provider had a problem (500). Try again later.');
	});

	it('reports a network failure without a retry', async () => {
		const { trace, calls } = await run(() => {
			throw new TypeError('Failed to fetch');
		});
		expect(calls).toHaveLength(1);
		expect(trace.stop).toBe('model_error');
		expect(trace.error).toBe(
			'Could not reach the provider. The network is down or the browser blocked the request.'
		);
	});

	it('reports a timeout', async () => {
		const { trace, calls } = await run(hang, { timeoutMs: 20 });
		expect(calls).toHaveLength(1);
		expect(trace.stop).toBe('model_error');
		expect(trace.error).toBe('The provider did not answer within 0.02 seconds.');
	});

	it('sends nothing when the run is already cancelled', async () => {
		const { model, calls } = setup(() => text('42'));
		await expect(
			model.next({ question: QUESTION, steps: [], tools, signal: AbortSignal.abort() })
		).rejects.toBeDefined();
		expect(calls).toHaveLength(0);
	});

	it('ends as cancelled when the run is stopped during a request', async () => {
		const controller = new AbortController();
		const { trace, calls } = await run(
			(index, init) => {
				setTimeout(() => controller.abort(), 0);
				return hang(index, init);
			},
			{ signal: controller.signal }
		);
		expect(calls).toHaveLength(1);
		expect(trace.stop).toBe('aborted');
		expect(trace.error).toBeUndefined();
	});

	it('ends as cancelled when the run is stopped while waiting to retry', async () => {
		const controller = new AbortController();
		const { trace, calls } = await run(
			() => {
				setTimeout(() => controller.abort(), 0);
				return failure(429, 'slow down', { 'retry-after': '5' });
			},
			{ signal: controller.signal }
		);
		expect(calls).toHaveLength(1);
		expect(trace.stop).toBe('aborted');
	});

	it.each([
		['max_tokens', 'The model ran out of output tokens before it finished.'],
		['refusal', 'The model declined to answer.'],
		['pause_turn', 'The model stopped for a reason this page does not handle (pause_turn).'],
		['tool_use', 'The model stopped for a reason this page does not handle (tool_use).']
	])('says why the model stopped on %s', async (stopReason, sentence) => {
		const { trace } = await run(() => reply([{ type: 'text', text: 'partial' }], stopReason));
		expect(trace.stop).toBe('model_error');
		expect(trace.error).toBe(sentence);
	});

	it('says when the model returned no answer', async () => {
		const { trace } = await run(() => reply([{ type: 'thinking', thinking: 'hm' }]));
		expect(trace.error).toBe('The model returned no answer.');
	});

	it.each([
		['not JSON', () => new Response('<html>gateway</html>', { status: 200 })],
		['no content array', () => json({ stop_reason: 'end_turn' })],
		['a block without a type', () => json({ stop_reason: 'end_turn', content: [{ text: 'x' }] })]
	])('says when the reply cannot be read: %s', async (_name, handler) => {
		const { trace, calls } = await run(handler);
		expect(calls).toHaveLength(1);
		expect(trace.error).toBe('The provider sent a reply this page could not read.');
	});
});

describe('anthropic adapter: the key', () => {
	it('removes the key from a provider message that echoes it', async () => {
		const { trace } = await run(() => failure(400, `bad header x-api-key: ${KEY} was sent`));
		expect(trace.error).toBe(
			'The provider rejected the request (400). bad header x-api-key: [key removed] was sent'
		);
	});

	it('removes a key that the 200-character cut would otherwise split', async () => {
		const { trace } = await run(() => failure(400, `${'x'.repeat(190)}${KEY}`));
		expect(trace.error).not.toContain(KEY.slice(0, 8));
	});

	it('removes the key from an unknown stop reason', async () => {
		const { trace } = await run(() => reply([], KEY));
		expect(trace.error).toBe(
			'The model stopped for a reason this page does not handle ([key removed]).'
		);
	});

	it('never names the key as the model', () => {
		const { model } = setup(() => text('42'));
		expect(JSON.stringify(model)).not.toContain(KEY);
	});
});
