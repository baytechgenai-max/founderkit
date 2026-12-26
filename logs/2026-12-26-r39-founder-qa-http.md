# 2026-12-26, round 39: HTTP transport and server-layer QA hardening

Branch `r39/founder-qa-http` (worktree `.claude/worktrees/founder-qa-http`) from `main` `f5e7890`.

## What was asked

Audit FounderKit's Streamable HTTP transport and server layer: session handling, error codes, bad JSON,
oversized payloads, missing headers, timeouts, concurrent requests, origin/host checks. Add tests and fix real
bugs. Do not touch the new tools other agents own; no tool changes, no tool-count change (36).

## What was found and fixed

The HTTP layer lived inline in `backend/src/index.ts`. It is now `backend/src/http.ts`
(`createFounderKitHttpServer`, `parseAllowedHosts`, `parsePort`, `allowedHostnames`, `normalizeHostname`, the
timeout and body-size constants), and `index.ts` is a thin CLI wrapper (flags, logging, signals). Behaviour
changes:

1. **Origin was never checked and CORS reflected any caller** (`Access-Control-Allow-Origin: <whatever Origin>`).
   A web page the founder visited could POST to `http://127.0.0.1:3333/mcp` (the browser's `Host` is
   `127.0.0.1:3333`, which passed the Host guard) and read the replies, i.e. call every tool on the local
   workspace. Now `Origin` is validated before any routing against the same hostnames as `Host`: `localhost`,
   `127.0.0.1`, `[::1]` and any `--allowed-hosts` hostname. A foreign origin (including `Origin: null`) gets
   `403` with no CORS headers and no tool runs. Requests without `Origin` (non-browser clients such as Claude on
   the web or ChatGPT through a tunnel) are unaffected. CORS headers are sent only to allowed origins, and
   `Access-Control-Allow-Origin` is the parsed serialized origin (`new URL(origin).origin`), not the raw header.
2. **`/health` and `OPTIONS` bypassed the Host guard.** Both now run after Host and Origin validation, so a
   foreign `Host` gets `403` on every path and a foreign origin gets `403` on preflights too. Preflight
   `Access-Control-Allow-Headers` reflects `Access-Control-Request-Headers` (or `*`), and `Vary` is
   `Origin, Access-Control-Request-Headers` on `OPTIONS` and `Origin` on everything else.
3. **`/health` answered every method.** Now `GET`/`HEAD` only; anything else is `405` with `Allow: GET, HEAD`.
4. **Timeouts were Node's defaults (60 s headers, 300 s request, checked every 30 s).** Now `headersTimeout`
   30 s, `requestTimeout` 120 s, `connectionsCheckingInterval` 5 s (`408 Request Timeout`, then the socket closes).
   A stalled body no longer holds a connection for five minutes.
5. **Body cap made explicit**: `MAX_REQUEST_BODY_BYTES = 4 MiB` passed to both `toNodeHandler` and
   `createMcpHandler`; a larger body (Content-Length or chunked) gets `413` with `connection: close`, and a
   Content-Length over the cap is refused without reading a body.
6. **`--allowed-hosts` normalisation**: entries may be `tunnel.example`, `tunnel.example:8443` or
   `https://tunnel.example/` (case-insensitive); the hostname is used for both `Host` and `Origin`. `*` is not
   a wildcard (dropped).
7. **`--port 0` logged port 0** instead of the port the OS bound; it now logs the bound port. An invalid `--port`
   and a port already in use now print one plain line and exit 1 (no stack trace, no unhandled `error` event).
8. **Shutdown could hang on an active connection** (a stalled body or a long-lived SSE stream): `SIGINT`/
   `SIGTERM` closes idle keep-alive sockets at once, gives in-flight requests 3 s, then closes whatever is left
   and exits 0.
9. The `catch` fallback no longer writes a second response when headers were already sent.

Verified as already correct (pinned with tests): stateless session handling (no `Mcp-Session-Id` is issued, a
client-sent one is ignored, `GET`/`DELETE` on `/mcp` are `405`), bad JSON (`400 -32700`), non-JSON-RPC bodies
and empty batches (`400 -32600`), notifications/responses (`202`), unknown method/tool/resource/prompt
(`-32601`/`-32602`), bad tool arguments (tool result `isError`, not a crash), missing or wrong Content-Type
(`415`), missing `Accept` or only one media type (`406`), 2024-2025 protocol headers and an absent header,
`2026-07-28` without the per-request envelope (`400 -32602`), 404 for other paths, malformed HTTP (`400`),
oversized headers (`431`), conflicting Content-Length + Transfer-Encoding (`400`), concurrent writes serialised
through `Store` (16 parallel `upsert_investor`: all saved, no duplicates, ids echoed), concurrent reads/writes
and mixed good/bad requests, client aborts mid-request and mid-body, and modern per-request envelope isolation
under concurrency.

## Tests

- New `backend/test/http.server.test.ts` (49 tests): the in-process server (`createFounderKitHttpServer`) with
  host/origin/CORS, routing/methods/sessions, bad JSON and protocol errors, missing headers, oversized bodies
  (Content-Length, chunked, exact 4 MiB, header-only 413, no tool side effects), concurrent writes/reads/bad
  requests/aborts/malformed HTTP, default timeouts, a timeout server (stalled headers `408`, stalled body `408`,
  recovery afterwards), and the flag parsers.
- `backend/test/http.e2e.test.ts` (11 -> 17 tests): the real CLI entry, now on `--port 0` (no fixed-port
  collisions between parallel runs). Added: foreign Host on `/health`; Origin/CORS allow and refuse (tool not
  run); stateless session check; bad JSON/415/406/5 MB 413 over the spawned server; `--allowed-hosts` end to end
  (normalised URL with port, Host and Origin, others still 403); port-in-use and invalid-port exit 1;
  `SIGTERM` exits 0 with a stalled request open.

## Gates

Run from the cache copy `~/.cache/vibe-r13/r39-founder-qa-http` at `nice -n 19` (the shared heavy queue's two
founder slots were held by jobs paused for over an hour at load > 120, the same situation as round 38's log):

- `npm run typecheck`: clean (`code/`, `backend/`, `frontend/`).
- `npm run verify`: **143 test files passed, 2107 passed, 1 skipped (2108)**; frontend build `dist/app.html`
  734.92 kB (213.51 kB gzip); backend build `dist/index.js` 2.3 MB + copied `app.html`; `demo:build` wrote
  `infra/web-demo/dist` (6 files).
- Target files on their own: `backend/test/http.server.test.ts` 49 passed (3 runs at load ~210);
  `backend/test/http.e2e.test.ts` 17 passed (2 runs); `backend/test/web-demo.test.ts` +
  `backend/test/install.test.ts` 13 passed, 1 skipped.
- Baseline before this branch's changes (same cache copy, via `heavy.sh`): 142 files, 2051 passed, 1 skipped.
- One flake was found and fixed on the way: the first 4 MiB Content-Length test wrote the whole body and hit
  `EPIPE` when the server closed the connection early under load; the test now sends the headers only (the
  server refuses on Content-Length without reading a body), and the chunked case keeps a 3 s wind-down for a
  reply already in flight. A first full run with the old test was 143 files, 1 failed, 2106 passed, 1 skipped.

## Limits and notes for the lead

- No tool files were touched; tool count stays 36.
- Origin validation is a browser guard, not authentication: a non-browser client can omit `Origin` and call the
  server as before (unchanged model: local-only, no auth). A browser page on `localhost`/`127.0.0.1`/`[::1]`
  or an `--allowed-hosts` hostname is allowed by design (the dev host at `127.0.0.1:3400`, MCP Inspector at
  `localhost`, Open WebUI).
- The documented tunnel flow (`cloudflared --http-host-header 127.0.0.1:3333`, clients without `Origin`) and the
  dev host keep working; a tunneled browser page would need its hostname in `--allowed-hosts`.
- Docs updated: `SECURITY.md`, `README.md` (troubleshooting), `docs/ARCHITECTURE.md`, `CHANGELOG.md`, and the
  `--help` line for `--allowed-hosts`.
