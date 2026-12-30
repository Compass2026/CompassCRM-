
import Link from "next/link";
import { salesAdminClient } from "@/lib/compass-sales-server";
import { SalesBatchForm } from "@/components/sales-batch-form";

export const dynamic = "force-dynamic";

export default async function ImportSalesPage() {
  await salesAdminClient();
  return <div className="mx-auto max-w-3xl space-y-5">
    <Link href="/sales" className="text-sm font-medium text-muted-foreground hover:underline">← Compass Sales</Link>
    <div className="game-heading-panel"><p className="kicker text-orange-700">Scout · Daily cohort</p><h1 className="page-title">Import researched prospects</h1></div>
    <SalesBatchForm/>
  </div>;
}
