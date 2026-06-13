"use client";
import { useState, useEffect, useCallback } from "react";

interface ReportRow {
  id: number;
  station: string;
  fuel: string;
  price: number;
  photo_url: string | null;
  created_at: string;
}

export default function AdminPage() {
  const [authed, setAuthed] = useState(false);
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");

  const [reports, setReports] = useState<ReportRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(false);
  const [deleteId, setDeleteId] = useState<number | null>(null);

  const LIMIT = 50;

  const fetchReports = useCallback(async (p: number) => {
    setLoading(true);
    const res = await fetch(`/api/admin/reports?page=${p}`);
    if (res.status === 401) { setAuthed(false); return; }
    const data = await res.json();
    setReports(data.reports ?? []);
    setTotal(data.total ?? 0);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (authed) fetchReports(page);
  }, [authed, page, fetchReports]);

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

  async function deleteReport(id: number) {
    if (!confirm(`Delete report #${id}?`)) return;
    setDeleteId(id);
    await fetch(`/api/admin/reports?id=${id}`, { method: "DELETE" });
    setReports((r) => r.filter((x) => x.id !== id));
    setTotal((t) => t - 1);
    setDeleteId(null);
  }

  if (!authed) {
    return (
      <div style={styles.loginWrap}>
        <form onSubmit={login} style={styles.loginBox}>
          <h2 style={styles.title}>Admin Login</h2>
          <input
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            style={styles.input}
            autoFocus
          />
          {loginError && <p style={styles.error}>{loginError}</p>}
          <button type="submit" style={styles.btn}>Log in</button>
        </form>
      </div>
    );
  }

  const totalPages = Math.ceil(total / LIMIT);

  return (
    <div style={styles.wrap}>
      <div style={styles.header}>
        <h1 style={styles.title}>Reports</h1>
        <span style={styles.count}>{total.toLocaleString()} total</span>
        <button
          onClick={async () => {
            await fetch("/api/admin/logout", { method: "POST" });
            setAuthed(false);
          }}
          style={styles.logoutBtn}
        >
          Log out
        </button>
      </div>

      {loading ? (
        <p style={styles.loading}>Loading…</p>
      ) : (
        <div style={styles.tableWrap}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>ID</th>
                <th style={styles.th}>Station</th>
                <th style={styles.th}>Fuel</th>
                <th style={styles.th}>Price</th>
                <th style={styles.th}>Photo</th>
                <th style={styles.th}>Time</th>
                <th style={styles.th}></th>
              </tr>
            </thead>
            <tbody>
              {reports.map((r) => (
                <tr key={r.id} style={styles.tr}>
                  <td style={styles.td}>{r.id}</td>
                  <td style={{ ...styles.td, fontFamily: "monospace", fontSize: 12 }}>{r.station}</td>
                  <td style={styles.td}>{r.fuel}</td>
                  <td style={{ ...styles.td, fontWeight: 600 }}>₱{r.price.toFixed(2)}</td>
                  <td style={styles.td}>
                    {r.photo_url ? (
                      <a href={r.photo_url} target="_blank" rel="noreferrer">
                        <img src={r.photo_url} alt="" style={styles.thumb} />
                      </a>
                    ) : (
                      <span style={styles.noPhoto}>—</span>
                    )}
                  </td>
                  <td style={{ ...styles.td, fontSize: 12, color: "#888" }}>
                    {new Date(r.created_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}
                  </td>
                  <td style={styles.td}>
                    <button
                      onClick={() => deleteReport(r.id)}
                      disabled={deleteId === r.id}
                      style={styles.delBtn}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <div style={styles.pagination}>
          <button onClick={() => setPage((p) => p - 1)} disabled={page === 0} style={styles.pageBtn}>
            ◀ Prev
          </button>
          <span style={styles.pageInfo}>{page + 1} / {totalPages}</span>
          <button onClick={() => setPage((p) => p + 1)} disabled={page >= totalPages - 1} style={styles.pageBtn}>
            Next ▶
          </button>
        </div>
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  loginWrap: {
    minHeight: "100vh", display: "flex", alignItems: "center",
    justifyContent: "center", background: "#f3f4f6",
  },
  loginBox: {
    background: "#fff", borderRadius: 12, padding: "2rem",
    display: "flex", flexDirection: "column", gap: "1rem",
    minWidth: 280, boxShadow: "0 4px 24px #0001",
  },
  wrap: {
    minHeight: "100vh", background: "#f3f4f6", color: "#111827",
    padding: "2rem", fontFamily: "system-ui, sans-serif",
  },
  header: {
    display: "flex", alignItems: "baseline", gap: "1rem", marginBottom: "1.5rem",
  },
  title: { fontSize: "1.4rem", fontWeight: 700, color: "#111827", margin: 0 },
  count: { fontSize: "0.9rem", color: "#6b7280" },
  loading: { color: "#6b7280", textAlign: "center", marginTop: "4rem" },
  tableWrap: { overflowX: "auto", background: "#fff", borderRadius: 10, boxShadow: "0 1px 4px #0001" },
  table: { width: "100%", borderCollapse: "collapse", fontSize: 14 },
  th: {
    textAlign: "left", padding: "0.6rem 0.8rem",
    borderBottom: "1px solid #e5e7eb", color: "#6b7280", fontWeight: 600,
    whiteSpace: "nowrap",
  },
  tr: { borderBottom: "1px solid #f3f4f6" },
  td: { padding: "0.55rem 0.8rem", verticalAlign: "middle" },
  thumb: { width: 48, height: 36, objectFit: "cover", borderRadius: 4 },
  noPhoto: { color: "#d1d5db" },
  delBtn: {
    background: "#ef4444", color: "#fff", border: "none",
    borderRadius: 6, padding: "0.3rem 0.7rem", cursor: "pointer",
    fontSize: 13,
  },
  input: {
    padding: "0.6rem 0.8rem", borderRadius: 8,
    border: "1px solid #d1d5db", background: "#f9fafb",
    color: "#111827", fontSize: 15, outline: "none",
  },
  btn: {
    padding: "0.65rem", borderRadius: 8, border: "none",
    background: "#3b82f6", color: "#fff", fontWeight: 600,
    fontSize: 15, cursor: "pointer",
  },
  error: { color: "#ef4444", fontSize: 13, margin: 0 },
  pagination: {
    display: "flex", alignItems: "center", gap: "1rem",
    justifyContent: "center", marginTop: "1.5rem",
  },
  pageBtn: {
    padding: "0.4rem 1rem", borderRadius: 8, border: "1px solid #d1d5db",
    background: "#fff", color: "#374151", cursor: "pointer", fontSize: 14,
  },
  pageInfo: { color: "#6b7280", fontSize: 14 },
  logoutBtn: {
    marginLeft: "auto", padding: "0.35rem 0.9rem", borderRadius: 8,
    border: "1px solid #d1d5db", background: "transparent",
    color: "#6b7280", cursor: "pointer", fontSize: 13,
  },
};
