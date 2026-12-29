// Narrow, deterministic CSV parser for the isolated contact import rehearsal.
// Never interprets values as formulas, follows URLs, or reads a local file.
export type ContactCsvRow={name:string;email:string|null;phone:string|null};
export type ContactCsvResult={ok:true;rows:ContactCsvRow[]}|{ok:false;error:string};

export function parseContactCsv(csv:string):ContactCsvResult{
  if(typeof csv!=="string"||new TextEncoder().encode(csv).length>64000)
    return {ok:false,error:"Paste a CSV of at most 64 KB."};
  const input=csv.replace(/^\uFEFF/,"");
  const rows:string[][]=[];
  let record:string[]=[],field="",quoted=false,afterQuote=false,atStart=true;
  function fieldDone(){record.push(field);field="";atStart=true;afterQuote=false;}
  function rowDone(){fieldDone();if(record.length>1||record.some(cell=>cell.trim()!==""))rows.push(record);record=[];}
  for(let i=0;i<input.length;i++){
    const ch=input[i];
    if(quoted){
      if(ch==='"'){
        if(input[i+1]==='"'){field+='"';i++;}
        else{quoted=false;afterQuote=true;}
      }else field+=ch;
      continue;
    }
    if(afterQuote&&ch!==","&&ch!=="\n"&&ch!=="\r")
      return {ok:false,error:"A closing quote must be followed by a comma or newline."};
    if(ch==="," ){fieldDone();continue;}
    if(ch==="\n"||ch==="\r"){
      if(ch==="\r"&&input[i+1]==="\n")i++;
      rowDone();
      if(rows.length>101)return {ok:false,error:"Use at most 100 contact rows."};
      continue;
    }
    if(ch==='"'){
      if(!atStart)return {ok:false,error:"Place quotes around the entire field."};
      quoted=true;atStart=false;continue;
    }
    field+=ch;atStart=false;
  }
  if(quoted)return {ok:false,error:"A quoted CSV field is not closed."};
  if(record.length||field||!atStart)rowDone();
  if(rows.length<2||rows.length>101)return {ok:false,error:"Use 1 to 100 contact rows plus a header."};
  const [header,...data]=rows;
  if(header.length!==3||header.map(c=>c.trim().toLowerCase()).join(",")!=="name,email,phone")
    return {ok:false,error:"Use the exact column order: name,email,phone."};
  if(data.some(row=>row.length!==3))return {ok:false,error:"Every row must have three columns; leave missing email or phone blank."};
  return {ok:true,rows:data.map(([name,email,phone])=>({name:name.trim(),email:email.trim()||null,phone:phone.trim()||null}))};
}
