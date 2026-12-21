// lib/memory-service.ts
// High-level memory orchestration: retrieve long-term memories for prompt injection.

import type { MemoryConfig, MemoryEntry } from "./memory-types";
import { loadMemoryEntriesByType } from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { generateEmbedding, resolveEmbeddingModel, cosineSimilarity, keywordSearch } from "./memory-embedding";
import { estimateTokens } from "./token-counter";

/**
 * Recall only the requested role's memories. Avoid an embedding request if all
 * entries fit or there is no useful query. Keyword matches and recent entries
 * remain available even when vectors are missing, incompatible, or unavailable.
 */
export async function retrieveMemoriesForPrompt(
    characterId: string,
    currentContext: string,
    config: MemoryConfig
): Promise<MemoryEntry[]> {
    const budget = config.longTermTokenBudget;
    if (!(budget > 0)) return [];
    const longTermEntries = await loadMemoryEntriesByType(characterId, "long_term");
    if (longTermEntries.length === 0) return [];

    const totalTokens = longTermEntries.reduce((total, entry) => total + entryCost(entry), 0);
    if (totalTokens <= budget) return longTermEntries;

    const recent = [...longTermEntries].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    // Don't spend retrieval work on individual entries that cannot fit.
    const eligible = recent.filter(entry => entryCost(entry) <= budget);
    const query = currentContext.trim();
    if (!query || eligible.length === 0) return fillByBudget(eligible, budget);

    let vectorRanked: MemoryEntry[] = [];
    const vectorCandidates = eligible.filter(entry => isUsableVector(entry.embedding));
    if (config.vectorRecallEnabled && vectorCandidates.length > 0) {
        try {
            const apiConfig = resolveAuxiliaryApiConfig("embeddingApiConfigId");
            if (apiConfig && resolveEmbeddingModel(apiConfig)) {
                const queryEmbedding = await generateEmbedding(query, apiConfig);
                if (isUsableVector(queryEmbedding)) {
                    vectorRanked = vectorCandidates
                        .filter(entry => entry.embedding!.length === queryEmbedding.length)
                        .map(entry => ({ entry, score: cosineSimilarity(queryEmbedding, entry.embedding!) }))
                        .filter(result => Number.isFinite(result.score))
                        .sort((a, b) => b.score - a.score)
                        .map(result => result.entry);
                }
            }
        } catch {
            // A retrieval/config failure must not erase role memory.
        }
    }

    const vectorIds = new Set(vectorRanked.map(entry => entry.id));
    const withoutVectors = eligible.filter(entry => !vectorIds.has(entry.id));
    const keywordRanked = keywordSearch(query, withoutVectors, withoutVectors.length)
        .filter(result => result.score > 0)
        .map(result => result.entry);

    // Give matching unindexed memories a chance even when old vectors exist.
    // Otherwise use the existing vector ranking, with recency as final fallback.
    const seen = new Set<string>();
    const ranked = [...keywordRanked, ...vectorRanked, ...eligible].filter(entry => {
        if (seen.has(entry.id)) return false;
        seen.add(entry.id);
        return true;
    });
    return fillByBudget(ranked, budget);
}

function isUsableVector(value: number[] | null | undefined): value is number[] {
    if (!Array.isArray(value) || !value.length || !value.every(Number.isFinite)) return false;
    const magnitudeSquared = value.reduce((sum, n) => sum + n * n, 0);
    return Number.isFinite(magnitudeSquared) && magnitudeSquared > 0;
}

function entryCost(entry: MemoryEntry): number {
    return estimateTokens(entry.content) + 4;
}

export async function retrieveCoreMemoriesForPrompt(
    characterId: string,
    config: MemoryConfig,
): Promise<MemoryEntry[]> {
    if (!(config.coreMemoryTokenBudget > 0)) return [];
    const coreEntries = await loadMemoryEntriesByType(characterId, "core");
    if (coreEntries.length === 0) return [];

    const sorted = [...coreEntries].sort((a, b) => {
        const aActive = a.metadata?.active ? 1 : 0;
        const bActive = b.metadata?.active ? 1 : 0;
        if (aActive !== bActive) return bActive - aActive;
        const aDate = String(a.metadata?.eventDate ?? a.updatedAt ?? a.createdAt);
        const bDate = String(b.metadata?.eventDate ?? b.updatedAt ?? b.createdAt);
        return bDate.localeCompare(aDate);
    });

    return fillByBudget(sorted, config.coreMemoryTokenBudget);
}

/** Pick entries in priority order, skipping entries too large for remaining budget. */
function fillByBudget(entries: MemoryEntry[], budget: number): MemoryEntry[] {
    const result: MemoryEntry[] = [];
    let used = 0;
    for (const entry of entries) {
        const tokens = entryCost(entry);
        if (used + tokens > budget) continue;
        result.push(entry);
        used += tokens;
    }
    return result;
}
