import assert from "node:assert/strict";

async function checkDemoGameView(page,name){
  const hero=page.locator('[data-game-view="demo-'+name+'"]');
  await hero.waitFor();
  assert.equal(await page.locator('[data-game-preview="fictional-connect"]').count(),1);
  assert.equal(await hero.evaluate(node=>getComputedStyle(node).backgroundColor),"rgb(16, 43, 78)");
  assert.equal(await hero.locator("h1").evaluate(node=>getComputedStyle(node).color),"rgb(255, 255, 255)");
  assert.ok(await hero.locator("h1").evaluate(node=>parseFloat(getComputedStyle(node).fontSize)>=32&&Number(getComputedStyle(node).fontWeight)>=800));
  assert.ok(await page.getByRole("navigation",{name:"Compass Connect preview navigation"}).getByRole("button").evaluateAll(nodes=>nodes.every(node=>node.getBoundingClientRect().height>=44)));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,"horizontal overflow: "+name);
}

// Exercise the protected Next app using the existing isolated authenticated
// Playwright team context. No customer data, provider or network sends.
export async function verifyConnectTemplatePreview(page,base,shot){
  const nav=page.getByRole("navigation",{name:"Compass Connect preview navigation"});
  const accountability=page.getByRole("region",{name:"Lead accountability"});
  const scorecard=page.getByRole("region",{name:"Manager scorecard"});
  const briefing=page.getByRole("region",{name:"Trek daily briefing"});
  const onboarding=page.getByRole("region",{name:"Guided onboarding"});
  const viewport=page.viewportSize();
  try {
    await page.setViewportSize({width:1440,height:960});
    await page.goto(base+"/connect-demo",{waitUntil:"networkidle"});
    await page.getByText("FICTIONAL SALES DEMO",{exact:true}).waitFor();
    assert.equal(await nav.getByRole("button").count(),7);
    for(const name of ["Dashboard","Contacts","Inbox","Pipeline","Calendar","Campaigns","Marketing"]){
      await nav.getByRole("button",{name,exact:true}).click();
      await checkDemoGameView(page,name);
      await shot(page,"gamify-connect-"+name.toLowerCase()+"-desktop");
    }
    await nav.getByRole("button",{name:"Dashboard",exact:true}).click();
    await accountability.getByRole("heading",{name:"Never miss a lead"}).waitFor();
    assert.match(await accountability.innerText(),/response overdue\s+2/i);
    assert.match(await accountability.innerText(),/unassigned\s+1/i);
    await scorecard.getByRole("heading",{name:"Manager scorecard"}).waitFor();
    assert.match(await scorecard.innerText(),/Booked revenue/);
    await scorecard.getByText("Customer wait from intake: 18 min",{exact:true}).waitFor();
    await scorecard.getByText("5 verified first outreach · 3 no recorded response · 0 unknown",{exact:true}).waitFor();
    assert.equal(await scorecard.getByText("Mean from assignment",{exact:true}).count(),2);
    assert.match(await briefing.innerText(),/2\s*overdue/i);
    await briefing.getByRole("button",{name:"Open Trek"}).click();
    await page.getByText("Good afternoon. Here’s where to focus.",{exact:true}).waitFor();
    await page.getByRole("button",{name:"Close Trek"}).click();
    await accountability.getByRole("button",{name:/unassigned/i}).click();
    await page.getByRole("button",{name:/Casey Bell/}).click();
    await page.getByText("Response accountability",{exact:true}).waitFor();
    await page.getByText("Overdue: response required",{exact:true}).waitFor();
    await page.getByLabel("Assign owner").selectOption("Jamie");
    await nav.getByRole("button",{name:"Dashboard",exact:true}).click();
    assert.match(await accountability.innerText(),/unassigned\s+0/i);
    assert.match(await accountability.innerText(),/response overdue\s+2/i,"reassignment must not reset the response deadline");
    await scorecard.getByText("Customer wait from intake: 18 min",{exact:true}).waitFor();
    await shot(page,"connect-flagship-accountability-desktop");
    await page.getByRole("button",{name:"Demo settings"}).click();
    await onboarding.getByRole("heading",{name:"Guided onboarding"}).waitFor();
    await onboarding.getByRole("button",{name:"Run fictional contact import preview"}).click();
    assert.match(await onboarding.innerText(),/Sample row 1:\s*ready/);
    assert.match(await onboarding.innerText(),/Sample row 2:\s*duplicate/);
    assert.match(await onboarding.innerText(),/Sample row 3:\s*invalid/);
    await onboarding.getByText("No contacts stored and no consent inferred.").waitFor();
    await page.getByRole("button",{name:"Reset demo"}).click();
    assert.match(await accountability.innerText(),/unassigned\s+1/i);
    await page.setViewportSize({width:390,height:844});
    for(const name of ["Dashboard","Contacts","Inbox","Pipeline","Calendar","Campaigns","Marketing"]){
      await nav.getByRole("button",{name,exact:true}).click();
      await checkDemoGameView(page,name);
      await shot(page,"gamify-connect-"+name.toLowerCase()+"-mobile");
    }
    await nav.getByRole("button",{name:"Dashboard",exact:true}).click();
    await shot(page,"connect-flagship-accountability-mobile");
    await page.getByRole("link",{name:"Open clean baseline"}).click();
    await page.getByText("CLEAN BASELINE PREVIEW",{exact:true}).waitFor();
    await checkDemoGameView(page,"Dashboard");
    assert.match(await accountability.innerText(),/unassigned\s+0/i);
    assert.match(await accountability.innerText(),/No response deadline or internal escalation is configured/);
    await scorecard.getByText("No staff or verified outcomes yet. Performance appears after setup.",{exact:true}).waitFor();
    assert.match(await briefing.innerText(),/No verified business activity yet/);
    await page.getByRole("button",{name:"Demo settings"}).click();
    await page.getByText("No provider connected; outbound messaging, AI actions and billing are disabled.",{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,"clean mobile settings overflow");
  } finally {
    if(viewport) await page.setViewportSize(viewport);
  }
}
