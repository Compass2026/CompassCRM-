import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ConnectSalesDemo } from "./sales-demo";

export const metadata: Metadata = {
  title: "Compass Connect | Product demo",
  description: "A fictional, interactive Compass Connect product preview.",
  robots: { index: false, follow: false },
};

// Team-only, synthetic records. Never load a real workspace or its integrations.
export default async function ConnectDemoPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: member, error } = await supabase
    .from("team_members").select("id")
    .eq("auth_user_id", user.id).maybeSingle();
  if (error || !member) notFound();
  return <ConnectSalesDemo />;
}
