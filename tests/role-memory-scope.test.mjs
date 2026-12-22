// Run from repository root: node --test tests/role-memory-scope.test.mjs (Node 24+).
// Execute the real timeline + prompt assembler with isolated in-memory storage
// adapters, so no browser storage, real characters or model API is required.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { mergeRoleMemoryEntries } from '../lib/role-memory-scope.ts';

const ids = ['a', 'b', 'c', 'd', 'e'];
const chars = [...ids, 'outsider'].map(id => ({ id, name: id.toUpperCase() }));
const sessions = [
    { id: 'group-a', isGroup: true, groupName: 'A', participantIds: ids },
    { id: 'group-b', isGroup: true, groupName: 'B', participantIds: ids },
    { id: 'private-a', contactId: 'a' },
    { id: 'private-b', contactId: 'b' },
    { id: 'other', isGroup: true, groupName: 'Other', participantIds: ['outsider'] },
];
const msg = (id, sessionId, content, createdAt, extra = {}) =>
    ({ id, sessionId, content, createdAt, role: 'user', ...extra });
const at = n => `2026-01-01T12:${String(n).padStart(2, '0')}:00.000Z`;
const messages = {
    'group-a': [msg('1', 'group-a', 'shared A fact', at(1)), msg('hidden', 'group-a', 'retracted fact', at(2), { isRetracted: true })],
    'group-b': [msg('2', 'group-b', 'shared B fact', at(3))],
    'private-a': [msg('same-id', 'private-a', 'private A fact', at(4))],
    'private-b': [msg('same-id', 'private-b', 'private B fact', at(4))],
    other: [msg('3', 'other', 'outsider fact', at(5))],
};
globalThis.__roleMemoryFixture = {
    chars, sessions, messages,
    config: { shortTermTokenBudget: 100000, shortTermAllowedSources: {} },
    offline: [
        { id: 'offline-shared', sessionId: 'group-a', groupSessionId: 'group-a', timestamp: at(6), content: 'offline shared fact' },
        { id: 'offline-private', sessionId: 'private-a', timestamp: at(7), content: 'offline private A' },
    ],
};

const mock = {
    'chat-storage': 'export const loadChatSessions=()=>f.sessions, loadChatMessages=id=>f.messages[id]??[], isReadingDiscussMessage=()=>false, isSystemInstructionMessage=()=>false;',
    'character-storage': 'export const loadCharacters=()=>f.chars;',
    'settings-storage': 'export const resolveUserIdentity=()=>({name:"User"});',
    'memory-storage': 'export const loadMemoryConfig=()=>f.config;',
    'token-counter': 'export const estimateTokens=s=>Math.ceil(s.length/2);',
    'prompt-time': 'export const resolvePromptTimeAware=()=>false, formatPromptEventLabel=label=>"["+label+"]", formatPromptTimestamp=t=>t, formatStoredPromptEventContent=s=>s;',
    'prompt-sanitizer': 'export const stripStateAndInnerForPrompt=s=>s;',
    'user-macro': 'export const renderUserNameMacro=s=>s;',
    'group-admin': 'export const buildGroupAdminBracketText=()=>"";',
    'moments-storage': 'export const loadMomentPosts=()=>f.posts??[], loadMomentComments=id=>f.comments?.[id]??[];',
    'moments-comment-threading': 'export const buildTwoLevelMomentThreads=()=>[];',
    'character-world-storage': 'export const loadCharacterWorldGroups=()=>f.worlds??[{id:"default",memberIds:f.chars.map(c=>c.id)}]; export const canCharacterSeeMomentPost=()=>true, getVisibleMomentCommentsForCharacter=(post,id,comments)=>comments.filter(c=>!c.visibleTo||c.visibleTo.includes(id)), getVisibleMomentLikesForCharacter=(post,id,likes)=>likes.filter(l=>!l.visibleTo||l.visibleTo.includes(id));',
    'chat-share': 'export const formatXiaohongshuShareForPrompt=()=>"";',
    'shopping-payment-request': 'export const formatShoppingPaymentRequestHistory=()=>"";',
    'chat-offline-storage': `export const loadChatOfflineProjectionEntries=(id,options)=>f.offline.filter(e=>e.sessionId!==options?.excludeSessionId && f.sessions.some(s=>s.id===e.sessionId && (s.contactId===id||(e.groupMemoryParticipantIds??s.groupMemoryLegacyParticipantIds??s.participantIds)?.includes(id))));`,
};
for (const [moduleName, ...exports] of [
    ['story-storage', 'loadStoryProjectionEntries'], ['vn-storage', 'loadVnProjectionEntries'],
    ['map-storage', 'loadMapProjectionEntries', 'loadMapSharedProjectionEntries'],
    ['game-storage', 'loadGameProjectionEntries'], ['diary-entry-storage', 'loadDiaryEntries'],
    ['notewall-memory', 'loadNoteWallProjectionEntries'], ['xiaohongshu-memory', 'loadXiaohongshuProjectionEntries'],
    ['black-market-storage', 'loadBlackMarketTheaterProjectionEntries'],
    ['interview-magazine-memory', 'loadInterviewMagazineProjectionEntries'],
    ['cocreate-memory', 'loadCoCreateProjectionEntries'], ['checkphone-storage', 'loadCheckPhoneProjectionEntries'],
    ['custom-app-storage', 'loadCustomAppTimelineEntries'],
]) mock[moduleName] = exports.map(name => `export const ${name}=()=>[];`).join('\n');

const hooks = registerHooks({
    resolve(specifier, context, next) {
        if (context.parentURL?.endsWith('/lib/short-term-assembler.ts') && specifier.startsWith('./')) {
            const name = specifier.slice(2);
            if (name === 'role-memory-scope') return next(specifier + '.ts', context);
            if (!Object.hasOwn(mock, name)) throw Error('Unmocked dependency: ' + name);
            return { url: 'data:text/javascript,' + encodeURIComponent('const f=globalThis.__roleMemoryFixture;\n' + mock[name]), shortCircuit: true };
        }
        return next(specifier, context);
    },
});
const { loadNativeTimeline, prepareGroupShortTermContext, prepareShortTermContext, filterTimelineByAllowedSources } =
    await import('../lib/short-term-assembler.ts');
hooks.deregister();

const groupContext = (groupId, members = ids) =>
    prepareGroupShortTermContext(members, messages[groupId], { excludeGroupSessionId: groupId, userName: 'User' });
const events = context => context.unifiedRecentItems.filter(item => item.kind === 'event');
const rendered = context => events(context).map(item => item.text).join('\n');

test('each of five roles reads both group timelines by stable role ID; outsider excluded', () => {
    for (const id of ids) {
        const timeline = loadNativeTimeline(id);
        assert.ok(timeline.some(e => e.groupSessionId === 'group-a'));
        assert.ok(timeline.some(e => e.groupSessionId === 'group-b'));
        assert.ok(!timeline.some(e => e.content.includes('outsider fact') || e.content.includes('retracted fact')));
    }
    assert.ok(!loadNativeTimeline('outsider').some(e => e.groupSessionId === 'group-a'));
});
test('group B remembers A once, and current B history is not duplicated; reverse direction works', () => {
    const b = groupContext('group-b');
    assert.equal(events(b).filter(e => e.text.includes('shared A fact')).length, 1);
    assert.equal(events(b).filter(e => e.text.includes('shared B fact')).length, 0);
    assert.equal(b.truncatedHistory.length, 1);
    assert.match(rendered(groupContext('group-a')), /shared B fact/);
});
test('group prompt distinguishes the two private conversations, even with identical message IDs', () => {
    const text = rendered(groupContext('group-b'));
    assert.match(text, /仅以下角色知晓此记忆：A；[^\n]+\n[^\n]*private A fact/);
    assert.match(text, /仅以下角色知晓此记忆：B；[^\n]+\n[^\n]*private B fact/);
    assert.doesNotMatch(text, /outsider fact|retracted fact/);
});
test('single-role context reads group memories without other role private chat', () => {
    const a = prepareShortTermContext('a', 'chat', { history: messages['private-a'] });
    assert.match(rendered(a), /shared A fact/);
    assert.match(rendered(a), /shared B fact/);
    assert.doesNotMatch(rendered(a), /private B fact|outsider fact/);
});
test('offline group memories use the group switch and tag, independent of private conversations', () => {
    const timeline = loadNativeTimeline('a');
    const groupDisabled = filterTimelineByAllowedSources(timeline, { group_chat: false });
    assert.ok(!groupDisabled.some(e => e.groupSessionId));
    assert.ok(groupDisabled.some(e => e.content.includes('offline private A')));
    const directDisabled = filterTimelineByAllowedSources(timeline, { chat: false });
    assert.ok(directDisabled.some(e => e.content.includes('offline shared fact')));
    assert.ok(!directDisabled.some(e => e.content.includes('offline private A')));
    const offline = events(groupContext('group-b')).find(e => e.text.includes('offline shared fact'));
    assert.equal(offline.sourceTag, 'recent_group_chat');
});
test('different visibility variants of a shared event never overwrite one another', () => {
    const base = { id: 'post', sourceApp: 'moments', timestamp: at(1), content: 'common text' };
    const result = mergeRoleMemoryEntries([
        { characterId: 'a', entries: [{ ...base, content: 'private comment visible' }] },
        { characterId: 'b', entries: [base] },
        { characterId: 'c', entries: [base] },
    ], id => id.toUpperCase());
    assert.equal(result.length, 2);
    assert.deepEqual(result.find(e => e.originalContent === 'common text').knownByCharacterIds, ['b', 'c']);
    assert.deepEqual(result.find(e => e.originalContent === 'private comment visible').knownByCharacterIds, ['a']);
    assert.equal(base.content, 'common text');
});
test('scope annotation does not pollute the keyword activation text', () => {
    const context = groupContext('group-b');
    assert.match(context.wbActivationContext, /private A fact/);
    assert.doesNotMatch(context.wbActivationContext, /仅以下角色知晓/);
});

test('recall query uses freshly sent group text, each role retains its own private memory scope', () => {
    const live = [...messages['group-b'], msg('fresh', 'group-b', '明天去马场看Maeve', at(8))];
    for (const id of ids) {
        const context = prepareShortTermContext(id, 'group_chat', { history: live });
        assert.match(context.memoryRecallContext, /明天去马场看Maeve/);
        assert.match(context.memoryRecallContext, /shared A fact/);
        assert.equal(context.memoryRecallContext.split('shared B fact').length - 1, 1);
        assert.doesNotMatch(context.memoryRecallContext, /retracted fact|outsider fact/);
        if (id !== 'a') assert.doesNotMatch(context.memoryRecallContext, /private A fact/);
        if (id !== 'b') assert.doesNotMatch(context.memoryRecallContext, /private B fact/);
    }
});

test('recall uses latest edited or unsaved direct history without duplicate stale content', () => {
    const live = [
        msg('same-id', 'private-a', 'corrected private A', at(4)),
        msg('fresh', 'private-a', 'new promise', at(8)),
        msg('hidden-tool', 'private-a', 'hidden memory request', at(9), { mediaType: 'memory_write_request' }),
        msg('hidden-retract', 'private-a', 'retracted live text', at(10), { isRetracted: true }),
        msg('failed', 'private-a', 'failed live text', at(11), { status: 'failed' }),
    ];
    const c = prepareShortTermContext('a', 'chat', { history: live });
    assert.match(c.memoryRecallContext, /corrected private A/);
    assert.match(c.memoryRecallContext, /new promise/);
    assert.doesNotMatch(c.memoryRecallContext, /private A fact|private B fact|hidden memory request|retracted live text|failed live text/);
    assert.match(c.wbActivationContext, /private A fact/); // unrelated worldbook behavior preserved
});

test('an explicitly retracted live message also suppresses its stale stored version in recall', () => {
    const live = [msg('same-id', 'private-a', 'private A fact', at(4), { isRetracted: true })];
    const c = prepareShortTermContext('a', 'chat', { history: live });
    assert.doesNotMatch(c.memoryRecallContext, /private A fact/);
});

test('live conversation still drives recall when historical group source is disabled', () => {
    const old = globalThis.__roleMemoryFixture.config.shortTermAllowedSources;
    globalThis.__roleMemoryFixture.config.shortTermAllowedSources = { group_chat: false };
    try {
        const c = prepareShortTermContext('a', 'group_chat', {
            history: [msg('fresh', 'group-b', 'current group question', at(9))]
        });
        assert.match(c.memoryRecallContext, /current group question/);
        assert.doesNotMatch(c.memoryRecallContext, /shared A fact|shared B fact|offline shared fact/);
    } finally {
        globalThis.__roleMemoryFixture.config.shortTermAllowedSources = old;
    }
});

test('actual timeline generates distinct stable receipts for visible simultaneous moments activity',()=>{
    const f=globalThis.__roleMemoryFixture;
    f.posts=[{id:'mom1',authorType:'user',authorId:'user',content:'test post',createdAt:at(1),likes:[{authorType:'character',authorId:'a',createdAt:at(2),visibleTo:['a']}]}];
    f.comments={mom1:[{id:'comment-visible',authorType:'character',authorId:'a',createdAt:at(2),content:'visible',visibleTo:['a']},{id:'comment-secret',authorType:'character',authorId:'b',createdAt:at(2),content:'secret',visibleTo:['b']}]};
    try{
        const a=loadNativeTimeline('a').find(e=>e.id==='mom1');
        const b=loadNativeTimeline('b').find(e=>e.id==='mom1');
        assert.equal(a.timestamp,b.timestamp);
        assert.equal(a.summaryActivityKeys.length,3);
        assert.equal(b.summaryActivityKeys.length,2);
        assert.ok(a.summaryActivityKeys.some(key=>key.includes('comment-visible')));
        assert.ok(!a.summaryActivityKeys.some(key=>key.includes('comment-secret')));
        assert.notDeepEqual(a.summaryActivityKeys,b.summaryActivityKeys);
        f.comments.mom1.push({id:'same-time-new',authorType:'character',authorId:'a',content:'second',createdAt:at(2)});
        const next=loadNativeTimeline('a').find(e=>e.id==='mom1');
        assert.equal(next.timestamp,a.timestamp);
        assert.equal(next.summaryActivityKeys.length,4);
    }finally{delete f.posts;delete f.comments;}
});

test('new and former members see only events within their historical scopes', () => {
    const groupId = 'changed-roster';
    const group = { id: groupId, isGroup: true, groupName: 'Changed', participantIds: ['a','c'], groupMemoryLegacyParticipantIds: ['a','b'] };
    sessions.push(group);
    messages[groupId] = [
        msg('old-roster', groupId, 'old audience fact', at(11)),
        msg('new-roster', groupId, 'new audience fact', at(12), { groupMemoryParticipantIds: ['a','c'] }),
        msg('old-retracted', groupId, 'hidden old fact', at(13), { groupMemoryParticipantIds: ['a','b'], isRetracted: true }),
    ];
    try {
        const b = loadNativeTimeline('b').filter(e=>e.groupSessionId===groupId);
        const c = loadNativeTimeline('c').filter(e=>e.groupSessionId===groupId);
        assert.deepEqual(b.map(e=>e.id), ['old-roster']);
        assert.deepEqual(c.map(e=>e.id), ['new-roster']);
        const single = prepareShortTermContext('c', 'group_chat', {history:messages[groupId]});
        assert.doesNotMatch(single.memoryRecallContext, /old audience fact|hidden old fact/);
        const multiple = groupContext(groupId,['a','c']);
        assert.deepEqual(multiple.truncatedHistory.map(e=>e.id),['new-roster']);
        assert.match(rendered(multiple), /仅以下角色知晓此记忆：A；[^\n]+\n[^\n]*old audience fact/);
        assert.doesNotMatch(rendered(multiple), /hidden old fact/);
        group.participantIds=['a','b','c'];
        assert.ok(!loadNativeTimeline('b').some(e=>e.id==='new-roster'));
        assert.ok(!loadNativeTimeline('c').some(e=>e.id==='old-roster'));
    } finally { sessions.pop(); delete messages[groupId]; }
});

test('offline current group preserves restricted old summaries, but not as common raw dialogue',()=>{
    const groupId='offline-changed';
    const f=globalThis.__roleMemoryFixture;
    sessions.push({id:groupId,isGroup:true,participantIds:['a','c'],groupMemoryLegacyParticipantIds:['a','b']});
    const hidden={id:'chat_offline_projection_turn-old',sessionId:groupId,groupSessionId:groupId,timestamp:at(11),content:'old offline scope',groupMemoryParticipantIds:['a','b']};
    const common={id:'chat_offline_projection_turn-new',sessionId:groupId,groupSessionId:groupId,timestamp:at(12),content:'new offline scope',groupMemoryParticipantIds:['a','c']};
    f.offline.push(hidden,common);
    try {
        const history=[
            msg('turn-old_user',groupId,'old input',at(10),{groupMemoryParticipantIds:['a','b']}),
            msg('turn-old_assistant',groupId,'old full text',at(11),{role:'assistant',groupMemoryParticipantIds:['a','b']}),
            msg('turn-new_assistant',groupId,'new full text',at(12),{role:'assistant',groupMemoryParticipantIds:['a','c']}),
        ];
        const result=prepareGroupShortTermContext(['a','c'],history,{excludeOfflineSessionId:groupId});
        assert.deepEqual(result.truncatedHistory.map(e=>e.id),['turn-new_assistant']);
        assert.match(rendered(result),/仅以下角色知晓此记忆：A；[^\n]+\n[^\n]*old offline scope/);
        assert.doesNotMatch(rendered(result),/new offline scope|old full text/);
    } finally {sessions.pop(); f.offline.splice(-2);}
});

test('world isolation allows same-world recall and keeps mixed historical audiences out of prompts',()=>{
    const f=globalThis.__roleMemoryFixture;
    const group={id:'world-test',isGroup:true,groupName:'Moon',participantIds:['a','b']};
    const other={id:'world-test-other',isGroup:true,participantIds:['a','b']};
    sessions.push(group,other);
    messages[group.id]=[
        msg('mixed-history',group.id,'mixed world history',at(11),{groupMemoryParticipantIds:['a','c']}),
        msg('same-history',group.id,'same world history',at(12),{groupMemoryParticipantIds:['a','b']})
    ];
    messages[other.id]=[msg('other-world-test',other.id,'current same world',at(13))];
    f.worlds=[{id:'moon',memberIds:['a','b']},{id:'he',memberIds:['c','d','e','outsider']}];
    try{
        const a=loadNativeTimeline('a');
        assert.ok(a.some(e=>e.id==='same-history'));
        assert.ok(!a.some(e=>e.id==='mixed-history'||e.id==='1'||e.id==='2'));
        assert.ok(a.some(e=>e.content.includes('private A fact')));
        const context=groupContext(other.id,['a','b']);
        assert.match(rendered(context),/same world history/);
        assert.doesNotMatch(rendered(context),/mixed world history|shared A fact|shared B fact/);
        const history=groupContext(group.id,['a','b']);
        assert.deepEqual(history.truncatedHistory.map(e=>e.id),['same-history']);
        assert.ok(!loadNativeTimeline('c').some(e=>e.id==='same-history'||e.id==='mixed-history'));
    }finally{delete f.worlds;sessions.splice(-2);delete messages[group.id];delete messages[other.id];}
});
