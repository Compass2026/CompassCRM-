import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { type CalendarData, formats, reviewedFile } from "@/lib/authority-calendar";
import { centralDay } from "@/lib/review-queue";
import { Calendar } from "./calendar";

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ client?: string; from?: string }>;
}) {
  const query = await searchParams;
  const db = await createClient();
  const clients = await db.from("clients").select("id,name").in("status", ["active", "launching"]).order("name");
  if (clients.error) return <p role="alert">{clients.error.message}</p>;
  const client = clients.data.find((c) => c.id === query.client) ?? clients.data[0];
  if (!client) return <p>No active clients.</p>;
  const today = centralDay(new Date().toISOString());
  const from =
    query.from && /^\d{4}-\d\d-\d\d$/.test(query.from) && Number.isFinite(Date.parse(query.from))
      ? query.from
      : today;
  const [response, metrics] = await Promise.all([
    db.rpc("authority_calendar", { p_client: client.id, p_from: from }),
    db
      .from("social_history_authority_performance")
      .select("*")
      .eq("client_id", client.id)
      .order("month", { ascending: false })
      .limit(18),
  ]);
  if (response.error) return <p role="alert">Calendar unavailable. {response.error.message}</p>;
  const data = response.data as unknown as CalendarData;
  for (const bucket of ["brand-assets", "authority-reels"]) {
    const rows = data.rows.filter(
      (r) =>
        (r.media?.reel ? "authority-reels" : "brand-assets") === bucket &&
        !r.media?.creative?.length &&
        reviewedFile(r)?.storage_path,
    );
    for (let start = 0; start < rows.length; start += 80) {
      const batch = rows.slice(start, start + 80);
      const paths = batch.map((r) => reviewedFile(r)!.storage_path);
      const signed = await db.storage.from(bucket).createSignedUrls(paths, 3600);
      for (const r of batch)
        r.preview = signed.data?.find((x) => x.path === reviewedFile(r)?.storage_path)?.signedUrl ?? undefined;
    }
  }
  for (const row of data.rows)
    if (row.media?.creative?.length) row.preview = `/clients/${client.id}/creative/${row.media.creative[0].id}`;
  return (
    <main className="space-y-5">
      <Link href="/review" className="text-sm underline">
        Back to review
      </Link>
      <h1 className="text-2xl font-semibold">Authority calendar</h1>
      <form className="flex flex-wrap items-end gap-3 text-sm">
        <label>
          Client
          <select className="block rounded border bg-background p-2" name="client" defaultValue={client.id}>
            {clients.data.map((c) => (
              <option value={c.id} key={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Start of nine-week window
          <input type="date" name="from" defaultValue={from} className="block rounded border p-2" />
        </label>
        <button className="rounded bg-primary px-4 py-2 text-primary-foreground">Show calendar</button>
      </form>
      {!data.enabled ? (
        <p className="rounded border p-3">Rollout is off. Earliest planned start is {data.start}.</p>
      ) : (
        !data.eligible && (
          <p role="alert">
            Enrollment or publishing prerequisites are incomplete. Check the client’s onboarding tasks.
          </p>
        )
      )}
      {metrics.error && <p role="alert">{metrics.error.message}</p>}
      {!!metrics.data?.length && (
        <details className="rounded border p-3">
          <summary>Monthly delivery and performance</summary>
          <div className="overflow-auto">
            <table className="mt-2 w-full text-left text-sm">
              <thead>
                <tr>
                  {[
                    "Month",
                    "Format",
                    "Planned",
                    "Scheduled",
                    "Verified",
                    "Failed",
                    "Measured",
                    "Reach",
                    "Views",
                    "Clicks",
                  ].map((h) => (
                    <th className="p-2" key={h}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {metrics.data.map((m) => (
                  <tr className="border-t" key={m.month + m.authority_format + m.brand_workspace_id}>
                    <td>{m.month.slice(0, 7)}</td>
                    <td>
                      {formats[m.authority_format as keyof typeof formats]} {m.brand}
                    </td>
                    {[m.planned, m.scheduled, m.verified, m.failed, m.measured, m.reach, m.views, m.clicks].map(
                      (v, i) => (
                        <td className="p-2" key={i}>
                          {v ?? "Unknown"}
                        </td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      <Calendar key={client.id + from} client={client.id} name={client.name} data={data} />
    </main>
  );
}
