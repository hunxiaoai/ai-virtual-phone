// Keep the knowledge scope of each event when multiple character timelines are
// combined for a group prompt. The source timelines remain the source of truth.
type MemoryEvent = {
    id: string;
    sourceApp: string;
    sourceDetail?: string;
    sessionId?: string;
    groupSessionId?: string;
    customAppId?: string;
    timestamp: string;
    content: string;
};

export function isGroupMemoryEvent(entry: MemoryEvent): boolean {
    return entry.sourceApp === "chat" && (
        entry.sourceDetail === "group" ||
        (entry.sourceDetail === "chat_offline" && !!entry.groupSessionId)
    );
}

export function roleMemoryEventKey(entry: MemoryEvent): string {
    // A single post/event may have different visible content for different
    // characters. Do not overwrite a restricted view with another role's view.
    return JSON.stringify([
        entry.sourceApp, entry.sourceDetail ?? "", entry.sessionId ?? "",
        entry.groupSessionId ?? "", entry.customAppId ?? "", entry.id,
        entry.timestamp, entry.content,
    ]);
}

export function mergeRoleMemoryEntries<T extends MemoryEvent>(
    timelines: ReadonlyArray<{ characterId: string; entries: readonly T[] }>,
    characterName: (id: string) => string,
): Array<T & { knownByCharacterIds: string[]; originalContent: string }> {
    const allIds = [...new Set(timelines.map(t => t.characterId))];
    const merged = new Map<string, { entry: T; knownBy: Set<string> }>();

    for (const { characterId, entries } of timelines) {
        for (const entry of entries) {
            const key = roleMemoryEventKey(entry);
            const existing = merged.get(key);
            if (existing) existing.knownBy.add(characterId);
            else merged.set(key, { entry, knownBy: new Set([characterId]) });
        }
    }

    return [...merged.values()].map(({ entry, knownBy }) => {
        const knownByCharacterIds = allIds.filter(id => knownBy.has(id));
        const names = knownByCharacterIds.map(id => characterName(id));
        const content = knownByCharacterIds.length === allIds.length
            ? entry.content
            : `【仅以下角色知晓此记忆：${names.join("、")}；其他角色不得直接知晓或引用，除非剧情中已被告知】\n${entry.content}`;
        return { ...entry, content, originalContent: entry.content, knownByCharacterIds };
    }).sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}
