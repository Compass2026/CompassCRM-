import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preparePublication } from '../supabase/functions/content-drafter/publication.ts';
import { validateContentEntry } from '../src/lib/content-adapters.ts';
const release = {
  draft_id: 'draft', client_id: 'client', version: 1, keyword_id: 'keyword',
  title: 'A training plan', slug: 'training-plan', meta_title: 'Training Plan', meta_description: 'Plan the session.',
  h1: 'A training plan', tldr: 'Plan the session. Review the workplace.', body_markdown: '## Preparation\n\nReview the workplace.',
  cta: { text: 'Contact us', url: null }, internal_links: [],
  hero: { asset_id: 'asset', content_hash: 'a'.repeat(64), alt: 'Checklist with "training" notes', kind: 'social_post', illustrative: true,
    mime_type: 'image/png', width: 1536, height: 1024, size_bytes: 3, storage_path: 'client/image.png' },
  destination: { site_id: 'site', url: 'https://example.test', repo_url: 'https://github.com/example/site', branch: 'main',
    content_adapter: 'markdown_blog', content_paths: { blog_dir: 'content/blog', blog_route: '/blog/{slug}' }, controlled_by_compass: true }
};
const contract = { version: 1, adapter: 'markdown_blog', keyword_provenance: true, markdown: true, seo_fields: true,
  tldr: true, hero_image: true, hero_image_dir: 'public/blog/images', hero_image_url_prefix: '/blog/images/' };
const read = { head: 'b'.repeat(40), repo_url: release.destination.repo_url, branch: 'main',
  files: [{ path: 'compass-blog.json', content: JSON.stringify(contract) }] };
const hash = 'sha256:' + 'c'.repeat(64);
const bytes = { base64: 'YWJj' };
test('reviewed historical display date preserves the actual update date', () => {
  const historical = { ...release, structured_data: { compass_editorial_date: '2026-10-19' } };
  const before = JSON.stringify(historical);
  const out = preparePublication(historical, hash, read, '2026-12-11', bytes);
  assert.match(out.files[0].content, /date: "2026-10-19"/);
  assert.match(out.files[0].content, /updated: "2026-12-11"/);
  assert.equal(JSON.stringify(historical), before);
  assert.throws(() => preparePublication({ ...historical, structured_data: { compass_editorial_date: '2026-12-12' } }, hash, read, '2026-12-11', bytes), /no later than publication/);
});
test('Markdown delivery preserves summary and exact hero in one article commit', () => {
  const out = preparePublication(release, hash, read, '2026-10-19', bytes);
  assert.equal(out.files.length, 2);
  assert.match(out.files[0].content, /date: "2026-10-19"/);
  assert.match(out.files[0].content, /tldr: "Plan the session\. Review the workplace\."/);
  const hero = JSON.parse(out.files[0].content.split('\n').find(x => x.startsWith('hero_image: ')).slice(12));
  assert.equal(hero.alt, release.hero.alt);
  assert.equal(hero.illustrative, true);
  assert.equal(hero.src, out.hero_src);
  assert.equal(out.files[1].encoding, 'base64');
  assert.equal(out.tldr_mode, 'slot');
  assert.equal(validateContentEntry('markdown_blog', release.destination.content_paths, out.files.map(x=>x.path)).ok, true);
  const committed = { ...read, files: [...read.files, out.files[0], { path: out.files[1].path, size: 3 }] };
  assert.equal(preparePublication(release, hash, committed, '2026-10-19').already_present, true);
  assert.throws(()=>preparePublication(release,hash,{...read,files:[...read.files,out.files[0]]},'2026-10-19',bytes),/hero image is missing/);
});
test('Markdown image grants require matching article and reject unrelated files', () => {
  const img = 'public/blog/images/training-plan-aaaaaaaaaaaa.png';
  const p = release.destination.content_paths;
  assert.equal(validateContentEntry('markdown_blog', p, [img]).ok, false);
  assert.equal(validateContentEntry('markdown_blog', p, ['content/blog/other.mdx',img]).ok, false);
  assert.equal(validateContentEntry('markdown_blog', p, ['content/blog/training-plan.mdx',img,'src/app/page.tsx']).ok, false);
  assert.equal(validateContentEntry('markdown_blog', p, ['content/blog/training-plan.mdx',img],['content/blog/old.mdx']).ok, false);
});
test('summary and hero together fail closed until site opts into both features', () => {
  const old = { ...read, files:[{path:'compass-blog.json', content:JSON.stringify({...contract,tldr:false})}] };
  assert.throws(()=>preparePublication(release,hash,old,'2026-10-19',bytes),/TL;DR upgrade/);
});
