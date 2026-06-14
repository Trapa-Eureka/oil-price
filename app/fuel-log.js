import { createClient } from "@supabase/supabase-js";

const esc = s => String(s ?? "").replace(/[&<>"']/g,
  c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $ = id => document.getElementById(id);
const fmtP = n => `₱${Number(n).toFixed(2)}`;

let supa = null;
let currentUser = null;
let _pStation = null; // station pending auth before log
let _pFuel = null;

function client() {
  if (!supa) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) return null;
    supa = createClient(url, key);
  }
  return supa;
}

function setMyBtn(show) {
  const b = $("myBtn");
  if (b) b.style.display = show ? "" : "none";
}

function toast(msg) {
  const t = $("toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._ft);
  t._ft = setTimeout(() => t.classList.remove("show"), 3000);
}

// ── Password strength ───────────────────────────────────────
function pwStrength(pw) {
  if (!pw) return null;
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[A-Z]/.test(pw)) score++;
  if (/[a-z]/.test(pw)) score++;
  if (/[0-9]/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  if (score <= 2) return { label: "Too weak", color: "#ef4444", pct: 25 };
  if (score === 3) return { label: "Fair",     color: "#f97316", pct: 50 };
  if (score === 4) return { label: "Good",     color: "#eab308", pct: 75 };
  return              { label: "Strong",    color: "#22c55e", pct: 100 };
}

function updatePwStrength(pw) {
  const fill = $("pwFill"); const lbl = $("pwLabel"); const wrap = $("pwStrength");
  if (!fill) return;
  if (!pw) { wrap.style.display = "none"; return; }
  const st = pwStrength(pw);
  wrap.style.display = "flex";
  fill.style.width = st.pct + "%";
  fill.style.background = st.color;
  lbl.textContent = st.label;
  lbl.style.color = st.color;
}

// ── Auth modal ──────────────────────────────────────────────
function openAuth(tab = "signup") {
  $("authModal").style.display = "flex";
  switchTab(tab);
}

function closeAuth() {
  $("authModal").style.display = "none";
  $("authErr").textContent = "";
  ["suName","suEmail","suPassword","suConfirm","siEmail","siPassword","otpCode"]
    .forEach(id => { const el = $(id); if (el) el.value = ""; });
  updatePwStrength("");
  $("authVerify").style.display = "none";
  $("authSignup").style.display = "flex";
}

function switchTab(tab) {
  const isSignup = tab === "signup";
  $("authTab-signup").classList.toggle("active", isSignup);
  $("authTab-signin").classList.toggle("active", !isSignup);
  $("authSignup").style.display = isSignup ? "flex" : "none";
  $("authSignin").style.display = isSignup ? "none" : "flex";
  $("authVerify").style.display = "none";
  $("authErr").textContent = "";
}

async function doSignup() {
  const s = client(); if (!s) return;
  const name = $("suName").value.trim();
  const email = $("suEmail").value.trim();
  const pw = $("suPassword").value;
  const confirm = $("suConfirm").value;
  if (!name || !email || !pw || !confirm) { $("authErr").textContent = "Please fill in all fields."; return; }
  if (pw.length < 8) { $("authErr").textContent = "Password must be at least 8 characters."; return; }
  const st = pwStrength(pw);
  if (st.pct <= 25) { $("authErr").textContent = "Password is too weak — add uppercase, numbers or special characters."; return; }
  if (pw !== confirm) { $("authErr").textContent = "Passwords do not match."; return; }
  const btn = $("suSubmit"); btn.disabled = true;
  $("authErr").textContent = "";
  try {
    const { error } = await s.auth.signUp({
      email, password: pw,
      options: { data: { name } },
    });
    if (error) throw error;
    $("authSignup").style.display = "none";
    $("authVerify").style.display = "flex";
    $("verifyEmail").textContent = email;
  } catch (e) { $("authErr").textContent = e.message; }
  btn.disabled = false;
}

async function doVerify() {
  const s = client(); if (!s) return;
  const email = $("suEmail").value.trim();
  const token = $("otpCode").value.trim().replace(/\D/g, "");
  if (token.length !== 6) { $("authErr").textContent = "Enter the 6-digit code from your email."; return; }
  const btn = $("otpSubmit"); btn.disabled = true;
  $("authErr").textContent = "";
  try {
    const { data, error } = await s.auth.verifyOtp({ email, token, type: "signup" });
    if (error) throw error;
    currentUser = data.user;
    closeAuth();
    setMyBtn(true);
    if (_pStation) { openLog(_pStation, _pFuel); _pStation = _pFuel = null; }
  } catch (e) { $("authErr").textContent = e.message; }
  btn.disabled = false;
}

async function doSignin() {
  const s = client(); if (!s) return;
  const email = $("siEmail").value.trim();
  const pw = $("siPassword").value;
  if (!email || !pw) { $("authErr").textContent = "Enter your email and password."; return; }
  const btn = $("siSubmit"); btn.disabled = true;
  $("authErr").textContent = "";
  try {
    const { data, error } = await s.auth.signInWithPassword({ email, password: pw });
    if (error) throw error;
    currentUser = data.user;
    closeAuth();
    setMyBtn(true);
    if (_pStation) { openLog(_pStation, _pFuel); _pStation = _pFuel = null; }
  } catch (e) { $("authErr").textContent = e.message; }
  btn.disabled = false;
}

// ── Fuel Log modal ──────────────────────────────────────────
function openLog(station, fuelKey) {
  $("logDate").value = new Date().toISOString().slice(0, 10);
  $("logPrice").value = "";
  $("logLiters").value = "";
  $("logOdo").value = "";
  $("logErr").textContent = "";
  $("logStId").value = station.id;
  $("logStBrand").value = station.brand || "";
  $("logStCity").value = station.town || "";
  $("logStLat").value = station.lat || "";
  $("logStLon").value = station.lon || "";
  $("logFuelKey").value = fuelKey;
  $("logStLabel").textContent = station.name;
  $("logModal").style.display = "flex";
}

function closeLog() { $("logModal").style.display = "none"; }

async function doLog() {
  const s = client(); if (!s || !currentUser) return;
  const date = $("logDate").value;
  const price = parseFloat($("logPrice").value);
  const liters = parseFloat($("logLiters").value) || null;
  const odometer = parseInt($("logOdo").value) || null;
  if (!date || isNaN(price) || price <= 0) {
    $("logErr").textContent = "Date and price per liter are required."; return;
  }
  const btn = $("logOk"); btn.disabled = true;
  try {
    const { error } = await s.from("fuel_logs").insert({
      user_id: currentUser.id,
      station_id: $("logStId").value,
      station_name: $("logStLabel").textContent,
      station_brand: $("logStBrand").value || null,
      station_city: $("logStCity").value || null,
      station_lat: parseFloat($("logStLat").value) || null,
      station_lon: parseFloat($("logStLon").value) || null,
      fuel_key: $("logFuelKey").value,
      fuel_date: date,
      price_per_liter: price,
      liters,
      total_cost: liters ? Math.round(price * liters * 100) / 100 : null,
      odometer,
    });
    if (error) throw error;
    closeLog();
    toast("Fuel log saved!");
  } catch (e) { $("logErr").textContent = e.message; }
  btn.disabled = false;
}

// ── My panel ────────────────────────────────────────────────
async function openMy() {
  const panel = $("myPanel");
  panel.classList.add("open");
  const s = client(); if (!s || !currentUser) return;
  const name = currentUser.user_metadata?.name || currentUser.email?.split("@")[0] || "User";
  $("myName").textContent = name;
  $("myEmail").textContent = currentUser.email || "";
  $("myContent").innerHTML = `<div class="my-loading">Loading…</div>`;
  const { data: logs = [], error } = await s
    .from("fuel_logs").select("*").eq("user_id", currentUser.id)
    .order("fuel_date", { ascending: false });
  if (error) { $("myContent").innerHTML = `<div class="my-empty">${esc(error.message)}</div>`; return; }
  renderMy(logs);
}

function closeMy() { $("myPanel").classList.remove("open"); }

function renderMy(logs) {
  const totalFills = logs.length;
  const totalSpent = logs.reduce((s, l) => s + (l.total_cost || 0), 0);
  const avgPrice = totalFills ? logs.reduce((s, l) => s + l.price_per_liter, 0) / totalFills : 0;
  const withOdo = [...logs].filter(l => l.odometer && l.liters).reverse();
  const effs = [];
  for (let i = 1; i < withOdo.length; i++) {
    const d = withOdo[i].odometer - withOdo[i - 1].odometer;
    if (d > 0) effs.push(d / withOdo[i].liters);
  }
  const avgEff = effs.length ? effs.reduce((a, b) => a + b, 0) / effs.length : null;

  const stMap = new Map();
  for (const l of logs) {
    if (!stMap.has(l.station_id))
      stMap.set(l.station_id, { name: l.station_name, city: l.station_city, count: 0, spent: 0 });
    const r = stMap.get(l.station_id);
    r.count++; r.spent += l.total_cost || 0;
  }

  let html = `<div class="my-stats">
    <div class="my-stat"><b>${totalFills}</b><span>Fill-ups</span></div>
    <div class="my-stat"><b>${avgPrice > 0 ? fmtP(avgPrice) : "—"}</b><span>Avg ₱/L</span></div>
    <div class="my-stat"><b>${totalSpent > 0 ? fmtP(totalSpent) : "—"}</b><span>Total spent</span></div>
    <div class="my-stat"><b>${avgEff ? avgEff.toFixed(1) + " km/L" : "—"}</b><span>Fuel efficiency</span></div>
  </div>`;

  if (!logs.length) {
    html += `<div class="my-empty">No fuel logs yet.<br>Tap <b>Log</b> on any station to start.</div>`;
  } else {
    html += `<div class="my-sec">Recent fill-ups</div><div class="my-logs">`;
    for (const l of logs.slice(0, 30)) {
      html += `<div class="my-log-row">
        <div class="my-log-info">
          <div class="my-log-nm">${esc(l.station_name)}</div>
          <div class="my-log-sub">${esc(l.fuel_key)} · ${l.fuel_date}${l.liters ? ` · ${l.liters}L` : ""}</div>
        </div>
        <div class="my-log-p">${fmtP(l.price_per_liter)}<small>/L</small></div>
      </div>`;
    }
    html += `</div>`;
    if (stMap.size) {
      html += `<div class="my-sec">Stations visited</div><div class="my-stns">`;
      for (const [, st] of stMap) {
        html += `<div class="my-stn-row">
          <div>
            <div class="my-log-nm">${esc(st.name)}</div>
            <div class="my-log-sub">${esc(st.city || "")} · ${st.count} fill-up${st.count > 1 ? "s" : ""}${st.spent > 0 ? ` · ${fmtP(st.spent)}` : ""}</div>
          </div>
        </div>`;
      }
      html += `</div>`;
    }
  }
  $("myContent").innerHTML = html;
}

async function doLogout() {
  const s = client(); if (!s) return;
  await s.auth.signOut();
  currentUser = null;
  setMyBtn(false);
  closeMy();
  toast("Logged out");
}

// ── Init ────────────────────────────────────────────────────
export function initFuelAuth() {
  if (window.__flInit) return;
  window.__flInit = true;

  const s = client();
  if (!s) return; // env vars not set yet

  s.auth.getSession().then(({ data: { session } }) => {
    if (session?.user) { currentUser = session.user; setMyBtn(true); }
  });
  s.auth.onAuthStateChange((_, session) => {
    currentUser = session?.user || null;
    setMyBtn(!!currentUser);
  });

  // auth modal
  $("authTab-signup")?.addEventListener("click", () => switchTab("signup"));
  $("authTab-signin")?.addEventListener("click", () => switchTab("signin"));
  $("authClose")?.addEventListener("click", closeAuth);
  $("authModal")?.addEventListener("click", e => { if (e.target === $("authModal")) closeAuth(); });
  $("suSubmit")?.addEventListener("click", doSignup);
  $("otpSubmit")?.addEventListener("click", doVerify);
  $("siSubmit")?.addEventListener("click", doSignin);
  $("suPassword")?.addEventListener("input", e => updatePwStrength(e.target.value));
  $("suPassword")?.addEventListener("keydown", e => { if (e.key === "Enter") $("suConfirm")?.focus(); });
  $("suConfirm")?.addEventListener("keydown", e => { if (e.key === "Enter") doSignup(); });
  $("siPassword")?.addEventListener("keydown", e => { if (e.key === "Enter") doSignin(); });
  $("otpCode")?.addEventListener("keydown", e => { if (e.key === "Enter") doVerify(); });

  // fuel log modal
  $("logClose")?.addEventListener("click", closeLog);
  $("logModal")?.addEventListener("click", e => { if (e.target === $("logModal")) closeLog(); });
  $("logOk")?.addEventListener("click", doLog);
  $("logCancel")?.addEventListener("click", closeLog);

  // my panel (closed by dragging the header down or tapping the map — see
  // attachPanelDrag/closeOpenPanels in map-logic.js, matching the station sheet)
  $("myBtn")?.addEventListener("click", openMy);
  $("myLogout")?.addEventListener("click", doLogout);

  // global hook for map-logic.js openSheet()
  window.__openFuelLog = (station, fuelKey) => {
    _pStation = station;
    _pFuel = fuelKey;
    if (!currentUser) openAuth("signup");
    else { _pStation = _pFuel = null; openLog(station, fuelKey); }
  };
}
