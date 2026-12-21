// Real long-term/core pipelines; simulated timeline, LLM and database transport.
// Run: node --test tests/memory-summary.test.mjs (Node 24+)
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test, beforeEach } from 'node:test';

const f = globalThis.__summaryFixture = {};
const dataModule = code => ({
    url: 'data:text/javascript,' + encodeURIComponent('const f = globalThis.__summaryFixture;\n' + code),
    shortCircuit: true,
});
const hooks = registerHooks({
    resolve(specifier, context, next) {
        if (/\/lib\/(memory-summarizer|core-memory-builder)\.ts$/.test(context.parentURL ?? '')) {
            if (['./memory-types', './core-memory-builder', './summary-progress'].includes(specifier)) return next(specifier + '.ts', context);
            const modules = {
                './memory-storage': `
                    export const loadMemoryConfig = () => f.config;
                    export const loadMemoryEntriesByType = async (id, type) => f.entries.filter(e => e.characterId === id && e.type === type).sort((a,b) => a.createdAt.localeCompare(b.createdAt));
                    export const loadSummaryProgress = async (id,kind) => structuredClone(f.progress[JSON.stringify([id,kind])] ?? null);
                    export const saveSummaryWithProgress = async (e,p) => {
                        if (f.failSave) throw Error("save failed");
                        if ((f.progress[p.id]?.revision ?? 0) !== p.revision - 1) throw Error("stale progress");
                        f.entries.push(e); f.progress[p.id] = structuredClone(p);
                    };
                    export const deleteMemoryEntries = async ids => { f.entries = f.entries.filter(e => !ids.includes(e.id)); };
                    export const getEventCounter = id => f.eventCount[id] ?? 0;
                    export const consumeEventCounter = (id,n) => { f.eventCount[id] = Math.max(0, getEventCounter(id)-n); };
                    export const getLastSummarizedTimestamp = id => f.last[id] ?? null;
                    export const setLastSummarizedTimestamp = (id,ts) => { f.last[id] = ts; };
                    export const getCoreMemoryCounter = id => f.coreCount[id] ?? 0;
                    export const incrementCoreMemoryCounter = id => { f.coreCount[id] = getCoreMemoryCounter(id)+1; };
                    export const consumeCoreMemoryCounter = (id,n) => { f.coreCount[id] = Math.max(0,getCoreMemoryCounter(id)-n); };
                    export const getLastCoreSummarizedTimestamp = id => f.lastCore[id] ?? null;
                    export const setLastCoreSummarizedTimestamp = (id,ts) => { f.lastCore[id] = ts; };
                `,
                './settings-storage': `export const resolveAuxiliaryApiConfig = id => { if (id === "embeddingApiConfigId" && f.failEmbedding) throw Error("embedding unavailable"); return {}; };`,
                './short-term-assembler': `
                    export const loadNativeTimeline = (id,options) => (f.timeline[id] ?? []).filter(e => !options?.afterTimestamp || e.timestamp > options.afterTimestamp).sort((a,b) => a.timestamp.localeCompare(b.timestamp));
                    export const filterTimelineByAllowedSources = (entries, allowed) => entries.filter(e => allowed?.[e.sourceDetail === "group" ? "group_chat" : e.sourceApp] !== false);
                    export const formatTimelineForSummarization = entries => ({ eventsText: entries.map(e => e.content).join("\\n"), earliest: entries[0].timestamp, latest: entries.at(-1).timestamp });
                `,
                './memory-embedding': 'export const generateEmbedding = async () => [1,0]; export const resolveEmbeddingModel = () => "test";',
                './api-helpers': 'export const simpleLLMCall = async (_, messages) => { f.prompts.push(messages[0].content); return f.llm(messages[0].content); };',
            };
            if (modules[specifier]) return dataModule(modules[specifier]);
        }
        // Directly test real storage counters and failed-open handling using an in-memory KV.
        if (context.parentURL?.endsWith('/lib/memory-storage.ts')) {
            if (['./memory-types','./summary-progress'].includes(specifier)) return next(specifier + '.ts', context);
            if (specifier === './kv-db') return dataModule('export const kvGet = k => f.kv.get(k); export const kvSet = (k,v) => f.kv.set(k,v); export const registerKvMigration = () => {}; export const registerDynamicPrefix = () => {};');
            if (specifier === './idb-open') return dataModule('export const openIndexedDbAtLeast = async (...args) => { if (f.openDb) return f.openDb(...args); throw Error("database unavailable"); };');
        }
        return next(specifier, context);
    },
});
const { DEFAULT_MEMORY_CONFIG } = await import('../lib/memory-types.ts');
const { runSummarizationPipeline: longTerm, maybeRunSummarization: autoLong } = await import('../lib/memory-summarizer.ts');
const { runCoreMemoryPipeline: core, maybeRunCoreMemoryPipeline: autoCore } = await import('../lib/core-memory-builder.ts');
const storage = await import('../lib/memory-storage.ts');
hooks.deregister();

const ts = n => `2026-01-01T00:00:${String(n).padStart(2, '0')}.000Z`;
const event = (id, n, content, extra = {}) => ({id, sourceApp:'chat', timestamp:ts(n), content, ...extra});
const memory = (id, n, extra = {}) => ({id, characterId:'a', type:'long_term', sourceApp:'chat', content:id, createdAt:ts(n), updatedAt:ts(n), importance:.8, ...extra});
const autoMemory = (id,n,extra={}) => memory(id,n,{metadata:{summarizedEvents:4},...extra});
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return {promise,resolve}; };
beforeEach(() => {
    Object.assign(f,{
        config: {...DEFAULT_MEMORY_CONFIG, autoBuildCoreEnabled:false, vectorRecallEnabled:false, summarizationEventInterval:4},
        entries:[], eventCount:{a:4,b:4}, coreCount:{}, last:{}, lastCore:{}, progress:{}, prompts:[], kv:new Map(),
        failEmbedding:false, failSave:false, openDb:undefined, llm:async () => ({content:'  已确认明日去马场。  '}),
        timeline:{
            a:[event('a1',1,'群A约定',{sourceDetail:'group',groupSessionId:'group-a'}),
               event('a2',2,'群B确认',{sourceDetail:'group',groupSessionId:'group-b'}),
               event('a3',3,'私聊提醒',{sessionId:'direct-a'}),
               event('a4',4,'线下同行',{sessionId:'offline-session',groupSessionId:'group-a',sourceDetail:'group'})],
            b:[1,2,3,4].map(n=>event('b'+n,n,'另一角色的秘密')),
        }
    });
});

test('role-level summary includes both groups with evidence references, not another role', async () => {
    assert.equal((await longTerm('a','甲')).success,true);
    assert.match(f.prompts[0], /群A约定/);
    assert.match(f.prompts[0], /群B确认/);
    assert.doesNotMatch(f.prompts[0], /另一角色的秘密/);
    assert.equal(f.entries[0].characterId,'a');
    assert.equal(f.entries[0].content,'已确认明日去马场。');
    assert.deepEqual(f.entries[0].metadata.sourceSessionIds,['group-a','group-b','direct-a','offline-session']);
    assert.deepEqual(f.entries[0].metadata.sourceEventRefs.map(e=>e.id),['a1','a2','a3','a4']);
    assert.equal(f.last.a,ts(4));
    assert.equal(f.eventCount.b,4);
});
test('disabled group source is not written into long-term memory', async () => {
    f.config.shortTermAllowedSources={group_chat:false};
    f.timeline.a.push(...[5,6,7].map(n=>event('a'+n,n,'私聊'+n)));
    assert.equal((await longTerm('a','甲')).success,true);
    assert.doesNotMatch(f.prompts[0], /群A约定|群B确认|线下同行/);
    assert.deepEqual(f.entries[0].metadata.sourceSessionIds,['direct-a']);
});
test('blank or truncated results leave counters, checkpoint and database unchanged', async () => {
    for (const result of [{content:'   '},{content:'不完整',wasTruncated:true}]) {
        f.llm=async()=>result;
        assert.equal((await longTerm('a','甲')).success,false);
    }
    assert.equal(f.entries.length,0);
    assert.deepEqual(f.progress,{});
    assert.equal(f.eventCount.a,4);
    assert.equal(f.last.a,undefined);
});
test('embedding setup failure does not prevent durable text memory',async()=>{
    f.config.vectorRecallEnabled=true;
    f.failEmbedding=true;
    assert.equal((await longTerm('a','甲')).success,true);
    assert.equal(f.entries[0].embedding,undefined);
});
test('manual and auto long-term summary cannot race for a role; other roles can proceed',async()=>{
    const hold=deferred();
    f.llm=async prompt=>prompt.includes('群A约定') ? hold.promise : {content:'乙的记忆'};
    const running=autoLong('a','甲');
    assert.equal((await longTerm('a','甲')).success,false);
    assert.equal((await longTerm('b','乙')).success,true);
    await new Promise(resolve=>setImmediate(resolve));
    f.eventCount.a+=2;
    hold.resolve({content:'甲的记忆'});
    await running;
    assert.equal(f.entries.filter(e=>e.characterId==='a').length,1);
    assert.equal(f.eventCount.a,2);
    assert.equal(f.last.a,ts(4));
});
test('failed database save does not advance progress; lock releases for retry',async()=>{
    f.failSave=true;
    await assert.rejects(longTerm('a','甲'),/save failed/);
    assert.equal(f.last.a,undefined);
    assert.deepEqual(f.progress,{});
    assert.equal(f.eventCount.a,4);
    f.failSave=false;
    assert.equal((await longTerm('a','甲')).success,true);
});
test('manual replay cannot move the summary checkpoint backward',async()=>{
    f.last.a=ts(20);
    assert.equal((await longTerm('a','甲',{force:true})).success,true);
    assert.equal(f.last.a,ts(20));
});
test('retention prunes only already core-processed automatic summaries',async()=>{
    f.config.maxLongTermEntries=1;
    f.lastCore.a=ts(5);
    f.entries=[autoMemory('eligible',1),autoMemory('pending',6),
        memory('core',1,{type:'core',metadata:{sourceLongTermMemoryIds:['eligible','manual','edited','pinned','app']}}),autoMemory('unreferenced',1),memory('manual',1,{metadata:{origin:'user_manual'}}),
        autoMemory('edited',2,{metadata:{origin:'user_edited',editedByUser:true,summarizedEvents:4}}),
        autoMemory('pinned',2,{metadata:{summarizedEvents:4,pinned:true}}),
        memory('app',1,{metadata:{origin:'custom_app'}}),
        autoMemory('other',1,{characterId:'b'})];
    assert.equal((await longTerm('a','甲')).success,true);
    assert.deepEqual(f.entries.slice(0,-1).map(e=>e.id),['pending','core','unreferenced','manual','edited','pinned','app','other']);
});
test('core failure preserves successfully saved long-term memory and unsummarized material',async()=>{
    f.config.autoBuildCoreEnabled=true;
    f.config.coreSummarizationInterval=1;
    f.config.maxLongTermEntries=1;
    f.entries=[autoMemory('pending',1)];
    f.llm=async prompt=>{if(prompt.includes('核心记忆整理助手')) throw Error('core request failed'); return {content:'new long-term'};};
    assert.equal((await longTerm('a','甲')).success,true);
    assert.equal(f.entries.length,2);
    assert.equal(f.coreCount.a,1);
    assert.equal(f.lastCore.a,undefined);
});
test('core summarizes only this role and carries long-term / group evidence',async()=>{
    f.entries=[memory('first',1,{metadata:{sourceSessionIds:['group-a']}}),memory('second',2,{metadata:{sourceSessionIds:['group-a','group-b']}}),memory('secret',2,{characterId:'b'})];
    f.coreCount.a=2;
    assert.equal((await core('a','甲')).success,true);
    assert.doesNotMatch(f.prompts[0],/secret/);
    const saved=f.entries.at(-1);
    assert.equal(saved.type,'core');
    assert.deepEqual(saved.metadata.sourceLongTermMemoryIds,['first','second']);
    assert.deepEqual(saved.metadata.sourceSessionIds,['group-a','group-b']);
    assert.equal(f.lastCore.a,ts(2));
    assert.equal(f.coreCount.a,0);
});
test('manual and automatic core builds share lock, preserving newly arriving count',async()=>{
    f.entries=[memory('old',1)];
    f.config.autoBuildCoreEnabled=true;
    f.config.coreSummarizationInterval=1;
    f.coreCount.a=1;
    const hold=deferred();
    f.llm=async()=>hold.promise;
    const running=autoCore('a','甲');
    assert.equal((await core('a','甲')).success,false);
    await new Promise(resolve=>setImmediate(resolve));
    f.entries.push(memory('new',2));
    f.coreCount.a++;
    hold.resolve({content:'core'});
    await running;
    assert.equal(f.entries.filter(e=>e.type==='core').length,1);
    assert.equal(f.coreCount.a,1);
    assert.equal(f.lastCore.a,ts(1));
});
test('core blank, truncated and failed writes do not advance checkpoint; retry works',async()=>{
    f.entries=[memory('old',1)]; f.coreCount.a=1;
    for(const result of [{content:'  '},{content:'truncated',wasTruncated:true}]){
        f.llm=async()=>result;
        assert.equal((await core('a','甲')).success,false);
    }
    f.llm=async()=>({content:'core'});
    f.failSave=true;
    await assert.rejects(core('a','甲'),/save failed/);
    assert.equal(f.lastCore.a,undefined);
    assert.equal(f.coreCount.a,1);
    f.failSave=false;
    assert.equal((await core('a','甲')).success,true);
});
test('actual storage counter consumption is role-specific and cannot go negative',()=>{
    globalThis.window={};
    try {
        storage.incrementEventCounter('a'); storage.incrementEventCounter('a'); storage.incrementEventCounter('b');
        storage.consumeEventCounter('a',1);
        assert.equal(storage.getEventCounter('a'),1);
        assert.equal(storage.getEventCounter('b'),1);
        storage.consumeEventCounter('a',9);
        assert.equal(storage.getEventCounter('a'),0);
        storage.incrementCoreMemoryCounter('a'); storage.incrementCoreMemoryCounter('a');
        storage.consumeCoreMemoryCounter('a',1);
        assert.equal(storage.getCoreMemoryCounter('a'),1);
    } finally { delete globalThis.window; }
});
test('actual memory storage rejects unavailable database rather than silently reporting success',async()=>{
    globalThis.window={}; globalThis.indexedDB={};
    try { await assert.rejects(storage.saveMemoryEntry(memory('a',1)),/记忆数据库不可用/); }
    finally { delete globalThis.window; delete globalThis.indexedDB; }
});

test('a same-millisecond message and a late older event are summarized once after earlier success', async()=>{
    assert.equal((await longTerm('a','甲')).success,true);
    f.timeline.a.push(event('tie',4,'同一毫秒新消息'),event('late',2,'迟到的群聊消息',{groupSessionId:'group-b'}));
    assert.equal((await longTerm('a','甲',{manual:true})).success,true);
    assert.deepEqual(f.entries.at(-1).metadata.sourceEventRefs.map(e=>e.id),['late','tie']);
    assert.equal(f.last.a,ts(4));
    assert.equal((await longTerm('a','甲',{manual:true})).success,false);
    assert.equal(f.prompts.length,2);
});
test('events arriving while the LLM runs are not marked covered by the in-flight summary', async()=>{
    const hold=deferred();
    f.llm=async()=>hold.promise;
    const running=longTerm('a','甲');
    await new Promise(resolve=>setImmediate(resolve));
    f.timeline.a.push(event('during',3,'总结过程中新增'));
    f.eventCount.a++;
    hold.resolve({content:'首轮总结'});
    assert.equal((await running).success,true);
    assert.equal(f.eventCount.a,1);
    assert.equal((await longTerm('a','甲',{manual:true})).success,true);
    assert.deepEqual(f.entries.at(-1).metadata.sourceEventRefs.map(e=>e.id),['during']);
});
test('legacy cutoff includes unknown boundary events without replaying the whole old timeline', async()=>{
    f.last.a=ts(3);
    assert.equal((await longTerm('a','甲',{manual:true})).success,true);
    assert.deepEqual(f.entries.at(-1).metadata.sourceEventRefs.map(e=>e.id),['a3','a4']);
    f.timeline.a.push(event('boundary',3,'旧边界迟到'),event('earlier',1,'边界以前的旧历史'));
    assert.equal((await longTerm('a','甲',{manual:true})).success,true);
    assert.deepEqual(f.entries.at(-1).metadata.sourceEventRefs.map(e=>e.id),['boundary']);
});
test('manual range replay does not swallow unprocessed events outside its range', async()=>{
    assert.equal((await longTerm('a','甲',{manual:true,sinceTimestamp:ts(3)})).success,true);
    assert.deepEqual(f.entries.at(-1).metadata.sourceEventRefs.map(e=>e.id),['a4']);
    assert.equal(f.eventCount.a,4);
    assert.equal((await longTerm('a','甲',{manual:true})).success,true);
    assert.deepEqual(f.entries.at(-1).metadata.sourceEventRefs.map(e=>e.id),['a1','a2','a3']);
});
test('deleting a saved summary does not make auto-summary repeat already covered inputs', async()=>{
    assert.equal((await longTerm('a','甲')).success,true);
    f.entries=[];
    assert.equal((await longTerm('a','甲',{manual:true})).success,false);
    assert.equal((await longTerm('a','甲',{force:true})).success,true);
});
test('moments adds a receipt for a new comment or like even when the aggregate timestamp stays unchanged', async()=>{
    const base=event('post',4,'朋友圈',{sourceApp:'moments',summaryActivityKeys:['post','comment1']});
    f.timeline.a=[base];
    assert.equal((await longTerm('a','甲',{manual:true})).success,true);
    f.timeline.a=[{...base,summaryActivityKeys:['post','comment1','like2']}];
    assert.equal((await longTerm('a','甲',{manual:true})).success,true);
    f.timeline.a=[base]; // unliking the post is not another new activity
    assert.equal((await longTerm('a','甲',{manual:true})).success,false);
});
test('previously disabled group events can be recovered when the source is enabled',async()=>{
    f.config.shortTermAllowedSources={group_chat:false};
    assert.equal((await longTerm('a','甲',{manual:true})).success,true);
    f.config.shortTermAllowedSources={};
    assert.equal((await longTerm('a','甲',{manual:true})).success,true);
    assert.deepEqual(f.entries.at(-1).metadata.sourceEventRefs.map(e=>e.id),['a1','a2','a4']);
});
test('core detects new memory with same or older creation timestamp, without duplicates', async()=>{
    f.entries=[memory('first',4)];
    assert.equal((await core('a','甲')).success,true);
    f.entries.push(memory('tie',4),memory('late',2));
    assert.equal((await core('a','甲')).success,true);
    assert.deepEqual(f.entries.at(-1).metadata.sourceLongTermMemoryIds,['late','tie']);
    assert.equal((await core('a','甲')).success,false);
    assert.equal(f.lastCore.a,ts(4));
});
test('role receipts do not collide with identical event identifiers of another role',async()=>{
    f.timeline.b=structuredClone(f.timeline.a);
    assert.equal((await longTerm('a','甲')).success,true);
    assert.equal((await longTerm('b','乙')).success,true);
    assert.equal(Object.keys(f.progress).length,2);
});
test('a partial auto batch is not acknowledged and manual summary can save it',async()=>{
    f.timeline.a=f.timeline.a.slice(0,2);
    assert.equal((await longTerm('a','甲')).success,false);
    assert.equal(f.eventCount.a,4);
    assert.deepEqual(f.progress,{});
    assert.equal((await longTerm('a','甲',{manual:true})).success,true);
    assert.equal(f.eventCount.a,0);
});

// Exercise the actual storage implementation with a transaction double that stages writes
// until commit. This confirms both records are issued inside one readwrite transaction
// and that failure / a stale revision aborts that transaction. Real IndexedDB still needs browser testing.
test('storage writes summary and receipts in a single transaction and rejects stale revisions', async()=>{
    const { createSummaryProgress, advanceSummaryProgress, coreReceiptKeys } = await import('../lib/summary-progress.ts');
    const persisted = {memories:new Map(),summary_progress:new Map()};
    const calls=[];
    let simulateWriteFailure=false;
    f.openDb=async()=>({
        objectStoreNames:{contains:name=>Object.hasOwn(persisted,name)},
        close(){},
        transaction(names,mode){
            calls.push({names,mode});
            const staged=[];
            let aborted=false;
            const tx={
                objectStore(name){
                    return {
                        get(id){
                            const req={result:structuredClone(persisted[name].get(id))};
                            queueMicrotask(()=>{
                                req.onsuccess();
                                if(!aborted){
                                    for(const [store,v] of staged) persisted[store].set(v.id,v);
                                    tx.oncomplete?.();
                                }
                            });
                            return req;
                        },
                        put(v){
                            if(name==='summary_progress' && simulateWriteFailure) throw Error('receipt write failed');
                            staged.push([name,structuredClone(v)]);
                        },
                    };
                },
                abort(){aborted=true;queueMicrotask(()=>tx.onabort());},
            };
            return tx;
        },
    });
    globalThis.window={};globalThis.indexedDB={};
    try{
        const progress=createSummaryProgress('a','core',null);
        const saved=advanceSummaryProgress(progress,[{id:'input'}],coreReceiptKeys);
        const first=memory('core-1',1,{type:'core'});
        await storage.saveSummaryWithProgress(first,saved);
        assert.deepEqual(calls[0],{names:['memories','summary_progress'],mode:'readwrite'});
        assert.deepEqual(await storage.loadSummaryProgress('a','core'),saved);
        await assert.rejects(storage.saveSummaryWithProgress(memory('stale',2,{type:'core'}),saved),/总结进度已更新/);
        assert.equal(persisted.memories.has('stale'),false);
        const next=advanceSummaryProgress(saved,[{id:'second'}],coreReceiptKeys);
        simulateWriteFailure=true;
        await assert.rejects(storage.saveSummaryWithProgress(memory('failed',2,{type:'core'}),next),/receipt write failed/);
        assert.equal(persisted.memories.has('failed'),false);
        assert.deepEqual(persisted.summary_progress.get(saved.id),saved);
    }finally{delete globalThis.window;delete globalThis.indexedDB;}
});
test('storage refuses mismatched role or memory kind before writing',async()=>{
    const { createSummaryProgress, advanceSummaryProgress, coreReceiptKeys } = await import('../lib/summary-progress.ts');
    const p=advanceSummaryProgress(createSummaryProgress('b','core',null),[{id:'input'}],coreReceiptKeys);
    await assert.rejects(storage.saveSummaryWithProgress(memory('x',1,{type:'core'}),p),/与角色不匹配/);
});
