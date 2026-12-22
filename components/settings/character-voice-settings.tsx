"use client";

import { useEffect, useRef, useState } from "react";
import type { VoiceApiConfig } from "@/lib/settings-types";
import { voiceOptionsForConfig } from "@/lib/voice-options";
import { synthesizeSpeech } from "@/lib/tts-service";
import { Input, Select } from "@/components/ui/form";

type Props = {
    characterName: string;
    configs: VoiceApiConfig[];
    activeConfigId?: string;
    overrides: Record<string, string>;
    onSave: (configId: string, voiceId: string) => void;
};

export function CharacterVoiceSettings({ characterName, configs, activeConfigId, overrides, onSave }: Props) {
    const [selectedId, setSelectedId] = useState(activeConfigId || configs[0]?.id || "");
    const selected = configs.find(config => config.id === selectedId) ?? configs.find(config => config.id === activeConfigId) ?? configs[0];
    const activeConfig = configs.find(config => config.id === activeConfigId);
    return (
        <section className="flex flex-col gap-3">
            <p className="settings-menu-section-title">角色独立音色</p>
            <div className="g-card flex min-w-0 flex-col gap-3 rounded-2xl p-4">
                {configs.length === 0 ? (
                    <p className="text-sm opacity-70">请先在语音 API 设置中添加语音方案。</p>
                ) : (
                    <>
                        <p className="text-sm opacity-70">
                            聊天实际使用：{activeConfig ? activeConfig.name || activeConfig.provider : "未绑定语音 API，请先完成上方绑定"}。
                            同一方案可为每个角色指定不同音色。
                        </p>
                        <label className="flex min-w-0 flex-col gap-1.5 text-sm">
                            语音方案
                            <Select value={selected?.id ?? ""} onChange={event => setSelectedId(event.target.value)}>
                                {configs.map(config => <option key={config.id} value={config.id}>{config.name || config.provider}{config.id === activeConfigId ? "（聊天使用）" : ""}</option>)}
                            </Select>
                        </label>
                        {selected && <VoiceEditor key={selected.id} config={selected} characterName={characterName} savedVoice={overrides[selected.id] ?? ""} onSave={voice => onSave(selected.id, voice)} />}
                    </>
                )}
            </div>
        </section>
    );
}

function VoiceEditor({ config, characterName, savedVoice, onSave }: {
    config: VoiceApiConfig;
    characterName: string;
    savedVoice: string;
    onSave: (voice: string) => void;
}) {
    const [draft, setDraft] = useState(savedVoice);
    const [busy, setBusy] = useState(false);
    const [sample, setSample] = useState("");
    const [error, setError] = useState("");
    const live = useRef(true);
    const sampleRef = useRef("");
    useEffect(() => {
        live.current = true;
        return () => {
            live.current = false;
            if (sampleRef.current) URL.revokeObjectURL(sampleRef.current);
        };
    }, []);
    useEffect(() => { setDraft(savedVoice); }, [savedVoice]);
    const options = voiceOptionsForConfig(config);
    const effective = draft.trim() || config.defaultVoice;
    const updateDraft = (id: string) => {
        setDraft(id);
        setError("");
        if (sampleRef.current) URL.revokeObjectURL(sampleRef.current);
        sampleRef.current = "";
        setSample("");
    };
    const preview = async () => {
        if (busy) return;
        setBusy(true);
        setError("");
        if (sampleRef.current) URL.revokeObjectURL(sampleRef.current);
        sampleRef.current = "";
        setSample("");
        try {
            const blob = await synthesizeSpeech("你好，很高兴认识你。这是我的声音。", { ...config, defaultVoice: effective });
            if (!blob) throw new Error("未返回音频");
            if (!live.current) return;
            const url = URL.createObjectURL(blob);
            sampleRef.current = url;
            setSample(url);
        } catch (e) {
            if (live.current) setError(e instanceof Error ? e.message : String(e));
        } finally {
            if (live.current) setBusy(false);
        }
    };
    return (
        <>
            <p className="text-sm break-all">{characterName} 当前音色：<strong>{savedVoice || `跟随方案（${config.defaultVoice || "默认"}）`}</strong></p>
            <label className="flex min-w-0 flex-col gap-1.5 text-sm">
                选择音色
                <Select disabled={busy} value={options.some(voice => voice.id === draft) ? draft : ""} onChange={event => updateDraft(event.target.value)}>
                    <option value="">选择内置或已同步音色</option>
                    {options.map(voice => <option key={voice.id} value={voice.id}>{voice.name}</option>)}
                </Select>
            </label>
            <label className="flex min-w-0 flex-col gap-1.5 text-sm">
                自定义 Voice ID
                <Input value={draft} disabled={busy} maxLength={160} onChange={event => updateDraft(event.target.value)} placeholder="粘贴购买的音色 ID，留空跟随默认" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
            </label>
            <p className="text-xs opacity-60">购买的音色可直接填 ID，也可先在语音 API 设置中同步账户音色。旧语音不会自动重新合成。</p>
            <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="rounded-xl bg-black px-4 py-2 text-sm text-white disabled:opacity-40 whitespace-nowrap" disabled={busy || draft.trim() === savedVoice} onClick={() => onSave(draft.trim())}>保存音色</button>
                <button type="button" className="rounded-xl border border-[var(--c-card-border)] px-3 py-2 text-sm disabled:opacity-40 whitespace-nowrap" disabled={busy || !config.enableTTS || !config.apiKey?.trim()} onClick={() => void preview()}>{busy ? "合成中…" : "生成试听"}</button>
                <button type="button" className="rounded-xl border border-[var(--c-card-border)] px-3 py-2 text-sm disabled:opacity-40 whitespace-nowrap" disabled={busy || (!draft && !savedVoice)} onClick={() => { updateDraft(""); onSave(""); }}>恢复默认</button>
            </div>
            {sample && <audio controls playsInline src={sample} className="w-full" />}
            {error && <p role="alert" className="text-sm text-red-600 break-words">试听失败：{error}</p>}
            <p className="text-xs opacity-60">仅点击生成试听时调用语音 API（可能计费），保存不产生语音费用。</p>
        </>
    );
}
