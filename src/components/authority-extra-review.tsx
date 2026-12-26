import { createClient } from "@/lib/supabase/server";
import { ExtraGrade } from "./authority-extra-grade";

export async function AuthorityExtraReview({ item, kind }: { item: string; kind: "social" | "document" }) {
  const db = await createClient();
  const { data, error } = await db.rpc("authority_review_extra", { item, kind });
  if (error || !data || typeof data !== "object" || !("pin" in data) || typeof data.pin !== "string") return null;
  return <ExtraGrade key={data.pin} item={item} kind={kind} pin={data.pin} />;
}
