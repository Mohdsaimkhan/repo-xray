// Best-effort per-instance limiter to protect the free-tier API key on public deployments.
const hits = new Map<string, number[]>();
const LIMIT = Number(process.env.RATE_LIMIT_PER_HOUR ?? 8);

export function allow(ip: string) {
  if (process.env.NODE_ENV !== 'production') return true;
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 3600_000);
  if (recent.length >= LIMIT) return false;
  recent.push(now);
  hits.set(ip, recent);
  return true;
}
