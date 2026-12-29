import test from "node:test";
import assert from "node:assert/strict";
import {parseContactCsv} from "../src/lib/connect-contact-import.ts";
test("CSV preview preserves names, exact phone strings, quoting and row identity",()=>{
 const input='\uFEFFname,email,phone\r\n"Example, ""Team""",TEST@example.test,+12025550111\r\nOther,,+12025550112\n';
 assert.deepEqual(parseContactCsv(input),{ok:true,rows:[{name:'Example, "Team"',email:"TEST@example.test",phone:"+12025550111"},{name:"Other",email:null,phone:"+12025550112"}]});
});
test("CSV rejects unexpected columns, malformed quotes, oversized batches and mismatched field counts",()=>{
 for(const text of ["name,email,phone,client_id\nTest,a@example.test,,unknown","name,email,phone\nA,one","name,email,phone\n\"A,x,123","name,email,phone\nA\"quote,x,y","name,email,phone\n\"A\"oops,x,y", "name,email,phone\n"+Array.from({length:101},(_,i)=>`A${i},a${i}@example.test,`).join("\n")])
  assert.equal(parseContactCsv(text).ok,false);
 assert.equal(parseContactCsv("name,email,phone\n"+"é".repeat(33000)).ok,false);
});
test("CSV does not silently reinterpret raw malformed identities or formula-like values",()=>{
 const result=parseContactCsv("name,email,phone\n=example,not-an-email,55512");
 assert.deepEqual(result,{ok:true,rows:[{name:"=example",email:"not-an-email",phone:"55512"}]});
 // The server validates each row; nothing is executed locally.
});
