import { icon } from "./icons";
import { track } from "@vercel/analytics";

// analytics must never break the app
const safeTrack = (name, props) => { try { track(name, props); } catch (e) {} };

/* Ported verbatim from web/index.html — imperative MapLibre app logic.
   Kept as a single init function (not React state) intentionally: the
   migration contract is pixel/behavior parity with the legacy page. */
export function initApp(maplibregl) {
  if (typeof window === "undefined" || window.__fwInit) return;
  window.__fwInit = true;

const FUELS = [
  { key: "DIESEL", label: "Diesel", slug: "diesel-price" },
  { key: "RON 91", label: "Gasoline · RON 91", slug: "gasoline-ron91-price" },
  { key: "RON 95", label: "Gasoline · RON 95", slug: "gasoline-ron95-price" },
  { key: "RON 97", label: "Gasoline · RON 97", slug: "gasoline-ron97-price" },
];
const BRAND_STYLE = {
  PETRON:      { bg: "#0050a0", txt: "P" },
  SHELL:       { bg: "#fbce07", txt: "S" },
  CALTEX:      { bg: "#e21836", txt: "C" },
  PHOENIX:     { bg: "#f58220", txt: "Px" },
  TOTAL:       { bg: "#e2001a", txt: "T" },
  "FLYING V":  { bg: "#1a9e4b", txt: "FV" },
  UNIOIL:      { bg: "#00a0df", txt: "U" },
  SEAOIL:      { bg: "#00703c", txt: "SO" },
  PTT:         { bg: "#00aeef", txt: "PT" },
  JETTI:       { bg: "#7c3aed", txt: "J" },
  "MY GAS":    { bg: "#0e7490", txt: "MG" },
  INDEPENDENT: { bg: "#6b7280", txt: "IN" },
};
const brandStyle = b => BRAND_STYLE[b] || BRAND_STYLE.INDEPENDENT;
const CITY_ZOOM_SPLIT = 13;

let prices, stations, reports = {}, fuel = "DIESEL";
let cityMarkers = [], stationMarkers = new Map(), selectedId = null;
// area chip clicked: show that area's stations even below the zoom threshold,
// so the chip's station count always matches what appears on screen
let focusArea = null;

/* favorites + alerts persist in localStorage */
const favs = new Set(JSON.parse(localStorage.fw_favs || "[]"));
const alerts = JSON.parse(localStorage.fw_alerts || "{}"); // id -> {fuel, target}
const saveFavs = () => localStorage.fw_favs = JSON.stringify([...favs]);
const saveAlerts = () => localStorage.fw_alerts = JSON.stringify(alerts);

function reportFor(stationId, fuelKey) {
  return (reports[stationId] || {})[fuelKey] || null;
}
function agoText(ts) {
  const h = Math.max(0, (Date.now() / 1000 - ts) / 3600);
  if (h < 1) return `${Math.max(1, Math.round(h * 60))}m ago`;
  if (h < 48) return `${Math.round(h)}h ago`;
  return `${Math.round(h / 24)}d ago`;
}
async function loadReports() {
  try {
    reports = await (await fetch("/api/reports")).json();
  } catch (e) { reports = {}; }
}

/* last confirmed visitor location: once geolocation has succeeded, later
   visits open directly on that area (no Manila -> here animation) */
let savedLoc = null;
try { savedLoc = JSON.parse(localStorage.fw_loc || "null"); } catch (e) {}

const map = new maplibregl.Map({
  container: "map",
  style: "https://tiles.openfreemap.org/styles/liberty",
  center: savedLoc ? [savedLoc.lng, savedLoc.lat] : [121.01, 14.58],
  zoom: savedLoc ? 13.8 : 11,
  attributionControl: { compact: true },
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
map.addControl(new maplibregl.GeolocateControl({ trackUserLocation: true }), "bottom-right");

/* aggregates: province + national fallbacks (fuel -> brand -> [min,max]) */
let provAgg = {}, natAgg = {};
function addAgg(slot, brand, range) {
  const cur = slot[brand];
  slot[brand] = cur
    ? [Math.min(cur[0], range[0]), Math.max(cur[1], range[1])] : [...range];
}
function buildAggs() {
  provAgg = {}; natAgg = {};
  for (const key in prices.areas) {
    const a = prices.areas[key];
    for (const fuelKey in a.products) {
      const e = a.products[fuelKey];
      const pSlot = ((provAgg[a.province] = provAgg[a.province] || {})[fuelKey] ||= {});
      const nSlot = (natAgg[fuelKey] = natAgg[fuelKey] || {});
      for (const brand in e.brands) {
        addAgg(pSlot, brand, e.brands[brand]);
        addAgg(nSlot, brand, e.brands[brand]);
      }
      if (e.overall) { addAgg(pSlot, "__all", e.overall); addAgg(nSlot, "__all", e.overall); }
    }
  }
}

function priceFor(station, fuelKey) {
  const area = prices.areas[station.area];
  const e = area ? area.products[fuelKey] : null;
  if (e) {
    const b = e.brands[station.brand] || e.brands.INDEPENDENT;
    if (b) return { range: b, src: "brand", area };
    if (e.overall) return { range: e.overall, src: "city", area };
  }
  if (area) {
    const pa = (provAgg[area.province] || {})[fuelKey] || {};
    const pb = pa[station.brand] || pa.INDEPENDENT || pa.__all;
    if (pb) return { range: pb, src: "province", area };
  }
  const na = natAgg[fuelKey] || {};
  const nb = na[station.brand] || na.INDEPENDENT || na.__all;
  if (nb) return { range: nb, src: "national", area };
  return null;
}
const fmt = v => "₱" + v.toFixed(2);

function areaAgg(areaKey, fuelKey) {
  const e = ((prices.areas[areaKey] || {}).products || {})[fuelKey];
  if (!e || !e.overall) return null;
  return e.overall[0];
}

/* week-over-week movement of an area's cheapest price */
function areaDelta(areaKey, fuelKey) {
  if (!pricesPrev) return null;
  const cur = ((prices.areas[areaKey] || {}).products || {})[fuelKey]?.overall;
  const old = ((pricesPrev.areas?.[areaKey] || {}).products || {})[fuelKey]?.overall;
  if (!cur || !old) return null;
  const d = cur[0] - old[0];
  return Math.abs(d) < 0.005 ? null : d;
}
const deltaText = d => `${d > 0 ? "▲" : "▼"}₱${Math.abs(d).toFixed(2)}`;

/* nationwide adjustment = median area delta (the weekly uniform adjustment) */
function nationalDelta(fuelKey) {
  if (!pricesPrev) return null;
  const ds = [];
  for (const key in prices.areas) {
    const cur = prices.areas[key].products[fuelKey]?.overall;
    const old = pricesPrev.areas?.[key]?.products?.[fuelKey]?.overall;
    if (cur && old) ds.push(cur[0] - old[0]);
  }
  if (ds.length < 10) return null;
  ds.sort((a, b) => a - b);
  const med = ds[Math.floor(ds.length / 2)];
  return Math.abs(med) < 0.05 ? null : med;
}

function showAdjustmentBanner() {
  const el = document.getElementById("advBanner");
  const d = nationalDelta("DIESEL"), g = nationalDelta("RON 95");
  if (d == null && g == null) return;
  const dismissedFor = localStorage.fw_adv_dismissed;
  const weekLabel = prices.weeks["Metro Manila"] || "";
  if (dismissedFor === weekLabel) return;
  const parts = [];
  if (d != null) parts.push(`Diesel ${deltaText(d)}`);
  if (g != null) parts.push(`Gasoline ${deltaText(g)}`);
  el.innerHTML = `This week's adjustment: <b>${parts.join(" · ")}</b> vs last week
    <button id="advClose" aria-label="dismiss">✕</button>`;
  el.style.display = "";
  document.getElementById("advClose").onclick = () => {
    localStorage.fw_adv_dismissed = weekLabel;
    el.style.display = "none";
  };
}

/* ---------- markers ---------- */
function buildCityMarkers() {
  cityMarkers.forEach(m => m.remove());
  cityMarkers = [];
  const counts = {};
  stations.forEach(s => { if (s.tarea) counts[s.tarea] = (counts[s.tarea] || 0) + 1; });
  for (const areaKey in prices.areas) {
    const a = prices.areas[areaKey];
    const min = areaAgg(areaKey, fuel);
    if (min == null) continue;
    const el = document.createElement("div");
    el.className = "citychip";
    const n = counts[areaKey] || 0;
    const d = areaDelta(areaKey, fuel);
    el.innerHTML = `<div class="cname">${a.city.replace(" City","")}${n ? ` (${n})` : ""}</div>
                    <div class="cprice">${min.toFixed(2)}</div>
                    ${d != null ? `<div class="cdelta ${d > 0 ? "up" : "down"}">${deltaText(d)}</div>` : ""}`;
    el.onclick = () => {
      const members = stations.filter(s => s.tarea === areaKey);
      if (members.length > 1) {
        focusArea = areaKey;
        let w = 999, e = -999, so = 999, no = -999;
        for (const m of members) {
          w = Math.min(w, m.lon); e = Math.max(e, m.lon);
          so = Math.min(so, m.lat); no = Math.max(no, m.lat);
        }
        map.fitBounds([[w, so], [e, no]], { padding: 70, maxZoom: 15 });
      } else {
        focusArea = null;
        map.flyTo({ center: [a.lon, a.lat], zoom: 14 });
      }
    };
    cityMarkers.push(new maplibregl.Marker({ element: el }).setLngLat([a.lon, a.lat]).addTo(map));
  }
}

function renderStations() {
  const z = map.getZoom();
  const showStations = z >= CITY_ZOOM_SPLIT || !!focusArea;
  cityMarkers.forEach(m => m.getElement().style.display = showStations ? "none" : "");
  if (!showStations) {
    stationMarkers.forEach(m => m.remove());
    stationMarkers.clear();
    return;
  }
  const b = map.getBounds();
  let visible = stations.filter(s =>
    s.lat > b.getSouth() && s.lat < b.getNorth() &&
    s.lon > b.getWest() && s.lon < b.getEast());
  if (focusArea && z < CITY_ZOOM_SPLIT) {
    visible = visible.filter(s => s.tarea === focusArea);
  }
  const vis = new Set();
  // color thresholds from visible min-prices
  const mins = visible.map(s => (priceFor(s, fuel) || {}).range?.[0]).filter(v => v != null).sort((a,b)=>a-b);
  const lo = mins[Math.floor(mins.length * .33)], hi = mins[Math.floor(mins.length * .66)];
  for (const s of visible.slice(0, 400)) {
    vis.add(s.id);
    if (stationMarkers.has(s.id)) continue;
    const pr = priceFor(s, fuel);
    const rep = reportFor(s.id, fuel);
    const st = brandStyle(s.brand);
    const el = document.createElement("div");
    el.className = "stpin" + (s.id === selectedId ? " selected" : "");
    const shown = rep ? rep.price : (pr ? pr.range[0] : null);
    const cls = pr && !rep ? (pr.range[0] <= lo ? "cheap" : pr.range[0] >= hi ? "pricey" : "") : "";
    el.innerHTML = `${rep ? `<div class="rbadge">${icon("message-circle", 9)} ${rep.count}</div>` : ""}
                    <div class="logo" style="background:${st.bg}">${st.txt}</div>
                    <div class="p ${cls}">${shown != null ? shown.toFixed(2) : "—"}</div>`;
    el.onclick = ev => { ev.stopPropagation(); openSheet(s); };
    stationMarkers.set(s.id, new maplibregl.Marker({ element: el }).setLngLat([s.lon, s.lat]).addTo(map));
  }
  for (const [id, m] of stationMarkers) {
    if (!vis.has(id)) { m.remove(); stationMarkers.delete(id); }
  }
}

/* ---------- bottom sheet ---------- */
const sheet = document.getElementById("sheet");
function openSheet(s) {
  selectedId = s.id;
  stationMarkers.forEach((m, id) =>
    m.getElement().classList.toggle("selected", id === s.id));
  const pr = priceFor(s, fuel);
  const st = brandStyle(s.brand);
  const lg = document.getElementById("shLogo");
  lg.style.background = st.bg; lg.textContent = st.txt;
  document.getElementById("shName").textContent = s.name;
  const areaName = pr && pr.area ? `${pr.area.city}, ${pr.area.province}` : "—";
  document.getElementById("shSub").textContent =
    `${s.brand === "INDEPENDENT" ? "Independent" : s.brand.charAt(0) + s.brand.slice(1).toLowerCase()} · ${s.town || areaName}`;
  // link to the area's weekly summary page for the selected fuel (shareable,
  // price-bearing OG preview)
  const pageEl = document.getElementById("shPage");
  const fDef = FUELS.find(f => f.key === fuel);
  if (pr && pr.area && pr.area.slug && fDef.slug && pr.area.products[fuel]?.overall) {
    pageEl.href = `/${fDef.slug}/${pr.area.slug}`;
    pageEl.textContent = `${pr.area.city} ${fDef.label.replace("Gasoline · ", "")} weekly summary →`;
    pageEl.style.display = "";
    pageEl.onclick = () => safeTrack("area_page_click", { fuel });
  } else {
    pageEl.style.display = "none";
  }
  document.getElementById("shFuel").textContent = FUELS.find(f => f.key === fuel).label;
  const rep = reportFor(s.id, fuel);
  if (rep) {
    document.getElementById("shPrice").textContent = fmt(rep.price);
    const dR = pr && pr.area ? areaDelta(s.area, fuel) : null;
    document.getElementById("shRange").textContent =
      (pr ? `DOE band ${fmt(pr.range[0])}${pr.range[1] > pr.range[0] ? " – " + fmt(pr.range[1]) : ""}` : "")
      + (dR != null ? ` · ${deltaText(dR)} wk` : "");
    document.getElementById("shReported").innerHTML =
      `${icon("message-circle", 12)} reported ${agoText(rep.ts)} · ${rep.count} report${rep.count > 1 ? "s" : ""}`;
  } else {
    document.getElementById("shPrice").textContent = pr ? fmt(pr.range[0]) : "no data";
    const dN = pr && pr.area ? areaDelta(s.area, fuel) : null;
    document.getElementById("shRange").textContent =
      (pr && pr.range[1] > pr.range[0] ? `${fmt(pr.range[0])} – ${fmt(pr.range[1])}` : "")
      + (dN != null ? ` · ${deltaText(dN)} vs last week` : "");
    document.getElementById("shReported").textContent = "";
  }
  const srcLabel = { brand: "Brand price band", city: "Area-wide range",
    province: "Province-wide brand range", national: "Nationwide brand range" };
  const week = pr && pr.area ? pr.area.week : "latest";
  const basisDiffers = pr && pr.area && s.town &&
    s.town.split(",")[0].trim().toLowerCase() !== pr.area.city.toLowerCase();
  document.getElementById("shNote").textContent =
    pr ? `${srcLabel[pr.src]}${basisDiffers ? ` (nearest DOE area: ${pr.area.city})` : ""} from DOE weekly monitoring (${week}). Tap Report to submit the exact pump price.` : "";
  document.getElementById("rform").classList.remove("open");
  document.getElementById("aform").classList.remove("open");
  // favorite / alert state
  document.getElementById("favIc").innerHTML =
    icon("heart", 21, { filled: favs.has(s.id), color: favs.has(s.id) ? "#ef4444" : undefined });
  document.getElementById("favLbl").textContent = favs.has(s.id) ? "Saved" : "Save";
  const al = alerts[s.id];
  document.getElementById("alertLbl").textContent = al ? `≤ ${fmt(al.target)}` : "Alert";
  document.getElementById("goBtn").href =
    `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lon}`;
  sheet.classList.add("open");
  // shareable URL: copying the address bar now links straight to this station
  history.replaceState(null, "", `?station=${encodeURIComponent(s.id)}`);
}
map.on("click", () => { sheet.classList.remove("open"); selectedId = null;
  history.replaceState(null, "", location.pathname);
  stationMarkers.forEach(m => m.getElement().classList.remove("selected")); });

/* Mobile keyboards overlay the page instead of resizing it, hiding the
   bottom sheet (and its price inputs). Rather than lifting the sheet (which
   leaves a see-through gap of map between sheet and keyboard), stretch the
   sheet's bottom padding by the keyboard height: the white sheet stays
   anchored to the screen bottom and its content rises above the keyboard. */
if (window.visualViewport) {
  const vv = window.visualViewport;
  const liftSheet = () => {
    const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    if (kb > 0 && sheet.classList.contains("open")) {
      sheet.style.paddingBottom = `${kb + 16}px`;
    } else {
      sheet.style.paddingBottom = ""; // back to the stylesheet value
    }
  };
  vv.addEventListener("resize", liftSheet);
  vv.addEventListener("scroll", liftSheet);
}

function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 2200);
}
document.getElementById("reportBtn").onclick = () => {
  const f = document.getElementById("rform");
  f.classList.toggle("open");
  if (f.classList.contains("open"))
    document.getElementById("rprice").focus({ preventScroll: true });
};
document.getElementById("rcancel").onclick = () =>
  document.getElementById("rform").classList.remove("open");
document.getElementById("rsubmit").onclick = async () => {
  const price = parseFloat(document.getElementById("rprice").value);
  if (!(price >= 30 && price <= 250)) { toast("Enter a price between ₱30 and ₱250"); return; }
  const s = stations.find(x => x.id === selectedId);
  if (!s) return;
  try {
    const res = await fetch("/api/report", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ station: s.id, fuel, price }),
    });
    if (!res.ok) throw new Error((await res.json()).error);
    document.getElementById("rprice").value = "";
    await loadReports();
    stationMarkers.forEach(m => m.remove());
    stationMarkers.clear();
    renderStations();
    openSheet(s);
    safeTrack("report_submit", { fuel });
    toast(`Thanks! ${fmt(price)} reported for ${FUELS.find(f => f.key === fuel).label}`);
  } catch (e) {
    toast("Report failed: " + e.message);
  }
};
document.getElementById("favBtn").onclick = () => {
  const s = stations.find(x => x.id === selectedId);
  if (!s) return;
  if (favs.has(s.id)) { favs.delete(s.id); toast("Removed from favorites"); }
  else { favs.add(s.id); safeTrack("favorite_add"); toast("Saved to favorites"); }
  saveFavs();
  document.getElementById("favIc").innerHTML =
    icon("heart", 21, { filled: favs.has(s.id), color: favs.has(s.id) ? "#ef4444" : undefined });
  document.getElementById("favLbl").textContent = favs.has(s.id) ? "Saved" : "Save";
};

/* ---------- price alerts ---------- */
document.getElementById("alertBtn").onclick = () => {
  const f = document.getElementById("aform");
  document.getElementById("rform").classList.remove("open");
  f.classList.toggle("open");
  const al = alerts[selectedId];
  document.getElementById("aprice").value = al ? al.target : "";
  document.getElementById("aremove").style.display = al ? "" : "none";
  if (f.classList.contains("open"))
    document.getElementById("aprice").focus({ preventScroll: true });
};
document.getElementById("acancel").onclick = () =>
  document.getElementById("aform").classList.remove("open");
document.getElementById("aremove").onclick = () => {
  delete alerts[selectedId];
  saveAlerts();
  document.getElementById("aform").classList.remove("open");
  document.getElementById("alertLbl").textContent = "Alert";
  toast("Alert removed");
};
document.getElementById("asubmit").onclick = () => {
  const target = parseFloat(document.getElementById("aprice").value);
  if (!(target >= 30 && target <= 250)) { toast("Enter a target between ₱30 and ₱250"); return; }
  alerts[selectedId] = { fuel, target };
  saveAlerts();
  document.getElementById("aform").classList.remove("open");
  document.getElementById("alertLbl").textContent = `≤ ${fmt(target)}`;
  safeTrack("alert_set", { fuel });
  toast(`Alert set: ${FUELS.find(f => f.key === fuel).label} at or below ${fmt(target)}`);
};

function checkAlerts() {
  const hits = [];
  for (const id in alerts) {
    const s = stations.find(x => x.id === id);
    if (!s) continue;
    const { fuel: f, target } = alerts[id];
    const rep = reportFor(id, f);
    const pr = priceFor(s, f);
    const p = rep ? rep.price : (pr ? pr.range[0] : null);
    if (p != null && p <= target) hits.push({ s, p, f, target });
  }
  if (hits.length) {
    const h = hits[0];
    toast(`${h.s.name}: ${FUELS.find(x => x.key === h.f).label} ${fmt(h.p)} ≤ ${fmt(h.target)}`
      + (hits.length > 1 ? ` (+${hits.length - 1} more)` : ""));
  }
}

/* ---------- list view ---------- */
const listPanel = document.getElementById("listPanel");
const fuelLabel = () => FUELS.find(f => f.key === fuel).label;

function effectivePrice(s) {
  const rep = reportFor(s.id, fuel);
  if (rep) return rep.price;
  const pr = priceFor(s, fuel);
  return pr ? pr.range[0] : null;
}

let listFavMode = false;

const rankSlug = f => f.slug.replace("gasoline-", "").replace("-price", "");

function buildList() {
  const rows = document.getElementById("lRows");
  rows.innerHTML = "";
  // nationwide ranking entry — always the first row, follows the fuel filter
  const fDef = FUELS.find(f => f.key === fuel);
  const rank = document.createElement("a");
  rank.className = "lrow lrank";
  rank.href = `/cheapest/${rankSlug(fDef)}`;
  rank.innerHTML = `
    <div class="logo" style="background:var(--ink)">TOP</div>
    <div><div class="nm">Cheapest ${fDef.label.replace("Gasoline · ", "")} nationwide</div>
         <div class="sub">This week's top 10 cities</div></div>
    <div class="pr"><div class="tag">→</div></div>`;
  rank.onclick = () => safeTrack("ranking_click", { fuel });
  rows.appendChild(rank);
  const b = map.getBounds();
  const stationMode = listFavMode || map.getZoom() >= CITY_ZOOM_SPLIT;
  document.getElementById("lFavToggle").classList.toggle("on", listFavMode);

  if (stationMode) {
    document.getElementById("lTitle").textContent =
      listFavMode ? `${fuelLabel()} · favorites` : `${fuelLabel()} · stations in view`;
    const pool = listFavMode
      ? stations.filter(s => favs.has(s.id))
      : stations.filter(s => s.lat > b.getSouth() && s.lat < b.getNorth() &&
                             s.lon > b.getWest() && s.lon < b.getEast());
    const visible = pool
      .map(s => ({ s, p: effectivePrice(s) }))
      .sort((a, c) => (a.p ?? 1e9) - (c.p ?? 1e9))
      .slice(0, 100);
    if (listFavMode && !visible.length) {
      rows.innerHTML = `<div style="padding:30px 20px;color:var(--muted);font-size:14px;text-align:center">
        No favorites yet — tap Save on a station.</div>`;
    }
    document.getElementById("lCount").textContent = `${visible.length}`;
    for (const { s, p } of visible) {
      const st = brandStyle(s.brand);
      const rep = reportFor(s.id, fuel);
      const area = prices.areas[s.area];
      const el = document.createElement("div");
      el.className = "lrow";
      el.innerHTML = `
        <div class="logo" style="background:${st.bg}">${st.txt}</div>
        <div><div class="nm">${s.name}</div>
             <div class="sub">${s.town || (area ? area.city + ", " + area.province : "—")}</div></div>
        <div class="pr"><div class="v">${p != null ? fmt(p) : "—"}</div>
             ${rep ? `<div class="tag">${icon("message-circle", 11)} ${rep.count} · ${agoText(rep.ts)}</div>` : ""}</div>`;
      el.onclick = () => {
        listPanel.classList.remove("open");
        map.flyTo({ center: [s.lon, s.lat], zoom: Math.max(map.getZoom(), 15) });
        map.once("moveend", () => { renderStations(); openSheet(s); });
      };
      rows.appendChild(el);
    }
  } else {
    document.getElementById("lTitle").textContent = `${fuelLabel()} · cheapest by area`;
    const counts = {};
    stations.forEach(s => { if (s.tarea) counts[s.tarea] = (counts[s.tarea] || 0) + 1; });
    const list = Object.keys(prices.areas)
      .map(key => ({ key, a: prices.areas[key], p: areaAgg(key, fuel) }))
      .filter(x => x.p != null &&
        x.a.lat > b.getSouth() && x.a.lat < b.getNorth() &&
        x.a.lon > b.getWest() && x.a.lon < b.getEast())
      .sort((x, y) => x.p - y.p)
      .slice(0, 100);
    document.getElementById("lCount").textContent = `${list.length} areas`;
    for (const { key, a, p } of list) {
      const el = document.createElement("div");
      el.className = "lrow";
      el.innerHTML = `
        <div class="logo" style="background:var(--blue)">${a.city.slice(0, 2)}</div>
        <div><div class="nm">${a.city}</div>
             <div class="sub">${a.province} · ${counts[key] || 0} stations</div></div>
        <div class="pr"><div class="v">${fmt(p)}</div>
             <div class="tag">from</div></div>`;
      el.onclick = () => {
        listPanel.classList.remove("open");
        map.flyTo({ center: [a.lon, a.lat], zoom: 14 });
      };
      rows.appendChild(el);
    }
  }
}

document.getElementById("listBtn").onclick = () => {
  sheet.classList.remove("open");
  buildList();
  listPanel.classList.add("open");
};
document.getElementById("lClose").onclick = () => listPanel.classList.remove("open");
document.getElementById("lFavToggle").onclick = () => {
  listFavMode = !listFavMode;
  buildList();
};

/* ---------- fuel filter ---------- */
function buildFilters() {
  const box = document.getElementById("fuelFilters");
  box.innerHTML = "";
  for (const f of FUELS) {
    const el = document.createElement("div");
    el.className = "fchip" + (f.key === fuel ? " active" : "");
    el.textContent = f.label;
    el.onclick = () => { fuel = f.key; safeTrack("fuel_switch", { fuel: f.key }); buildFilters(); refreshAll(); };
    box.appendChild(el);
  }
}
function refreshAll() {
  buildCityMarkers();
  stationMarkers.forEach(m => m.remove());
  stationMarkers.clear();
  renderStations();
  sheet.classList.remove("open");
}

/* ---------- locate visitor on load ---------- */
// PH bounding box: foreign visitors keep the Metro Manila default view
const PH_BOUNDS = { latMin: 4.4, latMax: 21.5, lonMin: 116.0, lonMax: 127.5 };

const NEARBY_KM = 20; // within this of the saved spot = same area, don't move

function kmBetween(lat1, lon1, lat2, lon2) {
  const dLat = (lat2 - lat1) * 111;
  const dLon = (lon2 - lon1) * 111 * Math.cos((lat1 * Math.PI) / 180);
  return Math.hypot(dLat, dLon);
}

function locateTo(lat, lon) {
  if (lat < PH_BOUNDS.latMin || lat > PH_BOUNDS.latMax ||
      lon < PH_BOUNDS.lonMin || lon > PH_BOUNDS.lonMax) return false;
  const known = savedLoc && kmBetween(lat, lon, savedLoc.lat, savedLoc.lng) < NEARBY_KM;
  savedLoc = { lat, lng: lon };
  localStorage.fw_loc = JSON.stringify(savedLoc);
  if (known) return "already-there"; // map opened here already — no animation
  map.flyTo({ center: [lon, lat], zoom: 13.8 });
  return true;
}

function autoLocate() {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(
    pos => {
      const r = locateTo(pos.coords.latitude, pos.coords.longitude);
      if (r === true) toast("Showing stations near you");
    },
    () => {},  // denied/unavailable: keep the default (or last saved) view
    { timeout: 6000, maximumAge: 600000 },
  );
}

/* ---------- boot ---------- */
let pricesPrev = null;
Promise.all([
  fetch("data/prices.json").then(r => r.json()),
  fetch("data/stations.json").then(r => r.json()),
  fetch("data/prices-prev.json").then(r => r.ok ? r.json() : null).catch(() => null),
  loadReports(),
]).then(([p, s, prev]) => {
  prices = p; stations = s; pricesPrev = prev;
  buildAggs();
  document.getElementById("weekBadge").textContent =
    `DOE weekly data · ${Object.keys(p.areas).length} areas · ${s.length.toLocaleString()} stations nationwide`;
  buildFilters();
  buildCityMarkers();
  renderStations();
  checkAlerts();
  showAdjustmentBanner();

  /* deep links: /?station=<id> opens a station sheet, /?area=<key> flies to an
     area, /?fuel=<key> pre-selects the fuel (SEO pages + shared URLs) */
  const qp = new URLSearchParams(location.search);
  const qpFuel = qp.get("fuel");
  if (qpFuel && FUELS.some(f => f.key === qpFuel)) {
    fuel = qpFuel;
    buildFilters();
    refreshAll();
  }
  const qpStation = qp.get("station");
  const qpArea = qp.get("area");
  let deepLinked = false;
  if (qpStation) {
    const s = stations.find(x => x.id === qpStation);
    if (s) {
      deepLinked = true;
      map.jumpTo({ center: [s.lon, s.lat], zoom: 15 });
      renderStations();
      openSheet(s);
    }
  } else if (qpArea && prices.areas[qpArea]) {
    const a = prices.areas[qpArea];
    deepLinked = true;
    map.jumpTo({ center: [a.lon, a.lat], zoom: 13.8 });
    renderStations();
  }
  if (!deepLinked) autoLocate();

  /* -- "Search this area" button: re-query only on demand, like the reference app -- */
  const researchBtn = document.getElementById("researchBtn");
  let lastMode = map.getZoom() >= CITY_ZOOM_SPLIT;
  map.on("moveend", () => {
    if (map.getZoom() >= CITY_ZOOM_SPLIT) focusArea = null; // normal mode covers it
    const mode = map.getZoom() >= CITY_ZOOM_SPLIT || !!focusArea;
    if (mode !== lastMode) {           // crossed city/station threshold: refresh now
      lastMode = mode;
      renderStations();
      researchBtn.classList.remove("show");
    } else if (mode) {                 // panned/zoomed within station view
      researchBtn.classList.add("show");
    }
  });
  researchBtn.onclick = () => {
    focusArea = null;
    renderStations();
    researchBtn.classList.remove("show");
  };
});

/* ---------- area search (Nominatim geocoding, PH only) ---------- */
const searchInput = document.getElementById("searchInput");
const searchResults = document.getElementById("searchResults");
let searchTimer = null;
searchInput.addEventListener("input", () => {
  clearTimeout(searchTimer);
  const q = searchInput.value.trim();
  if (q.length < 2) { searchResults.classList.remove("show"); return; }
  searchTimer = setTimeout(async () => {
    try {
      const url = "https://nominatim.openstreetmap.org/search?format=json&countrycodes=ph&limit=5&q="
        + encodeURIComponent(q);
      const res = await fetch(url, { headers: { "Accept-Language": "en" } });
      const items = await res.json();
      searchResults.innerHTML = "";
      for (const it of items) {
        const el = document.createElement("div");
        el.className = "ritem";
        const [name, ...rest] = it.display_name.split(", ");
        el.innerHTML = `<div>${name}</div><div class="sub">${rest.slice(0, 3).join(", ")}</div>`;
        el.onclick = () => {
          safeTrack("search_select", { area: name });
          searchInput.value = name;
          searchResults.classList.remove("show");
          const zoom = ["city", "town", "state"].includes(it.addresstype) ? 12.5 : 14.5;
          map.flyTo({ center: [+it.lon, +it.lat], zoom });
        };
        searchResults.appendChild(el);
      }
      searchResults.classList.toggle("show", items.length > 0);
    } catch (e) { /* geocoder unreachable; keep quiet */ }
  }, 400);
});
document.addEventListener("click", e => {
  if (!e.target.closest(".searchbox")) searchResults.classList.remove("show");
});

  // debug/test handle: exposes closure state without leaking globals in use
  window.__fw = () => ({ map, renderStations, checkAlerts, openSheet, locateTo,
                         get stations() { return stations; },
                         get prices() { return prices; },
                         get selectedId() { return selectedId; } });
}
