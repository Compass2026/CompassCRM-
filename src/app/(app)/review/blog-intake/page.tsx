import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamRole } from "@/lib/team";

type Item = {
  ref: string; site: string; title: string; client: string; draft: string | null;
  problem: string | null; image: string | null; held_copy: string | null;
};
type Intake = {
  rpc(name: "blog_draft_intake", args: { p_batch: string; p_open: boolean }):
    Promise<{ data: Item[] | null; error: { message: string } | null }>;
};

async function readIntake(batch: string, open: boolean) {
  if (!/^[A-Z0-9-]{6,50}$/.test(batch)) notFound();
  const db = await createClient();
  const me = await getCurrentTeamRole(db);
  if (me?.role !== "admin") notFound();
  const { data, error } = await (db as unknown as Intake).rpc("blog_draft_intake", {
    p_batch: batch, p_open: open,
  });
  if (error) throw new Error("Could not check this intake. Reload before retrying.");
  if (!data?.length) notFound();
  return data;
}

async function stage(batch: string) {
  "use server";
  await readIntake(batch, true);
  redirect("/review/blog-intake?batch=" + encodeURIComponent(batch));
}

export default async function ArticleIntake({ searchParams }: {
  searchParams: Promise<{ batch?: string }>;
}) {
  const { batch } = await searchParams;
  if (!batch || typeof batch !== "string") notFound();
  const items = await readIntake(batch, false);
  const linked = items.filter(i => i.draft).length;
  const ready = items.filter(i => !i.draft && !i.problem).length;
  return <main className="mx-auto max-w-5xl space-y-5 pb-12">
    <header className="game-heading-panel">
      <p className="text-xs font-semibold tracking-wide text-muted-foreground">{batch} · ADMIN</p>
      <h1 className="text-2xl font-semibold">Blog draft intake</h1>
      <p className="my-2 text-sm">Existing editor drafts stay unchanged. New drafts have no plan date, writing job or publication request. Check evidence, images and editorial holds before review.</p>
    </header>
    <div className="grid gap-3 sm:grid-cols-3">
      {[[linked, "In editor"], [ready, "Ready to stage"], [items.length - linked - ready, "Held in intake"]].map(([num,label]) =>
        <div className="rounded-lg border p-4" key={label}><div className="text-2xl font-semibold">{num}</div>{label}</div>)}
    </div>
    {ready > 0 && <form action={stage.bind(null,batch)}>
      <button className="rounded-md bg-primary px-4 py-2 text-primary-foreground" type="submit">Stage eligible drafts only</button>
    </form>}
    <ul className="divide-y">{items.map(i =>
      <li key={i.ref} className="space-y-1 py-3">
        <p className="text-xs text-muted-foreground">{i.ref} · {i.site}</p>
        <p className="font-medium">{i.title}</p>
        {i.draft && !i.problem && <Link className="text-sm underline" href={`/clients/${i.client}/drafts/${i.draft}`}>Open editor</Link>}
        {i.image && <span className="ml-3 text-sm text-amber-800">{i.image}</span>}
        {i.problem && <p className="text-sm text-amber-800">{i.problem}</p>}
        {i.held_copy && <details><summary className="cursor-pointer text-sm">Read prepared copy</summary>
          <div className="my-3 whitespace-pre-wrap break-words text-sm leading-6">{i.held_copy}</div></details>}
      </li>)}</ul>
  </main>;
}
