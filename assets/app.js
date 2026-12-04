/* FUSION//IRAN console. All assessed content lives in data/*.json.
   Live in-browser feeds (CORS-open): Polymarket Gamma (odds), Polymarket CLOB (history), GDELT DOC 2.0 (headlines).
   Shared store drives every pane: selection (+history), time window, map-viewport filter, facets. */
(() => {
  "use strict";
  const REFRESH_MS = 5 * 60 * 1000, TZ = "Asia/Qatar";
  const GAMMA = "https://gamma-api.polymarket.com/events?slug=";
  const CLOB = "https://clob.polymarket.com/prices-history";
  const GDELT = "https://api.gdeltproject.org/api/v2/doc/doc?query=" +
    encodeURIComponent("Iran (Hormuz OR IRGC OR blockade OR Tehran) sourcelang:english") +
    "&mode=artlist&format=json&maxrecords=15&timespan=1d&sort=datedesc";
  const FILES = ["meta","scenarios","ensemble","indicators","signals","markets","oil","timeline","qatar","posture","changers","grading","sources","news_snapshot","geo","graph"];
  const CAT = { maritime:"#4FB3BF", military:"#7C8CF8", energy:"#C9A86A", nuclear:"#C678DD", qatar:"#E0709A", diplomatic:"#8FBF9F", market:"#9DA9B6", airspace:"#8FBF9F", official:"#9DA9B6", osint:"#9DA9B6", news:"#9DA9B6" };
  const LAYERS = ["qatar","military","energy","maritime","nuclear"];
  const SEVR = { critical:5, high:4, elevated:3, guarded:2, low:1 };
  const ICON = { site:"⌖", actor:"◆", report:"≋", event:"⋮", indicator:"▤", market:"◬", scenario:"◇", link:"↔", news:"✉" };
  const D = {}, OBJ = {}, ADJ = {};
  const S = { sel:null, rel:null, hist:[], range:null, bbox:false, layers:{qatar:true,military:true,energy:true,maritime:true,nuclear:true}, cat:"all", sort:"pub", edge:"all", itab:"props", horizon:30, indF:"All" };
  const M = { tab:"map", detent:"peek", sub:"menu", sheetOpen:false, ready:false, pins:new Set() };
  const feed = { polymarket:{state:"pending"}, clob:{state:"pending"}, gdelt:{state:"pending"} };
  const live = { pm:{}, pmAt:null, hist:null, news:[], newsAt:null };
  let map, cy, markers = {}, lastGdelt = 0, gdeltRetry = null, splitH = null;

  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const fmt = (d, o) => new Intl.DateTimeFormat("en-GB", Object.assign({ timeZone:TZ, day:"2-digit", month:"short", hour:"2-digit", minute:"2-digit", hour12:false }, o||{})).format(d);
  const fmtDay = d => new Intl.DateTimeFormat("en-GB", { timeZone:TZ, day:"2-digit", month:"short" }).format(d);
  const link = (h, t) => h ? `<a href="${esc(h)}" target="_blank" rel="noopener noreferrer">${esc(t)}</a>` : esc(t);
  const sevChip = s => s ? `<span class="sev ${s}">${s.toUpperCase()}</span>` : "";
  const ragSev = s => ({Red:"high",Amber:"elevated",Green:"low"}[s] || "guarded");
  const olink = id => OBJ[id] ? `<button class="olink" data-o="${esc(id)}">${esc(OBJ[id].short||OBJ[id].title)}</button>` : "";
  const isMobile = () => matchMedia("(max-width:900px)").matches;

  async function getJSON(url, ms, fresh) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms || 12000);
    try { const r = await fetch(url, { signal:ctl.signal, cache:"no-store", headers: fresh ? { "x-fresh":"1" } : {} }); if (!r.ok) throw new Error("HTTP " + r.status);
      if (url.startsWith("data/")) { const c = r.headers.get("x-sw-cache"); S.cached = !!c && c !== "swr"; S.dataSrc = c || "network";
        const f = +r.headers.get("x-sw-fetched"); S.fetchedAt = f ? new Date(f) : new Date(); try { localStorage.setItem("fusion.fetchedAt", String(+S.fetchedAt)); } catch (e) {} }
      return await r.json(); }
    finally { clearTimeout(t); }
  }

  /* ---------------- object model ---------------- */
  function rel(a, b, label, ev) { if (!OBJ[a] || !OBJ[b] || a === b) return;
    (ADJ[a] = ADJ[a] || []).push({ id:b, label, ev }); (ADJ[b] = ADJ[b] || []).push({ id:a, label, ev }); }
  const refId = r => D.geo.items.some(g => g.id === r) ? "SITE-" + r.toUpperCase() : "ACT-" + r;
  function add(o) { OBJ[o.id] = o; return o; }


  /* ---------------- Qatar exposure model (all inputs in data/qatar.json) ---------------- */
  const QREF = new Set(["QATAR","udeid","doha","raslaffan","hia","mesaieed","hamadport","northfield"]);
  const QRE = /qatar|doha|ras laffan|al.?udeid|hamad|north field|mesaieed|qatari/i;
  const isQ = o => !!o && (o.cat === "qatar" || (o.refs || []).some(r => QREF.has(r)) || (o.type === "site" && o.raw && o.raw.qa) || (o.type === "news" && QRE.test(o.title || "")));
  function qModel() {
    const q = D.qatar, ex = q.exposure, sc = D.scenarios.items, ids = sc.map(x => x.id), pts = { Red:100, Amber:50, Green:0 };
    const ind = q.tripwires.reduce((a, t) => a + pts[t.state], 0) / q.tripwires.length;
    const imp = h => sc.reduce((a, x) => { const y = q.scenarios.find(z => z.id === x.id); return a + x["p" + h] / 100 * (y ? y["impact" + h] : 0); }, 0);
    const mix30 = imp(30), mix90 = imp(90), own = .5 * ind + .5 * mix30, own90 = .5 * ind + .5 * mix90;
    const views = ex.ensemble.views, W = ex.ensemble.weights, keys = Object.keys(views).filter(k => views[k] && (views[k].derived || views[k].index != null));
    const wsum = keys.reduce((a, k) => a + W[k], 0), idxOf = k => views[k].derived ? own : views[k].index;
    const fusedRaw = keys.reduce((a, k) => a + W[k] * idxOf(k), 0) / wsum, fused = Math.round(ex.override != null ? ex.override : fusedRaw);
    const cond = h => Object.fromEntries(ids.map(id => [id, keys.reduce((a, k) => a + W[k] * ((views[k]["cond" + h] || {})[id] || 0), 0) / wsum]));
    const c30 = cond(30), c90 = cond(90), pm = (c, h) => sc.reduce((a, x) => a + x["p" + h] / 100 * c[x.id], 0);
    const pmv = (k, h) => sc.reduce((a, x) => a + x["p" + h] / 100 * ((views[k]["cond" + h] || {})[x.id] || 0), 0);
    const lv = v => [...ex.levels].reverse().find(l => v >= l[0])[1];
    return { ind, mix30, mix90, own, own90, fused, fusedRaw, out90:Math.round(fused + (own90 - own)), level:lv(fused), c30, c90, pm30:pm(c30, 30), pm90:pm(c90, 90), keys, views, W, wsum, idxOf, pmv, ids,
      counts:{ Red:q.tripwires.filter(t => t.state === "Red").length, Amber:q.tripwires.filter(t => t.state === "Amber").length, Green:q.tripwires.filter(t => t.state === "Green").length } };
  }
  const LVC = { ELEVATED:"#F2C94C", HIGH:"#F08A24", CRITICAL:"#E5484D", GUARDED:"#3DA9FC", LOW:"#3DBE8B" };

  function buildModel() {
    for (const k in OBJ) delete OBJ[k]; for (const k in ADJ) delete ADJ[k];
    D.graph.nodes.forEach(n => add({ id:"ACT-"+n.id, type:"actor", title:n.label, short:n.label, group:n.group, props:[["Class", n.group]], sources:[] }));
    D.geo.items.forEach(g => add({ id:"SITE-"+g.id.toUpperCase(), type:"site", title:g.name, short:g.name.split(" (")[0], layer:g.layer, lat:g.lat, lng:g.lng, approx:g.approx, date:Date.parse(g.date+"T12:00:00+03:00"), sev:null,
      summary:g.summary, props:[["Layer", g.layer], ["Status", g.status], ["Coords", `<span class="mono">${g.lat.toFixed(3)}, ${g.lng.toFixed(3)}${g.approx?" (approx. area)":""}</span>`], ["Last event", `<span class="mono">${g.date}</span>`]],
      sources:[{ t:g.source, url:g.url, grade:g.grade }], raw:g }));
    D.signals.forEach(s => add({ id:s.id, type:"report", title:s.signal, short:s.id, cat:s.cat, sev:s.sev, grade:s.grade, status:s.status, date:Date.parse(s.pub), pub:s.pub, event:s.event, url:s.url,
      summary:s.signal, props:[["Category", s.cat], ["Severity", sevChip(s.sev)], ["Status", s.status], ["Published", `<span class="mono">${fmt(new Date(s.pub))} AST</span>`], ["Event time", `<span class="mono">${esc(s.event)}</span>`], ["Reporting lag", lag(s)]],
      sources:[{ t:s.type + " · " + (new URL(s.url).hostname.replace("www.","")), url:s.url, grade:s.grade }], refs:s.refs }));
    D.timeline.forEach(t => add({ id:t.id, type:"event", title:t.event, short:t.id+" "+t.date, cat:t.cat, date:Date.parse(t.iso+"T12:00:00+03:00"), summary:t.event,
      props:[["Date", `<span class="mono">${esc(t.date)} 2026</span>`], ["Category", t.cat]], sources:[{ t:t.source, url:null, grade:"" }], refs:t.refs }));
    D.indicators.forEach((x, i) => add({ id:`IND-${String(i+1).padStart(2,"0")}`, type:"indicator", title:x.name, short:`IND-${String(i+1).padStart(2,"0")}`, sev:ragSev(x.state), summary:x.evidence,
      props:[["State", `${sevChip(ragSev(x.state))} <span class="mono">${x.state.toUpperCase()}</span>`], ["Trend", x.trend]], sources:[{ t:x.source, url:null, grade:"" }], raw:x }));
    D.markets.items.forEach(m => add({ id:"MKT-"+m.key, type:"market", title:m.label, short:"MKT-"+m.key, summary:m.note || m.label,
      props:[["Venue", m.venue], ["Contract", m.group || "—"], ["Inverted", m.invert ? "yes (100 − 'ceasefire holds')" : "no"]], sources:[{ t:m.venue, url:m.url, grade:"B2" }], raw:m }));
    D.scenarios.items.forEach(s => add({ id:"SCN-"+s.id, type:"scenario", title:`${s.id}. ${s.name}`, short:"SCN-"+s.id, summary:s.desc,
      props:[["30-day", `<span class="mono">${s.p30}%</span>`], ["90-day", `<span class="mono">${s.p90}%</span>`], ...qScnProps(s.id), ["Basis", esc(s.why)]], sources:[], raw:s }));
    D.qatar.tripwires.forEach(t => add({ id:"QIND-" + t.id.slice(1), type:"indicator", q:true, title:"Qatar: " + t.name, short:"QIND-" + t.id.slice(1), sev:ragSev(t.state), summary:t.evidence,
      props:[["State", `${sevChip(ragSev(t.state))} <span class="mono">${t.state.toUpperCase()}</span>`], ["Trend", t.trend], ["Grade", `<span class="gr">${esc(t.grade)}</span>`], ["Flips if", esc(t.trigger)]], sources:[{ t:t.source, url:null, grade:t.grade }], raw:t }));
    // relationships
    D.graph.edges.forEach((e, i) => { const id = `LNK-${String(i+1).padStart(3,"0")}`;
      add({ id, type:"link", title:`${e.source} → ${e.target}: ${e.rel}`, short:id, summary:e.rel, props:[["From", olink("ACT-"+e.source)], ["To", olink("ACT-"+e.target)], ["Type", e.tone]], sources:[{ t:e.src, url:null, grade:"" }], a:"ACT-"+e.source, b:"ACT-"+e.target, tone:e.tone });
      rel("ACT-"+e.source, "ACT-"+e.target, e.rel, id); });
    D.geo.items.forEach(g => g.actors.forEach(a => rel("SITE-"+g.id.toUpperCase(), "ACT-"+a, "involves")));
    D.signals.forEach(s => s.refs.forEach(r => rel(s.id, refId(r), "reports on")));
    D.timeline.forEach(t => t.refs.forEach(r => rel(t.id, refId(r), "involves")));
    rel("IND-08", "MKT-strike_dec31", "anchored by"); rel("MKT-strike_dec31", "ACT-US", "prices"); rel("MKT-strike_dec31", "ACT-IRAN", "prices");
    rel("MKT-bahrain_dec31", "SITE-NSA", "prices"); rel("MKT-iraq_dec31", "SITE-KURD", "prices"); rel("MKT-saudi_dec31", "SITE-RIYADH", "prices");
    rel("MKT-hormuzdeal_mar31", "SITE-HORMUZ", "prices"); rel("MKT-hormuznormal_mar31", "SITE-HORMUZ", "prices"); rel("SCN-E", "SITE-HORMUZ", "concerns"); rel("SCN-D", "SITE-PICKAXE", "concerns");
    rel("IND-03", "SITE-HORMUZ", "measures"); rel("IND-06", "ACT-IAEA", "measures"); rel("IND-02", "SITE-NSA", "measures"); rel("IND-02", "SITE-ALISALEM", "measures");
    live.news.forEach(n => addNews(n));
  }
  function qScnProps(id) { try { const q = D.qatar, y = q.scenarios.find(z => z.id === id), m = qModel(); if (!y) return [];
      return [["Qatar impact (0–100)", `<span class="mono">${y.impact30} at 30 d · ${y.impact90} at 90 d</span>`], ["Material Doha impact (fused)", `<span class="mono">${Math.round(m.c30[id])}% at 30 d · ${Math.round(m.c90[id])}% at 90 d</span>`], ["For Qatar", esc(y.means.security + " " + y.means.energy)]]; } catch (e) { return []; } }
  function lag(s) { const e = Date.parse(s.event); if (isNaN(e) || !/T/.test(s.event)) return `<span class="mono">n/a (event time ${esc(s.event)})</span>`;
    const h = (Date.parse(s.pub) - Date.parse(s.event + (s.event.length <= 16 ? ":00+03:00" : ""))) / 36e5; return `<span class="mono">${isNaN(h) ? "n/a" : h.toFixed(1) + " h"}</span>`; }
  const KW = [["hormuz","hormuz"],["bahrain","nsa"],["kuwait","alisalem"],["qatar","doha"],["doha","doha"],["ras laffan","raslaffan"],["udeid","udeid"],["bandar abbas","bandar"],["qeshm","qeshm"],["natanz","natanz"],["fordow","fordow"],["isfahan","isfahan"],["bushehr","bushehr"],["houthi","houthi"],["saudi","riyadh"],["iaea","IAEA"],["israel","ISRAEL"],["irgc","IRGC"],["tehran","tehran"],["pakistan","PAKISTAN"],["hezbollah","HEZBOLLAH"],["iraq","IRAQMIL"]];
  function addNews(n) { const t = n.title.toLowerCase(); const refs = [...new Set(KW.filter(k => t.includes(k[0])).map(k => k[1]))];
    add({ id:n.id, type:"news", title:n.title, short:n.id, cat:"news", sev:"guarded", grade:"C3", status:"Unvetted headline", date:n.when ? n.when.getTime() : Date.now(), pub:n.when ? n.when.toISOString() : null, event:"—", url:n.url, live:true,
      summary:n.title, props:[["Outlet", `<span class="mono">${esc(n.domain)}</span>`], ["Seen (GDELT)", `<span class="mono">${n.when ? fmt(n.when) + " AST" : "—"}</span>`], ["Status", "Machine-collected, unvetted"], ["Auto-tags", refs.join(", ") || "none"]],
      sources:[{ t:n.domain + " via GDELT", url:n.url, grade:"C3" }], refs });
    refs.forEach(r => rel(n.id, refId(r), "mentions")); }

  /* ---------------- selection store ---------------- */
  function related(id) { const s = new Set([id]); (ADJ[id] || []).forEach(n => s.add(n.id));
    const o = OBJ[id]; if (o && o.type === "link") { s.add(o.a); s.add(o.b); } return s; }
  function select(id, opts) { opts = opts || {};
    if (id && !OBJ[id]) return;
    if (!opts.noHist && S.sel && S.sel !== id) S.hist.push(S.sel); if (S.hist.length > 30) S.hist.shift();
    S.sel = id; if (!opts.noHash) writeURL(); try { id ? localStorage.setItem("fusion.sel", id) : localStorage.removeItem("fusion.sel"); } catch (e) {}
    applySelection(); renderInspector(); renderChips();
    if (id && opts.focus !== false) focusObject(id);
    mobileOnSelect(id, opts);
  }
  /* selection <-> URL: ?sel=type:id (legacy #sel=ID still read) */
  function writeURL() { if (!M.urlOK) return; const u = new URL(location.href); u.hash = ""; const q = u.searchParams;
    S.sel && OBJ[S.sel] ? q.set("sel", OBJ[S.sel].type + ":" + S.sel) : q.delete("sel");
    if (isMobile() && M.tab && M.tab !== "map") q.set("v", M.tab); else q.delete("v");
    history.replaceState(null, "", u.pathname + (q.toString() ? "?" + q.toString() : "")); }
  function parseSel(str) { if (!str) return null; const m = /^([a-z]+):(.+)$/.exec(str); const id = m && OBJ[m[2]] ? m[2] : str; return OBJ[id] ? id : null; }
  function back() { const p = S.hist.pop(); select(p || null, { noHist:true }); }
  function focusObject(id) { const o = OBJ[id]; if (!o || !map) return;
    if (isMobile()) return; // phone: mobileOnSelect() pans the map padded above the sheet
    if (o.type === "site" && $("cv-map").classList.contains("on")) map.panTo([o.lat, o.lng], { animate:true });
    if (cy) { const n = cy.getElementById(id); if (n && n.length) cy.animate({ center:{ eles:n } }, { duration:250 }); }
    const r = document.querySelector(`.row[data-o="${CSS.escape(id)}"]`); if (r) r.scrollIntoView({ block:"nearest" }); }
  function applySelection() {
    const rs = S.sel ? related(S.sel) : null;
    // map
    Object.entries(markers).forEach(([id, m]) => { const o = OBJ[id]; const out = inRange(o) ? 1 : .3;
      const g = rs && !rs.has(id) ? .12 : 1; const sel = id === S.sel;
      m.dot.setStyle({ opacity:g*out, fillOpacity:.85*g*out, weight: sel ? 3 : 1, color: sel ? "#FFFFFF" : "#0F1419", radius: sel ? 12 : (isMobile() ? 9 : 6) });
      if (m.area) m.area.setStyle({ opacity:.5*g*out, fillOpacity:.06*g*out }); if (m.lbl) m.lbl.setOpacity(g*out); });
    // log
    document.querySelectorAll(".row").forEach(r => { const id = r.dataset.o; r.classList.toggle("sel", id === S.sel); r.classList.toggle("ghost", !!rs && !rs.has(id)); });
    // tables/bars
    document.querySelectorAll("[data-o].click, .bar[data-o], .tll li[data-o]").forEach(el => el.classList.toggle("sel", el.dataset.o === S.sel));
    // graph
    if (cy) cy.batch(() => { cy.elements().removeClass("faded hl sel");
      if (rs) { cy.nodes().forEach(n => { if (!rs.has(n.id())) n.addClass("faded"); });
        cy.edges().forEach(e => { const on = (e.source().id() === S.sel || e.target().id() === S.sel || e.id() === S.sel); e.addClass(on ? "hl" : "faded"); });
        const n = cy.getElementById(S.sel); if (n.length) n.addClass("sel"); } });
    drawTimeline(); renderStatus();
  }
  function inRange(o) { if (!S.range || !o || !o.date) return true; return o.date >= S.range[0] && o.date <= S.range[1] + 864e5; }

  /* ---------------- inspector ---------------- */
  function renderInspector() {
    const box = $("insp"), o = S.sel && OBJ[S.sel];
    $("crumbs").innerHTML = S.hist.slice(-5).map(id => `<button data-o="${esc(id)}">${esc(OBJ[id] ? OBJ[id].short || id : id)}</button><span>›</span>`).join("") + (o ? `<span class="cur">${esc(o.short || o.id)}</span>` : `<span>no selection</span>`);
    $("backBtn").disabled = !S.hist.length; $("backBtn").classList.toggle("dim", !S.hist.length);
    $("sheetTitle").textContent = o ? o.title : "Object inspector";
    renderActions(o);
    document.querySelectorAll("#inspTabs button").forEach(b => b.classList.toggle("on", b.dataset.i === S.itab));
    if (!o) { box.innerHTML = `<p class="empty">Select a map marker, graph node, log row, indicator, market or scenario. Selection is shared across every pane and kept in the URL for deep links.</p>`; return; }
    const head = `<div class="otype"><span class="ic">${ICON[o.type]}</span><div><div class="otitle">${esc(o.type === "report" || o.type === "news" ? o.short : o.title)}</div><div class="oid mono">${esc(o.type.toUpperCase())} · ${esc(o.id)} ${o.live ? '<span class="tag live">LIVE</span>' : ""} ${/unconfirmed|claim/i.test(o.status || "") ? '<span class="tag unc">UNCONFIRMED</span>' : ""}</div></div></div>`;
    let body = "";
    if (S.itab === "props") {
      body = `<p class="lead">${esc(o.summary || "")}</p><table class="kv">${o.props.map(p => `<tr><td>${esc(p[0])}</td><td>${p[1] && /^</.test(String(p[1])) ? p[1] : esc(p[1])}</td></tr>`).join("")}
        ${o.grade ? `<tr><td>Reliability</td><td><span class="gr">${esc(o.grade)}</span></td></tr>` : ""}
        <tr><td>Deep link</td><td><button class="btn sm" id="copyLink" type="button">Copy link</button></td></tr></table>`;
      if (o.type === "market") body += marketDetail(o);
    } else if (S.itab === "rels") {
      const rs = (ADJ[o.id] || []); const groups = {};
      rs.forEach(r => { (groups[r.label] = groups[r.label] || []).push(r); });
      body = Object.keys(groups).length ? Object.entries(groups).map(([k, v]) => `<h3>${esc(k)} (${v.length})</h3>${v.map(r => olink(r.id) + (r.ev ? `<button class="olink" data-o="${r.ev}" title="Evidence">${r.ev}</button>` : "")).join("")}`).join("") : `<p class="empty">No linked objects.</p>`;
    } else {
      body = (o.sources || []).length ? `<table class="kv">${o.sources.map(s => `<tr><td>${s.grade ? `<span class="gr">${esc(s.grade)}</span>` : "—"}</td><td>${link(s.url, s.t)}</td></tr>`).join("")}</table>` : `<p class="empty">Derived object; see Sources tab of linked objects.</p>`;
      body += `<p class="note" style="margin-top:8px">Grades: NATO admiralty, reliability A–F, credibility 1–6.</p>`;
    }
    box.innerHTML = head + body;
    const cp = $("copyLink"); if (cp) cp.onclick = () => { const u = location.origin + location.pathname + "?sel=" + encodeURIComponent(o.type + ":" + o.id);
      (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(() => cp.textContent = "Copied", () => { cp.textContent = u; }); };
  }
  /* actions on the selected object: Show on map / Show in graph / Related reports */
  function sitesOf(id) { return [...related(id)].map(i => OBJ[i]).filter(x => x && x.type === "site"); }
  function renderActions(o) { const a = $("acts"); if (!a) return; if (!o) { a.innerHTML = ""; return; }
    const hasMap = !!map && sitesOf(o.id).length > 0, hasG = !!cy && cy.getElementById(o.id).length > 0;
    a.innerHTML = `<button class="btn sm" data-a="map" ${hasMap ? "" : "disabled"}>Show on map</button><button class="btn sm" data-a="graph" ${hasG ? "" : "disabled"}>Show in graph</button><button class="btn sm" data-a="rel">Related reports</button>`; }
  function doAction(act) { const id = S.sel, o = id && OBJ[id]; if (!o) return;
    if (act === "map") { if (isMobile()) showMobile("map"); else showCenter("map"); setTimeout(() => flyPadded(id, false), 80); }
    else if (act === "graph") { if (isMobile()) { showMobile("more"); showMore("graph"); }
      setTimeout(() => { const n = cy && cy.getElementById(id); if (n && n.length) { cy.resize(); cy.animate({ center:{ eles:n }, zoom:Math.max(cy.zoom(), 1) }, { duration:250 }); } }, 120); }
    else if (act === "rel") { S.rel = id; S.cat = "all"; $("logCat").value = "all"; renderLog(); renderChips(); if (isMobile()) showMobile("feed"); else $("log").scrollTo({ top:0 }); }
  }
  function marketDetail(o) { const m = o.raw, v = live.pm[m.key];
    return `<h3>Price</h3><div class="kpi"><div class="v">${(v ?? m.value).toFixed(1)}%</div><div class="d">${v != null ? `LIVE · ${fmt(live.pmAt)} AST` : `SNAPSHOT · ${fmt(new Date(D.markets.as_of))} AST`}</div></div>`; }

  /* ---------------- intel log ---------------- */
  function logItems() {
    let items = Object.values(OBJ).filter(o => o.type === "report" || o.type === "news");
    if (S.cat === "pinned") items = items.filter(o => M.pins.has(o.id)); else if (S.cat !== "all") items = items.filter(o => o.cat === S.cat);
    if (S.rel) { const rs = related(S.rel); items = items.filter(o => rs.has(o.id) || (o.refs || []).some(r => refId(r) === S.rel)); }
    if (S.range) items = items.filter(inRange);
    if (S.bbox && map) { const b = map.getBounds();
      items = items.filter(o => (o.refs || []).some(r => { const s = OBJ[refId(r)]; return s && s.type === "site" && b.contains([s.lat, s.lng]); })); }
    const k = S.sort;
    items.sort((a, b) => k === "sev" ? (SEVR[b.sev]||0) - (SEVR[a.sev]||0) || b.date - a.date : k === "grade" ? String(a.grade).localeCompare(String(b.grade)) : b.date - a.date);
    return items;
  }
  function renderLog() {
    const items = logItems();
    document.querySelectorAll(".loghead button").forEach(b => b.classList.toggle("on", b.dataset.s === S.sort));
    $("log").innerHTML = items.map(o => { const d = new Date(o.date);
      return `<div class="row${M.pins.has(o.id) ? " pinned" : ""}" data-o="${esc(o.id)}" tabindex="0"><div class="tm"><span class="dt">${fmtDay(d)}<br>${fmt(d,{day:undefined,month:undefined})}</span><span class="ago">${ago(evtMs(o))}</span></div><div>${sevChip(o.sev)}</div><div><span class="gr">${esc(o.grade)}</span></div>
        <div><div class="tx">${esc(o.title)}</div><div class="mt">${M.pins.has(o.id) ? "★ " : ""}${esc(o.id)} · ${esc(o.cat)}${o.event && o.event !== "—" ? " · evt " + esc(o.event) : ""} ${o.live ? '<span class="tag live">LIVE</span>' : '<span class="tag snap">SNAP</span>'} ${/unconfirmed/i.test(o.status||"") ? '<span class="tag unc">UNCONFIRMED</span>' : ""}${/not current/i.test(o.status||"") ? '<span class="tag err">STALE</span>' : ""}${o.type==="news" ? '<span class="tag unc">UNVETTED</span>' : ""}</div></div></div>`; }).join("") || `<p class="empty" style="padding:8px">No reports match the current filters.</p>`;
    applySelection(); renderPeek();
  }
  const evtMs = o => { const e = Date.parse(o.event); return !isNaN(e) && /T/.test(o.event || "") ? e : o.date; };
  const ago = t => { const m = Math.max(0, Math.round((Date.now() - t) / 6e4)); return m < 1 ? "now" : m < 60 ? m + "m ago" : m < 2880 ? Math.round(m / 60) + "h ago" : Math.round(m / 1440) + "d ago"; };

  /* ---------------- map ---------------- */
  function initMap() {
    if (!window.L) { $("cv-map").innerHTML = `<p class="empty" style="padding:10px">Map library failed to load.</p>`; return; }
    map = L.map("mapEl", { zoomControl:true, attributionControl:true }).setView(ls.get("mapfocus") === "region" ? [25.5, 51.5] : [isMobile() ? 24.95 : 25.4, 51.35], ls.get("mapfocus") === "region" ? 5 : 8);
    map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
    // CARTO Dark Matter now returns an "API KEY REQUIRED" tile without a key, so use Esri's keyless Dark Gray Canvas
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", { maxZoom:12, attribution:'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors' }).addTo(map);
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}", { maxZoom:12, opacity:.6 }).addTo(map);
    // range rings (distance only, no capability claims) and approximate Hormuz traffic separation scheme
    [100, 250, 500].forEach(km => { L.circle([26.57, 56.25], { radius:km*1000, color:"#4C90F0", weight:1, opacity:.35, dashArray:"3 5", fill:false, interactive:false }).addTo(map);
      L.tooltip({ permanent:true, direction:"center", className:"maplbl" }).setLatLng([26.57 + km/111, 56.25]).setContent(`${km} KM`).addTo(map); });
    const tssOut = [[26.30,55.80],[26.55,56.25],[26.45,56.52],[26.05,56.78],[25.70,57.10]], tssIn = [[25.76,57.22],[26.12,56.90],[26.55,56.64],[26.70,56.25],[26.44,55.78]];
    [tssOut, tssIn].forEach((p, i) => L.polyline(p, { color:"#4FB3BF", weight:1.5, opacity:.7, dashArray: i ? "6 4" : null, interactive:false }).addTo(map));
    L.tooltip({ permanent:true, direction:"right", className:"maplbl" }).setLatLng([25.72, 57.25]).setContent("TSS LANES (APPROX.)").addTo(map);
    Object.values(OBJ).filter(o => o.type === "site").forEach(o => {
      const col = CAT[o.layer], m = {};
      if (o.approx) m.area = L.circle([o.lat, o.lng], { radius:(o.raw.r || 30) * 1000, color:col, weight:1, dashArray:"2 4", opacity:.5, fillOpacity:.06, interactive:false }).addTo(map);
      m.dot = L.circleMarker([o.lat, o.lng], { radius:isMobile() ? (o.raw.qa ? 8 : 9) : 6, color:"#0F1419", weight:1, fillColor:col, fillOpacity:.85, bubblingMouseEvents:false }).addTo(map);
      if (!isMobile()) m.dot.bindPopup(() => `<div class="mono" style="color:#8A97A5">${esc(o.id)} · ${esc(o.layer.toUpperCase())}</div><b>${esc(o.title)}</b><div style="margin:4px 0">${esc(o.raw.status)}</div><div>${esc(o.summary)}</div><div style="margin-top:6px"><span class="gr">${esc(o.raw.grade)}</span> ${link(o.raw.url, o.raw.source)}</div>`, { maxWidth:300 });
      m.dot.on("click", () => select(o.id, { focus:false, fromUser:false }));
      if (["SITE-HORMUZ","SITE-UDEID","SITE-RASLAFFAN","SITE-DOHA","SITE-NORTHFIELD","SITE-PICKAXE","SITE-CARRIERS","SITE-ALISALEM","SITE-HOUTHI","SITE-FORDOW"].includes(o.id))
        m.lbl = L.tooltip({ permanent:true, direction:"right", className:"maplbl", offset:[8,0] }).setLatLng([o.lat, o.lng]).setContent(o.short).addTo(map);
      m.layer = o.layer; markers[o.id] = m;
    });
    map.on("moveend", () => { if (S.bbox) renderLog(); });
    map.on("click", () => { if (isMobile() && S.sel) select(null); });
    $("layerToggles").innerHTML = `<span class="lt">${LAYERS.map(l => `<label title="Toggle ${l} layer"><input type="checkbox" data-l="${l}" ${S.layers[l]?"checked":""}><i style="background:${CAT[l]}"></i>${l === "qatar" ? "QATAR" : l.slice(0,4).toUpperCase()}</label>`).join("")}</span>`;
    const fc = L.control({ position:"topright" }); fc.onAdd = () => { const d = L.DomUtil.create("div", "leaflet-bar mapfocus"); d.innerHTML = `<button id="mapFocus" type="button" title="Switch the map between Qatar and the wider region">${ls.get("mapfocus") === "region" ? "VIEW REGION" : "VIEW QATAR"}</button>`; L.DomEvent.disableClickPropagation(d); return d; }; fc.addTo(map);
    $("mapFocus").onclick = () => { const r = ls.get("mapfocus") === "region"; ls.set("mapfocus", r ? "qatar" : "region"); $("mapFocus").textContent = r ? "VIEW QATAR" : "VIEW REGION"; map.flyTo(r ? [isMobile() ? 24.95 : 25.4, 51.35] : [25.5, 51.5], r ? 8 : 5, { duration:.7 }); };
    $("layerToggles").onchange = e => { const l = e.target.dataset.l; if (!l) return; S.layers[l] = e.target.checked; applyLayers(); renderChips(); };
  }
  function applyLayers() { Object.values(markers).forEach(m => { const on = S.layers[m.layer];
    [m.dot, m.area, m.lbl].forEach(x => { if (!x) return; if (on && !map.hasLayer(x)) x.addTo(map); if (!on && map.hasLayer(x)) map.removeLayer(x); }); });
    document.querySelectorAll("#layerToggles input").forEach(i => i.checked = S.layers[i.dataset.l]); }

  /* ---------------- graph ---------------- */
  function initGraph() {
    if (!window.cytoscape) { $("graphEl").innerHTML = `<p class="empty" style="padding:8px">Graph library failed to load.</p>`; return; }
    const hasF = (() => { try { if (window.cytoscapeFcose) cytoscape.use(window.cytoscapeFcose); return true; } catch (e) { return !!window.cytoscapeFcose; } })();
    const els = [];
    Object.values(OBJ).forEach(o => { if (o.type === "actor") els.push({ data:{ id:o.id, label:o.short, kind:"actor", group:o.group } });
      if (o.type === "site") els.push({ data:{ id:o.id, label:o.short, kind:"site", col:CAT[o.layer] } }); });
    Object.values(OBJ).filter(o => o.type === "link").forEach(o => els.push({ data:{ id:o.id, source:o.a, target:o.b, label:o.summary, tone:o.tone } }));
    D.geo.items.forEach(g => g.actors.forEach(a => els.push({ data:{ id:`LOC-${g.id}-${a}`, source:"SITE-"+g.id.toUpperCase(), target:"ACT-"+a, label:"involves", tone:"located" } })));
    const toneCol = { hostile:"#E5484D", ally:"#3DBE8B", command:"#4C90F0", support:"#F08A24", mediate:"#8FBF9F", oversight:"#C678DD", constraint:"#F2C94C", located:"#3A4652" };
    cy = cytoscape({ container:$("graphEl"), elements:els, minZoom:.3, maxZoom:2.5,
      style:[
        { selector:"node", style:{ "background-color":"#1E252D", "border-width":1, "border-color":"#5C6773", label:"data(label)", color:"#E1E6EB", "font-size":9, "font-family":"IBM Plex Mono, monospace", "text-valign":"bottom", "text-margin-y":3, width:14, height:14, "text-outline-color":"#0F1419", "text-outline-width":2 } },
        { selector:"node[kind='actor']", style:{ shape:"round-rectangle", width:20, height:20, "background-color":"#24364d", "border-color":"#4C90F0", "font-size":10, "font-weight":600 } },
        { selector:"node[kind='site']", style:{ shape:"ellipse", width:9, height:9, "background-color":"data(col)", "border-width":0, "font-size":8, color:"#8A97A5" } },
        { selector:"edge", style:{ width:1, "line-color":e => toneCol[e.data("tone")] || "#3A4652", "curve-style":"bezier", opacity:.7, "target-arrow-shape":e => e.data("tone")==="located" ? "none" : "triangle", "target-arrow-color":e => toneCol[e.data("tone")] || "#3A4652", "arrow-scale":.6 } },
        { selector:"edge.hl", style:{ width:2, opacity:1, label:"data(label)", "font-size":8, color:"#E1E6EB", "text-rotation":"autorotate", "text-background-color":"#0F1419", "text-background-opacity":1, "text-background-padding":1, "font-family":"IBM Plex Mono, monospace" } },
        { selector:".faded", style:{ opacity:.1 } },
        { selector:"node.sel", style:{ "border-color":"#FFFFFF", "border-width":2 } },
        { selector:".hiddenEdge", style:{ display:"none" } }
      ],
      layout: hasF ? { name:"fcose", animate:false, randomize:true, nodeRepulsion:6500, idealEdgeLength:55, nodeSeparation:60, seed:7 } : { name:"cose", animate:false }
    });
    cy.on("tap", "node", e => select(e.target.id(), { fromUser:true }));
    cy.on("tap", "edge", e => { const id = e.target.id(); if (OBJ[id]) select(id, { fromUser:true }); });
    cy.on("tap", e => { if (e.target === cy) select(null); });
    const types = ["all","hostile","ally","command","support","mediate","oversight","constraint","located"];
    $("edgeType").innerHTML = types.map(t => `<option value="${t}">${t === "all" ? "All relationships" : t}</option>`).join("");
    $("edgeType").onchange = e => { S.edge = e.target.value; cy.edges().forEach(x => x.toggleClass("hiddenEdge", S.edge !== "all" && x.data("tone") !== S.edge)); renderChips(); };
    $("graphFit").onclick = () => cy.fit(undefined, 12);
    cy.fit(undefined, 12);
  }

  /* ---------------- timeline ---------------- */
  const T0 = Date.parse("2026-10-01T00:00:00+03:00"), T1 = Date.parse("2026-12-06T00:00:00+03:00");
  const LANES = ["maritime","military","energy","nuclear","diplomatic","reports"];
  let brush = null;
  function drawTimeline() {
    const svg = $("tl"); if (!svg) return; const W = svg.clientWidth || 600, H = svg.clientHeight || 90, L = 70, R = 8;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const x = t => L + (t - T0) / (T1 - T0) * (W - L - R), lh = (H - 16) / LANES.length;
    let g = "";
    LANES.forEach((ln, i) => { g += `<text x="4" y="${i*lh+lh*0.7}" fill="#5C6773" font-size="9" font-family="IBM Plex Mono">${ln.toUpperCase()}</text><line x1="${L}" x2="${W-R}" y1="${(i+1)*lh}" y2="${(i+1)*lh}" stroke="#2B343E"/>`; });
    for (let t = T0; t <= T1; t += 7*864e5) g += `<line x1="${x(t)}" x2="${x(t)}" y1="0" y2="${H-14}" stroke="#1E252D"/><text x="${x(t)+2}" y="${H-3}" fill="#5C6773" font-size="9" font-family="IBM Plex Mono">${fmtDay(new Date(t))}</text>`;
    // density of reports per day
    const days = {}; Object.values(OBJ).filter(o => o.type === "report" || o.type === "news").forEach(o => { const d = Math.floor((o.date - T0)/864e5); days[d] = (days[d]||0)+1; });
    const mx = Math.max(1, ...Object.values(days));
    Object.entries(days).forEach(([d, c]) => { const t = T0 + d*864e5; g += `<rect x="${x(t)}" y="${5*lh + lh*(1 - c/mx)}" width="${Math.max(2,(W-L-R)/66-1)}" height="${lh*c/mx}" fill="#4C90F0" opacity=".6"/>`; });
    const rs = S.sel ? related(S.sel) : null;
    Object.values(OBJ).filter(o => o.type === "event").forEach(o => { const i = Math.max(0, LANES.indexOf(o.cat)); const op = (rs && !rs.has(o.id) ? .15 : 1) * (inRange(o) ? 1 : .25);
      g += `<rect data-o="${o.id}" x="${x(o.date)-3}" y="${i*lh+2}" width="6" height="${lh-4}" fill="${CAT[o.cat]}" opacity="${op}" stroke="${o.id===S.sel?"#fff":"none"}" style="cursor:pointer"><title>${esc(o.short)}: ${esc(o.title)}</title></rect>`; });
    if (S.range) g += `<rect x="${x(S.range[0])}" y="0" width="${Math.max(1, x(S.range[1]+864e5)-x(S.range[0]))}" height="${H-14}" fill="#4C90F0" opacity=".12" stroke="#4C90F0" stroke-width="1" pointer-events="none"/>`;
    if (brush) g += `<rect x="${Math.min(brush.a,brush.b)}" y="0" width="${Math.abs(brush.b-brush.a)}" height="${H-14}" fill="#68A5FF" opacity=".18" pointer-events="none"/>`;
    svg.innerHTML = g;
    $("tlRange").textContent = S.range ? `${fmtDay(new Date(S.range[0]))} → ${fmtDay(new Date(S.range[1]))}` : "ALL TIME · double-click to clear";
    svg._x = x; svg._inv = px => T0 + (px - L) / (W - L - R) * (T1 - T0);
  }
  function initTimeline() {
    const svg = $("tl"); const pt = e => { const r = svg.getBoundingClientRect(); const c = e.touches ? e.touches[0] : e; return c.clientX - r.left; };
    const down = e => { const t = e.target; if (t.dataset && t.dataset.o) { select(t.dataset.o, { fromUser:true }); return; } brush = { a:pt(e), b:pt(e) }; };
    const move = e => { if (!brush) return; brush.b = pt(e); drawTimeline(); };
    const up = () => { if (!brush) return; const a = Math.min(brush.a, brush.b), b = Math.max(brush.a, brush.b); brush = null;
      if (b - a > 4) { const day = t => { const d = new Date(t); return Date.parse(new Intl.DateTimeFormat("en-CA",{timeZone:TZ}).format(d) + "T00:00:00+03:00"); };
        S.range = [day(Math.max(T0, svg._inv(a))), day(Math.min(T1, svg._inv(b)))]; }
      renderLog(); renderChips(); };
    svg.addEventListener("mousedown", down); window.addEventListener("mousemove", move); window.addEventListener("mouseup", up);
    svg.addEventListener("touchstart", down, { passive:true }); svg.addEventListener("touchmove", move, { passive:true }); svg.addEventListener("touchend", up);
    svg.addEventListener("dblclick", () => { S.range = null; renderLog(); renderChips(); });
  }

  /* ---------------- chips / status ---------------- */
  function renderChips() {
    const c = [];
    if (S.sel && !isMobile()) c.push(["sel", `SEL ${S.sel}`]);
    if (S.range) c.push(["range", `TIME ${fmtDay(new Date(S.range[0]))}–${fmtDay(new Date(S.range[1]))}`]);
    if (S.rel) c.push(["rel", `REL ${S.rel}`]);
    if (S.bbox) c.push(["bbox", "LOG ∩ MAP VIEW"]);
    if (S.cat !== "all") c.push(["cat", `CAT ${S.cat.toUpperCase()}`]);
    LAYERS.filter(l => !S.layers[l]).forEach(l => c.push(["layer:" + l, `HIDE ${l.toUpperCase()}`]));
    if (S.edge !== "all") c.push(["edge", `EDGE ${S.edge.toUpperCase()}`]);
    $("chips").innerHTML = c.map(([k, t]) => `<span class="chip">${esc(t)}<button data-k="${k}" aria-label="Remove filter ${esc(t)}">✕</button></span>`).join("");
    renderStatus();
  }
  function clearChip(k) {
    if (k === "sel") select(null); else if (k === "rel") { S.rel = null; renderLog(); } else if (k === "range") { S.range = null; renderLog(); }
    else if (k === "bbox") { S.bbox = false; $("bboxOnly").checked = false; renderLog(); }
    else if (k === "cat") { S.cat = "all"; $("logCat").value = "all"; renderLog(); }
    else if (k.startsWith("layer:")) { S.layers[k.slice(6)] = true; applyLayers(); }
    else if (k === "edge") { S.edge = "all"; $("edgeType").value = "all"; cy && cy.edges().removeClass("hiddenEdge"); }
    renderChips();
  }
  function renderStatus() {
    const st = k => feed[k].state === "ok" ? `<span class="ok">● LIVE</span>` : feed[k].state === "error" ? `<span class="er">● FAIL→SNAP</span>` : `<span class="sn">● …</span>`;
    const nLog = document.querySelectorAll(".row").length, nAll = Object.values(OBJ).filter(o => o.type === "report" || o.type === "news").length;
    $("status").innerHTML = `<span>POLYMARKET ${st("polymarket")}</span><span>CLOB ${st("clob")}</span><span>GDELT ${st("gdelt")}</span><span>KALSHI · OIL · UKMTO <span class="sn">● SNAPSHOT</span></span>
      <span>LOG <b>${nLog}/${nAll}</b></span><span>OBJECTS <b>${Object.keys(OBJ).length}</b></span><span>SEL <b>${esc(S.sel || "—")}</b>${S.sel ? ` (+${related(S.sel).size-1} linked)` : ""}</span>
      <span>OFFLINE CACHE <b>${esc(String(S.sw || "…").slice(0, 28))}</b></span><span>ASSESSED <b>${esc(fmt(new Date(D.meta.updated)))} AST</b></span><span>REFRESHED <b id="refreshedAt">${live.lastRefresh ? esc(fmt(live.lastRefresh,{second:"2-digit"})) + " AST" : "—"}</b></span>`;
    renderStale();
  }

  /* ---------------- charts ---------------- */
  function lineChart(el, labels, series, o) {
    o = o || {}; const W = 640, H = 220, P = { l:38, r:10, t:10, b:24 };
    const all = series.flatMap(s => s.values).filter(v => v != null);
    let lo = o.min ?? Math.floor(Math.min(...all)/5)*5, hi = o.max ?? Math.ceil(Math.max(...all)/5)*5; if (hi === lo) hi = lo + 1;
    const n = labels.length, x = i => P.l + (n === 1 ? 0 : i*(W-P.l-P.r)/(n-1)), y = v => P.t + (hi-v)*(H-P.t-P.b)/(hi-lo);
    let g = "";
    for (let k = 0; k <= 4; k++) { const v = lo + k*(hi-lo)/4; g += `<line x1="${P.l}" x2="${W-P.r}" y1="${y(v)}" y2="${y(v)}" stroke="#2B343E"/><text x="${P.l-4}" y="${y(v)+3}" fill="#5C6773" font-size="9" text-anchor="end" font-family="IBM Plex Mono">${(o.pre||"")+Math.round(v)+(o.suf||"")}</text>`; }
    const step = Math.max(1, Math.ceil(n/7)); labels.forEach((l, i) => { if (i % step === 0 || i === n-1) g += `<text x="${x(i)}" y="${H-8}" fill="#5C6773" font-size="9" text-anchor="middle" font-family="IBM Plex Mono">${esc(l)}</text>`; });
    (o.ann||[]).forEach(a => { g += `<line x1="${x(a.at)}" x2="${x(a.at)}" y1="${P.t}" y2="${H-P.b}" stroke="#F2C94C" stroke-dasharray="2 3"/><text x="${x(a.at)+3}" y="${P.t+9}" fill="#F2C94C" font-size="9" font-family="IBM Plex Mono">${esc(a.label)}</text>`; });
    series.forEach(s => { g += `<polyline fill="none" stroke="${s.color}" stroke-width="1.5" points="${s.values.map((v,i)=>v==null?null:`${x(i).toFixed(1)},${y(v).toFixed(1)}`).filter(Boolean).join(" ")}"/>`; });
    el.innerHTML = `<div class="legend">${series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join("")}</div><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.aria||"chart")}">${g}</svg>`;
  }
  function gaugeSVG(v) {
    const arc = (f, t, c) => { const r = 78, cx = 100, cy = 100, p = s => [cx + r*Math.cos(Math.PI - s*Math.PI), cy - r*Math.sin(Math.PI - s*Math.PI)]; const [a,b] = p(f), [c2,d] = p(t); return `<path d="M${a} ${b} A${r} ${r} 0 0 1 ${c2} ${d}" stroke="${c}" stroke-width="10" fill="none"/>`; };
    const t = v/100, nx = 100 + 64*Math.cos(Math.PI - t*Math.PI), ny = 100 - 64*Math.sin(Math.PI - t*Math.PI);
    return `<svg viewBox="0 0 200 118" aria-label="Escalation index gauge">${arc(0,.2,"#3DBE8B")}${arc(.2,.4,"#3DA9FC")}${arc(.4,.6,"#F2C94C")}${arc(.6,.8,"#F08A24")}${arc(.8,1,"#E5484D")}<line x1="100" y1="100" x2="${nx}" y2="${ny}" stroke="#E1E6EB" stroke-width="2"/><circle cx="100" cy="100" r="4" fill="#E1E6EB"/></svg>`;
  }

  /* ---------------- center views ---------------- */
  const tbl = (head, rows) => `<table class="t"><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr>${rows.join("")}</table>`;
  function qKpi() { const q = qModel(); return { value:q.fused + "/100", label:"Qatar exposure index", detail:`${q.level} · Doha impact ${Math.round(q.pm30)}% in 30 d · 90-d outlook ${q.out90}`, tone:q.fused >= 70 ? "bad" : "warn" }; }
  function renderOverview() {
    const m = D.meta, k = "p" + S.horizon;
    $("cv-overview").innerHTML = `<div class="ovgrid"><div class="gauge-wrap">${gaugeSVG(m.index)}<div class="gauge-num">${m.index}<small>/100</small></div><div class="gauge-lvl">${esc(m.level)} · CONF ${esc(m.confidence.toUpperCase())}<br><span class="mono" style="color:#8A97A5">${esc(m.index_range)}</span></div></div>
      <div><h3>${esc(m.title)}</h3><p class="lead">${esc(m.bottom_line)}</p></div></div>
      <div class="kpis">${[qKpi(), ...m.metrics].map(x => { let v = x.value, lv = false; if (x.live && live.pm[x.live] != null) { v = live.pm[x.live].toFixed(1) + "%"; lv = true; }
        return `<div class="kpi ${x.tone||""}"><div class="v">${esc(v)}</div><div class="l">${esc(x.label)} ${x.live ? `<span class="tag ${lv?"live":"snap"}">${lv?"LIVE":"SNAP"}</span>` : ""}</div><div class="d">${esc(x.detail)}</div></div>`; }).join("")}</div>
      <h3>Scenarios · from today's war baseline</h3><div class="seg" id="hseg"><button data-h="30" class="${S.horizon===30?"on":""}">30D · TO 3 JAN</button><button data-h="90" class="${S.horizon===90?"on":""}">90D · TO 4 MAR</button></div>
      <div class="bars">${D.scenarios.items.map(s => `<div class="bar" data-o="SCN-${s.id}"><div class="lbl">${esc(s.id+". "+s.name)}</div><div class="trk"><div class="fil" style="width:${s[k]}%;background:${{A:"#3DBE8B",B:"#3DA9FC",C:"#F2C94C",D:"#F08A24",E:"#E5484D"}[s.id]}"></div></div><div class="val">${s[k]}%</div></div>`).join("")}</div>
      <p class="note">Sum ${D.scenarios.items.reduce((a,s)=>a+s[k],0)}% · fused across four model views (Ensemble tab).</p>
      <div class="cols2"><div><h3>Key drivers</h3><ol class="plain">${m.drivers.map(d => `<li>${esc(d)}</li>`).join("")}</ol></div>
      <div><h3>▲ Would raise risk</h3><ul class="plain">${D.changers.up.map(x => `<li>${esc(x)}</li>`).join("")}</ul><h3>▼ Would lower risk</h3><ul class="plain">${D.changers.down.map(x => `<li>${esc(x)}</li>`).join("")}</ul><p class="note">${esc(D.changers.unknowns)}</p></div></div>
      <h3 id="tlList">Timeline · 4 Oct – 4 Dec 2026</h3><ul class="tll">${D.timeline.map(t => `<li data-o="${t.id}"><span class="mono">${esc(t.date)}</span><span>${esc(t.event)} <span class="s">— ${esc(t.source)}</span></span></li>`).join("")}</ul>
      <h3>Posture · nuclear · diplomacy</h3><dl class="props">${D.posture.map(p => `<dt>${esc(p[0])}</dt><dd>${esc(p[1])}</dd>`).join("")}</dl>`;
    $("hseg").onclick = e => { const b = e.target.closest("button"); if (b) { S.horizon = +b.dataset.h; renderOverview(); applySelection(); } };
  }
  function renderEnsemble() { const e = D.ensemble, L = D.scenarios.order.join("/");
    $("cv-ensemble").innerHTML = `<p class="note">${esc(e.note)}</p>` + tbl(["Model","Index","Weight",`30D ${L}`,`90D ${L}`,"Evidence quality"], e.models.map(r => `<tr class="${r.fused?"fused":""}"><td>${esc(r.name)}</td><td class="n">${r.index}</td><td class="n">${r.fused?"—":r.weight+"%"}</td><td class="n">${r.p30.join(" / ")}</td><td class="n">${r.p90.join(" / ")}</td><td>${esc(r.quality)}</td></tr>`)) +
      `<h3>Claim checks</h3>` + tbl(["Claim","Check","Verdict"], e.checks.map(c => `<tr><td>${esc(c[0])}</td><td>${esc(c[1])}</td><td><span class="sev ${c[3]==="good"?"low":"elevated"}">${esc(c[2].toUpperCase())}</span></td></tr>`)); }
  function renderIndicators() {
    const st = ["All","Red","Amber","Green"];
    const rows = Object.values(OBJ).filter(o => o.type === "indicator" && !o.q && (S.indF === "All" || o.raw.state === S.indF));
    $("cv-indicators").innerHTML = `<div class="seg" id="iseg">${st.map(s => `<button data-s="${s}" class="${S.indF===s?"on":""}">${s.toUpperCase()} (${s==="All"?D.indicators.length:D.indicators.filter(i=>i.state===s).length})</button>`).join("")}</div>` +
      tbl(["ID","Indicator","State","Trend","Evidence","Source"], rows.map(o => `<tr class="click" data-o="${o.id}"><td class="mono">${o.id}</td><td>${esc(o.title)}</td><td>${sevChip(o.sev)}<div class="mono" style="color:#8A97A5">${o.raw.state.toUpperCase()}</div></td><td>${esc(o.raw.trend)}</td><td>${esc(o.raw.evidence)}</td><td class="note">${esc(o.raw.source)}</td></tr>`));
    $("iseg").onclick = e => { const b = e.target.closest("button"); if (b) { S.indF = b.dataset.s; renderIndicators(); applySelection(); } };
  }
  function renderMarkets() {
    const items = D.markets.items.map(m => ({ m, v: live.pm[m.key] ?? m.value, lv: live.pm[m.key] != null })).sort((a, b) => b.v - a.v);
    const el = $("cv-markets");
    el.innerHTML = `<p class="note">${live.pmAt ? `<span class="tag live">LIVE</span> Polymarket odds fetched in your browser ${esc(fmt(live.pmAt))} AST.` : `<span class="tag snap">SNAPSHOT</span> ${esc(fmt(new Date(D.markets.as_of)))} AST.`} Kalshi rows are a snapshot (Kalshi blocks browser requests).</p>
      <div class="bars">${items.map(({m,v,lv}) => `<div class="bar" data-o="MKT-${m.key}"><div class="lbl">${esc(m.label)}<div class="meta">${esc(m.venue)}${m.note?" · "+esc(m.note):""} · ${lv?"LIVE":"SNAP"}</div></div><div class="trk"><div class="fil" style="width:${Math.min(100,v)}%;background:${lv?"#3DBE8B":"#4C90F0"}"></div></div><div class="val">${(+v).toFixed(1)}%</div></div>`).join("")}</div>
      <h3>Pause / ceasefire contracts (daily snapshot)</h3><div class="chart" id="pmChart"></div><div id="pmLive"></div>`;
    const H = D.markets.history; lineChart($("pmChart"), H.labels, H.series.map((s, i) => ({ name:s.name, values:s.values, color:["#4C90F0","#8A97A5"][i] })), { min:0, max:100, suf:"%" });
    if (live.hist && live.hist.length > 2) { $("pmLive").innerHTML = `<h3>Live · ${esc(D.markets.live_token_label)}</h3><div class="chart" id="pmLiveC"></div>`;
      lineChart($("pmLiveC"), live.hist.map(p => fmtDay(new Date(p.t*1000))), [{ name:"US strike by 31 Dec (hourly)", values:live.hist.map(p => +(100 - p.p*100).toFixed(1)), color:"#3DBE8B" }], { min:0, max:100, suf:"%" }); }
  }
  function renderEnergy() { const o = D.oil;
    const news = live.news.length ? `<p class="note"><span class="tag live">LIVE</span> GDELT, last 24 h, fetched ${esc(fmt(live.newsAt))} AST. Unvetted (C3); auto-tagged headlines also appear in the intel log.</p>` + tbl(["Seen AST","Headline","Outlet"], live.news.map(n => `<tr class="click" data-o="${n.id}"><td class="n">${n.when ? esc(fmt(n.when)) : ""}</td><td>${link(n.url, n.title)}</td><td class="note">${esc(n.domain)}</td></tr>`))
      : `<p class="note"><span class="tag snap">SNAPSHOT</span> ${esc(D.news_snapshot.source)} as of ${esc(fmt(new Date(D.news_snapshot.as_of)))} AST.${feed.gdelt.state === "error" ? " GDELT live fetch failed (" + esc(feed.gdelt.msg) + "); retrying." : ""}</p>` + tbl(["Time AST","Headline","Outlet"], D.news_snapshot.items.map(r => `<tr><td class="n">${esc(r[0])}</td><td>${esc(r[1])}</td><td class="note">${esc(r[2])}</td></tr>`));
    $("cv-energy").innerHTML = `<p class="note"><span class="tag snap">SNAPSHOT</span> ${esc(o.source)}; as of ${esc(fmt(new Date(o.as_of)))} AST. No free oil API allows browser access.</p><div class="chart" id="oilC"></div>` +
      tbl(["Market","Now","30 Oct","Read"], o.table.map(r => `<tr><td>${esc(r[0])}</td><td class="n">${esc(r[1])}</td><td class="n">${esc(r[2])}</td><td>${esc(r[3])}</td></tr>`)) + `<h3>Headline feed</h3>` + news;
    lineChart($("oilC"), o.labels, [{ name:"Brent $/bbl", values:o.brent, color:"#4C90F0" }, { name:"WTI $/bbl", values:o.wti, color:"#C9A86A" }], { pre:"$", ann:o.annotations }); }
  function renderQatar() {
    const q = D.qatar, m = qModel(), ex = q.exposure, e = ex.ensemble, sc = D.scenarios.items, c = LVC[m.level] || "#F2C94C", R = x => Math.round(x);
    const st = t => `${sevChip(ragSev(t))} <span class="mono">${esc(t.toUpperCase())}</span>`;
    const names = { own:"This dashboard", claude:"Claude", chatgpt:"ChatGPT", gemini:"Gemini" };
    const srcs = a => (a || []).map(x => `<li>${link(x.url, x.t)} <span class="gr">${esc(x.g)}</span></li>`).join("");
    $("cv-qatar").innerHTML = `<div class="ovgrid" id="qHead"><div class="gauge-wrap">${gaugeSVG(m.fused)}<div class="gauge-num">${m.fused}<small>/100</small></div><div class="gauge-lvl" style="color:${c}">QATAR EXPOSURE · ${esc(m.level)}<br><span class="mono" style="color:#8A97A5">90-day outlook ${m.out90} · CONF ${esc(ex.confidence.toUpperCase())}</span></div></div>
      <div><h3>What it means for Qatar and Doha</h3><p class="lead">${esc(q.headline)}</p><p class="note mono">Models: ${m.keys.map(k => `${names[k]} ${R(m.idxOf(k))}`).join(" · ")} → fused ${m.fused} (range ${R(Math.min(...m.keys.map(m.idxOf)))}–${R(Math.max(...m.keys.map(m.idxOf)))}) · region ${D.meta.index}</p></div></div>
      <div class="kpis"><div class="kpi warn"><div class="v">${R(m.pm30)}%</div><div class="l">Material Doha impact, 30 d</div><div class="d">Fused, scenario-weighted</div></div><div class="kpi bad"><div class="v">${R(m.pm90)}%</div><div class="l">Material Doha impact, 90 d</div><div class="d">To 4 Mar 2027</div></div><div class="kpi"><div class="v">${m.counts.Red}R ${m.counts.Amber}A ${m.counts.Green}G</div><div class="l">Qatar tripwires</div><div class="d">Score ${R(m.ind)}/100</div></div><div class="kpi"><div class="v">${R(m.own)}</div><div class="l">This dashboard's own score</div><div class="d">½ tripwires ${R(m.ind)} + ½ scenario mix ${R(m.mix30)}</div></div></div>
      <h3 id="qScen">Qatar impact by scenario</h3>` +
      tbl(["Scenario","P 30/90 d","Impact","Doha impact 30/90 d"], sc.map(x => { const y = q.scenarios.find(z => z.id === x.id);
        return `<tr class="click" data-o="SCN-${x.id}"><td><b>${esc(x.id)}.</b> ${esc(x.name)}<div class="note">${esc(y.label)}</div></td><td class="mono">${x.p30}% / ${x.p90}%</td><td class="mono">${y.impact30} / ${y.impact90}</td><td class="mono">${R(m.c30[x.id])}% / ${R(m.c90[x.id])}%</td></tr>`; })) +
      `<div class="qsect">${sc.map(x => { const y = q.scenarios.find(z => z.id === x.id); return `<details class="qs"><summary><span>${esc(x.id)}. What it means for Qatar: ${esc(y.label)}</span></summary><ul class="plain"><li><b>Airspace:</b> ${esc(y.means.airspace)}</li><li><b>Energy:</b> ${esc(y.means.energy)}</li><li><b>Security:</b> ${esc(y.means.security)}</li><li><b>Economy:</b> ${esc(y.means.economy)}</li><li><b>Residents:</b> ${esc(y.means.residents)}</li></ul></details>`; }).join("")}</div>` +
      `<p class="note">${esc(ex.formula)} Scenario odds come from the regional ensemble; impact scores and conditional probabilities are editable in data/qatar.json.</p>
      <h3>Ensemble: four views, weights ${Object.entries(e.weights).map(([k, v]) => names[k] + " " + v + "%").join(" · ")}</h3>` +
      tbl(["View","Exposure","Weight","Doha impact 30 d","Doha impact 90 d","Quality"], [...m.keys.map(k => `<tr><td>${esc(e.views[k].label)}</td><td class="mono">${R(m.idxOf(k))}</td><td class="mono">${e.weights[k]}%</td><td class="mono">${R(m.pmv(k, 30))}%</td><td class="mono">${R(m.pmv(k, 90))}%</td><td class="note">${esc(e.views[k].quality || "")}</td></tr>`),
        `<tr class="tot"><td><b>FUSED</b></td><td class="mono"><b>${m.fused}</b></td><td class="mono">${R(m.wsum)}%</td><td class="mono"><b>${R(m.pm30)}%</b></td><td class="mono"><b>${R(m.pm90)}%</b></td><td class="note">Weighted mean of the views present</td></tr>`]) +
      `<p class="note">${esc(e.note)}</p><h3>Where the views disagree</h3><ul class="plain">${e.disagreements.map(x => `<li>${esc(x)}</li>`).join("")}</ul>
      <h3>Points checked against sources</h3><ul class="plain">${e.resolutions.map(x => `<li><b>${esc(x.q)}</b> <span class="gr">${esc(x.g)}</span><br>${esc(x.a)}</li>`).join("")}</ul>
      <h3 id="qSect">Sectors</h3><div class="qsect">${q.sectors.map(x => `<details class="qs" id="qs-${x.id}"><summary><span>${esc(x.name)}</span>${st(x.state)}<span class="gr">${esc(x.grade)}</span></summary><p>${esc(x.now)}</p><p class="note"><b>If it escalates:</b> ${esc(x.escalation)}</p><ul class="srcs">${srcs(x.src)}</ul></details>`).join("")}</div>
      <h3 id="qTrip">Qatar tripwires · current status</h3>` +
      tbl(["ID","Tripwire","State","Trend","Evidence","Flips if","Source"], q.tripwires.map(t => `<tr class="click" data-o="QIND-${t.id.slice(1)}"><td class="mono">${esc(t.id)}</td><td>${esc(t.name)}</td><td>${st(t.state)}</td><td>${esc(t.trend)}</td><td>${esc(t.evidence)} <span class="gr">${esc(t.grade)}</span></td><td class="note">${esc(t.trigger)}</td><td class="note">${esc(t.source)}</td></tr>`)) +
      `<h3 id="qGuide">Resident guidance · official sources only</h3><ul class="plain">${q.guidance.map(x => `<li><b>${esc(x.topic)}.</b> ${esc(x.text)} <span class="s">${link(x.url, x.src)}</span> <span class="gr">${esc(x.g)}</span></li>`).join("")}</ul><p class="note">${esc(q.guidance_note)}</p>
      <h3>Linked sites</h3>${["SITE-UDEID","SITE-RASLAFFAN","SITE-NORTHFIELD","SITE-HIA","SITE-DOHA","SITE-MESAIEED","SITE-HAMADPORT","SITE-ACERS","SITE-HORMUZ"].map(olink).join("")}
      <p class="note mono">Qatar module as of ${esc(q.as_of_label)}</p>`;
  }
  function renderSources() {
    const name = { polymarket:"Polymarket Gamma (odds)", clob:"Polymarket CLOB (history)", gdelt:"GDELT DOC 2.0 (headlines)" };
    $("cv-sources").innerHTML = `<h3>Source grading · NATO admiralty</h3>` + tbl(["Source","Type","Grade","Note"], D.grading.map(g => `<tr><td>${esc(g[0])}</td><td>${esc(g[1])}</td><td><span class="gr">${esc(g[2])}</span></td><td>${esc(g[3])}</td></tr>`)) +
      `<h3>Live feed status</h3><ul class="plain">${Object.entries(feed).map(([k, f]) => `<li><span class="tag ${f.state==="ok"?"live":f.state==="error"?"err":"snap"}">${f.state==="ok"?"LIVE":f.state.toUpperCase()}</span> ${esc(name[k])}${f.at ? " · " + esc(fmt(f.at)) + " AST" : ""}${f.msg ? " · " + esc(f.msg) : ""}</li>`).join("")}<li><span class="tag ${S.sw === "active" ? "live" : "snap"}">${S.sw === "active" ? "ON" : "OFF"}</span> Offline cache (service worker): ${esc(S.sw || "…")}. Saved: app shell, last data/*.json, map tiles you viewed. Live APIs are never served from cache.</li><li><span class="tag snap">SNAPSHOT</span> Kalshi, Brent/WTI (Yahoo), Google News, UKMTO/JMIC, CENTCOM, think tanks and official statements (no browser access, or vetted by hand).</li></ul>
      <h3>Method</h3><ul class="plain">${D.meta.method.map(x => `<li>${esc(x)}</li>`).join("")}<li>${esc(D.geo.note)}</li></ul>
      <h3>Source register</h3><ul class="srcs">${D.sources.map(s => `<li>${link(s.href, s.title)} <span class="s">${esc(s.site)} · ${esc(s.date)}</span></li>`).join("")}</ul>
      <div class="disc"><b>DISCLAIMER</b> ${esc(D.meta.disclaimer)}</div>`; }
  function renderCenter() { renderOverview(); renderEnsemble(); renderIndicators(); renderMarkets(); renderEnergy(); renderQatar(); renderSources(); applySelection(); }
  function showCenter(c) {
    document.querySelectorAll("#centerTabs button").forEach(b => b.classList.toggle("on", b.dataset.c === c));
    document.querySelectorAll(".cv").forEach(v => v.classList.toggle("on", v.id === "cv-" + c));
    $("layerToggles").style.display = c === "map" ? "" : "none"; $("paneCenter").dataset.c = c;
    if (c === "map" && map) setTimeout(() => map.invalidateSize(), 30);
    const rm = { overview:"overview", map:"map", ensemble:"ensemble", indicators:"indicators", markets:"markets", sources:"sources" };
    document.querySelectorAll("#rail button").forEach(b => b.classList.toggle("on", b.dataset.v === rm[c]));
  }
  /* ---------------- search ---------------- */
  function initSearch() {
    const q = $("q"), r = $("qres");
    q.oninput = () => { const s = q.value.trim().toLowerCase(); if (s.length < 2) { r.hidden = true; return; }
      const hits = Object.values(OBJ).filter(o => o.type !== "link" && (o.id.toLowerCase().includes(s) || (o.title||"").toLowerCase().includes(s) || (o.summary||"").toLowerCase().includes(s))).slice(0, 12);
      r.innerHTML = hits.map(o => `<div data-o="${esc(o.id)}"><span class="mono" style="color:#5C6773;min-width:70px">${esc(o.type.toUpperCase())}</span><span>${esc((o.title||"").slice(0,80))}</span></div>`).join("") || `<div>No matches</div>`; r.hidden = false; };
    r.onclick = e => { const d = e.target.closest("[data-o]"); if (!d) return; r.hidden = true; q.value = ""; const o = OBJ[d.dataset.o]; if (isMobile()) { closeSearch(); if (o && o.type === "site") showMobile("map"); } else if (o && o.type === "site") showCenter("map"); select(d.dataset.o, { fromUser:true }); };
    document.addEventListener("click", e => { if (!e.target.closest(".search")) r.hidden = true; });
    q.onkeydown = e => { if (e.key === "Enter") { const f = r.querySelector("[data-o]"); if (f) f.click(); } if (e.key === "Escape") { r.hidden = true; q.blur(); } };
  }

  /* ---------------- live fetchers ---------------- */
  async function fetchPolymarket() {
    const items = D.markets.items.filter(i => i.slug), slugs = [...new Set(items.map(i => i.slug))];
    const res = await Promise.allSettled(slugs.map(s => getJSON(GAMMA + encodeURIComponent(s)))); let got = 0;
    res.forEach((r, idx) => { if (r.status !== "fulfilled" || !Array.isArray(r.value) || !r.value[0]) return; const mk = r.value[0].markets || [];
      items.filter(i => i.slug === slugs[idx]).forEach(i => { const m = i.group ? mk.find(x => (x.groupItemTitle||"") === i.group) : mk[0]; if (!m) return;
        let y; try { y = parseFloat(JSON.parse(m.outcomePrices)[0]); } catch (e) { return; } if (!isFinite(y)) return; live.pm[i.key] = i.invert ? 100 - y*100 : y*100; got++; }); });
    if (!got) throw new Error("no prices parsed"); live.pmAt = new Date(); feed.polymarket = { state:"ok", at:live.pmAt, msg:`${got}/${items.length} contracts` };
  }
  async function fetchClob() { const j = await getJSON(`${CLOB}?market=${D.markets.live_token}&interval=1w&fidelity=60`);
    if (!j.history || !j.history.length) throw new Error("empty history"); live.hist = j.history; feed.clob = { state:"ok", at:new Date(), msg:j.history.length + " hourly points" }; }
  const gd = s => { const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(s||""); return m ? new Date(Date.UTC(+m[1], m[2]-1, +m[3], +m[4], +m[5], +m[6])) : null; };
  async function fetchGdelt() { if (Date.now() - lastGdelt < 60000) return; lastGdelt = Date.now();
    const j = await getJSON(GDELT, 30000); const arts = (j.articles || []).filter(a => a.url && a.title); if (!arts.length) throw new Error("no articles");
    const seen = new Set(); live.news = arts.filter(a => { const k = a.title.toLowerCase().slice(0, 60); if (seen.has(k)) return false; seen.add(k); return true; })
      .slice(0, 12).map((a, i) => ({ id:`NEWS-${String(i+1).padStart(2,"0")}`, title:a.title, url:a.url, domain:a.domain, when:gd(a.seendate) }));
    live.newsAt = new Date(); feed.gdelt = { state:"ok", at:live.newsAt, msg:live.news.length + " headlines" }; }
  const guard = (k, fn) => fn().catch(e => { feed[k] = Object.assign({}, feed[k], { state: feed[k].at ? "ok" : "error",
    msg:(feed[k].at ? "kept last good; latest failed: " : "") + (e.name === "AbortError" ? "timeout" : (k === "gdelt" && e.message === "Failed to fetch") ? "blocked or rate-limited (GDELT 429 has no CORS header)" : e.message) }); });
  function updateLiveObjects() {
    D.markets.items.forEach(m => { const o = OBJ["MKT-"+m.key]; if (o) o.live = live.pm[m.key] != null; });
    const p = live.pm.strike_dec31;
    if (p != null) { const id = "SIG-LIVE-PM"; add({ id, type:"report", title:`Polymarket: US strike on Iran by 31 Dec at ${p.toFixed(1)}% (snapshot 73.5% at 12:14 AST)`, short:id, cat:"market", sev:"elevated", grade:"B2", status:"Price", date:live.pmAt.getTime(), pub:live.pmAt.toISOString(), event:"live", url:D.markets.items.find(i=>i.key==="strike_dec31").url, live:true,
      summary:"Live in-browser price.", props:[["Price", `<span class="mono">${p.toFixed(1)}%</span>`], ["Fetched", `<span class="mono">${fmt(live.pmAt,{second:"2-digit"})} AST</span>`]], sources:[{ t:"Polymarket Gamma API", url:"https://polymarket.com/event/us-iran-effective-ceasefire-continues-throughptptpt-20261130", grade:"B2" }], refs:["US","IRAN"] });
      rel(id, "MKT-strike_dec31", "price of"); }
  }
  function renderLastUpd() { const el = $("lastUpd"); if (!el) return;
    const hm = d => new Intl.DateTimeFormat("en-GB", { timeZone:TZ, hour:"2-digit", minute:"2-digit", hour12:false }).format(d);
    const off = !navigator.onLine || (S.cached && !live.lastLive);
    el.classList.toggle("stale", !!off);
    el.textContent = off ? `OFFLINE ${hm(new Date(D.meta.updated))}` : live.lastLive ? `UPD ${hm(live.lastLive)} AST` : `ASSESSED ${hm(new Date(D.meta.updated))}`;
    el.title = off ? "Offline: showing the last saved assessment snapshot" : "Last successful live-feed refresh (Asia/Qatar)"; }
  async function refetchData() { try { const names = FILES.filter(f => f !== "geo" && f !== "graph"); const arr = await Promise.all(names.map(f => getJSON(`data/${f}.json`, 12000, true)));
    names.forEach((f, i) => D[f] = arr[i]); } catch (e) { /* keep current data */ } }
  async function refresh() {
    $("refreshBtn").disabled = true; $("refreshBtn").textContent = "…"; document.body.classList.add("busy"); await refetchData();
    const after = () => { live.lastRefresh = new Date(); if ([feed.polymarket, feed.clob, feed.gdelt].some(f => f.state === "ok")) live.lastLive = live.lastRefresh; renderLastUpd(); buildModel(); updateLiveObjects(); renderLog(); renderCenter(); renderInspector(); renderChips(); };
    await Promise.all([guard("polymarket", fetchPolymarket).then(after), guard("clob", fetchClob).then(after), guard("gdelt", fetchGdelt).then(after)]);
    renderTicker();
    $("refreshBtn").disabled = false; $("refreshBtn").textContent = "↻"; document.body.classList.remove("busy"); renderLastUpd(); renderStale();
    if (feed.gdelt.state === "error" && !gdeltRetry) gdeltRetry = setTimeout(async () => { lastGdelt = 0; await guard("gdelt", fetchGdelt); gdeltRetry = null; if (feed.gdelt.state === "ok") { buildModel(); updateLiveObjects(); renderLog(); renderEnergy(); renderStatus(); } }, 65000);
  }
  function renderTicker() { const m = D.meta, q = qModel(); const c = LVC[m.level] || "#F2C94C", qc = LVC[q.level] || "#F2C94C";
    $("posture").innerHTML = `<span class="b qb" style="background:${qc}" data-go="qatar" role="button" tabindex="0" title="Qatar exposure index (fused). Tap for the Qatar board">QATAR ${q.fused}</span><span class="b rb" style="background:${c}" title="Regional escalation index">${window.innerWidth <= 900 ? "REG" : "REGION " + esc(m.level.slice(0,4))} ${m.index}</span><span style="color:#8A97A5;font-weight:400" class="mono cf">CONF ${esc(m.confidence.toUpperCase())}</span>`;
    $("posture").title = "Qatar exposure " + q.fused + "/100 (" + q.level + "); regional escalation index " + m.index + ". " + m.bottom_line; }
  function tick() { if (document.hidden) return; const d = new Date(); if (d.getSeconds() === 0 || !M.tickd) { M.tickd = 1; renderStale(); }
    $("clkUtc").textContent = d.toISOString().slice(11, 19);
    $("clkAst").textContent = new Intl.DateTimeFormat("en-GB", { timeZone:TZ, hour:"2-digit", minute:"2-digit", second:"2-digit", hour12:false }).format(d); }

  /* ---------------- events ---------------- */
  function wire() {
    document.addEventListener("click", e => {
      const ch = e.target.closest(".chip button"); if (ch) { clearChip(ch.dataset.k); return; }
      const t = e.target.closest("[data-o]"); if (!t || e.target.closest("a") || e.target.closest(".qres")) return;
      if (t.closest(".leaflet-container") || t.closest("#tl")) return;
      const o = OBJ[t.dataset.o]; if (!isMobile() && o && o.type === "site" && !t.closest("#log")) showCenter("map");
      select(t.dataset.o, { fromUser:true });
    });
    $("log").addEventListener("keydown", e => { if (e.key === "Enter" && e.target.dataset.o) select(e.target.dataset.o, { fromUser:true }); });
    document.querySelector(".loghead").onclick = e => { const b = e.target.closest("button"); if (b) { S.sort = b.dataset.s; renderLog(); } };
    const cats = ["all", "pinned", ...new Set(D.signals.map(s => s.cat)), "news"];
    $("logCat").innerHTML = cats.map(c => `<option value="${c}">${c === "all" ? "All categories" : c === "pinned" ? "★ Pinned" : c}</option>`).join("");
    $("logCat").onchange = e => { S.cat = e.target.value; renderLog(); renderChips(); };
    $("bboxOnly").onchange = e => { S.bbox = e.target.checked; renderLog(); renderChips(); };
    $("centerTabs").onclick = e => { const b = e.target.closest("button"); if (b) showCenter(b.dataset.c); };
    $("rail").onclick = e => { const b = e.target.closest("button"); if (!b) return; const v = b.dataset.v;
      if (v === "signals") { isMobile() ? showMobile("feed") : $("log").scrollTo({ top:0 }); $("paneLog").animate([{ outline:"1px solid #4C90F0" }, { outline:"1px solid transparent" }], 900); return; }
      if (v === "timeline") { showCenter("overview"); setTimeout(() => $("tlList") && $("tlList").scrollIntoView({ block:"start" }), 30); return; }
      showCenter(v); };
    $("inspTabs").onclick = e => { const b = e.target.closest("button"); if (b) { S.itab = b.dataset.i; renderInspector(); } };
    $("backBtn").onclick = back; $("clearSel").onclick = () => select(null);
    $("refreshBtn").onclick = refresh;
    $("posture").addEventListener("click", ev => { if (ev.target.closest(".qb")) isMobile() ? (showMobile("board"), showCenter("qatar")) : showCenter("qatar"); });
    document.addEventListener("keydown", e => { if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
      if (e.key === "Escape") select(null); if ((e.key === "Backspace" || (e.key === "z" && (e.metaKey || e.ctrlKey)))) { e.preventDefault(); back(); } if (e.key === "/") { e.preventDefault(); $("q").focus(); } });
    window.addEventListener("hashchange", () => { const m = /sel=([^&]+)/.exec(location.hash); const id = m && decodeURIComponent(m[1]); if (id !== S.sel) select(id || null, { noHash:true }); });
    window.addEventListener("resize", () => { drawTimeline(); map && map.invalidateSize(); });
  }
  function initSplit() {
    if (isMobile()) { initMobile(); const tab = new URLSearchParams(location.search).get("v") || ls.get("tab") || "map"; showMobile(MOBILE_NAV.some(n => n.id === tab) ? tab : "map"); return; }
    if (!window.Split) return;
    const rz = () => { map && map.invalidateSize(); cy && cy.resize(); drawTimeline(); };
    splitH = Split(["#paneLog", "#paneCenter", "#paneRight"], { sizes:[22, 55, 23], minSize:[200, 320, 240], gutterSize:4, snapOffset:0, onDrag:rz, onDragEnd:rz });
    Split(["#inspPane", "#graphPane"], { direction:"vertical", sizes:[56, 44], minSize:[140, 120], gutterSize:4, onDrag:rz, onDragEnd:rz });
  }

  /* ---------------- iOS / PWA helpers ---------------- */
  const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isStandalone = () => navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
  function initIOS() {
    const safari = /Safari/.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(navigator.userAgent);
    let dismissed = false; try { dismissed = localStorage.getItem("fusion.iosHint") === "1"; } catch (e) {}
    if (isIOS() && safari && !isStandalone() && !dismissed) $("iosHint").hidden = false;
    $("iosHintX").onclick = () => { $("iosHint").hidden = true; try { localStorage.setItem("fusion.iosHint", "1"); } catch (e) {} };
    // pull to refresh on scrollable panes
    let y0 = null, el0 = null, pulled = 0; const ptr = $("ptr");
    document.addEventListener("touchstart", e => { const el = e.target.closest("#log"); if (el && el.scrollTop <= 0 && e.touches.length === 1) { y0 = e.touches[0].clientY; el0 = el; } else y0 = null; pulled = 0; }, { passive:true });
    document.addEventListener("touchmove", e => { if (y0 == null) return; pulled = e.touches[0].clientY - y0; if (el0.scrollTop > 0) { y0 = null; ptr.hidden = true; return; }
      if (pulled > 20) { ptr.hidden = false; ptr.textContent = pulled > 90 ? "↑ Release to refresh" : "↓ Pull to refresh"; } else ptr.hidden = true; }, { passive:true });
    document.addEventListener("touchend", () => { if (y0 != null && pulled > 90) { ptr.textContent = "Refreshing…"; refresh().finally(() => setTimeout(() => ptr.hidden = true, 400)); } else ptr.hidden = true; y0 = null; pulled = 0; });
    window.addEventListener("online", () => { renderLastUpd(); renderStale(); refresh(); }); window.addEventListener("offline", () => { renderLastUpd(); renderStale(); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { renderStale(); if (live.lastRefresh && Date.now() - live.lastRefresh > 120000) refresh(); } });
    window.addEventListener("pageshow", e => { if (e.persisted) refresh(); });
    // service worker (relative scope; fails gracefully if the host serves it with a wrong type)
    S.sw = "unsupported";
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
      S.sw = "registering";
      navigator.serviceWorker.register("./sw.js", { scope:"./" }).then(r => { S.sw = "active"; renderStatus(); }, err => { S.sw = "failed: " + (err && err.message || err); renderStatus(); });
    }
  }
  /* =====================================================================
     MOBILE (iPhone) UI. Navigation, first screen and sheet behaviour are
     all configured here and in the single @media (max-width:900px) block
     of assets/styles.css, so they are easy to revise.
     ===================================================================== */
  const MOBILE_NAV = [
    { id:"map",   label:"Map",   icon:"⌖", pane:"paneCenter", center:"map" },
    { id:"feed",  label:"Feed",  icon:"≋", pane:"paneLog" },
    { id:"board", label:"Board", icon:"◎", pane:"paneCenter", center:"qatar", group:["qatar","overview","ensemble","indicators"] },
    { id:"mkts",  label:"Mkts",  icon:"◬", pane:"paneCenter", center:"markets",  group:["markets","energy"] },
    { id:"more",  label:"More",  icon:"⋯", pane:"paneMore" } ];
  const MORE_ITEMS = [["graph","Actor graph","Sites, actors, evidence and links"], ["news","News (GDELT)","Unvetted live headlines, shown in Feed"], ["health","Feed health","Live feeds, snapshots, offline cache"],
    ["sources","Sources & grading","Source list and admiralty grades"], ["about","About / disclaimer","Bottom line, method, caveats"], ["install","Install on iPhone","Add to Home Screen"]];
  const SHEET_PEEK_PX = 118, SHEET_HALF = .5, SHEET_FULL = .92;
  const ls = { get(k) { try { return localStorage.getItem("fusion." + k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem("fusion." + k, v); } catch (e) {} } };
  M.pins = (() => { try { return new Set(JSON.parse(ls.get("pins") || "[]")); } catch (e) { return new Set(); } })();
  M.tz = ls.get("tz") || "AST"; M.peekOpen = ls.get("peek") !== "0"; M.tlOpen = ls.get("tl") === "1"; M.scroll = {};
  const toast = (m) => { const t = $("toast"); t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 1700); };
  const hm = d => new Intl.DateTimeFormat("en-GB", { timeZone:TZ, hour:"2-digit", minute:"2-digit", hour12:false }).format(d);
  function insets() { const p = document.createElement("div"); p.style.cssText = "position:fixed;visibility:hidden;top:0;left:0;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom) 0";
    document.body.appendChild(p); const c = getComputedStyle(p), r = { t:parseFloat(c.paddingTop) || 0, b:parseFloat(c.paddingBottom) || 0 }; p.remove(); return r; }

  /* ----- feed state chips: LIVE / AGING / STALE / SNAP / OFFLINE ----- */
  function feedStatus(k) {
    if (!navigator.onLine) return { s:"OFFLINE", c:"off", at:null };
    const f = feed[k]; if (f.state === "pending") return { s:"…", c:"sn", at:null };
    if (f.state === "error" || !f.at) return { s:"SNAP", c:"sn", at:null };
    const a = Date.now() - f.at; return a < 6e5 ? { s:"LIVE", c:"ok", at:f.at } : a < 36e5 ? { s:"AGING", c:"ag", at:f.at } : { s:"STALE", c:"er", at:f.at }; }
  const FEEDS = [["polymarket","Polymarket"], ["clob","CLOB price"], ["gdelt","GDELT news"]];
  function renderStale() {
    if (!isMobile() || !$("stDot")) return;
    const st = FEEDS.map(([k]) => feedStatus(k)), pick = ["ok","ag","er"].find(c => st.some(x => x.c === c)) || (st[0].c === "off" ? "off" : "sn");
    $("stDot").className = "stdot " + pick;
    const d = new Date(), utc = M.tz === "UTC";
    $("mclkT").textContent = utc ? d.toISOString().slice(11, 16) + " UTC" : hm(d) + " AST";
    const off = !navigator.onLine, ob = $("offBanner"); ob.hidden = !off;
    if (off) ob.textContent = `OFFLINE — showing last saved data · as of ${hm(S.fetchedAt || new Date(D.meta.updated))} AST`;
    const fc = $("feedChips"); if (fc) fc.innerHTML = FEEDS.map(([k, n], i) => `<span class="fc ${st[i].c}"><b>${n.split(" ")[0].toUpperCase()}</b> ${st[i].s}${st[i].at ? " " + hm(st[i].at) : ""}</span>`).join("")
      + `<span class="fc sn"><b>OIL·KALSHI</b> SNAP ${hm(new Date(D.meta.updated))}</span><button class="fc srt" id="sortBtn" type="button">Sort: ${{ pub:"newest", sev:"severity", grade:"grade" }[S.sort] || "newest"}</button>`;
    renderPeek();
  }

  /* ----- map peek sheet: BRIEF line + 3 newest intel ----- */
  function renderPeek() {
    const el = $("peek"); if (!el || !isMobile() || !D.scenarios) return;
    el.hidden = !(M.tab === "map" && !M.sheetOpen); if (el.hidden) return;
    const qm = qModel(), top = [...D.scenarios.items].sort((a, b) => b.p30 - a.p30).slice(0, 1), st = FEEDS.map(([k, n]) => ({ n, ...feedStatus(k) }));
    const pool = Object.values(OBJ).filter(o => (o.type === "report" || o.type === "news") && inRange(o)).sort((a, b) => evtMs(b) - evtMs(a));
    const items = [...pool.filter(isQ).slice(0, 2), ...pool.filter(o => !isQ(o)).slice(0, 1)].sort((a, b) => evtMs(b) - evtMs(a));
    el.classList.toggle("shut", !M.peekOpen);
    el.innerHTML = `<div class="pk-h"><button class="pk-tog" data-act="peek" type="button" aria-label="Collapse or expand brief"><b>BRIEF</b><span class="pk-o mono">QATAR <b style="color:${LVC[qm.level]}">${qm.fused}</b> · Doha impact <b>${Math.round(qm.pm30)}%</b> 30d · ${top.map(t => `${esc(t.name.split(/[ ,\\/–-]/)[0])} <b>${t.p30}%</b>`).join("")}</span><span class="pk-d">${st.map(x => `<i class="d ${x.c}" title="${esc(x.n)} ${x.s}"></i>`).join("")}</span><span class="pk-c">${M.peekOpen ? "▾" : "▴"}</span></button><button class="pk-r" data-act="refresh" type="button" aria-label="Refresh live data">↻</button></div>`
      + (M.peekOpen ? `<div class="pk-l">${items.map(o => `<button class="pk-i" data-o="${esc(o.id)}" type="button">${sevChip(o.sev) || `<span class="sev guarded">NEWS</span>`}<span class="pk-x">${esc(o.title)}</span><span class="ago mono">${ago(evtMs(o))}</span></button>`).join("")}</div>` : ""); }

  /* ----- bottom sheet: object inspector, detents peek / half / full ----- */
  function sheetGeom() { const tabH = $("mtabs").offsetHeight, vh = innerHeight, top = insets().t;
    const full = Math.round(Math.min(vh * SHEET_FULL, vh - tabH - top - 10)), half = Math.min(Math.round((vh - tabH) * SHEET_HALF), full - 40);
    return { tabH, full, vis:{ peek:Math.min(SHEET_PEEK_PX, full), half, full } }; }
  function applySheet(det, animate) { const g = sheetGeom(), sh = $("sheet"); M.sheetOpen = true; sh.hidden = false;
    sh.style.height = g.full + "px"; sh.style.bottom = g.tabH + "px"; sh.style.transition = animate === false ? "none" : "transform .28s cubic-bezier(.2,.8,.2,1)";
    sh.style.transform = `translateY(${g.full - g.vis[det]}px)`; sh.dataset.d = det; M.detent = det; M.vis = g.vis[det]; M.g = g;
    document.body.dataset.sheet = det; $("sheetExpand").textContent = det === "full" ? "⤡" : "⤢"; ls.set("detent", det); renderPeek(); }
  function closeSheet() { M.sheetOpen = false; $("sheet").hidden = true; delete document.body.dataset.sheet; renderPeek(); }
  function initSheet() {
    const sh = $("sheet"); let dr = null;
    const isHead = e => e.target.closest("#grab, #inspPane > .ph") && !e.target.closest("button");
    sh.addEventListener("pointerdown", e => { if (!isHead(e) || !M.g) return; dr = { y:e.clientY, t:performance.now(), off:M.g.full - M.vis, moved:false, id:e.pointerId };
      try { sh.setPointerCapture(e.pointerId); } catch (x) {} sh.style.transition = "none"; map && map.dragging.disable(); });
    sh.addEventListener("pointermove", e => { if (!dr) return; const dy = e.clientY - dr.y; if (Math.abs(dy) > 4) dr.moved = true;
      dr.cur = Math.min(M.g.full - 40, Math.max(M.g.full - M.g.vis.full, dr.off + dy)); sh.style.transform = `translateY(${dr.cur}px)`; dr.lastY = e.clientY; dr.lastT = performance.now(); });
    const end = () => { if (!dr) return; const d = dr; dr = null; map && map.dragging.enable();
      if (!d.moved) { applySheet(M.detent === "peek" ? "half" : M.detent === "half" ? "full" : "peek"); return; }
      const v = (d.lastY - d.y) / Math.max(1, d.lastT - d.t), proj = d.cur + v * 140, g = M.g, offs = ["peek","half","full"].map(k => [k, g.full - g.vis[k]]);
      if (proj > offs[0][1] + 60) { select(null); return; }
      applySheet(offs.sort((a, b) => Math.abs(a[1] - proj) - Math.abs(b[1] - proj))[0][0]); };
    sh.addEventListener("pointerup", end); sh.addEventListener("pointercancel", end);
    $("sheetExpand").onclick = () => applySheet(M.detent === "full" ? "half" : "full");
    $("acts").addEventListener("click", e => { const b = e.target.closest("[data-a]"); if (b && !b.disabled) doAction(b.dataset.a); });
    window.L && L.DomEvent && L.DomEvent.disableClickPropagation(sh);
  }
  function flyPadded(id, occludedOnly) { if (!map || M.tab !== "map" || !isMobile()) return; const o = OBJ[id]; if (!o) return;
    const sites = o.type === "site" ? [o] : sitesOf(id); if (!sites.length) return;
    map.invalidateSize(); const mr = $("mapEl").getBoundingClientRect(), g = sheetGeom();
    const sheetTop = M.sheetOpen ? innerHeight - g.tabH - (M.vis || 0) : innerHeight, pad = Math.max(0, mr.bottom - sheetTop);
    if (sites.length === 1) { const ll = [sites[0].lat, sites[0].lng], pt = map.latLngToContainerPoint(ll), sz = map.getSize();
      if (occludedOnly && pt.y < sz.y - pad - 36 && pt.y > 36 && pt.x > 20 && pt.x < sz.x - 20) return;
      const z = Math.max(map.getZoom(), 6), c = map.unproject(map.project(ll, z).add([0, pad / 2]), z); map.flyTo(c, z, { duration:.6 }); }
    else map.flyToBounds(L.latLngBounds(sites.map(s => [s.lat, s.lng])), { paddingTopLeft:[28, 28], paddingBottomRight:[28, pad + 28], maxZoom:7, duration:.6 }); }
  function mobileOnSelect(id, opts) { if (!isMobile() || !M.ready) return; opts = opts || {};
    if (!id) { closeSheet(); writeURL(); return; }
    const det = M.sheetOpen ? M.detent : opts.detent || (opts.focus === false ? "peek" : "half");
    applySheet(det, M.sheetOpen); const sc = $("insp"); if (sc) sc.scrollTop = 0;
    setTimeout(() => flyPadded(id, opts.focus === false), 60); }

  /* ----- tabs ----- */
  function showMobile(v) {
    const n = MOBILE_NAV.find(x => x.id === v) || MOBILE_NAV[0];
    document.querySelectorAll(".pane.mon, #moreBody").forEach(x => { if (x.id) M.scroll[M.tab + ":" + x.id] = x.scrollTop; });
    document.querySelectorAll("#log, .cv.scroll").forEach(x => { M.scroll[x.id] = x.scrollTop; });
    M.tab = n.id; ls.set("tab", n.id);
    document.querySelectorAll(".pane").forEach(x => x.classList.toggle("mon", x.id === n.pane));
    document.querySelectorAll("#mtabs button").forEach(b => { const on = b.dataset.m === n.id; b.classList.toggle("on", on); on ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"); });
    $("paneCenter").dataset.mv = n.id;
    document.querySelectorAll("#centerTabs button").forEach(b => b.hidden = b.dataset.g !== n.id);
    if (n.pane === "paneCenter") { const cur = $("paneCenter").dataset.c; showCenter(n.id === "map" ? "map" : (n.group.includes(cur) ? cur : n.center)); }
    if (n.id === "more") showMore(M.sub || "menu");
    writeURL(); renderPeek();
    setTimeout(() => { map && map.invalidateSize(); if (cy) { cy.resize(); } drawTimeline();
      document.querySelectorAll("#log, .cv.scroll").forEach(x => { if (M.scroll[x.id]) x.scrollTop = M.scroll[x.id]; });
      if (M.sheetOpen) applySheet(M.detent, false); }, 40);
  }
  function showMore(sub) { M.sub = sub; $("paneMore").dataset.p = sub; const item = MORE_ITEMS.find(x => x[0] === sub);
    $("moreTitle").textContent = sub === "menu" ? "More" : item ? item[1] : "More"; $("moreBack").hidden = sub === "menu";
    if (sub === "menu") renderMoreMenu();
    if (sub === "health") renderHealth();
    if (sub === "sources") $("moreSources").innerHTML = `<div class="insp">${$("cv-sources").innerHTML}</div>`;
    if (sub === "about") $("moreAbout").innerHTML = `<div class="insp"><h3>Bottom line</h3><p class="lead">${esc(D.meta.bottom_line)}</p><h3>Status</h3><p><span class="sev ${D.meta.level.toLowerCase()}">${esc(D.meta.level)} ${D.meta.index}</span> confidence ${esc(D.meta.confidence)} · index range ${esc(D.meta.index_range)}</p><h3>Disclaimer</h3><p class="note">UNCLASSIFIED // OSINT // DEMO. ${esc(D.meta.disclaimer)}</p><p class="note">Assessed ${esc(D.meta.updated_label)}.</p></div>`;
    if (sub === "install") renderInstall();
    if (sub === "graph") setTimeout(() => { if (cy) { cy.resize(); cy.fit(undefined, 12); } }, 60);
    const mb = $("moreBody"); if (mb) mb.scrollTop = 0; }
  function renderMoreMenu() { $("moreMenu").innerHTML = `<div class="mlist">${MORE_ITEMS.map(([k, t, d]) => `<button class="mrow" data-go="${k}" type="button"><span><b>${t}</b><small>${d}</small></span><i>›</i></button>`).join("")}</div>
    <div class="mlist"><button class="mrow" data-go="_tz" type="button"><span><b>Clock</b><small>Header clock shows ${M.tz === "UTC" ? "UTC" : "AST (Asia/Qatar)"} — tap to switch</small></span><i>${M.tz}</i></button>
    <button class="mrow" data-go="_refresh" type="button"><span><b>Refresh now</b><small>${live.lastLive ? "Last live refresh " + hm(live.lastLive) + " AST" : "No live data yet — snapshot in use"}</small></span><i>↻</i></button>
    <button class="mrow" data-go="_reset" type="button"><span><b>Reset saved view</b><small>Clears saved tab, selection, pins and hints</small></span><i>↺</i></button></div>`; }
  function renderHealth() { const rows = FEEDS.map(([k, n]) => { const s = feedStatus(k), f = feed[k];
      return `<tr><td>${n}</td><td><span class="fc ${s.c}">${s.s}</span></td><td class="mono">${s.at ? hm(s.at) + " AST" : "—"}</td><td>${esc(f.msg || "")}</td></tr>`; }).join("");
    $("moreHealth").innerHTML = `<div class="insp"><table class="t"><tr><th>Feed</th><th>State</th><th>As of</th><th>Note</th></tr>${rows}
      <tr><td>Kalshi · oil · UKMTO</td><td><span class="fc sn">SNAP</span></td><td class="mono">${hm(new Date(D.meta.updated))} AST</td><td>Assessment snapshot</td></tr>
      <tr><td>Data files</td><td><span class="fc ${S.cached ? "ag" : "ok"}">${S.cached ? "CACHE" : "NETWORK"}</span></td><td class="mono">${S.fetchedAt ? hm(S.fetchedAt) + " AST" : "—"}</td><td>${esc(S.dataSrc || "")}</td></tr></table>
      <p class="note">LIVE &lt;10 min · AGING &lt;60 min · STALE older · SNAP = saved snapshot used · OFFLINE = no network. Last valid data is kept when a refresh fails.</p>
      <table class="kv"><tr><td>Network</td><td>${navigator.onLine ? "online" : "offline"}</td></tr><tr><td>Offline cache</td><td>${esc(String(S.sw || "…"))}</td></tr><tr><td>Mode</td><td>${isStandalone() ? "installed (standalone)" : "browser tab"}</td></tr>
      <tr><td>Last refresh</td><td class="mono">${live.lastRefresh ? hm(live.lastRefresh) + " AST" : "—"}</td></tr></table><button class="btn" data-act="refresh" type="button">Refresh now</button></div>`; }
  function renderInstall() { $("moreInstall").innerHTML = `<div class="insp"><p class="lead">${isStandalone() ? "Installed — you are running the Home Screen app." : "Open this page in Safari to install it."}</p>
    <ol class="steps"><li>Open the link in <b>Safari</b> (not an in-app browser).</li><li>Tap the <b>Share</b> button <span class="shr">⎋</span> at the bottom.</li><li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li><li>Launch <b>Fusion</b> from the Home Screen — full-screen, with offline cache of the last data.</li></ol>
    <p class="note">The installed app is tied to the link it was added from. After a new version is published, add it again from the newer link.</p></div>`; }

  /* ----- feed: pin by swipe-left, filter, pull-to-refresh ----- */
  function togglePin(id) { M.pins.has(id) ? M.pins.delete(id) : M.pins.add(id); ls.set("pins", JSON.stringify([...M.pins])); toast(M.pins.has(id) ? "★ Pinned to watchlist" : "Unpinned"); renderLog(); }
  function initSwipe() { const log = $("log"); let sw = null, swiped = false;
    log.addEventListener("touchstart", e => { const r = e.target.closest(".row"), t = e.touches[0]; sw = null; if (!r || e.touches.length !== 1 || t.clientX < 20 || t.clientX > innerWidth - 20) return; sw = { r, x:t.clientX, y:t.clientY, lock:null, dx:0 }; }, { passive:true });
    log.addEventListener("touchmove", e => { if (!sw) return; const t = e.touches[0], dx = t.clientX - sw.x, dy = t.clientY - sw.y;
      if (!sw.lock && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) sw.lock = Math.abs(dx) > Math.abs(dy) * 1.6 && dx < 0 ? "x" : "y";
      if (sw.lock === "x") { sw.dx = dx; sw.r.style.transform = `translateX(${Math.max(dx, -96)}px)`; sw.r.classList.add("swiping"); } }, { passive:true });
    log.addEventListener("touchend", () => { if (!sw) return; const { r, lock, dx } = sw; sw = null; r.style.transform = ""; r.classList.remove("swiping");
      if (lock === "x" && dx < -64) { swiped = true; setTimeout(() => swiped = false, 400); togglePin(r.dataset.o); } });
    log.addEventListener("click", e => { if (swiped) { e.stopPropagation(); e.preventDefault(); } }, true); }

  /* ----- search overlay ----- */
  function openSearch() { document.querySelector(".search").classList.add("open"); $("q").focus(); }
  function closeSearch() { const s = document.querySelector(".search"); s.classList.remove("open"); $("q").blur(); $("qres").hidden = true; $("q").value = ""; }

  function initMobile() {
    document.body.classList.add("mobile");
    $("mtabs").innerHTML = MOBILE_NAV.map(n => `<button type="button" data-m="${n.id}"><i>${n.icon}</i>${n.label}</button>`).join("");
    MOBILE_NAV.forEach(n => (n.group || []).forEach(c => { const b = document.querySelector(`#centerTabs [data-c="${c}"]`); if (b) b.dataset.g = n.id; }));
    $("sheet").appendChild($("inspPane")); $("moreGraph").appendChild($("graphPane"));
    const pl = $("paneLog"); pl.querySelector(".ph > span").textContent = "Feed";
    const fc = document.createElement("div"); fc.id = "feedChips"; fc.className = "fchips"; pl.insertBefore(fc, pl.querySelector(".loghead"));
    $("tlTitle").textContent = (M.tlOpen ? "▾" : "▸") + " Timeline"; $("tlWrap").classList.toggle("col", !M.tlOpen);
    $("qBtn").onclick = openSearch; $("qCancel").onclick = closeSearch;
    $("mclk").onclick = () => { M.tz = M.tz === "UTC" ? "AST" : "UTC"; ls.set("tz", M.tz); renderStale(); if (M.tab === "more" && M.sub === "menu") renderMoreMenu(); };
    $("tlTitle").onclick = () => { M.tlOpen = !M.tlOpen; ls.set("tl", M.tlOpen ? "1" : "0"); $("tlTitle").textContent = (M.tlOpen ? "▾" : "▸") + " Timeline"; $("tlWrap").classList.toggle("col", !M.tlOpen); setTimeout(() => { map && map.invalidateSize(); drawTimeline(); }, 30); };
    $("tlPresets").onclick = e => { const b = e.target.closest("button"); if (!b) return; const h = +b.dataset.p; S.range = h ? [Date.now() - h * 36e5, Date.now()] : null; M.preset = h;
      document.querySelectorAll("#tlPresets button").forEach(x => x.classList.toggle("on", x === b)); renderLog(); renderChips(); };
    $("moreBack").onclick = () => showMore("menu");
    $("moreBody").addEventListener("click", e => { const g = e.target.closest("[data-go]"); if (g) { const k = g.dataset.go;
      if (k === "_tz") $("mclk").click(); else if (k === "_refresh") { refresh().then(renderMoreMenu); toast("Refreshing…"); } else if (k === "_reset") { ["tab","sel","pins","peek","tl","detent","iosHint","tz"].forEach(x => { try { localStorage.removeItem("fusion." + x); } catch (er) {} }); location.href = location.pathname; }
      else if (k === "news") { S.cat = "news"; S.rel = null; $("logCat").value = "news"; renderLog(); renderChips(); showMobile("feed"); } else showMore(k); } });
    document.addEventListener("click", e => { const a = e.target.closest("[data-act]"); if (!a) return;
      if (a.dataset.act === "refresh") { refresh(); toast("Refreshing live data…"); } else if (a.dataset.act === "peek") { M.peekOpen = !M.peekOpen; ls.set("peek", M.peekOpen ? "1" : "0"); renderPeek(); } });
    $("paneLog").addEventListener("click", e => { if (e.target.id === "sortBtn") { S.sort = { pub:"sev", sev:"grade", grade:"pub" }[S.sort] || "pub"; renderLog(); renderStale(); } });
    $("mtabs").onclick = e => { const b = e.target.closest("button"); if (!b) return; if (b.dataset.m === M.tab && M.tab === "more") showMore("menu"); showMobile(b.dataset.m); };
    initSheet(); initSwipe();
    window.addEventListener("resize", () => { if (M.sheetOpen) applySheet(M.detent, false); });
    window.addEventListener("orientationchange", () => setTimeout(() => { map && map.invalidateSize(); M.sheetOpen && applySheet(M.detent, false); }, 300));
    matchMedia("(max-width:900px)").addEventListener("change", () => location.reload());
    M.ready = true;
  }

  async function boot() {
    try { const arr = await Promise.all(FILES.map(f => getJSON(`data/${f}.json`))); FILES.forEach((f, i) => D[f] = arr[i]);
      if (!D.qatar || !D.qatar.tripwires || !D.qatar.exposure) { const fr = await Promise.all(FILES.map(f => getJSON(`data/${f}.json`, 12000, true))); FILES.forEach((f, i) => D[f] = fr[i]); } }
    catch (e) { document.body.innerHTML = `<div style="padding:calc(24px + env(safe-area-inset-top)) 20px;font:14px/1.5 system-ui,sans-serif;color:#E1E6EB;background:#0F1419;min-height:100dvh"><b>FUSION//QATAR</b><p>${navigator.onLine ? "Data could not be loaded" : "You are offline and no saved copy of the data is available yet"} (${esc(e.message)}).</p><p>Open the app once while online to save it for offline use. If you opened this from a file, serve the folder over HTTP.</p><button style="font:inherit;padding:12px 18px;min-height:44px" onclick="location.reload()">Retry</button></div>`; return; }
    $("footDisc").textContent = D.meta.disclaimer;
    buildModel(); wire(); initIOS(); initSplit(); initSearch(); initMap(); initGraph(); initTimeline();
    renderTicker(); renderLog(); renderCenter(); renderChips(); renderInspector(); renderLastUpd(); tick(); setInterval(tick, 1000);
    const q = new URLSearchParams(location.search).get("sel"), m = /sel=([^&]+)/.exec(location.hash);
    const sid = parseSel(q) || (m && parseSel(decodeURIComponent(m[1]))) || (isMobile() ? parseSel(ls.get("sel")) : null);
    if (sid) select(sid, { noHash:true, detent:ls.get("detent") === "full" ? "half" : ls.get("detent") || "peek" });
    M.urlOK = true; writeURL();
    setTimeout(() => { map && map.invalidateSize(); cy && (cy.resize(), cy.fit(undefined, 12)); drawTimeline(); }, 150);
    await refresh(); setInterval(() => { if (!document.hidden) refresh(); }, REFRESH_MS);
  }
  boot();
})();
