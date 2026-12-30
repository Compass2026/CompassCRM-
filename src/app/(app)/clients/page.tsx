import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { createClientAction } from "@/app/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { clientStatusStyles } from "@/lib/labels";

export default async function ClientsPage() {
  const supabase = await createClient();
  const { data: clients } = await supabase
    .from("clients")
    .select(
      "id, name, status, website_url, service_area, plans(billing_packages(name)), client_pipelines(status, pipelines(name, is_recurring))"
    )
    .neq("service_scope","internal").order("name");

  return (
    <div className="space-y-4">
      <div className="game-heading-panel flex flex-wrap items-center justify-between gap-4">
        <h1 className="page-title kicker">Clients</h1>
        <Dialog>
          <DialogTrigger render={<Button variant="accent">New client</Button>} />
          <DialogContent>
            <DialogHeader>
              <DialogTitle>New client</DialogTitle>
            </DialogHeader>
            <form action={createClientAction} className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="name">Business name</Label>
                <Input id="name" name="name" required />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="industry">Industry</Label>
                  <Input id="industry" name="industry" placeholder="Roofing contractor" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="vertical">Vertical</Label>
                  <Input id="vertical" name="vertical" placeholder="roofing" required />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="business_type">Business type</Label>
                  <select
                    id="business_type"
                    name="business_type"
                    defaultValue="service_area"
                    className="field w-full"
                  >
                    <option value="service_area">Service area (goes to the customer)</option>
                    <option value="storefront">Storefront (customers come in)</option>
                    <option value="ecommerce">E-commerce (online store)</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="phone">Phone</Label>
                  <Input id="phone" name="phone" placeholder="(555) 555-5555" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1 col-span-2">
                  <Label htmlFor="city">Home city (local businesses)</Label>
                  <Input id="city" name="city" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="state">State</Label>
                  <Input id="state" name="state" placeholder="MO" maxLength={2} />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="service_area">Service area / shipping market</Label>
                <Input id="service_area" name="service_area" placeholder="St. Louis metro: Kirkwood, Clayton, Chesterfield…" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="website_url">Website</Label>
                <Input id="website_url" name="website_url" placeholder="https://" />
              </div>
              <fieldset className="space-y-2 text-sm">
                <legend className="text-sm font-medium">Website work</legend>
                <label className="flex items-start gap-2">
                  <input type="radio" name="work_mode" value="new_build" defaultChecked className="mt-1" />
                  <span>
                    New build on the Compass Website Foundation.
                    <span className="block text-xs text-muted-foreground">
                      There is no site, or we replace it. The worker builds from the pinned Foundation
                      release into a Compass repo and deploys it as staging.
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-2">
                  <input type="radio" name="work_mode" value="upgrade_existing" className="mt-1" />
                  <span>
                    Upgrade a site Compass already manages.
                    <span className="block text-xs text-muted-foreground">
                      Tom&apos;s existing Next.js build. Every change is a preview branch and a pull
                      request against its production branch; nothing lands on production by itself.
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-2">
                  <input type="radio" name="work_mode" value="client_retains" className="mt-1" />
                  <span>
                    The client keeps this website.
                    <span className="block text-xs text-muted-foreground">
                      Compass does not control it: the SEO audit becomes a fix list to blend, content
                      lands as proposed documents, and the Website pipeline is skipped.
                    </span>
                  </span>
                </label>
                <div className="grid grid-cols-3 gap-3 pt-1">
                  <div className="space-y-1 col-span-2">
                    <Label htmlFor="repo_url">Repository (upgrade only)</Label>
                    <Input id="repo_url" name="repo_url" placeholder="https://github.com/Compass2026/…" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="production_branch">Production branch</Label>
                    <Input id="production_branch" name="production_branch" placeholder="main" />
                  </div>
                </div>
              </fieldset>
              <Button type="submit" className="w-full">
                Create client
              </Button>
              <p className="text-xs text-muted-foreground">
                Creating the client starts the Foundation worker: brand board, service taxonomy,
                keyword research, then the website bones and the SEO audit. Nothing else to do
                until the <em>Review Foundation</em> task appears.
              </p>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {clients && <section aria-label="Client status overview" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[["All records",clients.length,"default"],["Active",clients.filter(x=>x.status==="active").length,"success"],["Launching",clients.filter(x=>x.status==="launching").length,"teal"],["Paused",clients.filter(x=>x.status==="paused").length,"warn"]].map(([label,value,tone])=><div key={label} className="game-stat" data-game-tone={tone}><p className="game-stat-label">{label}</p><p className="game-stat-value">{value}</p></div>)}
      </section>}
      <div className="surface overflow-x-auto" data-overflow-ok>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Client</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Plan</TableHead>
              <TableHead>Pipelines</TableHead>
              <TableHead className="text-right">Progress</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(clients ?? []).map((client) => {
              const launch = client.client_pipelines.filter(
                (cp) => !cp.pipelines?.is_recurring
              );
              const completed = launch.filter(
                (cp) => cp.status === "complete"
              ).length;
              return (
                <TableRow key={client.id}>
                  <TableCell>
                    <Link
                      href={`/clients/${client.id}`}
                      className="font-medium hover:underline"
                    >
                      {client.name}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant="outline"
                      className={clientStatusStyles[client.status]}
                    >
                      {client.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {client.plans?.billing_packages?.name ?? "—"}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {launch.length
                      ? launch.map((cp) => cp.pipelines?.name).join(", ")
                      : "—"}
                  </TableCell>
                  <TableCell className="text-right text-sm text-muted-foreground">
                    {launch.length ? `${completed}/${launch.length}` : "—"}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
