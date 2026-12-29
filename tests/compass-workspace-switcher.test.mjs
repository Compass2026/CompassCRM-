import {test} from "node:test";
import assert from "node:assert/strict";
import { EXECUTIVE_WORKSPACE_ORIGIN } from "../src/lib/compass-workspace-switcher.ts";

test("Executive OS switcher origin is the fixed canonical HTTPS origin",()=>{
  assert.equal(EXECUTIVE_WORKSPACE_ORIGIN,"https://executive.compassmarketing.ai");
  const url = new URL(EXECUTIVE_WORKSPACE_ORIGIN);
  assert.deepEqual([url.protocol,url.hostname,url.pathname,url.username,url.password,url.search,url.hash],["https:","executive.compassmarketing.ai","/","","","",""]);
});
