// Stable, role-scoped receipts for successful summary inputs.
// The old timestamp is only a fixed migration boundary, not a moving filter.
export type SummaryKind = "long_term" | "core";
export type SummaryProgress = {
    id: string;
    characterId: string;
    kind: SummaryKind;
    legacyBoundary: string | null;
    revision: number;
    covered: string[];
};

type EventRef = {
    id: string;
    sourceApp: string;
    sessionId?: string;
    groupSessionId?: string;
    timestamp: string;
    summaryActivityKeys?: string[];
};

export function progressId(characterId: string, kind: SummaryKind): string {
    return JSON.stringify([characterId, kind]);
}

export function createSummaryProgress(
    characterId: string, kind: SummaryKind, legacyBoundary: string | null,
): SummaryProgress {
    return { id: progressId(characterId, kind), characterId, kind, legacyBoundary, revision: 0, covered: [] };
}

// The native timeline's afterTimestamp is exclusive. Include the legacy boundary:
// the old implementation could have skipped other events at exactly this instant.
export function inclusiveLegacyStart(boundary: string | null): string | undefined {
    if (!boundary) return undefined;
    const ms = Date.parse(boundary);
    return Number.isFinite(ms) ? new Date(ms - 1).toISOString() : undefined;
}

export function eventReceiptKeys(entry: EventRef): string[] {
    const scope = [entry.sourceApp, entry.sessionId ?? "", entry.groupSessionId ?? "", entry.id];
    if (entry.summaryActivityKeys?.length) {
        return entry.summaryActivityKeys.map(activity => JSON.stringify([...scope, activity]));
    }
    return [JSON.stringify([...scope, entry.timestamp])];
}

export function coreReceiptKeys(entry: { id: string }): string[] {
    return [entry.id];
}

export function selectSummaryInputs<T>(
    entries: T[], progress: SummaryProgress, keys: (entry: T) => string[],
    replay = false,
): T[] {
    const seen = new Set(replay ? [] : progress.covered);
    return entries.filter(entry => {
        const identities = keys(entry);
        if (identities.every(id => seen.has(id))) return false;
        for (const id of identities) seen.add(id);
        return true;
    });
}

export function advanceSummaryProgress<T>(
    progress: SummaryProgress, entries: T[], keys: (entry: T) => string[],
): SummaryProgress {
    return {
        ...progress,
        revision: progress.revision + 1,
        covered: Array.from(new Set([...progress.covered, ...entries.flatMap(keys)])),
    };
}
