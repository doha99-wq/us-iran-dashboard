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
