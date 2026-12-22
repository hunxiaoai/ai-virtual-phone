"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, BookOpen, Plus, Trash2 } from "lucide-react";
import { loadChatSessions } from "@/lib/chat-storage";
import { loadCharacters } from "@/lib/character-storage";
import { resolveUserIdentity } from "@/lib/settings-storage";
import { createSideStory, deleteSideStory, listSideStories, type SideStory } from "@/lib/side-story-storage";
import { sendSideStoryTurn } from "@/lib/side-story-engine";
import { hydrateKvDb, isKvHydrated } from "@/lib/kv-db";

const field = "w-full rounded-xl border border-[var(--c-card-border)] bg-[var(--c-card)] px-3 py-2 text-sm";
const action = "rounded-xl border border-[var(--c-card-border)] bg-[var(--c-card)] px-4 py-2 text-sm disabled:opacity-40";
const errorText = (error: unknown) => error instanceof Error ? error.message : "操作失败，请重试。";

export function SideStoryPanel({ onClose }: { onClose: () => void }) {
    const [stories, setStories] = useState<SideStory[]>([]);
    const [selected, setSelected] = useState<string | null>(null);
    const [creating, setCreating] = useState(false);
    const [source, setSource] = useState("");
    const [title, setTitle] = useState("");
    const [mode, setMode] = useState<"online" | "offline">("online");
    const [premise, setPremise] = useState("");
    const [draft, setDraft] = useState("");
    const [busy, setBusy] = useState(false);
    const [ready, setReady] = useState(false);
    const [error, setError] = useState("");
    const lock = useRef(false);
    const controller = useRef<AbortController | null>(null);
    const active = stories.find(s => s.id === selected);
    const sessions = loadChatSessions().filter(s => !s.isSpectator);
    const characters = loadCharacters();
    function refresh() {
        setStories(listSideStories());
    }
    useEffect(() => {
        let mounted = true;
        void hydrateKvDb().then(() => {
            if (!mounted) return;
            if (!isKvHydrated()) { setError("存储尚未就绪，请退出重试。"); return; }
            try { refresh(); setReady(true); } catch (e) { setError(errorText(e)); }
        });
        return () => { mounted = false; controller.current?.abort(); };
    }, []);

    async function create() {
        if (!ready || lock.current) return;
        lock.current = true; setBusy(true); setError("");
        try {
            const session = loadChatSessions().find(s => s.id === source && !s.isSpectator);
            if (!session) throw new Error("请选择有效的主线会话。");
            const ids = [...new Set(session.isGroup ? session.participantIds ?? [] : [session.contactId])];
            const roles = ids.map(id => characters.find(c => c.id === id));
            const validRoles = roles.filter((r): r is NonNullable<typeof r> => !!r);
            if (!ids.length || validRoles.length !== ids.length) throw new Error("该会话存在缺失角色，无法创建番外。");
            const identity = resolveUserIdentity(session.isGroup ? undefined : session.contactId, session.isGroup ? "group_chat" : "chat");
            const story = await createSideStory({ originSessionId: session.id, isGroup: !!session.isGroup, title, mode, premise,
                roles: validRoles, user: identity ?? { name: "用户" } });
            refresh(); setSelected(story.id); setCreating(false);
            setTitle(""); setPremise(""); setDraft("");
        } catch (e) { setError(errorText(e)); }
        finally { lock.current = false; setBusy(false); }
    }
    async function send() {
        if (!active || lock.current || !draft.trim()) return;
        lock.current = true; setBusy(true); setError("");
        const abort = new AbortController();
        controller.current = abort;
        try {
            await sendSideStoryTurn(active.id, draft, abort.signal);
            refresh(); setDraft("");
        } catch (e) {
            if (!abort.signal.aborted) { setError(errorText(e)); try { refresh(); } catch { /* keep draft */ } }
        } finally { controller.current = null; lock.current = false; setBusy(false); }
    }
    async function remove() {
        if (!active || lock.current || !window.confirm("删除此番外及其全部剧情？主线不会受到影响。")) return;
        lock.current = true; setBusy(true); setError("");
        try { await deleteSideStory(active.id); refresh(); setSelected(null); setDraft(""); }
        catch (e) { setError(errorText(e)); try { refresh(); } catch { /* preserve error */ } }
        finally { lock.current = false; setBusy(false); }
    }
    function back() {
        if (busy) return;
        if (active || creating) { setSelected(null); setCreating(false); setError(""); setDraft(""); }
        else onClose();
    }

    return (
        <section className="side-story-panel flex h-full min-h-0 flex-col" data-appearance-mode={active?.mode ?? (creating ? "create" : "list")} style={{background: "var(--c-bg, var(--c-card))", color: "var(--c-text)", paddingBottom: "var(--chat-tabbar-height, 68px)"}}>
            <header
                className="side-story-header flex shrink-0 items-center gap-3 px-4 py-3 border-b border-[var(--c-card-border)]"
                style={{ paddingTop: "calc(var(--page-header-safe-top, 48px) + 12px)" }}
            >
                <button aria-label="返回" disabled={busy} onClick={back}><ArrowLeft size={22} /></button>
                <div className="min-w-0 flex-1">
                    <h2 className="truncate text-base font-semibold">{active?.title ?? (creating ? "新建番外" : "独立番外")}</h2>
                    <p className="text-xs opacity-60">不计入主线记忆 · {active ? (active.mode === "online" ? "线上" : "线下") : "独立剧情"}</p>
                </div>
                {active ? <button aria-label="删除番外" disabled={busy} onClick={() => void remove()}><Trash2 size={20}/></button>
                    : !creating && <button aria-label="新建番外" disabled={!ready || busy} onClick={() => {setCreating(true); setError("");}}><Plus size={24}/></button>}
            </header>
            {error && <p role="alert" className="mx-4 mt-3 rounded-lg border border-red-400 p-2 text-sm">{error}</p>}
            {active ? <>
                <div className="side-story-content flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-4">
                    <p className="text-xs opacity-70">{active.roles.map(r => r.name).join("、")} · {active.user.name}</p>
                    {active.premise && <div className="side-story-premise rounded-xl border border-[var(--c-card-border)] p-3 whitespace-pre-wrap break-words text-sm"><p className="mb-2 text-xs opacity-60">开场设定</p>{active.premise}</div>}
                    {active.turns.map(turn => <div key={turn.id} className="space-y-3">
                        <div className="side-story-user ml-8 rounded-2xl border border-[var(--c-card-border)] bg-[var(--c-card)] p-3 whitespace-pre-wrap break-words text-sm">{turn.input}</div>
                        <div className="side-story-assistant mr-5 rounded-2xl bg-[var(--c-card)] p-3 whitespace-pre-wrap break-words text-sm leading-relaxed">{turn.reply}</div>
                    </div>)}
                    {!active.turns.length && <p className="text-center py-8 text-sm opacity-60">输入第一句话，开始独立剧情。</p>}
                </div>
                <form className="side-story-composer flex items-end gap-2 p-3 border-t border-[var(--c-card-border)]" onSubmit={e => {e.preventDefault(); void send();}}>
                    <textarea className={field + " min-w-0 flex-1"} rows={2} maxLength={8000} value={draft} disabled={busy} onChange={e=>setDraft(e.target.value)} placeholder="在番外中说些什么…" />
                    {busy ? <button type="button" className={action + " shrink-0 whitespace-nowrap"} onClick={()=>controller.current?.abort()}>停止</button> : <button className={action + " shrink-0 whitespace-nowrap"} disabled={!draft.trim()} type="submit">发送</button>}
                </form>
            </> : creating ? <form className="side-story-create flex-1 overflow-y-auto p-4 space-y-4" onSubmit={e=>{e.preventDefault(); void create();}}>
                <label className="block text-sm">选择角色所在会话
                    <select className={field+" mt-2"} value={source} onChange={e=>setSource(e.target.value)} required disabled={busy}>
                        <option value="">请选择</option>
                        {sessions.map(s=><option key={s.id} value={s.id}>{s.isGroup ? s.groupName || "群聊" : s.alias || characters.find(c=>c.id===s.contactId)?.name || "私聊"}</option>)}
                    </select>
                </label>
                <label className="block text-sm">番外名称<input className={field+" mt-2"} value={title} maxLength={100} onChange={e=>setTitle(e.target.value)} required disabled={busy} placeholder="例如：平行世界的周末" /></label>
                <label className="block text-sm">演绎方式<select className={field+" mt-2"} value={mode} onChange={e=>setMode(e.target.value as "online" | "offline")} disabled={busy}><option value="online">线上聊天</option><option value="offline">线下叙事</option></select></label>
                <label className="block text-sm">开场设定（选填）<textarea className={field+" mt-2"} rows={5} maxLength={12000} value={premise} onChange={e=>setPremise(e.target.value)} disabled={busy} placeholder="在这里补充番外背景、关系或开场事件。" /></label>
                <p className="text-xs opacity-70">仅复制角色与用户设定，不读取主线聊天、记忆、世界书或预设。使用已绑定的聊天 API；本版仅支持文本。</p>
                <button type="submit" className={action+" w-full"} disabled={busy || !ready || !source || !title.trim()}>{busy ? "创建中…" : "创建番外"}</button>
            </form> : <div className="side-story-list flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
                {!ready && !error && <p className="text-sm opacity-60">正在读取番外…</p>}
                {ready && !stories.length && <div className="flex flex-col items-center gap-3 p-8 text-center"><BookOpen size={36}/><p>暂无番外</p><button className={action} onClick={()=>setCreating(true)}>新建番外</button></div>}
                {stories.map(story => <button key={story.id} className="side-story-list-item w-full rounded-xl bg-[var(--c-card)] border border-[var(--c-card-border)] p-4 text-left" onClick={() => {setSelected(story.id); setDraft(""); setError("");}}>
                    <div className="font-semibold break-words">{story.title}</div>
                    <p className="mt-1 text-xs opacity-70">{story.mode === "online" ? "线上" : "线下"} · {story.roles.map(r=>r.name).join("、")} · {story.turns.length} 轮</p>
                </button>)}
            </div>}
        </section>
    );
}
