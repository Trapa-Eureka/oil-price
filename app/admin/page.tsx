"use client";
import { useState, useEffect, useCallback } from "react";

interface ReportRow {
  id: number;
  station: string;
  fuel: string;
  price: number;
  photo_url: string | null;
  status: string | null;
  created_at: string;
}

interface StatsData {
  totalViews: number;
  uniqueVisitors: number;
  week7Views: number;
  week7Unique: number;
  hasTimestamp: boolean;
  byDevice: Record<string, number>;
  byBrowser: Record<string, number>;
  topCities: { city: string; count: number }[];
  daily: { date: string; count: number }[];
}

export default function AdminPage() {
  const [authed, setAuthed] = useState<boolean | null>(null); // null = checking
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [tab, setTab] = useState<"reports" | "stats">("reports");

  // Reports state
  const [reports, setReports] = useState<ReportRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(false);
  const [actionId, setActionId] = useState<number | null>(null);
  const [migrationSql, setMigrationSql] = useState("");

  // Stats state
  const [stats, setStats] = useState<StatsData | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState("");

  const LIMIT = 50;

  // Restore session from cookie on mount
  useEffect(() => {
    fetch("/api/admin/verify")
      .then((r) => setAuthed(r.ok))
      .catch(() => setAuthed(false));
  }, []);

  const fetchReports = useCallback(async (p: number) => {
    setLoading(true);
    const res = await fetch(`/api/admin/reports?page=${p}`);
    if (res.status === 401) { setAuthed(false); return; }
    const data = await res.json();
    setReports(data.reports ?? []);
    setTotal(data.total ?? 0);
    setLoading(false);
  }, []);

  const fetchStats = useCallback(async () => {
    setStatsLoading(true);
    setStatsError("");
    const res = await fetch("/api/admin/stats");
    if (res.status === 401) { setAuthed(false); return; }
    if (!res.ok) {
      const d = await res.json();
      setStatsError(d.error || "Failed to load stats");
      setStatsLoading(false);
      return;
    }
    setStats(await res.json());
    setStatsLoading(false);
  }, []);

  useEffect(() => {
    if (authed !== true) return;
    if (tab === "reports") fetchReports(page);
    else fetchStats();
  }, [authed, tab, page, fetchReports, fetchStats]);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (res.ok) { setAuthed(true); setLoginError(""); }
    else setLoginError("Incorrect password.");
  }

  async function approveReport(id: number) {
    setActionId(id);
    setMigrationSql("");
    const res = await fetch("/api/admin/reports", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action: "approve" }),
    });
    if (res.ok) {
      setReports((r) => r.map((x) => x.id === id ? { ...x, status: "approved" } : x));
    } else if (res.status === 422) {
      const d = await res.json();
      if (d.error === "migration_required") setMigrationSql(d.sql);
    }
    setActionId(null);
  }

  async function rejectReport(id: number) {
    if (!confirm(`Reject and delete report #${id}?`)) return;
    setActionId(id);
    await fetch("/api/admin/reports", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action: "reject" }),
    });
    setReports((r) => r.filter((x) => x.id !== id));
    setTotal((t) => t - 1);
    setActionId(null);
  }

  if (authed === null) {
    return <div style={s.loginWrap}><p style={{ color: "#9ca3af", fontSize: 14 }}>Checking session…</p></div>;
  }

  if (authed === false) {
    return (
      <div style={s.loginWrap}>
        <form onSubmit={login} style={s.loginBox}>
          <h2 style={s.title}>Admin Login</h2>
          <input type="password" placeholder="Password" value={password}
            onChange={(e) => setPassword(e.target.value)} style={s.input} autoFocus />
          {loginError && <p style={s.error}>{loginError}</p>}
          <button type="submit" style={s.btn}>Log in</button>
        </form>
      </div>
    );
  }

  const totalPages = Math.ceil(total / LIMIT);

  return (
    <div style={s.wrap}>
      {/* header */}
      <div style={s.header}>
        <h1 style={s.title}>PH Fuel Watch Admin</h1>
        <button onClick={async () => { await fetch("/api/admin/logout", { method: "POST" }); setAuthed(false); }}
          style={s.logoutBtn}>Log out</button>
      </div>

      {/* tabs */}
      <div style={s.tabBar}>
        <button style={{ ...s.tabBtn, ...(tab === "reports" ? s.tabActive : {}) }}
          onClick={() => setTab("reports")}>Reports {tab === "reports" && total > 0 ? `(${total})` : ""}</button>
        <button style={{ ...s.tabBtn, ...(tab === "stats" ? s.tabActive : {}) }}
          onClick={() => setTab("stats")}>Visitor Stats</button>
      </div>

      {/* ── Reports tab ── */}
      {tab === "reports" && (
        loading ? <p style={s.loading}>Loading…</p> : (
          <>
            {migrationSql && (
              <div style={s.migrationBanner}>
                <strong>DB migration required to use Approve.</strong>
                <span> Run this SQL in Supabase → SQL Editor:</span>
                <code style={s.migrationCode}>{migrationSql}</code>
                <button onClick={() => setMigrationSql("")} style={s.migrationClose}>✕</button>
              </div>
            )}
            <div style={s.tableWrap}>
              <table style={s.table}>
                <thead>
                  <tr>
                    {["ID", "Station", "Fuel", "Price", "Photo", "Status", "Time", ""].map((h) => (
                      <th key={h} style={s.th}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {reports.map((r) => (
                    <tr key={r.id} style={{ ...s.tr, ...(r.status === "approved" ? s.trApproved : {}) }}>
                      <td style={s.td}>{r.id}</td>
                      <td style={{ ...s.td, fontFamily: "monospace", fontSize: 12 }}>{r.station}</td>
                      <td style={s.td}>{r.fuel}</td>
                      <td style={{ ...s.td, fontWeight: 600 }}>₱{r.price.toFixed(2)}</td>
                      <td style={s.td}>
                        {r.photo_url ? (
                          <a href={r.photo_url} target="_blank" rel="noreferrer">
                            <img src={r.photo_url} alt="" style={s.thumb} />
                          </a>
                        ) : <span style={s.noPhoto}>—</span>}
                      </td>
                      <td style={s.td}>
                        {r.status === "approved"
                          ? <span style={s.badgeApproved}>✓ Verified</span>
                          : <span style={s.badgePending}>Pending</span>}
                      </td>
                      <td style={{ ...s.td, fontSize: 12, color: "#888" }}>
                        {new Date(r.created_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}
                      </td>
                      <td style={{ ...s.td, display: "flex", gap: 6 }}>
                        {r.status !== "approved" && (
                          <button onClick={() => approveReport(r.id)} disabled={actionId === r.id}
                            style={s.approveBtn}>✓ Approve</button>
                        )}
                        <button onClick={() => rejectReport(r.id)} disabled={actionId === r.id}
                          style={s.rejectBtn}>✕ Reject</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {totalPages > 1 && (
              <div style={s.pagination}>
                <button onClick={() => setPage((p) => p - 1)} disabled={page === 0} style={s.pageBtn}>◀ Prev</button>
                <span style={s.pageInfo}>{page + 1} / {totalPages}</span>
                <button onClick={() => setPage((p) => p + 1)} disabled={page >= totalPages - 1} style={s.pageBtn}>Next ▶</button>
              </div>
            )}
          </>
        )
      )}

      {/* ── Stats tab ── */}
      {tab === "stats" && (
        statsLoading ? <p style={s.loading}>Loading stats…</p>
        : statsError ? <p style={{ ...s.loading, color: "#ef4444" }}>{statsError}</p>
        : stats ? <StatsPanel stats={stats} /> : null
      )}
    </div>
  );
}

function StatsPanel({ stats }: { stats: StatsData }) {
  const maxDaily = Math.max(...(stats.daily || []).map((d) => d.count), 1);
  const totalDevice = Object.values(stats.byDevice).reduce((a, b) => a + b, 0) || 1;
  const periodLabel = stats.hasTimestamp ? "30d" : "All-time";

  return (
    <div>
      {!stats.hasTimestamp && (
        <div style={s.migrationBanner}>
          <strong>Tip:</strong> Date-based stats will appear after the next visit is recorded.
          The <code style={{ background: "#fff8", padding: "1px 6px", borderRadius: 4 }}>created_at</code> column
          has been added to new visits going forward.
        </div>
      )}

      {/* summary cards */}
      <div style={s.cards}>
        <StatCard label={`Page Views (${periodLabel})`} value={stats.totalViews.toLocaleString()} />
        <StatCard label={`Unique Visitors (${periodLabel})`} value={stats.uniqueVisitors.toLocaleString()} />
        {stats.hasTimestamp && <StatCard label="Page Views (7d)" value={stats.week7Views.toLocaleString()} />}
        {stats.hasTimestamp && <StatCard label="Unique Visitors (7d)" value={stats.week7Unique.toLocaleString()} />}
      </div>

      <div style={s.row2}>
        {/* daily sparkline — only when timestamps exist */}
        {stats.hasTimestamp && stats.daily.length > 0 && (
          <div style={s.card}>
            <div style={s.cardTitle}>Daily Views — Last 14 Days</div>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 4, height: 80, marginTop: 12 }}>
              {stats.daily.map((d) => (
                <div key={d.date} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                  <div style={{
                    width: "100%", background: "#3b82f6", borderRadius: 3,
                    height: `${Math.max(4, Math.round((d.count / maxDaily) * 72))}px`,
                  }} title={`${d.date}: ${d.count}`} />
                  <span style={{ fontSize: 9, color: "#9ca3af", transform: "rotate(-45deg)", transformOrigin: "top", whiteSpace: "nowrap" }}>
                    {d.date.slice(5)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* device breakdown */}
        <div style={s.card}>
          <div style={s.cardTitle}>Device</div>
          {Object.entries(stats.byDevice).sort(([, a], [, b]) => b - a).map(([dev, cnt]) => (
            <div key={dev} style={{ marginTop: 10 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 4 }}>
                <span style={{ textTransform: "capitalize" }}>{dev}</span>
                <span style={{ fontWeight: 600 }}>{((cnt / totalDevice) * 100).toFixed(0)}% <span style={{ color: "#9ca3af", fontWeight: 400 }}>({cnt.toLocaleString()})</span></span>
              </div>
              <div style={{ height: 6, background: "#f3f4f6", borderRadius: 999 }}>
                <div style={{ height: "100%", width: `${(cnt / totalDevice) * 100}%`, background: "#3b82f6", borderRadius: 999 }} />
              </div>
            </div>
          ))}
        </div>

        {/* browser breakdown */}
        <div style={s.card}>
          <div style={s.cardTitle}>Browser</div>
          {Object.entries(stats.byBrowser).sort(([, a], [, b]) => b - a).slice(0, 6).map(([br, cnt]) => (
            <div key={br} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid #f3f4f6", fontSize: 13 }}>
              <span>{br}</span>
              <span style={{ fontWeight: 600 }}>{cnt.toLocaleString()}</span>
            </div>
          ))}
        </div>
      </div>

      {/* top cities */}
      <div style={{ ...s.card, marginTop: 16 }}>
        <div style={s.cardTitle}>Top Cities (30d)</div>
        <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 8, fontSize: 13 }}>
          <thead>
            <tr>
              <th style={{ ...s.th, width: 32 }}>#</th>
              <th style={s.th}>City</th>
              <th style={{ ...s.th, textAlign: "right" }}>Views</th>
            </tr>
          </thead>
          <tbody>
            {stats.topCities.map((c, i) => (
              <tr key={c.city} style={s.tr}>
                <td style={{ ...s.td, color: "#9ca3af" }}>{i + 1}</td>
                <td style={s.td}>{c.city}</td>
                <td style={{ ...s.td, textAlign: "right", fontWeight: 600 }}>{c.count.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div style={s.card}>
      <div style={{ fontSize: 12, color: "#6b7280", marginBottom: 6 }}>{label}</div>
      <div style={{ fontSize: 28, fontWeight: 800, color: "#111827", letterSpacing: "-0.5px" }}>{value}</div>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  loginWrap: { minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#f3f4f6" },
  loginBox: { background: "#fff", borderRadius: 12, padding: "2rem", display: "flex", flexDirection: "column", gap: "1rem", minWidth: 280, boxShadow: "0 4px 24px #0001" },
  wrap: { minHeight: "100vh", background: "#f3f4f6", color: "#111827", padding: "2rem", fontFamily: "system-ui, sans-serif" },
  header: { display: "flex", alignItems: "baseline", gap: "1rem", marginBottom: "1.5rem" },
  title: { fontSize: "1.4rem", fontWeight: 700, color: "#111827", margin: 0 },
  loading: { color: "#6b7280", textAlign: "center", marginTop: "4rem" },
  tabBar: { display: "flex", gap: 8, marginBottom: "1.5rem", borderBottom: "2px solid #e5e7eb", paddingBottom: 0 },
  tabBtn: { padding: "8px 18px", border: "none", background: "none", cursor: "pointer", fontSize: 14, fontWeight: 600, color: "#6b7280", borderBottom: "2px solid transparent", marginBottom: -2 },
  tabActive: { color: "#111827", borderBottom: "2px solid #111827" },
  tableWrap: { overflowX: "auto", background: "#fff", borderRadius: 10, boxShadow: "0 1px 4px #0001" },
  table: { width: "100%", borderCollapse: "collapse", fontSize: 14 },
  th: { textAlign: "left", padding: "0.6rem 0.8rem", borderBottom: "1px solid #e5e7eb", color: "#6b7280", fontWeight: 600, whiteSpace: "nowrap" },
  tr: { borderBottom: "1px solid #f3f4f6" },
  trApproved: { background: "#f0fdf4" },
  td: { padding: "0.55rem 0.8rem", verticalAlign: "middle" },
  thumb: { width: 48, height: 36, objectFit: "cover", borderRadius: 4 },
  noPhoto: { color: "#d1d5db" },
  badgeApproved: { background: "#dcfce7", color: "#16a34a", borderRadius: 999, padding: "2px 8px", fontSize: 12, fontWeight: 600 },
  badgePending: { background: "#f3f4f6", color: "#9ca3af", borderRadius: 999, padding: "2px 8px", fontSize: 12 },
  approveBtn: { background: "#22c55e", color: "#fff", border: "none", borderRadius: 6, padding: "0.3rem 0.7rem", cursor: "pointer", fontSize: 12, fontWeight: 600, whiteSpace: "nowrap" },
  rejectBtn: { background: "#ef4444", color: "#fff", border: "none", borderRadius: 6, padding: "0.3rem 0.7rem", cursor: "pointer", fontSize: 12, whiteSpace: "nowrap" },
  migrationBanner: { background: "#fefce8", border: "1px solid #fde047", borderRadius: 8, padding: "12px 16px", marginBottom: 16, fontSize: 13, color: "#713f12", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" as const },
  migrationCode: { background: "#fff", border: "1px solid #fde047", borderRadius: 4, padding: "4px 10px", fontFamily: "monospace", fontSize: 12, color: "#111827", flex: 1, minWidth: 200 },
  migrationClose: { marginLeft: "auto", background: "none", border: "none", cursor: "pointer", color: "#92400e", fontSize: 16, lineHeight: 1 },
  input: { padding: "0.6rem 0.8rem", borderRadius: 8, border: "1px solid #d1d5db", background: "#f9fafb", color: "#111827", fontSize: 15, outline: "none" },
  btn: { padding: "0.65rem", borderRadius: 8, border: "none", background: "#3b82f6", color: "#fff", fontWeight: 600, fontSize: 15, cursor: "pointer" },
  error: { color: "#ef4444", fontSize: 13, margin: 0 },
  pagination: { display: "flex", alignItems: "center", gap: "1rem", justifyContent: "center", marginTop: "1.5rem" },
  pageBtn: { padding: "0.4rem 1rem", borderRadius: 8, border: "1px solid #d1d5db", background: "#fff", color: "#374151", cursor: "pointer", fontSize: 14 },
  pageInfo: { color: "#6b7280", fontSize: 14 },
  logoutBtn: { marginLeft: "auto", padding: "0.35rem 0.9rem", borderRadius: 8, border: "1px solid #d1d5db", background: "transparent", color: "#6b7280", cursor: "pointer", fontSize: 13 },
  cards: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12, marginBottom: 16 },
  row2: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 },
  card: { background: "#fff", borderRadius: 10, padding: "1rem 1.2rem", boxShadow: "0 1px 4px #0001" },
  cardTitle: { fontSize: 12, fontWeight: 700, color: "#6b7280", textTransform: "uppercase", letterSpacing: "0.05em" },
};
