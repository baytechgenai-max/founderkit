# 2026-12-20, round 7c: "Use my own company" in the browser demo

Why: an independent auditor scored FounderKit's fit to the user 4/10. Founders who keep their numbers in Sheets,
Visible or Carta will not clone a repo and edit MCP JSON, and the live demo only showed the fictional Lumen Labs.

What changed (branch `r7c/founder`):
- `infra/web-demo/host.js`: two modes, remembered in the browser (`founderkit-mode`). The sample keeps its Store
  folder and the simulated assistant. **Use my own company** opens a second Store folder (`my-company/`), created
  blank with the store's `emptyWorkspace()`; the "Try asking" panel is replaced by four steps whose buttons call the
  real tools in the page (`set_company_profile`, `runway_simulator`, `saas_metrics_scorecard`, `cap_table_modeler`,
  `fundraising_pipeline`, `investor_update`, all with no numbers, so they only open the view). Export writes the
  store's workspace as a `.json` download; Import parses it, refuses anything that is not a workspace (no company,
  runway, cap table or metrics; over 5 MB; not JSON) and writes it through `repairWorkspace`; Delete asks twice. A
  shared read-only link still opens as its in-memory copy.
- `infra/web-demo/shims/fs.js`: `resetDemoFiles(dir)` clears one folder, so "Reset the demo" keeps the own company.
- `infra/web-demo/build.mjs`: the mode switch, the own-company storage note ("stored only in this browser, on this
  device ... clearing this site's data deletes it, so export a copy"), the steps panel (first on a phone), the intro
  text, the meta description; the iframe gets `allow='clipboard-write'`. CSP and headers unchanged.
- The view: the empty overview names where to type the numbers (Runway, Metrics, Cap table buttons); the update's
  hints say "write them here, or tell your assistant" instead of assuming an assistant.
- README first screen and `docs/DEMO.md` offer the path.

Found on the way: in the demo, **Copy the update** never reached the clipboard (Permissions Policy blocks
`navigator.clipboard` in a cross-origin iframe without `allow`); the view fell back to selecting the text. The new
check reads the clipboard back.

Gates (Node 24.22, macOS, run from a copy under ~/.cache): `npm run verify` 714/714 tests in 53 files (+1), typecheck
and build clean; `demo:check` **51/51** (+12): the entry is offered; own mode starts blank, says where the data is,
hides the simulated assistant; name and numbers saved; last month's update written by hand, copied (clipboard read
back), recorded; persists across a reload; this month's update shows cash -$80K and MRR +$3,000 since last month's and
"Hire a sales lead: done. Sam starts on the 4th"; export file content; delete twice; import back; a non-workspace
file refused; sample still there and its reset keeps the own company; 390 and 1280 px in light and dark (no sideways
scroll, note and step text contrast at least 4.5, the view's theme follows). browser-check 45/45, view-e2e 14/14.

Not done: not deployed (the live demo still has only the sample until the lead redeploys); no founder has used it
with real numbers yet.
