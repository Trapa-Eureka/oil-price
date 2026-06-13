// In-memory rate limiter — per-process (serverless: per cold-start instance).
// Effective against scripted abuse; large-scale distributed attacks belong
// at the Vercel WAF / firewall layer.
const store = new Map<string, number[]>();
const PRUNE_AT = 5_000; // prune when store grows beyond this

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): boolean {
  const now = Date.now();
  const hits = (store.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) return false;
  hits.push(now);
  store.set(key, hits);
  if (store.size > PRUNE_AT) {
    for (const [k, ts] of store) {
      if (ts.every((t) => now - t >= windowMs)) store.delete(k);
    }
  }
  return true;
}
