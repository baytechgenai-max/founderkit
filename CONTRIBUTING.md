# Contributing

Thanks for taking a look. FounderKit is small on purpose: a dependency-free math library, one MCP server and one
view. Most contributions should stay that shape.

## Setup

```bash
npm install
npm run build     # frontend bundle, then the server bundle
npm test          # core, store and end-to-end stdio tests
npm run typecheck
```

To try the view in the local dev host (built on the official MCP Apps AppBridge): `npm start -- --http` in one terminal, `npm run dev:host` in another, then
open http://127.0.0.1:3400/ (add `?selftest` for the scripted round-trip check).

## Where things go

- **Money math** belongs in `code/src`, as a pure function, with tests in `code/test`. If a number the view shows
  differs from a number the model is told, that is a bug: both must come from `code/`.
- **Tool behaviour** belongs in `backend/src/tools/` (prompts and wiring in `backend/src/server.ts`). Keep the text summary short and factual; the model reads
  it instead of the whole workspace.
- **Presentation** belongs in `frontend/src`. The view must keep rendering from `structuredContent` alone, and it
  must keep working with no host (demo mode) and at phone width.
- **Infra** belongs in `infra/`.

## Ground rules

- New numeric rules need a test with a hand-checked expected value, and a comment saying what assumption the
  number encodes.
- Anything that changes saved data in a hypothetical scenario must take `save: false` and leave the file alone.
- No telemetry, no network calls from the view, no new runtime dependency in `code/`.
- If you change the file format, bump `version` in the workspace and keep `repairWorkspace` able to read older
  files.
- Benchmarks and "rules of thumb" must cite the rule they encode and say that they vary by stage.

## Pull requests

Run `npm run typecheck && npm test && npm run build` before opening one. Include a sentence on what a founder
can now do that they could not before. Screenshots help for view changes.
