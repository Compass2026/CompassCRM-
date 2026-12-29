import type { InquiryRow } from "./inquiries-data";
import { centralDay } from "./connect-followups.ts";
import { CONNECT_LEGACY_TIMEZONE } from "./connect-business-time.ts";
import { salesStage, salesSummary } from "./connect-sales.ts";
import { primaryLead } from "./connect-sources.ts";

export type Priority = { rank: number; label: string; task: string };
const day = 86400000;

// Compare business-local calendar dates, including the weeks when clocks change.
export function daysSince(timestamp: string, today: string, timeZone = CONNECT_LEGACY_TIMEZONE) {
  return (Date.parse(today)-Date.parse(centralDay(Date.parse(timestamp), timeZone)))/day;
}

export function pipelineModel(rows: InquiryRow[], today: string, timeZone = CONNECT_LEGACY_TIMEZONE) {
  const jobs = Array.from(new Map(rows.filter(primaryLead).map(r=>[r.id,r])).values());
  const priorities = new Map<string, Priority>();
  const open = jobs.filter(row=>{
    const stage=salesStage(row);
    if(stage!=="new" && stage!=="contacted" && stage!=="estimate") return false;
    const f=row.connect_followup;
    if(f && f.action!=="completed") {
      if(f.due<=today) {
        const late=(Date.parse(today)-Date.parse(f.due))/day;
        priorities.set(row.id,{rank:late?0:1,label:late?late+"d overdue":"Due today",task:f.task});
      }
    } else if(stage==="new") {
      const age=daysSince(row.received_at,today,timeZone);
      if(age>7) priorities.set(row.id,{rank:2,label:"New for "+age+" days",
        task:row.connect_source?.lastContact?"Check prior contact":"Review first contact"});
    } else {
      priorities.set(row.id,{rank:3,label:"No follow-up set",
        task:stage==="estimate"?"Follow up on estimate":"Set a next step"});
    }
    return true;
  });
  const attention=open.filter(r=>priorities.has(r.id)).sort((a,b)=>{
    const rank=priorities.get(a.id)!.rank;
    return rank-priorities.get(b.id)!.rank ||
      (rank===0?a.connect_followup!.due.localeCompare(b.connect_followup!.due):0) ||
      Date.parse(a.received_at)-Date.parse(b.received_at) || a.id.localeCompare(b.id);
  });
  const month=today.slice(0,7);
  return { jobs, open, attention, priorities, month, stats:salesSummary(jobs,[],month) };
}
export type PipelineModel = ReturnType<typeof pipelineModel>;
