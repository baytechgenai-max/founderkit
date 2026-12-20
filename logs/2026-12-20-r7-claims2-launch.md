# 2026-12-20 r7 claims audit of the launch drafts (`docs/LAUNCH.md`)

Checked against `main` at 1eab9ef, CI run 50586570196 (Linux Node 20 and 22, macOS, Windows, README quick start:
all green), a clean copy (`npm ci`, `npm run build`), a stdio `tools/list` and `compare_term_sheets` on the sample
workspace, the npm registry and the deployed demo.

| Claim | Found | Now |
|---|---|---|
| Publish checklist: "14 tools" | `tools/list` returns 15 (11 for the model, 4 view-only), 5 prompts | 15 tools, 11 + 4, 5 prompts |
| "The repository is private" | Public since 2026-12-20 | Says so |
| `founderkit-mcp` free on npm (2026-12-15) | Still 404 on 2026-12-20 | Both dates |
| "not yet tested in a live host" (Show HN A, B, X post 2, config note) | `docs/HOST_RUNS.md`: a robot ran it in MCP Inspector and Open WebUI; not Claude, ChatGPT, VS Code | Same wording as the README |
| Draft B: numbers reproducible "once the demo is redeployed" | Deployed `host.js` carries the two term sheets question; `compare_term_sheets` gives $7.5M to $461M, $396M, 0.31x at a $72M sale | Points at the live demo |
| X post 4 and Show HN: `<repo link>`, no demo link | Repo public | Real links; still no `npx` anywhere |
| Investor update (new today, the README's lead) | Missing from every draft | One line in Show HN A, X post 4 and the directory blurb |
| X posts 2 and 4 | Over 280 characters after the fixes | 251 and 207 (links counted as 23) |

Unchanged and confirmed: Carta stockholder CSV import, share links never carry term sheets, the 1984 Ventures and
YC references, the brute-force checks, the text-and-view agreement tests, tarball of five files with no runtime
dependencies, no telemetry.
