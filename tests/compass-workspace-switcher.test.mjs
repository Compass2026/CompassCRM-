import {test} from "node:test";
import assert from "node:assert/strict";
import { executiveWorkspaceOrigin } from "../src/lib/compass-workspace-switcher.ts";

test("production uses only canonical Executive OS origin, even with preview config",()=>{
  assert.equal(executiveWorkspaceOrigin(false,"https://executive-os-abcdef-compassmarketin.vercel.app"),"https://executive.compassmarketing.ai");
});
test("preview override accepts only exact approved project-family origins",()=>{
  assert.equal(executiveWorkspaceOrigin(true,"https://executive-abcdef-compassmarketin.vercel.app"),"https://executive-abcdef-compassmarketin.vercel.app");
  for(const input of [undefined,"//evil.test","http://executive-abc-compassmarketin.vercel.app","https://executive-abc-compassmarketin.vercel.app.evil.test","https://executive-abc-compassmarketin.vercel.app?t=token","https://executive-abc-compassmarketin.vercel.app/other","https://executive-abc-compassmarketin.vercel.app@evil.test","https://wrong-project-compassmarketin.vercel.app","https://evil.test"]){
    assert.equal(executiveWorkspaceOrigin(true,input),"https://executive.compassmarketing.ai");
  }
});
