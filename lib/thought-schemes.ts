// Content schema and opt-in chat runtime. Stable field IDs are not display labels.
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

// Chat runtime: the stored snapshot is deliberately independent of the editable
// scheme library. The existing display-only [状态栏] transport is reused.
export const THOUGHT_SNAPSHOT_PREFIX = "float-thought-v1:";

export type ThoughtSnapshotField = Pick<ThoughtField, "id" | "name" | "kind" | "min" | "max" | "color" | "maxLength"> & { value: string | number };
export type ThoughtSnapshot = { schemeId: string; schemeName: string; ownerId: string; fields: ThoughtSnapshotField[] };

export function resolveThoughtScheme(schemes: ThoughtScheme[], schemeId?: string): ThoughtScheme | undefined {
  return schemes.find(s => s.id === schemeId && s.id !== NATIVE_THOUGHT_SCHEME_ID && s.enabled);
}

function fieldValue(field: Pick<ThoughtField, "kind" | "min" | "max" | "maxLength">, value: unknown): string | number | undefined {
  if (field.kind === "bar" || field.kind === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
    return Math.max(field.min, Math.min(field.max, value));
  }
  if (typeof value !== "string") return undefined;
  return value.trim().slice(0, field.maxLength);
}

export function readThoughtSnapshot(raw?: string): ThoughtSnapshot | undefined {
  if (!raw?.startsWith(THOUGHT_SNAPSHOT_PREFIX)) return undefined;
  try {
    const data = record(JSON.parse(decodeURIComponent(raw.slice(THOUGHT_SNAPSHOT_PREFIX.length))));
    const schemeId = id(data.schemeId);
    const schemeName = str(data.schemeName, "方案名称", 120);
    if (typeof data.ownerId !== "string" || !data.ownerId || data.ownerId.length > 256) return undefined;
    if (!Array.isArray(data.fields) || data.fields.length > 100) return undefined;
    const fields: ThoughtSnapshotField[] = [];
    for (const dataField of data.fields) {
      const input = record(dataField);
      const f = parseField({ ...input, enabled: true, prompt: "" });
      const value = fieldValue(f, input.value);
      if (value === undefined || fields.some(field => field.id === f.id)) return undefined;
      const { enabled: _enabled, prompt: _prompt, ...metadata } = f;
      fields.push({ ...metadata, value });
    }
    return { schemeId, schemeName, ownerId: data.ownerId, fields };
  } catch { return undefined; }
}

// Manual edits target the historical snapshot, never the current scheme library.
type NativeThoughtValue = { name: string; value: number };
export type ThoughtEditableMetadata = {
  statusPanel?: string;
  innerMonologue?: string;
  stateValues?: NativeThoughtValue[];
  freshStateValues?: NativeThoughtValue[];
  thoughtPanelEdited?: boolean;
};
export type ThoughtEditField = { key: string; label: string; value: string; kind: ThoughtFieldKind; min?: number; max?: number; maxLength?: number };
export function editableThoughtFields(message: ThoughtEditableMetadata, ownerId: string): ThoughtEditField[] {
  if (message.statusPanel?.startsWith(THOUGHT_SNAPSHOT_PREFIX)) {
    const snapshot = readThoughtSnapshot(message.statusPanel);
    if (!snapshot || snapshot.ownerId !== ownerId) return [];
    return snapshot.fields.map(f => ({ key: f.id, label: f.name, value: String(f.value), kind: f.kind, min: f.min, max: f.max, maxLength: f.maxLength }));
  }
  const fields: ThoughtEditField[] = (message.freshStateValues ?? message.stateValues ?? []).map((f, i) => ({
    key: `state-${i}`, label: f.name, value: String(f.value), kind: "number", min: 0, max: 100,
  }));
  if (message.statusPanel !== undefined) fields.push({ key: "native-panel", label: "状态栏内容", value: message.statusPanel, kind: "long", maxLength: Math.max(16000, message.statusPanel.length) });
  if (message.innerMonologue !== undefined) fields.push({ key: "native-thought", label: "心声", value: message.innerMonologue, kind: "long", maxLength: Math.max(16000, message.innerMonologue.length) });
  return fields;
}
export function thoughtEditFingerprint(message: ThoughtEditableMetadata): string {
  return JSON.stringify([message.statusPanel, message.innerMonologue, message.stateValues, message.freshStateValues, message.thoughtPanelEdited]);
}
export function applyThoughtEdit(message: ThoughtEditableMetadata, ownerId: string, values: Record<string, string>): ThoughtEditableMetadata {
  const fields = editableThoughtFields(message, ownerId);
  if (!fields.length || Object.keys(values).length !== fields.length || fields.some(f => !Object.hasOwn(values, f.key))) throw new Error("心声栏目已变化，请关闭后重新打开");
  const parsed = fields.map(f => {
    const value = values[f.key];
    if (typeof value !== "string") throw new Error(`${f.label}格式无效`);
    if (f.kind === "number" || f.kind === "bar") {
      const n = Number(value);
      if (!value.trim() || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()) || !Number.isFinite(n) || n < f.min! || n > f.max!) throw new Error(`${f.label}须在 ${f.min}–${f.max} 之间`);
      return n;
    }
    if (value.length > f.maxLength!) throw new Error(`${f.label}最多 ${f.maxLength} 字`);
    return value.trim();
  });
  const snapshot = readThoughtSnapshot(message.statusPanel);
  if (snapshot) {
    const next = { ...snapshot, fields: snapshot.fields.map((f, i) => ({ ...f, value: parsed[i] })) };
    return { statusPanel: THOUGHT_SNAPSHOT_PREFIX + encodeURIComponent(JSON.stringify(next)), thoughtPanelEdited: true };
  }
  const patch: ThoughtEditableMetadata = { thoughtPanelEdited: true };
  const states = message.freshStateValues ?? message.stateValues ?? [];
  const editedStates = states.map((f, i) => ({ ...f, value: parsed[i] as number }));
  if (states.length) {
    const byName = new Map((message.stateValues ?? []).map(f => [f.name, f]));
    editedStates.forEach(f => byName.set(f.name, f));
    patch.stateValues = [...byName.values()];
    if (message.freshStateValues !== undefined) patch.freshStateValues = editedStates;
  }
  fields.forEach((f, i) => {
    if (f.key === "native-panel" || f.key === "native-thought") {
      const value = parsed[i] as string;
      // These wrappers are reserved by the raw batch reconstruction format.
      if (/\[\/?(?:状态栏|内心)\]/.test(value)) throw new Error("请直接输入内容，不要添加状态栏或内心起止标记");
      if (f.key === "native-panel") patch.statusPanel = value;
      else patch.innerMonologue = value;
    }
  });
  return patch;
}

export function thoughtSchemeInstruction(scheme: ThoughtScheme, ownerId: string, characterName: string, previous?: ThoughtSnapshot): string {
  const fields = scheme.fields.filter(f => f.enabled);
  const owner = JSON.stringify({ name: characterName, ownerId, schemeId: scheme.id });
  if (!fields.length) return `角色 ${owner}：无启用栏目；不要输出状态值、内心或状态栏，只输出正文。`;
  const schema = fields.map(f => ({
    id: f.id, name: f.name, rule: f.prompt,
    type: f.kind === "bar" || f.kind === "number" ? "number" : "string",
    ...(f.kind === "bar" || f.kind === "number" ? { min: f.min, max: f.max } : { maxLength: f.maxLength }),
  }));
  const previousValues = previous?.ownerId === ownerId && previous.schemeId === scheme.id
    ? Object.fromEntries(previous.fields.filter(f => fields.some(current => current.id === f.id && current.kind === f.kind)).map(f => [f.id, f.value]))
    : {};
  return [
    `角色 ${owner} 的专属心声方案：${scheme.name}`,
    scheme.prompt,
    "仅根据已发生剧情、人物设定和当前互动更新；不要把心声当作发给用户的聊天正文。",
    "栏目定义（键必须是 id，不是名称）：", JSON.stringify(schema),
    "该角色此前最近一次有效栏目值（空对象表示未有历史；不要凭空声称有旧值）：", JSON.stringify(previousValues),
    `每轮正文前只输出一次 [状态栏]{"ownerId":${JSON.stringify(ownerId)},"schemeId":${JSON.stringify(scheme.id)},"values":{...}}[/状态栏]。`,
    "values 使用严格 JSON 对象，逐一填写启用栏目，数字不加引号，文本使用 JSON 字符串；不要 Markdown 围栏，不要输出其他角色或未启用的栏目。旧的 [好感度:X]、[占有欲:X]、[焦虑值:X]、[内心] 格式对该角色全部由此取代。正常聊天正文和其他功能照旧。",
  ].join("\n");
}

export function latestThoughtSnapshot(history: readonly { role: string; sessionId: string; statusPanel?: string }[], sessionId: string, ownerId: string, schemeId: string): ThoughtSnapshot | undefined {
  for (let i = history.length - 1; i >= 0; i--) {
    const msg = history[i];
    if (msg.role !== "assistant" || msg.sessionId !== sessionId) continue;
    const snapshot = readThoughtSnapshot(msg.statusPanel);
    if (snapshot?.ownerId === ownerId && snapshot.schemeId === schemeId) return snapshot;
  }
  return undefined;
}

// Find a JSON object boundary without treating tag-like strings inside JSON as
// real closing tags. If a complete object lacks its final wrapper, preserve the
// following ordinary reply. Unparseable unclosed panels are dropped safely.
function rewriteThoughtBlocks(raw: string, transform: (body: string) => string): string {
  const open = "[状态栏]", close = "[/状态栏]";
  let cursor = 0, out = "";
  while (true) {
    const start = raw.indexOf(open, cursor);
    if (start < 0) return out + raw.slice(cursor);
    out += raw.slice(cursor, start);
    const bodyStart = start + open.length;
    let i = bodyStart;
    while (i < raw.length && /\s/.test(raw[i])) i++;
    let end = -1;
    if (raw[i] === "{") {
      let depth = 0, quoted = false, escaped = false;
      for (; i < raw.length; i++) {
        const c = raw[i];
        if (quoted) {
          if (escaped) escaped = false;
          else if (c === "\\") escaped = true;
          else if (c === '"') quoted = false;
        } else if (c === '"') quoted = true;
        else if (c === "{") depth++;
        else if (c === "}" && --depth === 0) { end = i + 1; break; }
      }
    }
    if (end >= 0) {
      let after = end;
      while (after < raw.length && /\s/.test(raw[after])) after++;
      out += transform(raw.slice(bodyStart, end));
      cursor = raw.startsWith(close, after) ? after + close.length : end;
    } else {
      const closing = raw.indexOf(close, bodyStart);
      if (closing < 0) return out;
      out += transform(raw.slice(bodyStart, closing));
      cursor = closing + close.length;
    }
  }
}

/** Validate model wire JSON before action/state parsers see its contents.
 * Invalid or absent panels do not cause regeneration of the normal reply. */
export function stampThoughtOutput(raw: string, scheme: ThoughtScheme | undefined, ownerId: string): string {
  if (!scheme) return raw;
  let used = false;
  const stamped = rewriteThoughtBlocks(raw, (body: string) => {
    if (used) return "";
    try {
      const wire = record(JSON.parse(body.trim()));
      if (wire.ownerId !== ownerId || wire.schemeId !== scheme.id) return "";
      const values = record(wire.values);
      const fields: ThoughtSnapshotField[] = [];
      for (const f of scheme.fields) {
        if (!f.enabled || !Object.prototype.hasOwnProperty.call(values, f.id)) continue;
        const value = fieldValue(f, values[f.id]);
        if (value === undefined) continue;
        const { enabled: _enabled, prompt: _prompt, ...metadata } = f;
        fields.push({ ...metadata, value });
      }
      if (!fields.length) return "";
      const snapshot: ThoughtSnapshot = { schemeId: scheme.id, schemeName: scheme.name, ownerId, fields };
      used = true;
      return "[状态栏]" + THOUGHT_SNAPSHOT_PREFIX + encodeURIComponent(JSON.stringify(snapshot)) + "[/状态栏]";
    } catch { return ""; }
  });
  return stamped.replace(/\[内心\][\s\S]*?\[\/内心\]/g, "").replace(/\[(?:好感度|占有欲|焦虑值)\s*[:：]\s*[^\]\n]*\]/g, "");
}

export function stampGroupThoughtOutput(raw: string, nameToId: ReadonlyMap<string, string>, schemes: ReadonlyMap<string, ThoughtScheme>): string {
  if (!schemes.size) return raw;
  // Match the exact speaker prefix rules of the existing group parser. Never
  // recover an unlabelled custom panel by guessing its author.
  const headers = [...raw.matchAll(/^\[([^\]\n]{1,32})\]:[ \t]*/gm)];
  const stripUnownedPanel = (text: string) => rewriteThoughtBlocks(text, () => "");
  if (!headers.length) return stripUnownedPanel(raw);
  let result = stripUnownedPanel(raw.slice(0, headers[0].index!));
  for (let i = 0; i < headers.length; i++) {
    const header = headers[i];
    const owner = nameToId.get(header[1].trim());
    const body = raw.slice(header.index! + header[0].length, headers[i + 1]?.index ?? raw.length);
    const scheme = owner ? schemes.get(owner) : undefined;
    result += header[0] + (owner && scheme ? stampThoughtOutput(body, scheme, owner) : stripUnownedPanel(body));
  }
  return result;
}
