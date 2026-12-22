"use client";

import { useContext, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Copy, Download, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { SettingsContext } from "../phone-settings-app";
import { Button, IconButton } from "../ui/button";
import { Input, Select, Textarea, Toggle } from "../ui/form";
import { ConfirmDialog } from "../ui/modal";
import { downloadFile } from "@/lib/download-utils";
import { copyThoughtScheme, exportThoughtScheme, importThoughtScheme, moveThoughtField, nativeThoughtScheme, newThoughtField, newThoughtScheme, NATIVE_THOUGHT_SCHEME_ID, THOUGHT_SCHEME_MAX_BYTES, validateThoughtScheme, type ThoughtField, type ThoughtFieldKind, type ThoughtScheme } from "@/lib/thought-schemes";
import { loadThoughtSchemes, saveThoughtSchemes, type ThoughtSchemeSnapshot } from "@/lib/thought-scheme-storage";

const KIND_LABELS: Record<ThoughtFieldKind, string> = { bar: "进度条", number: "数值", short: "短文本", long: "长文本", tag: "标签" };
const CARD = "rounded-2xl bg-[var(--c-card)] p-4 flex flex-col gap-3 min-w-0";
const MUTED = "text-sm text-[var(--c-text)]";
const errorText = (e: unknown) => e instanceof Error ? e.message : "操作失败，请重试";

function Preview({ scheme }: { scheme: ThoughtScheme }) {
  return <section className={CARD} data-thought-preview="">
    <div className="font-semibold">栏目预览 <span className={MUTED}>（示例，不调用模型）</span></div>
    {!scheme.enabled ? <p className={MUTED}>此方案已停用</p> : scheme.fields.filter(f => f.enabled).length === 0 ? <p className={MUTED}>暂无启用栏目</p> : scheme.fields.filter(f => f.enabled).map(f => {
      const value = Number.isFinite(f.min) && Number.isFinite(f.max) && f.max > f.min ? Math.round((f.min + f.max) / 2 * 100) / 100 : "—";
      return <div key={f.id} data-thought-field={f.id} data-thought-kind={f.kind} className="min-w-0 flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <span className="break-all">{f.name || "未命名栏目"}</span>
          {(f.kind === "bar" || f.kind === "number") && <span className="font-mono shrink-0">{value}</span>}
        </div>
        {f.kind === "bar" && <div className="h-2 rounded-full bg-black/10 overflow-hidden"><div className="h-full w-1/2 rounded-full" style={{ backgroundColor: f.color }} /></div>}
        {f.kind === "short" && <div className={MUTED}>示例文本</div>}
        {f.kind === "long" && <div className={MUTED}>这里显示角色根据剧情生成的内容。</div>}
        {f.kind === "tag" && <div><span className="inline-block rounded-full px-3 py-1 text-sm border" style={{ borderColor: f.color }}>示例标签</span></div>}
      </div>;
    })}
  </section>;
}

export function ThoughtSchemeManager({ onNotice }: { onNotice: (msg: string) => void }) {
  const { setOverrideBack, setSubpageTitle } = useContext(SettingsContext);
  const [snapshot, setSnapshot] = useState<ThoughtSchemeSnapshot | null>(null);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<ThoughtScheme | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<ThoughtScheme | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [loading, setLoading] = useState(true);
  const lock = useRef(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (error) errorRef.current?.scrollIntoView({ block: "nearest" }); }, [error]);
  const inputRef = useRef<HTMLInputElement>(null);

  async function reload() {
    setLoading(true);
    setError("");
    try { setSnapshot(await loadThoughtSchemes()); }
    catch (e) { setSnapshot(null); setError(errorText(e)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void reload(); }, []);

  const readOnly = draft?.id === NATIVE_THOUGHT_SCHEME_ID;
  const editing = draft !== null;
  const changed = draft && !readOnly && JSON.stringify(draft) !== JSON.stringify(snapshot?.schemes.find(s => s.id === draft.id));
  function closeDraft() { setDraft(null); setError(""); setConfirmDiscard(false); }
  function requestClose() {
    if (busy) return;
    if (changed) setConfirmDiscard(true);
    else closeDraft();
  }
  useEffect(() => {
    setSubpageTitle(editing ? (readOnly ? "原生默认" : "编辑心声方案") : null);
    setOverrideBack(editing ? () => requestClose : null);
    return () => { setOverrideBack(null); setSubpageTitle(null); };
  }, [editing, readOnly, changed, busy, setOverrideBack, setSubpageTitle]);

  function open(scheme: ThoughtScheme) {
    setError("");
    setDraft({ ...scheme, fields: scheme.fields.map(f => ({ ...f })) });
  }
  function patch(patch: Partial<ThoughtScheme>) {
    setDraft(d => d && d.id !== NATIVE_THOUGHT_SCHEME_ID ? { ...d, ...patch } : d);
  }
  function patchField(id: string, p: Partial<ThoughtField>) {
    setDraft(d => d && d.id !== NATIVE_THOUGHT_SCHEME_ID ? { ...d, fields: d.fields.map(f => f.id === id ? { ...f, ...p } : f) } : d);
  }
  async function persist(next: ThoughtScheme[], notice: string): Promise<boolean> {
    if (!snapshot || lock.current) return false;
    lock.current = true; setBusy(true); setError("");
    try {
      setSnapshot(await saveThoughtSchemes(snapshot.raw, next));
      onNotice(notice);
      return true;
    } catch (e) { setError(errorText(e)); return false; }
    finally { lock.current = false; setBusy(false); }
  }
  async function save() {
    if (!draft || readOnly || !snapshot) return;
    try {
      const valid = validateThoughtScheme(draft);
      const next = snapshot.schemes.some(s => s.id === valid.id) ? snapshot.schemes.map(s => s.id === valid.id ? valid : s) : [...snapshot.schemes, valid];
      if (await persist(next, "心声方案已保存")) closeDraft();
    } catch (e) { setError(errorText(e)); }
  }
  async function exportScheme(scheme: ThoughtScheme) {
    try {
      const filename = scheme.name.replace(/[\\/:*?"<>|]/g, "_").slice(0, 100);
      await downloadFile(new Blob([exportThoughtScheme(scheme)], { type: "application/json" }), `${filename}.json`);
    } catch (e) { setError(errorText(e)); }
  }
  async function importFile(file?: File) {
    if (!file || lock.current) return;
    try {
      if (file.size > THOUGHT_SCHEME_MAX_BYTES) throw new Error("方案文件过大（最多 12 MB）");
      open(importThoughtScheme(await file.text()));
    } catch (e) { setError(errorText(e)); }
  }

  const numeric = (s: string) => s.trim() === "" ? NaN : Number(s);
  function changeKind(f: ThoughtField, kind: ThoughtFieldKind) {
    const rangeOk = Number.isFinite(f.min) && Number.isFinite(f.max) && Math.abs(f.min) <= 1e9 && Math.abs(f.max) <= 1e9 && f.min < f.max;
    const lengthOk = Number.isInteger(f.maxLength) && f.maxLength >= 1 && f.maxLength <= 16000;
    patchField(f.id, { kind, ...(!rangeOk ? { min: 0, max: 100 } : {}), ...(!lengthOk ? { maxLength: 200 } : {}) });
  }
  const displayNumber = (n: number) => Number.isFinite(n) ? n : "";

  return <div className="flex flex-col gap-3" data-thought-scheme-manager="">
    {loading && <p className={MUTED}>正在读取心声方案…</p>}
    {error && <p ref={errorRef} role="alert" className="rounded-xl p-3 text-sm text-[var(--c-danger)] break-words" style={{ background: "var(--c-card)" }}>{error}</p>}
    {!loading && !snapshot && <Button variant="outline" onClick={() => void reload()}>重试读取</Button>}
    {snapshot && !editing && <>
      <p className={MUTED}>管理心声、状态值及自定义栏目的内容规则。此处保存方案，不会立即改变现有聊天心声。</p>
      <div className="flex gap-2">
        <Button className="flex-1" variant="primary" disabled={busy} onClick={() => open(newThoughtScheme())}><Plus size={16} /> 新建方案</Button>
        <Button className="flex-1" variant="outline" disabled={busy} onClick={() => inputRef.current?.click()}><Upload size={16} /> 导入 JSON</Button>
        <input ref={inputRef} type="file" accept=".json,application/json" hidden onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; void importFile(file); }} />
      </div>
      {[nativeThoughtScheme(), ...snapshot.schemes].map(s => {
        const native = s.id === NATIVE_THOUGHT_SCHEME_ID;
        return <section key={s.id} className={CARD}>
          <button type="button" disabled={busy} className="text-left min-w-0" onClick={() => open(s)}>
            <div className="font-semibold break-words">{s.name}</div>
            <div className={MUTED}>{native ? "只读 · 复制后可修改" : s.enabled ? "已启用（方案内）" : "已停用（方案内）"} · {s.fields.filter(f => f.enabled).length}/{s.fields.length} 栏目</div>
          </button>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy} onClick={() => open(s)}><Pencil size={15} /> {native ? "查看" : "编辑"}</Button>
            <Button variant="outline" disabled={busy} onClick={() => open(copyThoughtScheme(s))}><Copy size={15} /> 复制</Button>
            <Button variant="outline" disabled={busy} onClick={() => void exportScheme(s)}><Download size={15} /> 导出</Button>
            {!native && <IconButton icon={Trash2} aria-label="删除方案" disabled={busy} onClick={() => setConfirmDelete(s)} />}
          </div>
        </section>;
      })}
    </>}
    {draft && <>
      {readOnly && <p className={MUTED}>原生默认是只读的内容模板。如需调整，请复制为自定义方案。</p>}
      <fieldset disabled={busy || readOnly} className={CARD}>
        <label className="flex flex-col gap-1">方案名称<Input value={draft.name} maxLength={120} onChange={e => patch({ name: e.target.value })} /></label>
        <div className="flex justify-between items-center gap-2"><span>启用方案</span><Toggle checked={draft.enabled} disabled={busy || readOnly} onChange={enabled => patch({ enabled })} /></div>
        <label className="flex flex-col gap-1">整体提示词<Textarea rows={4} value={draft.prompt} maxLength={16000} onChange={e => patch({ prompt: e.target.value })} placeholder="整体生成要求、角色视角、状态变化规则…" /></label>
      </fieldset>
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">自定义栏目</span>
        {!readOnly && <Button variant="outline" disabled={busy || draft.fields.length >= 100} onClick={() => patch({ fields: [...draft.fields, newThoughtField()] })}><Plus size={16} /> 添加栏目</Button>}
      </div>
      {draft.fields.length === 0 && <p className={MUTED}>尚未添加栏目。可按需要新增任意类型。</p>}
      {draft.fields.map((f, i) => <fieldset key={f.id} disabled={busy || readOnly} className={CARD}>
        <div className="flex items-center gap-1">
          <span className="font-semibold flex-1 break-all">{f.name || "未命名栏目"}</span>
          <Toggle checked={f.enabled} disabled={busy || readOnly} onChange={enabled => patchField(f.id, { enabled })} />
          {!readOnly && <>
            <IconButton icon={ArrowUp} aria-label="上移栏目" disabled={busy || i === 0} onClick={() => patch({ fields: moveThoughtField(draft.fields, i, -1) })} />
            <IconButton icon={ArrowDown} aria-label="下移栏目" disabled={busy || i === draft.fields.length - 1} onClick={() => patch({ fields: moveThoughtField(draft.fields, i, 1) })} />
            <IconButton icon={Trash2} aria-label="删除栏目" disabled={busy} onClick={() => patch({ fields: draft.fields.filter(x => x.id !== f.id) })} />
          </>}
        </div>
        <label className="flex flex-col gap-1">栏目名称<Input value={f.name} maxLength={120} onChange={e => patchField(f.id, { name: e.target.value })} /></label>
        <label className="flex flex-col gap-1">显示类型<Select value={f.kind} onChange={e => changeKind(f, e.target.value as ThoughtFieldKind)}>{Object.entries(KIND_LABELS).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</Select></label>
        {(f.kind === "bar" || f.kind === "number") ? <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 min-w-0">最小值<Input type="number" step="any" value={displayNumber(f.min)} onChange={e => patchField(f.id, { min: numeric(e.target.value) })} /></label>
          <label className="flex flex-col gap-1 min-w-0">最大值<Input type="number" step="any" value={displayNumber(f.max)} onChange={e => patchField(f.id, { max: numeric(e.target.value) })} /></label>
        </div> : <label className="flex flex-col gap-1">目标文字上限（字符）<Input type="number" min={1} max={16000} value={displayNumber(f.maxLength)} onChange={e => patchField(f.id, { maxLength: numeric(e.target.value) })} /></label>}
        {(f.kind === "bar" || f.kind === "tag") && <label className="flex items-center justify-between gap-2">栏目颜色<input type="color" className="w-12 h-9 rounded-lg" value={f.color} onChange={e => patchField(f.id, { color: e.target.value })} /></label>}
        <label className="flex flex-col gap-1">栏目提示词<Textarea rows={3} value={f.prompt} maxLength={16000} onChange={e => patchField(f.id, { prompt: e.target.value })} placeholder="这个栏目应记录什么、依据什么变化…" /></label>
      </fieldset>)}
      <Preview scheme={draft} />
      {readOnly ? <Button variant="primary" onClick={() => open(copyThoughtScheme(draft))}><Copy size={16} /> 复制为自定义方案</Button> : <div className="flex gap-2">
        <Button variant="outline" className="flex-1" disabled={busy} onClick={requestClose}>返回</Button>
        <Button variant="primary" className="flex-1" disabled={busy} onClick={() => void save()}>{busy ? "保存中…" : "保存方案"}</Button>
      </div>}
    </>}
    {confirmDiscard && <ConfirmDialog title="放弃未保存的修改？" message="本次草稿不会保存，原方案不受影响。" confirmLabel="放弃" variant="danger" onCancel={() => setConfirmDiscard(false)} onConfirm={closeDraft} />}
    {confirmDelete && <ConfirmDialog title="删除心声方案？" message={`将删除「${confirmDelete.name}」，不会删除聊天记录。`} variant="danger" confirmLabel="删除" onCancel={() => setConfirmDelete(null)} onConfirm={() => { const target = confirmDelete; setConfirmDelete(null); if (snapshot) void persist(snapshot.schemes.filter(s => s.id !== target.id), "方案已删除"); }} />}
  </div>;
}
