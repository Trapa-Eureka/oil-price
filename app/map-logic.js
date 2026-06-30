import { icon } from "./icons";
import { track } from "@vercel/analytics";
import { gsap } from "gsap";

// analytics must never break the app
const safeTrack = (name, props) => { try { track(name, props); } catch (e) {} };

/* Ported verbatim from web/index.html — imperative MapLibre app logic.
   Kept as a single init function (not React state) intentionally: the
   migration contract is pixel/behavior parity with the legacy page. */
export function initApp(maplibregl) {
  if (typeof window === "undefined" || window.__fwInit) return;
  window.__fwInit = true;

  // lock the page so iOS can't rubber-band-scroll off-screen sheets into view
  // (CSS also targets body:has(#map); this covers engines without :has support)
  document.body.classList.add("map-page");

const FUELS = [
  { key: "DIESEL", label: "Diesel", slug: "diesel-price" },
  { key: "DIESEL PLUS", label: "Diesel Plus", slug: "diesel-plus-price" },
  { key: "RON 91", label: "Gasoline · RON 91", slug: "gasoline-ron91-price" },
  { key: "RON 95", label: "Gasoline · RON 95", slug: "gasoline-ron95-price" },
  { key: "RON 97", label: "Gasoline · RON 97", slug: "gasoline-ron97-price" },
  { key: "KEROSENE", label: "Kerosene", slug: "kerosene-price" },
];
const BRAND_STYLE = {
  PETRON:      { bg: "#fff", txt: "P",  logo: "/images/brands/petron.png", logoSize: 22 },
  SHELL:       { bg: "#fff", txt: "S",  logo: "/images/brands/shell.svg", logoSize: 27, sheetSize: 38 },
  CALTEX:      { bg: "#fff", txt: "C",  logo: "/images/brands/caltex.png", logoSize: 24 },
  PHOENIX:     { bg: "#fff", txt: "Px", logo: "/images/brands/phoenix.png" },
  TOTAL:       { bg: "#fff", txt: "T",  logo: "/images/brands/total.png", logoSize: 24 },
  "FLYING V":  { bg: "#fff", txt: "FV", logo: "/images/brands/flyingv.jpg", logoSize: 27 },
  UNIOIL:      { bg: "#fff", txt: "U",  logo: "/images/brands/unioil.webp", logoSize: 24 },
  SEAOIL:      { bg: "#fff", txt: "SO", logo: "/images/brands/seaoil.jpg", logoSize: 25 },
  PTT:         { bg: "#fff", txt: "PT", logo: "/images/brands/ptt.jpeg", logoSize: 25 },
  JETTI:       { bg: "#fff", txt: "J",  logo: "/images/brands/jetti.png", logoSize: 24 },
  "MY GAS":    { bg: "#0e7490", txt: "MG", logo: "/images/brands/mygas.jpg", logoSize: 24 },
  INDEPENDENT: { bg: "#6b7280", txt: "IN" },
};
const brandStyle = b => BRAND_STYLE[b] || BRAND_STYLE.INDEPENDENT;
const logoHtml = (st, size) => {
  const s = size !== undefined ? size : (st.logoSize ?? 26);
  return st.logo
    ? `<img src="${st.logo}" width="${s}" height="${s}" style="object-fit:contain;display:block">`
    : st.txt;
};
// escape外部-sourced strings before any innerHTML use (OSM names, geocoder
// results) — blocks stored XSS via a maliciously named map feature
const esc = s => String(s ?? "").replace(/[&<>"']/g,
  c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const CITY_ZOOM_SPLIT = 13;
const CLUSTER_ZOOM = 14.5; // below this zoom, show cluster bubbles instead of individual DOM pins

let prices, stations, reports = {}, fuel = "DIESEL";
let brandFilter = null;        // "SHELL" etc. or null = all
let amenH24 = false;           // 24/7 stations only
let amenWash = false;          // carwash stations only
let amenShop = false;          // convenience store stations only
let routeSet = null;           // Set of station ids along the active route
let routeDest = null;          // { lat, lng, label } of the active route's destination
let routeFrom = null;          // [lng, lat] origin used for the route
let routeRanks = new Map();    // station id -> 1..5 cheapest-along-route rank (map badges)
const brandTownCount = new Map(); // "BRAND|Town, Province" -> station count

const brandDisplay = b =>
  b === "PTT" ? "PTT"
  : b.toLowerCase().replace(/(^|\s)\w/g, c => c.toUpperCase());

/* Waypoint for Google Maps handoff. Name strings make Google show the
   station's name, but only safe when (brand, town) is unique in our data;
   otherwise fall back to exact coordinates (label may snap to a neighbor). */
function waypointFor(s) {
  if (s.brand !== "INDEPENDENT" && s.town &&
      brandTownCount.get(`${s.brand}|${s.town}`) === 1) {
    return `${brandDisplay(s.brand)}, ${s.town}, Philippines`;
  }
  return [s.lon, s.lat];
}

function stationOk(s) {
  return (!brandFilter || s.brand === brandFilter)
    && (!amenH24  || s.h24)
    && (!amenWash || s.wash)
    && (!amenShop || s.shop);
}
let cityMarkers = [], stationMarkers = new Map(), selectedId = null;
let clusterReady = false;
// area chip clicked: show that area's stations even below the zoom threshold,
// so the chip's station count always matches what appears on screen
let focusArea = null;

/* favorites + alerts persist in localStorage */
const favs = new Set(JSON.parse(localStorage.fw_favs || "[]"));
const alerts = JSON.parse(localStorage.fw_alerts || "{}"); // id -> { fuelKey: target }
// migrate old format: { fuel, target } → { [fuel]: target }
for (const id in alerts) {
  const a = alerts[id];
  if (a && typeof a.fuel === "string" && typeof a.target === "number") {
    alerts[id] = { [a.fuel]: a.target };
  }
}
const areaAlerts = JSON.parse(localStorage.fw_area_alerts || "{}"); // areaKey -> { fuelKey: target }
const saveFavs = () => localStorage.fw_favs = JSON.stringify([...favs]);
const saveAlerts = () => localStorage.fw_alerts = JSON.stringify(alerts);
const saveAreaAlerts = () => localStorage.fw_area_alerts = JSON.stringify(areaAlerts);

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

const MAP_STYLE = "https://tiles.openfreemap.org/styles/liberty";
const map = new maplibregl.Map({
  container: "map",
  style: MAP_STYLE,
  center: savedLoc ? [savedLoc.lng, savedLoc.lat] : [121.01, 14.58],
  zoom: savedLoc ? 13.8 : 11,
  attributionControl: { compact: true },
});

// OpenFreeMap is a free, best-effort tile host; an intermittent
// ERR_CONNECTION_CLOSED on the style fetch leaves a blank base map until a hard
// refresh. Re-apply the style automatically so it self-heals. Price pins are
// DOM markers (not part of the style), so the data stays visible throughout.
let _styleTries = 0;
function ensureMapStyle() {
  if (map.isStyleLoaded() || _styleTries >= 3) return;
  _styleTries++;
  try { map.setStyle(MAP_STYLE, { diff: false }); } catch (e) {}
  setTimeout(ensureMapStyle, 4000);
}
setTimeout(ensureMapStyle, 5000);
// a forced re-style wipes GL layers, so rebuild the cluster layers once a
// retried style finishes loading (no-op on the initial load)
map.on("style.load", () => {
  if (_styleTries > 0) { clusterReady = false; setupClusterLayers(); }
});
// the tile style references a few sprite icons it does not ship; feed a
// transparent pixel so maplibre stops warning about each of them
const blankPixel = { width: 1, height: 1, data: new Uint8Array(4) };
map.on("styleimagemissing", e => {
  if (!map.hasImage(e.id)) map.addImage(e.id, blankPixel);
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
map.addControl(new maplibregl.GeolocateControl({
  trackUserLocation: true,
  // request GPS-grade fixes (MapLibre defaults to coarse Wi-Fi/IP location)
  positionOptions: { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 },
}), "bottom-right");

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
    // Tier 1: brand-specific price in this exact DOE city area
    const b = e.brands[station.brand] || e.brands.INDEPENDENT;
    if (b) return { range: b, src: "brand", area };
    // Tier 2: city-wide overall range
    if (e.overall) return { range: e.overall, src: "city", area };
  }
  // Tier 3: regional brand price (from brand_prices.json — brand websites or
  //          DOE area medians aggregated by region). station.region is baked in
  //          build_all.py so it's available even when station.area is null.
  const region = station.region || area?.region;
  const bp = region && brandPrices[region]?.[station.brand]?.[fuelKey];
  if (bp != null) return { range: [bp, bp], src: "brand_reg", area: area || null };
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
  const weekLabel = prices.weeks["Metro Manila"] || "";

  // upcoming adjustment notice (higher priority — show above current-week delta)
  if (upcomingAdj) {
    const key = `adj_${upcomingAdj.expires}`;
    if (localStorage.fw_adv_dismissed !== key) {
      const parts = upcomingAdj.items.map(
        ({ fuel: f, delta: dv }) => `${f} ${deltaText(dv)}`);
      el.className = "advbanner upcoming";
      el.innerHTML = `<b>Price adjustment effective tomorrow:</b> ${parts.join(" · ")}
        <span class="adjsrc">${upcomingAdj.source || "DOE advisory"}</span>
        <button id="advClose" aria-label="dismiss">✕</button>`;
      el.style.display = "";
      document.getElementById("advClose").onclick = () => {
        localStorage.fw_adv_dismissed = key;
        el.style.display = "none";
      };
      return;
    }
  }

  // current-week vs last-week delta
  const d = nationalDelta("DIESEL"), g = nationalDelta("RON 95");
  if (d == null && g == null) return;
  if (localStorage.fw_adv_dismissed === weekLabel) return;
  const parts = [];
  if (d != null) parts.push(`Diesel ${deltaText(d)}`);
  if (g != null) parts.push(`Gasoline ${deltaText(g)}`);
  el.className = "advbanner";
  el.innerHTML = `This week's adjustment: <b>${parts.join(" · ")}</b> vs last week
    <button id="advClose" aria-label="dismiss">✕</button>`;
  el.style.display = "";
  document.getElementById("advClose").onclick = () => {
    localStorage.fw_adv_dismissed = weekLabel;
    el.style.display = "none";
  };
}

/* ---------- cluster layers (MapLibre native clustering at zoom 13–14.5) ---------- */
function setupClusterLayers() {
  try {
    map.addSource("stns-cluster", {
      type: "geojson",
      cluster: true,
      clusterMaxZoom: 14,
      clusterRadius: 50,
      data: { type: "FeatureCollection", features: [] },
    });
    map.addLayer({
      id: "clusters", type: "circle", source: "stns-cluster",
      filter: ["has", "point_count"],
      layout: { visibility: "none" },
      paint: {
        "circle-color": ["step", ["coalesce", ["get", "point_count"], 0],
          "#64748b", 10, "#3b82f6", 50, "#1d4ed8"],
        "circle-radius": ["step", ["coalesce", ["get", "point_count"], 0], 18, 10, 24, 50, 30],
        "circle-stroke-width": 2,
        "circle-stroke-color": "#fff",
        "circle-opacity": 0.9,
      },
    });
    map.addLayer({
      id: "cluster-count", type: "symbol", source: "stns-cluster",
      filter: ["has", "point_count"],
      layout: {
        "text-field": "{point_count_abbreviated}",
        "text-size": 13,
        "text-font": ["Noto Sans Bold"],
        visibility: "none",
      },
      paint: { "text-color": "#fff" },
    });
    map.addLayer({
      id: "unclustered-dot", type: "circle", source: "stns-cluster",
      filter: ["!", ["has", "point_count"]],
      layout: { visibility: "none" },
      paint: {
        "circle-color": "#64748b",
        "circle-radius": 6,
        "circle-stroke-width": 1.5,
        "circle-stroke-color": "#fff",
      },
    });

    map.on("click", "clusters", async (e) => {
      const feats = map.queryRenderedFeatures(e.point, { layers: ["clusters"] });
      if (!feats.length) return;
      try {
        const zoom = await map.getSource("stns-cluster")
          .getClusterExpansionZoom(feats[0].properties.cluster_id);
        map.easeTo({ center: feats[0].geometry.coordinates, zoom });
      } catch (_) {}
      e.originalEvent.stopPropagation();
    });
    map.on("click", "unclustered-dot", (e) => {
      const sid = e.features[0].properties.id;
      const s = stations.find(x => x.id === sid);
      if (!s) return;
      map.flyTo({ center: [s.lon, s.lat], zoom: CLUSTER_ZOOM + 0.5 });
      map.once("moveend", () => { renderStations(); openSheet(s); });
      e.originalEvent.stopPropagation();
    });
    map.on("mouseenter", "clusters", () => { map.getCanvas().style.cursor = "pointer"; });
    map.on("mouseleave", "clusters", () => { map.getCanvas().style.cursor = ""; });
    map.on("mouseenter", "unclustered-dot", () => { map.getCanvas().style.cursor = "pointer"; });
    map.on("mouseleave", "unclustered-dot", () => { map.getCanvas().style.cursor = ""; });

    clusterReady = true;
  } catch (err) {
    console.warn("Cluster layer setup failed:", err);
  }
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
    el.innerHTML = `<div class="cname">${esc(a.city.replace(" City",""))}${n ? ` (${n})` : ""}</div>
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
      syncAreaAlertBtn();
    };
    cityMarkers.push(new maplibregl.Marker({ element: el }).setLngLat([a.lon, a.lat]).addTo(map));
  }
}

function renderStations() {
  const z = map.getZoom();
  const showStations = z >= CITY_ZOOM_SPLIT || !!focusArea || !!routeSet;
  cityMarkers.forEach(m => m.getElement().style.display = showStations ? "none" : "");
  if (!showStations) {
    stationMarkers.forEach(m => m.remove());
    stationMarkers.clear();
    if (clusterReady) {
      map.setLayoutProperty("clusters", "visibility", "none");
      map.setLayoutProperty("cluster-count", "visibility", "none");
      map.setLayoutProperty("unclustered-dot", "visibility", "none");
    }
    return;
  }
  const b = map.getBounds();
  let visible = stations.filter(s =>
    s.lat > b.getSouth() && s.lat < b.getNorth() &&
    s.lon > b.getWest() && s.lon < b.getEast());
  if (routeSet) {
    visible = visible.filter(s => routeSet.has(s.id));
  } else if (focusArea && z < CITY_ZOOM_SPLIT) {
    visible = visible.filter(s => s.tarea === focusArea);
  }
  visible = visible.filter(stationOk);

  const useCluster = false;
  if (useCluster) {
    try {
      stationMarkers.forEach(m => m.remove());
      stationMarkers.clear();
      map.getSource("stns-cluster").setData({
        type: "FeatureCollection",
        features: visible.map(s => ({
          type: "Feature",
          geometry: { type: "Point", coordinates: [s.lon, s.lat] },
          properties: { id: s.id },
        })),
      });
      map.setLayoutProperty("clusters", "visibility", "visible");
      map.setLayoutProperty("cluster-count", "visibility", "visible");
      map.setLayoutProperty("unclustered-dot", "visibility", "visible");
      return;
    } catch (err) {
      clusterReady = false;
      console.warn("Cluster render failed, falling back to DOM markers:", err);
    }
  }

  // DOM marker mode: zoom ≥ 14.5, or focusArea, or routeSet
  if (clusterReady) {
    map.setLayoutProperty("clusters", "visibility", "none");
    map.setLayoutProperty("cluster-count", "visibility", "none");
    map.setLayoutProperty("unclustered-dot", "visibility", "none");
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
    const rank = routeRanks.get(s.id); // cheapest-along-route rank, when a route is active
    el.innerHTML = `${rank ? `<div class="rankbadge${rank === 1 ? " top" : ""}">${rank}</div>` : ""}
                    ${rep ? `<div class="rbadge">${icon("message-circle", 9)} ${rep.count}</div>` : ""}
                    <div class="logo" style="background:${st.bg}">${logoHtml(st)}</div>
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
  lg.style.background = st.bg; lg.innerHTML = logoHtml(st, st.sheetSize ?? 36);
  document.getElementById("shName").textContent = s.name;
  const areaName = pr && pr.area ? `${pr.area.city}, ${pr.area.province}` : "—";
  document.getElementById("shSub").textContent =
    `${s.brand === "INDEPENDENT" ? "Independent" : s.brand.charAt(0) + s.brand.slice(1).toLowerCase()} · ${s.town || areaName}`;
  // operating hours (from OSM opening_hours tag; absent until next pipeline run)
  const hoursEl = document.getElementById("shHours");
  if (s.hours) {
    hoursEl.textContent = `🕐 ${s.hours}`;
    hoursEl.style.display = "";
  } else if (s.h24) {
    hoursEl.textContent = "🕐 Open 24/7";
    hoursEl.style.display = "";
  } else {
    hoursEl.style.display = "none";
  }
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
      `${icon("message-circle", 12)} reported ${agoText(rep.ts)} · ${rep.count} report${rep.count > 1 ? "s" : ""}`
      + (rep.up ? ` · ${icon("thumbs-up", 12)} ${rep.up}` : "")
      + ` <button class="upbtn" id="upBtn">${icon("thumbs-up", 11)} Confirm</button>`
      + (rep.photo ? ` <a class="repthumb" href="${esc(rep.photo)}" target="_blank" rel="noopener"><img src="${esc(rep.photo)}" alt="price board photo"></a>` : "");
    document.getElementById("upBtn").onclick = async () => {
      try {
        const r = await fetch("/api/confirm", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ station: s.id, fuel }),
        });
        if (!r.ok) throw new Error((await r.json()).error);
        safeTrack("report_confirm", { fuel });
        toast("Thanks for confirming!");
        await loadReports();
        openSheet(s);
      } catch (e) { toast("Confirm failed: " + e.message); }
    };
  } else {
    document.getElementById("shPrice").textContent = pr ? fmt(pr.range[0]) : "no data";
    const dN = pr && pr.area ? areaDelta(s.area, fuel) : null;
    document.getElementById("shRange").textContent =
      (pr && pr.range[1] > pr.range[0] ? `${fmt(pr.range[0])} – ${fmt(pr.range[1])}` : "")
      + (dN != null ? ` · ${deltaText(dN)} vs last week` : "");
    document.getElementById("shReported").textContent = "";
  }
  const srcLabel = { brand: "Brand price band", brand_reg: "Regional brand price", city: "Area-wide range",
    province: "Province-wide brand range", national: "Nationwide brand range" };
  const week = pr && pr.area ? pr.area.week : "latest";
  const basisDiffers = pr && pr.area && s.town &&
    s.town.split(",")[0].trim().toLowerCase() !== pr.area.city.toLowerCase();
  document.getElementById("shNote").textContent =
    pr ? `${srcLabel[pr.src]}${basisDiffers ? ` (nearest DOE area: ${pr.area.city})` : ""} from DOE weekly monitoring (${week}). Tap Report to submit the exact pump price.` : "";

  // price trend sparkline
  const sparkEl = document.getElementById("shSparkline");
  const histSlot = priceHistory?.areas?.[s.area]?.[fuel];
  if (sparkEl && histSlot && histSlot.length >= 2) {
    const vals = histSlot.map(v => v ? (v[0] + v[1]) / 2 : null).filter(v => v !== null);
    if (vals.length >= 2) {
      const weeks = priceHistory.weeks.slice(-vals.length);
      const lo = Math.min(...vals), hi = Math.max(...vals);
      const range = hi - lo || 1;
      const W = 200, H = 44, pad = 4;
      const pts = vals.map((v, i) => {
        const x = pad + (i / (vals.length - 1)) * (W - pad * 2);
        const y = H - pad - ((v - lo) / range) * (H - pad * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      }).join(" ");
      const lastV = vals[vals.length - 1];
      const firstV = vals[0];
      const trend = lastV - firstV;
      const color = trend < -0.05 ? "#16a34a" : trend > 0.05 ? "#dc2626" : "#6b7280";
      const insightKey = `${s.area}:${fuel.toLowerCase()}`;
      const insightText = insights[insightKey] || "";
      const areaSlug = pr?.area?.slug || "";
      sparkEl.innerHTML = `
        <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="display:block">
          <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>
          <circle cx="${(pad + (vals.length - 1) / (vals.length - 1) * (W - pad * 2)).toFixed(1)}"
                  cy="${(H - pad - ((lastV - lo) / range) * (H - pad * 2)).toFixed(1)}"
                  r="3" fill="${color}"/>
        </svg>
        <div class="sparkinfo">
          <span>${weeks[0]?.replace(/\d{4}/, "").trim() || ""}</span>
          <span style="color:${color};font-weight:600">${trend >= 0 ? "▲" : "▼"}₱${Math.abs(trend).toFixed(2)} / ${vals.length}wk</span>
          <span>${weeks[weeks.length - 1]?.replace(/\d{4}/, "").trim() || ""}</span>
        </div>
        ${insightText ? `<div class="sparkinsight">${esc(insightText)}</div>` : ""}
        ${areaSlug ? `<a class="spark-more" href="/history/${esc(areaSlug)}">Full price history →</a>` : ""}`;
      sparkEl.style.display = "";
    } else { sparkEl.style.display = "none"; }
  } else if (sparkEl) { sparkEl.style.display = "none"; }

  closeAllForms();
  // favorite / alert state
  document.getElementById("favIc").innerHTML =
    icon("heart", 21, { filled: favs.has(s.id), color: favs.has(s.id) ? "#ef4444" : undefined });
  document.getElementById("favLbl").textContent = favs.has(s.id) ? "Saved" : "Save";
  const stAlerts = alerts[s.id] || {};
  const curTarget = stAlerts[fuel];
  document.getElementById("alertLbl").textContent = curTarget ? `≤ ${fmt(curTarget)}` : "Alert";
  const goBtn = document.getElementById("goBtn");
  if (routeSet && routeDest) {
    goBtn.href = gmapsDir({
      origin: routeFrom,
      dest: [routeDest.lng, routeDest.lat],
      waypoint: waypointFor(s), // preview mode: navigate+waypoints can drop stops
    });
    document.getElementById("goLbl").textContent = "Go via here";
    goBtn.onclick = () => safeTrack("nav_via_station");
  } else {
    goBtn.href = gmapsDir({ dest: [s.lon, s.lat], navigate: true });
    document.getElementById("goLbl").textContent = "Go";
    goBtn.onclick = null;
  }
  document.getElementById("logBtn").onclick = () => window.__openFuelLog?.(s, fuel);
  sheet.classList.add("open");
  // shareable URL: copying the address bar now links straight to this station
  history.replaceState(null, "", `?station=${encodeURIComponent(s.id)}`);
}

// Instant (non-animated) sheet close — used for outside taps, filter changes, etc.
// Kills any running GSAP animation and clears GSAP's inline transform so the
// CSS class can control visibility again (without this, GSAP's inline
// translateY(0px) would override the CSS hide transform after the class is removed).
function closeSheet() {
  if (!sheet.classList.contains("open")) return;
  _sheetDragTouchY = null;
  // Snap out of any mid-drag position instantly, then let CSS transition close.
  sheet.style.transition = "none";
  sheet.style.transform = "";
  void sheet.offsetHeight; // force reflow so "none" takes effect before removal
  sheet.style.transition = "";
  sheet.classList.remove("open");
  selectedId = null;
  history.replaceState(null, "", location.pathname);
  stationMarkers.forEach(m => m.getElement().classList.remove("selected"));
}

// Close the sheet when the user taps blank map space.
//
// We do NOT use map.on("click") for this because MapLibre synthesises that
// event from document-level touch listeners — it fires for *any* touchend
// anywhere on the page, including taps on the sheet which is a sibling of
// the map container.  Instead we listen for touches directly on the map
// container element: the sheet is outside that container, so its taps never
// bubble through it.  Only genuine map taps reach this listener.
const _mapEl = map.getContainer();
let _mapTapOrigin = null;

_mapEl.addEventListener("touchstart", (e) => {
  _mapTapOrigin = { x: e.touches[0].clientX, y: e.touches[0].clientY };
}, { passive: true });

_mapEl.addEventListener("touchend", (e) => {
  const origin = _mapTapOrigin;
  _mapTapOrigin = null;
  if (!origin) return;
  const dx = Math.abs(e.changedTouches[0].clientX - origin.x);
  const dy = Math.abs(e.changedTouches[0].clientY - origin.y);
  if (dx > 12 || dy > 12) return; // pan/zoom gesture, not a tap
  if (e.target.closest(".stpin, .citychip")) return; // tapped a marker or chip
  closeSheet();
  closeOpenPanels();
}, { passive: true });

// Desktop (mouse) sheet-closing: DOM click events that originate inside the
// map container bubble here.  Sheet button clicks start outside the container
// and never reach this listener.  On mobile the touchend handler above covers
// this; any synthesised DOM click that follows will be a no-op (sheet already
// closed) so duplicate firing is harmless.
_mapEl.addEventListener("click", (e) => {
  if (e.target.closest(".stpin, .citychip")) return;
  closeSheet();
  closeOpenPanels();
});

// List view / My panels close like the station sheet: tap the map behind them
// (handled above) or drag the panel header down. closeOpenPanels() is shared by
// both gestures. We query by id so it works regardless of init order.
function closeOpenPanels() {
  document.getElementById("listPanel")?.classList.remove("open");
  document.getElementById("myPanel")?.classList.remove("open");
}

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

function closeAllForms() {
  document.getElementById("rform").classList.remove("open");
  document.getElementById("aform").classList.remove("open");
  document.getElementById("cform").classList.remove("open");
}

// Each action button uses exclusive-open: tapping an already-open form
// closes it; tapping a different one closes all others first.
document.getElementById("reportBtn").onclick = () => {
  const f = document.getElementById("rform");
  const opening = !f.classList.contains("open");
  closeAllForms();
  if (opening) {
    f.classList.add("open");
    document.getElementById("rprice").focus({ preventScroll: true });
  }
};
document.getElementById("rcancel").onclick = () => {
  document.getElementById("rprice").value = "";
  reportPhoto = null;
  document.getElementById("rphotoBtn").classList.remove("sel");
};
document.getElementById("rsubmit").onclick = async () => {
  const price = parseFloat(document.getElementById("rprice").value);
  if (!(price >= 30 && price <= 250)) { toast("Enter a price between ₱30 and ₱250"); return; }
  const s = stations.find(x => x.id === selectedId);
  if (!s) return;
  try {
    const res = await fetch("/api/report", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ station: s.id, fuel, price, photo: reportPhoto || undefined }),
    });
    if (!res.ok) throw new Error((await res.json()).error);
    document.getElementById("rprice").value = "";
    reportPhoto = null;
    document.getElementById("rphotoBtn").classList.remove("sel");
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
document.getElementById("favBtn").onclick = (ev) => {
  ev.stopPropagation();
  const s = stations.find(x => x.id === selectedId);
  if (!s) return;
  if (favs.has(s.id)) { favs.delete(s.id); toast("Removed from favorites"); }
  else { favs.add(s.id); safeTrack("favorite_add"); toast("Saved to favorites"); }
  saveFavs();
  document.getElementById("favIc").innerHTML =
    icon("heart", 21, { filled: favs.has(s.id), color: favs.has(s.id) ? "#ef4444" : undefined });
  document.getElementById("favLbl").textContent = favs.has(s.id) ? "Saved" : "Save";
};

/* ---------- price alerts (per-station, multi-fuel) ---------- */
document.getElementById("alertBtn").onclick = () => {
  const f = document.getElementById("aform");
  const opening = !f.classList.contains("open");
  closeAllForms();
  if (opening) {
    const curTarget = (alerts[selectedId] || {})[fuel];
    document.getElementById("aprice").value = curTarget ?? "";
    document.getElementById("aremove").style.display = curTarget != null ? "" : "none";
    f.classList.add("open");
    document.getElementById("aprice").focus({ preventScroll: true });
  }
};
document.getElementById("acancel").onclick = () => {
  document.getElementById("aprice").value = "";
};
document.getElementById("aremove").onclick = () => {
  const stAlerts = alerts[selectedId] || {};
  const removed = stAlerts[fuel];
  delete stAlerts[fuel];
  if (Object.keys(stAlerts).length === 0) delete alerts[selectedId];
  else alerts[selectedId] = stAlerts;
  saveAlerts();
  if (removed != null) disablePushAlert(selectedId, fuel);
  document.getElementById("aform").classList.remove("open");
  document.getElementById("alertLbl").textContent = "Alert";
  toast("Alert removed");
};
/* web push: alerts also notify when the app is closed (weekly dispatch) */
function urlB64(s) {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
}

async function enablePushAlert(station, target) {
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!pub || !("serviceWorker" in navigator) || !("PushManager" in window)) return;
  if ((await Notification.requestPermission()) !== "granted") return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true, applicationServerKey: urlB64(pub),
  });
  const res = await fetch("/api/push/subscribe", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      subscription: sub.toJSON(), station: station.id, fuel, target,
      name: `${station.name}${station.town ? " · " + station.town : ""}`,
    }),
  });
  if (res.ok) toast("Push alert on — you'll be notified even when closed");
}

async function disablePushAlert(stationId, fuelKey) {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    await fetch("/api/push/subscribe", {
      method: "DELETE", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: sub.endpoint, station: stationId, fuel: fuelKey }),
    });
  } catch (e) {}
}

document.getElementById("asubmit").onclick = () => {
  const target = parseFloat(document.getElementById("aprice").value);
  if (!(target >= 30 && target <= 250)) { toast("Enter a target between ₱30 and ₱250"); return; }
  if (!alerts[selectedId]) alerts[selectedId] = {};
  alerts[selectedId][fuel] = target;
  saveAlerts();
  document.getElementById("aform").classList.remove("open");
  document.getElementById("alertLbl").textContent = `≤ ${fmt(target)}`;
  safeTrack("alert_set", { fuel });
  toast(`Alert set: ${FUELS.find(f => f.key === fuel).label} at or below ${fmt(target)}`);
  const st = stations.find(x => x.id === selectedId);
  if (st) enablePushAlert(st, target).catch(() => {});
};

function checkAlerts() {
  const hits = [];
  // station-level multi-fuel alerts
  for (const id in alerts) {
    const s = stations.find(x => x.id === id);
    if (!s) continue;
    const fuelTargets = alerts[id] || {};
    for (const f in fuelTargets) {
      const target = fuelTargets[f];
      const rep = reportFor(id, f);
      const pr = priceFor(s, f);
      const p = rep ? rep.price : (pr ? pr.range[0] : null);
      if (p != null && p <= target) hits.push({ label: s.name, p, f, target });
    }
  }
  // area-level alerts
  for (const areaKey in areaAlerts) {
    const fuelTargets = areaAlerts[areaKey] || {};
    const areaStations = stations.filter(s => s.area === areaKey || s.tarea === areaKey);
    for (const f in fuelTargets) {
      const target = fuelTargets[f];
      const prices = areaStations.map(s => {
        const rep = reportFor(s.id, f);
        const pr = priceFor(s, f);
        return rep ? rep.price : (pr ? pr.range[0] : null);
      }).filter(p => p != null);
      if (!prices.length) continue;
      const minPrice = Math.min(...prices);
      const areaLabel = areaKey.split("|")[0];
      if (minPrice <= target) hits.push({ label: `${areaLabel} area`, p: minPrice, f, target });
    }
  }
  if (hits.length) {
    const h = hits[0];
    toast(`${h.label}: ${FUELS.find(x => x.key === h.f).label} ${fmt(h.p)} ≤ ${fmt(h.target)}`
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
let lSortValue = "price-asc";

function stationDistKm(s) {
  const ref = savedLoc || { lat: map.getCenter().lat, lng: map.getCenter().lng };
  return kmBetween(s.lat, s.lon, ref.lat, ref.lng);
}

function fmtDist(d) {
  return d < 10 ? `${d.toFixed(1)}km` : `${Math.round(d)}km`;
}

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
    let pool = listFavMode
      ? stations.filter(s => favs.has(s.id))
      : routeSet
        ? stations.filter(s => routeSet.has(s.id))
        : stations.filter(s => s.lat > b.getSouth() && s.lat < b.getNorth() &&
                               s.lon > b.getWest() && s.lon < b.getEast());
    if (!listFavMode) pool = pool.filter(stationOk);
    const sortMode = lSortValue;
    const visible = pool
      .map(s => ({ s, p: effectivePrice(s), d: stationDistKm(s) }))
      .sort((a, b) => {
        if (sortMode === "price-asc")  return (a.p ?? 1e9) - (b.p ?? 1e9);
        if (sortMode === "price-desc") return (b.p ?? -1e9) - (a.p ?? -1e9);
        if (sortMode === "dist-asc")   return a.d - b.d;
        if (sortMode === "dist-desc")  return b.d - a.d;
        return (a.p ?? 1e9) - (b.p ?? 1e9);
      })
      .slice(0, 100);
    if (listFavMode && !visible.length) {
      rows.innerHTML = `<div style="padding:30px 20px;color:var(--muted);font-size:14px;text-align:center">
        No favorites yet — tap Save on a station.</div>`;
    }
    document.getElementById("lCount").textContent = `${visible.length}`;
    for (const { s, p, d } of visible) {
      const st = brandStyle(s.brand);
      const rep = reportFor(s.id, fuel);
      const area = prices.areas[s.area];
      const locStr = esc(s.town || (area ? area.city + ", " + area.province : "—"));
      const distStr = d != null ? ` · ${fmtDist(d)}` : "";
      const el = document.createElement("div");
      el.className = "lrow";
      el.innerHTML = `
        <div class="logo" style="background:${st.bg}">${logoHtml(st)}</div>
        <div><div class="nm">${esc(s.name)}</div>
             <div class="sub">${locStr}${distStr}</div></div>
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
        <div class="logo" style="background:var(--blue)">${esc(a.city.slice(0, 2))}</div>
        <div><div class="nm">${esc(a.city)}</div>
             <div class="sub">${esc(a.province)} · ${counts[key] || 0} stations</div></div>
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
  closeSheet();
  buildList();
  listPanel.classList.add("open");
  gsap.from("#lRows .lrow", {
    y: 16, opacity: 0, duration: 0.28, stagger: 0.025,
    ease: "power2.out", clearProps: "all", delay: 0.12,
  });
};

function syncAreaAlertBtn() {
  const btn = document.getElementById("lAreaAlertBtn");
  if (btn) btn.style.display = focusArea ? "" : "none";
}

/* ---------- area price alert ---------- */
(function () {
  const areaAlertBtn = document.getElementById("lAreaAlertBtn");
  const areaAlertForm = document.getElementById("lAreaAlertForm");
  if (!areaAlertBtn || !areaAlertForm) return;

  areaAlertBtn.onclick = (e) => {
    e.stopPropagation();
    const isOpen = areaAlertForm.classList.contains("open");
    areaAlertForm.classList.toggle("open", !isOpen);
    if (!isOpen && focusArea) {
      const curTarget = (areaAlerts[focusArea] || {})[fuel];
      document.getElementById("lAreaPrice").value = curTarget ?? "";
      document.getElementById("lAreaRemove").style.display = curTarget != null ? "" : "none";
      document.getElementById("lAreaPrice").focus({ preventScroll: true });
    }
  };
  document.getElementById("lAreaCancel").onclick = () => {
    areaAlertForm.classList.remove("open");
  };
  document.getElementById("lAreaRemove").onclick = () => {
    if (!focusArea) return;
    const aFuels = areaAlerts[focusArea] || {};
    delete aFuels[fuel];
    if (Object.keys(aFuels).length === 0) delete areaAlerts[focusArea];
    else areaAlerts[focusArea] = aFuels;
    saveAreaAlerts();
    areaAlertForm.classList.remove("open");
    const areaLabel = focusArea.split("|")[0];
    toast(`Area alert removed for ${areaLabel}`);
  };
  document.getElementById("lAreaSubmit").onclick = () => {
    if (!focusArea) return;
    const target = parseFloat(document.getElementById("lAreaPrice").value);
    if (!(target >= 30 && target <= 250)) { toast("Enter a target between ₱30 and ₱250"); return; }
    if (!areaAlerts[focusArea]) areaAlerts[focusArea] = {};
    areaAlerts[focusArea][fuel] = target;
    saveAreaAlerts();
    areaAlertForm.classList.remove("open");
    const areaLabel = focusArea.split("|")[0];
    toast(`Area alert set: ${FUELS.find(f => f.key === fuel).label} at or below ${fmt(target)} in ${areaLabel}`);
  };
})();

/* ---------- share station ---------- */
document.getElementById("shareBtn").onclick = () => {
  const url = location.href;
  const name = document.getElementById("shName").textContent;
  if (navigator.share) {
    navigator.share({ title: name, url }).catch(() => {});
  } else {
    navigator.clipboard?.writeText(url).then(() => toast("Link copied!")).catch(() => {
      toast("Copy the URL from your browser's address bar");
    });
  }
};

(function () {
  const btn = document.getElementById("lSortBtn");
  const menu = document.getElementById("lSortMenu");
  if (!btn || !menu) return;
  btn.onclick = (e) => { e.stopPropagation(); menu.classList.toggle("open"); };
  menu.querySelectorAll(".lsort-item").forEach(item => {
    item.onclick = () => {
      lSortValue = item.dataset.val;
      document.getElementById("lSortLabel").textContent = item.textContent;
      menu.querySelectorAll(".lsort-item").forEach(i => i.classList.remove("active"));
      item.classList.add("active");
      menu.classList.remove("open");
      buildList();
    };
  });
  document.addEventListener("click", () => menu.classList.remove("open"));
})();
document.getElementById("lFavToggle").onclick = () => {
  listFavMode = !listFavMode;
  buildList();
};

/* ---------- fuel filter ---------- */
const BRAND_LIST = ["PETRON", "SHELL", "CALTEX", "PHOENIX", "TOTAL", "FLYING V",
                    "UNIOIL", "SEAOIL", "PTT", "JETTI", "INDEPENDENT"];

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
  // brand dropdown chip
  const bchip = document.createElement("div");
  bchip.className = "fchip" + (brandFilter ? " active" : "");
  bchip.textContent = brandFilter
    ? (brandFilter === "INDEPENDENT" ? "Independent" : brandFilter) + " ▾"
    : "All brands ▾";
  bchip.onclick = (ev) => {
    ev.stopPropagation();
    const pop = document.getElementById("brandPop");
    if (pop.classList.contains("show")) { pop.classList.remove("show"); return; }
    // anchor the popover directly under this chip (topbar-relative coords)
    const tb = document.querySelector(".topbar").getBoundingClientRect();
    const r = ev.currentTarget.getBoundingClientRect();
    pop.style.top = `${r.bottom - tb.top + 6}px`;
    pop.style.left = `${Math.max(0, Math.min(r.left - tb.left, tb.width - 200))}px`;
    pop.innerHTML = "";
    for (const b of [null, ...BRAND_LIST]) {
      const it = document.createElement("div");
      it.className = "ritem" + ((b || null) === brandFilter ? " sel" : "");
      it.textContent = b === null ? "All brands" : (b === "INDEPENDENT" ? "Independent" : b);
      it.onclick = () => {
        brandFilter = b;
        safeTrack("brand_filter", { brand: b || "all" });
        pop.classList.remove("show");
        buildFilters(); refreshAll();
      };
      pop.appendChild(it);
    }
    pop.classList.add("show");
  };
  box.appendChild(bchip);
  // 24/7 toggle
  const hchip = document.createElement("div");
  hchip.className = "fchip" + (amenH24 ? " active" : "");
  hchip.textContent = "24/7";
  hchip.onclick = () => { amenH24 = !amenH24; buildFilters(); refreshAll(); };
  box.appendChild(hchip);
  // carwash chip
  const wchip = document.createElement("div");
  wchip.className = "fchip" + (amenWash ? " active" : "");
  wchip.textContent = "Car Wash";
  wchip.onclick = () => { amenWash = !amenWash; buildFilters(); refreshAll(); };
  box.appendChild(wchip);
  // convenience store chip
  const schip = document.createElement("div");
  schip.className = "fchip" + (amenShop ? " active" : "");
  schip.textContent = "Shop";
  schip.onclick = () => { amenShop = !amenShop; buildFilters(); refreshAll(); };
  box.appendChild(schip);
}
document.addEventListener("click", () =>
  document.getElementById("brandPop")?.classList.remove("show"));
function refreshAll() {
  buildCityMarkers();
  stationMarkers.forEach(m => m.remove());
  stationMarkers.clear();
  renderStations();
  closeSheet();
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
    { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 },
  );
}

/* ---------- boot ---------- */
let pricesPrev = null;
let priceHistory = null; // { weeks: [...], areas: { key: { DIESEL: [[lo,hi],...] } } }
let brandPrices = {};
let upcomingAdj = null; // { expires, items: [{fuel,delta}], source }
let insights = {};     // { "area-key:fuel-key": "one sentence text" }

function _derivePrevFromHistory(hist) {
  if (!hist?.weeks || hist.weeks.length < 2) return null;
  const areas = {};
  for (const [key, slot] of Object.entries(hist.areas || {})) {
    const products = {};
    for (const [fk, arr] of Object.entries(slot)) {
      const prev = arr[arr.length - 2];
      if (prev) products[fk] = { overall: prev };
    }
    if (Object.keys(products).length) areas[key] = { products };
  }
  return Object.keys(areas).length ? { areas } : null;
}

// Phase 1: map-critical data only → show map immediately
Promise.all([
  fetch("data/prices.json").then(r => r.json()),
  fetch("data/stations.json").then(r => r.json()),
]).then(([p, s]) => {
  prices = p; stations = s;

  // (brand, town) -> station count: a unique pair lets us pass the waypoint
  // to Google Maps BY NAME (label shows the station) with no mismatch risk
  brandTownCount.clear();
  for (const st of s) {
    if (st.town) {
      const k = `${st.brand}|${st.town}`;
      brandTownCount.set(k, (brandTownCount.get(k) || 0) + 1);
    }
  }
  buildAggs();
  document.getElementById("weekBadge").textContent =
    `DOE weekly data · ${Object.keys(p.areas).length} areas · ${s.length.toLocaleString()} stations · prices may vary at the pump`;
  buildFilters();
  buildCityMarkers();
  // always render immediately with DOM markers, then enable clustering when style is ready
  renderStations();
  if (map.isStyleLoaded()) {
    setupClusterLayers();
  } else {
    map.once("load", setupClusterLayers);
  }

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

  // Phase 2: non-critical data → load after map is visible
  Promise.all([
    fetch("data/prices-prev.json").then(r => r.ok ? r.json() : null).catch(() => null),
    fetch("data/brand_prices.json").then(r => r.ok ? r.json() : {}).catch(() => {}),
    fetch("data/history.json").then(r => r.ok ? r.json() : null).catch(() => null),
    fetch("data/adjustment.json").then(r => r.ok ? r.json() : null).catch(() => null),
    fetch("data/insights.json").then(r => r.ok ? r.json() : {}).catch(() => {}),
    loadReports(),
  ]).then(([prev, bp, hist, adj, ins]) => {
    brandPrices = bp || {};
    priceHistory = hist;
    insights = ins || {};
    upcomingAdj = adj && adj.expires && new Date(adj.expires) > new Date() ? adj : null;
    // use prices-prev.json if populated; fall back to history.json second-to-last week
    pricesPrev = (prev?.areas && Object.keys(prev.areas).length > 0)
      ? prev
      : _derivePrevFromHistory(hist);
    checkAlerts();
    showAdjustmentBanner();
    renderStations(); // re-render to add price-change indicators now that pricesPrev is loaded
  }).catch(console.error);

  // data-coverage notice (areas DOE didn't fully update this week) — content
  // lives in data/notice.json so it can be edited/cleared without a code change
  fetch("data/notice.json").then(r => r.ok ? r.json() : null)
    .catch(() => null).then(showCoverageNotice);
});

/* areas we're still finalizing on our end — a dismissible top banner,
   suppressed for 12h once the user clicks "Don't show again today" */
const NOTICE_TTL = 12 * 3600 * 1000;
function showCoverageNotice(notice) {
  const el = document.getElementById("coverageBanner");
  if (!el || !notice || !Array.isArray(notice.areas) || !notice.areas.length) return;
  if (Date.now() - (+localStorage.fw_notice_dismissed || 0) < NOTICE_TTL) return;
  // current DOE week, taken from the live data (no manual upkeep in notice.json)
  const week = (typeof prices !== "undefined" && prices?.weeks)
    ? (prices.weeks["Metro Manila"] || Object.values(prices.weeks).find(Boolean))
    : null;
  el.innerHTML = `
    <div class="cov-head">
      <span class="cov-ttl">${esc(notice.title || "Data coverage notice")}</span>
      <button class="cov-x" id="covX" aria-label="dismiss">✕</button>
    </div>
    ${week ? `<div class="cov-week">DOE week: ${esc(week)}</div>` : ""}
    ${notice.body ? `<div class="cov-body">${esc(notice.body)}</div>` : ""}
    <ul class="cov-list">${notice.areas.map(a => `<li>${esc(a)}</li>`).join("")}</ul>
    <label class="cov-dismiss">
      <input type="checkbox" id="covDontShow"> Don't show again today
      <span class="cov-sub">(hides for 12 hours)</span>
    </label>`;
  el.style.display = "";
  document.getElementById("covX").onclick = () => { el.style.display = "none"; };
  document.getElementById("covDontShow").onclick = () => {
    localStorage.fw_notice_dismissed = Date.now();
    el.style.display = "none";
  };
}

/* ---------- area search (Nominatim + AI natural-language, PH only) ---------- */
const searchInput = document.getElementById("searchInput");
const searchResults = document.getElementById("searchResults");
let searchTimer = null;

const NL_KEYWORDS = /diesel|gasoline|ron\s*9[157]|ron97|shell|petron|caltex|phoenix|total|flying\s*v|unioil|seaoil|ptt|jetti|my\s*gas|cheapest|nearest|near|cheap|24.?h/i;

async function applyAISearch(q) {
  toast("Searching…");
  const res = await fetch("/api/ai/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: q }),
  });
  if (!res.ok) throw new Error("ai search failed");
  const { location, fuel: fuelHint, brand: brandHint, summary } = await res.json();

  let filtersChanged = false;
  if (fuelHint && FUELS.find(f => f.key === fuelHint)) {
    fuel = fuelHint;
    filtersChanged = true;
  }
  if (brandHint !== undefined) {
    brandFilter = brandHint || null;
    filtersChanged = true;
  }
  if (filtersChanged) buildFilters();

  if (location) {
    const geo = await geocodeDest(location, { noBias: true });
    if (geo) {
      map.flyTo({ center: geo, zoom: 13 });
      map.once("moveend", renderStations);
    } else if (filtersChanged) {
      renderStations();
    }
  } else if (filtersChanged) {
    renderStations();
  }

  if (summary) toast(summary);
  safeTrack("nl_search", { query: q });
  searchResults.classList.remove("show");
  searchInput.value = location || q;
}

searchInput.addEventListener("input", () => {
  clearTimeout(searchTimer);
  const q = searchInput.value.trim();
  if (q.length < 2) { searchResults.classList.remove("show"); return; }
  searchTimer = setTimeout(async () => {
    try {
      if (NL_KEYWORDS.test(q)) {
        // Natural language query — show an AI row immediately
        searchResults.innerHTML = "";
        const aiEl = document.createElement("div");
        aiEl.className = "ritem";
        aiEl.innerHTML = `<div>Search for "${esc(q)}"</div><div class="sub">AI-powered filter</div>`;
        aiEl.onclick = () => applyAISearch(q).catch(() => toast("Search failed — try again"));
        searchResults.appendChild(aiEl);
        searchResults.classList.add("show");
        // Also try geocoding the query as-is for location fallback
      }
      const url = "https://nominatim.openstreetmap.org/search?format=json&countrycodes=ph&limit=5&q="
        + encodeURIComponent(q);
      const res = await fetch(url, { headers: { "Accept-Language": "en" } });
      const items = await res.json();
      if (!NL_KEYWORDS.test(q)) searchResults.innerHTML = "";
      for (const it of items) {
        const el = document.createElement("div");
        el.className = "ritem";
        const [name, ...rest] = it.display_name.split(", ");
        el.innerHTML = `<div>${esc(name)}</div><div class="sub">${esc(rest.slice(0, 3).join(", "))}</div>`;
        el.onclick = () => {
          safeTrack("search_select", { area: name });
          searchInput.value = name;
          searchResults.classList.remove("show");
          const zoom = ["city", "town", "state"].includes(it.addresstype) ? 12.5 : 14.5;
          map.flyTo({ center: [+it.lon, +it.lat], zoom });
          // render stations at the destination — the global moveend handler only
          // re-renders on a city/station mode change, so a station→station search
          // would otherwise land on an empty map behind "Search this area"
          map.once("moveend", () => {
            renderStations();
            document.getElementById("researchBtn").classList.remove("show");
          });
        };
        searchResults.appendChild(el);
      }
      searchResults.classList.toggle("show", searchResults.children.length > 0);
    } catch (e) { /* geocoder unreachable; keep quiet */ }
  }, 400);
});
document.addEventListener("click", e => {
  if (!e.target.closest(".searchbox")) searchResults.classList.remove("show");
});

/* ---------- report photo attachment ---------- */
let reportPhoto = null; // jpeg data URL, cleared after submit

document.getElementById("rphotoBtn").onclick = () =>
  document.getElementById("rphoto").click();

document.getElementById("rphoto").onchange = async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const img = await createImageBitmap(file);
    const scale = Math.min(1, 1024 / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    reportPhoto = canvas.toDataURL("image/jpeg", 0.7);
    document.getElementById("rphotoBtn").classList.add("sel");
    toast("Reading price from photo…");
    try {
      const res = await fetch("/api/ai/ocr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: reportPhoto }),
      });
      const { price } = await res.json();
      if (price) {
        document.getElementById("rprice").value = price.toFixed(2);
        toast(`Price detected: ₱${price.toFixed(2)} — confirm or edit below`);
      } else {
        toast("Photo attached — enter price manually");
      }
    } catch {
      toast("Photo attached — enter price manually");
    }
  } catch (err) {
    reportPhoto = null;
    toast("Could not read that image");
  }
  e.target.value = "";
};

/* ---------- trip cost calculator ---------- */
const cform = document.getElementById("cform");
document.getElementById("costBtn").onclick = () => {
  const opening = !cform.classList.contains("open");
  closeAllForms();
  if (opening) {
    document.getElementById("cEff").value = localStorage.fw_eff || "";
    document.getElementById("cDist").value = localStorage.fw_dist || "";
    cform.classList.add("open");
    computeCost();
    document.getElementById("cDist").focus({ preventScroll: true });
  }
};
document.getElementById("cClose").onclick = () => {
  document.getElementById("cEff").value = "";
  document.getElementById("cDist").value = "";
  document.getElementById("cResult").textContent = "—";
};

function computeCost() {
  const eff = parseFloat(document.getElementById("cEff").value);
  const dist = parseFloat(document.getElementById("cDist").value);
  const out = document.getElementById("cResult");
  const s = stations?.find(x => x.id === selectedId);
  const price = s ? (reportFor(s.id, fuel)?.price ?? priceFor(s, fuel)?.range[0]) : null;
  if (!(eff > 0) || !(dist > 0) || price == null) { out.textContent = "—"; return; }
  localStorage.fw_eff = eff; localStorage.fw_dist = dist;
  out.textContent = fmt((dist / eff) * price);
}
document.getElementById("cEff").oninput = computeCost;
document.getElementById("cDist").oninput = computeCost;

/* ---------- drag-to-dismiss bottom sheet ---------- */
/* ---------- drag-to-dismiss bottom sheet (native touch — no GSAP) ----------
   Root cause of all previous GSAP issues: Draggable.create() was called while
   the sheet had CSS transform:translateY(110%), making GSAP's y=0 == hidden.
   Every gsap.set(sheet,{y:0}) call therefore hid the sheet instead of keeping
   it open.  Native touch events have no coordinate-system ambiguity. */

let _sheetDragTouchY = null; // clientY of the touch that started a drag

sheet.addEventListener("touchstart", (e) => {
  // Don't track touches that start on interactive elements
  if (e.target.closest("button, input, a, select")) return;
  _sheetDragTouchY = e.touches[0].clientY;
  sheet.style.transition = "none";
}, { passive: true });

sheet.addEventListener("touchmove", (e) => {
  if (_sheetDragTouchY === null) return;
  const dy = e.touches[0].clientY - _sheetDragTouchY;
  if (dy <= 0) return; // only allow downward drag
  sheet.style.transform = `translateY(${dy}px)`;
}, { passive: true });

sheet.addEventListener("touchend", (e) => {
  if (_sheetDragTouchY === null) return;
  const dy = e.changedTouches[0].clientY - _sheetDragTouchY;
  _sheetDragTouchY = null;
  if (dy > 90) {
    // Fling off-screen then close
    const h = sheet.offsetHeight;
    sheet.style.transition = "transform 0.22s cubic-bezier(0.4,0,1,1)";
    sheet.style.transform = `translateY(${h + 40}px)`;
    sheet.addEventListener("transitionend", () => {
      sheet.style.transition = "";
      sheet.style.transform = "";
      sheet.classList.remove("open");
      selectedId = null;
      history.replaceState(null, "", location.pathname);
      stationMarkers.forEach(m => m.getElement().classList.remove("selected"));
    }, { once: true });
  } else {
    // Snap back to top
    sheet.style.transition = "transform 0.25s cubic-bezier(0,0,0.2,1)";
    sheet.style.transform = "translateY(0)";
    sheet.addEventListener("transitionend", () => {
      sheet.style.transition = "";
      sheet.style.transform = "";
    }, { once: true });
  }
});

/* ---------- List view / My panel: drag-to-dismiss (same UX as the sheet) ----------
   The drag must start on the header (.lhead) so the scrollable .rows list keeps
   its own native touch scrolling. Below the threshold the panel snaps back;
   past it we drop the .open class and the CSS transition slides it away. */
function attachPanelDrag(panel) {
  if (!panel) return;
  const head = panel.querySelector(".lhead");
  if (!head) return;
  let startY = null;
  head.addEventListener("touchstart", (e) => {
    if (e.target.closest("button, input, a, select")) return;
    startY = e.touches[0].clientY;
    panel.style.transition = "none";
  }, { passive: true });
  head.addEventListener("touchmove", (e) => {
    if (startY === null) return;
    const dy = e.touches[0].clientY - startY;
    panel.style.transform = dy > 0 ? `translateY(${dy}px)` : ""; // downward only
  }, { passive: true });
  head.addEventListener("touchend", (e) => {
    if (startY === null) return;
    const dy = e.changedTouches[0].clientY - startY;
    startY = null;
    panel.style.transition = ""; // restore the stylesheet's .32s slide
    panel.style.transform = "";  // clear the inline drag offset
    if (dy > 70) panel.classList.remove("open");
  });
}
attachPanelDrag(document.getElementById("listPanel"));
attachPanelDrag(document.getElementById("myPanel"));

/* ---------- stations along a route (OSRM) ---------- */
const routePanel = document.getElementById("routePanel");

/* the route panel sits where the "Search this area" button floats — push the
   button below the panel while it's open, restore when it closes */
function syncResearchPosition() {
  const btn = document.getElementById("researchBtn");
  if (routePanel.style.display !== "none") {
    const r = routePanel.getBoundingClientRect();
    btn.style.top = `${r.bottom + 10}px`;
  } else {
    btn.style.top = ""; // stylesheet default
  }
}

document.getElementById("routeBtn").onclick = () => {
  routePanel.style.display = routePanel.style.display === "none" ? "flex" : "none";
  syncResearchPosition();
  if (routePanel.style.display !== "none")
    document.getElementById("routeTo").focus({ preventScroll: true });
};

function clearRoute() {
  routeSet = null;
  routeDest = null;
  routeFrom = null;
  routeRanks = new Map();
  hideRouteSuggest();
  document.getElementById("routeNav").style.display = "none";
  const rr = document.getElementById("routeResults");
  if (rr) { rr.style.display = "none"; rr.innerHTML = ""; }
  if (map.getLayer("routeLine")) map.removeLayer("routeLine");
  if (map.getSource("route")) map.removeSource("route");
  stationMarkers.forEach(m => m.remove()); // redraw without rank badges
  stationMarkers.clear();
  renderStations();
}
document.getElementById("routeClose").onclick = () => {
  clearRoute();
  routePanel.style.display = "none";
  syncResearchPosition();
};

function gmapsDir({ origin, dest, waypoint, navigate }) {
  const p = new URLSearchParams({ api: "1", travelmode: "driving" });
  if (origin) p.set("origin", `${origin[1]},${origin[0]}`);
  p.set("destination", `${dest[1]},${dest[0]}`);
  if (waypoint) {
    p.set("waypoints",
      typeof waypoint === "string" ? waypoint : `${waypoint[1]},${waypoint[0]}`);
  }
  if (navigate) p.set("dir_action", "navigate");
  return "https://www.google.com/maps/dir/?" + p.toString();
}

function distToSegKm(p, a, b) {
  const cos = Math.cos((p[1] * Math.PI) / 180);
  const px = (p[0] - a[0]) * cos * 111, py = (p[1] - a[1]) * 111;
  const bx = (b[0] - a[0]) * cos * 111, by = (b[1] - a[1]) * 111;
  const len2 = bx * bx + by * by;
  const t = len2 ? Math.max(0, Math.min(1, (px * bx + py * by) / len2)) : 0;
  return Math.hypot(px - t * bx, py - t * by);
}

function routeCumKm(coords) {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) {
    const cos = Math.cos(coords[i - 1][1] * Math.PI / 180);
    const dx = (coords[i][0] - coords[i - 1][0]) * cos * 111;
    const dy = (coords[i][1] - coords[i - 1][1]) * 111;
    cum.push(cum[i - 1] + Math.hypot(dx, dy));
  }
  return cum;
}

function stationKmAlong(s, coords, cumKm, step) {
  const pt = [s.lon, s.lat];
  let bestSeg = 0, bestDist = Infinity;
  for (let i = 0; i + step < coords.length; i += step) {
    const d = distToSegKm(pt, coords[i], coords[i + step]);
    if (d < bestDist) { bestDist = d; bestSeg = i; }
  }
  return cumKm[bestSeg] || 0;
}

/* destination geocoding: Photon (great at POI/building names, supports
   location bias) first, Nominatim as fallback — both free, no keys.
   noBias=true skips location bias — use for AI-parsed city names so
   "Cebu" isn't resolved to "Cebu Avenue, Manila" when map is on Manila */
async function geocodeDest(q, { noBias = false } = {}) {
  const c = map.getCenter();
  try {
    const biasParam = noBias ? "" : `&lat=${c.lat}&lon=${c.lng}`;
    const ph = await (await fetch(
      `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=5` +
      `${biasParam}&lang=en`)).json();
    const hit = (ph.features || []).find(f =>
      (f.properties?.countrycode || "").toUpperCase() === "PH");
    if (hit) return hit.geometry.coordinates; // [lng, lat]
  } catch (e) {}
  try {
    const geo = await (await fetch(
      "https://nominatim.openstreetmap.org/search?format=json&countrycodes=ph&limit=1&q=" +
      encodeURIComponent(q), { headers: { "Accept-Language": "en" } })).json();
    if (geo.length) return [+geo[0].lon, +geo[0].lat];
  } catch (e) {}
  return null;
}

async function runRoute() {
  hideRouteSuggest();
  const q = document.getElementById("routeTo").value.trim();
  if (q.length < 2) return;
  toast("Finding route…");
  const to = await geocodeDest(q);
  if (!to) { toast("Destination not found — try the pin button to pick on the map"); return; }
  runRouteTo(to, q);
}

async function runRouteTo(to, label) {
  toast("Finding route…");
  try {
    const from = savedLoc ? [savedLoc.lng, savedLoc.lat]
                          : [map.getCenter().lng, map.getCenter().lat];
    const osrm = await (await fetch(
      `https://router.project-osrm.org/route/v1/driving/${from[0]},${from[1]};${to[0]},${to[1]}` +
      `?overview=full&geometries=geojson`)).json();
    if (osrm.code !== "Ok" || !osrm.routes?.length) { toast("No route found"); return; }
    const coords = osrm.routes[0].geometry.coordinates;
    // stations within ~800m of the route (bbox prefilter, then segment distance)
    let w = 999, e = -999, so = 999, no = -999;
    for (const c of coords) { w = Math.min(w, c[0]); e = Math.max(e, c[0]);
                              so = Math.min(so, c[1]); no = Math.max(no, c[1]); }
    const pad = 0.012;
    const near = stations.filter(s =>
      s.lon > w - pad && s.lon < e + pad && s.lat > so - pad && s.lat < no + pad);
    const ids = new Set();
    const step = Math.max(1, Math.floor(coords.length / 400)); // cap segment count
    for (const s of near) {
      const pt = [s.lon, s.lat];
      for (let i = 0; i + step < coords.length; i += step) {
        if (distToSegKm(pt, coords[i], coords[i + step]) < 0.8) { ids.add(s.id); break; }
      }
    }
    routeSet = ids;
    routeDest = { lat: to[1], lng: to[0], label };
    routeFrom = from;
    const nav = document.getElementById("routeNav");
    nav.href = gmapsDir({ origin: from, dest: to, navigate: true });
    nav.style.display = "";
    nav.onclick = () => safeTrack("nav_handoff");
    safeTrack("route_search", { found: ids.size });
    if (map.getSource("route")) {
      map.getSource("route").setData({ type: "Feature", geometry: osrm.routes[0].geometry });
    } else {
      map.addSource("route", { type: "geojson",
        data: { type: "Feature", geometry: osrm.routes[0].geometry } });
      map.addLayer({ id: "routeLine", type: "line", source: "route",
        paint: { "line-color": "#2563eb", "line-width": 5, "line-opacity": 0.75 } });
    }
    map.fitBounds([[w, so], [e, no]], { padding: 60 });
    map.once("moveend", renderStations);
    /* cheapest stations along route — compute the ranks BEFORE rendering so the
       map markers can carry ①②③ badges, then redraw markers to show them */
    const cumKm = routeCumKm(coords);
    const totalKm = (osrm.routes[0].distance || 0) / 1000;
    const priced = [...ids]
      .map(id => stations.find(s => s.id === id))
      .filter(Boolean)
      .map(s => ({ s, pr: priceFor(s, fuel), km: stationKmAlong(s, coords, cumKm, step) }))
      .filter(x => x.pr?.range?.[0] != null)
      .sort((a, b) => a.pr.range[0] - b.pr.range[0])
      .slice(0, 5);
    routeRanks = new Map(priced.map((x, i) => [x.s.id, i + 1]));
    stationMarkers.forEach(m => m.remove()); // force redraw so rank badges appear
    stationMarkers.clear();
    renderStations();

    const rr = document.getElementById("routeResults");
    if (rr) {
      if (priced.length) {
        const deltaHtml = id => {
          const s = stations.find(st => st.id === id);
          if (!s) return "";
          const d = areaDelta(s.area, fuel);
          if (d == null || Math.abs(d) < 0.005) return "";
          return `<span class="rp-delta" style="color:${d < 0 ? "var(--green)" : "var(--red)"}">${d < 0 ? "▼" : "▲"}₱${Math.abs(d).toFixed(2)}</span>`;
        };
        const stationRows = priced.map(({ s, pr }, i) => {
          const st = brandStyle(s.brand);
          const area = pr.area ? pr.area.city : (s.town || "");
          return `<div class="rp-ritem" data-id="${esc(s.id)}">` +
            `<div class="rp-rank${i === 0 ? " top" : ""}">${i + 1}</div>` +
            `<div class="rp-rbrand" style="background:${st.bg}">${logoHtml(st, 16)}</div>` +
            `<div class="rp-rinfo">` +
              `<div class="rp-rname">${esc(s.name)}</div>` +
              `<div class="rp-rsub">${esc(area)}</div>` +
            `</div>` +
            `<div class="rp-rprice">${fmt(pr.range[0])}${deltaHtml(s.id)}</div>` +
          `</div>`;
        }).join("");

        // Collapsed by default so the route stays visible. The AI tip (one line)
        // shows immediately; the full ranked list sits behind a toggle and the
        // map markers carry the matching ①②③ badges.
        rr.innerHTML =
          `<div class="rp-tip" id="rpTip" style="display:none"></div>` +
          `<button class="rp-toggle" id="rpToggle" aria-expanded="false">` +
            `<span>Cheapest along route · ${esc(fuelLabel())}</span>` +
            `<span class="rp-caret">▾</span>` +
          `</button>` +
          `<div class="rp-list" id="rpList" style="display:none">${stationRows}</div>`;
        rr.style.display = "";
        const rpToggle = document.getElementById("rpToggle");
        const rpList = document.getElementById("rpList");
        rpToggle.onclick = () => {
          const open = rpList.style.display !== "none";
          rpList.style.display = open ? "none" : "";
          rpToggle.setAttribute("aria-expanded", String(!open));
          rpToggle.querySelector(".rp-caret").textContent = open ? "▾" : "▴";
        };
        rr.querySelectorAll(".rp-ritem").forEach(el => {
          el.addEventListener("click", () => {
            const st = stations.find(s => s.id === el.dataset.id);
            if (st) openSheet(st);
          });
        });

        /* async AI recommendation — show when ready */
        fetch("/api/ai/route-tip", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fuel: fuelLabel(),
            totalKm,
            stations: priced.map(({ s, pr, km }) => ({
              name: s.name, brand: s.brand, price: pr.range[0], km,
            })),
          }),
        }).then(r => r.json()).then(({ tip, station }) => {
          const tipEl = document.getElementById("rpTip");
          if (!tipEl || !tip) return;
          const rec = priced.find(({ s }) =>
            station && s.name.toLowerCase().includes(station.toLowerCase()));
          tipEl.innerHTML =
            `<span class="rp-tip-ic">💡</span>${esc(tip)}`;
          if (rec) {
            const id = rec.s.id;
            tipEl.style.cursor = "pointer";
            tipEl.addEventListener("click", () => {
              const st = stations.find(s => s.id === id);
              if (st) openSheet(st);
            });
          }
          tipEl.style.display = "flex";
        }).catch(() => {});
      } else {
        rr.style.display = "none";
      }
    }

    toast(`${ids.size} stations along the route`);
  } catch (e) {
    toast("Routing failed — try again");
  }
}
document.getElementById("routeGo").onclick = runRoute;

/* pick the destination directly on the map (no name/address needed) */
let pickingDest = false;
document.getElementById("routePick").onclick = () => {
  pickingDest = true;
  map.getCanvas().style.cursor = "crosshair";
  toast("Tap the map to set your destination");
};
map.on("click", e => {
  if (!pickingDest) return;
  pickingDest = false;
  map.getCanvas().style.cursor = "";
  const { lng, lat } = e.lngLat;
  document.getElementById("routeTo").value = `Dropped pin (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
  safeTrack("route_pick_on_map");
  runRouteTo([lng, lat], "Dropped pin");
});
document.getElementById("routeTo").addEventListener("keydown", e => {
  if (e.key === "Enter") { hideRouteSuggest(); runRoute(); }
});

/* ---------- destination autocomplete (Photon: strong on POIs, buildings,
   resorts, barangays) — mirrors the main search box, scoped to the route panel.
   Picking a suggestion routes straight to that exact coordinate. */
const routeToInput = document.getElementById("routeTo");
const routeSuggest = document.getElementById("routeSuggest");
let routeSuggestTimer = null;

function hideRouteSuggest() {
  if (routeSuggest) { routeSuggest.style.display = "none"; routeSuggest.innerHTML = ""; }
}

routeToInput.addEventListener("input", () => {
  clearTimeout(routeSuggestTimer);
  const q = routeToInput.value.trim();
  // skip while empty/too short, or when the field holds a dropped-pin label
  if (q.length < 2 || q.startsWith("Dropped pin")) { hideRouteSuggest(); return; }
  routeSuggestTimer = setTimeout(async () => {
    try {
      const c = map.getCenter();
      const r = await fetch(
        `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6` +
        `&lat=${c.lat}&lon=${c.lng}&lang=en`);
      const data = await r.json();
      const feats = (data.features || []).filter(f =>
        (f.properties?.countrycode || "").toUpperCase() === "PH");
      routeSuggest.innerHTML = "";
      if (!feats.length) { hideRouteSuggest(); return; }
      for (const f of feats) {
        const p = f.properties || {};
        const name = p.name || p.street || p.city || q;
        const sub = [p.street && p.street !== name ? p.street : null, p.city, p.state]
          .filter(Boolean).join(", ");
        const el = document.createElement("div");
        el.className = "ritem";
        el.innerHTML = `<div>${esc(name)}</div>` + (sub ? `<div class="sub">${esc(sub)}</div>` : "");
        el.onclick = () => {
          routeToInput.value = name;
          hideRouteSuggest();
          safeTrack("route_suggest_select");
          runRouteTo(f.geometry.coordinates, name); // [lng, lat]
        };
        routeSuggest.appendChild(el);
      }
      routeSuggest.style.display = "";
    } catch (e) { hideRouteSuggest(); }
  }, 350);
});
document.addEventListener("click", e => {
  if (!e.target.closest("#routePanel")) hideRouteSuggest();
});

  // debug/test handle: exposes closure state without leaking globals in use
  window.__fw = () => ({ map, renderStations, checkAlerts, openSheet, locateTo,
                         get stations() { return stations; },
                         get prices() { return prices; },
                         get selectedId() { return selectedId; } });
}
