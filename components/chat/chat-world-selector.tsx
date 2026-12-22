"use client";

import { useEffect, useMemo, useState } from "react";
import { CHARACTER_WORLDS_UPDATED_EVENT, loadCharacterWorldGroups, type CharacterWorldGroup } from "@/lib/character-world-storage";
import { ALL_CHAT_WORLDS, MIXED_CHAT_WORLD, buildCharacterWorldIndex } from "@/lib/role-memory-scope";

const SELECTION_KEY = "ai_phone_chat_world_filter_v1";
const SELECTION_EVENT = "chat-world-filter-updated";

/** View preference only: the actual memory boundary is always the role roster. */
export function useChatWorldFilter() {
    const [worlds, setWorlds] = useState<CharacterWorldGroup[]>([]);
    const [selected, setSelected] = useState(ALL_CHAT_WORLDS);
    useEffect(() => {
        const refresh = () => {
            const nextWorlds = loadCharacterWorldGroups();
            setWorlds(nextWorlds);
            let value = ALL_CHAT_WORLDS;
            try { value = localStorage.getItem(SELECTION_KEY) || ALL_CHAT_WORLDS; } catch { /* preference unavailable */ }
            setSelected(value === MIXED_CHAT_WORLD || nextWorlds.some(world => world.id === value) ? value : ALL_CHAT_WORLDS);
        };
        refresh();
        window.addEventListener(CHARACTER_WORLDS_UPDATED_EVENT, refresh);
        window.addEventListener(SELECTION_EVENT, refresh);
        window.addEventListener("storage", refresh);
        return () => {
            window.removeEventListener(CHARACTER_WORLDS_UPDATED_EVENT, refresh);
            window.removeEventListener(SELECTION_EVENT, refresh);
            window.removeEventListener("storage", refresh);
        };
    }, []);
    const index = useMemo(() => buildCharacterWorldIndex(worlds), [worlds]);
    const selectWorld = (id: string) => {
        setSelected(id);
        try { localStorage.setItem(SELECTION_KEY, id); window.dispatchEvent(new Event(SELECTION_EVENT)); } catch { /* keep current view */ }
    };
    return { worlds, selected, index, selectWorld };
}

export function ChatWorldSelector({ worlds, selected, selectWorld }: ReturnType<typeof useChatWorldFilter>) {
    return (
        <label className="flex items-center justify-between gap-3 mb-3 ts-13 text-[var(--c-text)]">
            <span className="shrink-0">世界观</span>
            <select
                aria-label="切换世界观"
                className="min-w-0 max-w-[75%] rounded-xl px-3 py-2 bg-[var(--c-input)] text-[var(--c-text-title)] ts-14"
                value={selected}
                onChange={event => selectWorld(event.target.value)}
            >
                <option value={ALL_CHAT_WORLDS}>全部世界</option>
                {worlds.map(world => <option key={world.id} value={world.id}>{world.name}</option>)}
                <option value={MIXED_CHAT_WORLD}>跨世界会话（待整理）</option>
            </select>
        </label>
    );
}
