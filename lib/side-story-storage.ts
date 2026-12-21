// Side stories are not ChatSessions. Nothing here emits chat events, writes
// canonical memory, executes actions, or copies canonical conversation history.
import { kvCompareAndSet, kvGet, kvKeysWithPrefix, isKvHydrated } from "./kv-db";
import { SIDE_STORY_KV_PREFIX } from "./data-management/modules";

export type SideStoryRole = { id: string; name: string; persona: string; personality?: string };
export type SideStoryIdentity = { name: string; bio?: string; customSettings?: string; gender?: string; age?: string; occupation?: string };
export type SideStoryTurn = { id: string; input: string; reply: string; createdAt: string };
export type SideStory = {
    version: 1; id: string; originSessionId: string; isGroup: boolean; title: string; mode: "online" | "offline";
    premise: string; roles: SideStoryRole[]; user: SideStoryIdentity;
    turns: SideStoryTurn[]; createdAt: string; updatedAt: string; revision: number;
};
export type NewSideStory = Pick<SideStory, "originSessionId" | "isGroup" | "title" | "mode" | "premise" | "roles" | "user">;
const keyFor = (id: string) => SIDE_STORY_KV_PREFIX + id;

function ensureReady() {
    if (!isKvHydrated()) throw new Error("番外存储尚未就绪，请重新打开应用。");
}

export function getSideStory(id: string): SideStory | null {
    ensureReady();
    const raw = kvGet(keyFor(id));
    if (raw === null) return null;
    const story = JSON.parse(raw) as SideStory;
    if (story.version !== 1 || story.id !== id || !Array.isArray(story.turns) || !Array.isArray(story.roles)
        || !story.roles.length || !Number.isSafeInteger(story.revision) || !story.user
        || (story.mode !== "online" && story.mode !== "offline")) throw new Error("番外记录格式不正确，请保留备份。");
    return story;
}

export function listSideStories(): SideStory[] {
    ensureReady();
    return kvKeysWithPrefix(SIDE_STORY_KV_PREFIX).map(key => getSideStory(key.slice(SIDE_STORY_KV_PREFIX.length)))
        .filter((s): s is SideStory => s !== null).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function createSideStory(input: NewSideStory): Promise<SideStory> {
    ensureReady();
    const title = input.title.trim();
    if (!title || title.length > 100 || !input.originSessionId || !input.roles.length
        || input.premise.length > 12000 || (input.mode !== "online" && input.mode !== "offline")) {
        throw new Error("请输入有效标题、来源会话和角色；开场设定最多 12000 字。");
    }
    const now = new Date().toISOString();
    // Copy only allowlisted identity fields, never full session or role objects.
    const story: SideStory = {
        version: 1, id: crypto.randomUUID(), originSessionId: input.originSessionId, isGroup: input.isGroup, title,
        mode: input.mode, premise: input.premise.trim(),
        roles: input.roles.map(r => ({ id: r.id, name: r.name, persona: r.persona, personality: r.personality })),
        user: { name: input.user.name, bio: input.user.bio, customSettings: input.user.customSettings,
            gender: input.user.gender, age: input.user.age, occupation: input.user.occupation },
        turns: [], createdAt: now, updatedAt: now, revision: 0,
    };
    if (!await kvCompareAndSet(keyFor(story.id), null, JSON.stringify(story))) throw new Error("番外创建冲突，请重试。");
    return story;
}

export async function appendSideStoryTurn(story: SideStory, input: string, reply: string): Promise<SideStory> {
    ensureReady();
    if (!input.trim() || input.length > 8000 || !reply.trim()) throw new Error("番外消息为空或过长。");
    const currentRaw = kvGet(keyFor(story.id));
    const current = getSideStory(story.id);
    if (!current || current.revision !== story.revision) throw new Error("番外已删除或更新，请重新打开。");
    const now = new Date().toISOString();
    const next: SideStory = { ...current, revision: current.revision + 1, updatedAt: now,
        turns: [...current.turns, { id: crypto.randomUUID(), input: input.trim(), reply: reply.trim(), createdAt: now }] };
    if (!await kvCompareAndSet(keyFor(story.id), currentRaw, JSON.stringify(next))) throw new Error("番外已在其他页面更新，请重新打开。");
    return next;
}

export async function deleteSideStory(id: string): Promise<void> {
    ensureReady();
    const raw = kvGet(keyFor(id));
    if (raw !== null && !await kvCompareAndSet(keyFor(id), raw, null)) throw new Error("番外已更新，请重新打开后再删除。");
}
