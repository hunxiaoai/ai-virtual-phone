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
