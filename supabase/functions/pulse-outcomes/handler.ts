import { accountMatches, bindingMatches, LIMIT, mapSnapshot, PULSE_SCOPE, receiptId, type Store } from "./plan.ts";
import { reader, ReadBlocked } from "./reader.ts";
const reply = (status: number, body: object) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
export function createHandler(store: Store, fetcher: typeof fetch = fetch, now = () => new Date()) {
  return async (request: Request) => {
    if (request.method !== "POST") return reply(405, { error: "POST only" });
    try {
      const jwt = request.headers.get("Authorization")?.match(/^Bearer (\S+)$/)?.[1] ?? "";
      if (!jwt || !(await store.isAdmin(jwt))) return reply(403, { error: "Admin only" });
      let input;
      try { input = await request.json(); } catch { return reply(400, { error: "Invalid request" }); }
      if (!input || input.mode !== "plan" || typeof input.client_id !== "string" ||
          Object.keys(input).some(k => !["mode", "client_id"].includes(k))) return reply(400, { error: "Invalid plan request" });
      if (input.client_id !== PULSE_SCOPE.clientId) return reply(200, { status: "read_scope_not_approved", dryRun: true });
      const bindings = await store.binding();
      if (bindings.length !== 1 || !bindingMatches(bindings[0])) return reply(200, { status: "crm_binding_mismatch", dryRun: true });
      const b = bindings[0];
      const key = await store.readKey();
      if (!key) return reply(200, { status: "read_scope_unavailable", dryRun: true });
      const z = reader(key, fetcher);
      if (!accountMatches(await z.account(), await z.destinations()))
        return reply(200, { status: "provider_account_or_page_mismatch", dryRun: true });
      const posts = await store.posts(b.id);
      const candidates = [];
      for (const p of posts.slice(0, LIMIT)) {
        const id = receiptId(p, b, await store.receipts(p.id));
        if (!id) {
          candidates.push({ crmPostId: p.id, status: "missing_or_ambiguous_publication_receipt" });
          continue;
        }
        const response = await z.post(id);
        candidates.push({ crmPostId: p.id, ...mapSnapshot(p, id, response, now()) });
      }
      return reply(200, { status: "plan_only", dryRun: true, inspected: candidates.length,
        hasMore: posts.length > LIMIT, candidates });
    } catch (e) {
      return reply(200, { status: e instanceof ReadBlocked ? e.message : "plan_failed", dryRun: true });
    }
  };
}
