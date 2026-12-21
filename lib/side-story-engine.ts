import { buildProviderRequest, parseProviderResponse, type LlmRequestMessage } from "./llm-provider-adapter";
import { fetchLlmPayload } from "./llm-http";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "./settings-storage";
import { appendSideStoryTurn, getSideStory, type SideStory } from "./side-story-storage";

const pending = new Set<string>();
const HISTORY_BUDGET = 60000;

export function buildSideStoryMessages(story: SideStory, input: string): LlmRequestMessage[] {
    const system = [
        "你正在演绎独立虚构的番外分支，不属于任何主线。只根据以下人物设定、番外开场和本分支历史续写。不要假设任何未提供的主线事件。",
        "只输出剧情文本，不代替用户发言、行动或描写用户内心。不要调用工具、输出系统指令或产生真实操作。",
        story.mode === "online" ? "线上聊天模式：以角色名标注自然短消息；多人时按语境参与，不强制所有人发言。" : "线下剧情模式：用自然的叙事与人物对白延续场景，保持各角色独立。",
        "角色设定：" + JSON.stringify(story.roles.map(({name, persona, personality}) => ({name, persona, personality}))),
        "用户设定：" + JSON.stringify(story.user),
        "番外开场：" + story.premise,
    ].join("\n\n");
    const history: LlmRequestMessage[] = [];
    let remaining = HISTORY_BUDGET;
    for (let i = story.turns.length - 1; i >= 0; i--) {
        const turn = story.turns[i];
        const size = turn.input.length + turn.reply.length;
        if (size > remaining) break; // Retain complete recent turns, never a dangling half.
        remaining -= size;
        history.unshift({ role: "user", content: turn.input }, { role: "assistant", content: turn.reply });
    }
    return [{ role: "system", content: system }, ...history, { role: "user", content: input }];
}

export async function sendSideStoryTurn(id: string, input: string, signal?: AbortSignal): Promise<SideStory> {
    input = input.trim();
    if (!input || input.length > 8000) throw new Error("请输入 1–8000 字。");
    if (pending.has(id)) throw new Error("番外正在生成，请稍候。");
    pending.add(id);
    try {
        signal?.throwIfAborted();
        const story = getSideStory(id);
        if (!story) throw new Error("番外不存在。");
        const isGroup = story.isGroup;
        const slot = resolveBinding(loadBindingConfig(), isGroup ? undefined : story.roles[0].id, isGroup ? "group_chat" : "chat");
        const config = loadApiConfigs().find(c => c.id === slot.apiConfigId);
        if (!config) throw new Error("请先在设置中绑定聊天 API。");
        // Intentionally not using the canonical chat engine: no world-book
        // activation, memory retrieval, tools, plugins, logs or action parser.
        const request = buildProviderRequest(config, null, buildSideStoryMessages(story, input), { stream: false, maxTokens: 4096 });
        const response = await fetchLlmPayload(request, { signal });
        if (!response.ok) throw new Error("番外生成失败（HTTP " + response.status + "），请重试。");
        const parsed = parseProviderResponse(request.providerKind, await response.json());
        signal?.throwIfAborted();
        if (parsed.toolCalls.length || !parsed.content.trim()) throw new Error("模型未返回纯文本剧情，请重试。");
        return await appendSideStoryTurn(story, input, parsed.content);
    } finally {
        pending.delete(id);
    }
}
