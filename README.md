# US–Iran Escalation Fusion Dashboard

Static OSINT dashboard. This is an analytic estimate built from public sources only, not official intelligence.

## Interface (v2 · fusion console)
- Full-viewport console: 40px top bar (search `/`, posture badge, UTC/AST clocks, removable filter chips), 28px module rail, **intel log** (left), **map** + **timeline brush** (center), **object inspector** (Properties / Relationships / Sources, copyable deep link `#sel=<ID>`) over a **link graph** (right), status bar with feed freshness and counts. Panes are resizable (Split.js). Under 900px wide the panes stack, with a bottom tab bar.
- Every item is a typed object with a stable ID (`SITE-*`, `ACT-*`, `SIG-*`, `EVT-*`, `IND-*`, `MKT-*`, `SCN-*`, `LNK-*`, live `NEWS-*`). Selecting an object highlights it in every pane, and unrelated items fade. Back / Ctrl+Z / Backspace undoes a selection; breadcrumbs show the history.
- Filters: drag on the timeline to set a time window (double-click to clear), map layer toggles, "map view only" for the log, log category, and graph relationship type.
- Libraries are loaded from unpkg: Leaflet 1.9.4, Split.js 1.6.5, Cytoscape 3.30.2 + fcose. Basemap: Esri World Dark Gray, used because CARTO Dark Matter now requires an API key.
- Data added for the map and graph: `data/geo.json` (sites with coordinates, sources and actors) and `data/graph.json` (actors and relationship edges with evidence).

- Repository: https://github.com/doha99-wq/us-iran-dashboard
- Public site (GitHub Pages): https://doha99-wq.github.io/us-iran-dashboard/

## Layout
- `index.html` is the page shell. `assets/app.js` holds the logic and live fetches. `assets/styles.css` sets the dark theme, which is also responsive on mobile.
- `data/*.json` holds **all assessed content**. To update the assessment, edit these files; you don't need to touch the HTML or JS.
  - `meta.json`: headline index, bottom line, metrics, drivers, method and disclaimer. Bump `updated` and `updated_label` whenever you edit.
  - `scenarios.json`: A–E scenarios with p30 and p90 probabilities (each set should sum to 100).
  - `ensemble.json`: model views, weights and claim checks.
  - `indicators.json`: indicator board (state is Red, Amber or Green).
  - `signals.json`: time-critical signals (times in Asia/Qatar).
  - `markets.json`: prediction markets. `slug`, `group` and `invert` drive the live Polymarket fetch; `value` is the snapshot fallback; `live_token` is the CLOB token for the live chart.
  - `oil.json`, `timeline.json`, `qatar.json`, `posture.json`, `changers.json`, `grading.json`, `sources.json` and `news_snapshot.json` are all snapshot content.

## Live vs snapshot
The browser fetches these directly; all three send `Access-Control-Allow-Origin: *`. They refresh every 5 minutes, and the Refresh button also triggers them.
| Feed | Endpoint | Fallback |
|---|---|---|
| Polymarket odds | `gamma-api.polymarket.com/events?slug=` | `markets.json` `value` |
| Polymarket price history | `clob.polymarket.com/prices-history` | daily snapshot chart |
| News headlines | GDELT DOC 2.0 `api.gdeltproject.org/api/v2/doc/doc` (1 request per refresh; GDELT limits callers to 1 request / 5 s per IP and returns 429 without a CORS header) | `news_snapshot.json` |

The following are snapshot-only, because none of them allows browser (CORS) access: Kalshi, Brent/WTI (Yahoo), Google News RSS, and UKMTO/JMIC/CENTCOM/think-tank items. Those items also need a human to vet them.

## Run locally
```
python3 -m http.server 8765
```
Then open http://127.0.0.1:8765/. Opening the file directly via file:// will not work.

## GitHub Pages
If the public URL is not live yet, enable it in the repo: **Settings → Pages → Source: Deploy from a branch → branch `main` → folder `/ (root)` → Save**. A `.nojekyll` file is included so that GitHub Pages serves `data/` as-is.


## iPhone app (PWA)

Open the link in **Safari**, tap **Share → Add to Home Screen**. It launches full-screen as "Qatar Fusion" (standalone, black-translucent status bar, safe-area aware, 100dvh, no rubber-banding).

**Phone layout (≤ 900 px)** — all in `assets/app.js` (section "MOBILE", `MOBILE_NAV`, `MORE_ITEMS`, sheet constants) and the single `@media (max-width:900px)` block of `assets/styles.css`:
- Tabs: **MAP · FEED · BOARD · MKTS · MORE**. BOARD = Overview / Ensemble / Indicators / Qatar. MKTS = scenario odds + Polymarket + energy. MORE = actor graph, news, feed health, sources, about, install help, clock (AST/UTC), refresh, reset.
- Top bar: UNCLASSIFIED // OSINT // DEMO strip, FUSION//QATAR, QATAR exposure chip + REG regional index chip, staleness dot + clock (tap = AST/UTC), full-screen search.
- MAP first: full-bleed map, layer chips, peek sheet (BRIEF: top-2 scenario odds, feed dots, refresh + 3 newest intel), collapsible timeline strip with 24h / 7d / 30d / All presets (brush filters map + feed).
- Inspector = bottom sheet with peek / half / ~92 % detents (drag the handle, or Expand / Close), tabs Properties / Relationships / Sources, actions Show on map / Show in graph / Related reports, in-app Back + breadcrumb object stack. Tap empty map or swipe down to clear.
- Selection mirrored to `?sel=type:id` (+ `&v=tab`) and localStorage. Map flies to the selection, padded above the sheet.
- FEED: severity + admiralty cards with event-time age, pull-to-refresh, swipe left = pin to watchlist (filter: "★ Pinned").
- Feed chips: LIVE / AGING / STALE / SNAP / OFFLINE with "as of HH:MM AST"; OFFLINE banner; refresh on launch, on returning to the app and manually; no polling while hidden; last valid data kept on failure.

**Offline / PWA plumbing** — `manifest.json` + `apple-touch-icon` (icons embedded as data URIs, so the repo stays text-only). `sw.js` (relative scope): versioned shell cache, `data/*.json` stale-while-revalidate (saved with a fetched-at stamp), CDN libraries cached, viewed map tiles cached (capped, no bulk precache). Live APIs (Polymarket, GDELT) are never cached, so offline they fall back to the labelled snapshot.

Note: a commit-pinned CDN link freezes the installed app to that commit; add it again from a newer link to update.

## Qatar focus

The app is framed around Qatar: the headline number is the **Qatar exposure index** (0–100) next to the regional escalation index, the map opens on Qatar (toggle "VIEW QATAR / REGION"), the BRIEF line leads with Qatar, and the **Qatar** tab (first tab on BOARD) holds the scenario impacts, ensemble, sector assessments, tripwires and resident guidance.

Everything Qatar-specific is in one file, **`data/qatar.json`**:

- `exposure.ensemble.views` – each model's exposure index and P(material Doha impact | scenario) for 30 and 90 days, and `weights` (35/30/25/10). Set a view to `null` to drop it; weights re-normalise.
- `scenarios[].impact30/impact90` – 0–100 impact scores per scenario, plus the `means` text.
- `tripwires[]` – Red/Amber/Green states (Red 100, Amber 50, Green 0). Index = ½ × tripwire score + ½ × probability-weighted scenario impact for this dashboard's own view; the headline is the ensemble of all views. `exposure.override` forces a number.
- `sectors[]`, `guidance[]` – sourced text with admiralty grades. Guidance quotes only Qatar MoI/MoD and US Embassy statements.

Scenario probabilities still come from `data/scenarios.json`. Qatar sites live in `data/geo.json` (`qa:true`, layer `qatar`).
