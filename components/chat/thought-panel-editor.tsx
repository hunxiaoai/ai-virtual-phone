"use client";

import { useState, type ReactNode } from "react";
import { Pencil } from "lucide-react";
import { saveMessageThoughtEdit, type ChatMessage } from "@/lib/chat-storage";
import { editableThoughtFields } from "@/lib/thought-schemes";

export function ThoughtPanelEditor({ message, ownerId, children, onSaved }: {
    message: ChatMessage;
    ownerId: string;
    children: ReactNode;
    onSaved: (message: ChatMessage) => void;
}) {
    const [editing, setEditing] = useState<{ expected: ChatMessage; values: Record<string, string> } | null>(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const fields = ownerId ? editableThoughtFields(editing?.expected ?? message, ownerId) : [];
    if (!editing) return <>
        {children}
        {fields.length > 0 && message.role === "assistant" && !message.isRetracted && (
            <div className="chat-thought-actions">
                <button type="button" onClick={() => {
                    setError("");
                    setEditing({ expected: message, values: Object.fromEntries(fields.map(f => [f.key, f.value])) });
                }}><Pencil size={14} strokeWidth={1.8} /> 编辑心声</button>
            </div>
        )}
    </>;
    const save = async () => {
        if (saving) return;
        setSaving(true);
        setError("");
        try {
            const updated = await saveMessageThoughtEdit(editing.expected, ownerId, editing.values);
            onSaved(updated);
            setEditing(null);
        } catch (e) {
            setError(e instanceof Error ? e.message : "保存失败，请重试");
        } finally { setSaving(false); }
    };
    return <form className="chat-thought-editor" data-ui="thought-editor" onSubmit={e => { e.preventDefault(); void save(); }}>
        {fields.map(f => {
            const numeric = f.kind === "bar" || f.kind === "number";
            const setValue = (value: string) => setEditing(current => current ? { ...current, values: { ...current.values, [f.key]: value } } : null);
            return <label key={f.key} className={numeric ? "chat-thought-field-number" : "chat-thought-field-text"}>
                <span>{f.label}{numeric && <small> {f.min}–{f.max}</small>}</span>
                {f.kind === "long"
                    ? <textarea rows={3} disabled={saving} value={editing.values[f.key]} maxLength={f.maxLength} onChange={e => setValue(e.target.value)} />
                    : <input type={numeric ? "number" : "text"} min={numeric ? f.min : undefined} max={numeric ? f.max : undefined} step={numeric ? "any" : undefined} required={numeric} maxLength={numeric ? undefined : f.maxLength} disabled={saving} value={editing.values[f.key]} onChange={e => setValue(e.target.value)} />}
            </label>;
        })}
        {error && <p role="alert" className="chat-thought-edit-error">{error}</p>}
        <div className="chat-thought-actions">
            <button type="button" disabled={saving} onClick={() => { setEditing(null); setError(""); }}>取消</button>
            <button type="submit" className="chat-thought-save" disabled={saving}>{saving ? "保存中…" : "保存"}</button>
        </div>
    </form>;
}
