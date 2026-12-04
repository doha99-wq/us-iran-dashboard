/* US–Iran Fusion Dashboard — static client. All assessed content lives in data/*.json.
   Live feeds (browser, CORS-open): Polymarket Gamma (odds), Polymarket CLOB (price history), GDELT DOC 2.0 (headlines).
   Everything else is a timestamped snapshot from data/*.json. */
(() => {
  "use strict";
  const REFRESH_MS = 5 * 60 * 1000;
  const TZ = "Asia/Qatar";
  const GAMMA = "https://gamma-api.polymarket.com/events?slug=";
  const CLOB = "https://clob.polymarket.com/prices-history";
  const GDELT = "https://api.gdeltproject.org/api/v2/doc/doc?query=" +
    encodeURIComponent('Iran (Hormuz OR IRGC OR blockade OR Tehran) sourcelang:english') +
    "&mode=artlist&format=json&maxrecords=15&timespan=1d&sort=datedesc";
  const FILES = ["meta","scenarios","ensemble","indicators","signals","markets","oil","timeline","qatar","posture","changers","grading","sources","news_snapshot"];
  const D = {};
  const feed = { polymarket:{state:"pending"}, clob:{state:"pending"}, gdelt:{state:"pending"} };
  const live = { pm:{}, pmAt:null, hist:null, news:null, newsAt:null };
  let horizon = 30, indFilter = "All", lastGdelt = 0, gdeltRetry = null;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const fmtQ = (d, opt) => new Intl.DateTimeFormat("en-GB", Object.assign({ timeZone: TZ, day:"numeric", month:"short", hour:"2-digit", minute:"2-digit", hour12:false }, opt||{})).format(d);
  const qLabel = (d) => fmtQ(d) + " Asia/Qatar";
  const tone = (s) => ({Red:"bad",Amber:"warn",Green:"good"}[s] || s || "snap");
  const tag = (t, cls) => `<span class="tag ${cls||"snap"}">${esc(t)}</span>`;
  const link = (h, t) => h ? `<a href="${esc(h)}" target="_blank" rel="noopener noreferrer">${esc(t)}</a>` : esc(t);

  async function getJSON(url, ms) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms || 12000);
    try { const r = await fetch(url, { signal: ctl.signal, cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status); return await r.json(); }
    finally { clearTimeout(t); }
  }

  /* ---------- charts (plain SVG) ---------- */
  function lineChart(el, labels, series, opts) {
    opts = opts || {}; const W = 900, H = 300, P = {l:44,r:14,t:14,b:34};
    const all = series.flatMap(s => s.values).filter(v => v != null);
    let lo = opts.min ?? Math.floor(Math.min(...all) / 5) * 5, hi = opts.max ?? Math.ceil(Math.max(...all) / 5) * 5;
    if (hi === lo) hi = lo + 1;
    const n = labels.length, x = i => P.l + (n === 1 ? 0 : i * (W - P.l - P.r) / (n - 1)), y = v => P.t + (hi - v) * (H - P.t - P.b) / (hi - lo);
    let g = "";
    for (let k = 0; k <= 4; k++) { const v = lo + k * (hi - lo) / 4;
      g += `<line x1="${P.l}" x2="${W-P.r}" y1="${y(v)}" y2="${y(v)}" stroke="#1e2633"/><text x="${P.l-6}" y="${y(v)+4}" fill="#7d8899" font-size="11" text-anchor="end">${(opts.pre||"")+Math.round(v)+(opts.suf||"")}</text>`; }
    const step = Math.max(1, Math.ceil(n / 8));
    labels.forEach((l, i) => { if (i % step === 0 || i === n - 1) g += `<text x="${x(i)}" y="${H-10}" fill="#7d8899" font-size="11" text-anchor="middle">${esc(l)}</text>`; });
    (opts.ann||[]).forEach(a => { g += `<line x1="${x(a.at)}" x2="${x(a.at)}" y1="${P.t}" y2="${H-P.b}" stroke="#f0a83a" stroke-dasharray="3 4"/><text x="${x(a.at)+4}" y="${P.t+12}" fill="#f0a83a" font-size="11">${esc(a.label)}</text>`; });
    series.forEach(s => { const pts = s.values.map((v, i) => v == null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`).filter(Boolean).join(" ");
      g += `<polyline fill="none" stroke="${s.color}" stroke-width="2.2" points="${pts}"/>`;
      const li = s.values.length - 1; g += `<circle cx="${x(li)}" cy="${y(s.values[li])}" r="3.5" fill="${s.color}"/>`; });
    const leg = series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join("");
    el.innerHTML = `<div class="legend">${leg}</div><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.aria||"chart")}">${g}</svg>`;
  }
  function gauge(v) {
    const a0 = Math.PI, arc = (from, to, col) => { const r = 80, cx = 100, cy = 100;
      const p = t => [cx + r * Math.cos(a0 - t * Math.PI), cy - r * Math.sin(a0 - t * Math.PI)];
      const [x1,y1] = p(from), [x2,y2] = p(to); return `<path d="M${x1} ${y1} A${r} ${r} 0 0 1 ${x2} ${y2}" stroke="${col}" stroke-width="14" fill="none"/>`; };
    $("gauge").innerHTML = arc(0,.33,"#1f6b45") + arc(.33,.55,"#7a5520") + arc(.55,.75,"#a8641c") + arc(.75,1,"#7a2727") + arc(0, v/100, "#ffffff22") +
      (() => { const t = v/100, x = 100 + 66*Math.cos(Math.PI - t*Math.PI), y = 100 - 66*Math.sin(Math.PI - t*Math.PI); return `<line x1="100" y1="100" x2="${x}" y2="${y}" stroke="#fff" stroke-width="3"/><circle cx="100" cy="100" r="5" fill="#fff"/>`; })();
  }

  /* ---------- static renders ---------- */
  function renderStatic() {
    const m = D.meta;
    document.title = m.title;
    $("title").textContent = m.title; $("bottomLine").textContent = m.bottom_line;
    $("indexNum").textContent = m.index; $("indexLvl").textContent = `${m.level} · confidence ${m.confidence.toUpperCase()} · ${m.index_range}`;
    gauge(m.index);
    $("assessedAt").textContent = m.updated_label;
    $("disclaimer").innerHTML = "<b>Disclaimer:</b> " + esc(m.disclaimer);
    $("footDisc").textContent = m.disclaimer + " Assessment " + m.updated_label + ".";
    $("toc").innerHTML = [...document.querySelectorAll("main section[id] h2")].map(h => `<a href="#${h.parentElement.id}">${esc(h.textContent)}</a>`).join("");
    $("driversList").innerHTML = m.drivers.map(d => `<li>${esc(d)}</li>`).join("");
    $("methodList").innerHTML = m.method.map(d => `<li>${esc(d)}</li>`).join("");
    // ensemble
    const e = D.ensemble; $("ensNote").textContent = e.note;
    const L = D.scenarios.order;
    $("ensTbl").innerHTML = `<tr><th>Model</th><th>Index</th><th>Weight</th><th>30 d ${L.join("/")}</th><th>90 d ${L.join("/")}</th><th>Evidence quality</th></tr>` +
      e.models.map(r => `<tr class="${r.fused?"fused":""}"><td>${esc(r.name)}</td><td class="num">${r.index}</td><td class="num">${r.fused?"—":r.weight+"%"}</td><td class="num">${r.p30.join(" / ")}</td><td class="num">${r.p90.join(" / ")}</td><td>${esc(r.quality)}</td></tr>`).join("");
    $("checksTbl").innerHTML = `<tr><th>Claim</th><th>Check</th><th>Verdict</th></tr>` + e.checks.map(c => `<tr><td>${esc(c[0])}</td><td>${esc(c[1])}</td><td>${tag(c[2], c[3])}</td></tr>`).join("");
    // indicator filter
    const states = ["All","Red","Amber","Green"];
    $("indSeg").innerHTML = states.map(s => { const n = s==="All" ? D.indicators.length : D.indicators.filter(i => i.state===s).length; return `<button data-s="${s}" class="${s===indFilter?"on":""}">${s} (${n})</button>`; }).join("");
    $("indSeg").onclick = ev => { const b = ev.target.closest("button"); if (!b) return; indFilter = b.dataset.s; renderStatic(); };
    $("indTbl").innerHTML = `<tr><th>Indicator</th><th>State</th><th>Trend</th><th>Evidence</th><th>Source</th></tr>` +
      D.indicators.filter(i => indFilter==="All" || i.state===indFilter).map(i => `<tr><td>${esc(i.name)}</td><td>${tag(i.state, tone(i.state))}</td><td>${esc(i.trend)}</td><td>${esc(i.evidence)}</td><td class="note">${esc(i.source)}</td></tr>`).join("");
    renderScenarios();
    // oil (snapshot only)
    const o = D.oil;
    $("oilNote").innerHTML = `${tag("SNAPSHOT")} ${esc(o.source)}; as of ${esc(qLabel(new Date(o.as_of)))}. No free oil-price API allows browser (CORS) access, so this chart updates only when <code>data/oil.json</code> is refreshed.`;
    lineChart($("oilChart"), o.labels, [{name:"Brent $/bbl",values:o.brent,color:"#3fa9f5"},{name:"WTI $/bbl",values:o.wti,color:"#f0a83a"}], {pre:"$", ann:o.annotations, aria:"Brent and WTI daily closes"});
    $("oilTbl").innerHTML = `<tr><th>Market</th><th>Now</th><th>30 Oct</th><th>Read</th></tr>` + o.table.map(r => `<tr>${r.map((c,i)=>`<td class="${i===1||i===2?"num":""}">${esc(c)}</td>`).join("")}</tr>`).join("");
    // qatar, posture, timeline, changers, grading, sources
    $("qatarHead").textContent = D.qatar.headline;
    $("qatarTbl").innerHTML = `<tr><th>Area</th><th>Now</th><th>If it escalates</th></tr>` + D.qatar.rows.map(r => `<tr><td><b>${esc(r[0])}</b></td><td>${esc(r[1])}</td><td>${esc(r[2])}</td></tr>`).join("");
    $("postureList").innerHTML = D.posture.map(p => `<dt>${esc(p[0])}</dt><dd>${esc(p[1])}</dd>`).join("");
    $("timelineList").innerHTML = D.timeline.map(t => `<li><span class="d">${esc(t.date)}</span>${esc(t.event)} <span class="s">— ${esc(t.source)}</span></li>`).join("");
    $("upList").innerHTML = D.changers.up.map(x => `<li>${esc(x)}</li>`).join("");
    $("downList").innerHTML = D.changers.down.map(x => `<li>${esc(x)}</li>`).join("");
    $("unknowns").innerHTML = "<b>Biggest unknowns:</b> " + esc(D.changers.unknowns);
    $("gradeTbl").innerHTML = `<tr><th>Source</th><th>Type</th><th>Grade</th><th>Note</th></tr>` + D.grading.map(g => `<tr><td>${esc(g[0])}</td><td>${esc(g[1])}</td><td class="grade">${esc(g[2])}</td><td>${esc(g[3])}</td></tr>`).join("") +
      `<tr><td colspan="4" class="note">Reliability A (completely reliable) to F (cannot be judged); credibility 1 (confirmed) to 6 (cannot be judged).</td></tr>`;
    $("sourceList").innerHTML = D.sources.map(s => `<li>${link(s.href, s.title)} <span class="s">${esc(s.site)} · ${esc(s.date)}</span></li>`).join("");
  }

  function renderScenarios() {
    const S = D.scenarios, k = "p" + horizon;
    document.querySelectorAll("#horizonSeg button").forEach(b => b.classList.toggle("on", +b.dataset.h === horizon));
    $("scenarioBars").innerHTML = S.items.map(s => `<div class="bar"><div>${esc(s.id+". "+s.name)}</div><div class="track"><div class="fill" style="width:${s[k]}%;background:${{A:"#2fbf71",B:"#3fa9f5",C:"#f0a83a",D:"#ef7a3a",E:"#ef4d4d"}[s.id]}"></div></div><div class="val">${s[k]}%</div></div>`).join("") +
      `<div class="note">Sum: ${S.items.reduce((a,s)=>a+s[k],0)}% · fused across 4 model views (see ensemble).</div>`;
    $("scenarioTbl").innerHTML = `<tr><th>Scenario</th><th>Definition</th><th>30 d</th><th>90 d</th><th>Why</th></tr>` + S.items.map(s => `<tr><td><b>${esc(s.id+". "+s.name)}</b></td><td>${esc(s.desc)}</td><td class="num">${s.p30}%</td><td class="num">${s.p90}%</td><td class="note">${esc(s.why)}</td></tr>`).join("");
  }

  /* ---------- live-aware renders ---------- */
  function pmValue(item) { const v = live.pm[item.key]; return v == null ? { v: item.value, live: false } : { v, live: true }; }
  function renderMarkets() {
    const items = D.markets.items.map(it => Object.assign({}, it, pmValue(it)));
    items.sort((a, b) => b.v - a.v);
    $("pmNote").innerHTML = live.pmAt ? `${tag("LIVE","live")} Polymarket odds fetched in your browser at ${esc(qLabel(live.pmAt))}. Kalshi rows are a snapshot (Kalshi blocks browser requests). Snapshot base: ${esc(qLabel(new Date(D.markets.as_of)))}.`
      : `${tag("SNAPSHOT")} Live fetch unavailable; showing prices as of ${esc(qLabel(new Date(D.markets.as_of)))}.`;
    $("pmBars").innerHTML = items.map(it => `<div class="bar ${it.live?"live":""}"><div>${link(it.url, it.label)} <div class="meta">${esc(it.venue)}${it.note?" · "+esc(it.note):""} · ${it.live?"LIVE":"snapshot"}</div></div><div class="track"><div class="fill" style="width:${Math.min(100,it.v)}%"></div></div><div class="val">${(+it.v).toFixed(1)}%</div></div>`).join("");
    const H = D.markets.history, series = H.series.map((s, i) => ({ name: s.name + " (snapshot, daily)", values: s.values, color: ["#3fa9f5","#7d8899"][i] }));
    lineChart($("pmChart"), H.labels, series, { min:0, max:100, suf:"%", aria:"Pause market history" });
    if (live.hist && live.hist.length > 2) {
      const div = document.createElement("div");
      $("pmChart").appendChild(Object.assign(document.createElement("h3"), { textContent: "Live: " + D.markets.live_token_label }));
      $("pmChart").appendChild(div);
      const pts = live.hist; const lab = pts.map(p => fmtQ(new Date(p.t*1000), { hour: undefined, minute: undefined }));
      lineChart(div, lab, [{ name: "US strike by 31 Dec (= 1 − ceasefire holds), hourly", values: pts.map(p => +(100 - p.p*100).toFixed(1)), color:"#2fbf71" }], { min:0, max:100, suf:"%", aria:"live strike odds" });
    }
    // metrics (some metrics bind to live markets)
    $("metrics").innerHTML = D.meta.metrics.map(mt => { let v = mt.value, lv = false;
      if (mt.live) { const it = D.markets.items.find(i => i.key === mt.live); if (it && live.pm[it.key] != null) { v = live.pm[it.key].toFixed(1) + "%"; lv = true; } }
      return `<div class="metric ${mt.tone||""}"><div class="v">${esc(v)}</div><div class="l">${esc(mt.label)} ${mt.live ? tag(lv?"LIVE":"SNAPSHOT", lv?"live":"snap") : ""}</div><div class="d">${esc(mt.detail)}</div></div>`; }).join("");
  }
  function gdeltDate(s) { const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(s||""); return m ? new Date(Date.UTC(+m[1], m[2]-1, +m[3], +m[4], +m[5], +m[6])) : null; }
  function renderNews() {
    if (live.news && live.news.length) {
      $("newsNote").innerHTML = `${tag("LIVE","live")} GDELT DOC 2.0, last 24 h, fetched ${esc(qLabel(live.newsAt))}. Machine-collected headlines (grade C3): unvetted, may include duplicates or partisan outlets.`;
      $("newsTbl").innerHTML = `<tr><th>Seen (Asia/Qatar)</th><th>Headline</th><th>Outlet</th></tr>` + live.news.map(a => `<tr><td class="num">${esc(a.when ? fmtQ(a.when) : "")}</td><td>${link(a.url, a.title)}</td><td class="note">${esc(a.domain)}</td></tr>`).join("");
    } else {
      const s = D.news_snapshot;
      $("newsNote").innerHTML = `${tag("SNAPSHOT")} ${esc(s.source)} as of ${esc(qLabel(new Date(s.as_of)))}. ${feed.gdelt.state==="error" ? "GDELT live fetch failed (" + esc(feed.gdelt.msg) + "); retrying next cycle." : ""}`;
      $("newsTbl").innerHTML = `<tr><th>Time (Asia/Qatar)</th><th>Headline</th><th>Outlet</th></tr>` + s.items.map(r => `<tr><td class="num">${esc(r[0])}</td><td>${esc(r[1])}</td><td class="note">${esc(r[2])}</td></tr>`).join("");
    }
  }
  function renderSignals() {
    const rows = [];
    const sdec = D.markets.items.find(i => i.key === "strike_dec31");
    if (live.pm.strike_dec31 != null) rows.push({ time: fmtQ(live.pmAt), type: "Market (live)", signal: `Polymarket: US strike on Iran by 31 Dec at ${live.pm.strike_dec31.toFixed(1)}% (snapshot ${sdec.value}% at ${fmtQ(new Date(D.markets.as_of))})`, grade: "B2", status: "Price", tone: "good", url: sdec.url, live: true });
    if (live.pm.strike_dec15 != null) { const it = D.markets.items.find(i => i.key === "strike_dec15"); rows.push({ time: fmtQ(live.pmAt), type: "Market (live)", signal: `Polymarket: US strike by 15 Dec at ${live.pm.strike_dec15.toFixed(1)}%`, grade: "B2", status: "Price", tone: "good", url: it.url, live: true }); }
    (live.news || []).slice(0, 4).forEach(a => rows.push({ time: a.when ? fmtQ(a.when) : "", type: "Headline (live)", signal: a.title, grade: "C3", status: "Unverified headline", tone: "warn", url: a.url, live: true }));
    D.signals.forEach(s => rows.push(s));
    $("signalsTbl").innerHTML = `<tr><th>Time</th><th>Type</th><th>Signal</th><th>Grade</th><th>Status</th><th>Feed</th></tr>` + rows.map(s =>
      `<tr><td class="num">${esc(s.time)}</td><td>${esc(s.type)}</td><td>${link(s.url, s.signal)}</td><td class="grade">${esc(s.grade)}</td><td>${tag(s.status, s.tone)}</td><td>${s.live ? tag("LIVE","live") : tag("SNAPSHOT")}</td></tr>`).join("");
  }
  function renderStatus() {
    const ok = Object.values(feed).filter(f => f.state === "ok").length;
    const p = $("liveStatus"); p.className = "pill " + (ok === 3 ? "live" : ok ? "partial" : "snap");
    p.textContent = ok === 3 ? "LIVE" : ok ? `PARTIAL LIVE ${ok}/3` : "SNAPSHOT";
    const name = { polymarket:"Polymarket Gamma (odds)", clob:"Polymarket CLOB (price history)", gdelt:"GDELT DOC 2.0 (headlines)" };
    $("feedStatus").innerHTML = Object.entries(feed).map(([k, f]) => `<li>${tag(f.state==="ok"?"LIVE":f.state.toUpperCase(), f.state==="ok"?"live":f.state==="error"?"bad":"snap")} ${esc(name[k])}${f.at?" · "+esc(qLabel(f.at)):""}${f.msg?" · "+esc(f.msg):""}</li>`).join("") +
      `<li>${tag("SNAPSHOT")} Kalshi, Brent/WTI (Yahoo), Google News, UKMTO/JMIC, CENTCOM, think-tank and official items: no browser (CORS) access or human-vetted, refreshed by editing <code>data/*.json</code>.</li>`;
    $("refreshedAt").textContent = qLabel(new Date());
  }

  /* ---------- live fetchers ---------- */
  async function fetchPolymarket() {
    const items = D.markets.items.filter(i => i.slug);
    const slugs = [...new Set(items.map(i => i.slug))];
    const res = await Promise.allSettled(slugs.map(s => getJSON(GAMMA + encodeURIComponent(s))));
    let got = 0;
    res.forEach((r, idx) => { if (r.status !== "fulfilled" || !Array.isArray(r.value) || !r.value[0]) return;
      const mk = r.value[0].markets || [];
      items.filter(i => i.slug === slugs[idx]).forEach(i => {
        const m = i.group ? mk.find(x => (x.groupItemTitle||"") === i.group) : mk[0]; if (!m) return;
        let yes; try { yes = parseFloat(JSON.parse(m.outcomePrices)[0]); } catch (e) { return; }
        if (!isFinite(yes)) return; live.pm[i.key] = i.invert ? 100 - yes*100 : yes*100; got++; });
    });
    if (!got) throw new Error("no prices parsed");
    live.pmAt = new Date(); feed.polymarket = { state:"ok", at: live.pmAt, msg: `${got}/${items.length} contracts` };
  }
  async function fetchClob() {
    const u = `${CLOB}?market=${D.markets.live_token}&interval=1w&fidelity=60`;
    const j = await getJSON(u); if (!j.history || !j.history.length) throw new Error("empty history");
    live.hist = j.history; feed.clob = { state:"ok", at: new Date(), msg: j.history.length + " hourly points" };
  }
  async function fetchGdelt() {
    if (Date.now() - lastGdelt < 60000) return; // GDELT asks for ≤1 request / 5 s; we do 1 per refresh
    lastGdelt = Date.now();
    const j = await getJSON(GDELT, 30000);
    const arts = (j.articles || []).filter(a => a.url && a.title);
    if (!arts.length) throw new Error("no articles");
    const seen = new Set();
    live.news = arts.filter(a => { const k = a.title.toLowerCase().slice(0, 60); if (seen.has(k)) return false; seen.add(k); return true; })
      .map(a => ({ title: a.title, url: a.url, domain: a.domain, when: gdeltDate(a.seendate) })).slice(0, 12);
    live.newsAt = new Date(); feed.gdelt = { state:"ok", at: live.newsAt, msg: live.news.length + " headlines" };
  }
  const guard = (k, fn) => fn().catch(e => { feed[k] = Object.assign({}, feed[k], { state: feed[k].at ? "ok" : "error", msg: (feed[k].at ? "kept last good; latest attempt failed: " : "") + (e.name === "AbortError" ? "timeout" : (k === "gdelt" && e.message === "Failed to fetch") ? "blocked or rate-limited (GDELT returns HTTP 429 without a CORS header when the 1-request-per-5-s limit is hit from your network)" : e.message) }); });

  async function refresh() {
    $("refreshBtn").disabled = true;
    await Promise.all([guard("polymarket", fetchPolymarket), guard("clob", fetchClob), guard("gdelt", fetchGdelt)]);
    renderMarkets(); renderNews(); renderSignals(); renderStatus();
    $("refreshBtn").disabled = false;
    if (feed.gdelt.state === "error" && !gdeltRetry) { gdeltRetry = setTimeout(async () => { lastGdelt = 0; await guard("gdelt", fetchGdelt); renderNews(); renderSignals(); renderStatus(); gdeltRetry = null; }, 65000); }
  }

  async function boot() {
    try {
      const arr = await Promise.all(FILES.map(f => getJSON(`data/${f}.json`)));
      FILES.forEach((f, i) => D[f] = arr[i]);
    } catch (e) {
      document.querySelector("main").innerHTML = `<section class="panel"><h2>Data load failed</h2><p>${esc(e.message)}. Serve this folder over HTTP (e.g. <code>python3 -m http.server</code>); browsers block <code>fetch()</code> from file://.</p></section>`;
      return;
    }
    $("horizonSeg").onclick = ev => { const b = ev.target.closest("button"); if (b) { horizon = +b.dataset.h; renderScenarios(); } };
    $("refreshBtn").onclick = refresh;
    renderStatic(); renderMarkets(); renderNews(); renderSignals(); renderStatus();
    await refresh();
    setInterval(refresh, REFRESH_MS);
  }
  boot();
})();
