import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamRole } from "@/lib/team";

export const dynamic = "force-dynamic";

// The cards are a quick-reference index, not a second operating directive
// store. Scribe maintains the authoritative living Google Doc. No Drive API,
// access grant, client-specific data or inferred specialist runtime is used.
const rosterUrl = "https://docs.google.com/document/d/1wBy8AKYmcQKT6rsTFAABq3N96wFBWoWyFnRXkFJSUKE/edit";
const executiveUrl = "https://executive.compassmarketing.ai";

type RoleGroup = {
  title: string;
  id: string;
  description: string;
  color: "sky" | "indigo" | "emerald" | "amber";
  roles: { name: string; role: string; summary: string; headingId: string; stableKey?: string }[];
};

const groups: RoleGroup[] = [
  {
    "title": "Leadership & client acquisition",
    "id": "leadership",
    "description": "Coordination, prospecting, pre-sales research and client onboarding.",
    "color": "sky",
    "roles": [
      {
        "name": "Tyson",
        "headingId": "h.unjjyf439lw3",
        "role": "Chief of Staff",
        "summary": "coordinates all specialists, priorities, decisions and verified results."
      },
      {
        "name": "Scout",
        "headingId": "h.gkikmfac8hsz",
        "role": "Sales & Prospecting",
        "summary": "discovers, screens and tracks new Compass opportunities."
      },
      {
        "name": "Architect",
        "headingId": "h.9hl8i32uh8de",
        "role": "Digital Footprint & Brand Strategy",
        "summary": "audits prospects, develops sales direction and brand boards."
      },
      {
        "name": "Harbor",
        "headingId": "h.q1mzuu329qpj",
        "role": "Onboarding & Account Operations",
        "summary": "establishes Day Zero benchmarks, access and a working client launch."
      }
    ]
  },
  {
    "title": "Client strategy & delivery",
    "id": "delivery",
    "description": "Planning, websites, organic visibility, content and approved campaigns.",
    "color": "indigo",
    "roles": [
      {
        "name": "Navigator",
        "headingId": "h.gudwffvyj4nk",
        "role": "Growth Strategy",
        "summary": "drives quarterly direction, monthly campaigns and industry research."
      },
      {
        "name": "Forge",
        "headingId": "h.ipf0qipaqr9a",
        "role": "Website Growth & Platform Engineering",
        "summary": "builds new websites to Compass standards, improves client sites and develops internal platforms."
      },
      {
        "name": "Beacon",
        "headingId": "h.dhb5qfx05yaz",
        "role": "SEO & AI Search",
        "summary": "manages keywords, local visibility, citations and blogs."
      },
      {
        "name": "Pulse",
        "headingId": "h.a8wnwb243uo7",
        "role": "Organic Social & GBP",
        "summary": "creates, schedules and verifies branded posts and Reels."
      },
      {
        "name": "Vector",
        "headingId": "h.rba3bsppyu56",
        "role": "Paid Media",
        "summary": "plans and optimizes Google, LSA, Meta and other approved ads."
      },
      {
        "name": "Relay",
        "headingId": "h.1gexs5ack3cx",
        "role": "Lead Management",
        "summary": "captures and reconciles client inquiries, follow-ups and outcomes."
      }
    ]
  },
  {
    "title": "Client success & assurance",
    "id": "assurance",
    "description": "Communication, independent review, innovation and the operating record.",
    "color": "emerald",
    "roles": [
      {
        "name": "Bridge",
        "headingId": "h.su9s3vtrj6kz",
        "role": "Client Success & Reporting",
        "summary": "owns relationships, updates and performance reporting."
      },
      {
        "name": "Sentinel",
        "headingId": "h.dp42nllxjzjw",
        "role": "Quality, Security & Audit",
        "summary": "independently verifies standards, releases and safeguards."
      },
      {
        "name": "Horizon",
        "headingId": "h.a154kpxvdzj",
        "role": "Continuous Improvement",
        "summary": "scouts emerging changes and recommends practical integrations."
      },
      {
        "name": "Scribe",
        "headingId": "h.k5x7xa44fujx",
        "role": "Agent of Record",
        "summary": "maintains decisions, SOPs, process documentation and video handoffs."
      }
    ]
  },
  {
    "title": "Separate support functions",
    "id": "support",
    "description": "Personal and Found It responsibilities stay separate from Compass client work.",
    "color": "amber",
    "roles": [
      {
        "name": "Jenny",
        // Preserve the existing directory key and Google Docs heading; rename the display label only.
        "stableKey": "Anchor",
        "headingId": "h.khsylvh04er6",
        "role": "Personal Executive Assistant",
        "summary": "keeps priorities, routines, calendar, relationships and birthdays on track."
      },
      {
        "name": "Steward",
        "headingId": "h.hmc6o9k6apme",
        "role": "Found It Client Success",
        "summary": "manages Found It communications and responsibilities separately."
      },
      {
        "name": "Coach",
        "headingId": "h.kyhfsj7jog5r",
        "role": "Personal Trainer",
        "summary": "supports personal fitness, nutrition, recovery and accountability."
      }
    ]
  }
];

const tones = {
  sky: { badge: "border-sky-300 bg-sky-100 text-sky-950", card: "border-sky-200 bg-sky-50", link: "text-sky-950" },
  indigo: { badge: "border-indigo-300 bg-indigo-100 text-indigo-950", card: "border-indigo-200 bg-indigo-50", link: "text-indigo-950" },
  emerald: { badge: "border-emerald-300 bg-emerald-100 text-emerald-950", card: "border-emerald-200 bg-emerald-50", link: "text-emerald-950" },
  amber: { badge: "border-amber-300 bg-amber-100 text-amber-950", card: "border-amber-200 bg-amber-50", link: "text-amber-950" },
} as const;

const button = "inline-flex min-h-12 max-w-full items-center justify-center rounded-xl px-4 py-3 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-offset-2";
const sectionLink = "flex min-h-14 items-center justify-between gap-2 rounded-xl border p-3 text-sm font-bold outline-none transition hover:brightness-95 focus-visible:ring-2 focus-visible:ring-navy-900";

export default async function CompassCommandPage() {
  // Match the admin-only nav and check again on direct requests; the team
  // layout alone would permit ordinary team members.
  const db = await createClient();
  const me = await getCurrentTeamRole(db);
  if (!me) redirect("/login");
  if (me.role !== "admin") redirect("/");

  return (
    <div data-wide-page data-command-directory className="space-y-6">
      <section aria-labelledby="command-title" className="rounded-2xl bg-navy-900 p-5 text-white shadow-float sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="min-w-0 max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[.18em] text-orange-300">Compass Command · Internal reference</p>
            <h1 id="command-title" className="mt-2 text-3xl font-bold text-white sm:text-4xl">Specialist directory</h1>
            <p className="mt-3 text-base leading-relaxed text-slate-200">Find the right specialist and their current job description. The living Google Drive roster governs full directives, baselines and revisions; Executive OS holds assignments and actual outcomes.</p>
          </div>
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            <a href={rosterUrl} target="_blank" rel="noopener noreferrer" className={button + " bg-orange-300 text-navy-950 hover:bg-orange-100 focus-visible:ring-white"}>Open master roster ↗</a>
            <a href={executiveUrl} target="_blank" rel="noopener noreferrer" className={button + " border border-slate-400 text-white hover:bg-white/10 focus-visible:ring-orange-300"}>Open Executive OS ↗</a>
          </div>
        </div>
        <p className="mt-5 inline-flex rounded-lg bg-white/10 px-3 py-2 text-sm font-semibold text-white">14 Compass roles · 3 separate support roles</p>
      </section>

      <nav aria-label="Specialist groups" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {groups.map((group) => (
          <a key={group.id} href={"#" + group.id} className={sectionLink + " " + tones[group.color].badge}>
            {group.title}<span aria-hidden>↓</span>
          </a>
        ))}
      </nav>

      <div className="rounded-xl border border-border bg-card p-4 text-sm leading-relaxed text-muted-foreground">
        <strong className="text-foreground">One source of truth:</strong> the cards below are short role summaries, not live status, assignments, permissions or independent agent activity.
        For the full and latest responsibilities, each role links to its verified heading in Google Docs. The master-roster button remains available for all sections. No copies of the detailed directives are maintained here.
        Existing approval boundaries still apply.
      </div>

      {groups.map((group) => (
        <section key={group.id} id={group.id} aria-labelledby={group.id + "-title"} className="scroll-mt-24 space-y-3">
          <div className="space-y-1">
            <h2 id={group.id + "-title"} className="text-xl font-bold text-navy-900">{group.title}</h2>
            <p className="text-sm text-muted-foreground">{group.description}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {group.roles.map((role) => (
              <article key={role.stableKey ?? role.name} data-specialist={role.stableKey ?? role.name} className={"flex min-w-0 flex-col rounded-2xl border p-5 shadow-card " + tones[group.color].card}>
                <div className="flex items-center gap-3">
                  <span aria-hidden className={"grid size-11 shrink-0 place-items-center rounded-xl border text-lg font-bold " + tones[group.color].badge}>{role.name.slice(0, 1)}</span>
                  <div className="min-w-0">
                    <h3 className="text-xl font-bold text-navy-900">{role.name}</h3>
                    <p className="text-sm font-semibold text-navy-800">{role.role}</p>
                  </div>
                </div>
                <p className="mt-3 flex-1 text-sm leading-relaxed text-navy-900">{role.name} {role.summary}</p>
                <a href={rosterUrl + "#heading=" + role.headingId} target="_blank" rel="noopener noreferrer" className={button + " mt-4 border border-slate-300 bg-white hover:border-navy-600 focus-visible:ring-navy-900 " + tones[group.color].link} aria-label={"Read " + role.name + " in the master roster (opens Google Docs)"}>
                  Read full job description in Drive ↗
                </a>
              </article>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
