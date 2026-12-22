"use client";

import { useRef, useState, useEffect } from "react";
import { PAGE_APPEARANCE_TARGETS, emptyAppearanceLayer, normalizePageAppearance, validatePageCSS, type AppearanceTarget, type AppearanceLayer, type PageAppearance } from "@/lib/page-appearance";
import { normalizeThemeProfile, type ThemeProfile } from "@/lib/theme-types";

const button = "ui-btn ui-btn-outline";
const hints: Partial<Record<AppearanceTarget, string>> = {
  desktop: ".phone-wallpaper, .phone-status-bar, .dock, .page-controls",
  messages: ".chat-main-content, .chat-tab-bar, [data-ui=\"nav\"]",
  contacts: ".chat-main-content, .chat-tab-bar, [data-ui=\"nav\"]",
  feeds: ".chat-main-content, .chat-tab-bar, [data-ui=\"nav\"]",
  me: ".chat-main-content, .chat-tab-bar, [data-ui=\"nav\"]",
  online: ".chat-header, .chat-input-bar, .chat-msg-avatar, .chat-bubble-role-user, .chat-bubble-role-assistant",
  offline: ".chat-header, .chat-offline-entry, .chat-offline-text, .chat-offline-label, .chat-input-bar",
  "chat-settings": ".chat-info-icon, .page-shell, [data-ui=\"card\"]",
  "side-stories": ".side-story-panel, .side-story-header, .side-story-content, .side-story-user, .side-story-assistant, .side-story-premise, .side-story-composer, .side-story-list, .side-story-list-item, .side-story-create",
  thought: ".chat-thought-popover, .chat-thought-popover-header, .chat-thought-popover-body, .chat-thought-card, .chat-thought-close",
  reasoning: ":scope.chat-reasoning-trigger, .chat-reasoning-trigger-text, .chat-reasoning-sheet, .chat-reasoning-sheet-body",
};

export function PageAppearanceEditor({ draft, onApply, onNotice }: {
  draft: ThemeProfile;
  onApply: (next: ThemeProfile) => Promise<void> | void;
  onNotice: (text: string) => void;
}) {
  const config = draft.pageAppearance;
  const [target, setTarget] = useState<AppearanceTarget>("online");
  const layer = config.layers[target] ?? emptyAppearanceLayer();
  const [css, setCSS] = useState(layer.css);
  const [schemeId, setSchemeId] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [supported, setSupported] = useState(true);
  const [safeMode, setSafeMode] = useState(false);
  const lock = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const chosen = layer.schemes.find(s => s.id === schemeId);
  const dirty = css !== layer.css;
  useEffect(() => {
    try {
      const sheet = new CSSStyleSheet();
      sheet.insertRule("@scope (.test) { :scope { color: red; } }");
      setSupported(sheet.cssRules.length === 1);
    } catch { setSupported(false); }
    setSafeMode(new URLSearchParams(window.location.search).get("appearance") === "off");
  }, []);
  async function persist(next: PageAppearance, notice: string) {
    if (lock.current) return false;
    lock.current = true; setBusy(true); setError("");
    try {
      await onApply(normalizeThemeProfile({ ...draft, pageAppearance: normalizePageAppearance(next) }));
      onNotice(notice);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败，请检查存储空间。");
      return false;
    } finally { lock.current = false; setBusy(false); }
  }
  const patch = (next: AppearanceLayer, notice: string) => persist({ ...config, layers: { ...config.layers, [target]: next } }, notice);
  function switchTarget(id: AppearanceTarget) {
    if (dirty && !window.confirm("当前 CSS 有未应用的修改，切换页面将放弃这些修改。继续？")) return;
    setTarget(id); setCSS(config.layers[id]?.css ?? ""); setSchemeId(""); setName(""); setError("");
  }
  function check() {
    const issue = validatePageCSS(css);
    if (issue) { setError(issue); return false; }
    setError(""); return true;
  }
  async function apply() {
    if (!check()) return;
    await patch({ ...layer, css, enabled: !!css.trim() }, "页面 CSS 已保存并应用");
  }
  async function saveCopy() {
    if (!name.trim() || !css.trim() || !check()) return;
    const id = crypto.randomUUID();
    if (await patch({ ...layer, schemes: [...layer.schemes, { id, name: name.trim().slice(0, 100), css }] }, "已保存为独立方案（原方案不变）")) setSchemeId(id);
  }
  async function rename() {
    if (!chosen || !name.trim()) return;
    await patch({ ...layer, schemes: layer.schemes.map(s => s.id === chosen.id ? { ...s, name: name.trim().slice(0, 100) } : s) }, "方案已重命名");
  }
  async function remove() {
    if (!chosen || !window.confirm("删除此美化方案？当前已应用的 CSS 不会改变。")) return;
    if (await patch({ ...layer, schemes: layer.schemes.filter(s => s.id !== chosen.id) }, "方案已删除")) { setSchemeId(""); setName(""); }
  }
  function loadScheme() {
    if (!chosen || (dirty && !window.confirm("用该方案替换当前未保存的草稿？"))) return;
    setCSS(chosen.css); setError("");
  }
  async function importCSS(file: File) {
    if (dirty && !window.confirm("导入会替换当前未保存的草稿，继续？")) return;
    try { setCSS(await file.text()); setSchemeId(""); setName(file.name.replace(/\.css$/i, "")); setError(""); }
    catch { setError("无法读取 CSS 文件。"); }
  }
  function exportCSS() {
    const url = URL.createObjectURL(new Blob([css], { type: "text/css;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = (name.trim() || PAGE_APPEARANCE_TARGETS.find(([id]) => id === target)?.[1] || target).replace(/[\\/:*?"<>|]/g, "_") + ".css";
    a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <div className="theme-section-page" data-bottom-reserve style={{ gap: 14 }}>
    <p className="ts-13 leading-relaxed">各页面可独立编写 CSS、保存与切换方案。仅在指定页面或组件生效；旧的全局和会话美化仍保留。</p>
    {!supported && <p role="alert" className="ts-13 text-red-500">此浏览器尚不支持分页面 CSS；可保存方案，但需更新浏览器后才会显示。</p>}
    {safeMode && <p role="alert" className="ts-13">当前为美化安全模式，分页面样式暂停。移除网址中的 appearance=off 后恢复。</p>}
    <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
      <label className="flex items-center justify-between gap-3">
        <span>启用分页面美化</span>
        <input type="checkbox" checked={config.enabled} onChange={e => void persist({ ...config, enabled: e.target.checked }, e.target.checked ? "分页面美化已开启" : "全部分页面美化已暂停")} />
      </label>
      <label className="flex flex-col gap-1 ts-14">选择页面 / 组件
        <select className="ui-textarea w-full" value={target} onChange={e => switchTarget(e.target.value as AppearanceTarget)}>
          {PAGE_APPEARANCE_TARGETS.map(([id, label]) => <option key={id} value={id}>{label}{config.layers[id]?.enabled ? " · 已启用" : ""}</option>)}
        </select>
      </label>
      <label className="flex items-center justify-between gap-3">
        <span>启用当前页面样式</span>
        <input type="checkbox" checked={layer.enabled} disabled={!layer.css.trim() || busy} onChange={e => void patch({ ...layer, enabled: e.target.checked }, e.target.checked ? "此页面美化已开启" : "此页面美化已关闭")} />
      </label>
      <details className="ts-13 leading-relaxed">
        <summary className="cursor-pointer">CSS 接口与示例</summary>
        <p className="mt-2">用 <code>:scope</code> 匹配当前作用域的根元素，普通选择器匹配内部元素。可使用伪元素、变量、嵌套、媒体查询、容器查询。</p>
        <p className="mt-2 break-words">{hints[target] ?? '[data-ui="card"], [data-ui="header"], .ui-btn, .ui-textarea'}</p>
        {(target === "online" || target === "offline") && <p>用 <code>:scope[data-appearance-mode="private"]</code>、<code>"group"</code>、<code>"spectator"</code> 区分不同会话模式。</p>}
        {target === "side-stories" && <p>用 <code>.side-story-panel[data-appearance-mode="online"]</code>（或 offline / list / create）进一步区分番外页面。</p>}
        <p className="mt-2">字体及动画名称等全局声明写在原有「CSS 变量」页面；本页引用名称即可。若样式遮挡操作，在网址末尾添加 ?appearance=off 可暂停全部分页面样式（已有查询参数时用 &amp;appearance=off）。</p>
        <pre className="whitespace-pre-wrap mt-2">{"/* 当前页面 */\n:scope { --c-card: #f5f2ee; }\n.ui-btn { border-radius: 20px; }"}</pre>
      </details>
      <textarea aria-label="页面 CSS" className="ui-textarea font-mono ts-13 leading-relaxed" spellCheck={false} style={{ minHeight: 280, resize: "vertical" }} value={css} onChange={e => setCSS(e.target.value)} placeholder=":scope { --c-card: #f8f5f0; }" />
      {error && <p className="ts-13 text-red-500" role="alert">{error}</p>}
      {dirty && <p className="ts-12">有未应用的修改</p>}
      <div className="flex gap-2 flex-wrap">
        <button type="button" className={button} onClick={() => inputRef.current?.click()}>导入 CSS</button>
        <button type="button" className={button} disabled={!css.trim()} onClick={exportCSS}>导出 CSS</button>
        <button type="button" className={button} onClick={() => { setCSS(layer.css); setError(""); }}>撤销草稿</button>
        <input type="file" accept=".css,text/css,text/plain" hidden ref={inputRef} onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void importCSS(file); }} />
      </div>
      <div className="flex gap-2">
        <button type="button" className={button + " flex-1"} onClick={() => { if (window.confirm("清除当前页面已应用的 CSS？已保存的方案不会删除。")) void patch({ ...layer, css: "", enabled: false }, "已恢复该页面默认样式").then(ok => { if (ok) setCSS(""); }); }}>恢复默认</button>
        <button type="button" className="ui-btn ui-btn-soft-action flex-1" onClick={() => void apply()}>保存并应用</button>
      </div>
      <div className="flex flex-col gap-2 border-t border-[var(--c-card-border)] pt-4">
        <h3 className="ts-14 font-semibold">美化方案</h3>
        <select aria-label="已保存方案" className="ui-textarea w-full" value={schemeId} onChange={e => { setSchemeId(e.target.value); setName(layer.schemes.find(s => s.id === e.target.value)?.name ?? ""); }}>
          <option value="">选择已保存的方案</option>
          {layer.schemes.map(s => <option value={s.id} key={s.id}>{s.name}</option>)}
        </select>
        <input aria-label="方案名称" className="ui-textarea w-full" value={name} maxLength={100} placeholder="方案名称" onChange={e => setName(e.target.value)} />
        <div className="flex gap-2 flex-wrap">
          <button type="button" className={button} disabled={!chosen} onClick={loadScheme}>载入草稿</button>
          <button type="button" className={button} disabled={!name.trim() || !css.trim()} onClick={() => void saveCopy()}>另存一份</button>
          <button type="button" className={button} disabled={!chosen || !name.trim()} onClick={() => void rename()}>重命名</button>
          <button type="button" className={button} disabled={!chosen} onClick={() => void remove()}>删除方案</button>
        </div>
        <p className="ts-12 leading-relaxed">载入不自动覆盖，另存不修改原方案。全部页面和方案随主题包备份迁移。</p>
      </div>
    </fieldset>
  </div>;
}
