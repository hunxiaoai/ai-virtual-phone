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

// The group's current roster is not the historical audience of every message.
// These IDs are character IDs (not names); an explicit [] means nobody knows.
type GroupMemorySession = {
    isGroup?: boolean;
    participantIds?: readonly string[];
    groupMemoryLegacyParticipantIds?: readonly string[];
};
type GroupMemoryRecord = { groupMemoryParticipantIds?: readonly string[] };

export type CharacterWorldIndex = ReadonlyMap<string, string>;
export const ALL_CHAT_WORLDS = "__all_worlds__";
export const MIXED_CHAT_WORLD = "__mixed_worlds__";

export function buildCharacterWorldIndex(groups: readonly { id: string; memberIds: readonly string[] }[]): Map<string, string> {
    return new Map(groups.flatMap(group => group.memberIds.map(id => [id, group.id] as const)));
}

export function getRosterWorldId(ids: readonly string[], index: CharacterWorldIndex): string | null {
    if (ids.length === 0) return null;
    const world = index.get(ids[0]);
    return world && ids.every(id => index.get(id) === world) ? world : null;
}

export function getChatSessionWorldId(session: GroupMemorySession & { contactId: string }, index: CharacterWorldIndex): string {
    return getRosterWorldId(session.isGroup ? session.participantIds ?? [] : [session.contactId], index) ?? MIXED_CHAT_WORLD;
}

export function matchesChatWorld(id: string, selected: string, index: CharacterWorldIndex): boolean {
    return selected === ALL_CHAT_WORLDS || index.get(id) === selected;
}

export function canGroupEventCrossWorldBoundary(session: GroupMemorySession | undefined, event: GroupMemoryRecord, index: CharacterWorldIndex, viewers: readonly string[]): boolean {
    const viewerWorld = getRosterWorldId(viewers, index);
    if (!viewerWorld) return false;
    if (session?.isGroup && getRosterWorldId(session.participantIds ?? [], index) !== viewerWorld) return false;
    const audience = session
        ? groupMemoryParticipantsAtEvent(session, event)
        : normalizeGroupMemoryParticipants(event.groupMemoryParticipantIds);
    return audience === undefined || getRosterWorldId(audience, index) === viewerWorld;
}

export function normalizeGroupMemoryParticipants(value: unknown): string[] | undefined {
    return Array.isArray(value)
        ? [...new Set(value.filter((id): id is string => typeof id === "string" && !!id))]
        : undefined;
}

export function snapshotGroupMemoryParticipants(session?: GroupMemorySession): string[] | undefined {
    if (!session?.isGroup) return undefined;
    return normalizeGroupMemoryParticipants(session.participantIds) ?? [];
}

export function groupMemoryParticipantsAtEvent(
    session: GroupMemorySession | undefined,
    event: GroupMemoryRecord,
): string[] | undefined {
    if (!session?.isGroup) return undefined;
    return normalizeGroupMemoryParticipants(event.groupMemoryParticipantIds)
        ?? normalizeGroupMemoryParticipants(session.groupMemoryLegacyParticipantIds)
        ?? snapshotGroupMemoryParticipants(session);
}

export function canRoleKnowGroupEvent(session: GroupMemorySession, event: GroupMemoryRecord, characterId: string, worldIndex?: CharacterWorldIndex): boolean {
    return !session.isGroup || (
        !!groupMemoryParticipantsAtEvent(session, event)?.includes(characterId)
        && (!worldIndex || canGroupEventCrossWorldBoundary(session, event, worldIndex, [characterId]))
    );
}

// A reconstructed batch can contain records originally posted to different
// audiences. Use the intersection rather than granting new knowledge on edit.
export function sharedGroupMemoryParticipants(
    session: GroupMemorySession | undefined,
    records: readonly GroupMemoryRecord[],
): string[] | undefined {
    if (!session?.isGroup || records.length === 0) return undefined;
    const audiences = records.map(record => new Set(groupMemoryParticipantsAtEvent(session, record)));
    return [...audiences[0]].filter(id => audiences.every(audience => audience.has(id)));
}

export function filterGroupMemoryHistory<T extends GroupMemoryRecord & { sessionId: string }>(
    history: readonly T[],
    sessions: readonly (GroupMemorySession & { id: string })[],
    characterIds: readonly string[],
    worldIndex?: CharacterWorldIndex,
): T[] {
    const byId = new Map(sessions.filter(session => session.isGroup).map(session => [session.id, session]));
    return history.filter(event => {
        const session = byId.get(event.sessionId);
        const audience = session
            ? groupMemoryParticipantsAtEvent(session, event)
            : normalizeGroupMemoryParticipants(event.groupMemoryParticipantIds);
        if (worldIndex && (session || audience !== undefined)
            && !canGroupEventCrossWorldBoundary(session, event, worldIndex, characterIds)) return false;
        return audience === undefined || characterIds.every(id => audience.includes(id));
    });
}
