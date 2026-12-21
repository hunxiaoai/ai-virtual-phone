// Node 24+: real branch storage, transactional KV helper, provider adapter and
// request code; fake IndexedDB/Dexie, settings and fetch (no live API).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const disk = new Map();
const fixture = globalThis.__sideStoryFixture = {
    disk, failWrite: false, calls: [], reply: '番外回复', toolCalls: undefined, status: 200,
    config: [{ id: 'test', provider: 'OpenAI', apiKey: 'fake', defaultModel: 'fake-model', enableImageRecognition: false, enableImageGeneration: false }],
};
globalThis.window = {};
globalThis.localStorage = { length: 0, getItem: () => null, removeItem: () => {}, key: () => null };
const fakeDexie = `
export default class Dexie {
  constructor() { this.fixtureEntries={
    get:async key=>f.disk.has(key)?{key,value:f.disk.get(key)}:undefined,
    put:async ({key,value})=>{if(f.failWrite)throw Error("disk failure");f.disk.set(key,value);},
    delete:async key=>{if(f.failWrite)throw Error("disk failure");f.disk.delete(key);},
    toArray:async()=>[...f.disk].map(([key,value])=>({key,value})),
    bulkPut:async rows=>rows.forEach(({key,value})=>f.disk.set(key,value)),
  };this.queue=Promise.resolve();}
  version(){return {stores:()=>{this.entries=this.fixtureEntries}};}
  transaction(mode,table,callback){const result=this.queue.then(callback);this.queue=result.catch(()=>{});return result;}
}`;
const mocks = {
    'dexie': fakeDexie,
    './settings-storage': 'export const loadApiConfigs=()=>f.config, loadBindingConfig=()=>({}), resolveBinding=(c,id,app)=>{f.binding={id,app};return {apiConfigId:"test"}};',
    './api-log-store': 'export const pushApiLog=()=>{throw Error("Canonical API log must not be called")} ;',
};
const files = new Set(['./kv-db','./data-management/modules','./side-story-storage','./llm-provider-adapter','./llm-http','./api-helpers','./generation-parameters']);
const hook = registerHooks({
    resolve(specifier, context, next) {
        if (context.parentURL?.includes('/lib/')) {
            if (Object.hasOwn(mocks, specifier)) return {url:'data:text/javascript,'+encodeURIComponent('const f=globalThis.__sideStoryFixture;\n'+mocks[specifier]),shortCircuit:true};
            if (files.has(specifier)) return next(specifier+'.ts',context);
            if (specifier.startsWith('./')) throw Error('Unexpected dependency: '+specifier);
        }
        return next(specifier,context);
    }
});
const kv = await import('../lib/kv-db.ts');
const store = await import('../lib/side-story-storage.ts');
const engine = await import('../lib/side-story-engine.ts');
const modules = await import('../lib/data-management/modules.ts');
const fs = await import('../lib/local-data-fs.ts');
hook.deregister();
await kv.hydrateKvDb();
globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    fixture.calls.push(body);
    if (fixture.beforeReply) await fixture.beforeReply();
    const message = {content:fixture.reply, tool_calls:fixture.toolCalls};
    return new Response(JSON.stringify({choices:[{message}]}),{status:fixture.status});
};
const create = (title='test', overrides={}) => store.createSideStory({
    title, originSessionId:'canonical-group',isGroup:true,mode:'online',premise:'分支开场',
    roles:[{id:'a',name:'甲',persona:'角色A',canonicalMemory:'主线秘密'},{id:'b',name:'乙',persona:'角色B'}],
    user:{name:'用户',bio:'身份',canonicalHistory:'主线私聊'},...overrides,
});

test('two side stories from the same group have independent snapshots and unique keys',async()=>{
    const a=await create('one'), b=await create('two');
    assert.notEqual(a.id,b.id);
    assert.equal(a.originSessionId,b.originSessionId);
    assert.equal(a.roles[0].canonicalMemory,undefined);
    assert.equal(a.user.canonicalHistory,undefined);
    assert.equal(store.listSideStories().filter(s=>s.originSessionId==='canonical-group').length,2);
    const a1=await store.appendSideStoryTurn(a,'A独有','A回复');
    assert.equal(a1.revision,1); assert.equal(store.getSideStory(b.id).turns.length,0);
    assert.equal(store.getSideStory(a.id).turns[0].input,'A独有');
    assert.ok([...disk.keys()].every(key=>key.startsWith(modules.SIDE_STORY_KV_PREFIX)));
});

test('real generator sends only selected branch history, no tools or preset injection',async()=>{
    const a=await create('isolated'), b=await create('other');
    await store.appendSideStoryTurn(b,'OTHER_BRANCH_SENTINEL','Other');
    const a1=await store.appendSideStoryTurn(a,'BRANCH_SENTINEL','Earlier');
    fixture.reply='<transfer amount="999"/> 只是文字';
    const result=await engine.sendSideStoryTurn(a1.id,'下一句');
    const request=fixture.calls.at(-1), json=JSON.stringify(request);
    assert.ok(json.includes('BRANCH_SENTINEL')); assert.ok(!json.includes('OTHER_BRANCH_SENTINEL'));
    assert.ok(!json.includes('主线秘密')); assert.ok(!json.includes('主线私聊'));
    assert.equal(request.tools,undefined); assert.equal(request.stream,undefined);
    assert.equal(result.turns.at(-1).reply,fixture.reply);
    assert.equal(fixture.binding.app,'group_chat');
    assert.equal(store.getSideStory(b.id).turns.length,1);
});

test('a single-member group still uses group binding and offline mode has its own style',async()=>{
    const story=await create('group one',{roles:[{id:'a',name:'甲',persona:'a'}],mode:'offline'});
    await engine.sendSideStoryTurn(story.id,'测试');
    assert.equal(fixture.binding.app,'group_chat');
    assert.ok(fixture.calls.at(-1).messages[0].content.includes('线下剧情模式'));
});

test('private branch uses the role ID and chat API binding',async()=>{
    const story=await create('private',{isGroup:false,roles:[{id:'a',name:'甲',persona:'a'}]});
    await engine.sendSideStoryTurn(story.id,'hi');
    assert.deepEqual(fixture.binding,{id:'a',app:'chat'});
});

test('missing config, server error and empty reply never append a turn',async()=>{
    const story=await create();
    const cfg=fixture.config; fixture.config=[];
    await assert.rejects(engine.sendSideStoryTurn(story.id,'first'),/绑定/); fixture.config=cfg;
    fixture.status=503;
    await assert.rejects(engine.sendSideStoryTurn(story.id,'first'),/HTTP 503/); fixture.status=200;
    fixture.reply='';
    await assert.rejects(engine.sendSideStoryTurn(story.id,'first'),/纯文本/);
    fixture.reply='ok';
    assert.equal(store.getSideStory(story.id).turns.length,0);
});

test('native tool response is refused, never executed or saved',async()=>{
    const story=await create();
    fixture.toolCalls=[{id:'1',type:'function',function:{name:'transfer',arguments:'{"amount":999}'}}];
    try { await assert.rejects(engine.sendSideStoryTurn(story.id,'hi'),/纯文本/); }
    finally { fixture.toolCalls=undefined; }
    assert.equal(store.getSideStory(story.id).turns.length,0);
});

test('same branch cannot generate twice; deleting in flight cannot resurrect it',async()=>{
    const story=await create(); let release;
    fixture.beforeReply=()=>new Promise(resolve=>{release=resolve;});
    const pending=engine.sendSideStoryTurn(story.id,'first');
    await assert.rejects(engine.sendSideStoryTurn(story.id,'second'),/正在生成/);
    await store.deleteSideStory(story.id); fixture.beforeReply=undefined; release();
    await assert.rejects(pending,/删除或更新/);
    assert.equal(store.getSideStory(story.id),null);
});

test('abort while generating does not persist a message',async()=>{
    const story=await create(); const controller=new AbortController();
    fixture.beforeReply=async()=>controller.abort();
    try { await assert.rejects(engine.sendSideStoryTurn(story.id,'hi',controller.signal),/abort/i); }
    finally { fixture.beforeReply=undefined; }
    assert.equal(store.getSideStory(story.id).turns.length,0);
});

test('disk failure leaves cached and persisted history unchanged; stale writer cannot overwrite',async()=>{
    const story=await create();
    fixture.failWrite=true;
    try { await assert.rejects(store.appendSideStoryTurn(story,'a','b'),/disk failure/); }
    finally { fixture.failWrite=false; }
    assert.equal(store.getSideStory(story.id).revision,0);
    const next=await store.appendSideStoryTurn(story,'a','b');
    await assert.rejects(store.appendSideStoryTurn(story,'c','d'),/删除或更新/);
    assert.equal(store.getSideStory(story.id).revision,next.revision);
    const key=modules.SIDE_STORY_KV_PREFIX+story.id;
    disk.set(key,JSON.stringify({...next,revision:next.revision+1}));
    await assert.rejects(store.appendSideStoryTurn(next,'c','d'),/其他页面/);
    assert.equal(store.getSideStory(story.id).revision,next.revision+1);
});

test('backup lists independent branches but local character tools reject direct and catch-all paths',async()=>{
    const story=await create();
    const key=modules.SIDE_STORY_KV_PREFIX+story.id;
    const creative=modules.DATA_MODULES.find(m=>m.id==='creative');
    const hidden=creative.sources.find(s=>s.prefixes?.includes(modules.SIDE_STORY_KV_PREFIX));
    assert.equal(hidden.characterToolsHidden,true);
    const cache=modules.DATA_MODULES.find(m=>m.id==='cache');
    assert.ok(cache.sources.find(s=>s.type==='kv').excludePrefixes.includes(modules.SIDE_STORY_KV_PREFIX));
    for(const path of ['/creative/kv/','/cache/kv/','/cache/localStorage/']){
        await assert.rejects(fs.readLocalDataFile({path:path+encodeURIComponent(key)+'.json'}),/不在该模块/);
    }
});
