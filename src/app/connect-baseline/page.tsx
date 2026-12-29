import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ConnectSalesDemo } from "../connect-demo/sales-demo";

export const metadata: Metadata = {
  title: "Compass Connect | Clean baseline preview",
  description: "Empty product template preview, for authorized Compass staff only.",
  robots: { index: false, follow: false },
};

// Clean template preview: no tenant record, business data, provider or persistence.
export default async function ConnectBaselinePage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: member, error } = await supabase.from("team_members")
    .select("id").eq("auth_user_id", user.id).maybeSingle();
  if (error || !member) notFound();
  return <ConnectSalesDemo mode="clean" />;
}
