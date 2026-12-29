# agentbench

A tool-using agent with a fixed evaluation suite that runs in the browser. Every step of a run can be read one at a time.

Live: https://wolfwdavid.github.io/agentbench/

```bash
pnpm install
pnpm dev
pnpm lint
pnpm check
pnpm test
pnpm test:e2e   # set E2E_PORT if port 4173 is taken
```

## Results

These are the results of the built-in model on the suite of 30 fixed cases. The built-in model is a rule-based policy, not a language model.

- Pass rate: 11 of 30
- Tool-call accuracy: 19 of 30
- Retrieval hit rate: 12 of 14

The counts come from `src/lib/data/results.json`. A test compares that file with a fresh run on every push, in Node and in the browser, and another test compares these three lines with the file.

Each failing case and its trace can be read at https://wolfwdavid.github.io/agentbench/eval

To regenerate the file after a change to the agent, the cases or the scorers (Git Bash): `UPDATE_RESULTS=1 pnpm test`

## Build

A hand-run base-path build in Git Bash on Windows: `MSYS_NO_PATHCONV=1 BASE_PATH=/agentbench pnpm build`
