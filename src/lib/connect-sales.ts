import type { InquiryRow } from "./inquiries-data";

export const stages = ["new","contacted","estimate","won","lost"] as const;
export type Stage = typeof stages[number];
export type Sale = {
  revision:number; stage?:Stage; estimate?:number|null;
  agreed?:number|null; reason?:string|null; outcome?:string|null;
};
export const stageNames = {new:"New",contacted:"Contacted",estimate:"Estimate sent",won:"Won",lost:"Lost",closed:"Closed · Unclassified"};
export function salesStage(row:InquiryRow) {
  return row.connect_sale?.stage ?? row.status;
}

export function cents(value:string) {
  const s=value.trim().replace(/^\$/,"");
  if(!/^(?:\d{1,9}|\d{1,3}(?:,\d{3}){1,2})(?:\.\d{1,2})?$/.test(s)) return null;
  const [whole,part=""]=s.replaceAll(",","").split(".");
  const amount=Number(whole)*100 + Number(part.padEnd(2,"0"));
  return amount>0 ? amount : null;
}
export function usd(value:number) {
  return (value/100).toLocaleString("en-US",{style:"currency",currency:"USD"});
}
export function salesSummary(rows:InquiryRow[], received:InquiryRow[], month:string) {
  const unique=Array.from(new Map(rows.map(r=>[r.id,r])).values());
  const cohort=new Set(received.map(r=>r.id));
  const wins=unique.filter(r=>salesStage(r)==="won");
  const booked=wins.filter(r=>r.connect_sale?.outcome?.slice(0,7)===month);
  const converted=wins.filter(r=>cohort.has(r.id)).length;
  const estimates=unique.filter(r=>salesStage(r)==="estimate");
  return {
    converted, conversion:cohort.size ? (100*converted/cohort.size).toFixed(1)+"%" : "N/A",
    booked, revenue:booked.reduce((n,r)=>n+(r.connect_sale?.agreed??0),0),
    outstanding:estimates.reduce((n,r)=>n+(r.connect_sale?.estimate??0),0),
  };
}
