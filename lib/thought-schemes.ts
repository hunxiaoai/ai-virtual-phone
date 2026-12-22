// Content schema only. The native chat protocol remains unchanged until binding
// and custom generation are implemented. Stable field IDs are not display labels.
export const NATIVE_THOUGHT_SCHEME_ID = "builtin-native";
export const THOUGHT_SCHEME_FORMAT = "float-thought-scheme";
export const THOUGHT_SCHEME_MAX_BYTES = 12 * 1024 * 1024;
export const THOUGHT_FIELD_KINDS = ["bar", "number", "short", "long", "tag"] as const;
export type ThoughtFieldKind = typeof THOUGHT_FIELD_KINDS[number];
export type ThoughtField = {
  id: string;
  name: string;
  kind: ThoughtFieldKind;
  enabled: boolean;
  prompt: string;
  min: number;
  max: number;
  color: string;
  maxLength: number;
};
export type ThoughtScheme = {
  id: string;
  name: string;
  enabled: boolean;
  prompt: string;
  fields: ThoughtField[];
};

function newId(): string {
  return typeof globalThis.crypto?.randomUUID === "function"
    ? globalThis.crypto.randomUUID()
    : `thought-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function newThoughtField(): ThoughtField {
  return { id: newId(), name: "新栏目", kind: "long", enabled: true, prompt: "", min: 0, max: 100, color: "#c9a6b2", maxLength: 200 };
}

export function nativeThoughtScheme(): ThoughtScheme {
  const base = { enabled: true, min: 0, max: 100, maxLength: 200 };
  return {
    id: NATIVE_THOUGHT_SCHEME_ID, name: "原生默认", enabled: true,
    prompt: "根据人物设定、当前情境及此前状态，记录角色真实的内心和状态变化。",
    fields: [
      { ...base, id: "affinity", name: "好感度", kind: "bar", prompt: "角色对用户的好感程度。", color: "#d4aab4" },
      { ...base, id: "possessiveness", name: "占有欲", kind: "bar", prompt: "角色对用户的占有欲程度。", color: "#b5afd0" },
      { ...base, id: "anxiety", name: "焦虑值", kind: "bar", prompt: "角色当前的焦虑程度。", color: "#dcc59e" },
      { ...base, id: "inner-thought", name: "心声", kind: "long", prompt: "角色未说出口的真实想法。", color: "#808080" },
    ],
  };
}

export function newThoughtScheme(): ThoughtScheme {
  return { id: newId(), name: "新心声方案", enabled: true, prompt: "", fields: [] };
}

export function copyThoughtScheme(scheme: ThoughtScheme, name = `${scheme.name.slice(0, 117)} 副本`): ThoughtScheme {
  return { ...scheme, id: newId(), name, fields: scheme.fields.map(field => ({ ...field, id: newId() })) };
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("方案数据格式错误");
  return value as Record<string, unknown>;
}
function str(value: unknown, label: string, max: number, allowEmpty = false): string {
  if (typeof value !== "string" || value.length > max || (!allowEmpty && !value.trim())) throw new Error(`${label}无效（最多 ${max} 字符）`);
  return allowEmpty ? value : value.trim();
}
function id(value: unknown): string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(value)) throw new Error("方案或栏目 ID 无效");
  return value;
}
function bool(value: unknown): boolean {
  if (typeof value !== "boolean") throw new Error("启用状态无效");
  return value;
}
function num(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1e9) throw new Error(`${label}必须为有效数字（绝对值不超过 10 亿）`);
  return value;
}

function parseField(value: unknown): ThoughtField {
  const f = record(value);
  const kind = f.kind as ThoughtFieldKind;
  if (!THOUGHT_FIELD_KINDS.includes(kind)) throw new Error("未知栏目类型");
  const min = num(f.min, "最小值");
  const max = num(f.max, "最大值");
  if (min >= max) throw new Error("最大值必须大于最小值");
  if (typeof f.color !== "string" || !/^#[0-9a-f]{6}$/i.test(f.color)) throw new Error("颜色须使用六位十六进制值");
  const maxLength = num(f.maxLength, "文字长度");
  if (!Number.isInteger(maxLength) || maxLength < 1 || maxLength > 16000) throw new Error("文字长度须为 1–16000 的整数");
  return { id: id(f.id), name: str(f.name, "栏目名称", 120), kind, enabled: bool(f.enabled), prompt: str(f.prompt, "栏目提示词", 16000, true), min, max, color: f.color, maxLength };
}

export function validateThoughtScheme(value: unknown): ThoughtScheme {
  const s = record(value);
  if (!Array.isArray(s.fields) || s.fields.length > 100) throw new Error("每个方案最多支持 100 个栏目");
  const fields = s.fields.map(parseField);
  if (new Set(fields.map(f => f.id)).size !== fields.length) throw new Error("栏目 ID 重复");
  return { id: id(s.id), name: str(s.name, "方案名称", 120), enabled: bool(s.enabled), prompt: str(s.prompt, "整体提示词", 16000, true), fields };
}

export function validateCustomThoughtSchemes(value: unknown): ThoughtScheme[] {
  if (!Array.isArray(value)) throw new Error("心声方案库格式错误");
  const schemes = value.map(validateThoughtScheme);
  if (schemes.some(s => s.id === NATIVE_THOUGHT_SCHEME_ID) || new Set(schemes.map(s => s.id)).size !== schemes.length) throw new Error("方案 ID 重复或占用原生 ID");
  return schemes;
}

export function importThoughtScheme(raw: string): ThoughtScheme {
  if (new TextEncoder().encode(raw).length > THOUGHT_SCHEME_MAX_BYTES) throw new Error("方案文件过大（最多 12 MB）");
  const data = record(JSON.parse(raw));
  if (data.format !== THOUGHT_SCHEME_FORMAT || data.version !== 1) throw new Error("请选择本应用导出的心声方案 JSON（v1）");
  const original = validateThoughtScheme(data.scheme);
  return copyThoughtScheme(original, original.name);
}

export function exportThoughtScheme(scheme: ThoughtScheme): string {
  return JSON.stringify({ format: THOUGHT_SCHEME_FORMAT, version: 1, scheme: validateThoughtScheme(scheme) }, null, 2);
}

export function moveThoughtField(fields: ThoughtField[], index: number, offset: -1 | 1): ThoughtField[] {
  const target = index + offset;
  if (index < 0 || index >= fields.length || target < 0 || target >= fields.length) return fields;
  const next = [...fields];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}
