
import Link from "next/link";
import { salesAdminClient } from "@/lib/compass-sales-server";
import { centralDate } from "@/lib/compass-sales";
import { SalesProspectForm } from "@/components/sales-prospect-form";

export const dynamic = "force-dynamic";

export default async function NewSalesProspectPage() {
  await salesAdminClient();
  return <div className="mx-auto max-w-3xl space-y-5">
    <Link href="/sales" className="text-sm font-medium text-muted-foreground hover:underline">← Compass Sales</Link>
    <div className="game-heading-panel"><p className="kicker text-orange-700">Scout · Research intake</p><h1 className="page-title">New prospect</h1></div>
    <SalesProspectForm today={centralDate()}/>
  </div>;
}
