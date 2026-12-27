import test from "node:test";
import assert from "node:assert/strict";
import {foundationPostsFile,checkFoundationContract} from "../supabase/functions/content-drafter/foundation-blog.ts";
test("Silverback legacy layout still requires the matching repository contract",()=>{
 const paths={brand:"silverback",blog_format:"typescript",content_dir:"brands/silverback/content",adapter:"foundation_brand_content",blog_route:"/blog/{slug}"};
 const file="brands/silverback/content/blog/compass-posts.ts";
 assert.equal(foundationPostsFile(paths),file);
 for(const k of Object.keys(paths))assert.throws(()=>foundationPostsFile({...paths,[k]:"other"}));
 assert.throws(()=>foundationPostsFile({...paths,posts_file:""}));
 const c={...paths,version:1,keyword_provenance:true,blocks:true,seo_fields:true,posts_file:file};
 assert.equal(checkFoundationContract(c,paths),file);
 assert.throws(()=>checkFoundationContract({...c,posts_file:"other.ts"},paths));
});

import {validateContentEntry} from "../src/lib/content-adapters.ts";
test("the signed legacy site permits a paired generated article and image only on the exact paths",()=>{
 const adapter="foundation_brand_content";
 const paths={brand:"silverback",blog_format:"typescript",content_dir:"brands/silverback/content",adapter,blog_route:"/blog/{slug}"};
 const file=foundationPostsFile(paths), image="public/blog/images/water-heater-123456789abc.webp";
 const accepts=(files,p=paths)=>validateContentEntry(adapter,p,files,[]).ok;
 assert.ok(accepts([file,image]));
 for(const k of Object.keys(paths))assert.equal(accepts([file,image],{...paths,[k]:"other"}),false);
 for(const files of [[image],[file,"src/app/page.tsx"],[file.replace("compass-posts","index")]])assert.equal(accepts(files),false);
});
