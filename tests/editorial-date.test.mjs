import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editorialDate } from '../supabase/functions/content-drafter/editorial-date.ts';
test('editorial date is optional and permits valid past dates without changing fallback',()=>{
  assert.equal(editorialDate(null,'2026-12-11'),'2026-12-11');
  assert.equal(editorialDate('2026-10-19','2026-12-11'),'2026-10-19');
  assert.equal(editorialDate('2024-02-29','2026-12-11'),'2024-02-29');
});
test('malformed, nonexistent and future editorial dates refuse',()=>{
  for(const bad of ['2026-02-29','2026-11-31','2027-01-01','October 19','2026-1-1',42,{}])
    assert.throws(()=>editorialDate(bad,'2026-12-11'),/valid article display date/);
});
