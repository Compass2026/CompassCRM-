import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const css=readFileSync(new URL("../src/app/agency-game.css",import.meta.url),"utf8");
const token=(name)=>css.match(new RegExp("--game-"+name+":\\s*(#[0-9A-Fa-f]{6});"))?.[1];
const luminance=(hex)=>{
  assert.ok(hex,"design token exists");
  const rgb=hex.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;
};
const ratio=(a,b)=>{const x=luminance(token(a)),y=luminance(token(b));return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};

test("agency visual system uses agreed palette and normal-text AA contrast",()=>{
  assert.equal(token("navy"),"#102B4E");
  assert.equal(token("ground"),"#E8F2FF");
  assert.equal(token("orange"),"#C64B10");
  assert.equal(token("orange-soft"),"#FFF0D9");
  for(const [a,b] of [["navy","ground"],["navy","white"],["white","orange"],["navy","orange-soft"],["muted","ground"],["muted","white"],["teal","teal-soft"],["green","green-soft"],["violet","violet-soft"],["gold","gold-soft"],["red","red-soft"]]){
    assert.ok(ratio(a,b)>=4.5,a+" on "+b+" contrast "+ratio(a,b));
  }
});
test("visual classes have minimum action size and reduced-motion support without global portal styles",()=>{
  assert.match(css,/\.compass-game-shell \.game-action \{[\s\S]*?min-height: 48px/);
  assert.match(css,/prefers-reduced-motion: reduce/);
  assert.doesNotMatch(css,/(?:^|\n)\s*(?:html|body|:root)\s*\{/);
});
