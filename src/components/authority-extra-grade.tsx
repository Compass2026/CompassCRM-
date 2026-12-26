"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Criteria, readCriteria } from "./authority-criteria";
import { Button } from "@/components/ui/button";

export function ExtraGrade({item,kind,pin}:{item:string;kind:string;pin:string}) {
  const [message,setMessage]=useState("");
  const [saving,setSaving]=useState(false);
  return (
    <details className="my-3 rounded-lg border p-4">
      <summary className="cursor-pointer font-medium">Grade this version</summary>
      <form className="mt-3 space-y-3" onSubmit={async event=>{
        event.preventDefault();
        if(saving) return;
        setSaving(true);
        const form=new FormData(event.currentTarget);
        try {
          const {data,error}=await createClient().rpc("authority_review_extra",{
            item,kind,expected:pin,rubric:readCriteria(form),note:String(form.get("note") ?? ""),
          });
          if(error) throw new Error(error.message);
          if(data && typeof data==="object" && "score" in data) setMessage("Recorded "+data.score+"/100. A separate approver must review this version.");
        } catch(e) { setMessage(e instanceof Error? e.message:"Unable to grade this version."); }
        finally { setSaving(false); }
      }}>
        <Criteria />
        <textarea required name="note" minLength={6} maxLength={1000} placeholder="Review evidence" aria-label="Review evidence" className="w-full rounded border p-2" />
        <Button type="submit" disabled={saving}>Record review</Button>
        <p role="status">{message}</p>
      </form>
    </details>
  );
}
