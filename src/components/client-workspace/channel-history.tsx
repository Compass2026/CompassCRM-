"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { callEvents, mailEvents, textEvents, type Activity, type CallItem, type EmailItem, type TextItem } from "@/lib/connect-followups";

// Only use the snapshots already authorized by the workspace channel handlers.
// The provider is keyed to the open inquiry. Do not retain message content.
type Snapshot = { mail?:EmailItem[]; texts?:TextItem[]; calls?:CallItem[] };
type History = { mail?:Activity[]; texts?:Activity[]; calls?:Activity[] };
const Publish = createContext<((snapshot:Snapshot)=>void) | null>(null);
const HistoryContext = createContext<History>({});

export function ChannelHistory({since,children}:{since:string;children:ReactNode}) {
  const [history,setHistory]=useState<History>({});
  const publish=useCallback((snapshot:Snapshot)=>{
    const next:History={};
    if (snapshot.mail) next.mail=mailEvents(snapshot.mail);
    if (snapshot.texts) next.texts=textEvents(snapshot.texts,since);
    if (snapshot.calls) next.calls=callEvents(snapshot.calls);
    setHistory(previous=>({...previous,...next}));
  },[since]);
  if (!since) return <>{children}</>;
  return <Publish.Provider value={publish}><HistoryContext.Provider value={history}>
    {children}
  </HistoryContext.Provider></Publish.Provider>;
}

export function useChannelPublisher() {return useContext(Publish);}
export function useChannelHistory() {return useContext(HistoryContext);}
