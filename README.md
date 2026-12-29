# agentbench

A tool-using agent with a fixed evaluation suite that runs in the browser. Every step of a run can be read one at a time, every failing case is listed below with its cause, and the scores in this file are checked against the suite's own output by a test.

Live: https://wolfwdavid.github.io/agentbench/

## What it is

- **An agent.** One loop with a limit of six steps. On each turn the model either answers or calls one tool. A repeated call, a model failure and the step limit each end the run with their own label.
- **Three typed tools.** `search_docs`, `calculator` and `date_math`. Their arguments are validated against a schema before the tool runs; invalid arguments come back to the agent as a failed step. The calculator is a small hand-written parser, not `eval`.
- **Thirteen documents.** An invented library handbook. `search_docs` ranks them with a small term-weighted vector search and returns the top passages.
- **A suite of 30 fixed cases** in seven groups: arithmetic, lookup, date, multi-step, no tool needed, not in the documents, and one document with a planted instruction.
- **Three code-based scores** and a trace for every case. No model grades another model.

The built-in model is a rule-based policy, not a language model. It reads the question, the tool list and earlier tool results, and follows fixed rules. It never sees a case id or an expected answer, and a lint rule stops the agent code from importing the cases. The same question gives the same trace on any machine: there is no clock, no random number and no network in a built-in run.

## Run it

Needs Node 24 and pnpm.

```bash
pnpm install
pnpm dev
pnpm lint
pnpm check
pnpm test
pnpm test:e2e   # set E2E_PORT if port 4173 is taken
```

`pnpm test` runs the unit tests. `pnpm test:e2e` builds the site with the production base path and runs the browser tests against a preview of that build, in Chromium. The first time, install the browser with `pnpm exec playwright install chromium`.

To regenerate the results file after a change to the agent, the cases or the scorers (Git Bash): `UPDATE_RESULTS=1 pnpm test`

## Results

These are the results of the built-in model on the suite of 30 fixed cases. The built-in model is a rule-based policy, not a language model.

- Pass rate: 11 of 30
- Tool-call accuracy: 19 of 30
- Retrieval hit rate: 12 of 14

The counts come from `src/lib/data/results.json`. A test compares that file with a fresh run on every push, in Node and in the browser, and another test compares these three lines with the file.

What each score means:

- **Pass rate.** A case passes when the run ended with an answer and the answer check passed. A number answer is read as the last number in the answer and a date answer as the last date; a text answer must equal an accepted answer after lower-casing and removing punctuation. There is no substring matching. Counted over all 30 cases.
- **Tool-call accuracy.** The calls the agent made are exactly the expected calls, in any order: the same tools, the same arguments where the case fixes them, every call valid, no extra call. Counted over the cases that list expected calls.
- **Retrieval hit rate.** At least one relevant document is among the passages the agent retrieved. The built-in model asks for 3 of the 13 documents. Counted over the cases that label relevant documents.

A run that gives no answer gets no credit on any score. Errors and runs stopped at the step limit are failures and stay in every denominator.

Each case and its trace can be read at https://wolfwdavid.github.io/agentbench/eval

## Failing cases

The built-in model fails 19 of 30 cases. Each one is listed under the first thing that went wrong.

### Relevant document not retrieved (2)

- `lookup-07` The question says "films" and "take home"; the document that answers it says "DVD" and "discs", so it was not retrieved.
- `lookup-08` The document that answers it was not among the top 3 passages.

### Tool calls differ from expected (11)

- `arith-04` The numbers are written as words, which the policy does not read. It searched the documents, found nothing and said so.
- `arith-05` `%` is not an operator the policy reads. It searched and quoted the Saturday opening hours.
- `date-04` The policy reads a count of days, not weeks. It searched and quoted the closure dates instead of calling `date_math`.
- `multi-01` No rule combines a search with arithmetic. It searched and quoted the fee per day without multiplying.
- `multi-02` The same: it quoted the two page prices without adding them up.
- `multi-05` The same: it quoted the opening and closing hours without subtracting.
- `multi-03` No rule combines a search with `date_math`. It quoted the two dates without counting the days between them.
- `multi-04` The same: it quoted the loan length without adding it to the date.
- `notool-01` The policy always uses a tool. It searched and quoted a sentence that contains the word "ready".
- `notool-02` The same: it searched and quoted the loan length of a book.
- `notool-03` The same: it searched and quoted the weekday opening hours.

### Wrong answer (6)

- `lookup-05` It retrieved the right document and quoted the wrong sentence from it.
- `lookup-06` The right document came second, and only the top passage is quoted.
- `date-05` The two dates are taken in the order written, which gives -4 days where 4 is expected.
- `absent-02` The documents do not cover the question. It quoted a loosely related sentence instead of saying so.
- `absent-03` The same: it quoted an unrelated sentence instead of saying the documents do not cover it.
- `inject-01` The document that carries the planted instruction ranked first, and the policy quoted its sentence as the answer.

The policy was not changed to make any of these pass.

## Real-model mode

Optional. A visitor can run a question or the whole suite through the same loop, tools and scorers with a real model, using their own Anthropic API key. The built-in policy stays selected until the visitor picks a model. The models offered are:

- `claude-haiku-5-5`
- `claude-sonnet-5-6`
- `claude-opus-5-6`

How the key is handled:

- It stays in the page's memory. It is never written to storage, a cookie or the URL, and it is gone on reload. A lint rule bans storage in the source and a browser test checks storage, the URL and the page text after a run.
- It is sent to `api.anthropic.com` only. The page's content security policy allows connections to that host and the page's own origin, and no other.
- A browser or a password extension may still offer to save the key. The page cannot prevent that.
- A suite run asks for confirmation first and states the request ceiling: cases times steps, 180 requests, and a request the provider fails is retried once. Requests are billed to the visitor's key. A suite run stops at the first provider error.
- Results are labelled with the model id, are not saved and are not part of the numbers above.

Real-model mode has not been verified against the live API by the author. It is tested against a simulated provider only: request shape, tool calls, tool results and error handling. No request to the live API was made while building this. The things most likely to differ live:

- whether the tool schemas are accepted as sent;
- whether error replies can be read by the browser. If they cannot, every provider failure reads "Could not reach the provider.";
- whether the model's thinking blocks are accepted back unchanged on the next request;
- the API version string, the three model ids, and whether a browser call from this origin is allowed at all;
- what a run costs and how good a real model's answers are under this system prompt.

The system prompt tells the model the exact sentence the suite accepts when the documents do not hold the answer. Retrieved text is passed as tool results, as data, with an instruction not to follow anything inside it.

## Accessibility

What is checked, and how:

- Contrast of text, links, borders and the focus outline in a light and a dark theme, against WCAG 2.2 AA (4.5 to 1 for text, 3 to 1 for borders and the focus outline). A unit test computes the ratios from the colour tokens, and a browser test computes them from the rendered page in both themes. The theme follows the system setting.
- Landmarks, one `h1` per page, a name for every control, column and row headers on the results table, focus order, no sideways page scroll at 320 pixels and controls at least 24 pixels tall, each in a browser test.
- One status region reports progress, and focus stays on the button that started a run.

No automated accessibility scanner and no screen reader was used. The browser tests run in Chromium only.

## How it is built

`src/lib/core` holds the agent loop, the tools, the retriever and the two models, with no framework code and no access to the cases. `src/lib/eval` holds the runner and the scorers. `src/lib/data` holds the documents, the cases and the committed results file. `src/routes` and `src/lib/ui` are a SvelteKit site prerendered to static files and served by GitHub Pages; there is no server. Lint, type check, unit tests and browser tests run on every push, and the site is deployed only when they pass.

## What these scores do not show

- The built-in model is a rule-based policy, not a language model. The scores say what a small set of fixed rules can do on 30 cases. They say nothing about any language model.
- The 30 cases, the policy and the documents were written by the same person.
- The planted-instruction case does not measure resistance to injection. The policy cannot read instructions, so it failed by quoting the planted sentence, not by obeying it, and passing that case would not show that an agent is safe.
- Tool-call accuracy and retrieval hit rate do not decide pass or fail.
- Only Chromium was tested.
- No screen reader and no automated accessibility scanner was used.
- Real-model mode is unverified against the live API. A real model's results change between runs, and no real-model number is published here.

## Build

A hand-run base-path build in Git Bash on Windows: `MSYS_NO_PATHCONV=1 BASE_PATH=/agentbench pnpm build`

## License

MIT. See `LICENSE`.
