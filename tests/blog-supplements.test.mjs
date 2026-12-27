import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync(new URL('../supabase/migrations/20261227050000_scoped_blog_supplements.sql', import.meta.url), 'utf8');
test('supplements are private and never seeded by a migration', () => {
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on blog_media.supplemental_releases from public,anon,authenticated,service_role/);
  assert.doesNotMatch(sql, /insert into|security definer|grant [^;]+ to (public|anon|authenticated)/i);
});
test('each approval is exact, due and restricted to its local month', () => {
  for (const field of ['client_id','draft_id','draft_version','release_hash','scheduled_at']) {
    assert.ok(sql.includes('s.'+field+'=p.'+field), field);
  }
  assert.ok(sql.includes('s.publication_id=p.id'));
  assert.ok(sql.includes("s.site_id::text=p.snapshot->'destination'->>'site_id'"));
  assert.ok(sql.includes("p.status='queued' and s.revoked_at is null"));
  assert.ok(sql.includes('s.scheduled_at<=as_of'));
  assert.equal(sql.match(/at time zone 'America\/Chicago'/g)?.length, 2);
  assert.ok(sql.includes('and not blog_media.has_supplement(p,now())'));
});
