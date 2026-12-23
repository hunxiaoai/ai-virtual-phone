// Node 24+: real chat/offline storage logic, simulated persistence and minimal browser.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { copyThoughtScheme, nativeThoughtScheme, stampThoughtOutput, readThoughtSnapshot, editableThoughtFields, THOUGHT_FIELD_KINDS, newThoughtField } from '../lib/thought-schemes.ts';
import { canRoleKnowGroupEvent, groupMemoryParticipantsAtEvent } from '../lib/role-memory-scope.ts';

const at = '2026-01-01T12:00:00.000Z';
const session = (id, participantIds) => ({
    id, contactId: 'contact-'+id, isGroup: true, participantIds, groupName: id,
    updatedAt: at, unreadCount: 0, isPinned: false,
});
const message = (id, sessionId, extra = {}) => ({
    id, sessionId, role: 'user', content: id, createdAt: at, status: 'sent', ...extra,
});
const f = globalThis.__groupMemoryStorage = {
    kv: new Map(), messages: new Map(), sessions: new Map(),
    original: [session('legacy',['a','b']),session('other',['a','c'])],
    originalMessages: [message('old','legacy'),message('old-other','other')],
};
globalThis.window = new EventTarget();
const mocks = {
    'chat-db': `
export const chatDb={
    messages:{get:async id=>structuredClone(f.messages.get(id)),put:async m=>{if(f.failThoughtWrite)throw Error("write failed");f.messages.set(m.id,structuredClone(m));}},
    transaction:async (mode,table,fn)=>fn(),
};
export const initChatDb=async()=>({messages:structuredClone(f.originalMessages),sessions:structuredClone(f.original),contacts:[]});
export const dbPutMessage=m=>f.messages.set(m.id,structuredClone(m));
export const dbPutMessages=ms=>ms.forEach(dbPutMessage);
export const dbDeleteMessage=id=>f.messages.delete(id), dbDeleteMessagesBySession=id=>{}, dbDeleteMessagesByIds=ids=>ids.forEach(dbDeleteMessage);
export const dbPutSessions=ss=>ss.forEach(s=>f.sessions.set(s.id,structuredClone(s)));
export const dbReplaceSessions=ss=>{f.sessions.clear(); dbPutSessions(ss)};
export const dbPutContacts=()=>{}, dbDeleteSession=()=>{}, dbReplaceContacts=()=>{};
`,
    'settings-storage': 'export const resolveUserIdentity=()=>({name:"User"});',
    'character-storage': 'export const loadCharacters=()=>[];',
    'character-world-storage': 'export const loadCharacterWorldGroups=()=>f.worlds??[{id:"default",memberIds:["a","b","c"]}];',
    'kv-db': 'export const kvGet=k=>f.kv.get(k), kvSet=(k,v)=>f.kv.set(k,v), kvRemove=k=>f.kv.delete(k), registerKvMigration=()=>{}, registerDynamicPrefix=()=>{};',
    'chat-plugin-hooks': 'export const emitChatPluginEvent=()=>{}, runChatPluginTransformSync=(kind,value)=>value;',
    'rich-message-parser': 'export const parseAIResponse=()=>[];',
    'text-tool-protocol': 'export const extractTextToolDirectiveText=()=>"";',
    'llm-prompt-assembler': 'export const formatChatTimestamp=t=>t;',
    'chat-session-remove': 'export const removeChatSessionCompletely=id=>{};',
};
const real = new Set(['chat-storage','chat-offline-storage','offline-prompt-builder','chat-session-merge','role-memory-scope','thought-schemes']);
const hooks = registerHooks({
    resolve(specifier, context, next) {
        if ([...real].some(name=>context.parentURL?.endsWith('/lib/'+name+'.ts')) && specifier.startsWith('./')) {
            const name=specifier.slice(2);
            if(real.has(name)) return next(specifier+'.ts',context);
            if(!Object.hasOwn(mocks,name)) throw Error('Unmocked dependency: '+name);
            return {url:'data:text/javascript,'+encodeURIComponent('const f=globalThis.__groupMemoryStorage;\n'+mocks[name]),shortCircuit:true};
        }
        return next(specifier,context);
    },
});
const chat=await import('../lib/chat-storage.ts');
const offline=await import('../lib/chat-offline-storage.ts');
const {buildOfflinePromptHistory,appendOfflineDirectorInstruction}=await import('../lib/offline-prompt-builder.ts');
const {mergeDuplicateSessionGroup,findDuplicateSessionGroups,findPromptableDuplicateSessionGroups}=await import('../lib/chat-session-merge.ts');
hooks.deregister();
await chat.hydrateChatStorage();
const find=id=>chat.loadChatSessions().find(s=>s.id===id);
const change=(id,ids)=>{
    // Match the real group-admin save pattern (in-place replacement of an array entry).
    const all=chat.loadChatSessions();
    const i=all.findIndex(s=>s.id===id);
    all[i]={...all[i],participantIds:ids};
    chat.saveChatSessions(all);
};
const push=(sessionId,content,extra={})=>chat.pushChatMessage({sessionId,content,role:'user',...extra});
const turn=(sessionId,summary)=>offline.appendChatOfflineTurn({sessionId,userContent:'u',assistantContent:'a',summary,summaryTag:'summary'});

test('hydration freezes legacy roster before membership changes; new message uses current members',()=>{
    assert.deepEqual(find('legacy').groupMemoryLegacyParticipantIds,['a','b']);
    assert.deepEqual(f.sessions.get('legacy').groupMemoryLegacyParticipantIds,['a','b']);
    const before=push('legacy','first');
    change('legacy',['a','c']);
    const after=push('legacy','second');
    assert.deepEqual(before.groupMemoryParticipantIds,['a','b']);
    assert.deepEqual(after.groupMemoryParticipantIds,['a','c']);
    assert.deepEqual(f.messages.get(after.id).groupMemoryParticipantIds,['a','c']);
    const old=chat.loadChatMessages('legacy').find(m=>m.id==='old');
    assert.ok(canRoleKnowGroupEvent(find('legacy'),old,'b'));
    assert.ok(!canRoleKnowGroupEvent(find('legacy'),old,'c'));
    assert.ok(!canRoleKnowGroupEvent(find('legacy'),after,'b'));
});
test('offline round snapshots survive storage, edit, exit, rejoin and prompt history reconstruction',()=>{
    const first=turn('legacy','offline-ac');
    change('legacy',['a','b']);
    const second=turn('legacy','offline-ab');
    assert.deepEqual(first.groupMemoryParticipantIds,['a','c']);
    assert.deepEqual(second.groupMemoryParticipantIds,['a','b']);
    offline.updateChatOfflineTurn('legacy',first.id,{summary:'offline-ac edited'});
    const turns=offline.loadChatOfflineTurns('legacy');
    assert.deepEqual(turns.find(t=>t.id===first.id).groupMemoryParticipantIds,['a','c']);
    const remembered=id=>offline.loadChatOfflineProjectionEntries(id).map(e=>e.content).join(' ');
    assert.match(remembered('c'),/offline ac edited/);
    assert.doesNotMatch(remembered('c'),/offline ab/);
    assert.match(remembered('b'),/offline ab/);
    assert.doesNotMatch(remembered('b'),/offline ac/);
    const history=buildOfflinePromptHistory(find('legacy'),turns,'new pending');
    assert.deepEqual(history.find(m=>m.id===first.id+'_assistant').groupMemoryParticipantIds,['a','c']);
    assert.deepEqual(history.at(-1).groupMemoryParticipantIds,['a','b']);
});
test('editing and splitting old messages preserves original audience',()=>{
    const original=push('legacy','original');
    change('legacy',['a','c']);
    chat.updateChatMessage(original.id,{content:'edited'});
    const parts=chat.replaceMessageWithParts(original.id,[{content:'x'},{content:'y'}]);
    assert.equal(parts.length,2);
    for(const part of parts) assert.deepEqual(part.groupMemoryParticipantIds,['a','b']);
});
test('mixed-audience edits cannot expand audience for rewritten batch or round',()=>{
    const group='legacy';
    push(group,'first batch',{role:'assistant',responseBatchId:'batch',responseRoundId:'round'});
    change(group,['a','b']);
    push(group,'second batch',{role:'assistant',responseBatchId:'batch',responseRoundId:'round'});
    const parts=chat.replaceResponseBatchWithParts(group,'batch','edited',[{content:'edited'}],{toolCallContent:'tool'});
    assert.equal(parts.length,2);
    for(const part of parts) assert.deepEqual(part.groupMemoryParticipantIds,['a']);
    const round=chat.replaceGroupResponseRound(group,'round','new',[{content:'new'}]);
    assert.equal(round.length,1);
    assert.deepEqual(round[0].groupMemoryParticipantIds,['a']);
});
test('merging current matching groups preserves source legacy scope for online and offline records',()=>{
    change('other',['a','b']);
    offline.saveChatOfflineTurns('other',[{id:'old-turn',sessionId:'other',userContent:'old',assistantContent:'old',summary:'historic-c',summaryTag:'summary',createdAt:at}]);
    mergeDuplicateSessionGroup({sessions:[find('legacy'),find('other')]});
    const moved=chat.loadChatMessages('legacy').find(m=>m.id==='old-other');
    assert.deepEqual(moved.groupMemoryParticipantIds,['a','c']);
    const movedTurn=offline.loadChatOfflineTurns('legacy').find(t=>t.id==='old-turn');
    assert.deepEqual(movedTurn.groupMemoryParticipantIds,['a','c']);
});
test('empty audience is explicit, and new group records do not alter private chat',()=>{
    const group=chat.createGroupSession('empty',[]);
    const empty=push(group.id,'empty');
    assert.deepEqual(empty.groupMemoryParticipantIds,[]);
    change(group.id,['a']);
    assert.deepEqual(groupMemoryParticipantsAtEvent(find(group.id),empty),[]);
    const direct=chat.createOrGetSession('a');
    const privateMessage=push(direct.id,'private');
    assert.equal(privateMessage.groupMemoryParticipantIds,undefined);
});

test('same-roster or same-name groups are independent; duplicate scanning never proposes merging them',()=>{
    const first=chat.createGroupSession('测试1',['a','b']);
    const second=chat.createGroupSession('测试2',['b','a']);
    const third=chat.createGroupSession('测试1',['a','b']);
    push(first.id,'first separate group');
    push(second.id,'second separate group');
    push(third.id,'third separate group');
    const direct=chat.createOrGetSession('a');
    assert.equal(direct.isGroup,undefined);
    assert.ok(!findDuplicateSessionGroups().some(g=>g.isGroup));
    assert.ok(!findPromptableDuplicateSessionGroups().some(g=>g.isGroup));
    for (const [group,content] of [[first,'first separate group'],[second,'second separate group'],[third,'third separate group']]) {
        assert.ok(find(group.id), 'group still exists');
        assert.deepEqual(chat.loadChatMessages(group.id).map(m=>m.content),[content]);
    }
});

test('opening a private conversation cannot mount the obsolete automatic merge dialog',async()=>{
    const {readFile}=await import('node:fs/promises');
    const list=await readFile(new URL('../components/chat/chat-message-list.tsx',import.meta.url),'utf8');
    assert.doesNotMatch(list,/findPromptableDuplicateSessionGroups|mergeDuplicateSessionGroup|检测到相同角色的重复会话/);
});

test('summary policy defaults to factual adaptive mode, supports settings and custom tag',()=>{
    const rule=offline.buildOfflineSummaryInstruction('event',{});
    assert.match(rule,/100–200字/);
    assert.match(rule,/300–500字/);
    assert.match(rule,/人物姓名/);
    assert.match(rule,/计划与猜测/);
    assert.match(rule,/<event>本轮摘要<\/event>/);
    assert.match(offline.buildOfflineSummaryInstruction('summary',{offlineSummaryMode:'compact'}),/50–150字/);
    assert.match(offline.buildOfflineSummaryInstruction('summary',{offlineSummaryMode:'detailed'}),/300–500字/);
    assert.equal(offline.buildOfflineSummaryInstruction('summary',{offlineSummaryMode:'preset'}),'');
    assert.match(offline.buildOfflineSummaryInstruction('summary',{offlineSummaryMode:'preset',offlineSummaryInstruction:'约定地点'}),/约定地点/);
    assert.match(offline.buildOfflineSummaryInstruction('summary',{},true),/只输出摘要字段/);
    const messages=[{role:'system',content:'preset'},{role:'user',content:'story'}];
    offline.appendOfflineSummaryInstruction(messages,'summary',{});
    assert.equal(messages.length,3);
    assert.equal(messages.at(-1).content,'story');
    assert.equal(messages[0].content,'preset');
});

test('summary parser accepts whitespace and attributes, skips blank fields and reasoning examples',()=>{
    const parsed=offline.parseOfflineResponse('<think><summary>示例</summary></think><content>白白说去骑马。<inner>私人心声</inner></content><event> </event><event source="actual">白白提议12月24日15点骑马。</event >','event');
    assert.equal(parsed.summary,'白白提议12月24日15点骑马。');
    assert.match(parsed.content,/私人心声/);
    assert.equal(offline.parseOfflineResponse('<think><summary>示例</summary></think><content>正文</content>','summary').summary,'');
    assert.equal(offline.parseOfflineResponse('<custom><summary>假摘要</summary></custom><content>正文</content>','summary','custom').summary,'');
});

test('missing summaries preserve bounded plot excerpts only within original audience',()=>{
    const group=chat.createGroupSession('missing-summary',['a','c']);
    const story='白白约黑黑于2026-12-24下午骑马。'+'中间'.repeat(400)+'黑黑同意带棕色马靴。';
    const entry=offline.appendChatOfflineTurn({sessionId:group.id,userContent:'推进剧情',assistantContent:'<think>模型内部内容</think><inner>角色心声</inner>'+story,summary:'',summaryTag:'summary',rawText:'不应读取的原文',reasoningText:'不应读取的推理'});
    change(group.id,['a','b']);
    const projection=offline.loadChatOfflineProjectionEntries('c').find(e=>e.id.endsWith(entry.id));
    assert.ok(projection);
    assert.match(projection.content,/摘要缺失/);
    assert.match(projection.content,/2026-12-24/);
    assert.match(projection.content,/棕色马靴/);
    assert.doesNotMatch(projection.content,/模型内部内容|角色心声|不应读取/);
    assert.ok(projection.content.length<750);
    assert.ok(!offline.loadChatOfflineProjectionEntries('b').some(e=>e.id.endsWith(entry.id)));
    offline.updateChatOfflineTurn(group.id,entry.id,{summary:'白白提议，黑黑答应。'});
    assert.match(offline.loadChatOfflineProjectionEntries('c').find(e=>e.id.endsWith(entry.id)).content,/白白提议，黑黑答应/);
    assert.doesNotMatch(offline.loadChatOfflineProjectionEntries('c').find(e=>e.id.endsWith(entry.id)).content,/摘要缺失/);
});

test('a recovered summary replaces blank or broken XML and is visible to future turns',()=>{
    const parsed=offline.parseOfflineResponse('<content>白白提议骑马。</content><summary>','summary');
    const saved=offline.attachRecoveredOfflineSummary(parsed,'白白提议骑马，时间待定。');
    assert.equal(offline.parseOfflineResponse(saved.rawText,'summary').summary,saved.summary);
    assert.equal(offline.parseOfflineResponse(saved.rawText,'summary').content,parsed.content);
});

test('spectator direction is a separate last prompt instruction, never an in-story utterance',()=>{
    const spectator=chat.createGroupSession('director-prompt',['a','c'],{isSpectator:true});
    const normal=chat.createGroupSession('normal-prompt',['a','c']);
    const base=[{role:'system',content:'原有预设'}];
    appendOfflineDirectorInstruction(base,normal,'不应进入普通群');
    appendOfflineDirectorInstruction(base,spectator,'  ');
    assert.equal(base.length,1);
    appendOfflineDirectorInstruction(base,spectator,'  让两人商量去看电影  ');
    assert.equal(base.length,2);
    assert.equal(base[1].role,'user');
    assert.match(base[1].content,/用户不在场/);
    assert.match(base[1].content,/不将未实现的指令写成事实/);
    assert.ok(base[1].content.endsWith('让两人商量去看电影'));
    assert.equal(buildOfflinePromptHistory(spectator,[],'未发送的幕后指令').length,0);
    assert.equal(buildOfflinePromptHistory(normal,[],'在场用户说话')[0].content,'在场用户说话');
});

test('saved spectator direction survives reload and editing without leaking to role memory',()=>{
    const group=chat.createGroupSession('director-storage',['a','c'],{isSpectator:true});
    const saved=offline.appendChatOfflineTurn({sessionId:group.id,userContent:'不能入戏的指令',
        directorInstruction:'让他们商量蓝色雨伞雕像',assistantContent:'白白提议23日16点看电影，黑黑同意。',
        summary:'白白与黑黑约定23日16点看电影。',summaryTag:'summary'});
    const reloaded=offline.loadChatOfflineTurns(group.id)[0];
    assert.equal(reloaded.directorInstruction,'让他们商量蓝色雨伞雕像');
    assert.equal(reloaded.userContent,'');
    const history=buildOfflinePromptHistory(group,[reloaded],'下一条指令');
    assert.equal(history.length,1);
    assert.equal(history[0].role,'assistant');
    assert.doesNotMatch(history[0].content,/蓝色雨伞雕像|不能入戏|下一条指令/);
    const projection=offline.loadChatOfflineProjectionEntries('a').find(e=>e.id.endsWith(saved.id));
    assert.match(projection.content,/23日16点看电影/);
    assert.doesNotMatch(projection.content,/蓝色雨伞雕像|不能入戏/);
    assert.ok(!offline.loadChatOfflineProjectionEntries('b').some(e=>e.id.endsWith(saved.id)));
    offline.updateChatOfflineTurn(group.id,saved.id,{directorInstruction:'修改幕后指令'});
    assert.equal(offline.loadChatOfflineTurns(group.id)[0].directorInstruction,'修改幕后指令');
    assert.equal(offline.loadChatOfflineProjectionEntries('a').find(e=>e.id.endsWith(saved.id)).content,projection.content);
});

test('blank spectator continuation and legacy participating turns retain their existing history behavior',()=>{
    const group=chat.createGroupSession('director-blank',['a','c'],{isSpectator:true});
    const blank=offline.appendChatOfflineTurn({sessionId:group.id,userContent:'',directorInstruction:'',assistantContent:'继续故事',summary:'继续',summaryTag:'summary'});
    assert.equal(offline.loadChatOfflineTurns(group.id)[0].directorInstruction,'');
    assert.deepEqual(buildOfflinePromptHistory(group,[blank],'').map(m=>m.role),['assistant']);
    const normal=chat.createGroupSession('legacy-participant',['a','c']);
    const old=turn(normal.id,'历史摘要');
    assert.equal(old.directorInstruction,undefined);
    assert.deepEqual(buildOfflinePromptHistory(normal,[old],'下一句').map(m=>m.role),['user','assistant','user']);
});

test('offline retry replaces previous turns only when the target is still present',()=>{
    const group=chat.createGroupSession('director-retry',['a','c'],{isSpectator:true});
    const first=turn(group.id,'first');
    const target=turn(group.id,'target');
    const later=turn(group.id,'later');
    const input={sessionId:group.id,userContent:'',directorInstruction:'新方向',assistantContent:'新正文',summary:'新摘要',summaryTag:'summary'};
    assert.throws(()=>offline.appendChatOfflineTurn({...input,replaceFromTurnId:'missing'}),/已不存在/);
    assert.deepEqual(offline.loadChatOfflineTurns(group.id).map(t=>t.id),[first.id,target.id,later.id]);
    const replacement=offline.appendChatOfflineTurn({...input,replaceFromTurnId:target.id});
    assert.deepEqual(offline.loadChatOfflineTurns(group.id).map(t=>t.id),[first.id,replacement.id]);
    assert.equal(replacement.directorInstruction,'新方向');
});

test('offline story UI omits saved and pending director instructions, while preserving edit access',()=>{
    // Source-level regression guard for the two render paths; no mobile DOM is available here.
    const source=readFileSync(new URL('../components/chat/chat-room.tsx',import.meta.url),'utf8');
    const view=source.slice(source.indexOf('{visibleOfflineTurns.map'),source.indexOf('{!offlineMode && hasMore &&'));
    assert.match(view,/turn\.directorInstruction === undefined && !!offlineDisplay\.userContent\.trim\(\) && \(\s*<div className="chat-offline-entry" data-role="user"/);
    assert.match(view,/!\(session\.isGroup && session\.isSpectator\) && !!pendingOfflineUserText && \(\s*<div className="chat-offline-entry" data-role="user"/);
    assert.doesNotMatch(view,/"幕后方向"/);
    assert.match(source,/role === "assistant" && turn\.directorInstruction !== undefined && \(\s*<div className="flex">\s*<button onClick=\{\(\) => handleOfflineEditStart\(turn, "user"\)\}/);
});

test('clearing a stored director direction preserves the generated story and its memory',()=>{
    const group=chat.createGroupSession('clear-director',['a','c'],{isSpectator:true});
    const saved=offline.appendChatOfflineTurn({sessionId:group.id,userContent:'',directorInstruction:'改变话题',
        assistantContent:'白白和黑黑约好周三见面。',summary:'周三见面。',summaryTag:'summary'});
    const before=offline.loadChatOfflineProjectionEntries('a').find(e=>e.id.endsWith(saved.id));
    offline.updateChatOfflineTurn(group.id,saved.id,{directorInstruction:''});
    const reloaded=offline.loadChatOfflineTurns(group.id)[0];
    assert.equal(reloaded.directorInstruction,'');
    assert.equal(reloaded.assistantContent,saved.assistantContent);
    assert.equal(reloaded.summary,saved.summary);
    assert.deepEqual(offline.loadChatOfflineProjectionEntries('a').find(e=>e.id.endsWith(saved.id)),before);
});

test('world separation preserves old mixed records but blocks new mixed groups and cross-world offline recall',()=>{
    const mixed=chat.createGroupSession('legacy mixed world',['a','c']);
    const same=chat.createGroupSession('same world',['a','b']);
    const old=turn(mixed.id,'old mixed world');
    const oldMsg=push(mixed.id,'old mixed chat');
    const good=turn(same.id,'same world memory');
    f.worlds=[{id:'moon',memberIds:['a','b']},{id:'he',memberIds:['c']}];
    try{
        assert.throws(()=>chat.createGroupSession('blocked',['a','c']),/世界/);
        assert.ok(find(mixed.id));
        assert.ok(chat.loadChatMessages(mixed.id).some(m=>m.id===oldMsg.id));
        assert.ok(offline.loadChatOfflineTurns(mixed.id).some(t=>t.id===old.id));
        assert.ok(!offline.loadChatOfflineProjectionEntries('a').some(e=>e.id.endsWith(old.id)));
        assert.ok(!offline.loadChatOfflineProjectionEntries('c').some(e=>e.id.endsWith(old.id)));
        assert.ok(offline.loadChatOfflineProjectionEntries('b').some(e=>e.id.endsWith(good.id)));
        change(mixed.id,['a','b']);
        assert.ok(!offline.loadChatOfflineProjectionEntries('a').some(e=>e.id.endsWith(old.id)));
        const fresh=turn(mixed.id,'new same world');
        assert.ok(offline.loadChatOfflineProjectionEntries('b').some(e=>e.id.endsWith(fresh.id)));
        assert.ok(!offline.loadChatOfflineProjectionEntries('c').some(e=>e.id.endsWith(fresh.id)));
    }finally{delete f.worlds;}
});

test('custom thought snapshots follow the exact role and scheme across allowed groups only',()=>{
    const scheme=copyThoughtScheme(nativeThoughtScheme(),"独立心声");
    const field=scheme.fields[0];
    const wire=(owner,value)=>stampThoughtOutput('[状态栏]'+JSON.stringify({ownerId:owner,schemeId:scheme.id,values:{[field.id]:value}})+'[/状态栏]正文',scheme,owner).match(/\[状态栏\]([\s\S]*?)\[\/状态栏\]/)[1];
    const safe=chat.createGroupSession("thought allowed",["a","b"]);
    const mixed=chat.createGroupSession("thought mixed",["a","c"]);
    push(safe.id,"角色 A",{role:"assistant",senderCharacterId:"a",statusPanel:wire("a",33),createdAt:"2026-12-20T12:00:00Z"});
    push(safe.id,"角色 B",{role:"assistant",senderCharacterId:"b",statusPanel:wire("b",65),createdAt:"2026-12-20T13:00:00Z"});
    push(mixed.id,"跨世界 A",{role:"assistant",senderCharacterId:"a",statusPanel:wire("a",99),createdAt:"2026-12-21T12:00:00Z"});
    f.worlds=[{id:"moon",memberIds:["a","b"]},{id:"he",memberIds:["c"]}];
    try {
        assert.equal(chat.getLatestCharacterThoughtSnapshot("a",scheme.id)?.fields[0].value,33);
        assert.equal(chat.getLatestCharacterThoughtSnapshot("b",scheme.id)?.fields[0].value,65);
        assert.equal(chat.getLatestCharacterThoughtSnapshot("c",scheme.id),undefined);
        assert.equal(chat.getLatestCharacterThoughtSnapshot("a","other-scheme"),undefined);
    } finally {delete f.worlds;}
});

test('manual custom thought edit persists only the selected group carrier; stale and wrong-owner saves fail',async()=>{
    const scheme=copyThoughtScheme(nativeThoughtScheme(),"manual");
    const group=chat.createGroupSession("manual thought",["a","b"]);
    const panel=(owner,n)=>stampThoughtOutput('[状态栏]'+JSON.stringify({ownerId:owner,schemeId:scheme.id,values:Object.fromEntries(scheme.fields.map(x=>[x.id,x.kind==="bar"?n:"old"]))})+'[/状态栏]正文',scheme,owner).match(/\[状态栏\]([\s\S]*?)\[\/状态栏\]/)[1];
    const a=push(group.id,"A original",{role:"assistant",senderCharacterId:"a",rawResponseText:"unedited raw",responseBatchId:"same",statusPanel:panel("a",20),createdAt:"2026-12-22T01:00:00Z"});
    const b=push(group.id,"B original",{role:"assistant",senderCharacterId:"b",rawResponseText:"B raw",statusPanel:panel("b",40),createdAt:"2026-12-22T01:00:01Z"});
    const later=push(group.id,"A later",{role:"assistant",senderCharacterId:"a",statusPanel:panel("a",50),createdAt:"2026-12-22T01:00:02Z"});
    const values=Object.fromEntries(editableThoughtFields(a,"a").map(x=>[x.key,x.kind==="bar"?"72":"手动修改"]));
    await assert.rejects(chat.saveMessageThoughtEdit(a,"b",values),/消息已变化/);
    await assert.rejects(chat.saveMessageThoughtEdit(a,"a",{...values,[scheme.fields[0].id]:"101"}),/之间/);
    f.failThoughtWrite=true;
    try { await assert.rejects(chat.saveMessageThoughtEdit(a,"a",values),/write failed/); } finally { delete f.failThoughtWrite; }
    assert.deepEqual(f.messages.get(a.id),a);
    const saved=await chat.saveMessageThoughtEdit(a,"a",values);
    assert.equal(saved.thoughtPanelEdited,true);
    assert.equal(readThoughtSnapshot(saved.statusPanel).fields[0].value,72);
    assert.equal(readThoughtSnapshot(saved.statusPanel).fields[3].value,"手动修改");
    assert.deepEqual({...saved,statusPanel:a.statusPanel,thoughtPanelEdited:undefined},{...a,thoughtPanelEdited:undefined});
    assert.deepEqual(f.messages.get(a.id),saved);
    assert.deepEqual(chat.loadChatMessages(group.id).find(m=>m.id===a.id),saved);
    assert.deepEqual(f.messages.get(b.id),b);
    assert.deepEqual(f.messages.get(later.id),later);
    assert.equal(chat.getLatestCharacterThoughtSnapshot("a",scheme.id).fields[0].value,50);
    await assert.rejects(chat.saveMessageThoughtEdit(a,"a",values),/消息已变化/);
});
test('manual native edit preserves inherited values, body and role ownership',async()=>{
    const group=chat.createGroupSession("native edit",["a","b"]);
    const original=push(group.id,"native original",{role:"assistant",senderCharacterId:"b",innerMonologue:"旧心声",statusPanel:"旧状态",stateValues:[{name:"好感",value:2},{name:"信任",value:99}],freshStateValues:[{name:"好感",value:2}],createdAt:"2026-12-23T01:00:00Z"});
    const saved=await chat.saveMessageThoughtEdit(original,"b",{"state-0":"75.5","native-panel":"新状态","native-thought":"新心声"});
    assert.equal(saved.content,original.content);
    assert.equal(saved.innerMonologue,"新心声");
    assert.equal(saved.statusPanel,"新状态");
    assert.deepEqual(saved.stateValues,[{name:"好感",value:75.5},{name:"信任",value:99}]);
    assert.deepEqual(saved.freshStateValues,[{name:"好感",value:75.5}]);
    assert.deepEqual(chat.getLatestCharacterStateValues("b"),saved.stateValues);
    assert.deepEqual(f.messages.get(original.id),saved);
});

test('private chat edits all custom kinds using historical bounds, even when scheme is no longer present',async()=>{
    const session=chat.createOrGetSession("private-thought-owner");
    const scheme=copyThoughtScheme(nativeThoughtScheme(),"private");
    scheme.fields=THOUGHT_FIELD_KINDS.map((kind,i)=>({...newThoughtField(),kind,name:"field "+i,min:-10,max:20,maxLength:12}));
    const values=Object.fromEntries(scheme.fields.map(f=>[f.id, f.kind==="bar"||f.kind==="number"?0:"旧"]));
    const statusPanel=stampThoughtOutput('[状态栏]'+JSON.stringify({ownerId:session.contactId,schemeId:scheme.id,values})+'[/状态栏]hi',scheme,session.contactId).match(/\[状态栏\]([\s\S]*?)\[\/状态栏\]/)[1];
    const orig=push(session.id,"private original",{role:"assistant",statusPanel,createdAt:"2026-12-23T02:00:00Z"});
    const draft=Object.fromEntries(editableThoughtFields(orig,session.contactId).map(f=>[f.key,f.kind==="bar"||f.kind==="number"?"-4.5":"新内容"]));
    await assert.rejects(chat.saveMessageThoughtEdit(orig,session.contactId,{...draft,[scheme.fields[2].id]:"x".repeat(13)}),/最多/);
    await assert.rejects(chat.saveMessageThoughtEdit(orig,session.contactId,{...draft,[scheme.fields[0].id]:" "}),/之间/);
    const saved=await chat.saveMessageThoughtEdit(orig,session.contactId,draft);
    const snapshot=readThoughtSnapshot(f.messages.get(orig.id).statusPanel);
    assert.deepEqual(snapshot.fields.map(f=>f.value),[-4.5,-4.5,"新内容","新内容","新内容"]);
    assert.equal(snapshot.ownerId,session.contactId);
    assert.equal(snapshot.schemeId,scheme.id);
    assert.equal(saved.content,"private original");
    assert.deepEqual(chat.getLatestCharacterThoughtSnapshot(session.contactId,scheme.id),snapshot);
});
