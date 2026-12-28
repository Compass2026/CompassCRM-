import { METRICS, PULSE_SCOPE } from "./plan.ts";
export class ReadBlocked extends Error {}
// Exact stored reads only, no list refresh, no publication or traffic mutation.
export function reader(key: string, request: typeof fetch = fetch) {
  async function get(path: string) {
    try {
      const r = await request("https://api.zernio.com/v2" + path, {
        method: "GET", headers: { Authorization: "Bearer " + key, Accept: "application/json" },
        redirect: "error", signal: AbortSignal.timeout(8_000),
      });
      if (!r.ok) throw new ReadBlocked(
        [401, 403, 404].includes(r.status) ? "read_scope_unavailable" :
          r.status === 402 ? "analytics_entitlement_unavailable" : r.status === 429 ? "provider_rate_limited" : "provider_unavailable");
      return await r.json() as unknown;
    } catch (e) {
      if (e instanceof ReadBlocked) throw e;
      throw new ReadBlocked("provider_unavailable");
    }
  }
  return {
    account: () => get("/accounts/" + PULSE_SCOPE.accountId),
    destinations: () => get("/accounts/" + PULSE_SCOPE.accountId + "/destinations?limit=100"),
    post: (id: string) => {
      if (!/^[a-f0-9]{24}$/.test(id)) throw new ReadBlocked("invalid_receipt");
      const q = new URLSearchParams({ postId: id, granularity: "total", metrics: METRICS.join(",") });
      return get("/metrics/posts?" + q.toString());
    },
  };
}
