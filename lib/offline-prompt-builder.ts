// lib/offline-prompt-builder.ts
// 线下聊天历史构造：把「线下轮次」（ChatOfflineTurn）转成与线上同构的 ChatMessage[]。
// assistant 消息内容用 <content> + 摘要 XML 包裹，与真实线下生成（generateOfflineChatCompletion
// / generateGroupOfflineChatCompletion）完全一致。
// chat-room（真实发送）与提示词查看器（预览）共用本模块，保证「预览 = 即将发出的提示词」。

import { snapshotGroupMemoryParticipants } from "./role-memory-scope";
import type { ChatSession, ChatMessage } from "./chat-storage";
import type { ChatOfflineTurn } from "./chat-offline-storage";
import type { LLMMessage } from "./llm-prompt-assembler";

export function formatOfflineTurnXml(turn: ChatOfflineTurn): string {
    if (turn.rawText?.trim()) return turn.rawText.trim();
    const summaryTag = turn.summaryTag?.trim() || "summary";
    // rawText 缺失（旧数据）时重建完整 XML：思维链（thinkingText）存在则按原标签拼回，
    // 保证历史上下文里保留这一轮的思考内容
    const thinkingTag = turn.thinkingTag?.trim() || "thinking";
    const thinkingBlock = turn.thinkingText?.trim()
        ? `<${thinkingTag}>\n${turn.thinkingText.trim()}\n</${thinkingTag}>`
        : "";
    return [
        thinkingBlock,
        "<content>",
        turn.assistantContent,
        "</content>",
        `<${summaryTag}>`,
        turn.summary,
        `</${summaryTag}>`,
    ].filter(Boolean).join("\n");
}

export function buildOfflinePromptHistory(
    session: ChatSession,
    turns: ChatOfflineTurn[],
    pendingUserContent: string,
): ChatMessage[] {
    const history: ChatMessage[] = [];
    for (const turn of turns) {
        const assistantAt = turn.createdAt;
        const userAtMs = new Date(turn.createdAt).getTime() - 1;
        const userAt = Number.isFinite(userAtMs) ? new Date(userAtMs).toISOString() : turn.createdAt;
        if (turn.directorInstruction === undefined && turn.userContent.trim()) {
            history.push({
                id: `${turn.id}_user`,
                sessionId: session.id,
                role: "user",
                content: turn.userContent,
                status: "sent",
                createdAt: userAt,
                groupMemoryParticipantIds: turn.groupMemoryParticipantIds,
            });
        }
        history.push({
            id: `${turn.id}_assistant`,
            sessionId: session.id,
            role: "assistant",
            content: formatOfflineTurnXml(turn),
            status: "sent",
            createdAt: assistantAt,
            groupMemoryParticipantIds: turn.groupMemoryParticipantIds,
            ...(session.isGroup ? { senderName: session.groupName || "群聊线下" } : {}),
        });
    }
    if (!(session.isGroup && session.isSpectator) && pendingUserContent.trim()) {
        history.push({
            id: `offline_pending_${Date.now()}`,
            sessionId: session.id,
            role: "user",
            content: pendingUserContent.trim(),
            status: "sent",
            createdAt: new Date().toISOString(),
            groupMemoryParticipantIds: snapshotGroupMemoryParticipants(session),
        });
    }
    return history;
}

/** Keep director notes out of history, recall and world-book keyword activation.
 * Only inject the current instruction after the normal prompt has been assembled.
 */
export function appendOfflineDirectorInstruction(messages: LLMMessage[], session: ChatSession, instruction?: string): void {
    if (!session.isGroup || !session.isSpectator || !instruction?.trim()) return;
    messages.push({
        role: "user",
        content: "【本轮幕后剧情方向（仅导演指令，不是角色台词）】\n" +
            "用户不在场。结合现有时间线、人物设定和各自知情范围自然推进；不要安排用户现身、说话或行动，不要让角色提及这条幕后指令，也不要照抄指令。摘要仅记录正文中实际发生的事件、明确达成的计划与人物关系变化，不将未实现的指令写成事实。保持既有输出格式。\n" +
            instruction.trim(),
    });
}
