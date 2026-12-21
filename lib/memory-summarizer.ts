// lib/memory-summarizer.ts
// Auto-summarization engine: summarizes short-term events into long-term memories.
// Trigger: every N events (configurable). Short-term events are NOT deleted after summarization.

import type { MemoryEntry } from "./memory-types";
import { DEFAULT_SUMMARIZATION_PROMPT } from "./memory-types";
import {
    loadMemoryConfig,
    loadMemoryEntriesByType,
    loadSummaryProgress,
    saveSummaryWithProgress,
    deleteMemoryEntries,
    getEventCounter,
    consumeEventCounter,
    getLastSummarizedTimestamp,
    setLastSummarizedTimestamp,
    incrementCoreMemoryCounter,
} from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { loadNativeTimeline, formatTimelineForSummarization, filterTimelineByAllowedSources } from "./short-term-assembler";
import { generateEmbedding, resolveEmbeddingModel } from "./memory-embedding";
import { simpleLLMCall } from "./api-helpers";
import { maybeRunCoreMemoryPipeline } from "./core-memory-builder";
import { createSummaryProgress, inclusiveLegacyStart, eventReceiptKeys, selectSummaryInputs, advanceSummaryProgress } from "./summary-progress";

/** Per-character lock to prevent concurrent summarization. */
const summarizingSet = new Set<string>();

/**
 * Check if summarization should run based on event counter, then execute.
 * Trigger: counter >= summarizationEventInterval.
 * API config is resolved from auxiliary binding (global, not per-character).
 */
export async function maybeRunSummarization(
    characterId: string,
    characterName: string
): Promise<void> {
    const config = loadMemoryConfig();
    if (!config.autoSummarizeEnabled) return;

    const counter = getEventCounter(characterId);
    if (counter < config.summarizationEventInterval) return;

    await runSummarizationPipeline(characterId, characterName);
}

/**
 * Run the full summarization pipeline.
 * Reads events since last summarization, summarizes them, saves as long-term memory.
 * Does NOT delete short-term events — they are only trimmed by token budget elsewhere.
 * API config is resolved from auxiliary binding (global, not per-character).
 */
type SummaryOptions = {
    force?: boolean;
    /** Manual requests may summarize even a single new event. */
    manual?: boolean;
    /** 手动指定总结起点（覆盖进度水位线）；force 为真时忽略 */
    sinceTimestamp?: string;
};

export async function runSummarizationPipeline(
    characterId: string,
    characterName: string,
    options?: SummaryOptions,
): Promise<{ success: boolean; error?: string }> {
    // Manual and automatic callers share this per-role lock in the current app instance.
    if (summarizingSet.has(characterId)) return { success: false, error: "该角色正在总结长期记忆，请稍后再试" };
    summarizingSet.add(characterId);
    try {
        return await summarize(characterId, characterName, options);
    } finally {
        summarizingSet.delete(characterId);
    }
}

async function summarize(characterId: string, characterName: string, options?: SummaryOptions): Promise<{ success: boolean; error?: string }> {
    const config = loadMemoryConfig();
    const pendingCount = getEventCounter(characterId);

    // Resolve API from auxiliary binding
    const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (!apiConfig) {
        return { success: false, error: "未配置记忆总结 API（请在绑定配置 → 辅助API绑定中设置）" };
    }

    const storedProgress = await loadSummaryProgress(characterId, "long_term");
    const progress = storedProgress ?? createSummaryProgress(characterId, "long_term", getLastSummarizedTimestamp(characterId));
    const replay = Boolean(options?.force || options?.sinceTimestamp);
    const afterTimestamp = options?.force ? undefined : options?.sinceTimestamp ?? inclusiveLegacyStart(progress.legacyBoundary);
    // Reopening a previously disabled source can recover its previously unprocessed events
    // within the migration boundary. Never mark disabled events as processed.
    const eligible = filterTimelineByAllowedSources(
        loadNativeTimeline(characterId, afterTimestamp ? { afterTimestamp } : undefined),
        config.shortTermAllowedSources,
    );
    const allEntries = selectSummaryInputs(eligible, progress, eventReceiptKeys, replay);

    const minimum = options?.manual || replay ? 1 : 4;
    if (allEntries.length < minimum) {
        // A failed / incomplete batch is not marked as processed. When automatic
        // triggering sees fewer than four inputs, keep them available for the next run.
        if (allEntries.length === 0 && !replay) consumeEventCounter(characterId, pendingCount);
        return { success: false, error: allEntries.length === 0 ? "没有可总结的事件" : "事件不足 4 条" };
    }

    const formatted = formatTimelineForSummarization(allEntries);
    if (!formatted) return { success: false, error: "格式化事件数据失败" };

    const { eventsText, earliest, latest } = formatted;

    // Use user-editable prompt template from config, with placeholder substitution
    const promptTemplate = config.summarizationPrompt?.trim() || DEFAULT_SUMMARIZATION_PROMPT;
    const summaryPrompt = promptTemplate
        .replace(/\{\{char\}\}/gi, characterName)
        .replace(/\{\{earliest\}\}/gi, earliest)
        .replace(/\{\{latest\}\}/gi, latest)
        .replace(/\{\{events\}\}/gi, eventsText);

    // Call LLM for summarization — compatible with all providers
    // label 用于在「底层调用大模型日志」中标识这是记忆总结调用
    const result = await simpleLLMCall(
        apiConfig,
        [{ role: "user", content: summaryPrompt }],
        { temperature: 0.3, label: `记忆总结·${characterName}` },
    );

    if (!result.content?.trim()) {
        return { success: false, error: result.error || "LLM 返回了空内容" };
    }

    if (result.wasTruncated) {
        console.warn("[MemorySummarizer] Summary generation truncated:", result.finishReason);
        return { success: false, error: "记忆总结结果疑似被截断，已取消入库，请稍后重试或提高模型输出上限" };
    }

    const summary = result.content.trim();

    // Generate embedding for the summary (only if vector recall is enabled)
    let embedding: number[] | undefined;
    if (config.vectorRecallEnabled) {
        try {
            const embeddingApiConfig = resolveAuxiliaryApiConfig("embeddingApiConfigId");
            if (embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig)) {
                const emb = await generateEmbedding(summary, embeddingApiConfig);
                if (emb) embedding = emb;
            }
        } catch { /* A missing embedding must not prevent saving the summary. */ }
    }

    // Determine sourceApp: use the most common source among summarized entries
    const sourceCounts = new Map<string, number>();
    for (const e of allEntries) {
        sourceCounts.set(e.sourceApp, (sourceCounts.get(e.sourceApp) || 0) + 1);
    }
    let dominantSource = "chat";
    let maxCount = 0;
    for (const [src, count] of sourceCounts) {
        if (count > maxCount) { dominantSource = src; maxCount = count; }
    }
    const sourceSessionIds = Array.from(new Set(
        allEntries
            .flatMap(entry => [entry.sessionId, entry.groupSessionId])
            .filter((sessionId): sessionId is string => Boolean(sessionId)),
    ));

    // Save as long-term memory
    const now = new Date().toISOString();
    const longTermEntry: MemoryEntry = {
        id: `mem_lt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        characterId,
        sourceApp: dominantSource as MemoryEntry["sourceApp"],
        type: "long_term",
        content: summary,
        embedding,
        importance: 0.8,
        createdAt: now,
        updatedAt: now,
        metadata: {
            origin: "auto_summary",
            summarizedEvents: allEntries.length,
            sourceEventRefs: allEntries.map(entry => ({
                id: entry.id,
                sourceApp: entry.sourceApp,
                sessionId: entry.sessionId,
                groupSessionId: entry.groupSessionId,
                timestamp: entry.timestamp,
            })),
            timeSpan: `${earliest} ~ ${latest}`,
            sourceSessionIds,
        },
    };
    await saveSummaryWithProgress(longTermEntry, advanceSummaryProgress(progress, allEntries, eventReceiptKeys));

    // Update last summarized timestamp + reset counter
    const previous = getLastSummarizedTimestamp(characterId);
    if (!previous || latest > previous) setLastSummarizedTimestamp(characterId, latest);
    // A user-selected replay can omit pending events outside its range.
    if (!options?.sinceTimestamp || options?.force) consumeEventCounter(characterId, pendingCount);

    incrementCoreMemoryCounter(characterId);
    try {
        await maybeRunCoreMemoryPipeline(characterId, characterName);
    } catch {
        // The long-term memory was already committed. Keep the pending core counter for retry.
        console.warn("[MemorySummarizer] Core summary failed after long-term save");
    }

    // Soft cap: only prune automatic long-term summaries explicitly referenced
    // by a retained core summary. Never prune core, manual, edited, or other app memories.
    try {
        const allLongTerm = await loadMemoryEntriesByType(characterId, "long_term");
        const coreEntries = await loadMemoryEntriesByType(characterId, "core");
        const coreReferences = new Set(coreEntries.flatMap(entry =>
            Array.isArray(entry.metadata?.sourceLongTermMemoryIds)
                ? entry.metadata.sourceLongTermMemoryIds.map(String) : [],
        ));
        const excess = Math.max(0, allLongTerm.length - config.maxLongTermEntries);
        if (excess > 0 && coreReferences.size > 0) {
            const eligible = allLongTerm.filter(entry =>
                entry.id !== longTermEntry.id
                && coreReferences.has(entry.id)
                && (entry.metadata?.origin === "auto_summary"
                    || (!entry.metadata?.origin && typeof entry.metadata?.summarizedEvents === "number"))
                && !entry.id.includes("_manual_")
                && !entry.metadata?.editedByUser
                && !entry.metadata?.locked
                && !entry.metadata?.pinned
            );
            await deleteMemoryEntries(eligible.slice(0, excess).map(entry => entry.id));
        }
    } catch {
        console.warn("[MemorySummarizer] Long-term retention cleanup failed");
    }

    console.log(`[MemorySummarizer] Summarized ${allEntries.length} entries → 1 long-term memory`);
    return { success: true };
}
