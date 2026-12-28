import { xmlEscape } from "./voice-provider.ts";

export const disclosure="May we record and transcribe this call to help with your inquiry? Say yes to agree. Otherwise, stay on the line to continue without recording.";

// Finish the disclosure before recognition starts. The signed action URL identifies
// the exact prompt. A missing result, mixed answer or uncertain match never opts in.
export function spokenPrompt(action:string) {
  const target=new URL(action);
  target.searchParams.set("permission","spoken-v1");
  return `<Say>${xmlEscape(disclosure)}</Say><Gather action="${xmlEscape(target.href)}" method="POST" input="speech" language="en-US" timeout="5" speechTimeout="2" actionOnEmptyResult="true"></Gather>`;
}

export function customerDecision(enabled:boolean, url:URL, p:Record<string,string>) {
  const mode=url.searchParams.get("permission");
  const spoken=mode==="spoken-v1";
  const score=p.Confidence??"";
  const certain=/^(?:0[.]\d+|1(?:[.]0+)?)$/.test(score) && Number(score)>=0.90;
  const accepted=spoken
    ? enabled && !p.Digits && certain && /^yes[.!]?$/i.test((p.SpeechResult??"").trim())
    : !enabled && mode===null && !p.SpeechResult && p.Digits==="1";
  // Never retain pre-consent audio, raw speech, or a free-text response in Compass.
  return {accepted,audit:{customer_permission_prompt:spoken?"spoken-v1":"keypad-v1",
    customer_permission_result:accepted?"accepted":"not_granted"}};
}
