// Pure policy. Only server modules consume the environment values.
// The loopback rehearsal path is intentionally separate and unchanged.
type HostedEnv = {
  [key: string]: string | undefined;
  COMPASS_CONNECT_HOSTED_ENABLED?: string;
  COMPASS_CONNECT_HOSTED_CLIENT_ID?: string;
  COMPASS_CONNECT_HOSTED_SUPABASE_ORIGIN?: string;
  NEXT_PUBLIC_SUPABASE_URL?: string;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function origin(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const value = new URL(raw);
    if (value.protocol !== "https:" || !/^[a-z0-9]{20}\.supabase\.co$/.test(value.hostname) ||
        value.port || value.username || value.password || value.pathname !== "/" ||
        value.search || value.hash) return null;
    return value.origin;
  } catch { return null; }
}
export function hostedPilotClient(env: HostedEnv): string | null {
  const client = env.COMPASS_CONNECT_HOSTED_CLIENT_ID;
  const configured = origin(env.COMPASS_CONNECT_HOSTED_SUPABASE_ORIGIN);
  const actual = origin(env.NEXT_PUBLIC_SUPABASE_URL);
  return env.COMPASS_CONNECT_HOSTED_ENABLED === "1" && client && uuid.test(client) &&
    configured && actual === configured ? client : null;
}
