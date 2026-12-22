"use client";

import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Copy, Download, MoreHorizontal, Plus, Trash2, Upload } from "lucide-react";
import { SettingsContext } from "../phone-settings-app";
import { Button } from "../ui/button";
import { Input, Select, Textarea } from "../ui/form";
import { ConfirmDialog } from "../ui/modal";
import { downloadFile } from "@/lib/download-utils";
import { copyThoughtScheme, exportThoughtScheme, importThoughtScheme, moveThoughtField, nativeThoughtScheme, newThoughtField, newThoughtScheme, NATIVE_THOUGHT_SCHEME_ID, THOUGHT_SCHEME_MAX_BYTES, validateThoughtScheme, type ThoughtField, type ThoughtFieldKind, type ThoughtScheme } from "@/lib/thought-schemes";
import { loadThoughtSchemes, saveThoughtSchemes, type ThoughtSchemeSnapshot } from "@/lib/thought-scheme-storage";

const KIND_LABELS: Record<ThoughtFieldKind, string> = { bar: "进度条", number: "数值", short: "短文本", long: "长文本", tag: "标签" };
const CARD = "rounded-2xl bg-[var(--c-card)] p-4 flex flex-col gap-3 min-w-0";
const MUTED = "text-xs text-[var(--c-text)]";
const GROUP = "rounded-2xl bg-[var(--c-card)] overflow-hidden min-w-0";
const ROW = "flex items-center gap-2 min-w-0 px-3 py-1 min-h-12";
const SEPARATOR = "border-t border-[var(--c-panel-border)]";
const ACTION = "flex items-center justify-center gap-1.5 min-h-11 px-2 text-sm text-[var(--c-icon-active)] disabled:opacity-40";
const LABEL = "flex flex-col gap-1.5 text-sm min-w-0";
const FIELD_ICON = "flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--c-text-title)] disabled:opacity-30";
const errorText = (e: unknown) => e instanceof Error ? e.message : "操作失败，请重试";

function SchemeToggle({ checked, disabled, label, onChange }: { checked: boolean; disabled: boolean; label: string; onChange: (enabled: boolean) => void }) {
  return <button type="button" role="switch" aria-label={label} aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)} className="flex items-center justify-center min-w-11 min-h-11 shrink-0 disabled:opacity-50">
    <span aria-hidden="true" className="ui-toggle" data-ui="toggle" data-checked={checked ? "" : undefined}><span className="ui-toggle-knob" /></span>
  </button>;
}

function Preview({ scheme }: { scheme: ThoughtScheme }) {
  return <section className={CARD} data-thought-preview="">
    <div className={MUTED}>示例数据，不调用模型</div>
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
  const { setOverrideBack, setSubpageTitle, setSubpageRightAction } = useContext(SettingsContext);
  const [snapshot, setSnapshot] = useState<ThoughtSchemeSnapshot | null>(null);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<ThoughtScheme | null>(null);
  const [expandedFieldId, setExpandedFieldId] = useState<string | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const pendingFieldScroll = useRef<string | null>(null);
  const fieldRefs = useRef(new Map<string, HTMLDivElement>());
  const listScroll = useRef(0);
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
  function closeDraft() {
    setDraft(null); setError(""); setConfirmDiscard(false);
    setExpandedFieldId(null); setPreviewOpen(false); setMenuId(null);
  }
  function requestClose() {
    if (busy || lock.current) return;
    if (changed) setConfirmDiscard(true);
    else closeDraft();
  }
  useEffect(() => {
    setSubpageTitle(editing ? (readOnly ? "原生默认" : "编辑心声方案") : null);
    setOverrideBack(editing ? () => requestClose : null);
    return () => { setOverrideBack(null); setSubpageTitle(null); };
  }, [editing, readOnly, changed, busy, setOverrideBack, setSubpageTitle]);

  useLayoutEffect(() => {
    const body = rootRef.current?.closest(".page-body");
    body?.scrollTo({ top: editing ? 0 : listScroll.current, behavior: "auto" });
  }, [draft?.id, editing]);

  useLayoutEffect(() => {
    if (expandedFieldId && pendingFieldScroll.current === expandedFieldId) {
      fieldRefs.current.get(expandedFieldId)?.scrollIntoView({ block: "nearest", behavior: "auto" });
      pendingFieldScroll.current = null;
    }
  }, [expandedFieldId, draft?.fields.length]);

  function open(scheme: ThoughtScheme) {
    if (!editing) listScroll.current = rootRef.current?.closest(".page-body")?.scrollTop ?? 0;
    setMenuId(null); setExpandedFieldId(null); setPreviewOpen(false);
    pendingFieldScroll.current = null;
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
    if (!draft || readOnly || !snapshot || lock.current) return;
    try {
      const valid = validateThoughtScheme(draft);
      const next = snapshot.schemes.some(s => s.id === valid.id) ? snapshot.schemes.map(s => s.id === valid.id ? valid : s) : [...snapshot.schemes, valid];
      if (await persist(next, "心声方案已保存")) closeDraft();
    } catch (e) {
      // A collapsed invalid field must not hide its own validation error.
      const invalid = draft.fields.find(f => {
        try { validateThoughtScheme({ ...draft, name: "校验", prompt: "", fields: [f] }); return false; }
        catch { return true; }
      });
      if (invalid) setExpandedFieldId(invalid.id);
      setError(invalid ? `栏目「${invalid.name || "未命名栏目"}」：${errorText(e)}` : errorText(e));
      errorRef.current?.scrollIntoView({ block: "nearest" });
    }
  }
  useEffect(() => {
    setSubpageRightAction("thoughtSchemes", editing && !readOnly
      ? <button type="button" className="min-h-11 min-w-10 whitespace-nowrap text-sm font-semibold text-[var(--c-icon-active)] disabled:opacity-40" disabled={busy} aria-busy={busy} onClick={() => void save()}>保存</button>
      : null);
    return () => setSubpageRightAction("thoughtSchemes", null);
  }, [draft, snapshot, readOnly, editing, busy, onNotice, setSubpageRightAction]);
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

  function addField() {
    if (!draft || readOnly || busy || draft.fields.length >= 100) return;
    const field = newThoughtField();
    pendingFieldScroll.current = field.id;
    patch({ fields: [...draft.fields, field] });
    setExpandedFieldId(field.id);
  }

  return <div ref={rootRef} className="flex flex-col gap-4 min-w-0" data-thought-scheme-manager="" data-view={editing ? "edit" : "list"}>
    {loading && <p className={MUTED}>正在读取心声方案…</p>}
    {error && <p ref={errorRef} role="alert" className="rounded-xl p-3 text-sm text-[var(--c-danger)] break-words" style={{ background: "var(--c-card)" }}>{error}</p>}
    {!loading && !snapshot && <Button variant="outline" onClick={() => void reload()}>重试读取</Button>}
    {snapshot && !editing && <>
      <p className={MUTED}>保存内容规则，不改变已有聊天心声。</p>
      <div className={`${GROUP} flex items-stretch divide-x divide-[var(--c-panel-border)]`} data-thought-toolbar="">
        <button type="button" className={`${ACTION} flex-1 font-medium`} disabled={busy} onClick={() => open(newThoughtScheme())}><Plus size={17} /> 新建方案</button>
        <button type="button" className={`${ACTION} flex-1`} disabled={busy} onClick={() => inputRef.current?.click()}><Upload size={16} /> 导入 JSON</button>
        <input ref={inputRef} type="file" accept=".json,application/json" hidden onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; void importFile(file); }} />
      </div>
      <section className={GROUP} data-thought-scheme-list="">
        {[nativeThoughtScheme(), ...snapshot.schemes].map((s, i) => {
          const native = s.id === NATIVE_THOUGHT_SCHEME_ID;
          const menuOpen = menuId === s.id;
          return <div key={s.id} data-thought-scheme-row={s.id} className={i ? SEPARATOR : undefined}>
            <div className={ROW}>
              <button type="button" disabled={busy} className="flex flex-1 items-center justify-between gap-2 text-left min-w-0 min-h-12" onClick={() => open(s)}>
                <span className="flex flex-col gap-0.5 min-w-0">
                  <span className="text-sm font-medium break-words">{s.name}</span>
                  <span className={MUTED}>{native ? "原生 · 只读" : s.enabled ? "启用" : "停用"} · {s.fields.filter(f => f.enabled).length}/{s.fields.length} 栏目</span>
                </span>
                <ChevronRight size={16} className="shrink-0 text-[var(--c-icon)]" />
              </button>
              <button type="button" className={FIELD_ICON} disabled={busy} aria-label={`${s.name}的更多操作`} aria-expanded={menuOpen} onClick={() => setMenuId(menuOpen ? null : s.id)}><MoreHorizontal size={21} /></button>
            </div>
            {menuOpen && <div className={`${SEPARATOR} flex flex-wrap px-3 gap-1`} data-thought-scheme-actions="">
              <button type="button" className={`${ACTION} flex-1`} disabled={busy} onClick={() => open(copyThoughtScheme(s))}><Copy size={15} /> 复制</button>
              <button type="button" className={`${ACTION} flex-1`} disabled={busy} onClick={() => { setMenuId(null); void exportScheme(s); }}><Download size={15} /> 导出</button>
              {!native && <button type="button" className={`${ACTION} flex-1 !text-[var(--c-danger)]`} disabled={busy} onClick={() => { setMenuId(null); setConfirmDelete(s); }}><Trash2 size={15} /> 删除</button>}
            </div>}
          </div>;
        })}
      </section>
    </>}
    {draft && <>
      {readOnly && <p className={MUTED}>原生默认只读，复制后可修改。</p>}
      <fieldset disabled={busy || readOnly} className={`${GROUP} p-3 flex flex-col gap-3`} data-thought-scheme-info="">
        <label className={LABEL}>方案名称<Input value={draft.name} maxLength={120} onChange={e => patch({ name: e.target.value })} /></label>
        <div className="flex justify-between items-center gap-2 min-h-11 text-sm"><span>启用方案</span><SchemeToggle label="启用方案" checked={draft.enabled} disabled={busy || readOnly} onChange={enabled => patch({ enabled })} /></div>
        <label className={LABEL}>整体提示词<Textarea rows={3} value={draft.prompt} maxLength={16000} onChange={e => patch({ prompt: e.target.value })} placeholder="整体生成要求、角色视角、状态变化规则…" /></label>
      </fieldset>
      <div className="flex items-center justify-between gap-2 px-1">
        <span className="text-sm font-medium">自定义栏目 <span className={MUTED}>{draft.fields.filter(f => f.enabled).length}/{draft.fields.length}</span></span>
        {!readOnly && <button type="button" className={ACTION} disabled={busy || draft.fields.length >= 100} onClick={addField}><Plus size={16} /> 添加栏目</button>}
      </div>
      {draft.fields.length === 0 ? <p className={MUTED}>尚未添加栏目。</p> : <section className={GROUP} data-thought-fields="">
        {draft.fields.map((f, i) => {
          const expanded = expandedFieldId === f.id;
          const isNumeric = f.kind === "bar" || f.kind === "number";
          return <div key={f.id} ref={el => { if (el) fieldRefs.current.set(f.id, el); else fieldRefs.current.delete(f.id); }} data-thought-field-row={f.id} data-expanded={expanded ? "true" : "false"} className={i ? SEPARATOR : undefined}>
            <div className={ROW}>
              <button type="button" aria-expanded={expanded} aria-controls={`thought-field-editor-${f.id}`} className="flex flex-1 items-center gap-2 min-w-0 min-h-12 text-left" onClick={() => setExpandedFieldId(expanded ? null : f.id)}>
                {(f.kind === "bar" || f.kind === "tag") && <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: f.color }} />}
                <span className="flex flex-col flex-1 min-w-0 gap-0.5">
                  <span className="font-medium text-sm break-words">{f.name || "未命名栏目"}</span>
                  <span className={MUTED}>{KIND_LABELS[f.kind]}{isNumeric ? ` · ${displayNumber(f.min)}–${displayNumber(f.max)}` : ""}{!f.enabled ? " · 已停用" : ""}</span>
                </span>
                {expanded ? <ChevronDown size={16} className="shrink-0 text-[var(--c-icon)]" /> : <ChevronRight size={16} className="shrink-0 text-[var(--c-icon)]" />}
              </button>
              <div className="flex items-center justify-center min-h-11 shrink-0">
                <SchemeToggle label={`启用${f.name || "未命名栏目"}`} checked={f.enabled} disabled={busy || readOnly} onChange={enabled => patchField(f.id, { enabled })} />
              </div>
            </div>
            {expanded && <fieldset id={`thought-field-editor-${f.id}`} disabled={busy || readOnly} className={`${SEPARATOR} p-3 flex flex-col gap-3 min-w-0`} data-thought-field-editor="">
              <label className={LABEL}>栏目名称<Input value={f.name} maxLength={120} onChange={e => patchField(f.id, { name: e.target.value })} /></label>
              <label className={LABEL}>显示类型<Select value={f.kind} onChange={e => changeKind(f, e.target.value as ThoughtFieldKind)}>{Object.entries(KIND_LABELS).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</Select></label>
              {isNumeric ? <div className="grid grid-cols-2 gap-2">
                <label className={LABEL}>最小值<Input type="number" step="any" value={displayNumber(f.min)} onChange={e => patchField(f.id, { min: numeric(e.target.value) })} /></label>
                <label className={LABEL}>最大值<Input type="number" step="any" value={displayNumber(f.max)} onChange={e => patchField(f.id, { max: numeric(e.target.value) })} /></label>
              </div> : <label className={LABEL}>目标文字上限（字符）<Input type="number" min={1} max={16000} value={displayNumber(f.maxLength)} onChange={e => patchField(f.id, { maxLength: numeric(e.target.value) })} /></label>}
              {(f.kind === "bar" || f.kind === "tag") && <label className="flex items-center justify-between gap-2 text-sm">栏目颜色<input type="color" className="w-12 h-11 rounded-lg" value={f.color} onChange={e => patchField(f.id, { color: e.target.value })} /></label>}
              <label className={LABEL}>栏目提示词<Textarea rows={3} value={f.prompt} maxLength={16000} onChange={e => patchField(f.id, { prompt: e.target.value })} placeholder="这个栏目应记录什么、依据什么变化…" /></label>
              {!readOnly && <div className="flex flex-wrap gap-1 items-center justify-end" data-thought-field-actions="">
                <button type="button" className={ACTION} aria-label="上移栏目" disabled={busy || i === 0} onClick={() => patch({ fields: moveThoughtField(draft.fields, i, -1) })}><ArrowUp size={16} /> 上移</button>
                <button type="button" className={ACTION} aria-label="下移栏目" disabled={busy || i === draft.fields.length - 1} onClick={() => patch({ fields: moveThoughtField(draft.fields, i, 1) })}><ArrowDown size={16} /> 下移</button>
                <button type="button" className={`${ACTION} !text-[var(--c-danger)]`} aria-label="删除栏目" disabled={busy} onClick={() => { patch({ fields: draft.fields.filter(x => x.id !== f.id) }); setExpandedFieldId(null); }}><Trash2 size={16} /> 删除</button>
              </div>}
            </fieldset>}
          </div>;
        })}
      </section>}
      <section className={GROUP} data-thought-preview-section="">
        <button type="button" className={`${ROW} w-full justify-between text-sm font-medium min-h-12`} aria-expanded={previewOpen} onClick={() => setPreviewOpen(!previewOpen)}>栏目预览 {previewOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</button>
        {previewOpen && <Preview scheme={draft} />}
      </section>
      {readOnly ? <Button variant="outline" onClick={() => open(copyThoughtScheme(draft))}><Copy size={16} /> 复制为自定义方案</Button> : <div className="flex gap-2">
        <button type="button" className={`${ACTION} flex-1`} disabled={busy} onClick={requestClose}>返回</button>
        <Button variant="primary" className="flex-1" disabled={busy} onClick={() => void save()}>{busy ? "保存中…" : "保存方案"}</Button>
      </div>}
    </>}
    {confirmDiscard && <ConfirmDialog title="放弃未保存的修改？" message="本次草稿不会保存，原方案不受影响。" confirmLabel="放弃" variant="danger" onCancel={() => setConfirmDiscard(false)} onConfirm={closeDraft} />}
    {confirmDelete && <ConfirmDialog title="删除心声方案？" message={`将删除「${confirmDelete.name}」，不会删除聊天记录。`} variant="danger" confirmLabel="删除" onCancel={() => setConfirmDelete(null)} onConfirm={() => { const target = confirmDelete; setConfirmDelete(null); if (snapshot) void persist(snapshot.schemes.filter(s => s.id !== target.id), "方案已删除"); }} />}
  </div>;
}
