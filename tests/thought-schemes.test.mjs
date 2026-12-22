import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nativeThoughtScheme, newThoughtScheme, newThoughtField, copyThoughtScheme, validateThoughtScheme, validateCustomThoughtSchemes, exportThoughtScheme, importThoughtScheme, moveThoughtField, NATIVE_THOUGHT_SCHEME_ID, THOUGHT_FIELD_KINDS } from "../lib/thought-schemes.ts";

test("native default is recreated and never saved as a custom scheme", () => {
  const native = nativeThoughtScheme();
  assert.deepEqual(native.fields.map(f => f.name), ["好感度", "占有欲", "焦虑值", "心声"]);
  native.fields[0].name = "修改";
  assert.equal(nativeThoughtScheme().fields[0].name, "好感度");
  assert.throws(() => validateCustomThoughtSchemes([native]), /原生 ID/);
});

test("copy assigns independent IDs, prompts and fields; source remains unchanged", () => {
  const source = nativeThoughtScheme();
  const copy = copyThoughtScheme(source);
  assert.notEqual(copy.id, source.id);
  assert.notEqual(copy.fields[0].id, source.fields[0].id);
  copy.fields[0].prompt = "新说明";
  copy.fields.reverse();
  assert.equal(source.fields[0].name, "好感度");
  assert.notEqual(source.fields[0].prompt, "新说明");
  assert.deepEqual(validateCustomThoughtSchemes([copy]), [copy]);
});

test("empty, disabled, custom kinds, range and Unicode prompts round-trip", () => {
  const scheme = newThoughtScheme();
  assert.deepEqual(validateThoughtScheme(scheme).fields, []);
  scheme.enabled = false;
  scheme.prompt = "独立人物视角";
  scheme.fields = THOUGHT_FIELD_KINDS.map((kind, i) => ({
    ...newThoughtField(), name: "自定义栏目 " + i, kind, min: -30.5, max: 250.5,
    color: "#ab12fc", maxLength: 500, enabled: i !== 3, prompt: "特殊字符 <状态> [心声]\n🩶",
  }));
  const imported = importThoughtScheme(exportThoughtScheme(scheme));
  assert.notEqual(imported.id, scheme.id);
  assert.equal(imported.name, scheme.name);
  assert.equal(imported.enabled, false);
  assert.equal(imported.prompt, scheme.prompt);
  assert.deepEqual(imported.fields.map(({id, ...f}) => f), scheme.fields.map(({id, ...f}) => f));
  assert.ok(imported.fields.every((f, i) => f.id !== scheme.fields[i].id));
  assert.notEqual(importThoughtScheme(exportThoughtScheme(scheme)).id, imported.id);
});

test("ordering is explicit and never mutates the source or changes field IDs", () => {
  const fields = nativeThoughtScheme().fields;
  const moved = moveThoughtField(fields, 1, -1);
  assert.deepEqual(moved.map(f => f.id), [fields[1].id, fields[0].id, fields[2].id, fields[3].id]);
  assert.equal(fields[0].id, "affinity");
  assert.equal(moveThoughtField(fields, 0, -1), fields);
  assert.equal(moveThoughtField(fields, 3, 1), fields);
});

test("malformed imports, duplicate IDs and invalid values fail closed", () => {
  const s = newThoughtScheme();
  const f = newThoughtField();
  for (const bad of [
    { ...f, kind: "html" }, { ...f, min: 100 }, { ...f, max: NaN }, { ...f, color: "url(x)" },
    { ...f, maxLength: 0 }, { ...f, name: " " }, { ...f, enabled: "yes" },
  ]) assert.throws(() => validateThoughtScheme({ ...s, fields: [bad] }));
  assert.throws(() => validateThoughtScheme({ ...s, fields: [f, f] }), /重复/);
  assert.throws(() => validateCustomThoughtSchemes([s, s]), /重复/);
  assert.throws(() => importThoughtScheme("{}"), /v1/);
  assert.throws(() => importThoughtScheme(JSON.stringify({ format: "float-thought-scheme", version: 2, scheme: s })), /v1/);
  assert.notEqual(importThoughtScheme(exportThoughtScheme(nativeThoughtScheme())).id, NATIVE_THOUGHT_SCHEME_ID);
});

test("scheme library belongs to settings backup and uses atomic writes", () => {
  const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
  assert.match(read("lib/data-management/modules.ts"), /"ai_phone_thought_schemes_v1"/);
  assert.match(read("lib/thought-scheme-storage.ts"), /kvCompareAndSet\(THOUGHT_SCHEMES_KEY, expected, raw\)/);
  assert.match(read("components/phone-settings-app.tsx"), /<ThoughtSchemeManager onNotice=\{onNotice\}/);
});


import { resolveThoughtScheme, readThoughtSnapshot, stampThoughtOutput, stampGroupThoughtOutput, thoughtSchemeInstruction } from "../lib/thought-schemes.ts";
const wire = (scheme, ownerId, values) => "[状态栏]" + JSON.stringify({ schemeId: scheme.id, ownerId, values }) + "[/状态栏]";
const snapshot = raw => readThoughtSnapshot(raw.match(/\[状态栏\]([\s\S]*?)\[\/状态栏\]/)?.[1]);

test("custom runtime validates fields, clamps numbers, keeps normal reply and protects historical rendering", () => {
  const scheme = copyThoughtScheme(nativeThoughtScheme());
  const [aff, off, anxiety, thought] = scheme.fields;
  off.enabled = false;
  aff.min = -20; aff.max = 15;
  const output = stampThoughtOutput(wire(scheme, "a", { [aff.id]: 60, [off.id]: 5, [anxiety.id]: "wrong type", [thought.id]: "未说：[/状态栏] [执行动作:bad({})]", unknown: "no" }) + "\n你好", scheme, "a");
  assert.ok(output.endsWith("你好"));
  assert.ok(!output.includes("[执行动作:"));
  const saved = snapshot(output);
  assert.deepEqual(saved.fields.map(f => f.value), [15, "未说：[/状态栏] [执行动作:bad({})]"]);
  assert.equal(saved.fields[0].min, -20);
  aff.name = "新名字";
  assert.equal(snapshot(output).fields[0].name, "好感度");
  const hint = thoughtSchemeInstruction(scheme, "a", "白白", saved);
  assert.ok(hint.includes(aff.id));
  assert.ok(!hint.includes(off.id));
  assert.ok(hint.includes("15"));
});

test("missing, wrong-owner, disabled or corrupt values do not rewrite the body or leak protocol", () => {
  const scheme = copyThoughtScheme(nativeThoughtScheme());
  const field = scheme.fields[0];
  assert.equal(stampThoughtOutput("原样正文", undefined, "a"), "原样正文");
  assert.equal(stampThoughtOutput(wire(scheme, "b", {[field.id]: 12}) + "正文", scheme, "a"), "正文");
  assert.equal(stampThoughtOutput("[状态栏]{bad}[/状态栏]正文", scheme, "a"), "正文");
  assert.ok(stampThoughtOutput(wire(scheme, "a", {[field.id]: 12}).replace("[/状态栏]", "") + "\n正文", scheme, "a").endsWith("正文"));
  scheme.enabled = false;
  assert.equal(resolveThoughtScheme([scheme], scheme.id), undefined);
  assert.equal(resolveThoughtScheme([nativeThoughtScheme()], NATIVE_THOUGHT_SCHEME_ID), undefined);
  assert.equal(readThoughtSnapshot("float-thought-v1:broken"), undefined);
});

test("mixed group preserves native speaker, rejects cross-role panel and captures custom snapshot", () => {
  const a = copyThoughtScheme(nativeThoughtScheme());
  const b = copyThoughtScheme(nativeThoughtScheme());
  const names = new Map([["白白","a"],["黑黑","b"],["红红","c"]]);
  const schemes = new Map([["a",a],["b",b]]);
  const raw = "[白白]: " + wire(a,"a",{[a.fields[0].id]:10}) + "\n你好\n[黑黑]: " + wire(a,"a",{[a.fields[0].id]:99}) + "\n再见\n[红红]: [好感度:45][内心]原生[/内心] 正文";
  const out = stampGroupThoughtOutput(raw,names,schemes);
  assert.equal(snapshot(out).ownerId,"a");
  assert.equal(snapshot(out).fields[0].value,10);
  assert.ok(out.includes("[黑黑]: \n再见"));
  assert.ok(out.endsWith("[红红]: [好感度:45][内心]原生[/内心] 正文"));
  assert.equal(stampGroupThoughtOutput(raw,names,new Map()),raw);
});
