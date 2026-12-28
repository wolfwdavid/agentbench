# agentbench

A browser-only demo of a tool-using agent whose steps can be watched one at a time.

Live: https://wolfwdavid.github.io/agentbench/

```bash
pnpm install
pnpm dev
pnpm lint
pnpm check
pnpm test
pnpm test:e2e   # set E2E_PORT if port 4173 is taken
```

A hand-run base-path build in Git Bash on Windows: `MSYS_NO_PATHCONV=1 BASE_PATH=/agentbench pnpm build`
