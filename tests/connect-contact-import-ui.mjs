// Runs inside existing real CRM Lite Playwright/PG replay, no new providers.
import assert from "node:assert/strict";
export async function verifyCanonicalContactImport({team,other,managerPage,port,clientA,clientB,sql}){
  const base=`http://localhost:${port}`;
  const url=`${base}/connect-contact-import/${clientA}`;
  const domain="harbor-ui@example.test";
  const phone="+12025550181";
  const contactsBefore=sql(`select count(*) from contacts where client_id='${clientA}'`);
  const inquiriesBefore=sql(`select count(*) from inquiries where client_id='${clientA}'`);
  const consentBefore=sql(`select count(*) from communication_consents where client_id='${clientA}'`);
  const alertsBefore=sql(`select count(*) from notification_jobs where client_id='${clientA}'`);
  const foreignBefore=sql(`select count(*) from contacts where client_id='${clientB}'`);
  await team.goto(`${base}/connect-workspace/${clientA}`,{waitUntil:"networkidle"});
  await team.getByRole("link",{name:"Import contacts"}).click();
  await team.getByRole("heading",{name:/Contact import ·/}).waitFor();
  await team.getByLabel("Contact CSV").fill(`name,email,phone\nHarbor synthetic,${domain},${phone}\nHarbor synthetic,${domain},${phone}\nInvalid,,bad\nConflict one,conflict-harbor@example.test,+12025550182\nConflict two,conflict-harbor@example.test,+12025550183`);
  await team.getByRole("button",{name:"Preview contact import"}).click();
  const preview=team.getByRole("region",{name:"Contact import preview"});
  await preview.waitFor();
  assert.match(await preview.locator("[data-import-row='1']").innerText(),/Ready/);
  assert.match(await preview.locator("[data-import-row='2']").innerText(),/Duplicate/);
  assert.match(await preview.locator("[data-import-row='3']").innerText(),/Invalid/);
  assert.match(await preview.locator("[data-import-row='4']").innerText(),/Review conflict/);
  assert.match(await preview.locator("[data-import-row='5']").innerText(),/Review conflict/);
  assert.equal(sql(`select count(*) from contacts where client_id='${clientA}'`),contactsBefore,"preview is contact read-only");
  // An actual edit must close the confirmation gate, even though HTML
  // normalizes textarea line endings on submission.
  const csvInput=team.getByLabel("Contact CSV");
  const reviewedCsv=await csvInput.inputValue();
  await csvInput.fill(reviewedCsv.replace("Harbor synthetic","Harbor edited"));
  await team.getByRole("alert").filter({hasText:"CSV changed. Preview the revised CSV again."}).waitFor();
  assert.equal(await team.getByRole("checkbox",{name:/I approve importing ready rows only/}).count(),0);
  await csvInput.fill(reviewedCsv);
  await team.getByRole("button",{name:"Preview contact import"}).click();
  await preview.getByRole("checkbox",{name:/I approve importing ready rows only/}).check();
  await team.getByRole("button",{name:"Import 1 ready contact"}).click();
  await team.getByRole("status").filter({hasText:"Import complete: 1 contact added. No lead or consent created."}).waitFor();
  assert.equal(sql(`select count(*) from contacts where client_id='${clientA}' and source='import' and email='${domain}' and phone_e164='${phone}'`),"1");
  await team.reload({waitUntil:"networkidle"});
  await team.getByLabel("Contact CSV").fill(`name,email,phone\nHarbor synthetic,${domain},${phone}`);
  await team.getByRole("button",{name:"Preview contact import"}).click();
  await preview.getByText("No ready rows.",{exact:false}).waitFor();
  assert.match(await preview.locator("[data-import-row='1']").innerText(),/Duplicate/);
  assert.equal(await team.getByRole("button",{name:/Import .* ready contact/}).count(),0);
  assert.equal(sql(`select count(*) from contacts where client_id='${clientA}'`),String(Number(contactsBefore)+1));
  assert.equal(sql(`select count(*) from inquiries where client_id='${clientA}'`),inquiriesBefore);
  assert.equal(sql(`select count(*) from communication_consents where client_id='${clientA}'`),consentBefore);
  assert.equal(sql(`select count(*) from notification_jobs where client_id='${clientA}'`),alertsBefore);
  assert.equal(sql(`select count(*) from contacts where client_id='${clientB}'`),foreignBefore);
  const denied=await other.goto(url,{waitUntil:"networkidle"});
  assert.equal(denied.status(),404);
  assert.equal(await other.getByRole("button",{name:"Preview contact import"}).count(),0);
  if(managerPage){
    const deniedManager=await managerPage.goto(url,{waitUntil:"networkidle"});
    assert.equal(deniedManager.status(),404,"staff gets no broad team contact grant");
    assert.equal(await managerPage.getByRole("button",{name:"Preview contact import"}).count(),0);
  }
}
