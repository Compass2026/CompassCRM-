import { BUSINESS_PROFILES, PROFILE_ACCESS, accessSummary, profileUrl, type BusinessProfileAccess } from "@/lib/business-profiles";
import type { CitationListingOverview } from "@/lib/citations";
import { BusinessProfileForm } from "./business-profile-form";

export function BusinessProfiles({ clientId, records, listings, error, listingsError }: {
  clientId: string; records: BusinessProfileAccess[]; listings: CitationListingOverview[]; error: boolean; listingsError: boolean;
}) {
  const summary = accessSummary(records);
  const byProvider = new Map(records.map((r) => [r.provider, r]));
  return <section className="space-y-4" id="business-profiles" aria-labelledby="business-profiles-title">
    <div className="space-y-1">
      <h3 id="business-profiles-title" className="text-lg font-semibold">Business Profiles</h3>
      <p className="text-sm text-muted-foreground">Track the agency’s access to the nine profiles beyond Google. A public listing is not proof of login access.</p>
      {error ? <p role="alert" className="text-sm text-red-700">Access records couldn’t load. Refresh before editing.</p> :
        <p className="text-sm font-medium">{summary.verified} of {summary.applicable} applicable platforms have recorded access · {summary.unchecked} not checked</p>}
      {listingsError && <p role="alert" className="text-sm text-red-700">Existing citation links couldn’t load. Saved profile links are separate.</p>}
    </div>
    <ul className="grid gap-3 lg:grid-cols-2">
      {BUSINESS_PROFILES.map((provider) => {
        const record = byProvider.get(provider.key);
        const status = record?.access_status ?? "unchecked";
        const directPublic = profileUrl(record?.profile_url ?? "", provider);
        const directAdmin = profileUrl(record?.manage_url ?? "", provider);
        const links = new Map<string, string>();
        for (const listing of listings) {
          if (listing.archived || listing.directory_key !== provider.key) continue;
          const href = profileUrl(listing.listing_url ?? "", provider);
          if (href && href !== directPublic && !links.has(href)) links.set(href, listing.location_label);
        }
        return <li key={provider.key} className="surface min-w-0 space-y-2 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h4 className="font-semibold">{provider.name}</h4>
            <span className={status === "verified" && !error ? "rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-900" : "rounded-full border px-2 py-0.5 text-xs"}>{error ? "Unavailable" : PROFILE_ACCESS[status]}</span>
          </div>
          {record?.checked_at && !error && <p className="text-xs text-muted-foreground">Status recorded {record.checked_at.slice(0, 10)}</p>}
          {record?.scope_note && <p className="break-words text-sm text-muted-foreground">{record.scope_note}</p>}
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm [&_a]:underline [&_a]:underline-offset-2">
            {directPublic && <a href={directPublic} target="_blank" rel="noopener noreferrer">Public profile</a>}
            {[...links].map(([href, label]) => <a key={href} href={href} target="_blank" rel="noopener noreferrer">Public listing: {label}</a>)}
            {directAdmin ? <a href={directAdmin} target="_blank" rel="noopener noreferrer">Manage this profile</a> :
              <a href={provider.setup} target="_blank" rel="noopener noreferrer">Platform / claim page</a>}
          </div>
          {!error && !directPublic && !links.size && <p className="text-xs text-muted-foreground">No client profile link recorded.</p>}
          {!error && <BusinessProfileForm key={record?.updated_at ?? "new"} clientId={clientId} provider={provider.key} record={record} />}
        </li>;
      })}
    </ul>
  </section>;
}
