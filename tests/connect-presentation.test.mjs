import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unifiedConnectPresentation } from '../src/lib/connect-presentation.ts';
const opted = '00000000-0000-4000-b000-00000000000a';
const other = '00000000-0000-4000-b000-00000000000b';
test('unified Connect presentation is exact, explicit, default off and tenant scoped', () => {
  assert.equal(unifiedConnectPresentation(opted, opted), true);
  assert.equal(unifiedConnectPresentation(opted, opted.toUpperCase()), true);
  for (const invalid of [undefined, '', '*', 'true', `${opted},${other}`, ' '+opted, other]) {
    assert.equal(unifiedConnectPresentation(opted, invalid), false);
  }
  assert.equal(unifiedConnectPresentation(other, opted), false);
  assert.equal(unifiedConnectPresentation('not-a-uuid', 'not-a-uuid'), false);
});
