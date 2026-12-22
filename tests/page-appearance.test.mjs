import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { emptyPageAppearance, normalizePageAppearance, validatePageCSS, compilePageAppearance } from "../lib/page-appearance.ts";

test("legacy themes and malformed imports default to no enabled styles", () => {
  assert.deepEqual(normalizePageAppearance(undefined), emptyPageAppearance());
  assert.deepEqual(normalizePageAppearance({layers:{unknown:{enabled:true,css:"*{}"}}}), emptyPageAppearance());
});
test("round trips enabled state, independent saved copies and unmodified raw CSS", () => {
  const raw = {enabled:true,layers:{online:{enabled:true,css:"a{}",schemes:[{id:"one",name:" 原版 ",css:"a{}"},{id:"two",name:"副本",css:"b{}"}]},offline:{enabled:false,css:"c{}",schemes:[]}}};
  const s = normalizePageAppearance(JSON.parse(JSON.stringify(raw)));
  assert.equal(s.layers.online.schemes[0].name,"原版");
  assert.equal(s.layers.online.schemes[1].css,"b{}");
  assert.equal(s.layers.offline.css,"c{}");
  assert.equal(s.layers.offline.enabled,false);
});
test("native scoping preserves complex CSS, strings, nesting, commas and conditional at-rules", () => {
  const css = ':scope { --color: pink; }\n@media (min-width: 1px) { :is(.a,.b) > .c::before { content: "a{b},@font-face"; background: url("https://example.com/a,b.png"); } }\n.a { & > .b { color: red; } }';
  assert.equal(validatePageCSS(css),null);
  const result = compilePageAppearance({enabled:true,layers:{online:{enabled:true,css,schemes:[]}}});
  assert.ok(result.includes(css));
  assert.match(result,/^@scope \(\[data-appearance-page="online"\]\) to \(:scope \[data-appearance-page\]\)/);
});
test("invalid or escaping input fails closed; global registrations belong in global CSS", () => {
  for(const css of ['} body {color:red}', 'a{color:red', 'a{content:"oops}', '/*oops', '@import "x";', '@media all { @keyframes x { from{opacity:0} } }', '@font-face{font-family:x}', '@\\6b eyframes x {}']){
    assert.ok(validatePageCSS(css),css);
    assert.equal(compilePageAppearance({enabled:true,layers:{online:{enabled:true,css,schemes:[]}}}),"");
  }
});
test("disabled layers, global toggle, and part isolation", () => {
  const val = {enabled:true,layers:{online:{enabled:true,css:".x{color:red}",schemes:[]},offline:{enabled:false,css:".x{color:blue}",schemes:[]},thought:{enabled:true,css:":scope{opacity:.9}",schemes:[]}}};
  const css = compilePageAppearance(val);
  assert.match(css,/data-appearance-page="online"/);
  assert.match(css,/data-appearance-part="thought"/);
  assert.doesNotMatch(css,/data-appearance-page="offline"/);
  assert.equal(compilePageAppearance({...val,enabled:false}),"");
});
test("scope hooks include portaled settings, all reasoning entry points, and side story modes", () => {
  const read = path => readFileSync(new URL("../"+path,import.meta.url),"utf8");
  const room=read("components/chat/chat-room.tsx"), side=read("components/chat/side-story-panel.tsx"), app=read("components/chat/phone-chat-app.tsx");
  assert.match(room,/data-appearance-page=\{showSettings \? undefined : offlineMode \? "offline" : "online"\}/);
  assert.match(room,/className="chat-settings-layer[^"]+" data-appearance-page="chat-settings"/);
  assert.equal(room.match(/data-appearance-part="reasoning"/g)?.length,3);
  assert.match(room,/data-appearance-part="thought"/);
  assert.match(side,/data-appearance-mode=\{active\?\.mode \?\? \(creating \? "create" : "list"\)\}/);
  assert.match(app,/data-appearance-page=\{!activeSession && !activeMascot \? activeTab : undefined\}/);
});
